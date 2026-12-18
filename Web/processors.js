
// Plugin file jobs have their own disposable, network-disabled frame. No model,
// chat, keychain, native, input or arbitrary filesystem API is passed into it.
function setupDJProcessors(sdk,rpc,boot){
 'use strict';
 if(!boot.plugin||!sdk.plugin)return;
 const p=boot.plugin,api=sdk.plugin,registry=new Map(),current=api.config;
 const own=(a,k)=>a!=null&&Object.prototype.hasOwnProperty.call(a,k);
 const copy=x=>x==null?x:JSON.parse(JSON.stringify(x));
 const config={...p.defaults,...p.config};
 api.config=Object.freeze({
  get(key){const v=current?current.get(key):key===undefined?config:own(config,key)?config[key]:null;return v===undefined?null:copy(v)},
  all(){return copy(current?current.all():config)}
 });
 if(!api.i18n){
  api.i18n=Object.freeze({
   get locale(){return p.localeName||p.defaultLocale||'zh-CN'},
   get requestedLocale(){return p.requestedLocale||this.locale},
   get defaultLocale(){return p.defaultLocale||this.locale},
   get supportedLocales(){return [...(p.supportedLocales||[this.locale])]},
   ...(!boot.separate?{onChange:()=>()=>{}}:{}),
   t(name,args={}){
    const template=own(p.locale,name)?p.locale[name]:name;
    return String(template).replace(/\{([\w.-]+)\}/g,(s,k)=>own(args,k)&&(['string','boolean'].includes(typeof args[k])||Number.isFinite(args[k]))?String(args[k]):s)
   }
  })
 }
 api.registerFileProcessor=(id,handler)=>{
  if(typeof id!=='string'||!id.trim()||!handler||typeof handler.extract!=='function')throw TypeError('需提供文件处理器标识和 extract 函数');
  const specs=p.manifest?.contributes?.fileProcessors;
  if(!Array.isArray(specs)||!specs.some(x=>x.id===id))throw Error('找不到处理器声明 · '+id);
  registry.set(id,handler);
  return ()=>{if(registry.get(id)===handler)registry.delete(id)}
 };
 if(boot.kind==='processor'){
  let active=null;
  const fail=(code,msg)=>Object.assign(new Error(msg),{code});
  sdk.file=Object.freeze({
   async load(path,opt={}){
    if(!active||path!==active.file.path||!p.allowed)throw fail('permission_denied','只允许读取获准的当前文件');
    if(active.signal.aborted)throw fail('cancelled','已取消处理');
    const bytes=active.bytes,enc=opt?.encoding||'utf8';
    if(enc==='bytes')return bytes.slice();
    if(enc==='utf8'||enc==='utf-8')return new TextDecoder().decode(bytes);
    if(enc==='base64'){
     let text='';
     for(let i=0;i<bytes.length;i+=24576)text+=String.fromCharCode(...bytes.subarray(i,i+24576));
     return btoa(text)
    }
    throw TypeError('不支持的文件编码')
   }
  });
  if(!boot.separate){
   // A shared entry may register unrelated actions at top level.
   for(const key of ['on','onInputAction','onLastMessageAction','onSidebarAction'])api[key]=()=>()=>{};
  }
  return async(id,file,buffer,signal)=>{
   const handler=registry.get(id);
   if(!handler)return {skip:true};
   if(active)throw Error('文件处理中');
   if(signal.aborted)throw fail('cancelled','已取消处理');
   const info=Object.freeze({...file});
   active={file:info,bytes:new Uint8Array(buffer),signal};
   try{
    const v=await handler.extract(info,{signal});
    if(signal.aborted)throw fail('cancelled','已取消处理');
    if(!v||typeof v.content!=='string'||own(v,'error'))throw fail('invalid_result','处理器应返回包含 content 字符串的对象');
    return {content:v.content}
   }finally{active=null}
  }
 }
 if(boot.messageId!=null||typeof document==='undefined'||typeof window==='undefined'||sdk.ui)return;
 let value=Object.freeze({topSafe:0,topBar:0,bottomInput:0,bottomSafe:0}),timer,busy=false,dead=false;
 const listeners=new Set(),vars={topSafe:'top-safe',topBar:'top-bar',bottomInput:'bottom-input',bottomSafe:'bottom-safe'};
 async function sync(){
  if(busy||dead)return;
  busy=true;
  try{
   const incoming=await rpc('processor.insets',[]),next={};
   for(const k of Object.keys(vars))next[k]=Number.isFinite(incoming?.[k])?Math.max(0,Math.round(incoming[k])):0;
   if(!Object.keys(vars).some(k=>next[k]!==value[k]))return;
   value=Object.freeze(next);
   for(const key of Object.keys(vars))document.documentElement.style.setProperty('--tavo-inset-'+vars[key],value[key]+'px');
   for(const fn of listeners)try{fn(value)}catch{}
  }catch{}finally{busy=false}
 }
 function schedule(){if(!timer&&!dead)timer=requestAnimationFrame(()=>{timer=0;sync()})}
 sdk.ui=Object.freeze({
  getInsets:()=>value,
  onInsetsChanged(fn){if(typeof fn!=='function')throw TypeError('需要回调函数');listeners.add(fn);schedule();return ()=>listeners.delete(fn)}
 });
 addEventListener('resize',schedule);
 addEventListener('orientationchange',schedule);
 addEventListener('DOMContentLoaded',schedule);
 addEventListener('pagehide',()=>{dead=true;listeners.clear()},{once:true});
 schedule()
}

async function djProcessorsRPC(c,path,args){
 if(!c.p||!c.p.enabled||path!=='processor.insets'||c.mid!=null)throw Error('当前插件页面不支持此接口');
 // Frames are physically contained within the host's safe content area.
 const frame=c.frame,rect=frame.getBoundingClientRect();
 if(!rect.height)return {topSafe:0,topBar:0,bottomInput:0,bottomSafe:0};
 const panel=c.box?.dataset?.rfSurface==='panel';
 const safe=document.createElement('div');
 safe.style.cssText='pointer-events:none;visibility:hidden;position:fixed;inset:0;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)';
 document.body.append(safe);
 const style=getComputedStyle(safe),st=parseFloat(style.paddingTop)||0,sb=parseFloat(style.paddingBottom)||0;
 safe.remove();
 const top=document.querySelector('#scene:not([hidden]) .rf-head'),bottom=document.querySelector('#scene:not([hidden]) .rf-footer');
 const clamp=x=>Math.max(0,Math.min(rect.height,x)),h=innerHeight;
 const topSafe=clamp(st-rect.top),bottomSafe=clamp(rect.bottom-h+sb);
 const inside=frame.closest('#scene')&&!panel&&!frame.closest('.front-large');
 return {topSafe,bottomSafe,
  topBar:inside&&top?Math.max(topSafe,clamp(top.getBoundingClientRect().bottom-rect.top)):topSafe,
  bottomInput:inside&&bottom?Math.max(bottomSafe,clamp(rect.bottom-bottom.getBoundingClientRect().top)):bottomSafe}
}

function djProcessorVM(setup,boot,publish){
 'use strict';
 const ctrl=new AbortController(),sdk={plugin:{id:boot.plugin.id,name:boot.plugin.name,version:boot.plugin.version}};
 const run=setup(sdk,null,boot);
 self.tavo=sdk;
 let used=false;
 const report=e=>publish({error:String(e?.message||e||'处理器运行失败'),code:String(e?.code||'failed')});
 addEventListener('error',e=>report(e.error||e.message));
 addEventListener('unhandledrejection',e=>report(e.reason));
 addEventListener('message',async e=>{
  if(e.data?.cancel){ctrl.abort();return}
  if(used||e.data?.type!=='extract')return;
  used=true;
  try{publish(await run(boot.processorId,e.data.file,e.data.buffer,ctrl.signal))}catch(err){report(err)}
 });
}

// This runner executes only inside the opaque-origin frame. Prefer a worker
// so closing a job also terminates CPU-bound code. Plain script fallback is
// isolated by the same sandbox when Worker is unavailable in older WebKit.
function djProcessorSandbox(){
 'use strict';
 let joined=false;
 const nonce=document.currentScript.nonce;
 addEventListener('message',function listen(e){
  if(joined||e.source!==parent||!e.ports[0]||e.data?.action!=='start')return;
  joined=true;removeEventListener('message',listen);
  const port=e.ports[0],msg=e.data.input;
  let worker,url,settled=false;
  function finish(value){
   if(settled)return;settled=true;
   worker?.terminate();if(url)URL.revokeObjectURL(url);
   port.postMessage(value)
  }
  function abort(){
   if(worker)worker.postMessage({cancel:true});
   else self.postMessage({cancel:true},'*')
  }
  port.onmessage=ev=>{if(ev.data?.cancel)abort()};
  try{
   if(typeof Worker==='function'){
    url=URL.createObjectURL(new Blob([e.data.worker],{type:'text/javascript'}));
    worker=new Worker(url);
    worker.onmessage=ev=>finish(ev.data);
    worker.onerror=err=>finish({error:String(err.message||'处理脚本无法启动'),code:'script_error'});
    worker.postMessage(msg,[msg.buffer]);
    return
   }
  }catch{
   worker?.terminate();worker=null;if(url)URL.revokeObjectURL(url);url=''
  }
  addEventListener('error',err=>finish({error:String(err.message||'脚本错误'),code:'script_error'}));
  // Host data is transferred across a private port, never interpolated into HTML.
  self.__finishDJJob=finish;
  const script=document.createElement('script');script.nonce=nonce;script.textContent=e.data.frame;
  document.body.append(script);
  delete self.__finishDJJob;
  self.postMessage(msg,'*',[msg.buffer])
 })
}

function djProcessorList(p){
 return (p?.manifest?.contributes?.fileProcessors||[]).filter(x=>x&&typeof x.id==='string'&&
  [x.extensions,x.mimeTypes].some(a=>Array.isArray(a)&&a.some(s=>typeof s==='string'&&s.trim())))
}
function djProcessorTypes(item,key){
 return Array.isArray(item[key])?item[key].filter(v=>typeof v==='string'&&v.trim()).map(v=>v.trim().toLowerCase()):[]
}
function djProcessorMatches(item,file){
 const name=String(file.name||''),ext=name.includes('.')?name.split('.').pop().toLowerCase():'',mime=String(file.type||'').split(';')[0].trim().toLowerCase();
 return !!((ext&&djProcessorTypes(item,'extensions').some(x=>x.replace(/^\./,'')===ext))||(mime&&djProcessorTypes(item,'mimeTypes').includes(mime)))
}
function djProcessorCandidates(file,plugins){
 return plugins.filter(p=>p.enabled).flatMap(p=>djProcessorList(p).filter(item=>djProcessorMatches(item,file)).map(item=>({p,item})))
}
function djProcessorSource(p,item){
 if(!item.entry)return p.entry||'';
 const paths=Array.isArray(item.entry)?item.entry:[item.entry];
 return paths.map(path=>{
  if(typeof path!=='string'||!Object.hasOwn(p.files,path)||typeof p.files[path]!=='string')throw Error('缺少处理脚本');
  return p.files[path]
 }).join('\n;\n')
}
function djProcessorBoot(p,item){
 return {kind:'processor',processorId:item.id,separate:!!item.entry,plugin:{
  id:p.id,name:p.name,version:p.version,config:p.config,defaults:p.defaults,
  allowed:p.permissions?.includes('file')===true,
  locale:p.locale,localeName:p.localeName,defaultLocale:p.defaultLocale,
  supportedLocales:p.supportedLocales,requestedLocale:p.requestedLocale,
  manifest:{contributes:{fileProcessors:djProcessorList(p).map(x=>({id:x.id}))}}
 }}
}
function djProcessorError(code,text){return Object.assign(Error(text),{code})}
function djProcessorCheck(signal){if(signal?.aborted)throw djProcessorError('cancelled','已取消文件处理')}
async function djProcessorSandboxRun(p,item,file,signal){
 djProcessorCheck(signal);
 if(!p.enabled||plugById(p.id)!==p)throw Error('插件已经关闭');
 const boot=djProcessorBoot(p,item),source=djProcessorSource(p,item);
 const code='('+djProcessorVM.toString()+')('+setupDJProcessors.toString()+','+JSON.stringify(boot)+',';
 const script=publish=>code+publish+');\n'+source;
 const name=String(file.name),path='files/tmp/'+frontNonce()+'-'+name.replace(/[\\/:?#\x00-\x1F]/g,'_');
 const buffer=boot.plugin.allowed?await file.arrayBuffer():new ArrayBuffer(0);
 djProcessorCheck(signal);
 const input={type:'extract',buffer,file:{name,path,size:file.size,mimeType:file.type||'application/octet-stream'}};
 const frame=document.createElement('iframe'),nonce=frontNonce();
 frame.setAttribute('sandbox','allow-scripts');
 frame.hidden=true;frame.title='独立文件处理环境';
 frame.referrerPolicy='no-referrer';
 frame.setAttribute('allow',"camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'");
 const policy="default-src 'none';connect-src 'none';script-src 'nonce-"+nonce+"';worker-src blob:;frame-src 'none';base-uri 'none';form-action 'none'";
 frame.srcdoc='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><body><script nonce="'+nonce+'">('+djProcessorSandbox.toString()+')();<\/script>';
 const ports=new MessageChannel();
 return new Promise((resolve,reject)=>{
  let done=false;
  const finish=(err,value)=>{
   if(done)return;
   done=true;signal?.removeEventListener('abort',cancel);ports.port1.close();frame.remove();
   if(err)reject(err);else resolve(value)
  };
  const cancel=()=>{
   ports.port1.postMessage({cancel:true});
   setTimeout(()=>finish(djProcessorError('cancelled','已取消文件处理')),45)
  };
  signal?.addEventListener('abort',cancel,{once:true});
  ports.port1.onmessage=e=>{
   const v=e.data;
   if(signal?.aborted)return finish(djProcessorError('cancelled','已取消文件处理'));
   if(!p.enabled||plugById(p.id)!==p)return finish(new Error('插件已经关闭'));
   if(v&&typeof v.error==='string')return finish(djProcessorError(v.code,v.error.slice(0,512)||'文件处理失败'));
   if(v?.skip===true)return finish(null,{skip:true});
   if(!v||typeof v.content!=='string')return finish(new Error('无效文件处理结果'));
   finish(null,{content:v.content})
  };
  frame.onerror=()=>finish(new Error('无法启动文件处理环境'));
  frame.onload=()=>{
   if(done)return;
   frame.onload=null;
   try{frame.contentWindow.postMessage({action:'start',input,worker:script('x=>self.postMessage(x)'),frame:script('self.__finishDJJob')},'*',[ports.port2,buffer])}
   catch(e){finish(e)}
  };
  document.body.appendChild(frame)
 })
}


// Cache is opt-in and never stores a source file. A package replacement
// creates a different record, invalidating results even at the same version.
async function djProcessorFingerprint(p,item,file){
 if(!globalThis.crypto?.subtle)return null;
 if(!p.djFileRevision){p.djFileRevision=frontNonce();persist()}
 const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
 const meta=[p.id,p.version,p.djFileRevision,item.id,p.config,p.localeName,p.requestedLocale,file.name,file.type,file.size];
 return digest(new TextEncoder().encode(JSON.stringify(meta)+':'+await digest(await file.arrayBuffer())))
}
async function djProcessorCache(key,value){
 if(!globalThis.indexedDB)return null;
 return new Promise(resolve=>{
  const req=indexedDB.open('dujie.processed.files',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('results');
  req.onerror=req.onblocked=()=>resolve(null);
  req.onsuccess=()=>{
   const db=req.result,tx=db.transaction('results',value===undefined?'readonly':'readwrite');
   const store=tx.objectStore('results'),op=key===null?store.clear():value===undefined?store.get(key):store.put(value,key);
   tx.oncomplete=()=>{db.close();resolve(value===undefined?op.result:true)};
   tx.onabort=tx.onerror=()=>{db.close();resolve(null)}
  }
 })
}
async function djProcessorExtract(file,candidates,signal,cache=false,run=djProcessorSandboxRun){
 let unsupported=false;
 for(const {p,item} of candidates){
  djProcessorCheck(signal);
  if(!p.enabled||!djProcessorMatches(item,file))continue;
  try{
   const key=cache?await djProcessorFingerprint(p,item,file).catch(()=>null):null;
   const stored=key?await djProcessorCache(key).catch(()=>null):null;
   djProcessorCheck(signal);
   if(typeof stored==='string')return {content:stored,name:p.name,id:item.id,cached:true};
   const result=await run(p,item,file,signal);
   djProcessorCheck(signal);
   if(result?.skip)continue;
   if(typeof result?.content!=='string')throw Error('处理器返回的内容无效');
   if(key)await djProcessorCache(key,result.content).catch(()=>null);
   return {content:result.content,name:p.name,id:item.id,cached:false}
  }catch(err){
   if(err.code==='unsupported_format'){unsupported=true;continue}
   throw err
  }
 }
 if(unsupported)throw djProcessorError('unsupported_format','已尝试全部候选处理器，无法解析该格式');
 return null
}
function djSetPluginLocale(p,tag){
 if(!p.supportedLocales?.includes(tag))throw Error('不支持该语言');
 const resources=p.manifest.localization.resources,langs=p.supportedLocales;
 const order=[...new Set([tag,langs.find(t=>t.split('-')[0]===tag.split('-')[0]),langs.find(t=>t.split('-')[0]==='en'),p.defaultLocale])].filter(t=>t&&langs.includes(t));
 const locale={};
 for(const t of order.reverse()){
  const key=resources[t];
  if(!Object.hasOwn(p.files,key))throw Error('语言文件缺失');
  const dict=JSON.parse(p.files[key].replace(/^\uFEFF/,''));
  if(!dict||typeof dict!=='object'||Array.isArray(dict))throw Error('语言文件格式错误');
  for(const [k,v] of Object.entries(dict))if(plugValidKey(k)&&typeof v==='string'&&v.trim()&&!/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(v))locale[k]=v
 }
 const temp={...p,locale,localeName:tag,requestedLocale:tag},m=temp.manifest;
 const schema=DJTpg.localized(temp,m.contributes?.settings?.schema??m.settings?.schema??[]);
 const defaults={},config={...p.config};
 for(const f of schema){
  if(!plugValidKey(f.key))continue;
  if(Object.hasOwn(f,'default'))defaults[f.key]=f.default;
  else if(f.type==='list')defaults[f.key]=[];
  const override=Array.isArray(p.djConfigured)?p.djConfigured.includes(f.key):
   Object.hasOwn(config,f.key)&&JSON.stringify(config[f.key])!==JSON.stringify(p.defaults?.[f.key]);
  if(!override&&Object.hasOwn(defaults,f.key))config[f.key]=defaults[f.key]
 }
 Object.assign(p,{locale,localeName:tag,requestedLocale:tag,schema,defaults,config,
  name:DJTpg.text(temp,m.name)||p.name,description:DJTpg.text(temp,m.description),releaseNotes:DJTpg.text(temp,m.releaseNotes)});
 persist();
 for(const c of frontPool.values()){
  if(c.p!==p||!c.ready||c.dead)continue;
  frontEmit(c,'config',{config});
  frontEmit(c,'locale',{translations:locale,localeName:tag,requestedLocale:tag})
 }
}
function djProcessorPanel(p){
 const list=djProcessorList(p),languages=p.supportedLocales||[];
 const localePicker=languages.length>1?
  '<div class="row"><label for="djLanguage">插件语言</label><select id="djLanguage" style="max-width:44%">'+languages.map(t=>'<option value="'+esc(t)+'" '+(p.localeName===t?'selected':'')+'>'+esc(t)+'</option>').join('')+'</select>'+btn('procLang','应用','link',p.id)+'</div>':'';
 if(!list.length)return localePicker;
 const details=list.map(d=>{
  const labels=[...djProcessorTypes(d,'extensions').map(e=>'.'+e),...djProcessorTypes(d,'mimeTypes')];
  return '<div class="plug-links">'+plugImage(p.files?.[d.icon],'')+'<b>'+esc(d.id)+'</b><small>'+esc(labels.join(' · '))+'</small></div>'
 }).join('');
 return localePicker+'<section class="plug-position"><div class="row"><b>文件处理器 · '+list.length+'</b>'+
  (p.enabled?btn('procPick','选取文件','pill',p.id,'import'):'<span class="plug-hint">启用后使用</span>')+'</div>'+details+
  '<p class="plug-hint">'+(p.permissions?.includes('file')?'仅可读取你为本次处理选中的文件。':'未声明 file 权限，处理器仅可使用文件信息。')+'</p></section>'
}
function djProcessorButtons(){
 return plugPackages().some(p=>p.enabled&&djProcessorList(p).length)?btn('procPick','处理文件','pill','','import'):''
}
let djFileTask=null;
function djProcessorQuit(job){
 if(!job)return;
 job.watcher?.disconnect();job.controller?.abort();
 if(djFileTask===job)djFileTask=null
}
function djProcessorObserve(job){
 job.watcher?.disconnect();
 const marker=$('djJobMarker');
 job.watcher=new MutationObserver(()=>{if(!marker?.isConnected)djProcessorQuit(job)});
 job.watcher.observe($('dialog'),{childList:true,subtree:true})
}
function djProcessorQueue(job){
 job.watcher?.disconnect();
 const statuses=job.rows.map((o,i)=>{
  const choices=o.matches.map(({p,item},n)=>'<option value="'+n+'">'+esc(p.name+' · '+item.id)+'</option>').join('');
  const state=o.error?'<p class="tip">'+esc(o.error)+'</p>':'';
  return '<section class="plug-position"><div class="row"><b class="plug-title">'+esc(o.f.name)+'</b><span>'+esc(plugSize(o.f.size))+'</span></div>'+
   (choices?'<select aria-label="文件处理器 '+(i+1)+'" id="djJob'+i+'"><option value="-1">自动尝试匹配项</option>'+choices+'</select>':'<p class="plug-hint">未找到匹配的已启用处理器。</p>')+
   '<p class="plug-hint">'+esc(o.matches.map(({p,item})=>p.name+' · '+item.id).join('，'))+'</p>'+state+'</section>'
 }).join('');
 const canRun=job.rows.some(o=>o.matches.length);
 const cache=globalThis.crypto?.subtle&&globalThis.indexedDB;
 modal('文件处理器','import','<p id="djJobMarker" class="plug-hint">处理结果可先预览和编辑，确认发送后才会进入剧情。自动匹配会按顺序尝试下面列出的插件。</p>'+statuses+
  (cache?'<div class="row"><label><input id="djRemember" type="checkbox" style="display:inline-block;width:18px;height:18px;vertical-align:middle;margin:0 4px 0 0;accent-color:var(--red)" '+(job.cache?'checked':'')+'> 在本机缓存解析正文</label>'+btn('procClear','清除缓存','link')+'</div>':'')+
  '<div class="actionbar">'+btn('procBack','返回')+(canRun?btn('procRun','开始处理','pill gold'):'')+'</div>');
 for(const [i,o] of job.rows.entries())if($('djJob'+i))$('djJob'+i).value=String(o.choice??-1);
 djProcessorObserve(job)
}
function djProcessorResult(job){
 job.watcher?.disconnect();
 const rows=job.rows.map((o,i)=>{
  const title='<div class="row"><b class="plug-title">'+esc(o.f.name)+'</b>'+btn('procExport',o.result?'导出正文':'导出原件','link',i,'download')+'</div>';
  if(!o.result)return '<section class="plug-position">'+title+'<p class="'+(o.error?'tip':'plug-hint')+'">'+esc(o.error||'无匹配或未注册处理器，保留原文件。')+'</p></section>';
  return '<section class="plug-position">'+title+'<p class="plug-hint">'+esc(o.result.name+' · '+o.result.id+' · '+o.result.content.length+' 字'+(o.result.cached?' · 已复用缓存':''))+'</p>'+
   '<textarea id="djText'+i+'" aria-label="解析正文 '+(i+1)+'" rows="6" spellcheck="false"></textarea></section>'
 }).join('');
 const ready=job.rows.every(o=>o.result);
 const inScene=!!frontSession()&&frontSession()===job.scene;
 const actions=ready?(inScene?btn('procDraft','写入草稿')+btn('procReview','发送到剧情','pill gold'):btn('procDraft','试用输入框','pill gold')):'';
 modal('文件处理结果','book','<p id="djJobMarker" class="plug-hint">'+(ready?'编辑后可导出或写入输入框。多份正文按选择顺序拼接，不添加文件名或分隔符。':'未处理成功的文件不会自动发送。已保留原始草稿。')+'</p>'+rows+
  '<div class="actionbar">'+btn('procRetry','重新选择')+actions+'</div>');
 for(const [i,o] of job.rows.entries())if(o.result)$('djText'+i).value=o.result.content;
 djProcessorObserve(job)
}
async function djProcessorRun(job){
 job.watcher?.disconnect();
 const ctrl=job.controller=new AbortController();
 job.cache=!!$('djRemember')?.checked;
 job.rows.forEach((o,i)=>{o.choice=Number($('djJob'+i)?.value??-1);delete o.error;delete o.result});
 modal('正在解析文件','import','<p id="djJobMarker" class="plug-hint"></p><div class="actionbar">'+btn('procCancel','取消处理')+'</div>');
 djProcessorObserve(job);
 for(const [i,o] of job.rows.entries()){
  if(ctrl.signal.aborted||job!==djFileTask)return;
  $('djJobMarker').textContent=(i+1)+' / '+job.rows.length+'　'+o.f.name;
  try{
   const candidates=o.choice<0?o.matches:[o.matches[o.choice]].filter(Boolean);
   o.result=await djProcessorExtract(o.f,candidates,ctrl.signal,job.cache)
  }catch(e){o.error=e.message||'解析失败'}
 }
 if(!ctrl.signal.aborted&&job===djFileTask)djProcessorResult(job)
}
function djProcessorEdited(job){
 return job.rows.map((row,i)=>{
  const el=$('djText'+(job.index??i));
  if(el&&el.value===row.result.content.replace(/\r\n?/g,'\n'))return row.result.content;
  return el?.value??row.result.content
 }).join('')
}
async function djProcessorAct(go,id,el){
 if(go==='procLang'){
  const p=plugById(id);if(!p)return;
  djSetPluginLocale(p,$('djLanguage').value);plugInfo(p.id);toast('插件语言已更新');return
 }
 if(go==='procPick'){
  const active=id?[plugById(id)].filter(Boolean):plugPackages().filter(p=>p.enabled);
  if(!active.some(p=>p.enabled&&djProcessorList(p).length))return toast('请先启用文件处理器插件');
  let files;try{files=Array.from(await djPickFiles(true,[])||[])}catch(e){if(e?.name==='AbortError'||/取消|cancel/i.test(e.message))return;throw e}
  if(!files.length)return;
  djProcessorQuit(djFileTask);
  djFileTask={scene:frontSession(),id,rows:files.map(f=>({f,matches:djProcessorCandidates(f,active)}))};
  return djProcessorQueue(djFileTask)
 }
 const job=djFileTask;if(!job)return;
 if(go==='procClear'){const ok=await djProcessorCache(null,null);return toast(ok?'解析缓存已清除':'清理失败')}
 if(go==='procRun')return djProcessorRun(job);
 if(go==='procCancel'){job.controller?.abort();djProcessorQueue(job);return}
 if(go==='procBack'){djProcessorQuit(job);return job.id?plugInfo(job.id):pluginPanel()}
 if(go==='procRetry')return djProcessorQueue(job);
 if(go==='procExport'){
  const o=job.rows[Number(id)];if(!o)return;
  const content=o.result?new TextEncoder().encode(djProcessorEdited({rows:[o],index:Number(id)})):new Uint8Array(await o.f.arrayBuffer());
  return djExportFile(o.result?o.f.name+'.txt':o.f.name,content,o.result?'text/plain':o.f.type||'application/octet-stream')
 }
 if(go==='procDraft'){
  const value=djProcessorEdited(job);
  if(!job.scene){frontDummy=value;djProcessorQuit(job);return frontHub()}
  if(job.scene!==frontSession()||!$('say'))return toast('当前会话已变化，请重新打开');
  const input=$('say');
  if(input.maxLength>0&&input.value.length+value.length>input.maxLength)return toast('正文超过输入框长度，请导出或使用发送到剧情');
  input.value+=value;input.dispatchEvent(new Event('input',{bubbles:true}));djProcessorQuit(job);close();return toast('已写入草稿')
 }
 if(go==='procReview'){
  if(!job.scene||job.scene!==frontSession())return toast('请先进入剧情');
  job.watcher?.disconnect();
  job.message=djProcessorEdited(job);
  if(!job.message.trim()){djProcessorObserve(job);return toast('正文为空')}
  job.rows.forEach((r,i)=>{r.result.content=$('djText'+i).value});
  modal(job.scene.live?'发送到当前模型？':'推进本地剧情？','send','<p id="djJobMarker" class="plug-hint">本次只发送以下正文。当前输入草稿会保留。</p><pre class="front-raw">'+esc(job.message)+'</pre><div class="actionbar">'+btn('procReturn','返回编辑')+btn('procSend','确认发送','pill gold')+'</div>');
  djProcessorObserve(job);return
 }
 if(go==='procReturn')return djProcessorResult(job);
 if(go==='procSend'){
  if(!job.message||!job.scene||job.scene!==frontSession())return toast('请先进入剧情');
  const draft=$('say')?.value||'';
  djProcessorQuit(job);close();
  try{await frontSubmit(job.message)}finally{if(job.scene===frontSession()&&$('say'))$('say').value=draft}
 }
}

