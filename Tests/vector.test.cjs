'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../Web/vector.js','utf8');
const plain=x=>JSON.parse(JSON.stringify(x));
function app(){
 let count=0;
 const a={lib:{vector:{mode:'local'}},vectorSecret:'mock-key',grants:[],confirms:[],saves:0,persisted:0,
  URL,AbortController,setTimeout,clearTimeout,frontGuard(c){if(c.closed)throw Error('已关闭')},frontRequire:async(c,k)=>a.grants.push(k),
  frontConfirm:async(c,title,body)=>{a.confirms.push({title,body});return !a.denied},
  frontId:key=>Number(Array.from(key).reduce((h,x)=>(h*31+x.charCodeAt(0))>>>0,0)),
  saveRound:()=>{a.saves++},persist:()=>{a.persisted++},getVec:()=>a.lib.vector,
  copyOf:plain,uid:()=>String(++count),DJVector:{endpoint:base=>base+'/embeddings'},fetch:async()=>{throw Error('network disabled')}
 };
 vm.createContext(a);vm.runInContext(source,a);
 a.link=(s={uuid:'a'},permissions=['vector','memory','embedding'])=>{
  const c={p:{permissions},s},sdk={};const rpc=(method,args)=>a.djVectorRPC(c,method,plain(args));
  const setup=vm.runInNewContext('('+a.setupDJVector.toString()+')');
  setup(sdk,rpc);return {sdk,c}
 };
 return a
}
test('sandbox API: explicit vector upsert, replacement, pagination, cosine distance, removal and drop',async()=>{
 const a=app(),{sdk}=a.link(),notes=sdk.vector.collection('notes');
 assert.equal(await notes.info(),null);
 assert.deepEqual(plain(await notes.searchText('no data')),[]);
 const entries=[{id:'one',vector:new Float32Array([3,0]),data:{test:'source'},text:'一'},{id:'two',vector:[-1,0]}, {vector:[0,-1]}];
 const saved=await notes.upsert('manual',entries);
 assert.deepEqual(plain(saved),{inserted:3,updated:0,ids:['one','two','1']});
 const page=await notes.list({limit:2});
 assert.equal(page.items.length,2);assert(!Object.hasOwn(page.items[0],'vector'));
 const rest=await notes.list({cursor:page.nextCursor});
 assert.deepEqual(plain(rest),{items:[{id:'1'}],nextCursor:null});
 assert.deepEqual(plain(await notes.search('manual',[1,0])).map(n=>[n.id,n.distance]),[['one',0],['1',1],['two',2]]);
 assert.deepEqual(plain(await sdk.vector.listCollections()),[{collection:'notes',count:3,dimensions:2,embeddingSpaceId:'manual'}]);
 const next=await notes.upsert('manual',[{id:'one',vector:[3,2]}]);
 assert.equal(next.updated,1);assert.deepEqual(plain(await notes.get('one')),{id:'one'});
 await assert.rejects(notes.searchText('test'),{code:'embedding_space_mismatch'});
 await assert.rejects(notes.list({limit:101}),{code:'invalid_arguments'});
 await assert.rejects(notes.upsert('manual',[{vector:[1,0]},{vector:[1]}]),{code:'invalid_arguments'});
 assert.equal((await notes.info()).count,3);
 assert.equal((await notes.remove(['one','missing'])).deleted,1);
 assert.equal((await notes.drop()).deleted,2);assert.equal(await notes.info(),null)
});
test('offline embedding, same names in different scopes and rebuild modes',async()=>{
 const a=app(),{sdk}=a.link(),other=a.link({uuid:'b'}).sdk,local=sdk.vector.collection('my_lore'),global=sdk.vector.collection('my_lore',{scope:'global'});
 const e=await sdk.embedding.generate(['渡河前借一把伞','青丘狐妖']);assert.equal(e.vectors.length,2);assert.equal(e.dimensions,512);
 await local.upsertText([{text:'茶馆中的明月'},{text:'青丘狐妖',id:'fox'}]);
 assert.equal((await local.searchText('青丘狐妖',{limit:1}))[0].id,'fox');
 assert.equal((await local.search(e.embeddingSpaceId,e.vectors[1]))[0].id,'fox');
 assert.equal(await other.vector.collection('my_lore').info(),null);
 await global.upsert('old',[{vector:[1,2],text:'盛夏',id:'summer'},{id:'winter',vector:[2,1]}]);
 assert.equal((await other.vector.collection('my_lore',{scope:'global'}).info()).count,2);
 await assert.rejects(global.rebuild({batchSize:1}),{code:'invalid_arguments'});
 assert.equal((await global.searchText('盛夏')).length,1);
 const r=await global.rebuild({missingTextPolicy:'delete',batchSize:1});
 assert.equal(r.rebuilt,0);assert.equal(r.deleted,1);assert.equal(r.dimensions,512);
 assert.equal((await global.info()).count,1);
 assert.throws(()=>sdk.vector.collection('Not-Valid'));assert.throws(()=>sdk.vector.collection('na',{scope:'tmp'}))
});
test('memory append/update approval, active injection, archived recall and short-term trimming',async()=>{
 const a=app(),{sdk,c}=a.link(),m=sdk.memory;
 const first=await m.current();
 assert.equal(first.enabled,false);
 assert.deepEqual(plain(await m.append('陆离怕水')),{appendedCount:1,totalCount:1,enabled:false});
 assert.equal(a.djMemoryPrompt(c.s,'陆离'), '');
 const id=await m.update({enabled:true});assert.equal(id,first.id);
 assert.equal((await m.append(['青丘有名','潮水已退'])).totalCount,3);
 assert.match(a.djMemoryPrompt(c.s,'陆离'),/陆离怕水/);
 c.s.memory.recall=true;
 await sdk.vector.collection('_memories').upsertText([{text:'水下的月亮'}]);
 assert.match(a.djMemoryPrompt(c.s,'水下的月亮'),/水下的月亮/);
 a.lib.shortTermLength=1;
 assert.equal(await m.getShortTermLength(),1);assert.deepEqual(a.djMemoryLimit([1,2,3],'x'),[2,3]);
 a.denied=true;
 assert.equal(await m.update({memories:[]}),null);assert.equal((await m.current()).memories.length,3);
 await assert.rejects(m.append(['ok','  ']),{code:'invalid_arguments'});
 await assert.rejects(m.update({enabled:true,id:-1}),{code:'invalid_arguments'});
 await assert.rejects(a.link({},[]).sdk.memory.current(),{code:'permission_denied'});
 await assert.rejects(a.link(null).sdk.vector.collection('x').info(),{code:'resource_not_found'})
});
test('remote embeddings: no transmission before permission, no address or key in output, batch ordering',async()=>{
 const a=app(),{sdk}=a.link(),api=sdk.embedding,calls=[];
 a.lib.vector={mode:'remote',model:'test',url:'https://service.invalid/v1'};
 a.fetch=async(url,opts)=>{
  calls.push({url,opts});return {ok:true,json:async()=>({data:[{embedding:[1,0],index:1},{embedding:[0,1],index:0}]})}
 };
 a.denied=true;assert.equal(await api.generate(['apple','pear']),null);assert.equal(calls.length,0);
 assert.equal((await sdk.vector.collection('missing').searchText('apple')).length,0);assert.equal(calls.length,0);
 a.denied=false;const result=await api.generate(['apple','pear']);assert.equal(calls.length,1);
 assert.deepEqual(plain(result.vectors),[[0,1],[1,0]]);
 assert.doesNotMatch(JSON.stringify(result),/service\.invalid|mock-key/);
 assert.equal(calls[0].opts.headers.Authorization,'Bearer mock-key');
 assert.equal(calls[0].opts.redirect,'error');
 a.lib.vector.mode='off';assert.equal(await api.isAvailable(),false);
 await assert.rejects(api.generate('none'),{code:'resource_not_found'})
});
test('validation and teardown reject malformed or unauthorized writes with no partial state',async()=>{
 const a=app(),{sdk,c}=a.link(),v=sdk.vector.collection('__proto__');
 await assert.rejects(v.upsert('x',[{id:'ok',vector:[0,1]},{id:'ok',vector:[1,0]}]),{code:'invalid_arguments'});
 await assert.rejects(v.upsert('x',[{id:'x',vector:[0,0]}]),{code:'invalid_arguments'});
 await assert.rejects(v.upsertText([{text:''}]),{code:'invalid_arguments'});
 await assert.rejects(sdk.embedding.generate('x',{timeout:-1}),{code:'invalid_arguments'});
 assert.equal(await v.info(),null);
 await v.upsertText([{id:'constructor',text:'test'}]);a.denied=true;
 await assert.rejects(v.drop(),{code:'permission_denied'});assert.equal((await v.get('constructor')).text,'test');
 c.closed=true;await assert.rejects(v.get('constructor'),/已关闭/)
})
