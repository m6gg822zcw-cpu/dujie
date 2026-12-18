// Runs inside an opaque srcdoc. Storage is per frame and dies with that frame.
function setupDJPluginFiles(sdk,rpc,boot){
 'use strict';
 if(typeof window==='undefined')return;
 function memoryStorage(){
  const values=new Map(),limit=2*1024*1024;
  let used=0;
  const api={
   get length(){return values.size},
   key(i){return Array.from(values.keys())[Number(i)>>>0]??null},
   getItem(key){return values.get(String(key))??null},
   setItem(key,value){
    key=String(key);value=String(value);
    const size=used+value.length+(values.has(key)?-values.get(key).length:key.length);
    if(size>limit||(!values.has(key)&&values.size>=4096))throw new DOMException('临时存储已满','QuotaExceededError');
    values.set(key,value);used=size
   },
   removeItem(key){
    key=String(key);
    if(values.has(key)){used-=key.length+values.get(key).length;values.delete(key)}
   },
   clear(){used=0;values.clear()}
  };
  return new Proxy(Object.create(null),{
   get(_,k){return Object.hasOwn(api,k)?api[k]:values.get(k)},
   set(_,k,v){api.setItem(k,v);return true},
   has(_,k){return Object.hasOwn(api,k)||values.has(k)},
   deleteProperty(_,k){api.removeItem(k);return true},
   ownKeys(){return Array.from(values.keys())},
   getOwnPropertyDescriptor(_,k){
    if(values.has(k))return {value:values.get(k),enumerable:true,writable:true,configurable:true}
   }
  })
 }
 for(const key of ['localStorage','sessionStorage']){
  try{
   const current=window[key];
   if(current&&typeof current.length==='number')continue
  }catch{}
  try{Object.defineProperty(window,key,{configurable:true,enumerable:true,value:memoryStorage()})}catch{}
 }
 if(!boot.plugin?.id||typeof window.fetch!=='function')return;
 const previous=window.fetch.bind(window);
 window.fetch=async function(input,options){
  const url=String(input?.url??input).trim();
  // Absolute URLs retain the existing service bridge, permissions and CSP.
  if(/^(?:[a-z][a-z0-9+.\-]*:|\/\/)/i.test(url))return previous(input,options);
  const method=String(options?.method??input?.method??'GET').toUpperCase();
  if(!['GET','HEAD'].includes(method)||options?.body!=null)throw new TypeError('插件包资源只支持 GET 或 HEAD');
  const signal=options?.signal??input?.signal;
  function check(){if(signal?.aborted)throw signal.reason??new DOMException('请求已取消','AbortError')}
  check();
  const asset=await rpc('plugin.asset',[url,method]);
  check();
  if(!asset)return new Response(null,{status:404,statusText:'Not Found'});
  let body=asset.data;
  if(asset.binary&&method!=='HEAD'){
   const bytes=atob(body);
   body=new Uint8Array(bytes.length);
   for(let i=0;i<bytes.length;i++)body[i]=bytes.charCodeAt(i)
  }
  return new Response(method==='HEAD'?null:body,{headers:{'Content-Type':asset.type}})
 }
}

// Only the host's current package and document path are authoritative. Never
// resolve a client-supplied plugin id against the installed package catalogue.
function rfPluginAsset(c,args){
 const p=c.p;
 if(c.dead||!p?.enabled||!p.id||!p.files)throw Error('插件未启用');
 const [raw,method]=args;
 if(typeof raw!=='string'||raw.length>8192||!['GET','HEAD'].includes(method))throw Error('插件资源请求无效');
 let path=raw.split(/[?#]/,1)[0];
 if(/%2f|%5c/i.test(path))throw Error('插件资源路径无效');
 path=decodeURIComponent(path);
 if(!path||/[:\\\x00-\x1f\x7f]/.test(path)||path.startsWith('//'))throw Error('插件资源路径无效');
 const base=c.basePath||p.entryPaths?.[0]||'';
 let parts=base.split('/').slice(0,-1);
 if(path.startsWith('/')||path.startsWith('plugins/')){
  const prefix='plugins/'+p.id+'/';
  path=path.replace(/^\//,'');
  if(!path.startsWith(prefix))throw Error('只能读取当前插件包内的资源');
  parts=[];path=path.slice(prefix.length)
 }
 for(const piece of path.split('/')){
  if(!piece||piece==='.')continue;
  if(piece==='..'){
   if(!parts.length)throw Error('插件资源不能超出包目录');
   parts.pop()
  }else parts.push(piece)
 }
 const key=parts.join('/');
 if(!Object.hasOwn(p.files,key)||typeof p.files[key]!=='string')return null;
 const value=p.files[key],ext=key.split('.').at(-1).toLowerCase();
 const types={json:'application/json',map:'application/json',css:'text/css',js:'text/javascript',mjs:'text/javascript',
  cjs:'text/javascript',html:'text/html',htm:'text/html',xml:'application/xml',md:'text/markdown',txt:'text/plain',
  ts:'text/plain',yaml:'application/yaml',yml:'application/yaml'};
 const binary=!Object.hasOwn(types,ext)&&/^data:([\w.+-]+\/[\w.+-]+);base64,/.exec(value);
 const type=binary?binary[1]:(Object.hasOwn(types,ext)?types[ext]:'text/plain')+'; charset=utf-8';
 return {type,binary:!!binary,data:method==='HEAD'?null:binary?value.slice(binary[0].length):value}
}
