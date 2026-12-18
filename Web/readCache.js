// Each history owns its index. Keys are weak so replacing a chat, rolling back
// a draft or releasing a save releases its derived rows too. Nothing is saved.
const rfReadStates=new WeakMap();
function rfReadState(s){
 const key=s.history;
 let state=rfReadStates.get(key);
 // Character edits can change both fallback lines and stripped name prefixes.
 // Compare only the small set of fields used by wireRows, wireActor and wireBody.
 const cast=s.ids.map(id=>{const c=char(id);return [id,c?.id,c?.name,c?.nickname]});
 const stamp=JSON.stringify([s.uuid,s.mult,cast]);
 if(!state||state.stamp!==stamp||!state.owners.has(s)){
  state={stamp,owners:new WeakSet([s]),rounds:new WeakMap(),index:new Map(),indexed:0};
  rfReadStates.set(key,state)
 }
 if(state.indexed>key.length){state.index.clear();state.indexed=0}
 return state
}
function rfRoundValid(saved,r,i){
 if(!saved||saved.i!==i||saved.input!==r.input||saved.key!==r.frontKey||saved.initial!==r.initial||
    saved.wire!==!!r.wire||saved.n!==(r.wire?.length??1)||saved.lines.length!==r.lines.length||
    saved.actors!==!!r.actors)return false;
 // Edits normally replace a whole round. Guard mutable imports and metadata too.
 for(let j=0;j<r.lines.length;j++){
  const l=r.lines[j],was=saved.lines[j];
  if(l.speaker!==was.speaker||(!r.wire&&l.text!==was.text))return false
 }
 for(const row of saved.rows){
  const j=row.wireIndex,meta=r.frontRows?.[j];
  if(row.hidden!==!!meta?.hidden||saved.ids[j+1]!==meta?.id)return false;
  if(j>=0&&(saved.speakers[j]!==r.actors?.[j]||saved.content[j]!==r.wire?.[j].content))return false
 }
 return true
}
function rfRoundRows(s,i,state){
 const r=s.history[i];
 const old=state.rounds.get(r);
 if(rfRoundValid(old,r,i))return old.rows;
 const rows=[],ids=[],speakers=[],content=[];
 function push(wireIndex,role,text,characterId){
  const meta=r.frontRows?.[wireIndex];
  ids[wireIndex+1]=meta?.id;
  rows.push(Object.freeze({id:frontRowId(s,r,i,wireIndex),role,characterId,content:text,
    hidden:!!meta?.hidden,roundIndex:i,wireIndex}))
 }
 if(r.input)push(-1,'user',r.input,0);
 const wire=wireRows(s,r);
 wire.forEach((msg,j)=>{
  content[j]=r.wire?.[j].content;speakers[j]=r.actors?.[j];
  const actor=wireActor(s,r,j);
  const speaker=actor?.id??s.ids[r.lines[j]?.speaker]??s.ids[0];
  push(j,'assistant',wireBody(s,r,j,msg.content),speaker==null?0:frontId(speaker))
 });
 const lines=r.lines.map(l=>({speaker:l.speaker,text:r.wire?undefined:l.text}));
 state.rounds.set(r,{i,input:r.input,key:r.frontKey,initial:r.initial,wire:!!r.wire,n:wire.length,
  actors:!!r.actors,lines,ids,content,speakers,rows});
 return rows
}
function rfRowsIn(s,start=0,end=s?.history.length){
 const out=[];
 if(!s)return out;
 const limit=Math.min(end,s.history.length),state=rfReadState(s);
 for(let i=Math.max(0,start);i<limit;i++){
  const rows=rfRoundRows(s,i,state);
  for(const row of rows)out.push(row)
 }
 return out
}
function frontMessages(s){return rfRowsIn(s)}
function rfLastRow(s,role){
 if(!s)return;
 const state=rfReadState(s);
 for(let i=s.history.length-1;i>=0;i--){
  if(role==='user'&&!s.history[i].input)continue;
  const rows=rfRoundRows(s,i,state);
  for(let j=rows.length-1;j>=0;j--){
   const row=rows[j];
   if(!row.hidden&&(!role||row.role===role))return row
  }
 }
}
// Unlike the last visible row, indexed reads include hidden records.
function rfRowAt(s,index){
 if(!s||!Number.isSafeInteger(index))return;
 const state=rfReadState(s),step=index<0?-1:1;
 let skip=index<0?-index-1:index;
 for(let i=step===1?0:s.history.length-1;i>=0&&i<s.history.length;i+=step){
  const r=s.history[i],n=(r.input?1:0)+(r.wire?.length??1);
  if(skip<n)return rfRoundRows(s,i,state)[step===1?skip:n-1-skip];
  skip-=n
 }
}
function rfGetRow(s,id){
 if(!s||!Number.isSafeInteger(id))return;
 const state=rfReadState(s),index=state.index;
 // Store only numeric positions. Revalidate on every lookup against the live
 // round so a splice, variant switch or hidden flag cannot return stale text.
 const hint=index.get(id);
 if(hint!==undefined){
  const row=rfRoundRows(s,hint,state).find(m=>m.id===id);
  if(row)return row;
  index.clear();state.indexed=0
 }
 // Build the prefix in source order (first ID wins). Do not read message
 // bodies or resolve their actors just to locate an ID.
 function scan(start,end){
  for(let i=start;i<end;i++){
   const r=s.history[i],n=r.wire?.length??1;
   for(let j=r.input?-1:0;j<n;j++){
    const k=frontRowId(s,r,i,j);
    if(!index.has(k))index.set(k,i)
   }
   state.indexed=i+1;
   if(index.has(id))return rfRoundRows(s,i,state).find(m=>m.id===id)
  }
 }
 const through=state.indexed;
 const found=scan(through,s.history.length);
 if(found||!through)return found;
 // A new ID may have been inserted into a previously indexed round.
 index.clear();state.indexed=0;
 return scan(0,s.history.length)
}
