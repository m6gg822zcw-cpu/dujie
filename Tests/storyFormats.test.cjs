'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const source=fs.readFileSync(__dirname+'/../Web/storyFormats.js','utf8');
const split=new Function(source+';return rfStructuredStory;')();
const speech=(text,name)=>name?{kind:'speech',name,text}:{kind:'speech',text};
const prose=text=>({kind:'prose',text}),action=text=>({kind:'action',text}),content=text=>({kind:'content',text});
test('keeps JSON field order and alternate names without displaying metadata',()=>{
 const json=JSON.stringify({
  analysis:'不可见',正文:[
   {类型:'旁白',内容:'水面晃动。'},
   {角色名:'云昭',动作:'望向你。',台词:'“听见了吗？”'},
   {speaker_name:'裴朔',type:'speech',text:'等一等。',status:'秘密'},
   {type:'action',speaker:'裴朔',content:'上船。'},
   {role:'narrator',text:'黑暗再度降临。'},
   {对话:{云昭:'坐稳！',裴朔:'好。'}}
  ],字数:100,楼层:2,校验:'未知'
 });
 assert.deepEqual(split(json),[action('水面晃动。'),action('望向你。'),speech('听见了吗？','云昭'),speech('等一等。','裴朔'),action('上船。'),action('黑暗再度降临。'),speech('坐稳！','云昭'),speech('好。','裴朔')]);
});
test('reads API envelopes and text blocks and ignores private/tool payloads',()=>{
 const message={role:'assistant',reasoning_content:'私密',content:[
  {type:'thinking',text:'草稿'},
  {type:'text',text:'湖面泛起波纹。'},
  {type:'text',text:'<say speaker="云昭">走吧！</say>'}
 ]};
 assert.deepEqual(split(JSON.stringify({choices:[{message},{message:{content:'候选项'}}]})),[prose('湖面泛起波纹。'),speech('走吧！','云昭')]);
 assert.deepEqual(split(JSON.stringify([{role:'system',content:'提示词'},{role:'tool',content:'参数'},{role:'user',content:'什么动静？'}])),[{kind:'prose',name:'user',text:'什么动静？'}]);
 assert.deepEqual(split('{"思考":"私密","状态栏":{"name":"某人","text":"不显示"},"stats":{"content":"不显示"}}'),[]);
});
test('handles mixed XML, bracketed lines, custom shells and direct speech',()=>{
 const msg='<夜渡><content>夜色。<dialogue speaker=\'云昭\'>“走吧。”</dialogue><action>（挥手）</action>湖光。</content><台词 角色="裴朔">「好。」</台词><对白:云昭>来！</对白></夜渡>';
 assert.deepEqual(split(msg),[prose('夜色。'),speech('走吧。','云昭'),action('挥手'),prose('湖光。'),speech('好。','裴朔'),speech('来！','云昭')]);
 assert.deepEqual(split('[say=云昭]“走吧。”[/say][action]挥手[/action]'),[speech('走吧。','云昭'),action('挥手')]);
 assert.deepEqual(split('<speaker>裴朔</speaker><line>我在。</line><line>别慌。</line>'),[speech('我在。','裴朔'),speech('别慌。','裴朔')]);
 assert.deepEqual(split('<dialogue><name>云昭</name>别走。</dialogue>'),[speech('别走。','云昭')]);
 assert.deepEqual(split('<character name="云昭">晚安。</character>'),[speech('晚安。','云昭')]);
});
test('named message and mixed dialogue retain their speaker for sentence-level classification',()=>{
 const records=[{name:'云昭',content:'我抬起头。'},{speaker:'云昭',dialogue:'*抬起手* 等一等！'},{speaker:'裴朔',speech:'他挥手，“回头见。”'}];
 assert.deepEqual(split(JSON.stringify(records)),[
  {kind:'prose',name:'云昭',text:'我抬起头。'},
  {kind:'prose',name:'云昭',text:'*抬起手* 等一等！'},
  {kind:'prose',name:'裴朔',text:'他挥手，“回头见。”'}
 ]);
});
test('structured markdown and screenplay sections keep their local scope',()=>{
 const msg='### 推演\n草稿\n### 正文\n湖光。\n【旁白】风停了。\n【台词｜云昭】快走。\n【动作】点头。\n【角色：裴朔】好！\n### 状态栏\n楼层 2';
 assert.deepEqual(split(msg),[prose('湖光。'),action('风停了。'),speech('快走。','云昭'),action('点头。'),speech('好！','裴朔')]);
 assert.deepEqual(split('**旁白**：风停了。\n**台词**：走吧。'),[action('风停了。'),speech('走吧。')]);
 assert.deepEqual(split('【动作】抬头。【台词｜云昭】好！\n【裴朔】好。'),[action('抬头。'),speech('好！','云昭'),prose('【裴朔】好。')]);
});
test('interprets dialogue table columns without claiming unrelated tables',()=>{
 const msg='| 人物 | 对话 | 动作 | 统计 |\n| -- | --- | --- | --- |\n| 云昭 | 晚安。 | 点头。 | 1 |\n| 裴朔 | 再见。 | 转身。 | 2 |';
 assert.deepEqual(split(msg),[speech('晚安。','云昭'),action('点头。'),speech('再见。','裴朔'),action('转身。')]);
 assert.equal(split('| 物品 | 价格 |\n| --- | --- |\n| 木船 | 一两银子 |'),null);
});
test('fences support interleaved JSON, XML and prose',()=>{
 const msg=['开篇。','~~~json','{"dialogue":"你好。","speaker":"云昭"}','~~~','湖光。','~~~xml','<action>抬头。</action>','~~~','结尾。'].join('\r\n');
 assert.deepEqual(split(msg),[prose('开篇。'),speech('你好。','云昭'),prose('湖光。'),action('抬头。'),prose('结尾。')]);
});
test('passes real HTML and status widgets through for the rendering layer',()=>{
 const web='<div class="panel"><p>你好。</p><button onclick="draw()">绘制</button></div>';
 assert.equal(split(web),null);
 assert.equal(split('<!DOCTYPE html><html><body><text>SVG</text></body></html>'),null);
 assert.deepEqual(split('<content>'+web+'</content>'),[content(web)]);
 assert.deepEqual(split('<story><p>风停了。<br>“走吧！”</p></story>'),[content('<p>风停了。<br>“走吧！”</p>')]);
 assert.deepEqual(split('<dialogue speaker="云昭"><p>走吧。</p></dialogue>'),[speech('<p>走吧。</p>','云昭')]);
 assert.deepEqual(split('<statusblock>'+web+'</statusblock>'),[content(web)]);
 assert.deepEqual(split('<statusblock>字数：未知</statusblock>'),[]);
});
test('suppresses hidden thoughts even if nested or truncated',()=>{
 assert.deepEqual(split('<think>草稿<speech>隐藏</speech></think><maintext>正文。</maintext><UpdateVariable>指令</UpdateVariable>'),[prose('正文。')]);
 assert.deepEqual(split('<analysis>只有推演。'),[]);
 assert.deepEqual(split('<think>草稿\n~~~json\n{"line":"秘密"}\n~~~\n</think><story>风停了。</story>'),[prose('风停了。')]);
});
test('unknown and malformed formats defer to ordinary rendering without code evaluation',()=>{
 for(const s of ['我停下脚步，问她：“走吗？”','【云昭】你好。','[我走了]','Why 1 < 2?','{"unrecognised":"仍保留"}','{"dialogue":"截断','<dialogue>截断','<abc>少了闭合'])assert.equal(split(s),null);
 assert.deepEqual(split('<content>故事原文。<think>草稿</think></content>'),[prose('故事原文。')]);
 assert.deepEqual(split('{"unknown":"不执行","speech":"alert(1)"}'),[speech('alert(1)')]);
 assert.doesNotThrow(()=>split('<content>'.repeat(1000)+'测试'+'</content>'.repeat(1000)));
});
