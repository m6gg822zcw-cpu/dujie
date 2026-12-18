// Render deltas as inert text. The completed message is the only one sent to
// plugin finish hooks, saved, classified into final bubbles, or mounted as HTML.
function rfReceiveDelta(job,p,full){
 if(activeJob!==job||job.ctrl.signal.aborted)return;
 const now=Date.now(),stats=job.stats.get(p.key);
 if(full&&full!==job.parts.get(p.key)){
  if(!stats.events)stats.first=now;
  stats.last=now;stats.events++
 }
 job.parts.set(p.key,full)
}
function rfStreamSummary(){
 const job=activeJob?.stats?activeJob:null;
 const stats=job?.stats||rfState?.delivery;
 if(!stats?.size)return '';
 const rows=[];
 for(const v of stats.values()){
  if(!v.stream)continue;
  const info=!v.events?(job?'等待正文':'未收到正文'):v.events===1?
    (job?'已收到首段':'正文一次到达'):
    v.events+' 段，首尾间隔 '+((v.last-v.first)/1000).toFixed(2)+' 秒';
  rows.push(esc(v.name)+'　'+info)
 }
 return rows.length?'<p class="hint">最近一轮的流式接收情况<br>'+rows.join('<br>')+'</p>':''
}
// Only show whitelisted text values while a JSON envelope is incomplete.
// Do not render model metadata, reasoning fields, tool arguments, or code.
function rfStreamJSON(t){
 const out=[],stack=[];
 let i=0,hide=false,key='',parent=false;
 const hidden=/^(?:think(?:ing)?|reasoning(?:_content)?|thought|cot|analysis|tool_calls?|function|arguments|metadata|status|stats|指令|思考|思维链|推演|分析|状态(?:栏)?|变量)$/i;
 const visible=/^(?:dialog(?:ue)?|speech|quote|say|line|narrati(?:on|ve)|action|text|utterance|prose|body|story|content|message|answer|result|reply|output|台词|对话|对白|旁白|动作|正文|内容|剧情|环境|回复|故事)$/i;
 while(i<t.length){
  const ch=t[i++];
  if(ch==='{'||ch==='['){
   stack.push([hide,parent]);hide=hide||hidden.test(key);parent=visible.test(key)||parent;key='';continue
  }
  if(ch==='}'||ch===']'){[hide,parent]=stack.pop()||[false,false];key='';continue}
  if(ch!== '"')continue;
  const from=i;
  while(i<t.length&&t[i]!=='"'){if(t[i]==='\\')i++;i++}
  const closed=i<t.length;
  let s=t.slice(from,i);i++;
  if(!closed)s=s.replace(/\\(?:u[\da-f]{0,3})?$/i,'');
  try{s=JSON.parse('"'+s+'"')}catch{continue}
  if(closed&&/^\s*:/.test(t.slice(i,i+32))){key=s;continue}
  if(!hide&&(visible.test(key)||parent&&!key)&&s)out.push(s);
  key=''
 }
 return out.join('\n')
}
function rfStreamSafe(value){
 let t=value.trimStart();
 if(!t)return '';
 if(/^(?:\x60{3}|~~~)\s*(?:json|md|markdown|txt|text|xml|html?)?[ \t]*\r?\n/i.test(t))t=t.slice(t.indexOf('\n')+1).trimStart();
 if(/^\{\s*(?:"|$)|^\[\s*\{/.test(t))t=rfStreamJSON(t);
 // Hide unfinished control tags, including when a tag or a fence spans packets.
 t=t.replace(/(?:\x60{3}|~~~)[ \t]*(?:js|javascript|mjs|css|py|python)\b[\s\S]*?(?:\x60{3}|~~~|$)/gi,'')
  .replace(/\[(think(?:ing)?|reasoning|analysis|推演|思考|思维链|指令)\][\s\S]*?(?:\[\/\1\]|$)/gi,'')
  .replace(/(?:^|\n)[ \t]*(?:#{1,6}\s*|【|\*\*)(?:推演|思考过程|思考|思维链|分析|指令|analysis|thinking)[\s\S]*?(?=\n[ \t]*(?:#{1,6}\s*|【|\*\*)(?:正文|剧情|台词|回复|对话|content|story|answer)|$)/gi,'')
  .replace(/(?:^|\n)[ \t]*(?:\x60{1,3}|~{1,3})\w*[ \t]*$/,'')
  .replace(/<(?:!|\/?[a-z\u3400-\u9fff])?[^<>]*$/i,'');
 if(!t)return '';
 if(t.includes('<'))t=rfCardBody(t,true)??t;
 if(/[<&\n]/.test(t))return rfStoryPlain(t);
 return rfStoryCleanup(t)
}
function rfStreamText(s,job,p,raw,depth){
 if(!raw)return '';
 let text=raw;
 // For native story envelopes the formatting regex strips the wrapper only
 // after its closing tag arrives. Keep unfinished private sections offscreen.
 if(/<梦境推演(?=[\s/>])/.test(raw))text=rfCardBody(raw,true)??raw;
 if(!text.trim())return '';
 if(hasRxRules()){
  const data=job.scopes??=new Map();
  if(!data.has(p.key)){
   const chars=p.key==='joint'?s.ids.map(char):[char(p.key)];
   const scope=scriptScope(s,chars,job.input);
   data.set(p.key,{scope,receive:regexActive('assistant','receive',{...scope,depth:0}),display:regexActive('assistant','display',{...scope,depth})})
  }
  const {scope,receive,display}=data.get(p.key);
  if(receive||display){
   const budget={fuel:2100000,deadline:Date.now()+22};
   const options={...scope,budget,lastCharMessage:text,depth:0};
   if(receive)text=regexText(text,'assistant','receive',options);
   if(display)text=regexText(text,'assistant','display',{...options,lastCharMessage:text,depth});
   if(budget.warned||budget.fuel<=0)return null
  }
 }
 return rfStreamSafe(text)
}
function rfStream(job,plans){
 if(rfStreamTimer||activeJob!==job)return;
 const paint=()=>{
  rfStreamTimer=0;if(activeJob!==job||job.ctrl?.signal.aborted)return;
  const el=$('pending');if(!el)return;
  const start=Date.now(),previews=job.previews??=new Map();
  const text=plans.map((p,i)=>{
   const err=job.errs.get(p.key),done=job.done.has(p.key);
   const raw=job.done.get(p.key)?.text||job.parts.get(p.key)||'';
   let prev=previews.get(p.key);
   if(!err&&prev?.raw!==raw){
    let view=null;
    try{view=rfStreamText(playing,job,p,raw,plans.length-1-i)}catch{}
    prev={raw,view:view??prev?.view??''};previews.set(p.key,prev)
   }
   const msg=err||prev?.view||(done?'已收到回复':raw?'正在接收正文…':'正在输入…');
   return (plans.length>1?p.name+'　':'')+msg
  }).join('\n');
  if(el.textContent!==text){
   const child=el.firstChild;
   if(child?.nodeType===3&&!child.nextSibling&&text.startsWith(child.data))child.appendData(text.slice(child.length));
   else el.textContent=text;
   if(!rfResize)rfScrollEnd()
  }
  rfNextStream=Date.now()+Math.min(200,Math.max(42,4*(Date.now()-start)))
 };
 if(Date.now()>=rfNextStream)paint();
 else rfStreamTimer=setTimeout(paint,rfNextStream-Date.now())
}
