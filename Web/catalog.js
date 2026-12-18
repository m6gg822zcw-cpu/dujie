
// Local catalog for the scoped TavoJS bridge. Never expose a complete library
// record to a guest. IDs are numeric at the API boundary and stable in storage.
const djCatKinds={character:'角色卡',persona:'用户身份',preset:'预设',lorebook:'世界书',chat:'对话'};
function djCatClean(v){
 return JSON.parse(JSON.stringify(v,(k,x)=>/^(?:__proto__|prototype|constructor|api|api[_-]?(?:key|token|secret|profiles?)|authorization|proxy[_-]?authorization|(?:access|refresh|auth|bearer)[_-]?token|token|password|secret|credentials|headers)$/i.test(k)?undefined:x))
}
const djCatObject=x=>x&&typeof x==='object'&&!Array.isArray(x);
const djCatKey=x=>djCatObject(x)?x.id:x;
const djCatID=x=>Number.isSafeInteger(x)&&x>0;
const djCatPick=(arr,x)=>arr.find(v=>frontId(String(v.id))===djCatKey(x));
function djCatTxt(x,required=false,n=1500000){
 if(x==null&&!required)return '';
 if(typeof x!=='string'||x.length>n||required&&!x.trim())throw Error('必填文本为空、类型错误或长度超限');
 return x
}
function djCatGuard(){
 if(activeJob||failed)throw Error('请先完成正在处理的对话')
}
async function djCatApprove(c,title,details){
 djCatGuard();
 const stamp=revision;
 const summary=JSON.stringify(djCatClean(details),(k,x)=>typeof x==='string'&&/^data:image\//.test(x)?'本地图片 · '+x.length+' 字符':x,2)
  .replace(/[\u202a-\u202e\u2066-\u2069]/g,ch=>'\\u'+ch.charCodeAt(0).toString(16));
 try{if(!await frontConfirm(c,title,summary))return false}
 catch(e){if(/拒绝|取消/.test(e.message))return false;throw e}
 djCatGuard();
 if(stamp!==revision)throw Error('资料已变化，请重试');
 return true
}
function djCatDone(){
 compiled=remoteBatch=receivePreview=promptHistoryCache=homeSession=lastPlans=null;
 if(!persist())throw Error('浏览器空间不足，请先导出备份');
 if($('scene').hidden&&typeof renderHome==='function')renderHome()
}
async function djCatFile(c,path,ext,keepURL=false){
 if(typeof path!=='string'||!path.startsWith('files/chat/')||!ext.test(path)||path.includes('..'))throw Error('文件应位于当前聊天目录');
 const raw=await frontFile(c,'file.load',[path.slice(11),'chat']);
 if(raw==null)throw Error("找不到文件");if(keepURL)return raw;
 if(typeof raw==='string'&&/^data:[^,]*;base64,/i.test(raw)){
  const b=Uint8Array.from(atob(raw.slice(raw.indexOf(',')+1)),ch=>ch.charCodeAt(0));
  return /\.png$/i.test(path)?b:new TextDecoder('utf-8',{fatal:true}).decode(b)
 }
 return raw
}
async function djCatStore(c,name,content,mimeType='application/json',size){
 const path=await frontFile(c,'file.save',[name,content,'chat']);
 return {name,path,mimeType,size:size??new TextEncoder().encode(content).length}
}
function djCatPng(url,obj){
 if(!/^data:image\/png;base64,[\da-z+/=]+$/i.test(url))throw Error('导出 PNG 需要本地 PNG 头像');
 const a=Uint8Array.from(atob(url.split(',')[1]),x=>x.charCodeAt(0)),v=new DataView(a.buffer);
 if(a.length<32||v.getUint32(0)!==0x89504e47||v.getUint32(4)!==0x0d0a1a0a)throw Error('无法读取 PNG 头像');
 const parts=[a.slice(0,8)];
 for(let pos=8;pos<=a.length-12;){
  const size=v.getUint32(pos),type=String.fromCharCode(...a.slice(pos+4,pos+8)),end=pos+12+size;
  if(end>a.length)break;
  if(type==='IEND'){
   const str='tEXtccv3\0'+frontB64(JSON.stringify(obj)),chunk=new Uint8Array(str.length+8),view=new DataView(chunk.buffer);
   view.setUint32(0,str.length-4);
   let crc=0xffffffff;
   for(let i=0;i<str.length;i++){
    const ch=chunk[4+i]=str.charCodeAt(i);crc^=ch;
    for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)
   }
   view.setUint32(chunk.length-4,(~crc)>>>0);parts.push(chunk,a.slice(pos,end));
   let raw='';
   for(const p of parts)for(let i=0;i<p.length;i+=24576)raw+=String.fromCharCode(...p.subarray(i,i+24576));
   return {data:'data:image/png;base64,'+btoa(raw),size:raw.length}
  }
  if(!['tEXt','iTXt','zTXt','eXIf'].includes(type))parts.push(a.slice(pos,end));
  pos=end
 }
 throw Error('PNG 头像文件无效')
}
function djCatAvatar(value,old=''){
 if(value==null||value==='none'||value==='default'||value==='default.png')return old;
 if(value===''||/^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(value)&&value.length<18000000)return value;
 throw Error('请使用本地头像图片')
}
function djCatCharacter(d,old){
 const str=(...fields)=>djCatTxt(fields.map(k=>d[k]).find(t=>t!=null));
 const arr=(...fields)=>(fields.map(k=>d[k]).find(Array.isArray)||[]).map(t=>djCatTxt(t));
 const depth=d.extensions?.depth_prompt||{};
 return {...old,id:old?.id||uid(),name:djCatTxt(d.name,true,128),
  opening:djCatTxt(d.firstMes??d.first_mes,true),desc:str('description','desc'),personality:str('personality'),
  avatar:djCatAvatar(d.avatar,old?.avatar),title:str('title')||arr('tags')[0]||old?.title||'自定义角色',nickname:str('nickname'),
  scenario:str('scenario'),examples:str('mesExample','mes_example'),systemPrompt:str('systemPrompt','system_prompt'),
  creatorNotes:str('creatorNotes','creator_notes'),charVersion:str('characterVersion','character_version'),
  postHistory:str('postHistoryInstructions','post_history_instructions'),tags:arr('tags'),creator:str('creator'),
  alternateGreetings:arr('alternateGreetings','alternate_greetings'),groupOnlyGreetings:arr('groupOnlyGreetings','group_only_greetings'),
  depthPrompt:djCatTxt(depth.prompt??old?.depthPrompt),noteDepth:Math.max(0,Number(depth.depth??old?.noteDepth??4)||0),
  noteRole:['user','assistant','system'].includes(depth.role)?depth.role:old?.noteRole||'system',
  created:old?.created||new Date().toISOString(),modified:new Date().toISOString()}
}
function djCatPreset(d,old,importing){
 if(importing)return DJPreset.parse(d,'Preset');
 const name=djCatTxt(d.name??old?.name,true,180);
 const entries=d.entries??(old?old.items:BASE.items);
 if(!Array.isArray(entries))throw Error('预设条目格式错误');
 const parsed=DJPreset.parse({name,entries:entries.length?entries:BASE.items,basicPrompts:{...(old||BASE).basicPrompts,...d.basicPrompts}});
 if(!entries.length)parsed.items=[];
 return old?{...old,name:parsed.name,basicPrompts:parsed.basicPrompts,items:d.entries===undefined?old.items:parsed.items}:parsed
}
function djCatBook(d,old,importing){
 const src=d.data??d.character_book??d.lorebook??d;
 if(!importing)djCatTxt(src.name,true,180);
 const next=DJLore.parse(Array.isArray(src)?src:{...(old?DJLore.export(old):{}),entries:old?DJLore.export(old).entries:[],...src},'Lorebook');
 next.scope=old?.scope||'w:'+lib.active;
 if(old){next.id=old.id;next.shelfId=old.shelfId}
 return next
}
async function djCatExport(c,kind,args){
 const [input,opts]=args,format=opts?.format||'json';
 if(kind!=='character')return frontResourceRPC(c,kind+'.export',args);
 const obj=await frontResourceRPC(c,'character.export',[input,{format:'object'}]);
 const card=djCatPick(roster(),input);if(!card)return null;
 if(card.bookRef){
  const book=lib.books.find(x=>x.id===card.bookRef&&x.scope==='c:'+card.id);
  if(book){await frontRequire(c,'lorebook','导出随卡世界书');obj.data.character_book=djCatClean(DJLore.exportCardBook(book))}
 }
 if(card.regexRefs?.length){
  await frontRequire(c,'regex','导出随卡正则');
  obj.data.extensions.regex_scripts=rxBuckets().filter(g=>card.regexRefs.includes(g.id)&&g.scope==='c:'+card.id).flatMap(g=>g.entries.map(rxDump))
 }
 if(format==='object')return obj;
 const file='character-'+frontId(card.id);
 if(format==='json')return djCatStore(c,file+'.json',JSON.stringify(obj));
 if(format!=='png')throw Error('不支持此导出格式');
 const image=djCatPng(card.avatar,obj);
 return djCatStore(c,file+'.png',image.data,'image/png',image.size)
}
async function djCatWrite(c,kind,op,arg){
 const deleting=op==='delete',updating=op==='update',importing=op==='import';
 const list=kind==='character'?lib.cast:kind==='persona'?lib.identities:kind==='preset'?lib.presets:lib.books;
 const old=updating||deleting?djCatPick(list,arg):null;
 if((updating||deleting)&&!old){
  if(kind==='character'&&djCatPick(roster(),arg))throw Error('内置角色只读，请复制为新角色');
  return null
 }
 const topic=djCatKinds[kind];
 if(deleting){
  if(kind==='character'&&(djCatChats().some(s=>s.ids.includes(old.id))||lib.team.length===1&&lib.team[0]===old.id))throw Error('角色正在旅程中使用或是唯一登场角色');
  if(['persona','preset'].includes(kind)&&list.length<=1)throw Error('请至少保留一份'+topic);
  if(!await djCatApprove(c,'删除'+topic+'？',{名称:old.name,编号:frontId(old.id),提示:'删除后无法自动恢复。'}))return null;
  list.splice(list.indexOf(old),1);
  if(kind==='character')lib.team=lib.team.filter(x=>x!==old.id);
  if(kind==='preset'&&old.id===lib.preset)lib.preset=list[0].id;
  if(kind==='persona'){
   for(const [k,v] of Object.entries(lib.worldIdentities||{}))if(v===old.id)delete lib.worldIdentities[k];
   personaInit()
  }
  djCatDone();return frontId(old.id)
 }
 let d=arg,png='';
 if(importing&&typeof d==='string'){
  const data=await djCatFile(c,d,kind==='character'?/\.(png|json)$/i:/\.json$/i);
  if(/\.png$/i.test(d)){
   const card=await DujieImport.load(new File([data],'card.png',{type:'image/png'}),false);
   d=card.data;png=card.avatar
  }else d=typeof data==='string'?JSON.parse(data.replace(/^\uFEFF/,'')):data
 }
 if(!djCatObject(d))throw Error('请提供资料对象');
 d=djCatClean(d);
 let next,book,groups=[];
 if(kind==='character'){
  d=d.character??d;d=d.data??d;
  if(png)d.avatar=png;
  next=djCatCharacter(d,old);
  if(importing){
   if(d.character_book||d.world_book){book=djCatBook(d.character_book||d.world_book,null,true);book.scope='c:'+next.id;next.bookRef=book.id}
   const rules=d.extensions?.regex_scripts??d.extensions?.regexScripts??d.regex_scripts;
   if(rules)groups=rxSplit(rules,next.name+' · 角色正则')
  }
 }else if(kind==='persona'){
  next={id:old?.id||uid(),name:djCatTxt(d.name,true,128),bio:djCatTxt(d.description,true),avatar:djCatAvatar(d.avatar,old?.avatar),face:old?.face};
  if(old&&personaText(old)===d.description)next={...old,name:next.name,avatar:next.avatar}
 }else if(kind==='preset')next=djCatPreset(d,old,importing);
 else next=djCatBook(d,old,importing);
 const prompt={名称:next.name,变更内容:d,...(groups.length?{随卡正则:'导入后默认停用'}:{})};
 if(!await djCatApprove(c,(updating?'更新':importing?'导入':'新建')+topic+'？',prompt))return null;
 if(book)lib.books.unshift(book);
 if(groups.length)next.regexRefs=groups.map(group=>rxInstall(group,'c:'+next.id,false).g.id);
 if(old)list[list.indexOf(old)]=next;else list.unshift(next);
 if(kind==='persona'){
  if(Number.isSafeInteger(d.sortIndex)){list.splice(list.indexOf(next),1);list.splice(Math.max(0,d.sortIndex),0,next)}
  if(d.active===true)lib.identityDefault=next.id;
  personaSync(lib.identity)
 }
 djCatDone();
 const id=frontId(next.id);
 return kind==='character'&&importing?{characterId:id,lorebookId:book?frontId(book.id):null,regexId:next.regexRefs?.length?frontId(next.regexRefs[0]):null}:id
}

function djCatChats(){
 const rows=[frontSession(),lib.auto,...lib.slots].filter(Boolean);
 return [...new Map(rows.reverse().map(s=>[s.uuid,s])).values()].reverse()
}
function djCatWorld(s){
 const w=world(s.wid);
 return {...w,name:s.chatTitle??w.name,setting:s.chatScenario||w.setting}
}
function djCatChosen(s){return lib.presets.find(p=>p.id===s.chatPreset)||chosen()}
function djCatBooks(s,cs){
 if(!Array.isArray(s.chatBooks))return bound(s.wid,cs.map(c=>c.id),s.identity||lib.identity);
 return DJLore.forRequest(s.chatBooks.map(id=>lib.books.find(x=>x.id===id)).filter(Boolean),lib.bookShelves)
}
function djCatAPI(s){
 const a=lib.api;
 if(!s.chatMode)return a;
 return {...a,multi:s.chatMode==='scenario'?false:a.multi,reply:({manual:'mention',natural:'natural',everyone:'all'})[s.chatMode]||'all'}
}
function djCatBackground(s){
 const b=s.chatBackground,sky=$('sky');
 if(!sky)return;
 const color=b?.color?.replace(/^#([0-9a-f]{2})([0-9a-f]{6})$/i,'#$2$1');
 let image=b?.useAvatar?astyle(char(s.ids[0])):s.chatBackgroundData?'url('+s.chatBackgroundData+')':'';
 if(color)image='linear-gradient('+color+','+color+')';
 if(image&&b?.opacity!=null){
  const fade='rgba(15,24,29,'+(1-b.opacity)+')';
  image='linear-gradient('+fade+','+fade+'),'+image
 }
 sky.style.backgroundImage=image||art(world(s.wid))
}
function djCatSummary(s){
 if(!s)return null;
 const cs=s.ids.map(char).filter(Boolean),p=djCatChosen(s),a=djCatAPI(s),brief=i=>({id:frontId(i.id),name:i.name});
 const th=typeof djThemeCurrent==='function'?djThemeCurrent(s):null;
 return {id:frontId(s.uuid),name:djCatWorld(s).name,persona:s.identity?{id:frontId(s.identity),name:s.name}:null,
  characters:cs.map(x=>({...brief(x),avatar:x.avatar||''})),preset:p?brief(p):null,lorebooks:djCatBooks(s,cs).map(brief),
  regexes:rxNativeGroups(scriptScope(s,cs,''),true).map(brief),overrideScenario:s.chatScenario||'',background:s.chatBackground||null,
  theme:th?{id:th.id,name:th.name}:null,allowSelfResponses:!!s.chatSelf,
  responseMode:s.chatMode||(!a.multi?'scenario':({mention:'manual',natural:'natural',all:'everyone'})[a.reply]||'everyone')}
}
function djCatFind(q,opt){
 const x=opt??{};
 if(q!=null&&typeof q!=='string'||!djCatObject(x)||Object.keys(x).some(k=>!['match','characters','persona'].includes(k))
 ||'persona'in x&&!djCatID(x.persona)||'characters'in x&&(!Array.isArray(x.characters)||!x.characters.every(djCatID)))return null;
 return djCatChats().map(djCatSummary).filter(t=>{
  if(x.persona&&t.persona?.id!==x.persona||x.characters?.some(id=>!t.characters.some(c=>c.id===id)))return false;
  return q==null||(x.match==='prefix'?t.name.startsWith(q):x.match==='suffix'?t.name.endsWith(q):x.match==='contains'?t.name.includes(q):t.name===q)
 })
}
async function djCatChange(c,s,d){
 const ids=(arr,items)=>Array.isArray(arr)&&arr.every(i=>djCatPick(items,i))?[...new Set(arr.map(i=>djCatPick(items,i).id))]:null;
 if('name'in d)s.chatTitle=djCatTxt(d.name,false,256);
 if('overrideScenario'in d)s.chatScenario=djCatTxt(d.overrideScenario);
 if('allowSelfResponses'in d)s.chatSelf=d.allowSelfResponses===true;
 if('responseMode'in d){
  const modes=['natural','everyone','manual','scenario'];
  const mode=Number.isInteger(d.responseMode)?modes[d.responseMode]:d.responseMode;
  if(!modes.includes(mode))return null;
  s.chatMode=mode;s.mult=djCatAPI(s).multi
 }
 if('characters'in d){
  const next=ids(d.characters,[...roster(),...(s.guests||[])]);
  if(!next?.length)return null;
  const rebind=n=>n>=0?next.indexOf(s.ids[n]):-1;
  for(const r of s.history){if(r.actors)r.actors=r.actors.map(rebind);for(const line of r.lines)line.speaker=rebind(line.speaker)}
  s.ids=next
 }
 if('persona'in d){
  const p=djCatPick(personaList(),d.persona);if(!p)return null;
  s.identity=p.id;s.name=p.name;s.persona=p.description
 }
 if('preset'in d){const p=djCatPick(lib.presets,d.preset);if(!p)return null;s.chatPreset=p.id}
 if('lorebooks'in d){const a=ids(d.lorebooks,lib.books);if(!a)return null;s.chatBooks=a}
 if('regexes'in d){const a=ids(d.regexes,rxNativeGroups());if(!a)return null;s.chatRegexes=a}
 if('theme'in d){
  const t=d.theme!=null&&typeof djThemeGet==='function'?djThemeGet(d.theme):null;
  if(!t&&d.theme!=null)return null;
  s.themeId=t?.id??null
 }
 if('background'in d){
  const b=d.background;
  s.chatBackground=null;delete s.chatBackgroundData;
  if(b?.useAvatar===true)s.chatBackground={useAvatar:true};
  else if(b?.image){
   const url=b.image;
   const data=typeof djThemeURL==='function'&&String(url).startsWith('theme/assets/')?djThemeURL(s,url):await djCatFile(c,url,/\.(png|jpe?g|gif|webp)$/i,true);
   if(typeof data!=='string'||!/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(data))throw Error('需要当前聊天中的本地图片');
   if(b.opacity!=null&&!(Number.isFinite(b.opacity)&&b.opacity>=0&&b.opacity<=1))return null;
   s.chatBackground={image:url,opacity:b.opacity??1};s.chatBackgroundData=data
  }else if(/^#(?:[a-f0-9]{6}|[a-f0-9]{8})$/i.test(b?.color))s.chatBackground={color:b.color};
  else if(b!==null)return null
 }
 return s
}
async function djCatJSONL(c,path,options,inspect){
 const raw=await djCatFile(c,path,/\.jsonl$/i);
 if(typeof raw!=='string')throw Error('文件必须为 JSONL');
 const rows=raw.replace(/^\uFEFF/,'').split(/\r?\n/).filter(l=>l.trim()).map((line,i)=>{
  let obj;try{obj=djCatClean(JSON.parse(line))}catch{throw Error('无法解析第 '+(i+1)+' 行')}
  if(!djCatObject(obj))throw Error('无效的聊天记录');
  return obj
 });
 const header=rows[0];
 if(header&&header.mes==null&&header.content==null)rows.shift();
 if(!rows.length)throw Error('聊天记录为空');
 const people=new Set(),players=new Set();
 const lines=rows.map(m=>{
  const user=m.is_user===true||m.role==='user',content=djCatTxt(m.mes??m.content);
  const name=djCatTxt(m.name??(user?header.user_name:header.character_name),false,160);
  (user?players:people).add(name);return {name,user,content,hidden:!!(m.hidden||m.is_system)}
 });
 if(inspect)return {messageCount:lines.length,characters:[...people],personas:[...players]};
 const opts=options||{},issues=[];
 function lookup(name,isUser){
  const arr=isUser?personaList():roster(),mapping=isUser?opts.personas:opts.characters;
  const id=mapping&&Object.hasOwn(mapping,name)?mapping[name]:isUser?opts.persona:opts.character;
  const found=id!=null?[djCatPick(arr,id)].filter(Boolean):arr.filter(p=>p.name===name);
  if(found.length===1)return found[0];
  if(isUser&&!found.length&&id==null)return personaActive();
  issues.push(name+' · '+(found.length?'存在同名资料':'找不到资料'))
 }
 const cast=new Map([...people].map(k=>[k,lookup(k,false)])),users=new Map([...players].map(k=>[k,lookup(k,true)]));
 if(issues.length)throw Object.assign(Error(issues.join('\n')),{issues});
 const s=session();s.chatTitle=djCatTxt(opts.name??path.split('/').at(-1).slice(0,-6),false,256);
 if(cast.size)s.ids=[...new Set([...cast.values()].map(a=>a.id))];
 const p=opts.persona!=null?djCatPick(personaList(),opts.persona):users.get(lines.filter(x=>x.user).at(-1)?.name)||personaActive();
 if(!p)throw Error('找不到指定用户身份');
 s.identity=p.id;s.persona=p.description;s.name=p.name;
 for(const m of lines){
  const speaker=m.user?-1:s.ids.indexOf(cast.get(m.name).id);
  const r={input:m.user?m.content:'',lines:m.user?[]:[{speaker,text:m.content}],choices:[],actors:m.user?[]:[speaker],wire:m.user?[]:[{role:'assistant',content:m.content}],frontKey:uid()};
  if(m.hidden)r.frontRows={[m.user?-1:0]:{hidden:true}};
  s.history.push(r)
 }
 return s
}
function djCatCloneFiles(uuid,copy){
 for(const [key,d] of Object.entries(lib.frontFiles||{})){
  let a;try{a=JSON.parse(key)}catch{continue}
  if(!Array.isArray(a)||a[1]!=='chat'||a[2]!==uuid)continue;
  if(copy){
   const target=JSON.stringify([a[0],'chat',copy]);lib.frontFiles[target]=copyOf(d);
   if(lib.djFileTimes?.[key])lib.djFileTimes[target]=copyOf(lib.djFileTimes[key])
  }else{delete lib.frontFiles[key];if(lib.djFileTimes)delete lib.djFileTimes[key]}
 }
}
async function djCatChat(c,op,[x,opt]){
 if(op==='current'){
  if(!c.s)return null;
  await frontRequire(c,'history','读取当前对话和角色资料');return djCatSummary(c.s)
 }
 if(['get','find','export','copy','all'].includes(op))await frontRequire(c,op==='export'?'exportChats':'catalogChats',op==='export'?'读取对话和全部消息':'查看旅途存档');
 if(op==='find'||op==='all')return djCatFind(x,opt);
 const old=op==='update'&&djCatObject(x)&&!('id'in x)?c.s:djCatChats().find(s=>frontId(s.uuid)===djCatKey(x));
 if(['open','delete','copy','get','export'].includes(op)&&!djCatID(djCatKey(x)))return null;
 if(op==='get')return djCatSummary(old);
 if(op==='inspectImport')return djCatJSONL(c,x,opt,true);
 if(op!=='create'&&op!=='import'&&!old)return null;
 const id=old&&frontId(old.uuid);
 if(op==='export'){
  const cs=old.ids.map(char),head={user_name:old.name,character_name:cs[0]?.name||'',chat_metadata:{}};
  const rows=frontMessages(old).map(m=>({name:m.role==='user'?old.name:djCatPick(cs,m.characterId)?.name||cs[0]?.name||'',is_user:m.role==='user',is_system:m.hidden,mes:m.content}));
  return djCatStore(c,'chat-'+id+'.jsonl',[head,...rows].map(v=>JSON.stringify(v)).join('\n')+'\n','application/x-ndjson')
 }
 djCatGuard();
 if(op==='open'){
  if(old===c.s)return id;
  if(old.live&&!lib.api.live)throw Error('请先启用在线模型');
  if(!await djCatApprove(c,'切换对话？',{名称:djCatWorld(old).name}))return null;
  const current=frontSession();setTimeout(()=>{
   if(activeJob||current!==frontSession())return;
   close();frontDrop();playing=copyOf(old);enter(true)
  },0);return id
 }
 if(op==='delete'){
  const count=lib.slots.filter(v=>v.uuid===old.uuid).length;
  if(!await djCatApprove(c,'删除对话和关联存档？',{名称:djCatWorld(old).name,幕数:old.history.length,关联存档数:count,提示:'本对话的消息、存档和本地插件文件将被删除。'}))return null;
  lib.slots=lib.slots.filter(v=>v.uuid!==old.uuid);
  if(lib.auto?.uuid===old.uuid)lib.auto=null;
  djCatCloneFiles(old.uuid);
  if(frontSession()?.uuid===old.uuid){setTimeout(()=>{if(playing?.uuid===old.uuid){nav('home');playing=null}},0)}
  djCatDone();return id
 }
 let s;
 if(op==='copy'){s=copyOf(old);s.uuid=uid();delete s.memory;s.chatTitle=djCatWorld(old).name+' · 副本'}
 else if(op==='import')s=await djCatJSONL(c,x,opt,false);
 else if(op==='create'||op==='update'){
  if(!djCatObject(x)||op==='create'&&('id'in x||!Array.isArray(x.characters)))return null;
  s=await djCatChange(c,op==='create'?session():copyOf(old),x)
 }else throw Error('不支持的对话操作');
 if(!s)return null;
 const label=({copy:'复制',import:'导入',create:'新建',update:'更新'})[op];
 if(!await djCatApprove(c,label+'对话？',{...djCatSummary(s),幕数:s.history.length}))return null;
 if(op==='update'){
  if(old===frontSession()){
   Object.assign(old,s);saveRound();djCatBackground(old);
   setTimeout(()=>{if(old===frontSession()){frontRefresh(old,'');for(const h of frontHooks(old,'chat'))frontEmit(h,'chat:updated',{chatId:id,chat:djCatSummary(old)})}},0)
  }else if(lib.auto===old)lib.auto=s;else lib.slots[lib.slots.indexOf(old)]=s
 }else{
  s.id=uid();s.date=Date.now();s.chatManaged=true;lib.slots.unshift(s);
  if(op==='copy')djCatCloneFiles(old.uuid,s.uuid)
 }
 djCatDone();return frontId(s.uuid)
}
async function djCatalog(c,path,args){
 const [kind,op,extra]=path.split('.');
 if(extra!==undefined||!Object.hasOwn(djCatKinds,kind))throw Error('未知资料操作');
 if(kind==='chat')return djCatChat(c,op,args);
 if(op==='export')return djCatExport(c,kind,args);
 if(['create','update','delete','import'].includes(op))return djCatWrite(c,kind,op,args[0]);
 return frontResourceRPC(c,path,args)
}
