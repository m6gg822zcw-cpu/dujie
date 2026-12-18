// Host-only state. Never infer remembered rights from a plugin manifest.
function rfPermissionList(p){
 const state=p?.rfPermissions;
 if(!p?.rfInstall||state?.install!==p.rfInstall||state.id!==p.id||!Array.isArray(state.entries))return [];
 return state.entries.filter(e=>typeof e?.key==='string'&&typeof e.label==='string').map(({key,label})=>({key,label}))
}
function rfPermissionForget(p){
 if(!p)return;
 delete p.rfPermissions;
 if(typeof frontPool!=='undefined')for(const c of frontPool.values())if(c.p===p)c.grants?.clear()
}
function rfPermissionRevoke(p,key){
 const entries=key?rfPermissionList(p).filter(e=>e.key!==key):[];
 rfPermissionForget(p);
 if(entries.length)p.rfPermissions={id:p.id,install:p.rfInstall,entries};
 persist()
}
function rfPermissionStore(p,{key,label}){
 const entries=rfPermissionList(p).filter(e=>e.key!==key);
 entries.push({key,label});
 p.rfPermissions={id:p.id,install:p.rfInstall,entries};
 persist()
}

// Both consent prompts and interactive file sheets use a single FIFO. Snapshot
// the frame ticket because frontReload reuses the same context object.
const rfPermissionJobs=[];
let rfPermissionCurrent=null;
function rfPermissionQueue(c,work){
 return new Promise((resolve,reject)=>{
  frontGuard(c);
  const ticket=c.ticket,plugin=c.p,install=plugin?.rfInstall;
  const job={c,work,resolve,reject,check(){
   frontGuard(c);
   if(ticket!==c.ticket||plugin!==c.p||install!==plugin?.rfInstall||job.closed)throw Error('当前页面已关闭')
  }};
  job.close=()=>{
   for(let i=rfPermissionJobs.length-1;i>=0;i--){
    const item=rfPermissionJobs[i];
    if(item.c===c){rfPermissionJobs.splice(i,1);item.reject(Error('当前页面已关闭'))}
   }
   if(rfPermissionCurrent?.c===c){
    rfPermissionCurrent.closed=true;
    rfPermissionCurrent.cancel?.()
   }
   if(c.cancelPermit===job.close)c.cancelPermit=null
  };
  rfPermissionJobs.push(job);
  if(!c.cancelPermit)c.cancelPermit=job.close;
  rfPermissionPump()
 })
}
async function rfPermissionPump(){
 if(rfPermissionCurrent||!rfPermissionJobs.length)return;
 const job=rfPermissionCurrent=rfPermissionJobs.shift(),c=job.c;
 c.cancelPermit=job.close;
 try{
  job.check();
  const value=await job.work(job);
  job.check();
  job.resolve(value)
 }catch(e){job.reject(e)}
 finally{
  rfPermissionCurrent=null;
  if(c.cancelPermit===job.close)c.cancelPermit=null;
  const next=rfPermissionJobs.find(j=>j.c===c);
  if(next&&!c.cancelPermit)c.cancelPermit=next.close;
  rfPermissionPump()
 }
}

function rfPermissionScope(c,title,detail,s){
 const op=s?.op;
 const network='可能向外部服务发送私人内容。';
 const cost=network+' 调用服务可能产生费用。';
 const edit='此操作将修改本地数据，删除的内容可能无法恢复。';
 const scope=(id,label,notice='',extra='')=>({id,label,notice,extra});
 const endpoint=url=>{
  const u=new URL(url);
  if(!/^https?:$/.test(u.protocol)||u.username||u.password)throw Error('无效的服务地址');
  return u
 };
 // Exact endpoint is hashed only. Store neither paths, query values, private
 // resource names, model identifiers, request headers nor message contents.
 const profile=p=>{
  const u=endpoint(p.url);
  return [u.href,p.provider||'openai',p.model||'']
 };
 if(op==='grant'){
  const key=s.key;
  const name=key.startsWith('permission-')?'使用插件权限 · '+(typeof plugPermNames!=='undefined'&&plugPermNames[key.slice(11)]||key.slice(11)):title;
  return scope(['grant',key],name,'授权后，此页面可在运行期间重复使用这项权限。')
 }
 if(op==='send'){
  if(!c.s?.live)return scope(['send','local'],'推进本地剧情',edit);
  const api=lib.api;
  const ids=api.multi?c.s.ids.map(id=>api.map[id]??0):[api.main];
  if(!ids.length)return null;
  const profiles=[...new Set(ids)].map(i=>profile(api.profiles[i]));
  return scope(['send',profiles],'发送给当前模型 · '+profiles.map(p=>endpoint(p[0]).origin).join('、'),cost,
   profiles.map(([url,provider,model])=>endpoint(url).origin+' · '+provider+' · '+model).join('\n'))
 }
 if(['model','image','decision','embedding'].includes(op)){
  const [url,provider,model]=profile(s);
  const label={model:'调用模型',image:'图像生成',decision:'决策服务',embedding:'向量服务'}[op];
  return scope([op,url,provider,model,!!s.tools],label+' · '+endpoint(url).origin+(s.tools?' · 含工具':''),cost+(s.tools?' 本次可使用工具。':''),endpoint(url).origin+' · '+(model||'默认模型'))
 }
 if(op==='mcp'){
  const u=endpoint(s.url);
  const operation=String(s.method);
  const relay=!!s.relay;
  if(!['tools/list','resources/list','prompts/list','tools/call','resources/read','prompts/get'].includes(operation))return null;
  return scope(['mcp',u.href,operation,s.tool||'',s.resource||'',relay],'MCP · '+operation+' · '+u.origin,
   network+' 工具可能读写远端数据。'+(relay?'结果将发回聊天模型。':''),String(s.tool||s.resource||''))
 }
 if(op==='vector'){
  const name={upsert:'写入向量',upsertText:'写入文本',remove:'移除记录',drop:'删除集合',rebuild:'重建集合'}[s.method];
  return scope(['vector',s.area,s.method],(s.area==='chat'?'当前聊天':'全局')+'向量集合 · '+name,edit)
 }
 if(op?.startsWith('message.')){
  const name={append:'追加消息',update:'修改消息',delete:'删除消息','variant.create':'新增消息版本','variant.update':'修改消息版本','variant.delete':'删除消息版本','variant.select':'选择消息版本'}[op.slice(8)];
  return name?scope(['message',op],name,edit):null
 }
 if(op?.startsWith('regex.'))return scope(['regex',op,s.area],title.replace('？','')+' · '+(s.area==='global'?'全局':'局部'),edit+' 规则可执行脚本和改变模型请求。');
 if(op==='network'){
  const origin=endpoint(s.url).origin;
  return scope(['network',title,s.method,origin],s.method+' '+origin,network+' 记住后适用于该站点此方法的所有路径。')
 }
 if(title==='允许插件发送网络请求？'||['使用系统浏览器打开？','从网络导入资源？','下载外部资源？'].includes(title)){
  const first=String(detail).split('\n',1)[0];
  const parts=title==='允许插件发送网络请求？'?first.match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (.+)$/):[null,'GET',first];
  if(!parts)return null;
  const origin=endpoint(parts[2]).origin;
  return scope(['network',title,parts[1],origin],title.replace('？','')+' · '+parts[1]+' '+origin,network+' 记住后适用于该站点此方法的所有路径。')
 }
 const action=title.replace(/^追加 \d+ 条长期记忆$/,'追加长期记忆');
 if(/^(?:新建|导入|更新|删除|复制|切换)(?:角色卡|用户身份|预设|世界书|对话|对话和关联存档)？$/.test(action)||
    /^允许(?:新建|导入|修改|删除)正则组？$/.test(action)||
    ['追加长期记忆','更新长期记忆','导入主题资源？','重命名主题资源？','删除主题资源？','创建主题？','导入主题？','更新共享主题？','删除主题及资源？'].includes(action))
  return scope(['edit',action],action.replace('？',''),edit);
 return null
}
async function rfPermissionKey(p,scope){
 if(!p?.id||!p.rfInstall||!scope||!globalThis.crypto?.subtle)return null;
 const text=JSON.stringify(['rf1',p.id,p.rfInstall,scope.id]);
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
 const key=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
 return {key,label:scope.label+' · '+key.slice(0,6)}
}
function frontConfirm(c,title,detail,scope){
 return rfPermissionQueue(c,async job=>{
  let info=null,entry=null;
  try{
   info=rfPermissionScope(c,title,detail,scope);
   entry=await rfPermissionKey(c.p,info)
  }catch(_){/* A missing or invalid scope is always one-time only. */}
  job.check();
  if(entry&&rfPermissionList(c.p).some(e=>e.key===entry.key))return true;
  const page=scope?.op==='grant';
  const panel=document.createElement('dialog');
  panel.className='frontPermit';
  const add=(tag,value,parent=panel,cls='')=>{
   const el=document.createElement(tag);
   el.className=cls;el.textContent=value;parent.appendChild(el);return el
  };
  add('h3',title);
  add('p',(c.p?.name||c.title||'聊天前端')+' 请求授权。'+(info?.notice||'请核对来源及内容。'));
  const text=String(detail||'');
  add('pre',[info?.extra,text].filter(Boolean).join('\n\n'));
  if(entry)add('p','记住范围为「'+entry.label+'」，适用于此插件在所有聊天中的同类操作。可在插件详情撤销，重新安装后失效。');
  const bar=add('div','',panel,'actionbar');
  const deny=add('button','拒绝',bar,'pill');
  const once=add('button',page?'允许本页':'允许一次',bar,'pill gold');
  const remember=entry&&add('button','允许并不再询问',bar,'pill');
  panel.onkeydown=e=>e.stopPropagation();
  return new Promise((resolve,reject)=>{
   let finished=false;
   function finish(yes,save=false,err=null){
    if(finished)return;
    finished=true;job.cancel=null;
    if(frontDialog===panel)frontDialog=null;
    if(panel.open)panel.close();
    panel.remove();
    if(!yes)return reject(err||Error('用户已拒绝'));
    try{
     job.check();
     if(save&&entry)rfPermissionStore(c.p,entry);
     resolve(true)
    }catch(e){reject(e)}
   }
   job.cancel=()=>finish(false,false,Error('当前页面已关闭'));
   panel.oncancel=e=>{e.preventDefault();finish(false)};
   panel.onclose=()=>finish(false);
   deny.onclick=()=>finish(false);once.onclick=()=>finish(true);
   if(remember)remember.onclick=()=>finish(true,true);
   try{
    frontDialog=panel;document.body.appendChild(panel);panel.showModal();deny.focus()
   }catch(e){finish(false,false,e)}
  })
 })
}
async function frontRequire(c,key,label){
 frontGuard(c);
 const grants=c.grants??=new Set(),waits=c.waits??=Object.create(null);
 if(grants.has(key))return;
 if(waits[key])return waits[key];
 return waits[key]=frontConfirm(c,label,'仅允许本页时，关闭或重新加载后需再次授权。',{op:'grant',key}).then(()=>{
  frontGuard(c);
  if(grants!==c.grants)throw Error('当前页面已关闭');
  grants.add(key)
 }).finally(()=>delete waits[key])
}
