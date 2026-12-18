// Host-side lifetime and grants belong to an installation, not a package name.
function rfRestorePlugins(){
 for(const p of plugPackages())if(!p.rfInstall){
  p.rfInstall=frontNonce();p.rfAuto=false;rfPermissionForget(p)
 }
}
function rfPluginSettings(p){
 const list=rfPermissionList(p);
 const rows=list.map(({key,label})=>'<div class="row"><span>'+esc(label)+'</span>'+btn('plugRevoke','撤销','link',JSON.stringify([p.id,key]))+'</div>').join('');
 return '<section class="rf-grants"><div class="row"><span>进入聊天自动挂载</span>'+
  (p.rfAuto?btn('plugAutoOff','已开启 · 关闭','link',p.id):p.enabled?btn('plugAutoOn','开启','link',p.id):'<small>启用插件后可选</small>')+
  '</div><details class="advanced"><summary>已记住的权限（'+list.length+'）</summary>'+
  (rows?rows+btn('plugRevoke','全部撤销','link',JSON.stringify([p.id,null])):'<p class="hint">需要授权时，可选择「允许并不再询问」。</p>')+
  '</details></section>'
}
function rfRevokeGrant(id){
 const [pid,key]=JSON.parse(id),p=plugById(pid);
 if(!p)return pluginPanel();
 rfPermissionRevoke(p,key);
 plugInfo(pid);toast('已撤销，下次使用会重新询问')
}
function rfSetAuto(id,on){
 const p=plugById(id);
 if(!p||on&&!p.enabled)return;
 p.rfAuto=on;persist();
 if(on&&frontSession())rfMountPlugin(p,frontSession());
 plugInfo(id);toast(on?'以后进入聊天会自动挂载':'已关闭自动挂载')
}
function rfAutoPins(s){
 for(const p of plugPackages())if(p.enabled&&p.rfAuto)rfMountPlugin(p,s,true)
}
function rfMountPlugin(p,s,quiet=false){
 if(!s||s!==frontSession()||!p?.enabled||frontRunning.has(p.id))return;
 const host=document.createElement('div');host.hidden=true;host.setAttribute('aria-hidden','true');
 host.innerHTML=frontFrame('',{s},{kind:'plugin',p,runtime:true,host,mid:null,basePath:p.entryPaths?.[0]||'',quiet});
 document.body.append(host);
 const c=frontPool.get(host.firstElementChild.dataset.front);
 frontRunning.set(p.id,c);frontMount(host);
 if(!quiet&&!c.fault)toast('正在加载 · '+p.name)
}
function rfMountNotice(s){
 const out=$('rfPluginState');if(!out||!s||s!==frontSession())return;
 const failed=new Map();
 for(const c of frontPool.values())if(c.s===s&&c.p&&!c.dead&&(c.runtime||c.fragment)&&c.fault&&!failed.has(c.p.id))failed.set(c.p.id,c);
 const html=[...failed.values()].map(c=>'<div class="rf-fault"><span>'+esc(c.p.name)+' · '+esc(c.fault)+'</span>'+
  btn('frontRetryPlugin','重试','',c.p.id)+btn('frontPin','停止','',c.p.id)+'</div>').join('');
 if(out.innerHTML!==html)out.innerHTML=html
}
function rfMountFault(c,message){
 if(c.dead)return;
 c.fault=String(message||'脚本加载失败').slice(0,200);frontStatus(c,c.fault,true);
 if(c.p&&(c.runtime||c.fragment))rfMountNotice(c.s)
}
function rfRetryPlugin(id){
 const s=frontSession(),p=plugById(id);
 if(!p?.enabled||!s||!frontRunning.has(id))return;
 pluginStop(id);rfMountPlugin(p,s)
}
// Keep early messages until the receiving page has installed its handlers.
// Startup traffic is bounded by count and aggregate serialized size.
function rfRelayPush(c,event){
 const size=JSON.stringify(event).length;
 if(size>512000)return;
 const queue=c.early??=[];
 while(queue.length&&(queue.length>=40||c.earlySize+size>512000))c.earlySize-=queue.shift().size;
 queue.push({size,event});c.earlySize=(c.earlySize||0)+size
}
function rfRelay(c,event){
 let delivered=false;
 for(const target of frontPool.values()){
  if(target===c||target.dead||target.p!==c.p||target.s!==c.s||!(target.runtime||target.fragment&&target.mid==null))continue;
  delivered=true;
  if(target.ready)frontEmit(target,'relay',event);else rfRelayPush(target,event)
 }
 if(!delivered&&c.runtime&&!c.slotsReady)rfRelayPush(c,event)
}
function rfFlushRelay(c){
 const queued=c.early||[];c.early=[];c.earlySize=0;
 for(const {event} of queued){
  if(c.runtime)rfRelay(c,event);else frontEmit(c,'relay',event)
 }
}
function rfPluginReady(c){
 if(c.runtime){
  if(!c.quiet&&!c.fault)toast('已挂载 · '+c.p.name);
  if(c.s===frontSession())mountFrames($('scene'));
  if(c.nextAction){frontEmit(c,'action',c.nextAction);c.nextAction=null}
 }else if(c.fragment)rfFlushRelay(c);
 if(c.fault)rfMountNotice(c.s)
}
function rfCleanSlot(c){
 const el=c.box?.closest?.('.front-inline');frontDispose(c);el?.remove()
}
function frontSceneSlots(s){
 if(!s||!$('rfFeed'))return;
 const current=rfState?.end===s.history.length;
 const actions=$('rfActions');
 if(actions){
  const html=current&&s.history.length&&!activeJob&&!failed?pluginShortcuts('character','lastMessageActions'):'';
  if(actions._html!==html){actions.innerHTML=html;actions._html=html}
 }
 const existing=new Map();
 for(const c of [...frontPool.values()])if(c.s===s&&c.slotKey){
  if(!c.box?.isConnected)frontDispose(c);else existing.set(c.slotKey,c)
 }
 if(lib.frontOff){for(const c of existing.values())rfCleanSlot(c);rfMountNotice(s);return}
 let rows;
 const wanted=new Set();
 const script=$('rfFeed');
 for(const runtime of frontHooks(s)){
  if(!runtime.ready)continue;
  const p=runtime.p;
  for(const item of pluginActions(p)){
   if(item.kind!=='htmlFragments')continue;
   const [where,qs]=item.mount.split('?'),opts=new URLSearchParams(qs||'');
   const path=String(item.src).replace(/^\.?\//,'').replace('plugins/'+p.id+'/','');
   const content=Object.hasOwn(p.files,path)&&p.files[path];
   if(!content){rfMountFault(runtime,'找不到插件页面 · '+path);continue}
   function insert(target,position,m){
    if(!target)return;
    const mid=m?.id??null,slotKey=JSON.stringify([p.id,item.id,item.mount,path,mid]);
    if(wanted.has(slotKey))return;
    wanted.add(slotKey);
    const prev=existing.get(slotKey);existing.delete(slotKey);
    if(prev&&prev.p===p&&prev.src===content)return;
    if(prev)rfCleanSlot(prev);
    const code=frontFrame(content,{s,roundIndex:m?.roundIndex},{kind:'plugin',p,basePath:path,mid,latest:m?.roundIndex===s.history.length-1,slotKey,fragment:true,fragmentId:item.id,title:p.name});
    const at='<div class="front-inline">'+code+'</div>';
    target.insertAdjacentHTML(position,at)
   }
   if(/^\/chat(?:\/(?:head|body)\/(?:start|end))?$/.test(where)){
    insert($(where.endsWith('/start')?'rfPluginTop':'rfPluginBottom'),'beforeend');continue
   }
   if(!/^\/messages\/(start|end)$/.test(where))continue;
   const start=where.endsWith('/start'),role=opts.get('role'),position=opts.get('position');
   rows??=rfRowsIn(s,rfState.start,rfState.end).filter(m=>!m.hidden);
   const matching=rows.filter(m=>!role||role==='any'||role===m.role||role==='character'&&m.role==='assistant');
   let selected=matching;
   const wantedRole=role==='character'?'assistant':role==='any'?null:role;
   if(position==='last'){
    const last=rfLastRow(s,wantedRole);
    selected=last?[last]:[]
   }else if(position==='first'){
    selected=[];
    for(let i=0;i<rfState.end;i++){
     const row=rfRowsIn(s,i,i+1).find(m=>!m.hidden&&(!wantedRole||m.role===wantedRole));
     if(row){selected=[row];break}
    }
   }
   for(const m of selected){
    const i=m.roundIndex;
    if(!rfState?.memo.has(i))continue;
    const turn=script.querySelector('[data-turn="'+i+'"]');if(!turn)continue;
    const top=turn.querySelector('.userline'),user=m.role==='user';
    const targets=turn.querySelectorAll('[data-message-row="'+m.wireIndex+'"]');
    const target=user?top:targets[start?0:targets.length-1];
    if(user&&!target)continue;
    if(target)insert(target,start?'beforebegin':'afterend',m);
    else if(start&&top)insert(top,'afterend',m);
    else insert(turn,start?'afterbegin':'beforeend',m)
   }
  }
  runtime.slotsReady=true;rfFlushRelay(runtime)
 }
 for(const c of existing.values())rfCleanSlot(c);
 rfMountNotice(s)
}

