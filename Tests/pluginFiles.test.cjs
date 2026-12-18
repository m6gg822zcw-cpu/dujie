const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=name=>fs.readFileSync(path.join(__dirname,'../Web/'+name+'.js'),'utf8');
const host={};
vm.runInNewContext(source('pluginFiles'),host);
// Match package.py's extraction, with only browser APIs in the frame.
function inject(name,frame){
 const js=source(name),start=js.indexOf('function setupDJ'),end=js.indexOf('\n}',start)+2;
 return vm.runInNewContext('('+js.slice(start,end)+')',frame)
}
function fixture({basePath='ui/card.html',plugin=true,blocked=true}={}){
 const files=Object.assign(Object.create({'inherited.txt':'unavailable'}),{
  'ui/data.json':'{"name":"灯火"}','ui/空 白.txt':'海岸','ui/empty.txt':'',
  'ui/icon.png':'data:image/png;base64,AAH/Ag==','ui/echo.txt':'data:image/png;base64,AAH/Ag==',
  'data.json':'{"name":"root"}','scripts/config.json':'{"source":"entry"}'
 });
 const p={enabled:true,id:'org.demo',files,entryPaths:['scripts/main.js']};
 const c={p,basePath},boot={basePath,plugin:plugin?{id:p.id}:undefined};
 const requests=[],forwarded=[];
 const frame={Response,URL,Headers,atob,DOMException,
  fetch:async(...args)=>{forwarded.push(args);return new Response('original')}};
 frame.window=frame;
 const originalStorage={length:3};
 if(blocked)for(const key of ['localStorage','sessionStorage']){
  Object.defineProperty(frame,key,{configurable:true,get(){throw new DOMException('opaque','SecurityError')}})
 }else frame.localStorage=originalStorage;
 const rpc=async(method,args)=>{
  requests.push([method,...args]);
  if(method==='plugin.asset')return host.rfPluginAsset(c,args);
  if(method==='network.request')return {status:200,data:btoa('via network bridge'),headers:{}};
  throw Error('unexpected RPC: '+method)
 };
 const file={},network={},sdk={file,network};
 inject('services',frame)(sdk,rpc,boot);
 const prior=frame.fetch;
 inject('pluginFiles',frame)(sdk,rpc,boot);
 assert.equal(sdk.file,file);assert.equal(sdk.network,network);
 return {frame,fetch:frame.fetch,prior,c,p,requests,forwarded,originalStorage}
}

test('package fetch resolves relative, root and encoded paths against the host frame',async()=>{
 const {fetch,c,forwarded}=fixture();
 const r=await fetch('./data.json?v=3#note');
 assert.equal(r.status,200);assert.match(r.headers.get('Content-Type'),/^application\/json/);
 assert.deepEqual(await r.json(),{name:'灯火'});
 assert.equal(await (await fetch(encodeURIComponent('空 白.txt'))).text(),'海岸');
 for(const url of ['../data.json','/plugins/org.demo/data.json','plugins/org.demo/data.json']){
  assert.deepEqual(await (await fetch(url)).json(),{name:'root'})
 }
 assert.equal((await fetch('empty.txt')).status,200);
 assert.equal((await fetch('missing.json')).status,404);
 assert.equal((await fetch('../inherited.txt')).status,404);
 c.basePath='';
 assert.deepEqual(await (await fetch('config.json')).json(),{source:'entry'});
 assert.deepEqual(forwarded,[])
});

test('binary reads preserve bytes and MIME, HEAD omits the payload, text stays text',async()=>{
 const {fetch,c}=fixture();
 const image=await fetch('icon.png');
 assert.equal(image.headers.get('Content-Type'),'image/png');
 assert.deepEqual(Array.from(new Uint8Array(await image.arrayBuffer())),[0,1,255,2]);
 const head=await fetch('icon.png',{method:'head'});
 assert.equal(head.body,null);assert.equal(head.headers.get('content-type'),'image/png');
 assert.equal(host.rfPluginAsset(c,['icon.png','HEAD']).data,null);
 assert.equal(await (await fetch('echo.txt')).text(),'data:image/png;base64,AAH/Ag==')
});

test('no traversal, cross-plugin, write or expired access, including direct RPC calls',async()=>{
 const {fetch,c,p,forwarded,requests}=fixture();
 const initial=JSON.stringify(p.files);
 for(const url of ['../../data.json','..%2f../data.json','%2e%2e/%2e%2e/data.json','/plugins/org.other/data.json',
  '/plugins/org.demo/../org.other/data.json','plugins/org.demo.2/data.json','/etc/passwd','bad%5cpath','bad%00','%broken']){
  await assert.rejects(fetch(url))
 }
 const count=requests.length;
 await assert.rejects(fetch('data.json',{method:'POST'}));
 await assert.rejects(fetch('data.json',{body:'write'}));
 assert.equal(requests.length,count);
 for(const args of [['data.json','PUT'],['//other/file','GET'],['https://example.test/path','GET'],[null,'GET']]){
  assert.throws(()=>host.rfPluginAsset(c,args))
 }
 p.enabled=false;await assert.rejects(fetch('data.json'));
 p.enabled=true;c.dead=true;await assert.rejects(fetch('data.json'));
 assert.equal(JSON.stringify(p.files),initial);assert.deepEqual(forwarded,[])
});

test('preserves service bridge, normal URL handling and non-plugin fetch',async()=>{
 const {fetch,requests,forwarded}=fixture();
 const url='https://example.test/svc';
 assert.equal(await (await fetch(url,{method:'POST',body:'{}'})).text(),'via network bridge');
 assert.equal(requests[0][0],'network.request');assert.equal(requests[0][1],url);
 assert.equal(requests[0][2].body,'{}');
 for(const u of ['data:text/plain,ok','blob:null/example','http://example.test/','//example.test/file','file:///unavailable']){
  assert.equal(await (await fetch(u)).text(),'original');
  assert.equal(forwarded.at(-1)[0],u)
 }
 assert.equal(requests.length,1);
 const plain=fixture({plugin:false});
 assert.equal(plain.fetch,plain.prior);
 assert.equal(await (await plain.fetch('./data.json')).text(),'original');
 assert.equal(plain.requests.length,0)
});

test('abort propagates without a package read when pre-cancelled',async()=>{
 const {fetch,requests}=fixture();
 const a=new AbortController();a.abort();
 await assert.rejects(fetch('data.json',{signal:a.signal}),{name:'AbortError'});
 assert.equal(requests.length,0);
 const b=new AbortController(),pending=fetch('data.json',{signal:b.signal});
 b.abort();await assert.rejects(pending,{name:'AbortError'})
});

test('blocked storage is ephemeral, bounded and independent across frames and scopes',()=>{
 const {frame}=fixture(),store=frame.localStorage;
 assert.equal(store.getItem('missing'),null);
 store.setItem('count',1);store.title='船票';
 assert.equal(store.count,'1');assert.equal(store.getItem('title'),'船票');
 assert.equal(store.length,2);assert.equal(store.key(0),'count');assert.equal(store.key(2),null);
 assert.deepEqual(Object.keys(store),['count','title']);
 assert.equal(frame.sessionStorage.getItem('title'),null);
 assert.equal(fixture().frame.localStorage.getItem('title'),null);
 store.setItem('__proto__','literal');assert.equal(store.getItem('__proto__'),'literal');
 assert.equal(Object.getPrototypeOf(store),null);
 delete store.title;store.removeItem('count');assert.equal(store.length,1);
 store.clear();assert.equal(store.length,0);
 assert.throws(()=>store.setItem('large','x'.repeat(2*1024*1024)),{name:'QuotaExceededError'});
 const preserved=fixture({blocked:false});
 assert.equal(preserved.frame.localStorage,preserved.originalStorage)
});
