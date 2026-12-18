
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),cp=require('node:child_process');
const source=fs.readFileSync(__dirname+'/../Web/theme.js','utf8');
const core=fs.readFileSync(__dirname+'/../Web/core.js','utf8');
const z=core.slice(core.indexOf('// TPG reader.'),core.indexOf('\n\n(()=>{',core.indexOf('// TPG reader.')))
 .replace('async function unpack(data){','async function unpack(data,all=false){')
 .replace('const entries=directory(data),','const entries=directory(data,all),')
 .replace('zipJSON,zipStore})','zipJSON,zipStore,unpack})');
function make(native=false){
 const db={},messages=[],lib={},c={};
 let allow=true;
 const env={Object,console,frontGuard:()=>{},Uint8Array,ArrayBuffer,setTimeout,TextEncoder,TextDecoder,DecompressionStream,btoa,atob,URL,lib,
 frontSession:()=>null,persist:()=>true,frontB64:s=>Buffer.from(s).toString('base64'),
 frontConfirm:async(_,title,detail)=>{messages.push({title,detail});if(!allow)throw Error('已拒绝');return true},
 frontRequire:async()=>true,frontFile:async(c,path,[name,value])=>{
  if(path==='file.load')return db[name];
  if(path==='file.list')return Object.keys(db);
  if(path==='file.save'){db[name]=value;return 'files/chat/'+name}
 }};
 if(native)vm.runInNewContext(fs.readFileSync(__dirname+'/../Web/files.js','utf8'),env);
 vm.runInNewContext(z+'\n'+source+'\nthis.h={djThemeUnpack,djThemePack,djThemeRPC,djThemeCurrent,djThemeURL,djThemeHTML,djThemeCSSColor,setupDJTheme}',env);
 const rpc=(op,...args)=>env.h.djThemeRPC(c,'theme.'+op,args);
 return {...env.h,rpc,db,messages,lib,zip:env.DJTpg.zipStore,block:()=>{allow=false}}
}
test('theme schema, deep patch, find, failure and refusal without state changes',async()=>{
 const api=make(),{rpc,block}=api;
 const id=await rpc('create',{name:' 青丘 ',background:{color:'#ff152f33'},customCss:'a{}',userAvatar:{name:false}});
 assert.equal(id,1);
 await rpc('update',id,{background:{opacity:.4},userBubbleFont:{textStyle:{color:'#ff123456'}}});
 const t=await rpc('get',id);assert.equal(t.background.opacity,.4);assert.equal(t.background.color,'#ff152f33');assert.equal(t.userBubbleFont.textStyle.fontSize,16);
 assert.equal((await rpc('find','青',{match:'prefix'})).length,1);assert.equal(t.customCss,'a{}');assert.equal(t.userAvatar.name,false);
 assert.equal((await rpc('find',' 青丘 ')).length,0);assert.equal('data'in t,false);
 await assert.rejects(rpc('update',id,{customCss:null}),/无效/);
 await assert.rejects(rpc('create',{name:'x',assets:[]}),/不支持/);
 await assert.rejects(rpc('update',id,{userBubble:{radius:77}}),/无效/);
 await assert.rejects(rpc('update',id,JSON.parse('{"__proto__":{"bad":true}}')),/不支持/);
 await assert.rejects(rpc('update',id,{console:{background:'#000'}}),/不支持/);
 block();await assert.rejects(rpc('delete',id),/拒绝/);assert.equal((await rpc('all')).length,1);
});
test('THM ZIP portable schema, numeric ARGB, root stylesheet preference, ignored embedded scripts',async()=>{
 const api=make(),{zip,djThemePack,djThemeUnpack}=api;
 const raw={name:'夜色',spec:'tavo_theme_v1',background:{color:0xfffafffe,imageOpacity:.5,charAvatar:true},custom_css:'a{}',custom_js:'throw Error()',user_bubble:{color:0x80203040}};
 const t=await djThemeUnpack(zip({'theme.json':raw,'custom.css':'','assets/风铃.png':new Uint8Array([0,1,2,3])}));
 assert.equal(t.customCss,'');assert.equal(t.customJs,'');assert.equal(t.background.opacity,.5);assert.equal(t.background.useAvatar,true);
 assert.equal(t.userBubble.color,'#80203040');assert.equal(api.djThemeCSSColor(t.userBubble.color),'#20304080');
 const back=await djThemeUnpack(djThemePack(t));
 assert.deepEqual(back,t);
 const file=await djThemeUnpack(zip({'theme.json':raw,'custom.js':'hello()'}));assert.equal(file.customCss,'a{}');assert.equal(file.customJs,'hello()');
 await assert.rejects(djThemeUnpack(zip({'theme.json':raw,'assets/a/b.txt':'x'})),/文件名/);
 await assert.rejects(djThemeUnpack(zip({'theme.json':{name:'test',spec:'?'}})),/版本/);
});
test('assets import, collision, background rename, ZIP virtual round trip and cleanup',async()=>{
 const {db,rpc,djThemeURL}=make();
 db['水 1.png']='data:image/png;base64,AQID';const id=await rpc('create',{name:'一号'}),s={themeId:id};
 const a=await rpc('assets.import',id,'files/chat/水 1.png');assert.equal(a.url,'theme/assets/%E6%B0%B4%201.png');assert.equal(a.size,3);
 const b=await rpc('assets.import',id,'files/chat/水 1.png');assert.equal(b.name,'水 1 (1).png');
 assert.equal(djThemeURL(s,a.url),db['水 1.png']);assert.equal(djThemeURL({themeId:44},a.url),'');
 await assert.rejects(rpc('assets.import',id,'files/global/back.png'));
 await assert.rejects(rpc('assets.import',id,'files/chat/../back.png'));
 await assert.rejects(rpc('assets.rename',id,a.name,b.name));
 await rpc('update',id,{background:{image:a.url}});
 const x=await rpc('assets.rename',id,a.name,'风.png');assert.equal((await rpc('get',id)).background.image,x.url);
 const f=await rpc('assets.export',id,b.name);assert.equal(f.originalName,b.name);assert.equal(db[f.name],db['水 1.png']);
 const thm=await rpc('export',id);assert.match(thm.path,/\.thm$/);assert(thm.size>2);
 const id2=await rpc('import',thm.path);assert.notEqual(id2,id);assert.equal((await rpc('assets.list',id2)).length,2);
 await rpc('assets.delete',id,x.name);assert.equal((await rpc('get',id)).background.image,null);
 await rpc('delete',id);assert.equal(await rpc('get',id),null)
});
test('theme code only inside authorized message frames, closing tags escaped',async()=>{
 const {rpc,djThemeHTML}=make();
 const id=await rpc('create',{name:'雨',customCss:'.tavo-bubble{color:red}</style><script>unsafe()</script>',customJs:'tavo.theme.on("chat:opened",()=>{});'});
 const ctx={s:{themeId:id},kind:'message',meta:{stage:'user'}};
 const rendered=djThemeHTML('<!doctype html><html><body>Hello</body></html>',ctx);
 assert.match(rendered,/tavo-user-bubble/);assert.doesNotMatch(rendered,/<script/);
 assert.match(djThemeHTML('<p>hi</p>',{...ctx,run:true}),/data:text\/javascript/);
 assert.equal(djThemeHTML('<p>hello</p>',{...ctx,kind:'plugin',run:true}),'<p>hello</p>');
});
test('IPA official .thm samples remain stable after static import/export', {skip:!fs.existsSync('upload')},async()=>{
 if(!fs.existsSync('upload'))return;const ipa=fs.readdirSync('upload').find(x=>x.endsWith('.ipa'));if(!ipa)return;
 const {djThemePack,djThemeUnpack}=make();
 const path='upload/'+ipa,entries=cp.execFileSync('unzip',['-Z1',path],{encoding:'utf8'}).split('\n').filter(x=>x.endsWith('.thm'));
 assert.equal(entries.length,6);
 for(const entry of entries){
  const t=await djThemeUnpack(new Uint8Array(cp.execFileSync('unzip',['-p',path,entry],{maxBuffer:8000000})));
  const copy=await djThemeUnpack(djThemePack(t));
  assert.deepEqual(t,copy)
 }
});


test('integrates with the native file bridge, preserving binary THM payloads',async()=>{
 const {rpc}=make(true);
 const id=await rpc('create',{name:'流光',customCss:'.tavo-user-bubble {margin:2px}'});
 const a=await rpc('export',id),b=await rpc('export',id);
 assert.equal(a.name,'流光.thm');assert.equal(b.name,'流光 (1).thm');
 const id2=await rpc('import',b.path);assert.equal((await rpc('get',id2)).customCss,'.tavo-user-bubble {margin:2px}')
});
test('theme script event namespace is independent of regular SDK methods',async()=>{
 const src=make().setupDJTheme.toString(),events={},w={addEventListener(t,fn){events[t]=fn}},origin={theme:{}};
 vm.runInNewContext('('+src+')(sdk,null,{themeId:2,kind:"message",chatId:6})',{sdk:origin,window:w,console});
 const t=w.__djThemeScope.theme;assert.equal(origin.theme.on,undefined);
 const calls=[];const off=t.on('scene',x=>calls.push(x.value));
 await t.emit('scene',{value:3});off();await t.emit('scene',{value:5});assert.deepEqual(calls,[3]);
 assert.throws(()=>t.emit('chat:opened',{}),/无效/);
 t.on('chat:opened',x=>calls.push(x.themeId,x.chatId));await events.DOMContentLoaded();assert.deepEqual(calls,[3,2,6])
});

