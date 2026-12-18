// Pure display adapter. Never evaluate a preset or change its wire/history text.
// null = unrecognised, [] = recognised with no visible story. Content goes back
// to the caller for HTML handling. Prose needs the ordinary speech classifier.
const rfStructuredStory=(()=>{
 const aliases=new Map();
 const key=s=>typeof s==='string'?s.trim().toLowerCase().replace(/[-_\s.]/g,''):'';
 function names(kind,list){for(const n of list.split(' '))aliases.set(key(n),kind)}
 names('speech','dialogue dialogues dialog dialogs speech speak spoken utterance line lines say says quote talk talking words spokenText 台词 臺詞 对话 對話 对白 對白 言语 说话 说 說 發言 发言 话语 語音 喊话');
 names('action','action actions act gesture movement stage stageDirection direction narration narrative narrate narrator description describe aside environment event thought innerThought innerMonologue 动作 動作 行动 行動 行为 行為 旁白 叙述 敘述 叙事 描写 描述 环境 环境描写 神态 表情 心声 心理 内心 心理活动 心理描写 内心独白 舞台指示');
 names('content','content main mainText text body story storyText plot novel fiction prose scene scriptText segment segments block blocks paragraph paragraphs turn turns part parts chat chats message messages mes response reply output outputText result answer final finalAnswer assistant assistantResponse data items entries chapter contextText 正文 正文内容 正文部分 内容 內容 主文 剧情 剧情正文 故事 故事正文 场景 場景 回应 回复 回覆 剧本 段落 输出 最终回复');
 names('name','speaker speakerName who actor character char characterName charName name from author sender 角色 角色名 姓名 名字 人物 说话人 说话者 发言人 发言者 说话角色');
 names('type','type kind mode tag 类型 类别 種類 類型');
 names('skip','think thinking analysis cot chainOfThought reasoning reasoningContent scratchpad reflection planning plan instruction instructions directive prompt system systemPrompt developer tool toolCalls toolUse toolResult command commands metadata meta stats statistics wordCount tokenCount tokens floor validation check summary memory note notes authorNote updateVariable variableUpdate variables jsonPatch options choices 思考 思考过程 思维链 推演 推理 分析 规划 指令 系统提示 提示词 字数 统计 计数 楼层 校验 检查 摘要 总结 选项 变量更新 更新变量');
 names('status','status state statusbar statusBlock statusPanel 状态 状态栏 状态条 狀態欄');
 const kindOf=n=>aliases.get(key(n));
 const openingHTML=/^<(?:!doctype|html|head|body|style|script|svg|details|summary|div|p|span|button|a|section|article|form|iframe|table|pre|code|template|canvas|img|video|audio|main|header|footer|aside|blockquote|ul|ol|h[1-6])\b/i;
 const hasTags=/<[!/?a-z\u3400-\u9fff][^<>]{0,512}>/i;
 const wrappers=new Map([['“','”'],['‘','’'],['「','」'],['『','』'],['"','"'],["'","'"],['«','»']]);
 function cleanName(x){
  if(typeof x!=='string')return '';
  const s=x.trim();
  return s.length<=80&&!/[\r\n<>]/.test(s)&&!/^(assistant|bot|ai|char|character)$/i.test(s)?s:'';
 }
 function row(kind,value,name){
  if(typeof value!=='string')return [];
  let text=value.trim();
  if(!text)return [];
  if(kind==='content'&&!hasTags.test(text))kind='prose';
  if(kind==='speech'&&kindOf(name)==='action')kind='action';
  if(kind==='speech'&&text.length>2&&wrappers.get(text[0])===text.at(-1)&&text.indexOf(text.at(-1),1)===text.length-1)text=text.slice(1,-1).trim();
  // Explicit lines can contain an embedded stage direction or an attributed
  // quote. Keep the speaker as a hint while splitting that line into parts.
  else if(kind==='speech'&&!hasTags.test(text)&&/(?:（[^（）]+）|(?:^|\s)\([^()]+\)|\*[^*]+\*|[“「『"]|^[^：:\n]{1,32}[：:])/.test(text))kind='prose';
  if(kind==='action'&&text.length>2&&({'（':'）','(':')','*':'*'})[text[0]]===text.at(-1)&&text.indexOf(text.at(-1),1)===text.length-1)text=text.slice(1,-1).trim();
  return text?[name&&kind!=='action'?{kind,name,text}:{kind,text}]:[];
 }
 // Process ordered fields, including arrays of typed parts and chat API envelopes.
 function json(value,depth=0,as='content',name=''){
  if(depth>24)return null;
  if(typeof value==='string')return part(value,depth+1,as,name);
  if(!value||typeof value!=='object')return null;
  if(Array.isArray(value)){
   const out=[];let seen=false;
   for(const item of value){
    const rows=json(item,depth+1,as,name);
    if(rows!==null){seen=true;for(const r of rows)out.push(r)}
   }
   return seen?out:null;
  }
  const fields=Object.entries(value).map(([k,v])=>[k,v,/^(?:html|value|delta)$/i.test(k)||key(k)==='script'&&Array.isArray(v)?'content':kindOf(k)]);
  let type='',own='',role='';
  for(const [k,v,t] of fields){
   if(t==='type')type=kindOf(v)||'';
   if(t==='name')own=cleanName(v)||own;
   if(key(k)==='role')role=cleanName(v);
  }
  if(type==='skip'||type==='status'||kindOf(role)==='skip')return [];
  if(kindOf(role)==='action')type='action';
  else if(role)own=own||role;
  const out=[];let seen=false,hidden=false;
  for(const [k,v,t] of fields){
   if(key(k)==='choices'&&Array.isArray(v)&&(v[0]?.message||v[0]?.delta)){
    return json(v[0].message||v[0].delta,depth+1);
   }
   if(t==='skip'||t==='status'){hidden=true;continue}
   if(t!=='speech'&&t!=='action'&&t!=='content')continue;
   // A sender on a generic message gives attribution, not its semantics.
   // "我抬头" is still an action when wrapped in a chat API response.
   const mode=t!=='content'?t:type==='speech'||type==='action'?type:as;
   const rows=json(v,depth+1,mode,own||name);
   if(rows!==null){seen=true;for(const r of rows)out.push(r)}
  }
  // Some presets store a dialogue as {"云昭":"…","裴朔":"…"}.
  if(!seen&&!hidden&&as==='speech'&&fields.length&&fields.every(([k,v,t])=>!t&&key(k)!=='role'&&cleanName(k)&&typeof v==='string')){
   for(const [k,v] of fields)out.push(...row('speech',v,cleanName(k)));
   return out;
  }
  return seen||hidden?out:null;
 }
 // Scan tag pairs once per nesting level. Do not parse the contents of a
 // web page as a script. No DOM insertion and no regex compiled from user data.
 function marked(s,depth,as,name){
  const re=/<(\/?)([A-Za-z\u3400-\u9fff][\w.\-\u3400-\u9fff]{0,63})([^<>]{0,512})>|\[(\/?)([A-Za-z\u3400-\u9fff][\w.\-\u3400-\u9fff]{0,63})([^\[\]\n]{0,160})\]/g;
  const tags=[],stack=[];
  let m;
  while((m=re.exec(s))){
   const id=key(m[2]||m[5]),t=kindOf(id),attr=m[3]??m[6],xml=m[2]!=null;
   if((!xml&&!t)||/\/\s*$/.test(attr)||/^(?:br|img|hr|input|link|source|track|wbr|area|base|col|embed|param)$/.test(id)||(id==='meta'&&attr.includes('=')))continue;
   if(m[1]||m[4]){
    const top=stack.at(-1);
    if(top&&top.id===id&&top.xml===xml){
     top.end=m.index;top.after=re.lastIndex;stack.pop();
    }
   }else{
    const tag={id,t,xml,attr,at:m.index,start:re.lastIndex};
    tags.push(tag);
    stack.push(tag);
   }
  }
  const out=[];let pos=0,seen=false,current=name,mode=as;
  function add(raw,kind=mode,actor=current,nested=false){
   if(!raw.trim())return;
   const rows=nested?part(raw,depth+1,kind,actor):row(kind,raw,actor);
   for(const r of rows)out.push(r);
  }
  for(const a of tags){
   if(a.at<pos)continue;
   // A custom XML wrapper may carry mixed narrative and dialogue tags.
   const custom=!a.t&&a.at===0&&a.after===s.length&&!openingHTML.test(s);
   if((!a.t&&!custom)||(a.end==null&&(!a.xml||a.t!=='skip')))continue;
   seen=true;
   add(s.slice(pos,a.at),mode,current,true);
   const inner=s.slice(a.start,a.end),attr=a.attr;
   pos=a.after??s.length;
   if(a.t==='skip')continue;
   if(a.t==='status'){if(hasTags.test(inner))add(inner,'content','');continue}
   if(a.t==='type')continue;
   const suffix=attr.match(/(?:\b(?:speaker|name|who|actor|char(?:acter)?|role)|说话人|角色|姓名|名字)\s*[:=：]\s*(?:"([^"]+)"|'([^']+)'|([^\s"'/>]+))/i);
   const actor=cleanName(suffix?.slice(1).find(Boolean)||attr.match(/^\s*[:：=|｜]\s*["']?([^"']+)["']?\s*$/)?.[1]);
   if(a.t==='name'&&!actor&&cleanName(inner)&&pos<s.length&&!/[，。！？；!?]/.test(inner)){
    current=cleanName(inner);mode=kindOf(current)==='action'?'action':'speech';continue;
   }
   const type=kindOf(attr.match(/(?:type|kind|类型)\s*=\s*["']?([^\s"']+)/i)?.[1]);
   if(type==='skip'||type==='status'||kindOf(actor)==='skip')continue;
   const innerMode=a.t==='speech'||a.t==='action'?a.t:type==='speech'||type==='action'?type:actor&&mode==='content'?'speech':mode;
   add(inner,innerMode,actor||current,true);
  }
  if(!seen)return null;
  add(s.slice(pos),mode,current,true);
  return out;
 }
 // Explicit labelled sections. Ordinary names, quotes and stage directions
 // belong to the natural-language splitter, not this adapter.
 function sections(s,depth,as,name){
  const re=/(?:^[ \t]*(?:#{1,6}[ \t]+|\*{2}|\[)|【)([a-zA-Z\u3400-\u9fff_-]{1,36})(?:[ \t]*[|｜:：·（(][ \t]*([^\n【】\[\]（）()*：:|｜]{1,48})[)）]?)?(?:】|\]|\*{2}|(?=[ \t]*$))[ \t]*[：:]?[ \t]*/gm;
  const heads=[];let m;
  while((m=re.exec(s))){
   const t=kindOf(m[1]);
   if(!t||t==='type'||(t==='name'&&!m[2]))continue;
   heads.push({t,name:cleanName(m[2]),at:m.index,start:re.lastIndex,heading:m[0].trimStart().startsWith('#')});
  }
  if(!heads.length)return null;
  const out=part(s.slice(0,heads[0].at),depth+1,as,name);
  let current=name;
  for(let i=0;i<heads.length;i++){
   const h=heads[i],body=s.slice(h.start,heads[i+1]?.at);
   if(h.t==='skip'||h.t==='status')continue;
   if(h.t==='name')current=h.name;
   const mode=h.t==='name'?'speech':h.t;
   const end=!h.heading&&/^(speech|action)$/.test(mode)?body.search(/\r?\n(?=[ \t]*(?:【|\[|\*\*))/):-1;
   for(const r of part(end<0?body:body.slice(0,end),depth+1,mode,h.name||current))out.push(r);
   if(end>=0)for(const r of part(body.slice(end),depth+1,as,name))out.push(r);
  }
  return out;
 }
 // Only treat tables as dialogue when their headers describe story fields.
 // Keep arbitrary game inventories and character stats in the normal renderer.
 function table(s,depth,as,name){
  const lines=s.split(/\r?\n/);
  const cells=line=>line.trim().replace(/^\||\|$/g,'').split(/(?<!\\)\|/).map(v=>v.trim().replace(/\\\|/g,'|'));
  let start=-1,keys;
  for(let i=1;i<lines.length;i++){
   if(!lines[i].includes('|')||!cells(lines[i]).every(x=>/^:?-{2,}:?$/.test(x)))continue;
   keys=cells(lines[i-1]);
   const labels=keys.map(kindOf);
   if(labels.some(k=>k==='speech'||k==='action')||labels.includes('content')&&(labels.includes('type')||labels.includes('name'))){
    start=i-1;break;
   }
  }
  if(start<0)return null;
  const out=part(lines.slice(0,start).join('\n'),depth+1,as,name);
  let end=start+2;
  for(;end<lines.length;end++){
   const values=cells(lines[end]);
   if(!lines[end].includes('|')||keys.length!==values.length)break;
   const record=Object.fromEntries(keys.map((k,i)=>[k,values[i]]));
   for(const r of json(record,depth+1,as,name)||[])out.push(r);
  }
  if(end===start+2)return null;
  for(const r of part(lines.slice(end).join('\n'),depth+1,as,name))out.push(r);
  return out;
 }
 function part(s,depth,as,name){
  const text=s.trim();
  if(!text)return [];
  return parse(text,depth,as,name)??row(as,text,name);
 }
 function parse(s,depth,as,name){
  if(!s||depth>24||openingHTML.test(s))return null;
  if((s[0]==='{'&&s.endsWith('}'))||(s[0]==='['&&s.endsWith(']'))){
   let obj;
   try{obj=JSON.parse(s)}catch{}
   if(obj!==undefined)return json(obj,depth+1,as,name);
  }
  // The outermost format owns its whole body. In particular, a JSON example
  // inside a hidden thought must not escape into the visible reply.
  const tag=s.search(/[<\[]/);
  const head=s.search(/^[ \t]*(?:#{1,6}[ \t]+|\*{2}|\[)|【/m);
  const code=s.search(/^[ \t]*(?:\x60{3}|~~~)/m);
  const pipe=s.includes('--')?s.indexOf('|'):-1;
  const candidates=[[tag,marked],[head,sections],[code,fences],[pipe,table]].filter(([at])=>at!==-1);
  for(const [,read] of candidates.sort((a,b)=>a[0]-b[0])){
   const rows=read(s,depth,as,name);
   if(rows!==null)return rows;
  }
  return null;
 }
 function fences(s,depth,as,name){
  const fence=/^[ \t]*(\x60{3}|~~~)[ \t]*([a-z0-9-]*)[ \t]*\r?$/gim;
  let m,open,pos=0;
  const out=[];
  while((m=fence.exec(s))){
   if(!open){open=m;continue}
   if(m[1]!==open[1]||m[2])continue;
   if(!/^(?:json|xml|markdown|md|text|txt|html)?$/i.test(open[2])){open=null;continue}
   for(const r of part(s.slice(pos,open.index),depth+1,as,name))out.push(r);
   for(const r of part(s.slice(open.index+open[0].length,m.index),depth+1,as,name))out.push(r);
   pos=fence.lastIndex;
   open=null;
  }
  if(!pos)return null;
  for(const r of part(s.slice(pos),depth+1,as,name))out.push(r);
  return out;
 }
 return function rfStructuredStory(text){
  return parse(String(text??'').trim(),0,'content','');
 };
})();
