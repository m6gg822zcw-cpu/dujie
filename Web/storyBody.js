// Display projection only. Never insert incoming HTML into the host document.
// The original message still owns its ID, plugin context and API history.
function rfStoryEnvelope(value){
 const t=String(value||'').trimStart();
 return /^(?:[\[{<]|~~~|\x60{3}|【|#{1,6}\s|\*\*)/.test(t)||/<(?:dialogue|say|speak|content|action|台词|动作|旁白)(?=[\s/>])/i.test(t)||(t.includes('|')&&/\n[ \t]*\|?[ \t]*:?-{2,}/.test(t))||/\n[ \t]*(?:\x60{3}|~~~|<[\w\u3400-\u9fff]|【|#{1,6}\s)/.test(t)
}
function rfStoryDecode(text){
 if(!text.includes('&'))return text;
 const map={lt:'<',gt:'>',nbsp:' ',amp:'&',quot:'"',apos:"'",ldquo:'“',rdquo:'”',lsquo:'‘',rsquo:'’',hellip:'…',mdash:'—',laquo:'«',raquo:'»',ensp:' ',emsp:'　',vert:'|'};
 return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi,(m,id)=>{
  if(!id.startsWith('#'))return map[id.toLowerCase()]??m;
  const code=id[1].toLowerCase()==='x'?parseInt(id.slice(2),16):Number(id.slice(1));
  return code>0&&code<=0x10ffff?String.fromCodePoint(code):m
 })
}
function rfStoryStats(line){
 if(line.length>280||/[“”「」]/.test(line))return false;
 const keys=line.match(/(?:字数|字數|楼层|樓層|校验|校驗|word\s*count|floor|validation)\s*[:：]/gi);
 return !!keys&&keys.length>=2&&/^[\s|｜>*#_\-📊📝·•【】\[\]]*(?:统计|本轮)?\s*(?:字数|字數|楼层|樓層|校验|校驗|word\s*count|floor|validation)\s*[:：]/i.test(line)
}
function rfStoryCleanup(value){
 const lines=value.split(/\r?\n/);
 while(lines.length&&(!lines.at(-1).trim()||/^\s*[-_*─━—]{3,}\s*$/.test(lines.at(-1))))lines.pop();
 if(!lines.length)return '';
 // A preset may render the three counters in separate cells or spans.
 const tail=lines.slice(-8).join(' ');
 if(/(?:楼层|樓層|校验|校驗|floor|validation)\s*[:：]/i.test(tail)){
  for(let i=Math.max(0,lines.length-8);i<lines.length;i++){
   const joined=lines.slice(i).join(' ').trim();
   if(rfStoryStats(joined)&&!/[。！？]/.test(joined)){
    lines.splice(i);break
   }
  }
 }
 return lines.filter(t=>!rfStoryStats(t)&&!/^\s*[-_*─━—]{3,}\s*$/.test(t)).join('\n').trim()
}
const rfHiddenTags='script|style|head|title|template|noscript|svg|think|thinking|analysis|reasoning|cot|reflection|scratchpad|planning|chain_of_thought|思考过程|思考|推演|思维链|分析|updatevariable|jsonpatch|tool_calls?|指令';
const rfHideTag=new RegExp('<('+rfHiddenTags+')(?=[\\s/>])[^>]*>(?:[\\s\\S]*?<\\/\\1\\s*>|[\\s\\S]*$)','ig');
function rfStoryVisibleSource(t){
 return String(t).replace(/<!--(?:[\s\S]*?-->|[\s\S]*$)/g,'').replace(rfHideTag,'')
}
// Only decode entities *after* removing tags. Render text through esc() or textContent.
function rfStoryPlain(raw){
 const src=rfStoryVisibleSource(raw);
 let t=src.replace(/<([a-z][\w:-]{0,40})\s+([^<>]{1,768})>([^<>]{1,8192})<\/\1\s*>/gi,(whole,tag,attrs,inside)=>{
  const name=attrs.match(/\b(?:data-speaker|data-actor|data-name|speaker|who)\s*=\s*["']?([^"'<>/\s]{1,60})/i)?.[1];
  const role=attrs.match(/\b(?:class|data-type|data-kind|role)\s*=\s*["']?([^"'<>]{1,100})/i)?.[1]||'';
  if(/(?:^|[-_\s])(?:speaker|char-name|actor-name)(?:$|[-_\s])/i.test(role))return '\n'+inside.trim().replace(/[:：]$/,'')+'：';
  if(name||/(?:^|[-_\s])(?:dialogue|speech|spoken|quote|台词|对话)(?:$|[-_\s])/i.test(role)){
   const body=inside.trim();
   return (name?'\n'+name+'：':'')+(/^[“「『"'‘]/.test(body)?body:'“'+body+'”')+'\n'
  }
  return whole
 });
 t=t.replace(/<\/?(?:br|p|div|h[1-6]|ul|ol|li|pre|article|section|main|body|hr|header|footer|aside|blockquote|table|tr|summary|figcaption|正文|剧情|content|story|text|narration|action|dialogue|旁白|台词|动作)(?=[\s/>])[^<>]*>/gi,'\n')
  .replace(/<!DOCTYPE\b[^<>]*>|<\/?[a-z\u3400-\u9fff][\w:.\-\u3400-\u9fff]*(?=[\s/>])[^<>]*>/gi,'')
  .replace(/^[ \t]*(?:\x60{3}|~~~)(?:html?|xml|text|md|txt|markdown)?[ \t]*$/gim,'');
 return rfStoryCleanup(rfStoryDecode(t).replace(/[ \t]*\n(?:[ \t]*\n)+/g,'\n'))
}
const rfVisualTag=/<(?:button|input|label|textarea|select|form|a|details|dialog|canvas|svg|iframe|object|embed|img|picture|video|audio|progress|meter|table|map|pre|code|template)(?=[\s/>])|\s(?:on[a-z]{3,24}|contenteditable|tabindex)\s*=/i;
const rfScriptTag=/<script(?=[\s/>])|(?:\x60{3}|~~~)\s*(?:js|mjs|javascript)\b/i;
function rfWidget(text){
 if(rfVisualTag.test(text))return true;
 if(!rfScriptTag.test(text))return false;
 // Decorative scripts that only update a preset's counters should not turn a
 // full chapter into a web view. Preserve any independent scripted page.
 const body=rfStoryVisibleSource(text);
 return !(/(?:字数|字數|word\s*count)\s*[:：]/i.test(body)&&/(?:楼层|校验|樓層|校驗|floor|validation)\s*[:：]/i.test(body)&&rfStoryPlain(body).length)
}
// Collapsible panels can be siblings of bare prose in the SAME display-rule
// replacement. Split them before asking if the whole response is a web page.
// Match balanced elements and skip raw-text regions so a JS string, an SVG,
// or examples inside a <pre> cannot terminate a card.
function rfCardRanges(t){
 if(!/<(?:details|梦境推演|字数楼层)(?=[\s/>])/i.test(t))return [];
 const tags=/<(\/?)(details|梦境推演|字数楼层|script|style|textarea|pre|svg|template)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>|<!--[\s\S]*?(?:-->|$)/gi;
 const ranges=[],stack=[];
 let m,raw='',rawStart=0;
 while((m=tags.exec(t))){
  if(!m[2])continue;
  const close=!!m[1],name=m[2].toLowerCase(),after=tags.lastIndex;
  if(raw){
   if(close&&name===raw){
    if(!stack.length&&(raw==='style'||raw==='script'))ranges.push({kind:raw,at:rawStart,end:after});
    raw=''
   }
   continue
  }
  if(/\/\s*>$/.test(m[0]))continue;
  if(!close){
   if(/^(?:script|style|textarea|pre|svg|template)$/.test(name)){raw=name;rawStart=m.index;continue}
   stack.push({kind:name,at:m.index,inner:after})
  }else if(stack.at(-1)?.kind===name){
   const tag=stack.pop();
   if(!stack.length)ranges.push({...tag,until:m.index,end:after})
  }
 }
 if(stack.length)ranges.push({...stack[0],until:t.length,end:t.length,incomplete:true});
 return ranges
}
function rfCardBody(t,stream=false){
 const ranges=rfCardRanges(t);
 if(!ranges.some(x=>!['style','script'].includes(x.kind)))return null;
 const pieces=[],styles=[];
 let at=0;
 for(const r of ranges){
  if(at<r.at)pieces.push({text:t.slice(at,r.at)});
  at=r.end;
  if(stream||r.kind==='字数楼层'||r.incomplete)continue;
  if(r.kind==='style'){styles.push(t.slice(r.at,r.end));continue}
  if(r.kind==='script')continue;
  const html=r.kind==='details'?t.slice(r.at,r.end):'<details><summary>梦境推演</summary><pre>'+esc(t.slice(r.inner,r.until).trim())+'</pre></details>';
  pieces.push({widget:true,text:html})
 }
 if(at<t.length)pieces.push({text:t.slice(at)});
 if(stream)return pieces.map(p=>p.text).join('\n');
 const body=pieces.filter(p=>!p.widget).map(p=>p.text).join('\n');
 const scripted=ranges.some(r=>r.kind==='script');
 const stats=/(?:字数|字數|word\s*count)\s*[:：]/i.test(body)&&/(?:楼层|楼層|樓層|校验|校驗|validation)\s*[:：]/i.test(body);
 const preset=ranges.some(r=>r.kind==='梦境推演'||r.kind==='字数楼层')||/<(?:正文|story|content)\s*>/i.test(body)||stats;
 // An interactive application may use details internally. Don't dismantle it
 // unless it also has an identifiable, separate story body.
 if(!preset&&(scripted||rfVisualTag.test(body)||!rfStoryPlain(body)))return null;
 if(ranges.filter(r=>r.kind==='details').length>24)return null;
 const css=styles.join('\n');
 if(css.length*pieces.length>4000000)return null;
 const skin='<style>body{color:#fff5df}details pre{color:inherit;white-space:pre-wrap;overflow-wrap:anywhere}</style>';
 for(const p of pieces)if(p.widget)p.text=skin+css+p.text;
 return pieces
}


function rfStoryBlocks(raw,user=false){
 const rows=[];
 function add(kind,text,name){
  if(!text?.trim())return;
  rows.push({kind,text:text.trim(),name})
 }
 function read(value,depth=0,name='',hint='prose'){
  const t=value?.trim();if(!t)return;
  if(depth>6){add(hint,rfStoryPlain(t),name);return}
  if(!user){
   const pieces=rfCardBody(t);
   if(pieces){
    for(const p of pieces){
     if(p.widget)add('widget',p.text,name);
     else if(p.text.trim()){
      const body=p.text.replace(/^\s*(?:\x60{3}|~~~)(?:html?)?\s*|\s*(?:\x60{3}|~~~)\s*$/gi,'').trim();
      if(body&&!/^(?:<\/[a-z][a-z0-9]*>\s*)+$/i.test(body))read(body,depth+1,name,hint)
     }
    }
    return
   }
  }
  // Keep adjacent HTML/CSS/JS fences as one unit when they implement a widget.
  if(rfScriptTag.test(t)&&/^(?:\x60{3}|~~~)\s*(?:html?|js|css|javascript)/i.test(t)&&rfWidget(t)){add('widget',t,name);return}
  const structured=rfStoryEnvelope(t)?rfStructuredStory(t):null;
  if(structured!==null&&!(user&&!structured.length)){
   for(const item of structured){
    const actor=item.name||name;
    const kind=item.kind==='content'?hint:item.kind;
    if(item.kind==='content'&&item.text!==t){read(item.text,depth+1,actor,kind);continue}
    if(!/<[\w!\u3400-\u9fff]/.test(item.text)){
     add(kind,user?item.text:rfStoryCleanup(item.text),actor);continue
    }
    readHTML(item.text,depth,actor,kind)
   }
   return
  }
  readHTML(t,depth,name,hint)
 }
 function readHTML(t,depth,name,hint){
  if(!/<[a-z!\u3400-\u9fff]/i.test(t)&&!rfScriptTag.test(t)){
   add(hint,user?t:rfStoryCleanup(rfStoryDecode(t)),name);return
  }
  if(rfWidget(t)){
   // Leave a self-contained page intact. For prose with a separate embedded
   // widget, keep the surrounding paragraphs in the native chat layout.
   const block=/(^|\n)[ \t]*(<(?:details|button|form|canvas|figure|table|svg|video|audio|iframe|img|picture|dialog|!doctype|html|script)(?=[\s/>]))/i.exec(t);
   if(block&&block.index>0&&!rfWidget(t.slice(0,block.index))&&!/<(?:html|!doctype|body|head|style)(?=[\s/>])/i.test(t.slice(0,block.index))){
    const head=t.slice(0,block.index);
    if(rfStoryPlain(head)&&(!head.includes('<')||/<\/(?:p|article|section|div|main|blockquote)>\s*$/i.test(head))){
     read(head,depth+1,name);add('widget',t.slice(block.index),name);return
    }
   }
   add('widget',t,name);return
  }
  const plain=rfStoryPlain(t);
  if(!plain)return;
  if(hint==='prose'&&rfStoryEnvelope(plain)&&plain!==t)read(plain,depth+1,name);
  else add(hint,plain,name)
 }
 read(raw);
 return rows
}
function rfParts(ctx,text,speaker,choice=false){
 if(!text?.trim())return [];
 if(choice&&!/[「“"『]/.test(text))return [{speaker:-1,text}];
 const out=[],user=speaker===-2;
 for(const b of rfStoryBlocks(text,user)){
  if(b.kind==='widget'){out.push({text:b.text,widget:true});continue}
  let role=speaker;
  if(b.name&&!user){
   const name=b.name.toLowerCase();
   const i=ctx.actors.findIndex(c=>[c.name,c.nickname].some(k=>k?.toLowerCase()===name));
   role=i>=0?i:name===ctx.s.name?.toLowerCase()||/^(?:用户|玩家|user|player)$/.test(name)?-2:-3
  }
  if(b.kind==='action'||b.kind==='speech'){
   const id=b.kind==='action'?-1:role!==-1?role:ctx.actors.length===1?0:-3;
   out.push({text:b.text,speaker:id,name:b.name});continue
  }
  const local=!user&&!ctx.s.live&&b.text===text.trim()&&!b.name;
  const parts=djSplitSpeech(b.text,{actors:ctx.actors,user:ctx.s.name,speaker:role,local});
  for(const part of parts)out.push(part.speaker===-3&&b.name?{...part,name:b.name}:part)
 }
 return out
}
