'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../Web/files.js'),'utf8');

function create(){
 const stats={encoded:0,decoded:0,checks:0,written:0},traffic=[];
 const app={URL,Uint8Array,TextEncoder,TextDecoder,lib:{},frontTemp:{},
  atob(s){stats.decoded++;return atob(s)},
  btoa(s){stats.encoded++;return btoa(s)},
  frontGuard(c){stats.checks++;if(c.dead)throw Error('stale')},
  async frontRequire(){if(app.denied)throw Error('permission')},
  persist(){stats.written++;return !app.noSpace},
  async djPickFiles(){return app.picked}
 };
 vm.createContext(app);vm.runInContext(source,app);
 function frame(c={p:{id:'paint'},s:{uuid:'blue'}}){
  const sdk={file:{},utils:{}};
  vm.runInNewContext('('+app.setupDJFiles.toString()+')')(sdk,async(method,args)=>{
   // Match the real bridge's JSON request and structured clone response.
   const wire=JSON.stringify(args);
   const out=await app.djFilesRPC(c,method,JSON.parse(wire));
   traffic.push({method,request:wire.length,response:JSON.stringify(out)?.length||0});
   return structuredClone(out)
  },{runtime:true});
  return {f:sdk.file,c}
 }
 return {app,frame,stats,traffic}
}

const note='state.json',utf8={scope:'chat',encoding:'utf8'};
const text=JSON.stringify({title:'青丘',data:'文'.repeat(96*1024)});
test('many panels decode a shared file once and poll via small host-validated replies',async()=>{
 const {app,frame,traffic,stats}=create();
 const {f}=frame(),b=frame().f;
 const file=await f.save(note,text,utf8);
 assert.equal(file,'files/chat/state.json');
 const encoded=stats.encoded;
 assert.equal(await f.load(file),text);
 assert.equal(await b.load(note,utf8),text);
 const checks=stats.checks;
 for(let i=0;i<24;i++){
  assert.equal(await f.load(note,utf8),text);
  assert.equal(await b.load(file),text)
 }
 assert.equal(stats.decoded,1);
 assert.ok(traffic.slice(-48).every(row=>row.response<100));
 assert.ok(stats.checks>=checks+48);
 const dates=Object.values(app.lib.djFileTimes)[0];dates[note]='2000-01-01T00:00:00.000Z';
 assert.equal(await f.save(note,text,utf8),file);
 assert.ok(traffic.at(-1).request<150);
 assert.equal(stats.encoded,encoded);assert.equal(stats.written,2);
 assert.notEqual(Object.values(app.lib.djFileTimes)[0][note],dates[note]);
 assert.equal(await b.load(file),text);
 assert.equal(stats.decoded,1);
 assert.equal(await app.djFilesRPC({p:{id:'paint'},s:{uuid:'blue'}},'file.load',[file]),text)
});
test('cross-frame changes, failed commits, imports, deletes and recreations invalidate precisely',async()=>{
 const {app,frame,traffic,stats}=create();
 const a=frame().f,b=frame().f;
 await a.save(note,text);assert.equal(await a.load(note),text);
 await b.save(note,'new');assert.equal(await a.load(note),'new');
 await a.save(note,text); // Its cached write receipt is stale, so the host needs the complete text.
 assert.ok(traffic.at(-2).request<150&&traffic.at(-1).request>text.length);
 assert.equal(await b.load(note),text);
 app.noSpace=true;
 await assert.rejects(b.save(note,'broken'));
 await assert.rejects(a.save(note,text));
 app.noSpace=false;
 assert.equal(await b.load(note),text);
 app.picked=[new File(['imported'],note)];
 await b.import({conflict:'overwrite'});
 assert.equal(await a.load(note),'imported');
 await b.delete(note);assert.equal(await a.load(note),null);
 await b.save(note,'imported');assert.equal(await a.load(note),'imported');
 const before=stats.decoded;
 Object.values(app.lib.frontFiles)[0][note]='legacy';
 assert.equal(await a.load(note),'legacy');
 assert.equal(await a.load(note,{encoding:'base64'}),btoa('legacy'));
 assert.equal(stats.decoded,before)
});
test('grant changes, scope, session and plugin id cannot be bypassed by recent file receipts',async()=>{
 const {app,frame}=create();
 const {f,c}=frame({s:{uuid:'s1'}});
 await f.save(note,text);await f.load(note);
 app.denied=true;
 await assert.rejects(f.load(note),/permission/);
 await assert.rejects(f.save(note,text),/permission/);
 app.denied=false;
 assert.equal(await f.load(note,'global'),null);
 assert.equal(await f.load(note,'tmp'),null);
 c.s.uuid='s2';assert.equal(await f.load(note),null);
 c.s.uuid='s1';assert.equal(await f.load(note),text);
 c.p={id:'other'};assert.equal(await f.load(note),null);
 c.dead=true;await assert.rejects(f.load(note),/stale/)
});
test('eviction and UTF-8 normalization never use stale or unnormalized values',async()=>{
 const {app,frame,traffic}=create(),{f}=frame();
 const original='\uFEFF'+text+'\uDC00';
 await f.save(note,original);
 assert.equal(await f.load(note),text+'\uFFFD');
 await f.save(note,original);
 assert.equal(await f.load(note),text+'\uFFFD');
 for(let n=0;n<31;n++)await f.save(n+'.txt',text);
 assert.ok(vm.runInContext('djFileTextUnits<=djFileTextBudget && djFileTextCache.size<=24',app));
 assert.equal(await f.load(note),text+'\uFFFD');
 assert.ok(traffic.at(-1).response>=text.length);
 assert.equal(await f.load(note),text+'\uFFFD');
 assert.ok(traffic.at(-1).response<100)
});
