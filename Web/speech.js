// Display only. Keep the original input, model wire messages and plugin offsets intact.
function djSplitSpeech(text,options={}){
 const plain=String(text??'').trim();
 if(!plain)return [];
 // The action toggle can wrap several paragraphs and nested stage directions.
 // A first and last pair with speech between them are separate markers.
 const open=plain[0],end=plain.at(-1);
 if(plain.length>2&&((open==='（'&&end==='）')||(open==='('&&end===')'))){
  let depth=1;
  for(let i=1;i<plain.length-1&&depth>0;i++){
   if(plain[i]===open)depth++;
   if(plain[i]===end)depth--
  }
  const action=plain.slice(1,-1).trim();
  if(depth===1&&action)return [{speaker:-1,text:action}]
 }
 if(open==='*'&&end==='*'&&plain.length>2&&plain.indexOf('*',1)===plain.length-1&&plain.slice(1,-1).trim()){
  return [{speaker:-1,text:plain.slice(1,-1).trim()}]
 }
 const actors=options.actors||[],me=String(options.user||'').trim();
 const base=Number.isInteger(options.speaker)?options.speaker:-1;
 const rows=[],names=new Map(),people=[];
 const key=x=>x.trim().toLowerCase();
 function alias(label,id,attribution=false){
  const n=key(String(label||''));
  if(!n||n.length>80)return;
  if(!names.has(n))names.set(n,id);
  if(attribution&&!people.some(p=>p[0]===n))people.push([n,id]);
 }
 actors.forEach((v,i)=>{alias(v?.name,i,true);alias(v?.nickname,i,true)});
 alias(me,-2,true);
 for(const s of ['我','玩家','用户','你','user','you','me'])alias(s,-2);
 for(const s of ['旁白','动作','行动','环境','场景','描写','叙述','系统','narrator','narration','action','scene','system'])alias(s,-1);
 const firstLetters=new Set([...names.keys()].map(x=>x[0]));
 const quotes={'“':'”','「':'」','『':'』','‘':'’','"':'"',"'":"'"};
 const actions={'（':'）','(':')','【':'】','[':']'};
 const actionStart=/^(?:我|咱|你|您|她|他|它|对方|两人|少女|少年|男子|女子|孩子|那人|老者|男人|女人|船家)?(?:又|也|却|便|随即|正|忽然|缓缓|轻轻|慢慢|连忙|默默|悄悄|微微|突然|低声|径直|小心地?|不由得?|下意识地?|试探地?|轻声|仔细|认真地?|赶紧|转头|转身|俯身|伸手|抬手|一边|轻轻地|慢慢地|缓缓地){0,4}(?:走[近过去来向入到进开上下出上了]|迈|站[起在到定]|跑|瞧[了向]|看[向着了到过见去]|望[了着向去]|打量|注视|盯|张望|观察|询问|问[她他你道了]|回答|应[了道声一]|说[着完道罢了]|摇|点[了头点]|抬|拿|挥|提[起着了]|弯下|俯身|拍[了拍向]|撩|握|抓|拉[着起住开了]|松开|推[开门了]|扔|把|将.{0,15}[递放拿送交收]|并肩|扫[视了]|递|端起|接[过住下]|伸|缩|掏|坐[下到在了]|躺|低[头下垂声]|回[过头身眸答]|转[身头过向]|停[下了住]|蹲|跳|笑[了着起来]|微笑|沉默|叹|深吸|眨|皱|侧[身过头]|闭[上眼]|睁[开眼]|摸|靠[近在了]|拢|抱[起住着了]|捡|拔出|打开|离开|退[了后开]|掩|寻[找声]|留意|检查|跟[上着随]|往.{0,12}[走看迈靠挪]|朝.{0,12}[走看迈靠挪]|向.{0,12}[走看迈靠挪]|和.{0,15}打招呼|一笑|拂|轻抚|俯下|拾起|指[了着向]|握住|侧眸|挑眉|垂[眸头]|沉吟|凝视|皱起|踮|偏[了过头]|转[过开]|解释道|嘀咕|蹙眉|靠拢)/;
 const englishAction=/^(?:(?:she|he|they|you|i|we|the \w+)\s+)?(?:\w+ly\s+)?(?:mov(?:e|es|ed)|look|walk|step|nod|turn|lean|reach|glanc(?:e|es|ed)|point|say|said|ask|stare|smil(?:e|es|ed)|sigh|laugh|wave|pick|raise|open|close|grin|sit|sat|stand|stood|whisper|shout|reply|replied)(?:s|ed|ded|ped|ned|d|ing)?\b/i;
 const sceneStart=/^(?:(?:这回|那声|这次)?尾音|水底|夜色|月[色光亮]|微风|晚风|风声|忽然|突然|四周|窗外|屋内|街上|夜幕|门外|此刻|与此同时|水面|水下|阳光|雨[声水滴]|天[空色]|不远处|紧接着|远处|船底|船头|脚步声|一阵|一声|空气中|周围|片刻后|不久后|过了|\d+\s*(?:年|月|日|时|点|分[钟后]))/;
 const speechCue=/(?:说|道|问|回答|答|喊|叫|低语|开口|耳语|轻声|呢喃|嘀咕|应|解释|大声|吐出|提醒|笑言|叮嘱|\b(?:said|says?|whispered|asked|replied|called|shouted))(?:了?一声|着|了句|道)?[，,：: ]*$/i;
 const beginsSpeech=/^(?:你好|谢谢|没事|好[的吧啊呀啦！!，,。]|我[想是希望的没不有要可以会觉得叫]|你[要会能想是谁好有可没怎看听知]|请|快|别|先别|等等|来[呀吧，。！]|走[吧啊！]|嗯|不[要用了]|嘘|可以|难道)/;
 function identify(context){
  const s=key(context);
  let id=-1,earliest=Infinity,longest=0;
  for(const [n,k] of people){
   const at=s.indexOf(n);
   if(at<0||at>earliest||at===earliest&&n.length<=longest)continue;
   if(/[a-z0-9]/i.test(n[0])&&at&&/[a-z0-9]/i.test(s[at-1]))continue;
   if(/[a-z0-9]/i.test(n.at(-1))&&/[a-z0-9]/i.test(s[at+n.length]||''))continue;
   id=k;earliest=at;longest=n.length
  }
  return id
 }
 function startsAction(s){
  if(beginsSpeech.test(s)||/[吗呢么嘛呀吧啦啊哦哟?？][。!！…~～]*$/.test(s))return false;
  if(actionStart.test(s)||sceneStart.test(s)||englishAction.test(s))return true;
  if(/^(?:[我你他她]?将.{0,24}(?:塞|扔|抱|递|交|还|丢|收|揣|举|握|藏|装|埋)|[我他她你](?:轻轻地?|缓缓地?|小心地?|默默地?|微微|悄悄地?|伸手|低头|抬手)|[我他她你].{0,14}了(?:一[下声眼步句]|点[头点]|摇头))/.test(s))return true;
  const lower=key(s.slice(0,90));
  for(const [n] of people)if(lower.startsWith(n)){
   const tail=lower.slice(n.length).trimStart();
   if(actionStart.test(tail)||englishAction.test(tail)||/^(?:的|站|正|身|眼|手|嘴|眉|像|一|并|没|似|只|显|凝|愣|缓|不由)/.test(tail))return true
  }
  return /^(?:[他她它](?:们)?(?:的|正|在|站|眼|伸|似|飞|一|并|没|忽|轻|快|缓|从|把|用|朝|向)|(?:一位|一名|一个|那位|身旁的|眼前的).{0,20}[的着了在]|[\u4e00-\u9fff]{1,12}(?:飘来|响起|传来|洒在|落在|掠过|吹过))/.test(s)
 }
 function push(speaker,part){
  const t=part.trim();if(!t)return;
  rows.push({speaker,text:t})
 }
 function readLabel(source,offset){
  if(!firstLetters.has(source[offset]?.toLowerCase())&&!/[-•>*_【\[]/.test(source[offset]))return;
  const part=source.slice(offset,offset+100);
  if(!/[:：【\[]/.test(part))return;
  const label=part.match(/^(?:[-•>]\s+)?(\*\*|__)?(?:【([^】]{1,80})】|\[([^\]]{1,80})\]|([^:：\n]{1,80}?)(?=\s*(?:\*\*|__)?\s*[:：]))(\*\*|__)?\s*[:：]?\s*/);
  if(!label)return;
  const n=key(label[2]||label[3]||label[4]);
  if(!names.has(n))return;
  let length=label[0].length;
  if(label[1]&&!label[5]&&part.startsWith(label[1],length))length+=2;
  if(offset+length>=source.length)return;
  return {speaker:names.get(n),length}
 }
 function paragraph(source,defaultRole){
  let s=source.trim();
  if(!s)return;
  let role=defaultRole,explicit=false;
  // A speaker tag is recognized only as a complete label. Never build a
  // regular expression from imported character names.
  const label=readLabel(s,0);
  if(label){role=label.speaker;explicit=true;s=s.slice(label.length).trim()}
  let last=0,index=0,hadSpeech=false;
  function raw(part,beforeQuote=false){
   let t=part.trim();
   if(!t)return;
   if(beforeQuote)t=t.replace(/[:：,，]$/,'');
   if(hadSpeech)t=t.replace(/^[。.!！?？，,；;：:]+\s*/,'');
   if(!t||hadSpeech&&/^[，,。.!！?？；;：:]+$/.test(t))return;
   if(role===-1||beforeQuote||hadSpeech||options.local&&role>=0){
    push(role===-1||beforeQuote||hadSpeech?-1:role,t);return
   }
   // Keep consecutive sentences of the same kind in a single bubble.
   let group=-3,start=0;
   for(const m of t.matchAll(/[^。！？!?]+[。！？!?]*|[。！？!?]+/g)){
    const phrase=m[0].trim();
    const kind=startsAction(phrase)?-1:role;
    if(group!==kind){if(group!==-3)push(group,t.slice(start,m.index));start=m.index;group=kind}
   }
   if(group!==-3)push(group,t.slice(start))
  }
  // Each matched span is consumed once. Remember missing closers to avoid
  // searching the rest of the line repeatedly on malformed, very long input.
  const missing=new Set();
  while(index<s.length){
   const ch=s[index],emphasis=ch==='*'||ch==='_';
   if(index>0&&/[。！？!?”」』’…）】;；\s"']/.test(s[index-1])){
    const inline=readLabel(s,index);
    if(inline){
     raw(s.slice(last,index));role=inline.speaker;explicit=true;hadSpeech=false;
     last=index=index+inline.length;continue
    }
   }
   const quote=quotes[ch];
   if(!(quote||actions[ch]||emphasis)){index++;continue}
   if((ch==="'"||ch==='_')&&/[\w]/.test(s[index-1]||'')){index++;continue}
   let marker=emphasis&&s[index+1]===ch?ch+ch:ch;
   const close=quote||actions[ch]||marker;
   if(missing.has(close)){index+=marker.length;continue}
   const from=index+marker.length;
   let end=s.indexOf(close,from);
   if(end<0){missing.add(close);index+=marker.length;continue}
   if(ch==="'")while(end>=0&&/[\w]/.test(s[end+1]||''))end=s.indexOf(close,end+1);
   if(end<0){missing.add(close);index++;continue}
   const next=end+close.length;
   const phrase=s.slice(from,end).trim();
   if(!phrase){index=next;continue}
   if(quote){
    const left=s.slice(Math.max(0,index-128),index).trimEnd();
    const gap=s.slice(Math.max(last,index-128),index).trim();
    const right=s.slice(next,next+72).trimStart();
    const cue=speechCue.test(left);
    const start=!left||/[，,。.!！?？：:；;…—*）)】\]」”]$/.test(left);
    const term=/^[的地得字词声时]|^(?:这|那)[一二三四五六七八九十两几]?个?字/.test(right);
    if(term||(!cue&&!start&&!/[？?！!。]$/.test(phrase))){
     index=next;continue
    }
    let actor=role;
    if(!explicit&&role!==-2){
     const context=left.replace(/[。！？.!?]\s*$/,'').split(/[。！？.!?]/).at(-1)||'';
     const prior=identify(context);
     if(prior!==-1)actor=prior;
     else if(!gap&&right){
      const after=right.replace(/^[,，。 ]+/,'').split(/[。！？.!?]/)[0];
      if(speechCue.test(after)||/^(?:[\w\u4e00-\u9fff]{1,14})\s*(?:said|asked|whispered|replied|说|答|道|问|笑|低声|开口)/i.test(after)){
       const following=identify(after);if(following!==-1)actor=following
      }
     }
    }
    // Do not turn a sound, a line of print or a written note into the first
    // cast member's dialogue. A narrator tag carries more information than a guess.
    if(actor===-1&&(options.local||explicit)){index=next;continue}
    if(!explicit&&role!==-2&&/(?:水底|水下|船底|屋外|门外|远处|深处|角落|楼下|身后|洞里|风里|雾里).{0,16}(?:声|响起|传来|回荡)[，、：: ]*$/u.test(gap)){
     index=next;continue
    }
    if(actor===-1)actor=actors.length===1?0:-3;
    raw(s.slice(last,index),true);
    push(actor,actor===-1?s.slice(index,next):phrase);hadSpeech=true;
   }else{
    raw(s.slice(last,index));
    if(marker.length===2&&actions[phrase[0]]===phrase.at(-1))push(-1,phrase.slice(1,-1));
    else if(marker.length===2&&!startsAction(phrase)&&role!==-1)push(role,phrase);
    else push(-1,phrase);
   }
   last=next;index=next
  }
  raw(s.slice(last))
 }
 for(const line of plain.split(/\r\n?|\n/))paragraph(line,base);
 return rows
}
