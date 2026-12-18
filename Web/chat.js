// The feed is a projection. Saved transcripts, plugin IDs and provider messages
// continue to use the original round and wire message boundaries.
const rfLimit=18;
let rfState=null,rfResize=null,rfStreamTimer=0,rfNextStream=0,rfScrollFrame=0;
const rfRAF=fn=>typeof requestAnimationFrame==='function'?requestAnimationFrame(fn):0;
function rfPage(total,end=total){
 end=Math.max(0,Math.min(total,end));return {start:Math.max(0,end-rfLimit),end}
}
function rfShown(s,start,end){
 const out=[],budget=scriptBudget();
 let offset=0;
 if(hasRxRules())for(let i=s.history.length-1;i>=end;i--){
  const r=s.history[i];offset+=(r.wire?.length??1)+(r.input?1:0)
 }
 for(let i=end-1;i>=start;i--){
  const r=s.history[i];
  out.push({idx:i,r:sceneTurn(s,r,offset,budget),offset});
  offset+=(r.wire?.length??1)+(r.input?1:0)
 }
 return out.reverse()
}
function rfAvatar(c,index,ctx){
 if(ctx.avatars.has(index))return ctx.avatars.get(index);
 const face=c?.face,avatar=c?.avatar;
 const image=typeof avatar==='string'&&/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(avatar);
 let style='';
 if(image||Number.isInteger(face)){
  const bg=image?'url('+avatar+')':'var(--cast'+face+')';
  const key='--rf-person-'+(index<0?'self':index);
  $('scene').style.setProperty(key,bg);
  style=' style="background-image:var('+key+')"'
 }
 const node='<span aria-hidden="true" class="rf-avatar"'+style+'>'+(style?'':esc(Array.from(c?.name||'旅')[0]))+'</span>';
 ctx.avatars.set(index,node);return node
}
function rfTalk(ctx,part,row){
 const mine=part.speaker===-2,c=mine?ctx.me:part.speaker===-3?{name:'未署名'}:ctx.actors[part.speaker];
 if(!c||part.speaker===-1)return '<div '+row+' class="rf-narration" aria-label="旁白">'+esc(part.text)+'</div>';
 const name=esc(c.nickname||c.name);
 return '<div class="rf-line '+(mine?'rf-mine':'rf-peer')+'" '+row+'>'+rfAvatar(c,part.speaker,ctx)+
  '<div class="rf-content">'+(mine?'':'<div class="rf-name">'+name+'</div>')+
  '<div class="rf-bubble" dir="auto">'+esc(part.text)+'</div></div></div>'
}
function rfContext(s){
 const p=personaRaw(s.identity);
 return {s,actors:s.ids.map(id=>char(id)||{name:'旅人'}),me:{name:s.name,face:p?.face,avatar:p?.avatar},avatars:new Map(),theme:djThemeCurrent(s)}
}
function rfParts(ctx,text,speaker,choice=false){
 if(!text?.trim())return [];
 if(choice&&!/[「“"『]/.test(text))return [{speaker:-1,text}];
 return djSplitSpeech(text,{actors:ctx.actors,user:ctx.s.name,speaker,local:!ctx.s.live})
}
function rfRenderTurn(ctx,idx,r,offset,open=true){
 const {s}=ctx;
 function message(text,user,who,i,j,depth,layout){
  if(!text?.trim())return '';
  const row=user?'data-rf-user="1"':'data-message-row="'+j+'"';
  const stage=user?'user':'assistant';
  let html='';
  const block=containsFront(text);
  if(!lib.frontOff&&(block||ctx.theme)&&open)html=renderFrame(text,s,idx,stage,who,depth,i,'scene',j);
  if(!html&&block&&!lib.frontOff&&!open)html=btn('rfOpen','查看交互消息','rf-open',idx,'code');
  if(!html&&layout)html=rxLayout(text);
  if(html)html='<div class="rf-rich" '+row+'>'+html+'</div>';
  else html=rfParts(ctx,text,who,user&&!s.live&&s.history[idx-1]?.choices?.includes(text)).map(v=>rfTalk(ctx,v,row)).join('');
  return user?'<div class="userline">'+html+'</div>':html
 }
 let out=message(r.input,true,-2,0,-1,offset+(r.wire?.length??1),r.inputLayout);
 for(let i=0;i<r.lines.length;i++){
  const l=r.lines[i];out+=message(l.text,false,l.speaker,i,l.wireIndex??(r.wire?.length>1?Math.min(i,r.wire.length-1):0),l.depth??offset,l.layout)
 }
 return out||'<p class="rf-note">本轮消息已隐藏</p>'
}
function rfShell(){
 return `<header class="rf-head">
 <button class="rf-icon" data-go="home" aria-label="返回大厅">${ic('back')}</button>
 <div class="rf-title"><div id="rfName"></div><div id="rfPlace"></div></div>
 <button class="rf-icon" data-go="frontHub" aria-label="前端与插件">${ic('puzzle')}</button>
 <button class="rf-icon" data-go="log" aria-label="剧情记录">${ic('book')}</button>
 <button class="rf-icon" data-go="save" aria-label="保存进度">${ic('save')}</button>
 <button class="rf-icon" data-go="rfOptions" aria-label="聊天设置">${ic('tune')}</button></header>
 <div id="rfPluginState" role="status"></div>
 <div class="rf-body"><section id="rfFeed" class="script rf-feed" role="log" aria-label="聊天记录" aria-live="off" tabindex="0">
 <div id="rfPrevious"></div><div id="rfPluginTop"></div><div id="rfTurns"></div><div id="rfActions"></div><div id="rfWait"></div><div id="rfNewer"></div><div id="rfPluginBottom"></div>
 </section><button id="rfTail" data-go="rfLatest" hidden>${ic('down')}回到最新</button></div>
 <footer class="rf-footer"><div id="rfChoices"></div>
 <div class="rf-compose" id="rfCompose">
 <button data-go="rfTray" id="rfPlus" aria-label="更多工具" aria-expanded="false">${ic('feather')}</button>
 <div class="rf-field"><textarea rows="1" id="say" placeholder="说点什么…" aria-label="消息或动作" autocomplete="off" maxlength="16000" enterkeyhint="send"></textarea>
 <button id="rfMode" aria-label="切换旁白输入" aria-pressed="false" data-go="rfMode">旁白</button></div>
 <button data-go="send" class="rf-send" id="rfSend" aria-label="发送">${ic('send')}</button>
 <button data-go="stop" class="rf-send" id="rfStop" hidden>停止</button></div>
 <div id="rfTray" hidden></div></footer>`
}
function rfToolButtons(){
 return [['penNPC','随机角色','people'],['frontHub','插件','puzzle'],['preview','请求预览','code'],['log','聊天记录','book'],['save','保存进度','save'],['djMemory','长期记忆','note'],['themePanel','主题','flower'],['api','聊天 API','api']]
}
function rfOptions(){
 const s=playing;
 const names=s.ids.map(id=>esc(char(id)?.name||'旅人')).join('、');
 modal('聊天设置','tune','<p class="hint">'+esc(djCatWorld(s).name)+'　·　'+esc(s.live?lib.api.multi?'多 API':'单 API':'本地试演')+'</p>'+
  '<p class="rf-people">'+names+'</p><div class="rf-menu">'+rfToolButtons().map(([k,v,ic])=>btn('rfTool',v,'',k,ic)).join('')+'</div>'+
  '<p class="hint">说话用引号标出，动作可以写在括号或星号里。点输入框旁的「旁白」，下一次发送会自动在文字外加全角括号。</p>')
}
function rfMenu(closeIt=false){
 const tray=$('rfTray'),trigger=$('rfPlus');if(!tray)return;
 tray.hidden=closeIt||!tray.hidden;
 trigger?.setAttribute('aria-expanded',String(!tray.hidden));
 if(!tray.hidden){
  $('say')?.blur?.();tray.innerHTML=rfToolButtons().map(([k,v,ic])=>btn('rfTool',v,'',k,ic)).join('')
 }
 rfScrollEnd()
}
function rfSetMode(on){
 const mode=$('rfMode'),say=$('say');
 if(!mode||!say)return;
 mode.setAttribute('aria-pressed',String(on));
 say.placeholder=on?'描述动作或场景…':playing.live&&lib.api.multi&&lib.api.reply==='mention'?'@角色名 说点什么…':'说点什么…'
}
function rfFit(){
 const field=$('say');
 if(!field||!field.style)return;
 field.style.height='auto';
 field.style.height=Math.min(104,Math.max(38,field.scrollHeight||38))+'px';
 field.style.overflowY=field.scrollHeight>104?'auto':'hidden'
}
function rfFollow(){
 const sc=$('rfFeed');if(!sc||!rfState)return;
 rfState.follow=rfState.end===playing.history.length&&sc.scrollHeight-sc.clientHeight-sc.scrollTop<68;
 $('rfTail').hidden=rfState.follow
}
function rfScrollEnd(force=false){
 if(!rfState||(!force&&!rfState.follow))return;
 if(force)rfState.follow=true;
 if(rfScrollFrame)return;
 rfScrollFrame=rfRAF(()=>{
  rfScrollFrame=0;
  const sc=$('rfFeed');if(!sc||!rfState?.follow)return;
  sc.scrollTop=sc.scrollHeight;$('rfTail').hidden=true
 })
}
function rfViewport(){
 const vv=window.visualViewport,scene=$('scene');if(!rfState||!vv||!scene||scene.hidden||vv.scale>1.01)return;
 const compact=vv.height<window.innerHeight-60;
 scene.style.setProperty('--rf-height',compact?Math.round(vv.height)+'px':'100%');
 scene.style.setProperty('--rf-top',compact?Math.round(vv.offsetTop)+'px':'0px');
 rfScrollEnd()
}
function rfRelease(){
 if(!rfState)return;
 clearTimeout(rfStreamTimer);rfStreamTimer=0;rfNextStream=0;
 rfResize?.disconnect();rfResize=null;rfState=null;
 window.visualViewport?.removeEventListener('resize',rfViewport);
 window.visualViewport?.removeEventListener('scroll',rfViewport);
 const scene=$('scene');scene?.replaceChildren();
 for(const key of Array.from(scene?.style||[]))if(key.startsWith('--rf-'))scene.style.removeProperty(key);
 frontSweep()
}
function rfInit(s){
 rfRelease();
 rfState={s,start:0,end:0,follow:true,count:-1,theme:'',memo:new Map(),show:new Set()};
 $('scene').innerHTML=rfShell();
 const sc=$('rfFeed'),say=$('say');
 sc.addEventListener('scroll',rfFollow,{passive:true});
 sc.addEventListener('click',()=>{if(!$('rfTray').hidden)rfMenu(true)});
 say.addEventListener('input',()=>{rfFit();rfScrollEnd()});
 say.addEventListener('focus',()=>{rfMenu(true);rfScrollEnd()});
 rfSetMode(false);rfViewport();
 window.visualViewport?.addEventListener('resize',rfViewport);
 window.visualViewport?.addEventListener('scroll',rfViewport);
 if(typeof ResizeObserver!=='undefined'){
  rfResize=new ResizeObserver(()=>rfScrollEnd());
  for(const node of [$('rfTurns'),$('rfWait'),$('rfPluginTop'),$('rfPluginBottom'),$('rfActions'),sc])rfResize.observe(node)
 }
}

function rfUpdateTurns(ctx,page,refresh=false){
 const s=ctx.s,st=rfState,root=$('rfTurns'),n=s.history.length;
 let anchor=root.firstElementChild;
 const visible=new Set(),styles=hasRxRules();
 const rows=rfShown(s,page.start,page.end);
 if(n)root.querySelector?.('.rf-empty')?.remove();
 for(const {idx,r,offset} of rows){
  visible.add(idx);
  // Keep recent embedded pages live. Older media is explicitly opened on demand.
  const open=idx>=n-2||st.show.has(idx),original=s.history[idx];
  const old=st.memo.get(idx);
  const reuse=old&&old.original===original&&(!styles||old.depth===offset)&&old.open===open&&!refresh;
  let node=old?.node;
  if(!node){
   node=document.createElement('article');node.dataset.turn=String(idx);node.className='rf-turn';
   if(root.insertBefore)root.insertBefore(node,anchor||null);else root.append(node)
  }
  if(!reuse){
   node.innerHTML=rfRenderTurn(ctx,idx,r,offset,open);
   st.memo.set(idx,{original,node,depth:offset,open})
  }
  anchor=node.nextElementSibling
 }
 for(const [idx,entry] of st.memo)if(!visible.has(idx)){entry.node.remove();st.memo.delete(idx);st.show.delete(idx)}
 $('rfPrevious').innerHTML=page.start?btn('rfOlder','查看更早的消息','rf-page',page.start,'up'):'';
 $('rfNewer').innerHTML=page.end<n?btn('rfNewer','查看后续消息','rf-page',page.end,'down'):'';
 st.end=page.end;st.start=page.start;st.count=n;
 if(!n)root.innerHTML='<p class="rf-note rf-empty">说句话，或描述你的第一个动作。</p>';

}
function rfBusy(ctx,job){
 const panel=$('rfWait');
 if(!job){panel.replaceChildren();return}
 const s=ctx.s;
 const input=scriptDisplay(s,receiveInput(s,job.input||'').input,'user');
 const question=rfParts(ctx,input,-2).map(x=>rfTalk(ctx,x,'')).join('');
 let status='<div id="pending" role="status">正在输入…</div>';
 if(failed&&!activeJob){
  const feedback=failed.plans.map(p=>{
   const scope=scriptScope(s,p.key==='joint'?s.ids.map(char):[char(p.key)],job.input);
   const reply=failed.done.get(p.key)?.text;
   const safe=reply&&hasRxRules()?regexText(reply,'assistant','receive',{...scope,depth:0}):reply;
   const view=scriptDisplay(s,safe,'assistant',0,p.name,scope);
   return '<p>'+esc(p.name)+'　'+esc(view||failed.errs.get(p.key)||(reply?'内容已隐藏':'已停止'))+'</p>'
  }).join('');
  status='<div class="rf-error"><b>本轮尚未保存 · 已完成 '+failed.done.size+' / '+failed.plans.length+'</b>'+feedback+
   '<div class="rf-retry">'+btn('resetTurn','返回编辑','')+btn('api','调整接口','')+btn('retry','重试失败角色','')+'</div></div>'
 }
 panel.innerHTML=question+status
}
function rfStream(job,plans,holdRaw){
 if(rfStreamTimer||activeJob!==job)return;
 const paint=()=>{
  rfStreamTimer=0;if(activeJob!==job)return;
  const el=$('pending');if(!el)return;
  rfNextStream=Date.now()+74;
  const text=plans.map(p=>{
   const err=job.errs.get(p.key),done=job.done.has(p.key);
   const partial=job.done.get(p.key)?.text||job.parts.get(p.key)||'';
   const content=partial.length>360?'…'+partial.slice(-360):partial;
   const msg=err||(holdRaw||/<(?:script|style|html|div|!doctype)\b|```/i.test(content)?(done?'已收到回复':'正在整理回复…'):(content||'正在输入…'));
   return (plans.length>1?p.name+'　':'')+msg
  }).join('\n');
  if(el.textContent!==text){el.textContent=text;rfScrollEnd()}
 };
 if(Date.now()>=rfNextStream)paint();
 else rfStreamTimer=setTimeout(paint,rfNextStream-Date.now())
}
function drawScene(page=null){
 const s=playing;if(!s)return;
 const fresh=rfState?.s!==s;
 if(fresh)rfInit(s);
 const st=rfState,ctx=rfContext(s),job=activeJob||failed,w=djCatWorld(s);
 const n=s.history.length,prev=st.count,growth=n>prev;
 const started=!!job&&!st.job;
 const reviewing=!fresh&&st.end<prev&&!started&&n>=prev;
 const range=page?.end!=null?page:reviewing?{start:st.start,end:st.end}:rfPage(n);
 const isLast=range.end===n;
 const label=w.name;
 $('rfName').textContent=label;
 $('rfPlace').textContent=(w.place||'初入此境')+' · 第 '+Math.max(1,n)+' 幕';
 const theme=ctx.theme?.id||'',changed=theme!==st.theme||st.frontOff!==lib.frontOff||st.trust!==frontTrust;
 const scene=$('scene');scene.classList.toggle('rf-custom',!!s.chatBackground);
 if(started||(!fresh&&growth&&!st.job)){
  $('say').value='';rfSetMode(false);rfFit();rfMenu(true)
 }
 if(started||fresh||st.job!==job)rfBusy(ctx,job);
 st.job=job;st.theme=theme;st.frontOff=lib.frontOff;st.trust=frontTrust;
 if(!job){clearTimeout(rfStreamTimer);rfStreamTimer=0;rfNextStream=0}
 const refresh=changed||(!frontPaused&&!job&&!page&&!growth&&prev===n);
 // Chat plugin frames are reconciled by identity, outside the turn renderer.
 if(!job||fresh||page||n!==prev||!isLast||changed||st.end!==n)rfUpdateTurns(ctx,range,refresh);
 $('rfWait').hidden=!isLast;
 $('rfCompose').hidden=!!failed&&!activeJob;
 $('rfSend').hidden=!!activeJob;$('rfStop').hidden=!activeJob;
 $('say').disabled=!!activeJob;$('rfMode').disabled=!!activeJob;$('rfPlus').disabled=!!activeJob;
 const r=s.history.at(-1);
 $('rfChoices').innerHTML=!job&&lib.prefs.choices&&r?.choices?.length?r.choices.map((label,i)=>btn('choose',label,'rf-choice',i)).join(''):'';
 if(fresh)rfAutoPins(s);
 if(!job||page||fresh)mountFrames(scene);
 if(page?.older){
  st.follow=false;$('rfTail').hidden=false;
  const sc=$('rfFeed');sc.scrollTop=Math.max(0,sc.scrollHeight-sc.clientHeight)
 }else if(page&&!isLast){
  st.follow=false;$('rfTail').hidden=false;$('rfFeed').scrollTop=0
 }else rfScrollEnd(fresh||started||!!page?.latest||growth&&!s.live)
}
async function rfSend(){
 const field=$('say'),raw=field.value.trim();if(!raw)return toast('请输入一句话或一个动作');
 const action=$('rfMode')?.getAttribute('aria-pressed')==='true';
 const phrase=action&&!/^(?:（[\s\S]*）|\([\s\S]*\)|\*[\s\S]*\*)$/.test(raw)?'（'+raw+'）':raw;
 if(phrase.length>16000)return toast('请缩短消息');
 return frontSubmit(phrase)
}
function rfAct(go,id){
 const s=playing,st=rfState;if(!st||!s)return;
 const n=s.history.length;
 if(go==='rfLatest')return st.end!==n?drawScene({...rfPage(n),latest:true}):rfScrollEnd(true);
 if(go==='rfOlder'&&st.start>0)return drawScene({...rfPage(n,st.start),older:true});
 if(go==='rfNewer'&&st.end<n)return drawScene({start:st.end,end:Math.min(st.end+rfLimit,n)});
 if(go==='rfOpen'){
  const i=Number(id);if(st.memo.has(i)){st.show.add(i);st.memo.get(i).node.innerHTML=rfRenderTurn(rfContext(s),i,rfShown(s,i,i+1)[0].r,0,true);st.memo.get(i).open=true;mountFrames(st.memo.get(i).node)}
  return
 }
 if(go==='rfOptions')return rfOptions();
 if(go==='rfTray')return rfMenu();
 if(go==='rfMode'){
  rfSetMode($('rfMode').getAttribute('aria-pressed')!=='true');$('say').focus();return
 }
 if(go==='rfTool'&&rfToolButtons().some(row=>row[0]===id)){
  close();rfMenu(true);return invoke(id,'')
 }
 if(go==='rfLog')return log(Number(id))
}

