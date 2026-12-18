'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),crypto=require('node:crypto').webcrypto;
const text=fs.readFileSync(__dirname+'/../Web/processors.js','utf8');
const ctx=vm.createContext({TextEncoder,TextDecoder,AbortController,crypto,btoa,atob,console,
 frontNonce:()=>crypto.randomUUID(),persist(){},plugValidKey:k=>!['__proto__','prototype','constructor'].includes(k)});
vm.runInContext(text,ctx);
const file={name:'青丘.TXT',size:6,type:'TEXT/Plain; charset=UTF-8',async arrayBuffer(){return new TextEncoder().encode('渡界').buffer}};
const item={id:'paper',extensions:['Txt'],mimeTypes:['text/plain'],entry:['first.js','second.js']};
const fixture=()=>({
 id:'example.paper',version:'1.0.1',name:'纸页',enabled:true,permissions:['file'],config:{suffix:'令'},defaults:{first:3},
 manifest:{name:{$t:'name'},contributes:{fileProcessors:[item]}},locale:{greeting:'你好，{name}'},localeName:'zh-CN',supportedLocales:['en','zh-CN'],
 files:{
  'first.js':"const prefix=tavo.plugin.i18n.t('greeting',{name:'狐'});",
  'second.js':"tavo.plugin.registerFileProcessor('paper',{async extract(file,{signal}){const raw=await tavo.file.load(file.path,{encoding:'utf8'});return {content:prefix+raw+tavo.plugin.config.get('suffix')}}})"
 }
});
function sandbox(p=fixture(),rule=item){
 const boot=ctx.djProcessorBoot(p,rule),sdk={plugin:{}};
 const run=ctx.setupDJProcessors(sdk,null,boot);
 const ctrl=new AbortController();
 const dispatch=async(id=rule.id)=>run(id,{path:'files/tmp/current',name:file.name,mimeType:file.type,size:file.size},await file.arrayBuffer(),ctrl.signal);
 return {boot,sdk,ctrl,dispatch,register:handler=>sdk.plugin.registerFileProcessor(rule.id,handler)}
}
test('Manifest order, MIME/extension matching, enabled scope and per-call VM',async()=>{
 const p=fixture();
 assert(ctx.djProcessorMatches(item,file));
 assert(ctx.djProcessorMatches({mimeTypes:item.mimeTypes},file));
 assert(ctx.djProcessorMatches({extensions:item.extensions},file));
 assert(!ctx.djProcessorMatches(item,{...file,name:'test.bin',type:'application/octet-stream'}));
 assert.equal(ctx.djProcessorCandidates(file,[p,{...p,enabled:false}]).length,1);
 const script=ctx.djProcessorSource(p,item),boot=ctx.djProcessorBoot(p,item);
 assert(script.indexOf('const prefix=')<script.indexOf('registerFileProcessor'));
 const listeners={},output=[];
 const job=vm.createContext({TextDecoder,TextEncoder,AbortController,console,btoa,send:v=>output.push(v),addEventListener:(k,fn)=>listeners[k]=fn});
 job.self=job;
 vm.runInContext('('+ctx.djProcessorVM.toString()+')('+ctx.setupDJProcessors.toString()+','+JSON.stringify(boot)+',send);\n'+script,job);
 assert.equal(job.tavo.chat,undefined);assert.equal(job.tavo.input,undefined);assert.equal(job.tavo.plugin.on,undefined);
 await listeners.message({data:{type:'extract',file:{path:'files/tmp/test.txt'},buffer:await file.arrayBuffer()}});
 assert.equal(output.length,1);assert.equal(output[0].content,'你好，狐渡界令');
 await listeners.message({data:{type:'extract',file:{path:'files/tmp/test.txt'},buffer:await file.arrayBuffer()}});
 assert.equal(output.length,1)
});
test('Scope permits only this input for as long as extract() is active',async()=>{
 const {sdk,register,dispatch}=sandbox();
 assert.throws(()=>sdk.plugin.registerFileProcessor('mystery',{extract(){}}),/声明/);
 const unload=register({async extract(f){
  const get=opt=>sdk.file.load(f.path,{encoding:opt});
  assert.deepEqual([...(await get('bytes'))],[...new TextEncoder().encode('渡界')]);
  assert.equal(await get('base64'),Buffer.from('渡界').toString('base64'));
  assert.equal(await get('utf8'),'渡界');
  await assert.rejects(sdk.file.load('files/chat/private.png'),/当前文件/);
  await assert.rejects(get('invalid'),/编码/);
  return {content:'\r\n\n渡界\t'}
 }});
 assert.equal((await dispatch()).content,'\r\n\n渡界\t');
 await assert.rejects(sdk.file.load('files/tmp/current'),/当前文件/);
 unload();assert.equal((await dispatch()).skip,true)
});
test('No file declaration denies reads, abort propagates and results must contain text',async()=>{
 const no=sandbox({...fixture(),permissions:[]});
 no.register({async extract(f){await no.sdk.file.load(f.path);return {content:'not allowed'}}});
 await assert.rejects(no.dispatch(),/当前文件/);
 const bad=sandbox();bad.register({extract:async()=>({error:'bad'})});await assert.rejects(bad.dispatch(),/content/);
 const cancel=sandbox();cancel.register({async extract(f,{signal}){cancel.ctrl.abort();assert(signal.aborted);return {content:'late'}}});
 await assert.rejects(cancel.dispatch(),/已取消/);
});
test('Disabled registrations are skipped, unsupported tries the next handler and timeout stops',async()=>{
 const p=fixture(),candidates=Array.from({length:3},()=>({p,item}));
 const abort=new AbortController(),run=(fn)=>ctx.djProcessorExtract(file,candidates,abort.signal,false,fn);
 let n=0;
 const result=await run(async()=>{
  if(++n===1)return {skip:true};
  if(n===2)throw Object.assign(Error('no'),{code:'unsupported_format'});
  return {content:' exact\n'}
 });
 assert.equal(result.content,' exact\n');
 n=0;
 await assert.rejects(run(async()=>{n++;throw Object.assign(Error('超时'),{code:'timeout'})}),/超时/);
 assert.equal(n,1);
 assert.equal(await run(async()=>({skip:true})),null);
 await assert.rejects(run(async()=>{throw Object.assign(Error('格式'),{code:'unsupported_format'})}),/全部候选/);
 abort.abort();await assert.rejects(run(async()=>({content:'late'})),/取消/)
});
test('Config defaults, independent snapshot, language change notification and cache keys',async()=>{
 const p=fixture();const s=sandbox(p);
 assert.equal(s.sdk.plugin.config.get('missing'),null);assert.equal(s.sdk.plugin.config.get('first'),3);
 const local=s.sdk.plugin.config.all();local.first=123;
 assert.equal(s.sdk.plugin.config.get('first'),3);
 const prior=await ctx.djProcessorFingerprint(p,item,file);
 assert.equal(prior,await ctx.djProcessorFingerprint(p,item,file));
 p.config.suffix='纸';assert.notEqual(prior,await ctx.djProcessorFingerprint(p,item,file));
 p.config.suffix='令';p.manifest.localization={resources:{'en':'en.json','zh-CN':'zh.json'}};
 p.files['en.json']='{"name":"Paper"}';p.files['zh.json']='{"name":"纸页"}';p.defaultLocale='zh-CN';
 const events=[];ctx.frontPool=new Map([[1,{ready:true,p}],[2,{ready:true,p:fixture()}]]);
 ctx.frontEmit=(c,ev,data)=>events.push({ev,data});
 ctx.DJTpg={localized:(pkg,s)=>s,text:(pkg,v)=>v?.$t?pkg.locale[v.$t]:''};
 ctx.djSetPluginLocale(p,'en');assert.equal(p.name,'Paper');assert.equal(p.config.suffix,'令');
 assert.deepEqual(events.map(e=>e.ev),['config','locale']);
 assert.notEqual(prior,await ctx.djProcessorFingerprint(p,item,file));
 assert.throws(()=>ctx.djSetPluginLocale(p,'unknown'),/语言/)
});
test('Insets expose no frame handles and sanitize hidden frame state',async()=>{
 const c={p:fixture(),frame:{getBoundingClientRect:()=>({height:0})}};
 assert.equal((await ctx.djProcessorsRPC(c,'processor.insets',[])).bottomInput,0);
 await assert.rejects(ctx.djProcessorsRPC({...c,mid:1},'processor.insets',[]),/不支持/);
 await assert.rejects(ctx.djProcessorsRPC(c,'processor.load',[]),/不支持/)
});
test('A normal plugin gets an opt-in registration API and null on unknown configuration keys',()=>{
 const p=fixture();
 const sdk={plugin:{config:{get:k=>p.config[k],all:()=>p.config}}};
 const normal={plugin:p,kind:'plugin'};
 ctx.setupDJProcessors(sdk,null,normal);
 assert.equal(sdk.plugin.config.get('suffix'),'令');assert.equal(sdk.plugin.config.get('missing'),null);
 assert.equal(typeof sdk.plugin.registerFileProcessor('paper',{extract(){}}),'function');
 assert.equal(sdk.file,undefined)
});


test('Disposable iframe fallback runs an ordered source bundle and keeps payload outside srcdoc',async()=>{
 const p=fixture(),main={},listeners=new Map(),cleanups=[];
 const world=vm.createContext({
  TextEncoder,TextDecoder,btoa,AbortController,console,URL,parent:main,
  addEventListener(k,fn){if(!listeners.has(k))listeners.set(k,new Set());listeners.get(k).add(fn)},
  removeEventListener(k,fn){listeners.get(k)?.delete(fn)},
  postMessage(data){queueMicrotask(()=>[...listeners.get('message')||[]].forEach(fn=>fn({source:world,data})))},
  document:{currentScript:{nonce:'abc'},createElement(){return {}},body:{append(s){vm.runInContext(s.textContent,world)}}}
 });
 world.self=world;
 let frame;
 const host={frontNonce:()=>crypto.randomUUID(),AbortController,MessageChannel,TextEncoder,TextDecoder,plugById:()=>p,
  document:{
   createElement(tag){
    assert.equal(tag,'iframe');
    return frame={setAttribute(k,v){this[k]=v},remove(){cleanups.push(true)},contentWindow:{postMessage(data,origin,ports){
     for(const fn of [...listeners.get('message')||[]])fn({source:main,data,ports})
    }}}
   },
   body:{appendChild(f){const code=f.srcdoc.match(/<script nonce="[^"]+">([\s\S]+)<\/script>/)[1];vm.runInContext(code,world);f.onload()}}
  }};
 vm.createContext(host);vm.runInContext(text,host);
 const result=await host.djProcessorSandboxRun(p,item,file,new AbortController().signal);
 assert.equal(result.content,'你好，狐渡界令');assert.deepEqual(cleanups,[true]);
 assert.equal(frame.sandbox,'allow-scripts');assert.match(frame.srcdoc,/connect-src 'none'/);
 assert(!frame.srcdoc.includes('青丘.TXT'));assert(!frame.srcdoc.includes('registerFileProcessor'));
});

