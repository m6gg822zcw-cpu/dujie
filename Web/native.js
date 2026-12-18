
const djPort=window.webkit?.messageHandlers?.dujie;
const djNative=(kind,args={})=>{if(!djPort)return Promise.reject(Error('此操作需要 iOS 原生环境'));return djPort.postMessage({kind,args})};
const djRequests=new Map(),djURLs=new Map();
let djExternal=null,djSecret={},djSaving,djHomeTimer,djLaunchReady=false,djCanSave=false;
function djFileArray(items){return items.map(x=>new File([djFileDecode64(x.data,64*1024*1024)],x.name,{type:x.mime||'application/octet-stream'}))}
async function djPickFiles(multiple=false,extensions=[]){
 if(!djPort)return new Promise(resolve=>{const f=document.createElement('input');f.type='file';f.multiple=multiple;f.onchange=()=>resolve([...f.files]);f.oncancel=()=>resolve([]);f.click()});
 return djFileArray(await djNative('pick',{multiple,extensions}))
}
async function djExportFile(name,bytes,mime='application/octet-stream',share=false){
 if(!djPort){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([bytes],{type:mime}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);return true}
 return djNative('export',{name,data:djFileB64(bytes),mime,share})
}
async function djRemoteBytes(url){
 const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password)throw Error('只接受 HTTPS 文件链接');
 const res=await fetch(u.href,{redirect:'error',credentials:'omit'});if(!res.ok)throw Error('读取文件失败 · '+res.status);
 return {bytes:new Uint8Array(await res.arrayBuffer()),mime:res.headers.get('content-type')?.split(';')[0]||'application/octet-stream'}
}
function djNetEvent(pkt){
 const task=djRequests.get(pkt.id);if(!task)return;
 try{
  if(pkt.kind==='error')return task.done(Error(pkt.message||'请求失败'));
  if(pkt.kind==='headers'){
   const bare=task.method==='HEAD'||[204,205,304].includes(pkt.status);
   const stream=bare?null:new ReadableStream({start(controller){task.output=controller},cancel(){task.abort()}});
   task.resolve(new Response(stream,{status:pkt.status,headers:pkt.headers||{}}));return
  }
  if(pkt.kind==='data'){if(task.output)task.output.enqueue(djFileDecode64(pkt.data));return}
  if(pkt.kind==='done')task.done()
 }catch(e){task.done(e)}
}
function djFetch(address,init={}){
 const request=address instanceof Request?address:null;
 const url=new URL(request?.url||String(address),location.href);
 if(!djPort||!['http:','https:'].includes(url.protocol))return djOriginalFetch(address,init);
 return new Promise((resolve,reject)=>{
  const id=frontNonce(),signal=init.signal||request?.signal,headers=Object.fromEntries(new Headers(init.headers||request?.headers));
  const method=(init.method||request?.method||'GET').toUpperCase(),body=init.body??'';
  if(typeof body!=='string')return reject(Error('请求正文必须为文本'));
  const t={resolve,reject,method,done(error){
   if(!djRequests.delete(id))return;
   signal?.removeEventListener('abort',t.abort);
   if(error){reject(error);try{t.output?.error(error)}catch{}}
   else t.output?.close()
  },abort(){
   t.done(new DOMException('请求取消','AbortError'));djNative('cancel',{id}).catch(()=>{})
  }};
  djRequests.set(id,t);
  if(signal?.aborted)return t.abort();
  signal?.addEventListener('abort',t.abort,{once:true});
  djNative('request',{id,url:url.href,method,headers,...(body?{body}:{})}).catch(e=>t.done(e))
 })
}
const djOriginalFetch=window.fetch?.bind(window);
function djInstall(){
 if(!djPort)return;
 window.fetch=djFetch;
 // Route page-owned file controls through UIDocumentPicker. No extension filter
 // is imposed by iOS; each importer validates the actual contents.
 document.addEventListener('click',ev=>{
  const f=ev.target.closest?.('input[type=file]');
  if(!f||f.dataset.picking)return;
  ev.preventDefault();f.dataset.picking='1';
  djPickFiles(f.multiple,[]).then(files=>{
   if(!files.length){f.dispatchEvent(new Event('cancel'));return}
   Object.defineProperty(f,'files',{value:files,configurable:true});
   f.dispatchEvent(new Event('change',{bubbles:true}))
  }).catch(e=>toast(e.message)).finally(()=>delete f.dataset.picking)
 },true);
 const make=URL.createObjectURL.bind(URL),drop=URL.revokeObjectURL.bind(URL);
 URL.createObjectURL=x=>{const url=make(x);if(x instanceof Blob)djURLs.set(url,x);return url};
 URL.revokeObjectURL=url=>{djURLs.delete(url);drop(url)};
 const anchor=HTMLAnchorElement.prototype.click;
 HTMLAnchorElement.prototype.click=function(){
  const b=djURLs.get(this.href);if(!b||!this.download)return anchor.call(this);
  const name=this.download;b.arrayBuffer().then(buf=>djExportFile(name,new Uint8Array(buf),b.type)).then(done=>{if(done)toast('文件已导出')}).catch(e=>toast(e.message))
 };
 window.dujieReceive=(kind,p)=>{
  if(kind==='net')djNetEvent(p);
  if(kind==='action'){
   clearTimeout(djHomeTimer);const {go,id}=p;invoke(go,id||'');
   if(go==='start'||go==='load')djNative('pulse').catch(()=>{});
  }
  if(kind==='incoming'){
   clearTimeout(djHomeTimer);if(activeJob)return toast('生成中，请稍后重新导入');
   djExternal=djFileArray(p.items);djImportMenu()
  }
  if(kind==='sleep')return djSaveNow()??true;
  return true
 };
 new MutationObserver(()=>djHomeSoon()).observe($('overlay'),{attributes:true,attributeFilter:['hidden']});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)djSaveNow()});
}
function djHomeSoon(){
 if(!djPort||!djLaunchReady)return;
 clearTimeout(djHomeTimer);djHomeTimer=setTimeout(()=>{
  if(current!=='home'||!$('overlay').hidden||!$('scene').hidden||!$('loading').hidden||$('app').hidden||activeJob)return;
  const w=world();
  djNative('home',{world:w.name,place:w.place||'初入此境',blurb:(w.desc||'').slice(0,180),mode:$('mode').textContent,
   player:lib.prefs.name,cover:w.id==='qingqiu'?'spring':'scene'+(Number(w.art)||0)%4,resume:!!lib.auto,
   cast:team().slice(0,4).map(x=>({id:x.id,name:x.name,avatar:x.face!=null?'cast'+x.face:''}))}).catch(e=>toast(e.message))
 },80)
}
// The JS heap and plugin API retain ordinary strings and arrays. The transport
// separates large values only at the checkpoint boundary. Never cache mutable
// objects by identity: a plugin may edit an old turn without replacing it.
let djBlobKeys=new Map();
function djSnapshot(state,known=djBlobKeys){
 const nonce=frontNonce(),marker='@rf:'+nonce+':';
 const keys=new Map(),assets={};
 function intern(text){
  let id=keys.get(text);
  if(id)return id;
  id=known.get(text);
  if(!id){id=frontNonce();assets[id]=text}
  keys.set(text,id);
  return id
 }
 const value=JSON.stringify(state,(name,item)=>{
  if(typeof item==='string'){
   // A malformed UTF-16 string must round-trip through JSON escaping, not
   // through a native UTF-8 text file that would replace lone surrogates.
   if(item.length>=32768||item.startsWith(marker)){
    if(item.isWellFormed?!item.isWellFormed():/[\uD800-\uDFFF]/u.test(item))return item;
    return marker+intern(item)
   }
  }else if(name==='history'&&Array.isArray(item)&&item.length>=32){
   // Append-only conversations usually change just their final block. Compare
   // exact text so edits and rewinds are always saved, including nested state.
   const blocks=[];
   for(let i=0;i<item.length;i+=32)blocks.push(intern(JSON.stringify(item.slice(i,i+32))));
   return {[marker]:blocks}
  }
  return item
 });
 return {keys,args:{value,nonce,refs:[...keys.values()],assets}}
}
function djUnpackSnapshot(raw){
 const keys=new Map();
 if(typeof raw==='string')return {state:JSON.parse(raw),keys};
 if(!/^[0-9a-f]{32}$/.test(raw?.nonce)||typeof raw.value!=='string'||!raw.assets)throw Error('存档索引损坏');
 const marker='@rf:'+raw.nonce+':';
 function read(id){
  if(typeof id!=='string'||!/^[0-9a-f]{32}$/.test(id)||!Object.hasOwn(raw.assets,id)||typeof raw.assets[id]!=='string')throw Error('存档资源缺失');
  const text=raw.assets[id];keys.set(text,id);return text
 }
 const state=JSON.parse(raw.value,(_,item)=>{
  if(typeof item==='string'&&item.startsWith(marker))return read(item.slice(marker.length));
  if(item&&typeof item==='object'&&Object.hasOwn(item,marker)){
   if(!Array.isArray(item[marker])||Object.keys(item).length!==1)throw Error('聊天索引损坏');
   const history=[];
   for(const id of item[marker]){
    const part=JSON.parse(read(id));
    if(!Array.isArray(part)||!part.length||part.length>32)throw Error('聊天记录损坏');
    history.push(...part)
   }
   return history
  }
  return item
 });
 return {state,keys}
}
let djSavedRevision=-1,djWriting=null,djSaveQueued=false,djDirtySince=null,djIdleSave=null;
function djCancelScheduled(){
 clearTimeout(djSaving);
 if(djIdleSave!=null){window.cancelIdleCallback?.(djIdleSave);djIdleSave=null}
}
function djQueueSave(){
 if(!djCanSave)return false;
 if(document.hidden){djSaveNow();return true}
 djCancelScheduled();
 const now=Date.now();
 djDirtySince??=now;
 const left=Math.max(0,2400-(now-djDirtySince));
 djSaving=setTimeout(()=>{
  if(left<=480||typeof window.requestIdleCallback!=='function'){djSaveNow();return}
  djIdleSave=window.requestIdleCallback(djSaveNow,{timeout:Math.min(left-480,450)})
 },Math.min(480,left));
 return true
}
function djSaveNow(){
 if(!djPort||!djCanSave)return;
 djCancelScheduled();djDirtySince=null;
 if(djSavedRevision===revision)return;
 if(djWriting){djSaveQueued=true;return djWriting}
 const rev=revision;
 try{
  const {keys,args}=djSnapshot(lib);
  djWriting=djNative('save',args).then(ok=>{
   if(ok!==true)throw Error('未收到写入确认');
   djBlobKeys=keys;djSavedRevision=rev
  }).catch(e=>toast('存档失败 · '+e.message)).then(()=>{
   djWriting=null;
   const pending=djSaveQueued;djSaveQueued=false;
   if(revision!==rev&&(pending||document.hidden))return djSaveNow();
   return djSavedRevision===revision
  });
  return djWriting
 }catch(e){toast('无法保存 · '+e.message)}
}
async function djVaultStore(){
 if(!djPort)return;
 const value=lib.vault?JSON.stringify({profiles:lib.api.profiles.map((p,i)=>({url:p.url,key:secrets[i]||''})),vector:{url:lib.vector?.url,key:vectorSecret},extra:djSecret,urls:djServiceURLs()}):'';
 if(!await djNative('vaultWrite',{value}))throw Error('钥匙串未保存，请检查签名配置')
}
async function djRestore(){
 if(!djPort)return restore();
 djCanSave=false;
 let raw;
 try{raw=await djNative('load');
 if(raw!==''){
  const {state:parsed,keys}=djUnpackSnapshot(raw);
  if(!parsed?.presets?.length||!parsed.api?.profiles?.length||!Array.isArray(parsed.team))throw Error('存档结构不完整');
  lib=parsed;djBlobKeys=keys
 }
 djCanSave=true
 }catch(e){toast('存档未载入，已暂停写入 · '+e.message);return}
 if(lib.vault)try{
  const v=JSON.parse(await djNative('vaultRead')||'{}');
  secrets=lib.api.profiles.map((p,i)=>v.profiles?.[i]?.url===p.url?v.profiles[i].key:'');
  if(v.vector&&v.vector.url===lib.vector?.url)vectorSecret=v.vector.key||'';
  for(const [k,url] of Object.entries(djServiceURLs()))if(v.urls?.[k]===url)djSecret[k]=v.extra?.[k]||''
 }catch{toast('未能读取钥匙串，请重新输入密钥')}
}
function djImportMenu(){
 const label=djExternal?.length?djExternal[0].name+(djExternal.length>1?' 等 '+djExternal.length+' 份':''):'从「文件」或 iCloud 选择资料';
 const choices={plugin:'Tavo 插件',theme:'聊天主题',rx:'正则脚本',world:'世界观',card:'角色卡',books:'世界书',presets:'预设',front:'交互页面'};
 modal('导入文件','import','<p class="hint">'+esc(label)+'</p><div class="dj-import">'+Object.entries(choices).map(([k,v])=>btn('djChoose',v,'pill',k)).join('')+'</div><p class="hint">插件、主题、正则和角色卡可以批量选择。导入后请先核对内容和权限。</p>')
}
async function djChoose(type){
 const files=djExternal||await djPickFiles(['rx','card','plugin','theme'].includes(type));djExternal=null;
 if(!files?.length)return;
 const f=files[0];if(!f)return;
 if(type==='plugin'){pluginPanel();return plugReceive({target:{files,value:''}})}
 if(type==='rx'){regexPanel();return $('rxFile').onchange({target:{files}})}
 if(type==='theme'){
  const themes=[];for(const file of files)themes.push(await djThemeUnpack(new Uint8Array(await file.arrayBuffer())));
  themes.forEach(x=>djThemeInstall(x));return djThemePanel()
 }
 if(type==='card'||type==='world')return readFiles({target:{files,id:type==='world'?'fileW':'fileC',value:''}});
 if(type==='front'){if(f.size>1800000)throw Error('页面文件过大');return frontLab({html:await f.text(),js:'',css:''})}
 if(f.size>50000000)throw Error('文件过大');
 const data=JSON.parse((await f.text()).replace(/^\uFEFF/,''));
 if(type==='books'&&data.spec==='dujie_books_v1'){nav(type);return grRestore(data,lib.active)}
 const b=type==='books',doc=(b?DJLore:DJPreset).parse(data,f.name);
 if(b){doc.scope='w:'+lib.active;lib.books.unshift(doc);edState.book=doc.id}else{lib.presets.unshift(doc);lib.preset=doc.id}
 edClear();persist();nav(type);toast('已导入 · '+doc.name)
}
function djNativeAct(go,id,el){
 if(go==='djImport'){djExternal=null;return djImportMenu()}
 if(go==='djChoose')return djChoose(id);
 if(go.startsWith('djMemory'))return djMemoryAct(go);
 return djServiceAct(go,id,el)
}
