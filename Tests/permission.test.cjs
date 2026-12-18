const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const {webcrypto}=require('node:crypto');
const source=['permission','files'].map(n=>fs.readFileSync(path.join(__dirname,'../Web/'+n+'.js'),'utf8')).join('\n');
const delay=()=>new Promise(r=>setTimeout(r,2));
function setup(){
 const document={createElement(tag){return {tag,style:{},children:[],appendChild(n){this.children.push(n)},showModal(){this.open=true},focus(){},close(){this.open=false},remove(){}}}};
 document.body=document.createElement('body');
 const e={document,URL,TextEncoder,crypto:webcrypto,frontDialog:null,frontPool:new Map(),persist:()=>true,
  frontGuard(c){if(c.dead)throw Error('当前页面已关闭')}};
 vm.runInNewContext(source,e);
 const p={id:'alpha',rfInstall:'install-1',name:'测试'};
 function frame(plugin=p){
  const c={p:plugin,ticket:'1'};
  e.frontPool.set(c,c);
  return c
 }
 async function buttons(){
  for(let i=0;i<200&&!e.frontDialog?.open;i++)await delay();
  assert.ok(e.frontDialog?.open,'expected a prompt');
  const list={};
  function visit(n){if(n.tag==='button')list[n.textContent]=n;for(const child of n.children)visit(child)}
  visit(e.frontDialog);return list
 }
 async function click(label){
  const items=await buttons();
  assert.ok(items[label],label+' missing');items[label].onclick()
 }
 return {e,p,frame,buttons,click}
}
test('same-page grants coalesce, revoke clears live grants and installations never inherit',async()=>{
 const {e,p,frame,click}=setup();
 const requireHistory=c=>e.frontRequire(c,'history','读取当前对话和角色资料');
 const c=frame();
 const pending=Promise.all([requireHistory(c),requireHistory(c),requireHistory(frame())]);
 await click('允许并不再询问');await pending;
 assert.equal(e.document.body.children.length,1);
 const [entry]=e.rfPermissionList(p);
 assert.equal(entry.key.length,64);
 assert.equal(e.rfPermissionList({...p,rfInstall:'install-2'}).length,0);
 assert.equal(e.rfPermissionList({...p,id:'beta'}).length,0);
 e.rfPermissionRevoke(p,entry.key);
 const next=requireHistory(c);await click('允许本页');await next;
 await requireHistory(c);
 assert.equal(e.rfPermissionList(p).length,0);
 assert.equal(e.document.body.children.length,2)
});
test('network permissions follow method and canonical origin only, never details',async()=>{
 const {e,p,frame,click}=setup();
 const send=(method,url)=>e.frontConfirm(frame(),'允许插件发送网络请求？',method+' '+url+'\n私人数据',{op:'network',url,method});
 const a=send('POST','https://A.example:443/private?token=secret');
 await click('允许并不再询问');await a;
 await send('POST','https://a.example/new');
 assert.doesNotMatch(JSON.stringify(p.rfPermissions),/private|secret|token|私人数据/);
 for(const [method,url] of [['GET','https://a.example'],['POST','https://a.example:8888'],['POST','https://b.example']]){
  const req=send(method,url);await click('允许一次');await req
 }
 assert.equal(e.rfPermissionList(p).length,1);
 e.rfPermissionRevoke(p);assert.equal(e.rfPermissionList(p).length,0)
});
test('different model, provider, tools, MCP target, vector, message and regex operation get distinct rights',async()=>{
 const {e,p,frame,click}=setup();
 const url='https://api.example/private';
 const model={op:'model',url,model:'alpha-private',provider:'openai'};
 const tool={op:'mcp',url,method:'tools/call',tool:'private-tool'};
 const ops=[model,{...model,provider:'custom'},{...model,model:'beta'},{...model,tools:true},{...model,op:'embedding'},
  tool,{...tool,tool:'bar'},{...tool,relay:true},{...tool,url:url+'2'},
  {op:'message.update'},{op:'message.delete'},{op:'regex.delete',area:'chat'},{op:'regex.delete',area:'global'},
  {op:'vector',method:'remove',area:'chat'},{op:'vector',method:'remove',area:'global'}];
 for(const op of ops){
  const req=e.frontConfirm(frame(),'请求授权','私人数据',op);await click('允许并不再询问');await req;
  await e.frontConfirm(frame(),'请求授权','另一条数据',op)
 }
 assert.equal(e.rfPermissionList(p).length,ops.length);
 assert.doesNotMatch(JSON.stringify(p.rfPermissions),/private|私人数据/)
});
test('denial only affects the pending request and file prompts are never skipped',async()=>{
 const {e,p,frame,click}=setup(),c=frame();
 const one=assert.rejects(e.frontRequire(c,'input','读取输入框'),/拒绝/);
 const two=e.djFilePrompt(c,'confirm',['选取文件？']);
 const three=e.frontRequire(c,'history','读取消息');
 await click('拒绝');await one;
 await click('确定');assert.equal(await two,true);
 await click('允许本页');await three;
 assert.equal(e.rfPermissionList(p).length,0);
 const next=e.frontRequire(c,'input','读取输入框');await click('允许本页');await next
});
test('queued requests are discarded on frame closure, non-plugin scripts receive no permanent rights',async()=>{
 const {e,frame,buttons,click}=setup(),c=frame();
 const pending=Promise.allSettled([e.frontRequire(c,'input','输入'),e.frontRequire(c,'history','消息')]);
 await buttons();c.dead=true;c.cancelPermit();
 assert.ok((await pending).every(x=>x.status==='rejected'));
 const msg=e.frontConfirm(frame(null),'删除对话和关联存档？','消息');
 assert.equal((await buttons())['允许并不再询问'],undefined);
 await click('允许一次');await msg;
 assert.equal(e.frontDialog,null)
});
test('a chat action is isolated by local/live mode and by all configured providers',async()=>{
 const {e,p,frame,click}=setup(),c=frame();
 c.s={live:false,ids:['sun','moon']};
 e.lib={api:{multi:true,map:{sun:0,moon:1},profiles:[
  {url:'https://a.example',model:'one'},{url:'https://b.example',model:'two'}]}};
 const send=()=>e.frontConfirm(c,'提交','内容',{op:'send'});
 for(const change of [()=>{},()=>c.s.live=true,()=>e.lib.api.profiles[1].model='three']){
  change();
  const req=send();await click('允许并不再询问');await req;await send()
 }
 assert.equal(e.rfPermissionList(p).length,3)
});
test('closing a file sheet discards requests from the same document without blocking other frames',async()=>{
 const {e,frame,buttons,click}=setup(),c=frame();
 const cancelled=Promise.allSettled([e.djFilePrompt(c,'confirm',['继续？']),e.frontRequire(c,'history','读取消息')]);
 const other=e.frontRequire(frame(),'input','输入框');
 await buttons();c.dead=true;c.cancelPermit();
 assert.ok((await cancelled).every(x=>x.status==='rejected'));
 await click('允许本页');await other;
 assert.equal(e.frontDialog,null)
});
