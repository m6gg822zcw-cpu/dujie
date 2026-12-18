
function setupDJServices(sdk,rpc,boot){
 const call=path=>(...args)=>rpc(path,args);
 sdk.tool={isAvailable:call('tool.isAvailable'),isEnabled:call('tool.isEnabled')};
 sdk.decision={isAvailable:call('decision.isAvailable'),evaluate:call('decision.evaluate')};
 sdk.mcp={list:call('mcp.list'),async get(id){
  const service=await rpc('mcp.get',[id]);if(!service)return null;
  for(const op of ['listTools','callTool','listResources','readResource','listPrompts','getPrompt'])service[op]=(...a)=>rpc('mcp.'+op,[id,...a]);
  return service
 }};
 if(boot.plugin){
  const first=window.fetch?.bind(window);
  window.fetch=async(url,opt={})=>{
   const u=typeof url==='string'?url:url?.url||String(url);
   if(!/^https:\/\//i.test(u))return first(url,opt);
   if(opt.signal?.aborted)throw Error('请求已取消');
   if(opt.body&&typeof opt.body!=='string')throw Error('仅支持文本或 JSON 请求体');
   const result=await rpc('network.request',[u,{method:opt.method||'GET',headers:Object.fromEntries(new Headers(opt.headers||{})),body:opt.body}]);
   if(opt.signal?.aborted)throw Error('请求已取消');
   return new Response([204,205,304].includes(result.status)?null:Uint8Array.from(atob(result.data),v=>v.charCodeAt(0)),{status:result.status,headers:result.headers})
  }
 }
}
const djLabels={search:'网页搜索',image:'图片生成',decision:'决策服务',mcp:'MCP 服务'};
const djServiceURLs=()=>Object.fromEntries(Object.keys(djLabels).map(k=>[k,lib.services?.[k]?.url||'']));
let djMcpState=null;
function djServiceURL(url){
 const u=new URL(url);
 if((u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))||u.username||u.password||u.hash||u.search)throw Error('请使用不带账号、查询参数和密钥的 HTTPS 接口地址');
 return u.href
}
async function djServices(){
 let voices=[];
 if(djPort)voices=await djNative('voices');
 const settings=lib.services||{},names=[...roster().map(v=>[v.id,v.name]),...personaList().map(v=>[v.id,'用户 · '+v.name])];
 const box=Object.entries(djLabels).map(([k,label])=>{
  const p=settings[k]||{};
  return `<details class="advanced"><summary>${label}　${p.url?'已配置':'未配置'}</summary><div class="stack">
  <p class="hint">${{search:'填写搜索接口的完整地址，支持 POST JSON 和 Bearer 密钥，请求包含 query 与 max_results，返回结果数组或 results 字段。模型名称可留空。',image:'填写兼容 OpenAI 的图片生成完整地址，支持 JSON、Base64 或 HTTPS 图片结果。',decision:'填写接收 state 和 questions、返回 model 和 answers 的决策接口。',mcp:'支持单个 Streamable HTTP 服务，插件可读取目录。每次调用工具都会单独确认。'}[k]}</p>
  <label>完整请求地址<input id="djUrl${k}" autocomplete="off" autocapitalize="off" type="url" placeholder="https://…" value="${esc(p.url||'')}"></label>
  <label>${k==='mcp'?'服务名称':'模型名称'}<input id="djModel${k}" autocapitalize="off" value="${esc(p.model||'')}"></label>
  <label>密钥<input id="djKey${k}" autocomplete="off" type="password" placeholder="可选，地址变化时清空"></label></div></details>`
 }).join('');
 const options=voices.sort((a,b)=>Number(b.language.startsWith('zh'))-Number(a.language.startsWith('zh'))).map(v=>'<option value="'+esc(v.id)+'">'+esc(v.name+' · '+v.language)+'</option>').join('');
 modal('原生服务与密钥','gear',`<p class="hint">iOS 17+　·　渡界 4.0<br>资料保存在设备内。服务请求由系统网络发送，插件无法直接读取接口密钥。</p>
 ${switcher('djVault','在本机钥匙串记住密钥',!!lib.vault)}
 <p class="hint">保存后生效。关闭并保存会清除钥匙串副本，当前使用的密钥保留到退出。安装签名需支持钥匙串。</p>
 <div class="row">${btn('api','聊天 API','link','','tune')+btn('vector','向量检索','link','','book')}</div>
 <details class="advanced"><summary>系统朗读 · 声音绑定</summary>
 <p class="hint">为角色或用户绑定 iOS 的朗读声音，可供插件调用。</p>
 <div class="stack">${names.map(([id,label],i)=>'<label>'+esc(label)+'<select id="djVoice'+i+'"><option value="">未绑定</option><option value="default">系统中文</option></select></label>').join('')}</div>
 </details>${djToolPanel(settings)}${box}<div class="actionbar">${btn('close','取消')+btn('djStore','保存设置','pill gold')}</div>`);
 for(const k of Object.keys(djLabels)){
  $('djKey'+k).value=djSecret[k]||'';$('djUrl'+k).oninput=()=>{$('djKey'+k).value=''}
 }
 names.forEach(([id],i)=>{
  const sel=$('djVoice'+i),stored=settings.voices?.[frontId(id)]||'';
  const load=()=>{if(!sel.dataset.ready){sel.insertAdjacentHTML('beforeend',options);sel.dataset.ready='1'}};
  if(stored)load();sel.value=stored;sel.addEventListener('pointerdown',load);sel.addEventListener('focus',load)
 });
 $('dialog')._djNames=names;$('dialog')._djTools=settings.tools||[]
}
async function djServiceAct(go){
 if(go==='djServices')return djServices();
 if(go==='djFetchTools')return djFetchTools();
 if(go!=='djStore')return;
 const settings={voices:{}},fresh={};
 for(const k of Object.keys(djLabels)){
  const url=$('djUrl'+k).value.trim(),model=$('djModel'+k).value.trim(),token=$('djKey'+k).value.trim();
  if(!url)continue;
  if(token&&(url.includes(token)||model===token))throw Error('密钥只能放在专用栏');
  settings[k]={url:djServiceURL(url),model};fresh[k]=token
 }
 $('dialog')._djNames.forEach(([id],i)=>{const v=$('djVoice'+i).value;if(v)settings.voices[frontId(id)]=v});
 const on=id=>$(id)?.getAttribute('aria-pressed')==='true';
 settings.toolsEnabled=on('djTools');settings.searchOn=on('djSearch');
 settings.tools=settings.mcp?.url&&settings.mcp.url===lib.services?.mcp?.url?$('dialog')._djTools.map((v,i)=>({...v,enabled:on('djTool'+i)})):[];
 if(settings.tools.filter(v=>v.enabled).length>100)throw Error('请选择不超过 100 个工具');
 djSecret=fresh;lib.services=settings;compiled=null;djMcpState=null;
 lib.vault=$('djVault').getAttribute('aria-pressed')==='true';persist();
 try{await djVaultStore()}catch(e){lib.vault=false;persist();throw e}
 close();toast('已保存本机设置')
}
function djServiceKey(k){
 const secret=djSecret[k];
 return {'Content-Type':'application/json',...(secret?{Authorization:'Bearer '+secret}:{})}
}
async function djWithTimeout(c,ms,work){
 if(c.abort)throw Error('同一插件生成任务尚未结束');
 const ctrl=c.abort=new AbortController(),timer=Number(ms)>0?setTimeout(()=>ctrl.abort(),Math.min(2147483647,Number(ms))):null;
 try{return await work(ctrl.signal)}finally{clearTimeout(timer);if(c.abort===ctrl)c.abort=null}
}
async function djGenerate(c,args){
 const [prompt,opt0]=args,opt=opt0||{};
 if(typeof prompt!=='string'||!prompt.trim())throw Error('请输入提示词');
 const i=lib.api.main,p=lib.api.profiles[i],provider=p?.provider||'openai';
 if(!lib.api.live||!p?.url||!p.model)throw Error('请先启用主模型');
 const presetID=opt.preset?.id??opt.preset;
 const selected=presetID==null?null:lib.presets.find(x=>frontId(x.id)===presetID||x.id===presetID);
 if(presetID!=null&&!selected)throw Error('预设不存在');
 let wire;
 if(c.s&&opt.context===true){
  const s=selected?{...c.s,chatPreset:selected.id,uuid:c.s.uuid+'-temporary-'+selected.id}:c.s;
  wire=copyOf(planRequests(s,prompt)[0]?.outgoing||{messages:[{role:'user',content:prompt}]})
 }else if(selected){
  wire=DJPreset.build(selected,{user:c.s?.name||lib.prefs.name,char:'助手',input:prompt,history:[{role:'user',content:prompt}],model:p.model,stream:false,renderEjs:scriptRunner([])}).body
 }else wire={messages:[{role:'user',content:prompt}]};
 wire.model=p.model;wire.stream=false;delete wire.stream_options;
 const aliases={topP:'top_p',topK:'top_k',maxTokens:'max_tokens',maxCompletionTokens:'max_completion_tokens',presencePenalty:'presence_penalty',frequencyPenalty:'frequency_penalty'};
 for(const [raw,v] of Object.entries(opt.settings||{})){
  const k=aliases[raw]||raw;if(['temperature','top_p','top_k','max_tokens','max_completion_tokens','presence_penalty','frequency_penalty','seed'].includes(k)&&Number.isFinite(v))wire[k]=v
 }
 if(!opt.tools){delete wire.tools;delete wire.tool_choice}else djToolAttach(p,wire);
 const body=DJProvider.build(wire,provider);
 await frontConfirm(c,'允许插件调用模型？',p.name+' · '+p.model+'\n'+JSON.stringify(body,null,2),{op:'model',url:p.url,model:p.model,provider,tools:!!opt.tools});
 frontGuard(c);
 if(activeJob&&!c.runtime)throw Error('已有生成任务');
 return djWithTimeout(c,opt.timeout,async signal=>{
  try{return (await djChatRequest({provider,url:p.url,model:p.model,key:secrets[i]||'',body,stream:false,signal},c.s,p.name)).text}
  catch{throw Error(signal.aborted?'请求已取消或超时':'模型请求失败，请检查主接口')}
 })
}
async function djAdvancedRPC(c,path,args){
 const [k,op]=path.split('.'),s=lib.services?.[k],a=args[0],b=args[1]||{};
 if(k==='tool')return djToolCheck(c,op,a);
 if(k==='tts'){
  if(op==='stop')return djNative('quiet');
  const v=(op==='isAvailable'?a?.voice:b.voice)||{},ident=v.character??v.persona;
  const id=ident?.id??ident??(c.s&&frontMessages(c.s).find(m=>m.id===c.mid)?.characterId);
  const voice=lib.services?.voices?.[id];if(op==='isAvailable')return !!(voice&&djPort);
  if(op!=='play'||typeof a!=='string'||!a.trim()||!voice)return false;
  await frontRequire(c,'tts','使用系统语音朗读');return djNative('say',{voice,value:a.slice(0,65000),queue:!!b.queue})
 }
 if(path==='utils.openUrl'){
  const u=new URL(a);if(u.protocol!=='https:'||u.username||u.password)throw Error('仅允许打开 HTTPS 网址');
  await frontConfirm(c,'使用系统浏览器打开？',u.href);return djNative('open',{value:u.href})
 }
 if(path==='network.request'){
  if(!c.p)throw Error('请从插件调用');
  const u=new URL(a);if(u.protocol!=='https:'||u.username||u.password)throw Error('只允许 HTTPS');
  const headers=Object.fromEntries(new Headers(b.headers||{})),method=String(b.method||'GET').toUpperCase();
  if(!['GET','POST','PUT','PATCH','DELETE','HEAD'].includes(method)||b.body!=null&&typeof b.body!=='string')throw Error('不支持的请求格式');
  await frontConfirm(c,'允许插件发送网络请求？',method+' '+u.href+'\n请求头名称　'+Object.keys(headers).join('、')+'\n'+(b.body||''),{op:'network',url:u.href,method});
  const response=await fetch(u.href,{method,headers,body:b.body||undefined,credentials:'omit',redirect:'error'});
  return {status:response.status,headers:Object.fromEntries(response.headers),data:djFileB64(new Uint8Array(await response.arrayBuffer()))}
 }
 if(k==='mcp')return djMCP(c,op,args);
 if(op==='isAvailable')return !!s?.url;
 if(!s?.url)throw Error('请先在「原生服务与密钥」设置连接');
 const image=path==='image.generate';
 if(!image&&path!=='decision.evaluate')throw Error('未知服务');
 if(image&&(typeof a!=='string'||!a.trim()))throw Error('需要图片提示词');
 if(!image&&(!a||a.state===undefined||!Object.keys(a.questions||{}).length))throw Error('决策问题不能为空');
 const body=image?{...b.extraBody,prompt:a,...(b.size?{size:b.size}:{})}:{state:a.state,questions:a.questions,...(a.assets?{assets:a.assets}:{})};
 if(s.model)body.model=s.model;
 if(image&&b.referenceImages?.length){
  body.images=[];for(let f of b.referenceImages){
   if(typeof f!=='string')throw Error('无效参考图');
   if(f.startsWith('files/'))f=await djFilesRPC(c,'file.load',[f,{encoding:'dataUrl'}]);
   if(!/^data:image\/(png|jpeg|webp);base64,/i.test(f))throw Error('参考图必须为本地 PNG、JPEG 或 WebP');
   body.images.push({image_url:f})
  }
 }
 await frontConfirm(c,'调用'+djLabels[k]+'？',s.url+'\n'+JSON.stringify(body,(_,v)=>typeof v==='string'&&v.length>8000?v.slice(0,200)+'…（共 '+v.length+' 字符）':v,2),{op:k,url:s.url,model:body.model});
 return djWithTimeout(c,b.timeout,async signal=>{
  const r=await fetch(s.url,{method:'POST',headers:djServiceKey(k),body:JSON.stringify(body),signal});
  if(!r.ok)throw Error('服务返回 HTTP '+r.status);
  const out=await r.json();if(!image){
   if(!out.answers)throw Error('决策服务未返回 answers');
   return {model:out.model||s.model,answers:out.answers,usage:out.usage}
  }
  const pic=out.data?.[0]||out,format={jpeg:'jpeg',webp:'webp',png:'png'}[out.output_format]||'png';
  let data=pic.b64_json?'data:image/'+format+';base64,'+pic.b64_json:pic.url;
  if(/^https:/.test(data)){const file=await djRemoteBytes(data);data=djFileData(file.bytes,file.mime)}
  if(!/^data:image\/(?:png|jpeg|webp);base64,/.test(data))throw Error('服务未返回兼容的图片');
  return b.saveAs?djFilesRPC(c,'file.save',[b.saveAs,data,{scope:b.scope||'chat',encoding:'dataUrl'}]):data
 })
}
async function djMcpRequest(s,method,params={},silent=false,signal){
 if(signal?.aborted||s!==djMcpState||s.url!==lib.services?.mcp?.url)throw Error('MCP 连接已变化或请求已取消');
 const id=uid(),body={jsonrpc:'2.0',method,params,...(silent?{}:{id})};
 const headers={...djServiceKey('mcp'),Accept:'application/json, text/event-stream'};
 if(s.sid)headers['Mcp-Session-Id']=s.sid;
 if(s.ready)headers['MCP-Protocol-Version']=s.protocol;
 const res=await fetch(s.url,{method:'POST',headers,signal,body:JSON.stringify(body)});
 if(!res.ok){if(res.status===404)djMcpState=null;throw Error('MCP 请求失败 · '+res.status)}
 if(res.headers.get('mcp-session-id'))s.sid=res.headers.get('mcp-session-id');
 if(silent)return;
 let payload;
 if(res.headers.get('content-type')?.includes('event-stream')){
  let buf='';const reader=res.body.getReader(),decoder=new TextDecoder();
  try{while(!payload){
   const {done,value}=await reader.read();buf+=decoder.decode(value,{stream:!done});
   const events=buf.replace(/\r\n/g,'\n').split('\n\n');buf=events.pop();
   for(const event of events){const raw=event.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trim()).join('\n');if(!raw)continue;const obj=JSON.parse(raw);if(obj.id===id){payload=obj;break}}
   if(done)break
  }}finally{reader.cancel().catch(()=>{})}
 }else payload=await res.json();
 if(payload?.id!==id||payload.error)throw Error('MCP 服务未返回有效结果');
 return payload.result||{}
}
async function djMCP(c,op,args,signal){
 const config=lib.services?.mcp;
 if(!config?.url)return op==='list'?[]:null;
 const id=frontId(config.url),s=djMcpState??={url:config.url,protocol:'2025-06-18'};
 const summary=()=>({id,name:config.model||'MCP',serverInfo:s.info||null});
 if(op==='list')return [summary()];
 if(args[0]!==id)return null;
 if(op==='get')return {...summary(),instructions:s.instructions||''};
 const methods={listTools:['tools/list','tools'],listResources:['resources/list','resources'],listPrompts:['prompts/list','prompts'],callTool:['tools/call'],readResource:['resources/read'],getPrompt:['prompts/get']};
 if(!Object.hasOwn(methods,op))throw Error('不支持的 MCP 方式');
 const [method,key]=methods[op],params=key?{}:op==='readResource'?{uri:args[1]}:{name:args[1],arguments:args[2]||{}};
 await frontConfirm(c,(signal?'允许调用并将结果发回聊天模型 · ':'连接 MCP · ')+method+'？',s.url+'\n'+JSON.stringify(params,null,2),{op:'mcp',url:s.url,method,tool:params.name,resource:params.uri,relay:!!signal});
 if(signal?.aborted||config!==lib.services?.mcp)throw Error('操作已取消');
 if(!s.ready){
  const result=await djMcpRequest(s,'initialize',{protocolVersion:s.protocol,capabilities:{},clientInfo:{name:'RuanFanGuan',version:'1.0.1'}},false,signal);
  s.info=result.serverInfo;s.instructions=result.instructions;s.protocol=result.protocolVersion||s.protocol;s.ready=true;
  await djMcpRequest(s,'notifications/initialized',{},true,signal)
 }
 if(!key)return djMcpRequest(s,method,params,false,signal);
 const collect=async(method,key)=>{let cursor,all=[];for(let i=0;i<30;i++){const r=await djMcpRequest(s,method,cursor?{cursor}:{});all.push(...(r[key]||[]));cursor=r.nextCursor;if(!cursor)break}return all};
 const rows=await collect(method,key);
 if(op==='listResources')try{rows.push(...(await collect('resources/templates/list','resourceTemplates')).map(x=>({...x,uri:x.uriTemplate})))}catch{}
 return rows
}
