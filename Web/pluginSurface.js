// Embedded plugin pages may render in normal flow, have nothing to show yet,
// or be a fixed-position launcher and sheet. Measure inside the opaque document.
// Never move its iframe when the mode changes: WebKit would reload its contents.
function rfPageSurface(boot,post){
 'use strict';
 const studio=boot.plugin?.id==='dev.tavo.zhihuiji'&&boot.plugin.version==='0.12.1';
 let tick=0,previous='',present=false,observing=false,mirror;
 const root=document.documentElement;
 function request(){if(!tick)tick=setTimeout(measure,16)}
 function measure(){
  tick=0;
  const body=document.body;if(!body)return;
  if(present&&studio){
   const toggle=body.querySelector('#zhj-root [data-action="toggle-panel"]');
   if(toggle){
    present=false;
    if(toggle.getAttribute('aria-expanded')!=='true'&&body.querySelector('#zhj-root .zhj-panel:not([hidden])')==null){
     toggle.click();request();return
    }
   }
  }
  const rect=body.getBoundingClientRect(),margin=parseFloat(getComputedStyle(body).marginBottom)||0;
  let height=Math.max(0,Math.ceil(rect.bottom+margin)),fixed=[],limit=120;
  // Skip whole hidden/scrolling subtrees. An open sheet may contain thousands
  // of nodes; its descendants need not be inspected for every input event.
  function visit(parent,depth){
   for(let el=parent.firstElementChild;el&&limit>0;el=el.nextElementSibling){
    if(el.hidden||/^(?:SCRIPT|STYLE|LINK|TEMPLATE|NOSCRIPT|META)$/.test(el.tagName))continue;
    limit--;
    const style=getComputedStyle(el);
    if(style.display==='none'||style.visibility==='hidden')continue;
    if(style.position==='fixed'||el.matches('dialog[open],[aria-modal="true"]')){
     const b=el.getBoundingClientRect();
     if(b.width>1&&b.height>1&&style.opacity!=='0')fixed.push(b);
    }else if(depth<4&&el.childElementCount)visit(el,depth+1)
   }
  }
  visit(body,0);
  let kind=height>0?'inline':'empty',bounds=null;
  if(fixed.length){
   const left=Math.min(...fixed.map(x=>x.left)),right=Math.max(...fixed.map(x=>x.right));
   const top=Math.min(...fixed.map(x=>x.top)),bottom=Math.max(...fixed.map(x=>x.bottom));
   const large=fixed.some(x=>x.width>=Math.min(195,innerWidth*.62)||x.height>130);
   if(large||height>2||right-left>195||bottom-top>144)kind='panel';
   else{
    kind='float';
    bounds=[Math.floor(top),Math.floor(innerWidth-right),Math.floor(innerHeight-bottom),Math.floor(left)]
   }
  }
  // Ignore the viewport itself in the empty document. Only ordinary flow
  // requests a height in the transcript.
  const surface={kind,bounds,height:kind==='inline'?height:0};
  const stamp=JSON.stringify(surface);
  if(stamp!==previous){previous=stamp;post({surface})}
 }
 function watch(){
  if(observing||!document.body)return;
  observing=true;
  new MutationObserver(request).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','hidden','style','open','aria-expanded','aria-hidden']});
  if(self.ResizeObserver)new ResizeObserver(request).observe(document.body);
  request()
 }
 addEventListener('resize',request);
 addEventListener('load',request);
 document.addEventListener('load',request,true);
 document.addEventListener('DOMContentLoaded',watch);
 document.addEventListener('transitionend',request,true);
 document.addEventListener('animationend',request,true);
 return {
  present(){present=true;request()},
  message(value){
   // Supply the already-authorized, current, non-hidden reply to plugins which
   // locate inserted media via the message's text. Never interpret it as HTML.
   if(!studio||boot.fragmentId!=='inline-media'||!value||value.id!==boot.messageId||value.role!=='assistant'||value.hidden)return;
   const anchor=document.querySelector('[data-ruanfan-media-anchor]');if(!anchor)return;
   if(!mirror?.isConnected){
    const host=anchor.parentElement;
    host.dataset.messageId=String(value.id);
    host.classList.add('tavo-character-bubble','tavo-message-content');
    mirror=document.createElement('div');mirror.setAttribute('aria-hidden','true');
    mirror.style.cssText='font-size:0;line-height:0;overflow:hidden;height:0;margin:0;padding:0;pointer-events:none;user-select:none';
    host.prepend(mirror)
   }
   if(mirror.textContent!==value.content)mirror.textContent=value.content||''
  }
 }
}
// Compatibility for the studio build which treats a short, manually selected
// line as an empty reply. Do not alter automatic generation or the stored file.
function rfPanelSource(p,name,source){
 if(p?.id!=='dev.tavo.zhihuiji'||p.version!=='0.12.1'||name!=='panel.js')return source;
 const guard='if (anchorTextKey(body).length < 24) {';
 const method=source.indexOf('async autoIllustrateMessage(message, { manual = false');
 const at=source.indexOf(guard,method);
 if(method<0||at<method||at-method>900||!source.slice(at,at+145).includes('runtime.autoReadEmpty'))return source;
 return source.slice(0,at)+guard.replace('< 24','< (manual ? 1 : 24)')+source.slice(at+guard.length)
}
function rfShowPlugin(c){
 if(!c||c.dead)return;
 if(!c.ready){c.presentOnReady=true;return}
 c.presentOnReady=false;
 c.port?.postMessage({present:true});
 if(c.box?.dataset.rfSurface==='inline')c.box.scrollIntoView?.({block:'nearest'})
}
function rfSetSurface(c,surface){
 if(!c.p||c.runtime||!c.box||!c.frame||!surface||!['inline','empty','panel','float'].includes(surface.kind))return;
 const box=c.box,frame=c.frame,prior=box.dataset.rfSurface;
 const {kind,bounds}=surface;
 if(kind==='float'&&(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite)))return;
 if(kind==='inline'&&!Number.isFinite(surface.height))return;
 const clip=kind==='float'?'inset('+bounds.map(x=>Math.max(0,Math.round(x)-3)+'px').join(' ')+')':'none';
 const height=kind==='inline'?Math.min(8192,Math.max(1,Math.ceil(surface.height)))+'px':'';
 if(frame.style.clipPath!==clip){frame.style.clipPath=clip;frame.style.webkitClipPath=clip}
 if(frame.style.height!==height)frame.style.height=height;
 if(kind!==prior){
  box.dataset.rfSurface=kind;
  if(prior==='panel'&&['float','empty'].includes(kind)&&!c.fragment&&box.closest('#dialog')){close();return}
  if(kind==='panel')$('say')?.blur?.();
  if(c.fragment&&kind==='empty'&&c.away)rfSuspendSoon(c);
  c.port?.postMessage({layout:kind})
 }
}
// Offscreen message attachments are initialized only near the reading position.
// Dormant empty anchors are discarded, never active sheets or rendered media.
let rfAttachmentObserver;
function rfWatchAttachment(c){
 if(!c.fragment||c.mid==null||typeof IntersectionObserver==='undefined')return false;
 if(!rfAttachmentObserver)rfAttachmentObserver=new IntersectionObserver(entries=>{
  for(const entry of entries){
   const c=frontPool.get(entry.target.dataset.front);
   if(!c||c.dead||c.box!==entry.target)continue;
   c.away=!entry.isIntersecting;
   if(c.away)rfSuspendSoon(c);
   else{
    clearTimeout(c.suspendTimer);c.suspendTimer=null;
    if(!c.frame)try{frontReload(c)}catch(e){rfMountFault(c,e.message)}
   }
  }
 },{rootMargin:'160px 0px'});
 rfAttachmentObserver.observe(c.box);
 return !c.latest
}
function rfSuspendSoon(c){
 if(c.suspendTimer||!c.frame||!c.ready||c.mid==null||c.box?.dataset.rfSurface!=='empty')return;
 c.suspendTimer=setTimeout(()=>{
  c.suspendTimer=null;
  if(!c.away||c.dead||c.cancelPermit||c.abort||!c.frame||c.box.dataset.rfSurface!=='empty')return;
  const frame=c.frame;
  frontDispose(c);frame.remove();
  Object.assign(c,{dead:false,ready:false,frame:null,port:null,ticket:null});
  frontPool.set(c.id,c);rfAttachmentObserver?.observe(c.box)
 },1200)
}
function rfObserveRemoval(records){
 // Changes to text, streamed tokens and attributes cannot detach frames.
 if(frontPool.size&&records.some(r=>Array.prototype.some.call(r.removedNodes,n=>n.nodeType===1)))frontSweep()
}
