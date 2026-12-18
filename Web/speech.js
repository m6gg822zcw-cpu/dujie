// Display only. Keep the original input, model wire messages and plugin offsets intact.
function djSplitSpeech(text,options={}){
 const plain=String(text??'').trim();
 if(!plain)return [];
 // Older saved turns may wrap several paragraphs and nested stage directions.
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
 for(const s of ['我','玩家','用户','你','自己','主角','user','you','me','player'])alias(s,-2);
 for(const s of ['旁白','动作','行动','环境','场景','描写','叙述','系统','心理','内心','内心独白','独白','神态','描述','背景','narrator','narration','action','scene','system','description','thought','stage'])alias(s,-1);
 const fallbackRole=base===-1?(actors.length===1?0:-3):base;
 for(const s of ['对话','发言','台词','角色','助手','assistant','dialogue','dialog','speech','character','char','npc'])alias(s,fallbackRole);
 const firstLetters=new Set([...names.keys()].map(x=>x[0]));
 const quotes={'«':'»','‹':'›','﹁':'﹂','﹃':'﹄','〝':'〞','＂':'＂','“':'”','「':'」','『':'』','‘':'’','"':'"',"'":"'"};
 const actions={'（':'）','(':')','【':'】','[':']','［':'］','〔':'〕'};
 const actionStart=/^(?:我|咱|你|您|她|他|它|对方|两人|少女|少年|男子|女子|孩子|那人|老者|男人|女人|船家)?(?:又|也|却|便|随即|正|忽然|缓缓|轻轻|慢慢|连忙|默默|悄悄|微微|突然|低声|径直|小心地?|不由得?|下意识地?|试探地?|轻声|仔细|认真地?|赶紧|转头|转身|俯身|伸手|抬手|一边|轻轻地|慢慢地|缓缓地){0,4}(?:走[近过去来向入到进开上下出上了]|迈|站[起在到定]|跑|瞧[了向]|看[向着了到过见去]|望[了着向去]|打量|注视|盯|张望|观察|询问|问[她他你道了]|回答|应[了道声一]|说[着完道罢了]|摇|点[了头点]|抬|拿|挥|提[起着了]|弯下|俯身|拍[了拍向]|撩|握|抓|拉[着起住开了]|松开|推[开门了]|扔|把|将.{0,15}[递放拿送交收]|并肩|扫[视了]|递|端起|接[过住下]|伸|缩|掏|坐[下到在了]|躺|低[头下垂声]|回[过头身眸答]|转[身头过向]|停[下了住]|蹲|跳|笑[了着起来]|微笑|沉默|叹|深吸|眨|皱|侧[身过头]|闭[上眼]|睁[开眼]|摸|靠[近在了]|拢|抱[起住着了]|捡|拔出|打开|离开|退[了后开]|掩|寻[找声]|留意|检查|跟[上着随]|往.{0,12}[走看迈靠挪]|朝.{0,12}[走看迈靠挪]|向.{0,12}[走看迈靠挪]|和.{0,15}打招呼|一笑|拂|轻抚|俯下|拾起|指[了着向]|握住|侧眸|挑眉|垂[眸头]|沉吟|凝视|皱起|踮|偏[了过头]|转[过开]|解释道|嘀咕|蹙眉|靠拢)/;
 const englishAction=/^(?:(?:she|he|they|you|i|we|the \w+)\s+)?(?:\w+ly\s+)?(?:mov(?:e|es|ed)|look|walk|step|nod|turn|lean|reach|glanc(?:e|es|ed)|point|say|said|ask|stare|smil(?:e|es|ed)|sigh|laugh|wave|pick|raise|open|close|grin|sit|sat|stand|stood|whisper|shout|reply|replied)(?:s|ed|ded|ped|ned|d|ing)?\b/i;
 const sceneStart=/^(?:.{0,15}(?:上写着|上刻着|上印着|上绣着|上标着|上写道|上题着|上显示|传来一声|响起一阵)|[风雨雪灯火天水门](?:停|起|落|大|吹|熄|亮|灭|开|响|关|黑|暗|凉|冷|降|下起|下个|下了)|(?:这回|那声|这次)?尾音|水底|夜色|月[色光亮]|微风|晚风|风声|忽然|突然|四周|窗外|屋内|街上|夜幕|门外|此刻|与此同时|水面|水下|阳光|雨[声水滴]|天[空色]|不远处|紧接着|远处|船底|船头|脚步声|一阵|一声|空气中|周围|片刻后|不久后|过了|\d+\s*(?:年|月|日|时|点|分[钟后]))/;
 const speechCue=/(?:说|道|问|回答|答|喊|叫|低语|开口|耳语|轻声|呢喃|嘀咕|应|解释|大声|吐出|提醒|笑言|叮嘱|唤|出声|回话|补充|反驳|嘟囔|嘱咐|开腔|感叹|嘲讽|骂|\b(?:said|says?|whispered|asked|replied|called|shouted))(?:了?一声|了?一句|着|了句|道|他说|她说|他|她)?[，,：: ]*$/i;
 // Limit cue and verb matching to the start of a clause. Quoted text,
 // including commands that look like gestures, bypasses these rules.
 const thought=/^(?!我想(?:到了|起来了))(?:[我你他她它]|自己)?(?:不禁|暗暗|默默|忽然|突然|忍不住|在)?(?:心[里中头底]|心想|心道|心说|心下|内心|暗[想道忖骂]|脑[海中]|腹诽|想[了着道起到]|思[索考]|琢磨|寻思|沉思|陷入|默念|盘算|回忆|暗自|暗叹|若有所思)|^(?:i|she|he|they)\s+(?:thought|wondered|pondered|think to myself)\b/i;
 const stage=/^(?:[我你他她它咱]|自己|对方|二人|那人|此人)?(?:用力地?|使劲地?|猛地|飞快地?|急忙|立马|然后|随即|于是|再度|正要|正|仔细|认真地?|赶忙|不由得?|不禁|下意识地?|不动声色地?|有些|故意|依旧|继续|随手|顺手|顺势|直接|立刻|一边|一把|试着|慢慢地?|轻轻地?|悄悄地?|轻声|小声|柔声|低声|缓缓地?|微微|默默地?|静静地?|偷偷地?|俯身|伸手|抬手|抬头|低头|笑着|边|又|便|先|再|也|就|则|着急地?){0,4}(?:拉[住着了起]|推[开门了]|点头|摇头|上前|后退|凑[近上过]|退[出回到]|迈|起身|绕[到开过]|扶[着起住]|牵|搂|吻|亲[了吻上]|碰[了触]|捏|揉|捂|握|搓|挠|抿|仰[头起]|咬|勾[了起]|压低|扬[起手]|弯腰|放[下好回开]|取[出下]|穿[过上]|脱[下掉]|关[上下门]|关掉|抽[出回]|掀|躲|藏[在入起好]|举[起手]|掐|擦[了拭掉干]|端[起着]|举|喝[了下一]|吃[了一下]|夹[了起]|敲|踢|踩|踹|拔|挥|刺[出向]|冲[向上进出]|扑|躲开|攥|捧|接着|接过|接住|转动|翻[开身了]|探[出头身入]|俯[下首]|垂下|扫[过向了]|四下|环[视顾]|瞥|凝[望神视]|打[开量了断]|寻找|翻找|搜[索寻]|搜身|查看|尝试|试图|准备|动身|继续|走$|离去|离开|上船|下船|上车|下车|下马|靠[上近着]|跟[在过去]|朝着|从.{0,14}(?:走|取|拿|掏|抽|接|跳|站)|用.{0,14}(?:碰|摸|拍|戳|敲|划|指|捂)|(?:朝|向|对).{0,16}(?:笑|说|道|问|喊|点头|摇头|挥|招手|示意|扑|递|伸|迈|冲|打招呼)|看[看住]|听[了着听见到]|侧[耳脸]|竖起|歪[头了]|愣|怔|僵[了住]|松了|红[了着]|脸[上色颊红]|眉[眼头梢]|眼[神里眸底睛前角]|嘴[角唇]|双[眼手眸]|目光|视线|心跳|呼吸|忍住|忍不住|吸[了气]|呼出|屏[住息]|吐出|长叹|流[泪下]|哭[了着]|苦笑|浅笑|莞尔|冷笑|轻笑|大笑|笑[笑道出]|没有(?:说话|回答|作声|开口|出声|理会)|没[有]?吭声|不[语动禁由曾]|保持沉默|一言不发|默不作声|无言|开口|追问|低语|喃喃|呢喃|嘟囔|小声|轻声|低声|喊[了道着]|叫[了住喊]|说[了道着罢完]|答[道应了]|应[声道了]|问[道了着]|笑问|道[了出]|回应|招[手呼]|示意|示弱|行[了礼]|鞠躬|作揖|跪[下地]|听罢|闻言|见状|沉声)/;
 const spokenEnd=/[吗呢么嘛呀吧啦啊哦哟哇诶呗哈?？][。!！…~～]*$/;
 const direct=/^(?:你[为怎是谁想要有会能看听好别先快说叫]|您|我[是叫会有不没想要知道觉得能在]|咱们|谁|谁在|什么|为什么|怎么|哪[个里儿]|可[以否]|好[的吧啊呀啦嘛哦，。!！]|你好|谢谢|没事|别|请|快|等等|不[要用了]|对不起|抱歉|喂|嘘|嗯|哎|真[的吗]|难道|(?:hi|hey|hello|thanks|please|sorry|what|why|where|how|can|could|would|do|are|is|will|don't|let's)\b)/i;
 const beginsSpeech=/^(?:你好|谢谢|没事|好[的吧啊呀啦！!，,。]|我[想是希望的没不有要可以会觉得叫]|你[要会能想是谁好有可没怎看听知]|请|快|别|先别|等等|来[呀吧，。！]|走[吧啊！]|嗯|不[要用了]|嘘|可以|难道)/;
 function identify(context){
  const s=key(context);
  let id=-1,earliest=Infinity,longest=0;
  for(const [n,k] of people){
   const at=s.indexOf(n);
   if(at<0||at>earliest||at===earliest&&n.length<=longest)continue;
   // A passing mention of the player in model prose isn't their turn.
   // Explicit player labels are already handled by readLabel.
   if(k===-2&&(at!==0||!/^\s*(?:轻声|低声|小声|大声|开口|笑着)?(?:说|问|回答|答道|道|喊|叫道|said\b|asked\b|replied\b)/i.test(s.slice(n.length))))continue;
   if(/(?:对着?|看向|望着|朝着?|向|问|叫住|听到|拉着|给|盯着|看着|跟|冲|着|to|towards?)\s*$/i.test(s.slice(0,at)))continue;
   if(/[a-z0-9]/i.test(n[0])&&at&&/[a-z0-9]/i.test(s[at-1]))continue;
   if(/[a-z0-9]/i.test(n.at(-1))&&/[a-z0-9]/i.test(s[at+n.length]||''))continue;
   id=k;earliest=at;longest=n.length
  }
  return id
 }
 function startsAction(s){
  if(!s)return false;
  const head=s.slice(0,96);
  if(/^(?:听见|听到|看见|看到|知道|明白)了[。！!…~～]?$/.test(head))return false;
  if(/^我(?:答应你|听(?:见|到)了|看(?:见|到)(?:你|了)|想(?:到了|起来了)|走了[。，,！!~～]?$|听说|听不懂)/.test(head))return false;
  if(/^(?:我|她|他)?(?:向|往|朝).{0,10}(?:退|弯腰|挥|走|跑|冲|扑|跳|转|迈|挪|看|瞥|伸|靠)|^(?:我|她|他)(?:询问|问)[她他]|^(?:我|她|他)(?:有些|有点|感到|感到有些|突然觉得)(?:害怕|不安|紧张|无奈|慌张|焦急|疑惑|惊讶|惶恐|恐惧|惊慌|诧异|错愕)/.test(head))return true;
  if(thought.test(head)||/^(?:[我你他她]|自己)?(?:没有?|未曾?|不)(?:再|曾|有)?(?:开口|回答|说话|出声|作声|理会|吭声|发言|言语|回应)/.test(head))return true;
  if(spokenEnd.test(s))return false;
  if(/^(?:我|他|她)(?:不[会要敢能想]|没[有能]|想[要去见你他她]|正在想你)|^(?:look|listen|wait|please|let's|don't|stop)\b/i.test(head))return false;
  if(stage.test(head))return true;
  if(beginsSpeech.test(head))return false;
  if(actionStart.test(s)||sceneStart.test(s)||englishAction.test(s))return true;
  if(/^(?:[我你他她]?将.{0,24}(?:塞|扔|抱|递|交|还|丢|收|揣|举|握|藏|装|埋)|[我他她你](?:轻轻地?|缓缓地?|小心地?|默默地?|微微|悄悄地?|伸手|低头|抬手)|[我他她你].{0,14}了(?:一[下声眼步句]|点[头点]|摇头))/.test(s))return true;
  const lower=key(s.slice(0,90));
  for(const [n] of people)if(lower.startsWith(n)){
   const tail=lower.slice(n.length).trimStart();
   if(actionStart.test(tail)||stage.test(tail)||thought.test(tail)||englishAction.test(tail)||/^(?:的|站|正|身|眼|手|嘴|眉|像|一|并|没|似|只|显|凝|愣|缓|不由)/.test(tail))return true
  }
  return /^(?:[他她它](?:们)?(?:的|正|在|站|眼|伸|似|飞|一|并|没|忽|轻|快|缓|从|把|用|朝|向)|(?:一位|一名|一个|那位|身旁的|眼前的).{0,20}[的着了在]|[\u4e00-\u9fff]{1,12}(?:飘来|响起|传来|洒在|落在|掠过|吹过))/.test(s)
 }
 // Captions, inner monologues and noises can all contain matched quotes.
 function writtenOrSilent(left,right){
  const t=left.slice(-100).replace(/[：:，,。.!！…\s]+$/,'').split(/[。.!！?？]/).at(-1);
  return /(?:心[里中底](?:暗暗)?(?:想|说|问|道|默念|念叨|嘀咕)|心想|心说|心道|暗[想道忖]|默念|腹诽|脑海.{0,10}(?:想|浮现|响起)|(?:写|印|刻|绣|画|标|题|显示|记录)(?:了|着|道|下|上|出)?(?:一行|几个|两|三个|(?:\d+)个)?(?:[朱小大黑红白金楷]色?)?(?:字|文字|行字|小字)?|(?:信|纸条|招牌|牌子|屏幕|石碑|便签|招贴|告示|书页|日记|纸上|标签|通知).{0,8}(?:内容|字样|提示|是|上|里)|\b(?:thought|wrote|read|printed|written|wondered|sign says|sign said|it read))$/i.test(t)
   || /^(?:这|那)(?:一|二|三|四|五|六|几|两)?个?字|^(?:这句话|这行字|一词|两个字|几个字|的字样|一声(?:响|脆响|闷响)|的一声|的声音|的响声|[，, ]*(?:她|他|我|自己)?(?:心想|心道|暗想|暗道|默念|腹诽)|[，, ]*(?:she|he|I|they)\s+(?:thought|wondered)\b)/i.test(right)
   || /(?:响起|传来|响了|发出|回荡|响声|回响)(?:一?阵|轻微的?|一?声|稚嫩的|细细的|清脆的|沉闷的){0,2}$/.test(t)&&!speechCue.test(t)
 }
 function cueLength(fragment){
  const head=fragment.slice(0,100);
  // Distinguish a reporting verb from a reference like “我知道” or “你说呢”.
  if(/^(?:我(?:觉得|想要|想说|是说|跟你说)|你(?:说|问)|听说|据说|要说|话说|请|别|不)/.test(head)||thought.test(head))return 0;
  const m=head.match(/(?:低声|轻声|沉声|柔声|小声|大声|开口|出声|笑着|低着头|回头|转头|转身|认真地?|悄悄地?|轻轻地?|缓缓地?|试探地?|压低声音|看着.{1,9}?|对.{1,9}?|向.{1,9}?|朝.{1,9}?)?(?:回答|解释|补充|追问|反问|询问|喊|说|问|笑道|说道|答道|应道|低语|提醒|嘀咕|喃喃|开口|叮嘱|耳语|叫道|回道|轻声道|低声道|沉声道|柔声道|出声道)(?:道|了句|了一句|了一声|一声)?|\b(?:said|says?|asks?|asked|replied|whispered|shouted|called)\b/i);
  if(!m)return 0;
  const prefix=head.slice(0,m.index);
  if(prefix&&!/^(?:我|她|他|你|那人|少女|男子|女子|少年|I|He|She|They|then|and)\s*$/i.test(prefix)&&!names.has(key(prefix))&&!startsAction(prefix))return 0;
  const cut=m.index+m[0].length,tail=fragment.slice(cut).trimStart();
  if(!tail)return (prefix||m[0].length>1)?cut:0;
  if(/^(?:了|着|完|过|给|清|得|明|话|她|他|一声|一句|什么都|实话|的|不出|个|下|吧|啊|呀|嘛|吗|呢|还是|起|起来|好听|不清|叫|问题|候)/.test(tail))return 0;
  if(!prefix&&/^(?:问|说|喊|回答|询问|解释|提醒|叫|ask|say)$/i.test(m[0]))return 0;
  return cut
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
  const tagged=key(label[2]||label[3]||label[4]).replace(/^(?:角色|人物|speaker|character)\s*[:：]\s*/,'');
  const direction=tagged.match(/^(.+?)[（(]([^（）()]+)[）)]$/);
  const n=direction?key(direction[1]):tagged;
  if(!names.has(n))return;
  let length=label[0].length;
  if(label[1]&&!label[5]&&part.startsWith(label[1],length))length+=2;
  if(offset+length>=source.length)return;
  return {speaker:names.get(n),length,direction:direction?.[2]}
 }
 function paragraph(source,defaultRole){
  let s=source.trim();
  if(!s)return;
  let role=defaultRole,explicit=false,activeSpeaker=null;
  // A speaker tag is recognized only as a complete label. Never build a
  // regular expression from imported character names.
  const label=readLabel(s,0);
  if(label){role=label.speaker;explicit=true;s=s.slice(label.length).trim();if(label.direction)push(-1,label.direction)}
  let last=0,index=0,hadSpeech=false;
  // Keep ignored quotes literal and protect their inner punctuation during
  // clause segmentation. Spans are consumed in source order.
  const protectedQuotes=[];
  function raw(part,beforeQuote=false){
   let t=part.trim();
   if(!t)return;
   const shields=protectedQuotes.splice(0);
   if(beforeQuote)t=t.replace(/[:：,，]$/,'');
   if(hadSpeech)t=t.replace(/^[。.!！?？，,；;：:]+\s*/,'');
   if(!t||hadSpeech&&/^[，,。.!！?？；;：:]+$/.test(t))return;
   if((role===-1&&(explicit||options.local))||(options.local&&role>=0&&!beforeQuote&&!hadSpeech)){
    push(role,t);return
   }
   // Classify clauses first; preserve the exact sentence between equal kinds.
   // Only discard a separator comma/colon when a stage direction ends there.
   let group,start=0,from=0,reporter=null,inner=false,expectRequest=false;
   const origin=last+part.indexOf(t);
   let shield=0,silent=false;
   function inQuote(position){
    while(shield<shields.length&&shields[shield].end<=position){
     if(shields[shield].silent)silent=true;
     shield++
    }
    return shield<shields.length&&shields[shield].start<=position
   }
   const fallback=role===-1?(actors.length===1?0:-3):role;
   function add(kind,at){
    if(group===kind)return;
    if(group!==undefined)push(group,t.slice(start,at).trimEnd().replace(/[，,：:；;]$/,''));
    start=at;group=kind
   }
   function clause(end,delimiter){
    const at=from;from=end;
    const phrase=t.slice(at,end).trim();
    if(!phrase)return;
    const body=phrase.slice(0,phrase.length-delimiter.length).trim();
    if(!body){if(group===undefined)add(beforeQuote||hadSpeech?-1:fallback,at);return}
    const offset=at+t.slice(at,end).indexOf(body);
    const question=spokenEnd.test(phrase);
    const cue=cueLength(body);
    const isThought=thought.test(body);
    const action=startsAction(phrase);
    const person=role===-2||explicit?-1:identify(body.slice(0,100));
    const actor=person===-1?activeSpeaker??fallback:person;
    if(person!==-1&&(action||cue))activeSpeaker=person;
    // Read a time clause and a following request together. A verb such as
    // “上船” describes when to listen here, not a separate action by the speaker.
    const request=/^\s*(?:你|您|大家|咱们|我们)?(?:请|别|不要|记得|记住|务必|最好|千万|先(?:听|看|等|别|不要|让|注意|检查|确认|想|问|把|跟|站|坐|去|来|停|试)(?!了|着|过))/;
    const preface=/^[，,]$/.test(delimiter)&&/^(?!(?:我|她|他|它|那人|船家))[^，,。！？!?]{1,24}(?:之前|之后|以前|以后|的时候|之时|前|后|时)$/.test(body)&&request.test(t.slice(end,end+32));
    const incoming=reporter,requested=expectRequest;
    reporter=null;expectRequest=preface;
    if(silent){
     add(-1,at);silent=false
    }else if(inner||isThought){
     add(-1,at);inner=!/^(?:我|他|她)?想了想/.test(body)
    }else if(preface||requested){
     add(incoming??fallback,at)
    }else if(cue){
     add(-1,at);
     if(body.slice(cue).trim())add(actor,offset+cue);
     else reporter=actor
    }else if(incoming!==null){
     add(incoming,at)
    }else{
     // A final question mark belongs to the utterance, not to the movement
     // preceding it. Bound the scan even on an unbroken model response.
     const boundary=body.slice(0,100).match(/(?:你(?:是|好|在|怎么|为什么|还|要|想|有|能|看|听)|您|什么|为什么|怎么|谁在|哪[个里儿]|请问|别[走怕动]|等一下|谢谢|对不起|好吗|好久不见)/);
     const pre=boundary&&body.slice(0,boundary.index).trimEnd();
     if(pre&&startsAction(pre)&&!/(?:问|询问|追问)(?:了)?[她他你]$/.test(pre)&&!/(?:看|望|对|抱|跟|向|问|想|猜|听|着|了你|给|想知道|不知|她是|他是)$/.test(pre)){
      add(-1,at);add(fallback,offset+boundary.index)
     }else if(action)add(-1,at);
     else if(question||direct.test(body)||/^(?:你来|你先|你去|你别|你再|你也|你还|你真|你说|咱们|我们去)/.test(body))add(fallback,at);
     else if(role===-1||beforeQuote||hadSpeech||group===-1&&/[，,；;]$/.test(t.slice(Math.max(0,at-1),at)))add(-1,at);
     else add(role,at)
    }
    if(/[。.!！?？；;]/.test(delimiter)){inner=false;reporter=null}
   }
   for(const m of t.matchAll(/[，,：:。！？!?；;]+|\.+/g)){
    if(m[0][0]==='.'&&/\S/.test(t[m.index+m[0].length]||''))continue;
    if(!inQuote(origin+m.index))clause(m.index+m[0].length,m[0])
   }
   if(from<t.length){inQuote(origin+t.length);clause(t.length,'')}
   if(group!==undefined)push(group,t.slice(start))
  }
  // Each matched span is consumed once. Remember missing closers to avoid
  // searching the rest of the line repeatedly on malformed, very long input.
  const missing=new Set();
  while(index<s.length){
   const ch=s[index],emphasis=ch==='*'||ch==='_';
   if(index>0&&/[，,。！？!?”」』’»›…）】;；\s"']/.test(s[index-1])){
    const inline=readLabel(s,index);
    if(inline){
     raw(s.slice(last,index));role=inline.speaker;explicit=true;hadSpeech=false;activeSpeaker=null;
     if(inline.direction)push(-1,inline.direction);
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
    const silent=writtenOrSilent(gap,right);
    if(term||silent||!cue&&!start&&!/[？?！!。]$/.test(phrase)&&!(startsAction(gap)&&direct.test(phrase))){
     protectedQuotes.push({start:index,end:next,silent});index=next;continue
    }
    let actor=activeSpeaker??role;
    if(!explicit&&role!==-2){
     const context=gap.replace(/[。！？.!?]\s*$/,'').split(/[。！？.!?]/).at(-1)||'';
     const prior=identify(context);
     if(prior!==-1)actor=prior;
     if(right&&(!cue||prior===-1)){
      const after=right.replace(/^[,，。 ]+/,'').split(/[。！？.!?]/)[0];
      if(speechCue.test(after.split(/[，,]/)[0])||/^(?:[\w\u4e00-\u9fff]{1,14})\s*(?:said|asked|whispered|replied|说|答|道|问|笑道|低声道|开口)/i.test(after)){
       const following=identify(after);if(following!==-1)actor=following
      }
     }
    }
    // Do not turn a sound, a line of print or a written note into the first
    // cast member's dialogue. A narrator tag carries more information than a guess.
    if(actor===-1&&(options.local||explicit)){protectedQuotes.push({start:index,end:next,silent:true});index=next;continue}
    if(!explicit&&role!==-2&&/(?:水底|水下|船底|屋外|门外|远处|深处|角落|楼下|身后|洞里|风里|雾里).{0,16}(?:声|响起|传来|回荡)[，、：: ]*$/u.test(gap)){
     protectedQuotes.push({start:index,end:next,silent:true});index=next;continue
    }
    if(actor===-1)actor=actors.length===1?0:-3;
    raw(s.slice(last,index),true);
    push(actor,phrase);hadSpeech=true;activeSpeaker=actor;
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
