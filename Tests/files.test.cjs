
const assert=require('node:assert/strict'),{test}=require('node:test'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../Web/files.js'),'utf8');
function create(){
 const env={File,URL,Uint8Array,TextEncoder,TextDecoder,atob,btoa,lib:{},frontTemp:{},persist:()=>true,frontGuard:c=>{if(c.dead)throw Error('expired')},frontRequire:async()=>true,frontConfirm:async()=>true,djExportFile:async (...args)=>env.last=args,djPickFiles:async()=>env.picked};
 vm.createContext(env);vm.runInContext(source,env);
 const c={p:{id:'demo',permissions:['file']},s:{uuid:'river'}};
 const run=(method,...args)=>env.djFilesRPC(c,method,args);
 const sdk={file:{},utils:{}};
 vm.runInNewContext('('+env.setupDJFiles.toString()+')',{URL})(sdk,(method,args)=>run(method,...args),{runtime:true});
 return {env,c,run,sdk,f:sdk.file}
}
const plain=x=>JSON.parse(JSON.stringify(x));
test('virtual storage normalizes paths and round trips encoded content',async()=>{
 const {f}=create();
 const path=await f.save('灯.txt','试试风向');
 assert.equal(await f.load(path),'试试风向');
 assert.equal(f.url('灯.txt'),path);assert.equal(f.url(path),path);
 assert.equal(await f.save('x.jpg','AAH/Ag==',{encoding:'base64',scope:'global'}),'files/global/x.jpg');
 assert.equal(await f.load('files/global/x.jpg',{encoding:'dataUrl'}),'data:image/jpeg;base64,AAH/Ag==');
 await f.save('url.txt','data:image/png;base64,QQ==',{encoding:'utf8'});
 assert.equal(await f.load('url.txt'),'data:image/png;base64,QQ==');
 await f.save('empty.txt','');assert.equal(await f.load('empty.txt'),'');assert(await f.exists('empty.txt'));
 await f.delete('empty.txt');assert.equal(await f.load('empty.txt'),null);assert.equal(await f.exists('empty.txt'),false)
});
test('file.list is sorted and paged and scopes isolate plugins and sessions',async()=>{
 const {c,f}=create();
 for(const x of ['c','a','b'])await f.save(x+'.txt','江');
 let page=await f.list({limit:1});assert.equal(page.files[0].name,'a.txt');
 assert.equal(page.files[0].size,3);assert.equal(page.files[0].mimeType,'text/plain');assert(Date.parse(page.files[0].modifiedAt));
 assert.equal(page.nextCursor,'files/chat/a.txt');
 await assert.rejects(f.list({scope:'tmp',cursor:page.nextCursor}));
 page=await f.list({cursor:page.nextCursor});assert.deepEqual(plain(page.files.map(x=>x.name)),['b.txt','c.txt']);assert(!page.nextCursor);
 await f.save('z','global',{scope:'global'});await f.save('q','local',{scope:'tmp'});
 c.s.uuid='other';assert.equal(await f.load('a.txt'),null);assert.equal(await f.load('z','global'),'global');assert.equal(await f.load('files/tmp/q'),'local');
 c.p.id='other';assert.equal(await f.load('z','global'),null)
});
test('system import is atomic, handles duplicate policies and cancellation',async()=>{
 const {env,f}=create();
 const incoming=(name,text)=>new File([text],name,{type:'text/plain'});
 env.picked=[incoming('a.txt','old'),incoming('a.txt','new')];
 const r=await f.import({multiple:true,extensions:['txt']});
 assert.equal(r.length,2);assert.equal(r[1].name,'a (1).txt');assert.equal(r[1].size,3);
 assert.equal(await f.load(r[1].path),'new');
 env.picked=[incoming('b.txt','x'),incoming('a.txt','oops')];
 await assert.rejects(f.import({multiple:true,conflict:'error'}));assert.equal(await f.load('b.txt'),null);
 await f.import({multiple:true,conflict:'overwrite'});assert.equal(await f.load('a.txt'),'oops');
 await assert.rejects(f.import({multiple:true,extensions:['jpg']}));
 env.picked=[];assert.deepEqual(plain(await f.import()),[]);
 env.picked=[incoming('a.txt','late')];env.persist=()=>false;
 await assert.rejects(f.import({conflict:'overwrite'}));assert.equal(await f.load('a.txt'),'oops')
});
test('file.export uses raw bytes for paths, explicit UTF8 for text; legacy base64 first',async()=>{
 const {env,sdk,f}=create();
 await f.export('note','QUJD');assert.equal(new TextDecoder().decode(env.last[1]),'QUJD');
 await sdk.utils.export('note','QUJD');assert.equal(new TextDecoder().decode(env.last[1]),'ABC');
 const path=await f.save('a.png','data:image/png;base64,AP8=');
 await f.export(path);assert.equal(env.last[0],'a.png');assert.deepEqual(Array.from(env.last[1]),[0,255]);assert.equal(env.last[2],'image/png')
});
test('paths, invalid encoding, stale sessions and unapproved downloads are rejected',async()=>{
 const {env,c,f}=create();
 for(const name of ['constructor','../b','/a','a:b','a\\x','a/../z'])await assert.rejects(f.save(name,'x'));
 await assert.rejects(f.load('files/global/x','chat'));await assert.rejects(f.save('x','?!',{encoding:'base64'}));
 await assert.rejects(f.list({limit:0}));await assert.rejects(f.list({unexpected:true}));
 let count=0;env.djRemoteBytes=async()=>{count++;return {bytes:new Uint8Array([1]),mime:'image/png'}};
 env.frontConfirm=async()=>false;await assert.rejects(f.save('pic','https://example.org/pic'));assert.equal(count,0);
 env.frontConfirm=async()=>true;await f.save('pic','https://example.org/pic');assert.equal(count,1);
 c.dead=true;await assert.rejects(f.load('pic'))
});
test('hidden utility calls use host RPC; image elements normalized before messaging',async()=>{
 const {env}=create(),calls=[],sdk={file:{},utils:{}};
 env.setupDJFiles(sdk,async (path,args)=>calls.push({path,args}),{runtime:true});
 await sdk.utils.preview({getAttribute:()=> 'files/chat/test.png'});assert.equal(calls[0].args[0],'files/chat/test.png');
 await sdk.utils.ask({question:'来者何人？'});assert.equal(calls[1].path,'utils.ask');
 const spec=env.djFilePromptSpec('ask',[{question:'选谁？',options:[{value:'fog',label:'雾'},'江'],defaultValue:'fog',allowOther:false}]);
 assert.equal(spec.options.length,2);assert.equal(spec.selected,'fog');assert.equal(spec.custom,false);
 assert.throws(()=>env.djFilePromptSpec('ask',[{question:'?',options:['a',' a ']}]));
 assert.throws(()=>env.djFilePromptSpec('ask',[{question:'?',allowOther:false}]))
})
