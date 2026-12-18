'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const source=fs.readFileSync(__dirname+'/../Web/speech.js','utf8');
const split=new Function(source+';return djSplitSpeech;')();
const actors=Object.freeze([{name:'云昭',nickname:'阿昭'},{name:'裴朔'},{name:'Alice'},{name:'Bob'}].map(Object.freeze));
const read=(text,speaker=0,local=false)=>split(text,{actors,user:'临川',speaker,local}).map(v=>[v.speaker,v.text]);
test('local ferry dialogue and quoted narration remain distinct',()=>{
 const intro='乌篷船轻轻撞上石阶。船头的白狐女子拢起银发，唤了你的名字。';
 const word='船底传来一声稚嫩的「到」。紧接着，有人敲了三下船板。';
 const line='嘘，先别应。听。';
 assert.deepEqual(read(intro,-1,true),[[-1,intro]]);
 assert.deepEqual(read(word,-1,true),[[-1,word]]);
 assert.deepEqual(read(word,0),[[-1,word]]);
 assert.deepEqual(read(line,0,true),[[0,line]]);
 assert.deepEqual(read('我想去「青丘」看看。',-2),[[-2,'我想去「青丘」看看。']]);
});
test('identity, nicknames and Markdown labels on one or several lines',()=>{
 const text='**阿昭：** “今夜风凉。”（她点头）\n【裴朔】我在。\n*云昭站起来。*\n**云昭**：别走。\n旁白：风停了。';
 assert.deepEqual(read(text,-1),[[0,'今夜风凉。'],[-1,'她点头'],[1,'我在。'],[-1,'云昭站起来。'],[0,'别走。'],[-1,'风停了。']]);
 assert.deepEqual(read('云昭：“你好”裴朔：“再见”',-1),[[0,'你好'],[1,'再见']]);
 assert.deepEqual(read('临川: 好。\n用户：走吧。\n你：好！',0),[[-2,'好。'],[-2,'走吧。'],[-2,'好！']]);
 assert.deepEqual(read('云昭：**抬手** 你好'),[[-1,'抬手'],[0,'你好']]);
});
test('speaker attribution in mixed prose, gestures and Chinese quotes',()=>{
 assert.deepEqual(read('裴朔停下脚步，低声道：“人来了吗？” 他说完看向云昭。',-1),[[-1,'裴朔停下脚步，低声道'],[1,'人来了吗？'],[-1,'他说完看向云昭。']]);
 assert.deepEqual(read('「你好」她说。「明天见。」',1),[[1,'你好'],[-1,'她说。'],[1,'明天见。']]);
 assert.deepEqual(read('云昭轻轻点了点头。今晚走吗？',0),[[-1,'云昭轻轻点了点头。'],[0,'今晚走吗？']]);
 assert.deepEqual(read('云昭轻轻拂过她眼角。',0),[[-1,'云昭轻轻拂过她眼角。']]);
 assert.deepEqual(read('（她推开门）【灯火熄灭】*眨眨眼睛*你好！'),[[-1,'她推开门'],[-1,'灯火熄灭'],[-1,'眨眨眼睛'],[0,'你好！']]);
});
test('user action choices and unquoted questions can coexist',()=>{
 for(const action of ['俯身看向水里','问她为何叫我','我抬起头。','我轻轻推开房门。','向前走近','和云昭打招呼','我把钱递给船家。'])assert.deepEqual(read(action,-2),[[-1,action]]);
 for(const line of ['你还好吗？','我想走了。','我叫临川。','请带我过去。','你好！好久不见。'])assert.deepEqual(read(line,-2),[[-2,line]]);
 assert.deepEqual(read('我抬起头。你好吗？',-2),[[-1,'我抬起头。'],[-2,'你好吗？']]);
 assert.deepEqual(read('轻轻应一声「到」',-2),[[-1,'轻轻应一声'],[-2,'到']]);
});
test('English, apostrophes, attributed quotes and sentence boundaries',()=>{
 assert.deepEqual(read('Alice said, "Hello, Bob!" Bob smiled. "Hello."',-1),[[-1,'Alice said'],[2,'Hello, Bob!'],[-1,'Bob smiled.'],[3,'Hello.']]);
 assert.deepEqual(read("Alice: *smiles* I'm fine.",-1),[[-1,'smiles'],[2,"I'm fine."]]);
 assert.deepEqual(read("He turns toward the sea.",2),[[-1,"He turns toward the sea."]]);
 assert.deepEqual(read("I don't know.",-2),[[-2,"I don't know."]]);
});
test('no markup execution, loss on malformed input or regex construction from names',()=>{
 const raw='🦊 <img src=x> & 100% “';
 assert.deepEqual(split(raw,{speaker:-2}),[{speaker:-2,text:raw}]);
 const hostile='A(.*)+';
 assert.deepEqual(split(hostile+': 你好',{actors:[{name:hostile}],speaker:-1}),[{speaker:0,text:'你好'}]);
 assert.deepEqual(read('',0),[]);
 const fragment='（'.repeat(64000);
 assert.deepEqual(read(fragment,0),[[0,fragment]]);
});
test('action composer preserves multiline and nested narration without swallowing interleaved speech',()=>{
 assert.deepEqual(read('（第一行\n她低头（眼中有泪）。）',-2),[[-1,'第一行\n她低头（眼中有泪）。']]);
 assert.deepEqual(read('（挥手）你好！（微笑）',-2),[[-1,'挥手'],[-2,'你好！'],[-1,'微笑']]);
 assert.deepEqual(read('*走近\n看向水里*',-2),[[-1,'走近\n看向水里']]);
});

test('unassigned sounds and written notes never borrow the first character avatar',()=>{
 const line='水底又应了一声「到」。这回尾音拖得老长，末了，藏不住一声笑。';
 assert.deepEqual(read(line,-1,true),[[-1,line]]);
 assert.deepEqual(read(line,0,false),[[-1,line]]);
 const note='船票上印着一行朱字。「青丘至人间，二人同行。」';
 assert.deepEqual(read(note,-1,true),[[-1,note]]);
 assert.deepEqual(read('「你听见了吗？」',-1),[[-3,'你听见了吗？']]);
 assert.deepEqual(read('阿昭：“我听到了。”',-1),[[0,'我听到了。']])
});
