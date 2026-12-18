
// Tavo-compatible portable theme records. Styles and code only enter sandboxed message frames.
const djThemeKeys={
 name:'name',displayMode:'display_mode',visualNovelBubbleHeightRatio:'visual_novel_bubble_height_ratio',
 bubbleDisplayType:'bubble_display_type',userBubble:'user_bubble',characterBubble:'character_bubble',
 userBubbleFont:'user_bubble_font',characterBubbleFont:'character_bubble_font',
 userAvatar:'user_avatar',characterAvatar:'character_avatar',groupUserAvatar:'group_user_avatar',
 groupCharacterAvatar:'group_character_avatar',background:'background',thinking:'thinking',statusBar:'status_bar',console:'console'
};
const djThemeStore=()=>lib.chatThemes??=[];
const djThemeGet=v=>djThemeStore().find(item=>item.id===(v?.id??v))||null;
const djThemeCurrent=s=>djThemeGet(s?.themeId)||djThemeGet(lib.defaultChatTheme);
const djThemeTitle=item=>item?{id:item.id,name:item.name}:null;
const djThemeCheck=(cond,msg='主题格式有误')=>{if(!cond)throw Error(msg)};
const djThemeObject=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
const djThemeSafeName=n=>typeof n==='string'&&n.length>0&&n.length<=220&&!/[\\/:*?"<>|\x00-\x1f\x7f]/.test(n)&&!/[. ]$/.test(n)&&n===n.trim()&&!/^(?:\.{1,2}|__proto__|constructor|prototype|(?:con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\..*)?)$/i.test(n);
const djThemeColor=c=>typeof c==='string'&&/^#[0-9A-Fa-f]{8}$/.test(c);
const djThemeCSSColor=c=>djThemeColor(c)?'#'+c.slice(3)+c.slice(1,3):'inherit';
const djThemeSchema=(()=>{
 const bubble={color:'color',blur:[0,100],radius:[0,50],alignment:['left','right']};
 const font={fontFamily:'family',fontSize:[1,100],fontWeight:[100,900],fontStyle:['normal','italic'],color:'color'};
 const style={textStyle:font,toneTextStyle:{...font,color:'optionalColor'},quoteTextStyle:{...font,color:'optionalColor'},toneHighlight:'boolean',quoteHighlight:'boolean',toneDelimiters:'delimiters',quoteDelimiters:'delimiters',toneSymbol:'string',quoteSymbol:'string'};
 const avatar={avatar:'boolean',name:'boolean',radius:[0,100]};
 const text={fontSize:[1,100],fontWeight:[100,900],color:'color',backgroundColor:'color'};
 return {name:'string',customCss:'string',customJs:'string',displayMode:['message','visualNovel'],visualNovelBubbleHeightRatio:[.25,1],bubbleDisplayType:['bubble','flat'],
 userBubble:bubble,characterBubble:bubble,userBubbleFont:style,characterBubbleFont:style,userAvatar:avatar,characterAvatar:avatar,groupUserAvatar:avatar,groupCharacterAvatar:avatar,
 thinking:text,statusBar:text,background:{useAvatar:'boolean',image:'image',opacity:[0,1],color:'color',bottomOverlayType:['auto','none','custom'],bottomOverlayColor:'color'},
 console:{color:'color',blur:[0,100],radius:[0,50],sendColor:'color',fontSize:[1,100],fontWeight:[100,900],fontColor:'color',placeholderColor:'color'}};
})();
function djThemeMerge(base,patch,def=djThemeSchema,fromPackage=false){
 djThemeCheck(djThemeObject(patch));
 const result={...base};
 for(let [key,value] of Object.entries(patch)){
  if(!Object.hasOwn(def,key)){
   if(fromPackage)continue;
   throw Error('不支持的主题字段 · '+key)
  }
  const spec=def[key];
  if(djThemeObject(spec)){result[key]=djThemeMerge(base?.[key]||{},value,spec,fromPackage);continue}
  if(fromPackage&&(spec==='color'||spec==='optionalColor')&&Number.isInteger(value)&&value>=-2147483648&&value<=4294967295)value='#'+(value>>>0).toString(16).padStart(8,'0').toUpperCase();
  const valid=Array.isArray(spec)?(typeof spec[0]==='number'?Number.isFinite(value)&&value>=spec[0]&&value<=spec[1]&&(key!=='fontWeight'||Number.isInteger(value)):spec.includes(value)):
   spec==='color'?djThemeColor(value):spec==='optionalColor'?value===null||djThemeColor(value):
   spec==='delimiters'?Array.isArray(value)&&value.length<=256&&value.every(x=>typeof x==='string'&&x.length<=100):
   spec==='family'||spec==='image'?value===null||typeof value==='string':typeof value===spec;
  djThemeCheck(valid,'主题属性无效 · '+key);
  if(key==='name'&&spec==='string'){value=value.trim();djThemeCheck(value.length>=1&&value.length<=40,'主题名称需为 1 至 40 个字符')}
  if(typeof value==='string')djThemeCheck(value.length<=1500000,'主题字段过长');
  result[key]=value
 }
 return result
}
function djThemeMake(patch,fromPackage=false){
 const defaultFont={fontSize:16,fontWeight:400,fontFamily:null,fontStyle:'normal',color:'#FF41332C'};
 const font={textStyle:defaultFont,toneTextStyle:{...defaultFont,color:null},quoteTextStyle:{...defaultFont,color:null},toneHighlight:true,quoteHighlight:true,toneDelimiters:['**','()','（）'],quoteDelimiters:['“”','「」','""'],toneSymbol:'none',quoteSymbol:'""'};
 const avatar={avatar:true,name:true,radius:50},screen={fontSize:14,fontWeight:400,color:'#FF614738',backgroundColor:'#00FFFFFF'};
 const t=djThemeMerge({displayMode:'message',bubbleDisplayType:'bubble',visualNovelBubbleHeightRatio:.6,
 background:{useAvatar:false,color:'#00FFFFFF',image:null,opacity:1,bottomOverlayType:'auto',bottomOverlayColor:'#FF222222'},
 userBubble:{color:'#FFF7EBDC',radius:14,blur:0,alignment:fromPackage&&patch.userBubble?'left':'right'},
 characterBubble:{color:'#FFFBF7F1',radius:14,blur:0,alignment:'left'},userBubbleFont:font,characterBubbleFont:font,
 userAvatar:avatar,characterAvatar:avatar,groupUserAvatar:avatar,groupCharacterAvatar:avatar,thinking:screen,statusBar:screen,
 console:{color:'#FFFCF6EE',radius:16,blur:0,fontColor:'#FF3B2C28',fontSize:16,fontWeight:400,placeholderColor:'#FF96796A',sendColor:'#FF973730'},
 customCss:'',customJs:''},patch,djThemeSchema,fromPackage);
 djThemeCheck(t.name,'请填写主题名');return t
}
function djThemeData(item){
 const {data,...normal}=item;
 return normal
}
function djThemeURI(bytes,type){
 let raw='';for(let i=0;i<bytes.byteLength;i+=12288)raw+=btoa(String.fromCharCode(...bytes.subarray(i,i+12288)));
 return 'data:'+type+';base64,'+raw
}
function djThemeBytes(value){
 if(value instanceof Uint8Array)return value;
 if(ArrayBuffer.isView(value))return new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
 if(typeof value==='string'&&/^data:[a-zA-Z0-9.+/-]+;base64,/.test(value)){
  const result=atob(value.slice(value.indexOf(',')+1));
  return Uint8Array.from(result,x=>x.charCodeAt(0))
 }
 return new TextEncoder().encode(String(value??''))
}
function djThemeMime(name){
 const m={png:'image/png',gif:'image/gif',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',svg:'image/svg+xml',bmp:'image/bmp',heif:'image/heif',heic:'image/heic',avif:'image/avif',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf',otf:'font/otf',mp3:'audio/mpeg',mp4:'video/mp4',wav:'audio/wav',css:'text/css',thm:'application/zip'};
 const ext=name.split('.').pop().toLowerCase();return Object.hasOwn(m,ext)?m[ext]:'application/octet-stream'
}
function djThemeFree(files,name){
 djThemeCheck(djThemeSafeName(name),'请使用单层合法文件名');
 const used=new Set(files.map(n=>n.toLowerCase())),p=name.lastIndexOf('.'),ext=p>0?name.slice(p):'',base=p>0?name.slice(0,p):name;
 let out=name,i=0;while(used.has(out.toLowerCase()))out=base+' ('+(++i)+')'+ext;
 return out
}
const djThemeAsset=(item,name)=>({name,url:'theme/assets/'+encodeURIComponent(name),size:Math.floor((item.data[name].split(',')[1]||'').replace(/=+$/,'').length*.75)});
function djThemeResolve(item,url){
 if(!item||typeof url!=='string'||!url.startsWith('theme/assets/'))return '';
 let name;try{name=decodeURIComponent(url.slice(13))}catch{return ''}
 return djThemeSafeName(name)&&Object.hasOwn(item.data,name)?item.data[name]:''
}
function djThemeURL(s,url){return djThemeResolve(djThemeCurrent(s),url)}
function djThemeAddAsset(data,name,bytes){
 djThemeCheck(djThemeSafeName(name)&&!Object.hasOwn(data,name),'主题资源文件名无效或重名');
 djThemeCheck(bytes.length<=20*1024*1024,'主题资源过大');
 data[name]=djThemeURI(bytes,djThemeMime(name))
}
async function djThemeUnpack(bytes){
 const files=await DJTpg.unpack(bytes,true);
 djThemeCheck(typeof files['theme.json']==='string','主题包根目录缺少 theme.json');
 const raw=JSON.parse(files['theme.json'].replace(/^\uFEFF/,'')),patch={},data={};
 djThemeCheck(raw?.spec==='tavo_theme_v1','不支持此主题版本');
 for(const [api,pkg] of Object.entries(djThemeKeys))if(Object.hasOwn(raw,pkg))patch[api]=raw[pkg];
 if(djThemeObject(patch.background)){
  const {charAvatar,imageOpacity,...b}=patch.background;
  if(typeof charAvatar==='boolean')b.useAvatar=charAvatar;if(imageOpacity!=null)b.opacity=imageOpacity;patch.background=b
 }
 patch.customCss=files['custom.css']??raw.custom_css??'';
 patch.customJs=files['custom.js']??'';
 for(const [path,value] of Object.entries(files))if(path.startsWith('assets/'))djThemeAddAsset(data,path.slice(7),djThemeBytes(value));
 return {...djThemeMake(patch,true),data}
}
function djThemePack(t){
 const spec={spec:'tavo_theme_v1'};
 for(const [api,pkg] of Object.entries(djThemeKeys))if(t[api]!==undefined)spec[pkg]=t[api];
 const {useAvatar,image,opacity,...rest}=t.background;spec.background={charAvatar:useAvatar,image,imageOpacity:opacity,...rest};
 spec.custom_css=t.customCss;
 const source=JSON.stringify(spec,(k,v)=>/color$/i.test(k)&&djThemeColor(v)?parseInt(v.slice(1),16):v,2);
 const files={'theme.json':source};
 if(t.customCss)files['custom.css']=t.customCss;
 if(t.customJs)files['custom.js']=t.customJs;
 for(const [name,value] of Object.entries(t.data))files['assets/'+name]=djThemeBytes(value);
 return DJTpg.zipStore(files)
}
function djThemeInstall(candidate){
 const store=djThemeStore();let name=candidate.name;
 for(let n=2;store.some(x=>x.name===name);n++){
  const suf=' ('+n+')';name=candidate.name.slice(0,40-suf.length)+suf
 }
 const id=Math.max(lib.themeSerial||0,...store.map(x=>x.id))+1;
 lib.themeSerial=id;store.push({...candidate,name,id});persist();return id
}
function djThemeCommit(t,updated){
 const store=djThemeStore(),index=store.indexOf(t);djThemeCheck(index>=0,'此主题已发生变更，请重试');
 const s=frontSession(),current=djThemeCurrent(s)?.id===t.id;
 if(updated)store[index]=updated;
 else{
  store.splice(index,1);
  if(lib.defaultChatTheme===t.id)delete lib.defaultChatTheme;
  for(const session of [s,lib.auto,...(lib.slots||[])])if(session?.themeId===t.id)delete session.themeId
 }
 persist();
 if(current&&s)setTimeout(()=>{if(frontSession()===s)frontRefresh(s)},50)
}
async function djThemeSaveChat(c,name,value,originalName){
 const native=typeof djFilesRPC==='function',names=[];
 if(native){
  let cursor;
  do{const list=await djFilesRPC(c,'file.list',[{scope:'chat',limit:200,cursor}]);names.push(...list.files.map(f=>f.name));cursor=list.nextCursor}while(cursor)
 }else names.push(...(await frontFile(c,'file.list',['chat'])).map(x=>typeof x==='string'?x:x.name));
 name=djThemeFree(names,name);
 const path=native?await djFilesRPC(c,'file.save',[name,value,{scope:'chat',encoding:'dataUrl'}]):await frontFile(c,'file.save',[name,value,'chat']);
 return {path,name,...(originalName?{originalName}:{}),mimeType:djThemeMime(name),size:djThemeBytes(value).byteLength}
}
async function djThemeReadChat(c,path){
 djThemeCheck(typeof path==='string'&&path.startsWith('files/chat/'),'请选择当前聊天的文件');
 const name=path.slice(11);djThemeCheck(djThemeSafeName(name),'文件名无效');
 const value=typeof djFilesRPC==='function'?await djFilesRPC(c,'file.load',[name,{scope:'chat',encoding:'dataUrl'}]):await frontFile(c,'file.load',[name,'chat']);djThemeCheck(value!=null,'找不到聊天文件');
 return {name,bytes:djThemeBytes(value)}
}

async function djThemeAssetRPC(c,t,op,arg,next){
 const keys=Object.keys(t.data),data={...t.data},title=t.name+' · ';
 if(op==='list')return keys.map(k=>djThemeAsset(t,k));
 if(op==='import'){
  let file;
  if(typeof arg==='string'&&/^https:\/\//i.test(arg)){
   const u=new URL(arg);djThemeCheck(!u.username&&!u.password,'不支持带凭据的资源地址');
   if(typeof djFileRemote==='function'&&typeof djRemoteBytes==='function'){
    const result=await djFileRemote(c,u.href);file={name:decodeURIComponent(u.pathname.split('/').pop()||'image'),bytes:result.bytes}
   }else{
   await frontConfirm(c,'从网络导入资源？',u.href);
   const response=await fetch(u.href,{redirect:'error',credentials:'omit'});
   djThemeCheck(response.ok&&Number(response.headers?.get('content-length')||0)<=20971520,'下载失败或文件过大');
   file={name:decodeURIComponent(u.pathname.split('/').pop()||'image'),bytes:new Uint8Array(await response.arrayBuffer())}
   }
  }else file=await djThemeReadChat(c,arg);
  const name=djThemeFree(keys,file.name);djThemeAddAsset(data,name,file.bytes);
  await frontConfirm(c,'导入主题资源？',title+name+' · '+file.bytes.length+' 字节');
  djThemeCommit(t,{...t,data});return djThemeAsset({data},name)
 }
 djThemeCheck(djThemeSafeName(arg)&&Object.hasOwn(data,arg),'主题资源不存在');
 if(op==='export')return djThemeSaveChat(c,arg,data[arg],arg);
 djThemeCheck(op==='rename'||op==='delete','主题资源操作不受支持');
 const rename=op==='rename';
 if(rename)djThemeCheck(djThemeFree(keys,next)===next,'已有同名资源');
 await frontConfirm(c,rename?'重命名主题资源？':'删除主题资源？',title+arg+(rename?' → '+next:''));
 if(rename)data[next]=data[arg];delete data[arg];
 const background={...t.background};
 if(djThemeResolve(t,background.image)&&decodeURIComponent(background.image.slice(13))===arg)background.image=rename?djThemeAsset({data},next).url:null;
 djThemeCommit(t,{...t,data,background});return rename?djThemeAsset({data},next):{name:arg,deleted:true}
}
async function djThemeRPC(c,path,args){
 const [group,op,sub,extra]=path.split('.'),[key,arg,next]=args;
 djThemeCheck(group==='theme'&&!extra&&(op==='assets'||!sub),'主题接口不受支持');
 await frontRequire(c,'theme','读取聊天主题和资源');
 const store=djThemeStore();
 if(op==='all')return store.map(djThemeTitle);
 if(op==='find'){
  const m=arg?.match??'exact';djThemeCheck(typeof key==='string'&&['exact','prefix','suffix','contains'].includes(m),'主题匹配方式无效');
  return store.filter(t=>m==='exact'?t.name===key:m==='prefix'?t.name.startsWith(key):m==='suffix'?t.name.endsWith(key):t.name.includes(key)).map(djThemeData)
 }
 if(op==='create'||op==='import'){
  const t=op==='create'?{...djThemeMake(key),data:{}}:await djThemeUnpack((await djThemeReadChat(c,key)).bytes);
  await frontConfirm(c,op==='create'?'创建主题？':'导入主题？',t.name+' · 同名时另存副本\n'+JSON.stringify(djThemeData(t),null,2));
  return djThemeInstall(t)
 }
 const t=djThemeGet(key);
 if(op==='get')return t?djThemeData(t):null;
 djThemeCheck(t,'找不到此主题');
 if(op==='assets')return djThemeAssetRPC(c,t,sub,arg,next);
 if(op==='export')return djThemeSaveChat(c,djThemeFileName(t),djThemeURI(djThemePack(t),'application/zip'));
 if(op==='update'){
  const result=djThemeMerge(t,arg);
  await frontConfirm(c,'更新共享主题？',t.name+' · 影响所有绑定此主题的对话\n'+JSON.stringify(arg,null,2));
  djThemeCommit(t,result);return t.id
 }
 if(op==='delete'){
  await frontConfirm(c,'删除主题及资源？',t.name+' · 所有绑定此主题的对话都将回退为默认外观');
  djThemeCommit(t,null);return true
 }
 throw Error('该主题操作暂不可用')
}
function djThemeFileName(t){const n=t.name+'.thm';return djThemeSafeName(n)?n:'theme-'+t.id+'.thm'}
function setupDJTheme(sdk,rpc,boot){
 if(!sdk?.theme||!boot?.themeId||boot.kind!=='message')return;
 // Theme event methods are only exposed to a script running as a theme.
 const handlers=new Map(),copy=v=>v===undefined?null:JSON.parse(JSON.stringify(v));
 const signal=async(type,data)=>{
  for(const f of [...(handlers.get(type)||[])]){try{await f(copy(data))}catch(e){console.warn(String(e?.message||e))}}
 };
 const api={...sdk.theme,on(type,fn){
   if(typeof type!=='string'||typeof fn!=='function')throw Error('主题事件无效');
   if(!handlers.has(type))handlers.set(type,new Set());
   handlers.get(type).add(fn);return ()=>handlers.get(type).delete(fn)
 },emit(name,value){
   if(!/^[a-z][a-z0-9_-]*$/i.test(name))throw Error('自定义事件名无效');
   return signal(name,copy(value))
 }};
 const builtIn=(type,other={})=>signal(type,{type,themeId:boot.themeId,chatId:boot.chatId,at:new Date().toISOString(),...other});
 Object.defineProperty(window,'__djThemeScope',{value:{...sdk,theme:api},configurable:true});
 window.addEventListener('DOMContentLoaded',()=>builtIn('chat:opened'),{once:true});
 window.addEventListener('pagehide',()=>builtIn('chat:closed'),{once:true})
}
function djThemeHTML(content,c){
 if(c.kind!=='message'&&c.kind!=='test')return content;
 const t=c.previewTheme||djThemeCurrent(c.s);
 if(!t)return content;
 const role=c.meta?.stage==='user'?'user':'character',bubble=t[role+'Bubble'],font=t[role+'BubbleFont'].textStyle;
 const bg=t.background,img=djThemeResolve(t,bg.image),color=djThemeCSSColor;
 const replace=s=>s.replace(/theme\/assets\/(?:%[\da-f]{2}|[\w.()!~*-])+/gi,u=>djThemeResolve(t,u)||u);
 let css='body{color:'+color(font.color)+';background-color:'+color(bg.color)+';font-size:'+font.fontSize+'px;font-weight:'+font.fontWeight+';font-style:'+font.fontStyle+';}';
 if(font.fontFamily)css+='body{font-family:'+JSON.stringify(font.fontFamily.replace(/[\n\r]/g,''))+',serif}';
 if(img&&img.startsWith('data:image/'))css+='body:before{content:"";position:fixed;inset:0;background:center/cover url("'+img+'");opacity:'+bg.opacity+';pointer-events:none;z-index:-1}';
 if(t.bubbleDisplayType!=='flat')css+='.tavo-bubble{padding:12px 16px;border-radius:'+bubble.radius+'px;background:'+color(bubble.color)+';backdrop-filter:blur('+bubble.blur+'px);text-align:'+bubble.alignment+'}';
 const custom=replace(t.customCss).replaceAll('<','\\3C ');
 const style='<style>'+css.replaceAll('<','\\3C ')+'\n'+custom+'<\/style>';
 const script=c.run&&c.kind==='message'&&t.customJs?'<script type="text/javascript" src="data:text/javascript;charset=utf-8;base64,'+frontB64('(function(tavo){\n'+t.customJs+'\n})(window.__djThemeScope||window.tavo);')+'"><\/script>':'';
 const wrap=x=>'<section class="tavo-bubble tavo-'+role+'-bubble"><div class="tavo-bubble-content tavo-'+role+'-bubble-content"><div class="tavo-bubble-content-body"><div class="tavo-message-content">'+x+'</div></div></div></section>';
 if(/<body(?:\s|>)/i.test(content)&&/<\/body\s*>/i.test(content))return content.replace(/(<body\b[^>]*>)([\s\S]*?)(<\/body\s*>)/i,(_,start,body,end)=>start+style+wrap(body)+script+end);
 return style+wrap(content)+script
}
let djThemeDraft=null;
function djThemePanel(){
 const s=frontSession(),t=djThemeCurrent(s);
 const controls=btn('themeImport','导入 .thm','pill gold','','import')+btn('themeExample','体验示例','pill','','star')+btn('themeNew','新建主题','pill','','plus');
 const list=djThemeStore().map(x=>'<section class="plug-position"><div class="row"><b>'+esc(x.name)+'</b>'+btn('themeEdit','编辑','link',x.id,'edit')+'</div><p class="front-help">'+(x.id===t?.id?'正在使用 · ':'')+(x.displayMode==='message'?'消息':'视觉小说')+' · '+Object.keys(x.data).length+' 个资源'+(x.customJs?' · 含脚本':'')+'</p><div class="plug-links">'+(s?btn('themeBind','本场使用','pill gold',x.id):'')+btn('themeDefault','设为默认','pill',x.id)+btn('themePreview','预览','link',x.id,'eye')+btn('themeExport','导出','link',x.id,'download')+btn('themeDelete','删除','link',x.id,'trash')+'</div></section>').join('');
 modal('聊天主题','feather','<div class="front-nav">'+controls+'</div><p class="front-help">样式用于隔离的消息页面。开启消息脚本后，主题代码也会执行。请先核对来源。</p><div class="row"><b>默认 · '+esc(djThemeGet(lib.defaultChatTheme)?.name||'渡界')+'</b>'+btn('themeReset','恢复默认','link')+'</div>'+(list||'<p class="tip">可导入主题包，或新建一份自定义主题。</p>')+'<div class="actionbar">'+btn('frontHub','前端与插件')+btn('close','完成','pill gold')+'</div>');
 $('dialog').classList.add('wide')
}
function djThemeEdit(t){
 djThemeDraft=t;
 const fields=djThemeData(t);delete fields.id;
 modal('编辑主题','edit','<label class="front-draft">名称与外观 · TavoJS 格式<textarea id="themeJSON" rows="9" spellcheck="false">'+esc(JSON.stringify({...fields,customCss:undefined,customJs:undefined},null,2))+'</textarea></label><label class="front-draft">CSS<textarea id="themeCSS" rows="5" spellcheck="false">'+esc(t.customCss)+'</textarea></label><label class="front-draft">JavaScript<textarea id="themeJS" rows="5" spellcheck="false">'+esc(t.customJs)+'</textarea></label><div class="actionbar">'+btn('themePanel','取消')+btn('themeSave','保存主题','pill gold')+'</div>')
}
async function djThemeAct(go,id,el){
 const t=djThemeGet(Number(id)),s=frontSession();
 if(go==='themePanel')return djThemePanel();
 if(go==='themeNew')return djThemeEdit({...djThemeMake({name:'新主题'}),data:{}});
 if(go==='themeEdit'&&t)return djThemeEdit(t);
 if(go==='themeSave'&&djThemeDraft){
  const raw=JSON.parse($('themeJSON').value),candidate=djThemeMake({...raw,customCss:$('themeCSS').value,customJs:$('themeJS').value});
  const record={...djThemeDraft,...candidate};
  if(djThemeDraft.id)djThemeCommit(djThemeDraft,record);else djThemeInstall(record);
  djThemeDraft=null;return djThemePanel()
 }
 if(go==='themeImport'){
  const files=await djPickFiles(true,['thm','zip']);if(!files?.length)return;
  const items=[];for(const f of files){djThemeCheck(f.size<=32*1024*1024,'主题包超过 32 MiB');items.push(await djThemeUnpack(new Uint8Array(await f.arrayBuffer())))}
  for(const x of items)djThemeInstall(x);
  djThemePanel();return toast('已导入 '+items.length+' 份主题，同名另存')
 }
 if(go==='themeExample'){
  const item={...djThemeMake({name:'山河入墨',characterBubble:{color:'#FF193B40'},characterBubbleFont:{textStyle:{color:'#FFFFEBC9'}},customCss:'.tavo-character-bubble{border:1px solid #b59e76;background:linear-gradient(120deg,#17383e,#335953);box-shadow:inset 0 0 12px #F0DF9C22}.tavo-character-bubble-content{font-family:serif;line-height:2;letter-spacing:.04em}'}),data:{}};
  return djThemeAct('themePreview',djThemeInstall(item))
 }
 if(go==='themeReset'){
  delete lib.defaultChatTheme;if(s){delete s.themeId;saveRound();frontRefresh(s)}else persist();return djThemePanel()
 }
 djThemeCheck(t,'请选择有效主题');
 if(go==='themePreview'){
  modal('主题预览 · '+t.name,'eye',frontFrame('<p>河面浮起一轮淡月，船头的铜铃轻轻响了一声。</p><p>「客人，这一程要往哪里去？」</p>',{stage:'assistant'},{kind:'test',run:false,title:'主题静态预览',previewTheme:t})+'<p class="front-help">此处只预览样式。'+(t.customJs?'此主题包含脚本。':'')+'</p><div class="actionbar">'+btn('themePanel','返回')+btn(s?'themeBind':'themeDefault',s?'本场使用':'设为默认','pill gold',t.id)+'</div>');
  return frontMount($('dialog'))
 }
 if(go==='themeExport')return djExportFile(djThemeFileName(t),djThemePack(t),'application/zip');
 if(go==='themeDelete')return modal('删除主题','trash','<p class="copy">将移除「'+esc(t.name)+'」和全部主题资源。</p><div class="actionbar">'+btn('themePanel','取消')+btn('themeDeleteOK','确认删除','pill gold',t.id)+'</div>');
 if(go==='themeDeleteOK'){djThemeCommit(t,null);return djThemePanel()}
 if(go==='themeDefault'||go==='themeBind'&&s){
  if(go==='themeBind'){s.themeId=t.id;saveRound()}else{lib.defaultChatTheme=t.id;persist()}
  if(s)frontRefresh(s);
  djThemePanel();toast(go==='themeBind'?'已应用到本场':'已设为默认主题')
 }
}

