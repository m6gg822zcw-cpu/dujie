'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const fs=require('node:fs'),path=require('node:path');
const native=fs.readFileSync(path.join(__dirname,'../Web/native.js'),'utf8');
function make(initial={}) {
 const errors=[],writes=[];
 const env={
  document:{hidden:false},frontNonce:require('node:crypto').randomBytes.bind(null,16),toast:s=>errors.push(s),
  window:null,lib:initial,revision:0,clearTimeout,setTimeout,
  webkit:{messageHandlers:{dujie:{async postMessage(m){
    if(m.kind==='load')return env.file??'';
    assert.equal(m.kind,'save');writes.push(m.args);
    if(env.save)return env.save(m.args);
    return true
  }}}}
 };
 const random=env.frontNonce;env.frontNonce=()=>random().toString('hex');
 env.window=env;
 vm.runInNewContext(native+'\nthis.api={djRestore,djSaveNow,djQueueSave,djSnapshot,djUnpackSnapshot};',env);
 return {env,errors,writes,...env.api}
}
const clean=value=>JSON.parse(JSON.stringify(value));
function state(){return {api:{profiles:[{url:'https://example.test/'}]},presets:[{name:'常用'}],team:['a']}}
function committed(packet,old={}){
 const assets=Object.fromEntries(packet.refs.map(id=>[id,packet.assets[id]??old.assets?.[id]]));
 for(const body of Object.values(assets))assert.equal(typeof body,'string');
 return packet.refs.length?{value:packet.value,nonce:packet.nonce,assets}:packet.value
}
test('legacy saves, deduplicated assets, bounded checkpoints and edits to a nested old turn',async()=>{
 const app=make(),lib=state();
 const img='data:image/png;base64,'+'A'.repeat(2*1024*1024),entry='x'.repeat(1024*1024);
 lib.plugins=[{files:{'main.js':entry},entry,cover:img,store:{last:0}}];
 lib.frontFiles={chat:{art:img}};
 lib.auto={history:Array.from({length:503},(_,i)=>({input:'楼层'+i,state:{flag:i},wire:[{content:'雨'.repeat(256)}]}))};
 const full=JSON.stringify(lib);
 app.env.file=full;
 await app.djRestore();
 assert.equal(await app.djSaveNow(),true);
 const first=app.writes[0],raw=committed(first);
 assert.equal(first.refs.length,2+Math.ceil(503/32));
 assert(!first.value.includes(entry));assert(!first.value.includes(img));
 assert.deepEqual(clean(app.djUnpackSnapshot(raw).state),lib);
 app.env.lib.plugins[0].store.last=1;app.env.revision++;
 await app.djSaveNow();
 const second=app.writes[1];
 assert.equal(Object.keys(second.assets).length,0);
 assert(JSON.stringify(second).length<8192);
 console.log('Snapshot transport bytes, plugin setting after 503 rounds:',Buffer.byteLength(full),'->',Buffer.byteLength(JSON.stringify(second)));
 const reopened=make();reopened.env.file=committed(second,raw);
 await reopened.djRestore();
 reopened.env.lib.auto.history[0].state.flag='edited';
 reopened.env.lib.auto.history.push({input:'最后一轮'});
 reopened.env.revision++;await reopened.djSaveNow();
 const edited=reopened.writes[0];assert.equal(Object.keys(edited.assets).length,2);
 const result=committed(edited,reopened.env.file);
 assert.deepEqual(clean(reopened.djUnpackSnapshot(result).state),clean(reopened.env.lib));
 assert.equal(reopened.errors.length,0)
});
test('missing resources suspend writes, interrupted writes do not commit any blob references',async()=>{
 const lib=state();lib.frontFiles={a:'灯'.repeat(40000)};
 const app=make(lib);await app.djRestore();
 app.env.save=async()=>{throw Error('storage unavailable')};
 assert.equal(await app.djSaveNow(),false);
 assert.equal(app.errors.length,1);
 app.env.save=null;await app.djSaveNow();
 assert.equal(Object.keys(app.writes[1].assets).length,1);
 const broken=make();broken.env.file={...committed(app.writes[1]),assets:{}};
 await broken.djRestore();
 assert.equal(broken.djQueueSave(),false);
 await broken.djSaveNow();assert.equal(broken.writes.length,0);
 assert.match(broken.errors.join(' '),/暂停写入/);
 const absent=make();absent.env.file='{';
 await absent.djRestore();assert.equal(absent.djQueueSave(),false)
});
test('background waits through the in-flight save and flushes the latest revision',async()=>{
 const app=make(state());await app.djRestore();
 let release;app.env.save=()=>new Promise(resolve=>{release=resolve});
 const old=app.djSaveNow();
 app.env.lib.team=['b'];app.env.revision++;
 app.env.document.hidden=true;
 assert.equal(app.djQueueSave(),true);
 const sleep=app.djSaveNow();
 assert.equal(app.writes.length,1);
 app.env.save=null;release(true);
 assert.equal(await sleep,true);await old;
 assert.equal(app.writes.length,2);
 assert.deepEqual(JSON.parse(app.writes[1].value).team,['b']);
 await app.djSaveNow();assert.equal(app.writes.length,2);
});
test('idle saves coalesce, keep arbitrary plugin data and do not wait forever during input',async()=>{
 const app=make(state());await app.djRestore();
 let idle,time=3000,next;
 app.env.Date={now:()=>time};
 app.env.setTimeout=(fn,ms)=>{next={fn,ms};return 10};
 app.env.requestIdleCallback=fn=>{idle=fn;return 44};
 app.env.cancelIdleCallback=()=>{idle=null};
 app.djQueueSave();assert.equal(next.ms,480);next.fn();assert.equal(typeof idle,'function');
 time+=2500;app.djQueueSave();assert.equal(idle,null);assert.equal(next.ms,0);
 next.fn();assert.equal(app.writes.length,1);
 const malformed='a'.repeat(32768)+'\uD800',sentinel='@rf:'+'f'.repeat(32)+':value';
 app.env.lib.data={malformed,sentinel,history:Array.from({length:40},()=>sentinel)};
 const {args}=app.djSnapshot(app.env.lib);
 assert.deepEqual(clean(app.djUnpackSnapshot(committed(args)).state),app.env.lib);
});
