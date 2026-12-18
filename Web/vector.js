
// The sandbox receives only these functions. Collection handles never expose host state.
function setupDJVector(sdk,rpc){
 'use strict';
 const call=async (method,args)=>{
  try{return await rpc(method,args)}
  catch(error){
   const msg=String(error?.message||error),match=/^(invalid_arguments|embedding_space_mismatch|resource_not_found|timeout|permission_denied|internal_error|resource_conflict)\b/.exec(msg);
   if(match&&!error?.code){const e=new Error(msg);e.code=match[1];throw e}throw error
  }
 };
 const scope=opts=>{
  const value=opts?.scope??'chat';
  if(!['chat','global'].includes(value))throw new TypeError('invalid_arguments · 集合作用域无效');
  return value
 };
 const arr=v=>ArrayBuffer.isView(v)&&v.length!==undefined?Array.from(v):v;
 sdk.embedding=Object.freeze({
  generate:(input,options)=>call('embedding.generate',[input,options]),
  isAvailable:()=>call('embedding.isAvailable',[])
 });
 sdk.vector=Object.freeze({
  listCollections:options=>call('vector.listCollections',[scope(options)]),
  collection(name,options){
   if(typeof name!=='string'||!/^[a-z_][a-z0-9_]{0,63}$/.test(name))throw new TypeError('invalid_arguments · 集合名无效');
   const s=scope(options),run=(key,...a)=>call('vector.'+key,[s,name,...a]);
   return Object.freeze({
    info:()=>run('info'),get:id=>run('get',id),list:opts=>run('list',opts),
    upsert:(spaceId,entries)=>run('upsert',spaceId,Array.isArray(entries)?entries.map(r=>({...r,vector:arr(r?.vector)})):entries),
    upsertText:(entries,opts)=>run('upsertText',entries,opts),
    search:(spaceId,vector,opts)=>run('search',spaceId,arr(vector),opts),
    searchText:(query,opts)=>run('searchText',query,opts),rebuild:opts=>run('rebuild',opts),
    remove:ids=>run('remove',ids),drop:()=>run('drop')
   })
  }
 });
 sdk.memory=Object.freeze(Object.fromEntries(['current','update','append','getShortTermLength'].map(key=>[key,(...args)=>call('memory.'+key,args)])))
}
const djLocalSpace='dujie.charword.512.v1';
function djVecFail(message,code='invalid_arguments'){
 const e=new Error(code+' · '+message);e.code=code;throw e
}
function djVecString(text,what='文本'){
 if(typeof text!=='string'||!text.trim())djVecFail(what+'不能为空');return text
}
function djVecNumber(v,min,max=Number.MAX_SAFE_INTEGER){
 if(!Number.isSafeInteger(v)||v<min||v>max)djVecFail('数值范围无效');return v
}
function djVecList(a){
 if(!Array.isArray(a)||!a.length)djVecFail('需要非空数组');return a
}
function djVectorUnit(v,dimensions){
 if(!Array.isArray(v)||!v.length||v.length>65536||dimensions&&dimensions!==v.length||!v.every(Number.isFinite))djVecFail('向量维度或数值无效');
 const norm=Math.sqrt(v.reduce((s,x)=>s+x*x,0));
 if(!(norm>0)||!Number.isFinite(norm))djVecFail('需要非零有限向量');
 return v.map(x=>x/norm)
}
// A deterministic offline embedding space. Lower-weight single characters help
// Chinese substrings, overlapping pairs and words improve phrase recall.
function djWordVector(text){
 const out=Array(512).fill(0);
 function add(token,weight){
  let h=2166136261;
  for(const ch of token)h=Math.imul(h^ch.codePointAt(0),16777619);
  h^=h>>>16;out[h&511]+=weight
 }
 let count=0;
 for(const [t] of text.normalize('NFKC').toLowerCase().matchAll(/\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu)){
  count++;
  if(!/^\p{Script=Han}/u.test(t)){add(t,1);continue}
  let prev='';for(const ch of t){add(ch,.55);if(prev)add(prev+ch,1);prev=ch}
 }
 if(!count)add(text,1);
 return djVectorUnit(out.map(v=>Math.log1p(v)))
}
function djVectorSettings(){
 const cfg=getVec();
 if(cfg.mode==='local')return {space:djLocalSpace,local:true};
 if(cfg.mode!=='remote'||!cfg.model?.trim()||!cfg.url?.trim())return null;
 try{
  const url=DJVector.endpoint(cfg.url),model=cfg.model.trim();
  return {space:'dujie.remote.'+frontId(url+'\n'+model),url,model,local:false}
 }catch{return null}
}
function djVecConfig(){
 const cfg=djVectorSettings();
 if(!cfg)djVecFail('请先在世界书检索中启用本地向量或配置语义向量','resource_not_found');return cfg
}
function djVecDeadline(opts){
 const ms=djVecNumber(opts?.timeout??0,0);
 return ms?Math.min(Number.MAX_SAFE_INTEGER,Date.now()+ms):Infinity
}
function djVecRemaining(until){
 const remaining=until-Date.now();if(remaining<=0)djVecFail('向量处理超时','timeout');return remaining
}
async function djVectorAuthorize(c,cfg,inputs){
 if(cfg.local)return true;
 try{
  const ok=await frontConfirm(c,'发送文本到向量服务',new URL(cfg.url).host+' · '+cfg.model+' · '+inputs.length+' 条\n\n'+inputs.join('\n\n'),{op:'embedding',url:cfg.url,model:cfg.model});
  return !!ok
 }catch(e){if(c.denied||String(e?.message).includes('拒绝'))return false;throw e}
}
async function djVectorEncode(c,cfg,inputs,until){
 frontGuard(c);
 djVecRemaining(until);
 if(cfg.local){
  if(inputs.length*512>6000000)djVecFail('单次向量化数据过大，请分批操作');
  return inputs.map(t=>{djVecRemaining(until);return djWordVector(t)})
 }
 if(cfg.space!==djVectorSettings()?.space)djVecFail('向量配置已更改','resource_conflict');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),Math.min(60000,djVecRemaining(until)));
 try{
  const headers={'Content-Type':'application/json'};
  if(vectorSecret)headers.Authorization='Bearer '+vectorSecret.replace(/^Bearer\s+/i,'');
  const response=await fetch(cfg.url,{method:'POST',headers,body:JSON.stringify({input:inputs,model:cfg.model,encoding_format:'float'}),
   cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
  if(!response.ok)djVecFail('向量请求失败 · HTTP '+response.status,[401,403].includes(response.status)?'permission_denied':'internal_error');
  if(Number(response.headers?.get?.('Content-Length'))>32*1024*1024)djVecFail('向量响应过大','internal_error');
  const body=await response.json();frontGuard(c);djVecRemaining(until);
  if(!Array.isArray(body.data)||body.data.length!==inputs.length)djVecFail('向量响应数量错误','internal_error');
  let dim=0;
  const vectors=Array(inputs.length);
  for(const [j,item] of body.data.entries()){
   const index=djVecNumber(item?.index??j,0,inputs.length-1);
   if(vectors[index])djVecFail('向量索引重复','internal_error');
   djVectorUnit(item?.embedding,dim);dim=item.embedding.length;vectors[index]=item.embedding
  }
  return vectors
 }catch(e){
  if(controller.signal.aborted)djVecFail('向量处理超时','timeout');
  if(e?.code&&typeof e.code==='string')throw e;
  djVecFail('向量接口不可用，请核对配置','internal_error')
 }finally{clearTimeout(timer)}
}
function djVectorInfo(v){
 return v?{collection:v.name,count:v.rows.length,dimensions:v.dimensions,embeddingSpaceId:v.space}:null
}
function djVecPublic(row){
 if(!row)return null;
 const result={id:row.id};
 if(row.text!=null)result.text=row.text;
 if(Object.hasOwn(row,'data'))result.data=copyOf(row.data);
 return result
}
function djVectorNearest(v,unit,limit){
 const hits=[];
 for(const row of v.rows){
  if(!row.vector)continue;
  const dot=row.vector.reduce((sum,x,j)=>sum+x*unit[j],0);
  hits.push({row,distance:Math.min(2,Math.max(0,1-dot))})
 }
 return hits.sort((a,b)=>a.distance-b.distance).slice(0,limit).map(x=>({...djVecPublic(x.row),distance:x.distance}))
}
function djVectorSpace(v,id){
 djVecString(id,'向量空间 ID');
 if(v&&v.space!==id)djVecFail('向量空间不一致，请重建该集合','embedding_space_mismatch')
}
function djVecCheckCtx(c,group){
 frontGuard(c);if(!c.p)return;
 const allow={vector:['vector','embedding','memory','generate'],embedding:['embedding','vector','generate'],memory:['memory','chat','message']}[group];
 if(!allow?.some(k=>c.p.permissions?.includes(k)))djVecFail('插件未声明 '+group+' 权限','permission_denied')
}
function djVectorCommit(owner,name,current,value){
 const collections=owner.djVectors||[];
 const before=collections.find(v=>v.name===name);
 if(before!==current)djVecFail('集合已由其他页面修改，请刷新后重试','resource_conflict');
 const updated=collections.filter(v=>v.name!==name);
 if(value){
  if(value.rows.length>100000||value.rows.length*value.dimensions>6000000)djVecFail('集合过大，请拆分后写入');
  updated.push(value)
 }
 owner.djVectors=updated;
 if(owner===lib)persist();else saveRound()
}
async function djVectorRPC(c,path,args){
 const [group,op,extra]=path.split('.');
 djVecCheckCtx(c,group);
 if(extra!==undefined)djVecFail('未知接口');
 if(group==='memory')return djMemoryRPC(c,op,args[0]);
 if(group==='embedding'){
  if(op==='isAvailable')return !!djVectorSettings();
  if(op!=='generate')djVecFail('未知向量化操作');
  const cfg=djVecConfig(),raw=args[0],inputs=djVecList(typeof raw==='string'?[raw]:raw).map(t=>djVecString(t));
  const until=djVecDeadline(args[1]);
  if(!(await djVectorAuthorize(c,cfg,inputs)))return null;
  const vectors=await djVectorEncode(c,cfg,inputs,until);
  return {vectors,dimensions:vectors[0].length,embeddingSpaceId:cfg.space}
 }
 if(group!=='vector')djVecFail('未知接口');
 const [scope,name,a,b,d]=args;
 if(!['chat','global'].includes(scope))djVecFail('作用域无效');
 const owner=scope==='chat'?c.s:lib;
 if(!owner)djVecFail('请先进入聊天','resource_not_found');
 if(op!=='listCollections'&&(typeof name!=='string'||!/^[a-z_][a-z0-9_]{0,63}$/.test(name)))djVecFail('集合名无效');
 const writing=['upsert','upsertText','remove','drop','rebuild'].includes(op);
 await frontRequire(c,'vector.'+scope+(writing?'.write':'.read'),(writing?'读写':'读取')+(scope==='chat'?'当前聊天':'全局')+'向量集合');
 frontGuard(c);
 const collections=owner.djVectors||[];
 if(op==='listCollections')return collections.map(djVectorInfo);
 let v=collections.find(x=>x.name===name);
 const commit=value=>{frontGuard(c);djVectorCommit(owner,name,v,value);v=value};
 const check=async(detail)=>{
  if(!await frontConfirm(c,'修改向量集合',name+' · '+detail,{op:'vector',method:op,area:scope}))djVecFail('操作已取消','permission_denied')
 };
 if(op==='info')return djVectorInfo(v);
 if(op==='get'){const id=djVecString(a,'条目 ID');return djVecPublic(v?.rows.find(row=>row.id===id))}
 if(op==='list'){
  const limit=djVecNumber(a?.limit??50,1,100),rows=v?.rows||[];
  let from=0;
  if(a?.cursor!=null){
   const prefix=frontId(JSON.stringify([scope,c.s?.uuid&&scope==='chat'?c.s.uuid:'',name,v?.space]))+'-';
   if(typeof a.cursor!=='string'||!a.cursor.startsWith(prefix))djVecFail('分页游标无效');
   const index=rows.findIndex(r=>r.id===a.cursor.slice(prefix.length));
   if(index<0)djVecFail('分页游标已过期');from=index+1
  }
  const items=rows.slice(from,from+limit).map(djVecPublic);
  const nextCursor=from+items.length<rows.length?frontId(JSON.stringify([scope,c.s?.uuid&&scope==='chat'?c.s.uuid:'',name,v.space]))+'-'+items.at(-1).id:null;
  return {items,nextCursor}
 }
 if(op==='remove'||op==='drop'){
  const ids=op==='remove'?new Set(djVecList(a).map(x=>djVecString(x,'条目 ID'))):null;
  if(!v)return {deleted:0};
  const rows=ids?v.rows.filter(r=>!ids.has(r.id)):[],deleted=v.rows.length-rows.length;
  if(!ids||deleted){
   await check(ids?'删除 '+deleted+' 条记录':'删除集合及其中 '+deleted+' 条记录');
   commit(ids?{...v,rows}:null)
  }
  return {deleted}
 }
 if(op==='search'||op==='searchText'){
  const text=op==='searchText',opts=text?b:d,limit=djVecNumber(opts?.limit??10,1,100);
  if(!v?.rows.length)return [];
  let query=b;
  if(text){
   const cfg=djVecConfig(),inputs=[djVecString(a)],until=djVecDeadline(opts);djVectorSpace(v,cfg.space);
   if(!await djVectorAuthorize(c,cfg,inputs))return null;
   [query]=await djVectorEncode(c,cfg,inputs,until)
  }else djVectorSpace(v,a);
  return djVectorNearest(v,djVectorUnit(query,v.dimensions),limit)
 }
 if(op==='upsert'||op==='upsertText'){
  const text=op==='upsertText',cfg=text?djVecConfig():null,space=text?cfg.space:a;
  djVectorSpace(v,space);
  const entries=djVecList(text?a:b),seen=new Set(),original=new Map((v?.rows||[]).map(r=>[r.id,r]));
  const updates=entries.map(row=>{
   if(!row||typeof row!=='object'||Array.isArray(row))djVecFail('条目格式不正确');
   let id=row.id===undefined?uid():djVecString(row.id,'条目 ID');
   if(seen.has(id))djVecFail('本次写入含重复 ID');seen.add(id);
   const result={id};
   if(text)result.text=djVecString(row.text);
   else if(row.text!=null){if(typeof row.text!=='string')djVecFail('正文必须是字符串');result.text=row.text}
   if(row.data!==undefined)result.data=copyOf(row.data);
   return result
  });
  if(name==='_memories')await check('写入 '+updates.length+' 条归档记忆\n'+updates.map(r=>r.text||r.id).join('\n'));
  let vectors;
  if(text){
   const until=djVecDeadline(b),inputs=updates.map(u=>u.text);
   if(cfg.local&&inputs.length*512>6000000)djVecFail('一次写入过多，请分批操作');
   if(!await djVectorAuthorize(c,cfg,inputs))return null;
   vectors=await djVectorEncode(c,cfg,inputs,until)
  }
  let dimensions=v?.dimensions||0,inserted=0;
  for(const [index,row] of updates.entries()){
   row.vector=djVectorUnit(text?vectors[index]:entries[index].vector,dimensions);dimensions=row.vector.length;
   if(!original.has(row.id))inserted++;
   original.set(row.id,row)
  }
  commit({name,space,dimensions,rows:Array.from(original.values())});
  return {inserted,updated:updates.length-inserted,ids:updates.map(r=>r.id)}
 }
 if(op==='rebuild'){
  if(!v)djVecFail('集合不存在','resource_not_found');
  const cfg=djVecConfig(),policy=a?.missingTextPolicy??'error',batch=djVecNumber(a?.batchSize??16,1),until=djVecDeadline(a);
  if(!['error','delete'].includes(policy))djVecFail('缺失文本策略无效');
  const changed=cfg.space!==v.space,candidates=v.rows.filter(r=>changed||!r.vector);
  const texts=candidates.filter(row=>row.text?.trim()).map(row=>row.text);
  if(cfg.local&&texts.length*512>6000000)djVecFail('集合过大，无法切换为本地向量');
  if(changed||policy==='delete'&&candidates.length!==texts.length)await check('重建 '+texts.length+' 条向量。缺少文本的记录将'+(policy==='delete'?'删除。':'保留并报错。'));
  if(texts.length&&!await djVectorAuthorize(c,cfg,texts))return null;
  if(changed)commit({...v,space:cfg.space,dimensions:0,rows:v.rows.map(({vector,...row})=>row)});
  let deleted=0,rebuilt=0;
  for(let start=0;start<candidates.length;start+=batch){
   djVecRemaining(until);
   const slice=candidates.slice(start,start+batch),valid=slice.filter(x=>x.text?.trim());
   if(valid.length!==slice.length&&policy==='error')djVecFail('存在未保存文本的向量，请补齐文本或选择删除');
   const inputs=valid.map(x=>x.text),all=new Map(slice.map(x=>[x.id,null]));
   const vectors=inputs.length?await djVectorEncode(c,cfg,inputs,until):[];
   let dimensions=v.dimensions;
   for(const [i,row] of valid.entries()){
    const vector=djVectorUnit(vectors[i],dimensions);dimensions=vector.length;
    all.set(row.id,{...row,vector})
   }
   const rows=v.rows.map(row=>all.has(row.id)?all.get(row.id):row).filter(Boolean);
   commit({...v,rows,dimensions});rebuilt+=valid.length;deleted+=slice.length-valid.length
  }
  return {rebuilt,deleted,embeddingSpaceId:v.space,dimensions:v.dimensions}
 }
 djVecFail('未知向量集合操作')
}

function djShortLimit(){
 const v=lib.shortTermLength;
 return Number.isSafeInteger(v)&&v>0?v:0
}
function djMemoryLimit(rows,input){
 const n=djShortLimit();
 return n?rows.slice(-n-(input?1:0)):rows
}
function djMemoryView(s){
 return {id:frontId(s.uuid+'/memory'),enabled:s.memory?.enabled===true,
  memories:Array.isArray(s.memory?.memories)?s.memory.memories.filter(v=>typeof v==='string'):[]}
}
function djMemoryLines(entries){
 if(!Array.isArray(entries))djVecFail('记忆必须是字符串数组');
 const memories=entries.map(x=>djVecString(x,'记忆'));
 if(memories.length>10000||memories.reduce((n,t)=>n+t.length,0)>1200000)djVecFail('记忆内容过大');
 return memories
}
async function djMemoryRPC(c,op,arg){
 if(op==='getShortTermLength')return djShortLimit();
 const s=c.s;
 if(!s){
  if(op==='current')return {enabled:false,memories:[]};
  djVecFail('请先进入聊天','resource_not_found')
 }
 if(op==='current'){
  await frontRequire(c,'memory','读取当前聊天的长期记忆');frontGuard(c);
  return djMemoryView(s)
 }
 const before=s.memory,record=djMemoryView(s),patch={...record};
 let appended=0;
 if(op==='append'){
  const lines=djVecList(typeof arg==='string'?[arg]:arg);
  patch.memories=djMemoryLines([...record.memories,...lines]);appended=lines.length
 }else if(op==='update'){
  if(!arg||typeof arg!=='object'||Array.isArray(arg)||arg.id!=null&&arg.id!==record.id)djVecFail('记忆记录不匹配');
  if(arg.enabled===undefined&&arg.memories===undefined)djVecFail('请指定启用状态或记忆内容');
  if(arg.enabled!==undefined){
   if(typeof arg.enabled!=='boolean')djVecFail('启用状态无效');patch.enabled=arg.enabled
  }
  if(arg.memories!==undefined)patch.memories=djMemoryLines(arg.memories)
 }else djVecFail('未知记忆操作');
 const title=appended?'追加 '+appended+' 条长期记忆':'更新长期记忆';
 const detail=(patch.enabled?'启用后，下次模型请求将包含记忆正文。':'记忆已关闭，内容仅保存在本机。')+
  '\n\n'+(appended?'新增内容\n'+patch.memories.slice(-appended).join('\n'):'共 '+patch.memories.length+' 条\n'+patch.memories.join('\n'));
 if(!await frontConfirm(c,title,detail))return null;
 frontGuard(c);
 if(before!==s.memory)djVecFail('记忆已更新，请重新读取','resource_conflict');
 s.memory={...s.memory,...patch};saveRound();
 return appended?{appendedCount:appended,totalCount:patch.memories.length,enabled:patch.enabled}:patch.id
}
function djMemoryPrompt(s,input,history=[]){
 if(!s?.memory?.enabled)return '';
 const record=djMemoryView(s),entries=new Set(record.memories);
 if(s.memory.recall===true){
  const archive=s.djVectors?.find(v=>v.name==='_memories');
  const query=input||history.at(-1)?.content;
  if(archive?.rows?.length&&typeof query==='string'&&query.trim()){
   const cfg=getVec(),limit=Math.max(0,Math.min(100,Math.trunc(cfg.topK??5))),threshold=cfg.threshold??.2;
   if(archive.space===djLocalSpace&&archive.dimensions===512){
    for(const item of djVectorNearest(archive,djWordVector(query),limit))if(item.text&&item.distance<=1-threshold)entries.add(item.text)
   }else{
    // Request previews stay offline even when a remote embedding space was
    // selected. Only public archive text participates in this fallback.
    const candidates=archive.rows.filter(item=>item.vector&&item.text?.trim()).map((row,id)=>({id,content:row.text,vectorized:true}));
    const result=DJVector.rank([{entries:candidates}],{history:[{role:'user',content:query}]},{mode:'local',topK:limit,threshold});
    for(const item of result.hits)if(item.hit)entries.add(candidates[item.id].content)
   }
  }
 }
 return entries.size?'【长期记忆】\n'+Array.from(entries,line=>'• '+line).join('\n'):''
}
function djMemoryPanel(){
 const s=frontSession();if(!s)return toast('请先进入剧情');
 const v=djMemoryView(s),archive=s.djVectors?.find(a=>a.name==='_memories');
 const toggle=(label,id,on)=>'<label class="row"><span>'+label+'</span><input type="checkbox" style="width:21px;height:21px;accent-color:var(--red)" id="'+id+'"'+(on?' checked':'')+'></label>';
 modal('长期记忆','book',toggle('在后续请求中加入记忆','djMemEnabled',v.enabled)+
  '<p class="hint">仅作用于本场。记忆在聊天历史之前注入，实际内容可从请求预览核对。</p>'+
  '<label>记忆条目 · 条目之间留一空行<textarea id="djMemLines" rows="7" spellcheck="false" placeholder="例如，船家曾在七年前见过裴朔。">\n'+esc(v.memories.join('\n\n'))+'</textarea></label>'+
  toggle('召回归档记忆 · '+(archive?.rows.length||0)+' 条','djMemRecall',s.memory?.recall)+
  '<p class="hint">归档由插件的 _memories 集合管理。自动召回在本地按相关度筛选，采用世界书的候选数和阈值，外部向量集合改用已存的正文匹配。</p>'+
  '<label>全局短记忆上限 · 0 为不限历史条数<input id="djMemLimit" value="'+djShortLimit()+'" min="0" type="number" inputmode="numeric"></label>'+
  '<div class="actionbar">'+btn('frontHub','返回')+btn('djMemorySave','保存记忆','pill gold')+'</div>')
}
function djMemoryAct(go){
 if(go==='djMemory')return djMemoryPanel();
 if(go!=='djMemorySave')return;
 const s=frontSession();if(!s)return;
 const value=$('djMemLines').value.trim(),current=djMemoryView(s);
 const memories=value===current.memories.join('\n\n').trim()?current.memories:djMemoryLines(value?value.split(/\r?\n\s*\r?\n/).map(x=>x.trim()).filter(Boolean):[]);
 const limit=djVecNumber(Number($('djMemLimit').value),0);
 s.memory={...s.memory,...current,memories,enabled:$('djMemEnabled').checked,recall:$('djMemRecall').checked};
 lib.shortTermLength=limit;saveRound();frontHub();toast('已保存记忆')
}

