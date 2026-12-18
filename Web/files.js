
// This function is serialized into sandboxed documents. It handles only the
// public API and presentation. The host checks every operation independently.
function setupDJFiles(sdk,rpc,boot){
 'use strict';
 const virtual=/^files\/(chat|global|tmp)\/([^/]+)$/;
 function normalize(name,scope){
  const m=typeof name==='string'&&virtual.exec(name);
  if(m&&scope&&m[1]!==scope)throw Error('文件路径与作用域冲突');
  scope=m?m[1]:scope??'chat';name=m?m[2]:name;
  if(!['chat','global','tmp'].includes(scope)||typeof name!=='string'||!name.trim()||name==='.'||/[\\:/\x00-\x1f]/.test(name)||name.includes('..'))throw Error('文件名或作用域无效');
  return 'files/'+scope+'/'+name
 }
 const f=sdk.file;
 for(const key of ['import','delete','list','exists','export']){
  f[key]=async(...args)=>{
   const answer=await rpc('file.'+key,args);
   if(key!=='export'&&key!=='delete')return answer
  }
 }
 // Each read still visits the host, including permission checks. Only a matching
 // version lets this frame reuse bytes. Keep original writes separate: decoding
 // a file can strip a UTF-8 BOM or replace malformed input.
 const recent=new Map(),textLimit=2*1024*1024;
 let units=0;
 function remember(key,token,text){
  const prior=recent.get(key);
  if(prior){units-=prior.text.length;recent.delete(key)}
  if(!token||typeof text!=='string'||text.length>textLimit)return;
  recent.set(key,{token,text});units+=text.length;
  while(units>textLimit||recent.size>8){
   const first=recent.keys().next().value;
   units-=recent.get(first).text.length;recent.delete(first)
  }
 }
 f.load=async(name,option)=>{
  const encoding=option?.encoding??'utf8';
  if(encoding!=='utf8')return rpc('file.load',[name,option]);
  const key='r'+normalize(name,typeof option==='string'?option:option?.scope);
  const last=recent.get(key);
  const result=await rpc('file.load',[name,option,{rfText:1,token:last?.token}]);
  if(!result?.rfText){remember(key);return result}
  const text=last&&result.token===last.token?last.text:result.text;
  remember(key,result.token,text);
  return text
 };
 f.save=async(name,text,option)=>{
  const encoding=option?.encoding;
  if(typeof text!=='string'||text.length<1024||text.length>textLimit||
     (encoding!=null?encoding!=='utf8':/^(?:data:|https?:\/\/)/i.test(text)))
   return rpc('file.save',[name,text,option]);
  const key='w'+normalize(name,typeof option==='string'?option:option?.scope);
  const last=recent.get(key);
  let result;
  if(last&&last.text===text)result=await rpc('file.save',[name,null,option,{rfText:1,token:last.token}]);
  if(!result||result.retry)result=await rpc('file.save',[name,text,option,{rfText:1}]);
  if(!result?.rfText)return result;
  remember(key,result.token,text);
  return result.path
 };
 f.url=normalize;
 for(const key of ['ask','alert','confirm','prompt','select','export','preview']){
  sdk.utils[key]=async(...args)=>{
   if(key==='preview'){
    const src=args[0];
    if(src&&typeof src!=='string')args[0]=src.getAttribute?.('src')||src.currentSrc||src.src;
    if(typeof args[0]!=='string'||!args[0].trim())throw Error('请选择可预览的图片')
   }
   const result=await rpc('utils.'+key,args);
   if(!['alert','export','preview'].includes(key))return result
  }
 }
 if(boot?.runtime||typeof document==='undefined'||typeof MutationObserver!=='function')return;
 // A virtual path is not a network URL. Resolve only passive media elements.
 const elem='img[src],audio[src],video[src],video[poster],source[src]', pending=new WeakMap();
 function resolve(node){
  if(!node?.matches?.(elem))return;
  for(const attr of node.tagName==='VIDEO'?['src','poster']:['src']){
   const path=node.getAttribute(attr);
   if(!path||!virtual.test(path))continue;
   let keys=pending.get(node);if(!keys){keys=new Map();pending.set(node,keys)}
   if(keys.get(attr)===path)continue;
   keys.set(attr,path);
   f.load(path,{encoding:'dataUrl'}).then(url=>{
    if(!node.isConnected||node.getAttribute(attr)!==path||typeof url!=='string'||!/^data:(?:image|audio|video)\/[-a-z0-9.+]+;base64,/i.test(url))return;
    node.setAttribute(attr,url);
    if(node.tagName==='SOURCE')node.parentElement?.load?.()
   }).catch(()=>{}).finally(()=>keys.delete(attr))
  }
 }
 const scan=node=>{resolve(node);node?.querySelectorAll?.(elem).forEach(resolve)};
 new MutationObserver(list=>{for(const m of list){
  if(m.type==='attributes')resolve(m.target);else for(const n of m.addedNodes)scan(n)
 }}).observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['src','poster']});
 scan(document)
}

const djFileCap=20*1024*1024;
const djFileExtensions={txt:'text/plain',log:'text/plain',md:'text/markdown',csv:'text/csv',html:'text/html',htm:'text/html',js:'text/javascript',css:'text/css',json:'application/json',jsonl:'application/x-ndjson',yaml:'application/yaml',zip:'application/zip',tpg:'application/zip',pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',heic:'image/heic',heif:'image/heif',gif:'image/gif',webp:'image/webp',avif:'image/avif',svg:'image/svg+xml',mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',ogg:'audio/ogg',mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf'};
function djFileMime(name,type){
 const s=String(type||'').trim().toLowerCase().split(';')[0];
 const ext=name.toLowerCase().split('.').pop();
 return s!=='application/octet-stream'&&/^[\w.+-]+\/[\w.+-]+$/.test(s)?s:Object.hasOwn(djFileExtensions,ext)?djFileExtensions[ext]:'application/octet-stream'
}
function djFileB64(bytes){
 let s='';
 for(let i=0;i<bytes.length;i+=24576)s+=btoa(String.fromCharCode(...bytes.subarray(i,i+24576)));
 return s
}
function djFileDecode64(s,cap=djFileCap){
 if(typeof s!=='string'||s.length>cap*1.4+128)throw Error('文件过大或内容无效');
 let bin;try{bin=atob(s)}catch{throw Error('Base64 内容无效')}
 const bytes=new Uint8Array(bin.length);
 for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
 return bytes
}
function djFileData(bytes,mime){return 'data:'+mime+';base64,'+djFileB64(bytes)}
function djFileUnpack(name,text,encoding){
 if(typeof text!=='string')throw Error('文件内容应为字符串');
 let bytes,mime;
 if(encoding==='base64')bytes=djFileDecode64(text);
 else if(encoding==='dataUrl'||encoding==null&&/^data:/i.test(text)){
  const m=/^data:([\w.+-]+\/[\w.+-]+)?(?:;charset=[\w-]+)?(;base64)?,/i.exec(text);
  if(!m)throw Error('dataUrl 无效');
  const value=text.slice(m[0].length);mime=m[1];
  bytes=m[2]?djFileDecode64(value):new TextEncoder().encode(decodeURIComponent(value))
 }else if(encoding==null||encoding==='utf8')bytes=new TextEncoder().encode(text);
 else throw Error('文件编码无效');
 if(bytes.length>djFileCap)throw Error('文件超过 20 MiB');
 return {bytes,mime:djFileMime(name,mime)}
}
function djFileName(name){
 if(typeof name!=='string'||!name.trim()||name.length>255||name==='.'||name.includes('..')||/[\\:/\x00-\x1f\x7f]/.test(name)||['__proto__','constructor','prototype'].includes(name))throw Error('文件名无效');
 return name
}
function djFilePath(value,scope){
 if(scope!=null&&!['chat','global','tmp'].includes(scope))throw Error('文件作用域无效');
 const m=typeof value==='string'&&/^files\/(chat|global|tmp)\/([^/]+)$/.exec(value);
 if(m&&scope&&scope!==m[1])throw Error('文件路径与作用域冲突');
 const name=djFileName(m?m[2]:value),target=m?m[1]:scope??'chat';
 return {name,scope:target,path:'files/'+target+'/'+name}
}
function djFileOptions(option,keys){
 const opts=typeof option==='string'?{scope:option}:option??{};
 if(typeof opts!=='object'||Array.isArray(opts)||Object.keys(opts).some(k=>!keys.includes(k)))throw Error('文件选项无效');
 return opts
}
const djFileTmpTimes=Object.create(null);
// Version tokens live in this process only. Check exact backing strings as
// well, since legacy imports can replace a file without touching its timestamp.
const djFileTextCache=new Map(),djFileTextBudget=6*1024*1024;
let djFileTextUnits=0,djFileTextSerial=0;
function djFileTextDrop(key){
 const entry=djFileTextCache.get(key);
 if(entry){djFileTextUnits-=entry.size;djFileTextCache.delete(key)}
}
function djFileTextEntry(db,name,decode){
 const key=JSON.stringify([db.key,name]),raw=db.files[name];
 let entry=djFileTextCache.get(key);
 if(entry&&entry.raw!==raw){djFileTextDrop(key);entry=null}
 if(!entry)entry={raw,token:typeof frontNonce==='function'?frontNonce():String(++djFileTextSerial)};
 if(decode&&entry.text===undefined)entry.text=new TextDecoder().decode(djFileUnpack(name,raw).bytes);
 djFileTextDrop(key);
 entry.size=raw.length+(entry.text?.length||0);
 if(entry.size>djFileTextBudget){entry.token=null;return entry}
 djFileTextCache.set(key,entry);djFileTextUnits+=entry.size;
 while(djFileTextUnits>djFileTextBudget||djFileTextCache.size>24)
  djFileTextDrop(djFileTextCache.keys().next().value);
 return entry
}
async function djFileBox(c,scope){
 if(!['chat','global','tmp'].includes(scope))throw Error('文件作用域无效');
 if(!c.p&&c.s)await frontRequire(c,'file','读写前端本地文件');
 frontGuard(c);
 const key=JSON.stringify([c.p?.id||'message',scope,scope==='chat'?c.s?.uuid||'preview':'']);
 const tmp=scope==='tmp';
 const all=tmp?frontTemp:lib.frontFiles??={},meta=tmp?djFileTmpTimes:lib.djFileTimes??={};
 const files=all[key]??={},dates=meta[key]??={};
 function commit(changes){
  frontGuard(c);
  const prevFiles=all[key],prevDates=meta[key],stamps={...prevDates};
  let next=prevFiles;
  const invalid=[];
  for(const [name,raw] of changes){
   djFileName(name);
   if(raw===null||prevFiles[name]!==raw){
    if(next===prevFiles)next={...prevFiles};
    if(raw===null)delete next[name];else next[name]=raw;
    invalid.push(JSON.stringify([key,name]))
   }
   if(raw===null)delete stamps[name];else stamps[name]=new Date().toISOString()
  }
  all[key]=next;meta[key]=stamps;
  try{if(!tmp&&persist()===false)throw Error('本机存储空间不足')}
  catch(e){all[key]=prevFiles;meta[key]=prevDates;throw e}
  for(const k of invalid)djFileTextDrop(k);
  return next
 }
 return {key,files,dates,commit}
}
function djFileChoice(c,{name,scope,path},required){
 return djFileBox(c,scope).then(({files})=>{
  if(!Object.hasOwn(files,name)){if(required)throw Error('找不到文件');return null}
  return {...djFileUnpack(name,files[name]),name,path}
 })
}
async function djFileRemote(c,src){
 if(typeof djRemoteBytes!=='function')throw Error('当前未启用外部下载');
 let url;try{url=new URL(src)}catch{throw Error('下载地址无效')}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.href.length>8192)throw Error('下载地址无效');
 if(!await frontConfirm(c,'下载外部资源？',url.href))throw Error('已取消下载');
 const r=await djRemoteBytes(url.href);frontGuard(c);
 if(!(r?.bytes instanceof Uint8Array)||r.bytes.length>djFileCap)throw Error('文件无效或超过 20 MiB');
 return {bytes:r.bytes,mime:djFileMime(url.pathname,r.mime)}
}
async function djFileImport(c,opts){
 const {multiple=false,scope='chat',extensions,conflict='rename'}=djFileOptions(opts,['multiple','scope','extensions','conflict']);
 if(typeof multiple!=='boolean'||!['rename','overwrite','error'].includes(conflict)||!['chat','global','tmp'].includes(scope))throw Error('导入选项无效');
 if(extensions!==undefined&&(!Array.isArray(extensions)||extensions.length===0||extensions.some(x=>typeof x!=='string'||!/^[a-z0-9_-]{1,32}$/i.test(x))))throw Error('扩展名应为不含点号的非空数组');
 const exts=extensions?.map(x=>x.toLowerCase())||[];
 let input;
 try{input=Array.from(await djPickFiles(multiple,exts)||[])}catch(e){if(e?.name==='AbortError'||/取消|cancel/i.test(e.message))return [];throw e}
 if(!input.length)return [];
 if(!multiple&&input.length>1)throw Error('本次只能导入单个文件');
 const pending=[];let total=0;
 for(const item of input){
  const originalName=djFileName(item.name);
  if(exts.length&&(!originalName.includes('.')||!exts.includes(originalName.split('.').pop().toLowerCase())))throw Error('文件类型不匹配 · '+originalName);
  if(item.size>djFileCap)throw Error('单文件不能超过 20 MiB');
  const bytes=new Uint8Array(await item.arrayBuffer());total+=bytes.length;
  if(total>32*1024*1024||bytes.length>djFileCap)throw Error('单文件上限 20 MiB，每批上限 32 MiB');
  const mimeType=djFileMime(originalName,item.type);
  pending.push({originalName,size:bytes.length,mimeType,raw:djFileData(bytes,mimeType)})
 }
 const db=await djFileBox(c,scope),changes=new Map(),out=new Map();
 for(const {originalName,size,mimeType,raw} of pending){
  let name=originalName,index=0;
  const dot=name.lastIndexOf('.'),base=dot>0?name.slice(0,dot):name,ext=dot>0?name.slice(dot):'';
  while(Object.hasOwn(db.files,name)||changes.has(name)){
   if(conflict==='error')throw Error('已有同名文件 · '+name);
   if(conflict==='overwrite')break;
   name=djFileName(base+' ('+(++index)+')'+ext)
  }
  changes.set(name,raw);out.set(name,{name,originalName,size,mimeType,path:'files/'+scope+'/'+name})
 }
 db.commit(changes);return [...out.values()]
}
async function djFileList(c,options){
 const {scope='chat',cursor,limit=100}=djFileOptions(options,['scope','limit','cursor']);
 if(!Number.isInteger(limit)||limit<1||limit>200)throw Error('分页条数须为 1 到 200');
 const prefix='files/'+scope+'/';
 if(cursor!=null&&(typeof cursor!=='string'||!cursor.startsWith(prefix)))throw Error('游标与作用域不匹配');
 if(cursor!=null)djFileName(cursor.slice(prefix.length));
 const db=await djFileBox(c,scope),remaining=Object.keys(db.files).sort().filter(k=>!cursor||prefix+k>cursor);
 const files=remaining.slice(0,limit).map(name=>{
  const raw=db.files[name];
  const m=typeof raw==='string'&&/^data:([\w.+-]+\/[\w.+-]+);base64,/i.exec(raw);
  const size=m?Math.max(0,Math.floor((raw.length-m[0].length)*.75)-(raw.endsWith('==')?2:raw.endsWith('=')?1:0)):new TextEncoder().encode(String(raw)).length;
  return {path:prefix+name,name,size,mimeType:djFileMime(name,m?.[1]),modifiedAt:db.dates[name]||'1970-01-01T00:00:00.000Z'}
 });
 return remaining.length>limit?{files,nextCursor:files.at(-1).path}:{files}
}

function djFilePromptSpec(kind,args){
 let opt=kind==='ask'?args[0]:kind==='select'?{question:args[1]||'请选择',options:args[0],allowOther:false,defaultValue:args[2]}:{question:args[0],defaultValue:args[1]};
 if(kind==='ask'&&typeof opt==='string')opt={question:opt};
 if(!opt||typeof opt!=='object'||typeof opt.question!=='string'||!opt.question.trim()||Object.keys(opt).some(k=>!['question','options','allowOther','defaultValue','placeholder'].includes(k)))throw Error('提问参数无效');
 if(opt.options!==undefined&&!Array.isArray(opt.options)||opt.allowOther!==undefined&&typeof opt.allowOther!=='boolean'||['placeholder','defaultValue'].some(k=>opt[k]!=null&&typeof opt[k]!=='string'))throw Error('提问参数类型无效');
 const options=[],seen=new Set();
 for(let row of opt.options||[]){
  if(typeof row==='string')row={value:row,label:row};
  if(!row||typeof row!=='object'||Object.keys(row).some(k=>!['value','label','description','meta'].includes(k))||['value','label'].some(k=>typeof row[k]!=='string'||!row[k].trim())||['description','meta'].some(k=>row[k]!=null&&typeof row[k]!=='string'))throw Error('选项格式无效');
  const value=row.value.trim();
  if(seen.has(value))throw Error('选项值重复');
  seen.add(value);options.push({...row,value,label:row.label.trim()})
 }
 const custom=kind==='prompt'||kind==='ask'&&opt.allowOther!==false;
 const selected=opt.defaultValue?.trim();
 if((kind==='ask'||kind==='select')&&!custom&&(!options.length||kind==='ask'&&selected!=null&&!seen.has(selected)))throw Error('选项或默认值无效');
 return {options,question:opt.question.trim(),placeholder:opt.placeholder||'输入回答',selected,custom,text:custom&&!seen.has(selected)?opt.defaultValue||'':''}
}
function djFileSheet(c,title,spec,draw){
 return rfPermissionQueue(c,job=>djFileSheetNow(c,title,spec,draw,job))
}
function djFileSheetNow(c,title,spec,draw,job){
 frontGuard(c);
 const panel=document.createElement('dialog');panel.className='frontPermit';
 const add=(tag,label,cls='',parent=panel)=>{
  const el=document.createElement(tag);el.textContent=label;if(cls)el.className=cls;parent.appendChild(el);return el
 };
 add('h3',title);
 const origin=add('small','来源 · '+(c.p?.name||c.title||'消息前端'));origin.style.cssText='display:block;overflow-wrap:anywhere;color:var(--sub);margin-bottom:12px';
 const el=add('p',spec.question);el.style.cssText='white-space:pre-wrap;margin:10px 0 16px';
 panel.onkeydown=e=>e.stopPropagation();
 return new Promise((resolve,reject)=>{
  function finish(result){
   if(frontDialog!==panel)return;
   frontDialog=null;job.cancel=null;panel.close();panel.remove();resolve(result)
  }
  const cancel=()=>finish(spec.cancel);
  panel.oncancel=e=>{e.preventDefault();cancel()};
  frontDialog=panel;job.cancel=cancel;
  try{
   document.body.appendChild(panel);
   const focus=draw({add,panel,finish,cancel});
   panel.showModal();focus?.focus?.({preventScroll:true})
  }catch(e){frontDialog=null;job.cancel=null;panel.remove();reject(e)}
 })
}
function djFilePrompt(c,kind,args){
 const opts=djFilePromptSpec(kind,args);
 const cancel=kind==='ask'?{status:'cancelled'}:kind==='confirm'?false:null;
 const head=({ask:'插件提问',select:'请选择',prompt:'输入内容',confirm:'请确认',alert:'插件提示'})[kind];
 return djFileSheet(c,head,{question:opts.question,cancel},({add,finish,cancel})=>{
  let first=null,field;
  const answer=(value,source)=>finish(kind==='ask'?{status:'answered',answer:value,source}:value);
  const list=add('div','');list.style.cssText='display:grid;gap:8px;max-height:42dvh;overflow:auto';
  for(const item of opts.options){
   const selected=opts.selected===item.value;
   const button=add('button',item.label,'pill'+(selected?' gold':''),list);
   button.style.cssText='display:block;text-align:left;white-space:normal;overflow-wrap:anywhere;padding:11px 14px';
   for(const detail of [item.meta,item.description])if(detail)add('small',detail,'',button).style.cssText='display:block;margin-top:2px;opacity:.78';
   button.onclick=()=>answer(item.value,'option');if(selected||!first)first=button
  }
  if(opts.custom){
   field=add('textarea','');field.value=opts.text;field.rows=3;field.placeholder=opts.placeholder;
   field.style.cssText='border:1px solid var(--hair);border-radius:12px;background:#f9f4ed;padding:12px;font-size:16px;width:100%;margin-top:12px;color:var(--ink)';
   first||=field
  }
  const bar=add('div','','actionbar');
  if(kind!=='alert'){const back=add('button','取消','pill',bar);back.onclick=cancel;first||=back}
  if(field||kind==='confirm'||kind==='alert'){
   const submit=add('button','确定','pill gold',bar);first||=submit;
   if(field&&kind==='ask'){field.oninput=()=>{submit.disabled=!field.value.trim()};field.oninput()}
   submit.onclick=()=>{
    if(!field)return finish(true);
    if(kind==='prompt'||field.value.trim())answer(kind==='prompt'?field.value:field.value.trim(),'custom')
   }
  }
  return first
 })
}
async function djFilePreview(c,arg){
 if(typeof arg!=='string'||!arg.trim())throw Error('图片来源无效');
 let img;
 if(/^files\//.test(arg)){
  if(c.p&&!c.p.permissions?.includes('file'))await frontRequire(c,'file','读取前端图片文件');
  img=await djFileChoice(c,djFilePath(arg),true)
 }else if(/^https?:\/\//i.test(arg))img=await djFileRemote(c,arg);
 else img=djFileUnpack('image',arg,'dataUrl');
 if(!/^image\/(png|jpeg|webp|avif|gif|heic|heif|bmp)$/i.test(img.mime))throw Error('此文件无法作为图片预览');
 const name=img.name||'渡界图片.'+img.mime.split('/')[1];
 const showing=djFileSheet(c,'图片预览',{question:'',cancel:false},({add,finish,panel})=>{
  panel.style.cssText='width:96vw;max-width:1100px;max-height:95dvh;padding:16px';
  const stage=add('div','');stage.style.cssText='max-height:63dvh;overflow:auto;border-radius:12px;background:#201c1d;overscroll-behavior:contain';
  const pic=add('img','','',stage);pic.alt='点击放大或缩小';pic.style.cssText='display:block;width:100%;height:auto;max-width:none;cursor:zoom-in';
  pic.src=djFileData(img.bytes,img.mime);let zoom=1;
  const scale=n=>{zoom=Math.min(5,Math.max(1,n));pic.style.width=zoom*100+'%';pic.style.cursor=zoom===1?'zoom-in':'zoom-out'};
  pic.onclick=()=>scale(zoom===1?2:1);
  const row=add('div','','actionbar');row.style.cssText='display:flex;gap:8px;flex-wrap:wrap';
  const action=(title,fn)=>{const el=add('button',title,'pill',row);el.onclick=fn;return el};
  action('−',()=>scale(zoom-.5));action('＋',()=>scale(zoom+.5));
  action('存储或分享',async()=>{try{frontGuard(c);await djExportFile(name,img.bytes,img.mime,true)}catch(e){toast(e.message)}});
  return action('关闭',()=>finish(true))
 });
 showing.catch(e=>toast(e.message));return true
}
async function djFilesRPC(c,path,args=[]){
 frontGuard(c);
 const [key,second,third]=args;
 if(path==='utils.preview')return djFilePreview(c,key);
 if(/^utils\.(ask|select|prompt|alert|confirm)$/.test(path))return djFilePrompt(c,path.slice(6),args);
 if(path==='file.import')return djFileImport(c,key);
 if(path==='file.list')return djFileList(c,key);
 if(path==='file.export'||path==='utils.export'){
  const legacy=path==='utils.export';
  let data;
  if(!legacy&&args.length===1&&typeof key==='string'&&key.startsWith('files/')){
   data=await djFileChoice(c,djFilePath(key),true)
  }else{
   const name=djFileName(key),{encoding='utf8'}=djFileOptions(third,['encoding']);
   if(legacy){
    try{data={name,...djFileUnpack(name,second,'base64')}}catch{data={name,...djFileUnpack(name,second,'utf8')}}
   }else data={name,...djFileUnpack(name,second,encoding)}
  }
  frontGuard(c);await djExportFile(data.name,data.bytes,data.mime,false);return
 }
 if(path==='file.save'){
  const opts=djFileOptions(third,['scope','encoding']),v=djFilePath(key,opts.scope);
  const hint=args[3]?.rfText===1&&(opts.encoding==null||opts.encoding==='utf8')?args[3]:null;
  if(hint&&second===null&&typeof hint.token==='string'){
   const db=await djFileBox(c,v.scope),entry=djFileTextCache.get(JSON.stringify([db.key,v.name]));
   if(!entry||entry.token!==hint.token||!Object.hasOwn(db.files,v.name)||entry.raw!==db.files[v.name])return {retry:true};
   db.commit([[v.name,entry.raw]]);
   return {rfText:1,token:entry.token,path:v.path}
  }
  const file=opts.encoding==null&&typeof second==='string'&&/^https?:\/\//i.test(second)?await djFileRemote(c,second):djFileUnpack(v.name,second,opts.encoding);
  const db=await djFileBox(c,v.scope);
  const files=db.commit([[v.name,djFileData(file.bytes,file.mime)]]);
  if(hint)return {rfText:1,token:djFileTextEntry({key:db.key,files},v.name,false).token,path:v.path};
  return v.path
 }
 if(['file.load','file.exists','file.delete'].includes(path)){
  const opts=djFileOptions(second,path==='file.load'?['scope','encoding']:['scope']);
  const v=djFilePath(key,opts.scope);
  if(path!=='file.load'){
   const db=await djFileBox(c,v.scope),has=Object.hasOwn(db.files,v.name);
   if(path==='file.exists')return has;
   if(has)db.commit([[v.name,null]]);return
  }
  if((opts.encoding??'utf8')==='utf8'){
   const db=await djFileBox(c,v.scope);
   if(!Object.hasOwn(db.files,v.name))return null;
   const entry=djFileTextEntry(db,v.name,true);
   if(third?.rfText!==1||!entry.token)return entry.text;
   return entry.token===third.token?{rfText:1,token:entry.token}:{rfText:1,token:entry.token,text:entry.text}
  }
  const file=await djFileChoice(c,v,false);if(!file)return null;
  switch(opts.encoding??'utf8'){
   case 'base64':return djFileB64(file.bytes);
   case 'dataUrl':return djFileData(file.bytes,file.mime);
   default:throw Error('读取编码无效')
  }
 }
 throw Error('暂不支持 '+path)
}
