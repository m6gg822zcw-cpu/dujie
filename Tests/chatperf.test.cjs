'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const source=['storyFormats','storyBody','streamView','chat'].map(n=>fs.readFileSync(__dirname+'/../Web/'+n+'.js','utf8')).join('\n');
const turn=(id,text='发言 '+id)=>({id,input:'input '+id,lines:[{speaker:0,text}]});
const noop=()=>{};

// Count actual projections and DOM writes rather than asserting wall-clock
// timings on shared runners. Array lookup in a long session must stay bounded.
function setup(count=10000){
 const hits={project:0,turnWrites:0,frame:0,avatar:0,scroll:0,measure:0};
 const nodes=new Map(),frames=[],projected=[];
 function element(id){
  let html='',top=0;
  const style={setProperty(k){if(k.startsWith('--rf-person-'))hits.avatar++},removeProperty:noop};
  const listeners={};
  return {id,style,dataset:{},classList:{toggle:noop},setAttribute:noop,replaceChildren:noop,
   get innerHTML(){return html},set innerHTML(v){html=v;if(id==='article')hits.turnWrites++},
   addEventListener(k,f){listeners[k]=f},emit(k){listeners[k]?.()},
   clientHeight:500,value:'',hidden:false,append:noop,remove:noop,
   get scrollHeight(){if(id==='say'){hits.measure++;return this.measure||38}return this.measure||2000},
   get scrollTop(){return top},set scrollTop(v){hits.scroll++;top=v}
  }
 }
 function node(id){if(!nodes.has(id))nodes.set(id,element(id));return nodes.get(id)}
 const playing={ids:['x'],live:true,name:'旅',history:Array.from({length:count},(_,i)=>turn(i))};
 const env={playing,document:{createElement:element},$:node,ic:()=>'',btn:k=>k,esc:String,
  scriptBudget:()=>({}),hasRxRules:()=>!!env.lib.regexScripts.length,rxRead:r=>r,rxFits:r=>!r.disabled,
  sceneTurn(s,r,offset){
   hits.project++;projected.push(r.id);
   const rule=env.lib.regexScripts.find(x=>!x.disabled);
   if(rule&&offset<=rule.maxDepth)return {...r,lines:[{speaker:0,text:rule.replaceString}]};
   return r
  },
  djThemeCurrent:()=>null,containsFront:text=>text.startsWith('<'),djCatWorld:()=>({name:'青丘'}),
  char:()=>({name:'云昭',face:0,id:'x'}),personaRaw:()=>null,
  djSplitSpeech:(text,{speaker})=>[{text,speaker}],
  frontTrust:false,frontPaused:false,rfAutoPins:noop,frontSweep:noop,mountFrames:noop,
  renderFrame(){hits.frame++;return '<iframe></iframe>'},
  activeJob:null,failed:null,lib:{prefs:{choices:false},api:{},regexScripts:[]},
  scriptScope:()=>({}),receiveInput:(s,input)=>({input}),scriptDisplay:(s,text)=>text||'',
  clearTimeout,setTimeout,requestAnimationFrame:f=>frames.push(f)
 };
 env.window=env;
 vm.runInNewContext(source+'\nthis.state=()=>rfState;',env);
 function flush(){while(frames.length)frames.shift()()}
 return {env,node,hits,flush,projected,history:playing.history,redraw:env.drawScene}
}
test('10,000 turns, repeated draws and append only project changed rows',()=>{
 const {env,hits,history,redraw,flush}=setup();
 redraw();flush();
 assert.equal(hits.project,18);
 for(let i=0;i<50;i++)redraw();
 assert.equal(hits.project,18);
 assert.equal(hits.turnWrites,18);
 assert.equal(hits.avatar,1);
 history.push(turn(10000));
 redraw();flush();
 assert.equal(hits.project,19);
 assert.equal(hits.turnWrites,19);
 assert.equal(env.state().memo.size,18);
 history[9997]=turn(9997,'更新');
 redraw();
 assert.equal(hits.project,20);
 assert.match(env.state().memo.get(9997).node.innerHTML,/更新/);
 env.rfAct('rfOlder');env.rfAct('rfNewer');
 assert.equal(env.state().end,10001);
 assert.equal(env.state().memo.size,18)
});
test('display regex boundaries, rule changes and theme-independent frame reuse',()=>{
 const {env,hits,history,redraw,projected}=setup();
 const rule={minDepth:0,maxDepth:1,replaceString:'最新',trimStrings:[]};
 env.lib.regexScripts.push(rule);
 redraw();
 assert.match(env.state().memo.get(9999).node.innerHTML,/最新/);
 projected.length=0;
 history.push(turn(10000));
 redraw();
 assert.deepEqual(projected,[10000,9999]);
 assert.doesNotMatch(env.state().memo.get(9999).node.innerHTML,/最新/);
 rule.disabled=true;
 redraw();
 assert.doesNotMatch(env.state().memo.get(10000).node.innerHTML,/最新/);
 history.push(turn(10001,'<article><button>内容</button></article>'));
 redraw();
 const embedded=env.state().memo.get(10001).node;
 assert.equal(hits.frame,1);
 history.push(turn(10002));redraw();
 assert.equal(hits.frame,1);
 assert.equal(env.state().memo.get(10001).node,embedded);
 history.push(turn(10003));redraw();
 assert.match(embedded.innerHTML,/rfOpen/);
 env.rfAct('rfOpen',10001);
 assert.equal(hits.frame,2)
});
test('reading history while a reply arrives keeps the scroll anchor, latest resumes following',()=>{
 const {env,node,hits,history,redraw,flush}=setup();
 redraw();flush();
 const sc=node('rfFeed');
 assert.equal(sc.scrollTop,1500);
 sc.scrollTop=500;sc.emit('scroll');
 const writes=hits.scroll;
 history.push(turn(10000));
 redraw();flush();
 assert.equal(hits.scroll,writes);
 assert.equal(env.state().end,10000);
 assert.equal(node('rfTail').hidden,false);
 env.rfAct('rfLatest');flush();
 assert.equal(env.state().end,10001);
 assert.equal(sc.scrollTop,1500);
 assert.equal(node('rfTail').hidden,true);
 env.rfScrollEnd();env.rfScrollEnd();flush();
 assert.equal(hits.scroll,writes+1)
});
test('textarea measurement is coalesced and a streaming failure shows retry controls',()=>{
 const {node,env,redraw,flush,hits}=setup(3);
 redraw();flush();
 const field=node('say');field.value='test';field.measure=120;
 for(let i=0;i<40;i++)field.emit('input');
 flush();
 assert.equal(hits.measure,1);assert.equal(field.style.height,'104px');
 const job={input:'test',plans:[],done:new Map(),errs:new Map()};
 env.activeJob=job;redraw();flush();
 assert.equal(field.style.height,'38px');
 env.activeJob=null;env.failed=job;redraw();
 assert.match(node('rfWait').innerHTML,/retry/);
 assert.equal(node('rfCompose').hidden,true);
 env.failed=null;redraw();assert.equal(node('rfCompose').hidden,false)
});
