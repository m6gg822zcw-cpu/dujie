'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const source=require('node:fs').readFileSync(__dirname+'/../build/combined.js','utf8');
const start=source.lastIndexOf('djInstall();Promise.all([djRestore(),window.DJEjs');
assert.ok(start>0);
const probe=new vm.Script(source.slice(0,start)+`
 window.hooks={rfStreamSafe,rfStreamSummary,drawScene,rfSend,rfStream,get state(){return rfState},set active(x){activeJob=x},setPermit(f){frontConfirm=f},setupTavoSDK,djGenerate,djInstall,djNetEvent,djFetch,frontPool,frontRunning,frontReceive,frontTransform,frontHasBlock,frontSections,frontDoc,frontRPC, get last(){return lastPlans},act,quill,world,chosen,liveStep,planRequests,personaInit,
 get lib(){return lib}, get playing(){return playing}, get doc(){return manuscript},get cast(){return casting},
 setKeys(keys){secrets=keys}};
})();`,{filename:'dujie-ios.cjs'});
const noop=()=>{},decode=s=>String(s??'').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&amp;','&');
function dom(){
 const base=new Map(),panel=new Map();
 function elem(id){
  const attrs={},n={id,value:'',hidden:['overlay','scene','loading','page'].includes(id),textContent:'',style:{setProperty:noop},classList:{add:noop,remove:noop,toggle:noop,contains:()=>false},dataset:{},parentElement:{},
   focus:noop,append:noop,remove:noop,scrollIntoView:noop,click:noop,querySelector:()=>elem(''),querySelectorAll:()=>[],addEventListener:noop,
   getAttribute:k=>attrs[k],setAttribute:(k,v)=>attrs[k]=v,replaceChildren(){this.innerHTML=''}};
  let markup='';
  Object.defineProperty(n,'innerHTML',{get:()=>markup,set:t=>{
   markup=t;if(id!=='dialog')return;
   panel.clear();
   // Match real modal lifetimes. Inputs disappear when the review replaces the edit form.
   for(const match of t.matchAll(/<([a-z0-9]+)\b([^>]*?\bid="([^"]+)"[^>]*)>/gi)){
    const [,tag,props,k]=match,field=elem(k);panel.set(k,field);
    const text=t.slice(match.index+match[0].length).split('</'+tag+'>')[0];
    for(const pair of props.matchAll(/([\w-]+)="([^"]*)"/g))field.setAttribute(pair[1],decode(pair[2]));
    field.value=field.getAttribute('value')||'';
    if(tag==='textarea')field.value=decode(text);
    if(tag==='select'){
     const opts=[...text.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
     field.value=(opts.find(r=>r[2].includes('selected'))||opts[0])?.[1]||''
    }
    if(k==='dlgTitle')field.textContent=text.replace(/<[^>]*>/g,'');
   }
  }});
  return n;
 }
 function node(id){
  if(/^(pen|npc|dlgTitle)/.test(id)&&id!=='npcBadge'&&id!=='pending')return panel.get(id)||null;
  if(!base.has(id))base.set(id,elem(id));return base.get(id)
 }
 return {node,document:{body:elem('body'),getElementById:node,createElement:elem,querySelector:()=>elem(''),querySelectorAll:()=>[],addEventListener:noop}};
}
const reply=t=>Response.json({choices:[{index:0,message:{role:'assistant',content:t},finish_reason:'stop'}]});
const hero={name:'冯渡',title:'灯船管事',desc:'珍藏一方朽印',personality:'慎言',opening:'请留下船票。'};
const seed='雨落盐田，浮岛北移。';
const manuscript='海岬每夜向北挪动一寸。';
function setup(handler=()=>reply(manuscript)){
 const {node,document}=dom(),calls=[],saved=[];
 const env={document,Response,Request,ReadableStream,Headers,DOMException,TextDecoder,TextEncoder,URL,AbortController,Blob,atob,btoa,crypto:global.crypto,clearTimeout,setTimeout:(f,ms,...a)=>setTimeout(f,ms,...a).unref(),
  localStorage:{setItem:(k,v)=>saved.push(v)},
  fetch:async(url,opts)=>{const call={url,req:JSON.parse(opts.body),accept:opts.headers.Accept,auth:opts.headers.Authorization,signal:opts.signal};calls.push(call);return handler(call,calls.length)}};
 env.window=env;probe.runInNewContext(env,{timeout:3000});
 const h=env.hooks;h.personaInit();
 Object.assign(h.lib.api,{live:true,stream:false,profiles:[0,1,2].map(i=>({name:'接口'+i,url:'https://channel'+i+'.example.test/v1',model:'mock'+i}))});
 h.setKeys([0,1,2].map(i=>'PRIVATE_STUB_'+i));
 const go=(action,id='')=>h.act(action,id,node(id));
 function write(){
  go('penNew');node('penTitle').value='北盐';node('penSeed').value=seed;
  node('penSource').value='2';node('penAuto').setAttribute('aria-pressed','true');
  node('penNotes').value='不提龙族';
 }
 return {node,calls,go,h,saved,write};
}

function pin(h,dispatch) {
 const p={id:'org.dj.test',enabled:true,permissions:['message','input','generate','variable']};
 h.lib.plugins=[p];
 const c={id:'live',p,s:h.playing,runtime:true,kind:'plugin',frame:{isConnected:true,remove:noop},calls:0,grants:new Set(),waits:{},run:true,ready:true};
 const requests=[];
 let port=c.port={postMessage(e){requests.push(e);if(e.handle){
  const v=dispatch(e);h.frontReceive(c,port,{data:JSON.stringify({handle:e.handle,value:v})})
 }},close(){}};
 h.frontRunning.set(p.id,c);h.frontPool.set(c.id,c);
 return {requests,c,p}
}
test('live assembled lifecycle: actual request and saved dialogue remain distinct, cleanup on exit',async()=>{
 const {go,h,calls,node}=setup(()=>reply('初始回答'));await go('start');go('skip');
 const {requests,c}=pin(h,e=>{
  switch(e.event){
   case 'input:beforeSend':return {text:'已检查'+e.data.text};
   case 'generation:prepare':return {text:'只给模型看',contexts:[{text:'额外资料',role:'system',position:{type:'atDepth',depth:1}}]};
   case 'generation:success':return {text:'最终回答'};
  }
 });
 node('say').value='有人吗';await go('send');
 assert.equal(calls.length,1);assert.deepEqual(JSON.parse(JSON.stringify(h.last[0].body)),calls[0].req);
 assert.ok(calls[0].req.messages.some(m=>m.content==='额外资料'));
 assert.ok(calls[0].req.messages.some(m=>m.content==='只给模型看'));
 const r=h.playing.history.at(-1);
 assert.equal(r.input,'已检查有人吗');assert.equal(r.wire[0].content,'最终回答');
 assert(!JSON.stringify(requests).includes('PRIVATE_STUB_'));assert(!JSON.stringify(requests).includes('example.test'));
 assert.ok(requests.some(e=>e.event==='message'&&e.data.message.content==='最终回答'));
 go('home');assert(c.dead);assert.equal(h.frontRunning.size,0);assert.equal(h.frontPool.size,0)
});
test('input cancel stops transport and history without altering draft',async()=>{
 const {go,h,calls,node}=setup();await go('start');go('skip');
 pin(h,e=>({text:e.data.text,cancelled:true,reason:'先检查'}));
 const n=h.playing.history.length;node('say').value='原文';await go('send');
 assert.equal(calls.length,0);assert.equal(h.playing.history.length,n);assert.equal(node('say').value,'原文')
});
test('block parser, generated srcdoc and scoped bridge lack host credentials',async()=>{
 const {go,h,calls}=setup();await go('start');go('skip');
 const pre='正文\n\x60\x60\x60html\n<button>试试</button>\n\x60\x60\x60\n\x60\x60\x60css\nbutton{color:red}\n\x60\x60\x60\n\x60\x60\x60js\nvoid 0\n\x60\x60\x60\n尾声';
 assert(h.frontHasBlock(pre));assert(!h.frontHasBlock('<心情>疑惑</心情>'));
 const src=h.frontSections(pre);assert.match(src,/<style>button/);assert.match(src,/<script>void/);assert.match(src,/尾声/);
 const {c,p}=pin(h,()=>({}));c.ticket='onlythis';c.src=src;
 const out=h.frontDoc(c);assert(!out.includes('PRIVATE_STUB_'));assert(!out.includes('example.test'));assert.match(out,/connect-src 'none'/);
 const script=out.match(/<script nonce="[^"]+">([\s\S]+?)<\/script>/)[1];new vm.Script(script);
 c.run=false;assert.match(h.frontDoc(c),/script-src 'nonce-/);c.run=true;
 h.setPermit(async(x,t,d)=>{throw Error(t)});await assert.rejects(h.frontRPC(c,'character.all',[]),/未声明此权限/);
 await assert.rejects(h.frontRPC(c,'variable.set',['__proto__.abc','a','plugin']),/无效/);
 await h.frontRPC(c,'variable.set',['one.two','v','plugin']);assert.equal(await h.frontRPC(c,'variable.get',['one.two','plugin']),'v');
 await h.frontRPC(c,'plugin.storage.set',['k',true]);assert.equal(await h.frontRPC(c,'plugin.storage.get',['k']),true);
 p.enabled=false;await assert.rejects(h.frontRPC(c,'plugin.storage.get',['k']),/已关闭/);
 assert.equal(calls.length,0)
})

test('assembled SDK stays standalone when serialized into an opaque frame',async()=>{
 const {h}=setup();
 const window={},fn=vm.runInNewContext('('+h.setupTavoSDK.toString()+')',{window,console,document:{},requestAnimationFrame(){return 1},addEventListener(){}});
 const calls=[];
 const sdk=fn({kind:'plugin',runtime:true,plugin:{id:'org.test',name:'Lab',locale:{hello:'hi'}}},async (path,args)=>{calls.push({path,args});return null},()=>{});
 assert.equal(sdk,window.tavo);
 for(const path of ['mcp.get','tool.isAvailable','ui.getInsets','plugin.registerFileProcessor','tts.play','image.generate','decision.evaluate','text.generate','file.export','message.variant.create','chat.current','memory.append','embedding.generate','vector.collection','theme.assets.export'])assert.equal(typeof path.split('.').reduce((o,k)=>o[k],sdk),'function',path);
 await sdk.text.generate('test');assert.equal(calls.at(-1).path,'generate');
 await sdk.file.load('a',{scope:'tmp',encoding:'base64'});assert.equal(calls.at(-1).args[1].encoding,'base64')
});
test('plugin trusted generation respects explicit context and settings',async()=>{
 const {h,calls,go}=setup(()=>reply('ok'));await go('start');go('skip');const {c}=pin(h,()=>({}));
 const seen=[];h.setPermit(async(x,title,detail)=>{seen.push(detail);return true});
 const out=await h.djGenerate(c,['抽选一件事',{settings:{temperature:0.3,topP:0.7}}]);
 assert.equal(out,'ok');assert.equal(calls[0].req.messages.length,1);assert.equal(calls[0].req.top_p,0.7);
 await h.djGenerate(c,['返回渡口',{context:true}]);assert.ok(calls[1].req.messages.length>1);
 assert.equal(seen.length,2);assert(!seen.join('').includes('PRIVATE_STUB'));
 assert.equal(h.playing.history.length,1)
});
test('iOS requests preserve multibyte streaming and cancellation, secrets stay out of persisted data',async()=>{
 const src=require('node:fs').readFileSync(__dirname+'/../build/combined.js','utf8');
 const end=src.lastIndexOf('djInstall();Promise.all([djRestore()');
 const {document}=dom(),requests=[];
 const env={document,TextDecoder,TextEncoder,URL,AbortController,Blob,atob,btoa,crypto:global.crypto,clearTimeout,setTimeout,Response,Request,ReadableStream,Headers,DOMException,
 location:{href:'file:///Web/index.html'},webkit:{messageHandlers:{dujie:{postMessage:async p=>{requests.push(p);return true}}}}};
 env.window=env;
 vm.runInNewContext(src.slice(0,end)+'window.T={djFetch,djNetEvent,djSaveNow};djCanSave=true;secrets=["DO_NOT_PERSIST"];})();',env);
 const {djFetch,djNetEvent,djSaveNow}=env.T;
 const result=djFetch('https://example.test/v1',{method:'POST',headers:{Authorization:'Bearer PRIVATE'},body:'{}'});
 const id=requests[0].args.id;
 djNetEvent({id,kind:'headers',status:200,headers:{'Content-Type':'text/event-stream'}});
 const buf=Buffer.from('开始 🌙 夜航\n');
 for(let i=0;i<buf.length;i+=2)djNetEvent({id,kind:'data',data:buf.subarray(i,i+2).toString('base64')});
 djNetEvent({id,kind:'done'});assert.equal(await (await result).text(),buf.toString());
 const ctrl=new AbortController();const res=djFetch('https://example.test/v1',{signal:ctrl.signal});ctrl.abort();
 await assert.rejects(res,/请求取消/);assert.equal(requests.at(-1).kind,'cancel');
 djSaveNow();assert.equal(requests.at(-1).kind,'save');assert(!JSON.stringify(requests.at(-1)).includes('DO_NOT_PERSIST'));
})


function toolReply(name,args){
 return Response.json({choices:[{index:0,message:{role:'assistant',content:null,tool_calls:[{type:'function',id:'tc1',function:{name,arguments:JSON.stringify(args)}}]},finish_reason:'tool_calls'}]})
}
test('opted-in web search: capability state, approval, isolated tool result and exact initial wire body',async()=>{
 const {go,h,calls,node}=setup((call,n)=>n===1?toolReply('tavo_web_search',{query:'码头',max_results:25}):n===2?Response.json({results:[{title:'北港',url:'https://example.test/a',content:'工具证据'}]}):reply('已抵达'));
 const c={frame:{isConnected:true}};
 assert.equal(await h.frontRPC(c,'tool.isEnabled',[]),false);
 h.lib.services={toolsEnabled:true,searchOn:true,search:{url:'https://search.example.test/service'}};
 assert.equal(await h.frontRPC(c,'tool.isAvailable',['tavo_web_search']),true);
 assert.equal(await h.frontRPC(c,'tool.isAvailable',['unknown']),false);
 await go('start');go('skip');
 const permits=[];h.setPermit(async(c,title,detail)=>{permits.push(detail);return true});
 node('say').value='渡口在哪里';await go('send');
 assert.equal(calls.length,3);assert.equal(permits.length,1);
 assert.equal(calls[0].req.tools[0].function.name,'tavo_web_search');
 assert.equal(calls[1].req.max_results,10);assert.equal(calls[1].auth,undefined);
 assert.equal(calls[2].req.messages.at(-1).tool_call_id,'tc1');
 assert.equal(calls[2].req.messages.at(-1).role,'tool');
 assert.match(calls[2].req.messages.at(-1).content,/工具证据/);
 assert.deepEqual(calls[0].req,JSON.parse(JSON.stringify(h.last[0].body)));
 assert.equal(h.playing.history.at(-1).wire[0].content,'已抵达');
 assert.ok(!JSON.stringify(h.playing.history).includes('工具证据'));
});
test('tool rejection does not call endpoint or append an answer',async()=>{
 const {go,h,calls,node}=setup(()=>toolReply('tavo_web_search',{query:'码头'}));
 h.lib.services={toolsEnabled:true,searchOn:true,search:{url:'https://search.example.test/service'}};
 await go('start');go('skip');const n=h.playing.history.length;
 h.setPermit(async()=>{throw Error('denied')});
 node('say').value='查资料';await go('send');
 assert.equal(calls.length,1);assert.equal(h.playing.history.length,n);
});
test('approved MCP tool uses the real service name, then returns a matching tool id to the model',async()=>{
 const {go,h,calls,node}=setup((call,n)=>{
  const o=call.req;
  if(n===1)return toolReply('mcp_notes_123',{id:25});
  if(!o.method)return reply('第 25 页');
  return Response.json({jsonrpc:'2.0',id:o.id,result:o.method==='initialize'?{protocolVersion:'2025-06-18'}:{content:[{type:'text',text:'已找到'}]}})
 });
 h.lib.services={toolsEnabled:true,mcp:{url:'https://my.example.test/mcp'},tools:[{enabled:true,name:'notes.read',spec:{name:'mcp_notes_123',parameters:{type:'object'}}}]};
 await go('start');go('skip');h.setPermit(async()=>true);
 node('say').value='读笔记';await go('send');
 assert.deepEqual(calls.map(x=>x.req.method),[undefined,'initialize','notifications/initialized','tools/call',undefined]);
 assert.equal(calls[3].req.params.name,'notes.read');
 assert.equal(calls[4].req.messages.at(-1).tool_call_id,'tc1');
 assert.equal(h.playing.history.at(-1).wire[0].content,'第 25 页')
})

test("503 rounds, fixed viewport, user actions, transcript integrity and paging",async()=>{
 const {node,h,go}=setup();h.lib.api.live=false;
 await go('start');go('skip');
 const top=h.state.memo.get(0).node;
 assert.equal((top.innerHTML.match(/class="rf-narration"/g)||[]).length,2);
 assert.match(top.innerHTML,/嘘，先别应。听。/);
 node('say').value='你刚才听到了吗？';await go('send');
 const second=h.state.memo.get(1).node;
 assert.equal(top,h.state.memo.get(0).node);
 assert.match(second.innerHTML,/rf-line rf-mine/);
 assert.equal(h.playing.history[1].input,'你刚才听到了吗？');
 assert.doesNotMatch(node('scene').innerHTML,/id="rfMode"/);node('say').value='雨停了，我俯下身。';await go('send');
 assert.equal(h.playing.history.at(-1).input,'雨停了，我俯下身。');
 assert.match(h.state.memo.get(2).node.innerHTML,/userline"><div data-rf-user="1" class="rf-narration"/);
 const src=h.playing.history.at(-1);
 for(let i=0;i<500;i++)h.playing.history.push({...src,frontKey:'round'+i});
 const original=JSON.stringify(h.playing.history);
 const start=performance.now();h.drawScene();
 console.log('projection for',h.playing.history.length,'rounds in Node',Math.round((performance.now()-start)*100)/100,'ms')
 assert.equal(h.state.memo.size,18);assert.equal(h.state.start,485);
 await go('rfOlder');assert.equal(h.state.end,485);await go('rfNewer');assert.equal(h.state.end,503);
 for(let i=0;i<31;i++)await go('rfOlder'); assert.equal(h.state.start,0);
 await go('rfLatest');assert.equal(h.state.end,503);assert.equal(h.state.memo.size,18);
 assert.equal(original,JSON.stringify(h.playing.history));
 go('home');assert.equal(h.state,null);
});
test('burst of 1500 deltas coalesces, draft and original model responses unaffected',async()=>{
 const {node,h,go}=setup();h.lib.api.live=false;await go('start');go('skip');
 const job={parts:new Map(),errs:new Map(),done:new Map(),input:'hi'};h.active=job;h.drawScene();
 let renders=0,screen='';
 Object.defineProperty(node('pending'),'textContent',{get(){return screen},set(t){renders++;screen=t}});
 const plans=[{key:'c0',name:'云昭'}];let input='';
 for(let i=0;i<1500;i++){input+='忆';job.parts.set('c0',input);h.rfStream(job,plans)}
 await new Promise(r=>setTimeout(r,118));console.log('1500 deltas =>',renders,'text updates');
 assert(renders<30);assert.equal(job.parts.get('c0').length,1500);assert.equal(screen,input)
});
test('model mixture of actions and dialogue leaves wire unchanged',async()=>{
 const text='云昭：她抬起头，低声说：“等我。”\\n裴朔：（点头）好。'.replace('\\n','\n');
 const {node,h,go}=setup(()=>reply(text));await go('start');go('skip');
 node('say').value='我能跟你走吗？';await go('send');const last=h.playing.history.at(-1);
 assert.equal(last.wire[0].content,text);
 const markup=h.state.memo.get(h.state.count-1).node.innerHTML;
 assert.match(markup,/rf-narration[^>]+>她抬起头，低声说/);
 assert.match(markup,/rf-bubble[^>]+>等我。/);assert.match(markup,/rf-bubble[^>]+>好。/);
 assert.match(markup,/rf-narration[^>]+>点头/);
});

test('real SSE through active receive and HTML display regex is visible before EOF; no partial is saved',async()=>{
 let stream;
 const {node,h,go,calls}=setup(()=>new Response(new ReadableStream({start(c){stream=c}}),{headers:{'content-type':'text/event-stream'}}));
 h.lib.api.stream=true;
 h.lib.regexScripts=[
  {placement:[2],timing:'receive',findRegex:'/受潮/g',replaceString:'沾水'},
  {placement:[2],timing:'display',findRegex:'/灯光/g',replaceString:'<span>灯火</span>'}
 ];
 await go('start');go('skip');
 const before=h.playing.history.length;
 const question='我走到船边，低声问道：“什么动静？”';
 node('say').value=question;
 const response=go('send');
 const wait=async predicate=>{
  for(let i=0;i<120;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10))}
  assert.fail('no intermediate delta: '+node('pending').textContent)
 };
 const send=(content,finish_reason=null)=>stream.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{index:0,delta:{content},finish_reason}]})+'\n\n'));
 await wait(()=>stream);
 assert.equal(calls[0].req.stream,true);
 assert.equal(calls[0].accept,'text/event-stream');
 send('<think>不显示');
 await new Promise(r=>setTimeout(r,85));
 assert.doesNotMatch(node('pending').textContent,/不显示/);
 send('</think><div>她提起受潮的灯，灯光摇曳。');
 await wait(()=>node('pending').textContent.includes('灯火摇曳'));
 assert.match(node('pending').textContent,/沾水/);
 assert.doesNotMatch(node('pending').textContent,/不显示|<span|<div/);
 assert.equal(h.playing.history.length,before);
 send('云昭轻声道：“跟上。”</div>');
 await wait(()=>node('pending').textContent.includes('跟上'));
 assert.equal(h.playing.history.length,before);
 send('','stop');stream.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));stream.close();
 await response;
 const last=h.playing.history.at(-1);
 assert.equal(last.input,question);
 assert.match(last.wire[0].content,/沾水的灯，灯光/);
 const view=h.state.memo.get(before).node.innerHTML;
 assert.match(view,/rf-bubble[^>]*>跟上。/);
 assert.match(view,/rf-bubble[^>]*>什么动静？/);
 assert.doesNotMatch(view,/不显示|front-frame/);
 assert.match(h.rfStreamSummary(),/3 段/);
 assert.equal(calls.length,1);
});
test('passive HTML footer and counters stay off the feed, while real HTML buttons retain an isolated frame',async()=>{
 const raw='<style>.novel{color:#322}</style><div class="novel"><p>云昭俯下身，低声说道：&ldquo;先别出声。&rdquo;她抬手指了指河面。</p><hr><small>字数：未知 | 楼层：1 | 校验：未校验</small></div>';
 const {h,go,node}=setup((c,n)=>reply(n===1?raw:'<section><button>点灯</button></section>'));
 await go('start');go('skip');
 node('say').value='什么动静？';await go('send');
 const current=()=>h.state.memo.get(h.state.count-1).node.innerHTML;
 assert.match(current(),/rf-bubble[^>]*>先别出声。/);
 assert.match(current(),/rf-narration[^>]+>云昭俯下身/);
 assert.match(current(),/rf-narration[^>]+>她抬手指了指河面/);
 assert.doesNotMatch(current(),/字数|校验|楼层|front-frame|novel/);
 assert.equal(h.playing.history.at(-1).wire[0].content,raw);
 node('say').value='我走过去';await go('send');
 assert.match(current(),/front-message rf-widget/);assert.doesNotMatch(current(),/front-bar|frontSource|frontSwitch/);
});
test('multiline JSON and XML are classified before line splitting, original wire remains intact',async()=>{
 const raw=JSON.stringify({content:[{action:'她收好船票。'},{speaker:'云昭',dialogue:'请上船。'}]},null,2);
 const {h,go,node}=setup((c,n)=>reply(n===1?raw:'<story>\n<action>灯熄灭了。</action>\n<dialogue name="裴朔">是风。</dialogue>\n</story>'));
 await go('start');go('skip');
 node('say').value='我伸手拉住她';await go('send');
 const view=()=>h.state.memo.get(h.state.count-1).node.innerHTML;
 assert.match(view(),/rf-narration[^>]+>她收好船票。/);
 assert.match(view(),/rf-name">云昭[\s\S]*rf-bubble[^>]*>请上船。/);
 assert.equal(h.playing.history.at(-1).wire[0].content,raw);
 node('say').value='等一等';await go('send');
 assert.match(view(),/rf-name">裴朔[\s\S]*rf-bubble[^>]*>是风。/);
});
test('code and unfinished marked-up reasoning never become executable streaming nodes',()=>{
 const {h}=setup();
 assert.equal(h.rfStreamSafe('<think>保留在隐藏段中'),'');
 assert.equal(h.rfStreamSafe('<style>body{color:red}</style><div>船慢慢靠岸。<scr'),'船慢慢靠岸。');
 assert.equal(h.rfStreamSafe('她走上石阶。<script>document.body.innerHTML="test";'),'她走上石阶。');
 assert.equal(h.rfStreamSafe('{"thinking":"hidden","story":[{"action":"抬头。"},{"dialogue":"你听'),'抬头。\n你听');
 assert.equal(h.rfStreamSafe('```html\n<p>灯亮了。</p>'),'灯亮了。')
});


test('a foldout, two speeches, narrative and stats stay separate inside a single regex-formatted reply',async()=>{
 const text='<梦境推演>\n面板内的测试文字\n</梦境推演>\n<正文>云昭把竹篙抵在石阶上。“留步。”她抬起竹篙。“走吧。”</正文>\n<字数楼层>字数：未知｜楼层：1｜校验：未校验</字数楼层>';
 const {h,node,go}=setup(()=>reply(text));
 h.lib.team=['c0'];
 h.lib.regexScripts=[
  ['/<梦境推演>([\\s\\S]*?)<\\/梦境推演>/g','<style>summary{color:pink}</style><details><summary>梦境推演</summary><pre>$1</pre></details>'],
  ['/<正文>([\\s\\S]*?)<\\/正文>/g','$1'],
  ['/<字数楼层>([\\s\\S]*?)<\\/字数楼层>/g','<div>$1</div>']
 ].map(([findRegex,replaceString])=>({placement:[2],timing:'display',findRegex,replaceString}));
 await go('start');go('skip');node('say').value='什么动静？';await go('send');
 for(const enabled of [true,false]){
  for(const rule of h.lib.regexScripts)rule.disabled=!enabled;
  h.drawScene();
  const view=h.state.memo.get(h.state.count-1).node.innerHTML;
  assert.equal((view.match(/rf-widget/g)||[]).length,1);
  assert.deepEqual(Array.from(view.matchAll(/class="rf-bubble"[^>]*>([^<]*)/g),m=>m[1]),['什么动静？','留步。','走吧。']);
  assert.equal((view.match(/class="rf-narration/g)||[]).length,2);
  assert.doesNotMatch(view,/面板内|楼层|校验|字数|style&gt;/);
  assert.equal(h.playing.history.at(-1).wire[0].content,text);
 }
 for(const partial of ['<梦境推演>面板内部','<style>.x{}</style><details><summary>标题</summary><pre>面板内部','<details>面板内部</details>听见没？<字数楼层>字数：未知']){
  const shown=h.rfStreamSafe(partial);
  assert.doesNotMatch(shown,/面板内|字数|标题/);
  if(partial.includes('听见没？'))assert.equal(shown,'听见没？')
 }
});

