'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const target=path.resolve(__dirname,'../Web/core.js');
let full=fs.existsSync(target)?fs.readFileSync(target,'utf8'):'';
if(full&&!full.includes('function djCatalog(')){
 full=cp.execFileSync('python3',['-B','-c','from catalog_patches import patch;import sys;print(patch(sys.stdin.read()))'],{cwd:__dirname,input:full,encoding:'utf8',maxBuffer:4000000});
 full=full.replace('function act(go,id,el){',()=>fs.readFileSync(path.resolve(__dirname,'../Web/catalog.js'),'utf8')+'\nfunction act(go,id,el){')
}
function mount(){
 const nodes={};
 function el(id){return nodes[id]??={value:'',style:{},hidden:id==='scene',addEventListener(){},append(){},classList:{toggle(){},add(){},remove(){}}}}
 const win={crypto:global.crypto,console,setTimeout,clearTimeout,atob,btoa,TextEncoder,TextDecoder,URL,Blob,File,localStorage:{setItem(){}},document:{getElementById:el,createElement:el,body:el('body'),addEventListener(){},querySelectorAll(){return []}}};
 win.window=win;
 const start=full.lastIndexOf('Promise.all([restore(),window.DJEjs');assert.ok(start>0);
 vm.runInNewContext(full.slice(0,start)+'\n personaInit();const c={p:{id:"test"}};frontConfirm=async()=>window.granted;frontRequire=async()=>true;renderHome=()=>{};Object.assign(window,{go:(p,...args)=>djCatalog(c,p,args),granted:true,data:lib,request:planRequests,frontId});})();',win);
 return win
}
const run=full?test:test.skip;
run('Resource transactions, projections and embedded imports',async()=>{
 const h=mount(),f=h.go;
 const {characterId,lorebookId,regexId}=await f('character.import',{data:{name:'乘客',description:'甲',first_mes:'开局',character_book:{name:'杭城',entries:[]},extensions:{regex_scripts:[{scriptName:'示例',findRegex:'/a/g',replaceString:'b',placement:[2]}]}}});
 assert.ok(characterId&&lorebookId&&regexId);
 const card=await f('character.get',characterId);assert.equal(card.firstMes,'开局');
 const cc=await f('character.export',characterId,{format:'object'});assert.equal(cc.data.character_book.name,'杭城');assert.ok(cc.data.extensions.regex_scripts.length);
 const id=await f('persona.create',{name:'旅人2',description:'身份'});assert.equal((await f('persona.get',id)).description,'身份');
 const p=await f('preset.create',{name:'甲'});const get=await f('preset.get',p);assert(get.entries.length);
 await f('preset.update',{id:p,name:'改名'});assert.equal((await f('preset.get',p)).name,'改名');
 const out=await f('preset.export',p);assert.ok(await f('preset.import',out.path));
 h.granted=false;
 assert.equal(await f('character.delete',characterId),null);assert.equal(await f('character.get',characterId).then(x=>x.name),'乘客');
 h.granted=true;assert.equal(await f('character.delete',characterId),characterId)
});
run('Chat CRUD, isolated overrides, request assembly and JSONL',async()=>{
 const h=mount(),f=h.go;
 const role=await f('character.create',{name:'渡口甲',first_mes:'上船'}),book=await f('lorebook.create',{name:'资料',entries:[{name:'规则',content:'桨声',strategy:'constant'}]});
 const preset=await f('preset.create',{name:'独立预设'});
 const chat=await f('chat.create',{name:'夜渡',characters:[role],preset,lorebooks:[book],regexes:[],overrideScenario:'寒江'});
 assert.equal((await f('chat.get',chat)).name,'夜渡');assert.equal((await f('chat.find',null,{characters:[role]})).length,1);
 assert.equal(await f('chat.find',null,{persona:null}),null);
 await f('chat.update',{id:chat,name:'夜渡2'});
 const copy=await f('chat.copy',chat);assert.ok(copy);
 const s=h.data.slots.find(t=>h.frontId(t.uuid)===chat);
 const plan=h.request(s,'看水')[0];assert.match(JSON.stringify(plan.rows),/桨声/);assert.match(JSON.stringify(plan.rows),/寒江/);
 s.history.push({input:'问他',lines:[{speaker:0,text:'你好'}],actors:[0],choices:[],wire:[{role:'assistant',content:'你好'}]});
 const exportFile=await f('chat.export',chat);assert.equal((await f('chat.inspectImport',exportFile.path)).messageCount,2);
 const importId=await f('chat.import',exportFile.path);assert.ok(importId);
 assert.equal(await f('chat.delete',copy),copy);assert.equal(await f('chat.get',copy),null)
});
run('PNG card export replaces text chunks and exports portable data without host API settings',async()=>{
 const h=mount(),f=h.go;
 const avatar='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+y1XcAAAAASUVORK5CYII=';
 const id=await f('character.create',{name:'雾',first_mes:'回头',avatar,apiKey:'never-export'});
 const file=await f('character.export',id,{format:'png'});
 const raw=Buffer.from(Object.values(h.data.frontFiles)[0][file.name].split(',')[1],'base64');
 assert.equal(raw.length,file.size);
 const marker=raw.indexOf(Buffer.from('tEXtccv3\0'));assert.ok(marker>0);
 const card=JSON.parse(Buffer.from(raw.subarray(marker+9,marker+4+raw.readUInt32BE(marker-4)).toString(),'base64').toString());
 assert.equal(card.data.first_mes,'回头');assert.ok(!JSON.stringify(card).includes('never-export'))
});
