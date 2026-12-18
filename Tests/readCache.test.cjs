'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const fs=require('node:fs'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'../Web',f),'utf8');
const core=read('core.js');
function fn(name){
 const i=core.indexOf('function '+name+'(');
 assert.ok(i>=0,'Missing '+name);
 return core.slice(i,core.indexOf('\n}',i)+2)
}
function make(){
 const cast={a:{name:'林',id:'a'},b:{name:'方',nickname:'船主',id:'b'}};
 const src=['removeActorPrefix','wireRows','wireActor','wireBody','frontRowId','frontId'].map(fn).join('\n');
 const env=vm.createContext({char:id=>cast[id],reads:0,hashes:0});
 new vm.Script(src+'\n'+fn('frontMessages').replace('function frontMessages(','function baseline(')+'\n'+read('readCache.js')+`
 const actual=wireRows,hash=frontRowId;
 wireRows=(...a)=>{++reads;return actual(...a)};
 frontRowId=(...a)=>{++hashes;return hash(...a)};
 `).runInContext(env);
 const history=[
  {initial:true,input:'',wire:[{role:'assistant',content:'渡口'}],lines:[{speaker:0,text:'渡口'}]},
  {frontKey:'b',input:'上船',wire:[{content:'林：来吧。'},{content:'船主: 请坐。'}],
    actors:[0,1],lines:[{speaker:0,text:'来吧。'},{speaker:1,text:'请坐。'}],
    frontRows:{'-1':{id:101},0:{id:102},1:{id:103,hidden:true}}},
  {input:'下一站',lines:[{speaker:-1,text:'水声。'},{speaker:1,text:'近了。'}]},
  {input:'天亮了',lines:[],wire:[],frontRows:{'-1':{hidden:true}}}
 ];
 return {e:env,s:{history,uuid:'boat',ids:['a','b'],mult:true},cast}
}
test('round projections preserve exact wire IDs, hidden rows, prefix stripping and first-match semantics',()=>{
 const {e,s}=make();
 const expected=e.baseline(s);
 assert.deepEqual(e.frontMessages(s),expected);
 for(let i=0;i<expected.length;i++){
  assert.deepEqual(e.rfRowAt(s,i),expected[i]);
  assert.deepEqual(e.rfRowAt(s,i-expected.length),expected[i]);
  assert.deepEqual(e.rfGetRow(s,expected[i].id),expected[i])
 }
 assert.equal(e.rfGetRow(s,'102'),undefined);
 assert.equal(e.rfGetRow(s,99999),undefined);
 assert.equal(e.rfRowAt(s,-1000),undefined);
 assert.equal(e.rfRowAt(s,expected.length),undefined);
 assert.deepEqual(e.rfRowsIn(s,1,2),expected.filter(r=>r.roundIndex===1));
 assert.equal(e.rfRowsIn(s,2,1).length,0);
 assert.deepEqual(e.rfLastRow(s),expected.at(-2));
 assert.deepEqual(e.rfLastRow(s,'user'),expected.at(-3));
 assert.deepEqual(e.rfLastRow(s,'assistant'),expected.at(-2));
 assert.equal(e.rfGetRow(s,103).hidden,true);
 assert.equal(e.frontMessages(null).length,0);
 assert.equal(e.rfLastRow(null),undefined);
 const duplicate=structuredClone(s);
 duplicate.history[2].frontRows={0:{id:102}};
 assert.equal(e.rfGetRow(duplicate,102).roundIndex,1)
});
test('edits, variant swaps, in-place metadata, actor renames and history replacement stay isolated',()=>{
 const {s,e,cast}=make();
 function verify(){
  const expected=e.baseline(s);
  assert.deepEqual(e.frontMessages(s),expected);
  for(const row of expected)assert.deepEqual(e.rfGetRow(s,row.id),row)
 }
 verify();
 const row=s.history[1];
 row.wire[1].content='船主：换了';row.frontRows[1].hidden=false;
 row.input='换一句';row.actors[0]=1;row.initial=true;
 s.history[2].lines[1].text='只剩一刻。';verify();
 row.initial=false;row.actors[0]=0;s.mult=false;verify();
 row.frontRows[1].id=104;assert.equal(e.rfGetRow(s,103),undefined);verify();
 row.frontRows[1].id=105;assert.equal(e.rfGetRow(s,105).content,'换了');
 cast.b.nickname='船长';cast.b.name='阿方';verify();
 s.ids.reverse();verify();
 const old=e.rfGetRow(s,105);
 s.history[1]={...row,wire:[row.wire[0],{content:'新候选'}]};verify();
 assert.equal(old.content,'船主：换了');
 s.history.splice(0,1);verify();
 s.history.pop();verify();
 s.history=s.history.slice(1);verify();
 assert.equal(e.rfGetRow(s,105),undefined);
 const alternate=structuredClone(s);alternate.history[0].input='不同存档';
 const key=e.rfLastRow(alternate,'user').id;
 assert.equal(e.rfGetRow(alternate,key).content,'不同存档');
 assert.equal(e.rfGetRow(s,key).content,'下一站');
 alternate.uuid='different';assert.equal(e.rfGetRow(alternate,key),undefined);
 assert.throws(()=>{e.frontMessages(s)[0].content='写回污染'},TypeError);
 assert.equal(e.rfLastRow(s,'user').content,'下一站')
});
test('bounded reads avoid whole transcript projection and repeated polling does not rebuild IDs',()=>{
 const {s,e}=make();
 const n=4000;
 s.history=Array.from({length:n},(_,i)=>({input:'问'+i,frontKey:'k'+i,wire:[{content:'回复'+i}],lines:[{speaker:0,text:''}]}));
 const last=e.rfRowsIn(s,n-18,n);
 assert.equal(last.length,36);assert.equal(e.reads,18);assert.equal(e.hashes,36);
 const target=e.rfLastRow(s);
 assert.equal(e.rfGetRow(s,target.id).content,'回复3999');
 const hashed=e.hashes;
 for(let j=0;j<400;j++){
  assert.equal(e.rfLastRow(s,'assistant'),target);
  assert.equal(e.rfGetRow(s,target.id),target);
  assert.equal(e.rfRowAt(s,-1),target);
 }
 assert.equal(e.reads,18);assert.equal(e.hashes,hashed);
 e.rfRowsIn(s,0,18);assert.equal(e.reads,36);
 e.rfRowsIn(s,n-18,n);assert.equal(e.reads,36);
 s.history.push({...s.history[0],input:'新问',frontKey:'next'});
 const appended=e.rfLastRow(s,'user');
 assert.equal(e.rfGetRow(s,appended.id).content,'新问');assert.equal(e.reads,37);
 s.history.pop();assert.equal(e.rfGetRow(s,appended.id),undefined);
 assert.equal(e.rfGetRow(s,target.id),target);
 e.frontMessages(s);
 assert.equal(e.reads,n+1);
 e.frontMessages(s);
 assert.equal(e.reads,n+1);
});
