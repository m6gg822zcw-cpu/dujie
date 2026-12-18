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

test('the ferry response yields exactly two bubbles even with prose inside their sentences',()=>{
 const intro='那人抬起眼，尾音带着点发干的余响。';
 const line='刚才那一下是沉木顺着回水转，擦过船底了。';
 const action='那人从舱边拿过竹篙，探进船侧的水里，往下一沉。水面泛起一圈发浑的波纹，水花压得很低，哗地破开。露出半截浸透水的烂树根，顺着流向滑向桩外。散开的水波撞回船帮，扑通，扑通地拍了两下，凉水溅到栈道边缘。系在木桩上的缆绳被水劲扯得微微绷紧，发出细微的吱呀声，过了一会儿又松弛下来，垂回水面上。';
 const reply='水里刚带下来东西，这会儿直接上船，船底一吃重容易卡在浅沙上。';
 const outro='竹篙收回来，搁回船头，又是一阵竹节蹭过木板拖出带水的摩擦声。';
 assert.deepEqual(read(intro+'“'+line+'”'+action+'“'+reply+'”'+outro,1),[[-1,intro],[1,line],[-1,action],[1,reply],[-1,outro]]);
});
test('typed movements need no brackets, toggle or punctuation',()=>{
 for(const t of ['我俯下身，仔细听着水里的动静。','我朝她挥了挥手。','雨停了，我俯下身。','我用力推开门，向里看了看。','我有些害怕，向后退了一步。','我没说话，只静静地看着她。','我在心里想：“我该怎么办？”','我心里想，他怎么没来？','我把手搭在他肩上，问他怎么了'])assert.deepEqual(read(t,-2),[[-1,t]]);
 for(const t of ['我想你了！','我想问你一个问题。','你说得对。','我答应你了。','我不知道你听见没有。','坐下吧','我走了，你保重。','我想去「青丘」看看。'])assert.deepEqual(read(t,-2),[[-2,t]]);
});
test('typing motion and conversation in either order, with or without a reporting verb',()=>{
 assert.deepEqual(read('你好，我轻轻推开门，你在吗？',-2),[[-2,'你好'],[-1,'我轻轻推开门'],[-2,'你在吗？']]);
 assert.deepEqual(read('我走到船边，低声问道：“什么动静？”',-2),[[-1,'我走到船边，低声问道'],[-2,'什么动静？']]);
 assert.deepEqual(read('我慢慢靠近她，低声问道：你怎么了？',-2),[[-1,'我慢慢靠近她，低声问道'],[-2,'你怎么了？']]);
 assert.deepEqual(read('我抬头看着她 你是谁',-2),[[-1,'我抬头看着她'],[-2,'你是谁']]);
 assert.deepEqual(read('我向前走了两步你是谁',-2),[[-1,'我向前走了两步'],[-2,'你是谁']]);
 assert.deepEqual(read('我走近她说跟我来',-2),[[-1,'我走近她说'],[-2,'跟我来']]);
 assert.deepEqual(read('我想了想，答道好。',-2),[[-1,'我想了想，答道'],[-2,'好。']]);
});
test('speaker before and after quotes, role labels, unquoted multiple speakers and English prose',()=>{
 assert.deepEqual(read('云昭问道：有人吗？裴朔答道：有。'),[[-1,'云昭问道'],[0,'有人吗？'],[-1,'裴朔答道'],[1,'有。']]);
 assert.deepEqual(read('云昭（低声）：你听到了吗？\n【角色：裴朔】听到了。',-1),[[-1,'低声'],[0,'你听到了吗？'],[1,'听到了。']]);
 assert.deepEqual(read('“你在吗？”裴朔低声问。“在。”云昭轻声回答。'),[[1,'你在吗？'],[-1,'裴朔低声问。'],[0,'在。'],[-1,'云昭轻声回答。']]);
 assert.deepEqual(read('裴朔对云昭说：“跟我来。”他望向云昭，“走吧。”'),[[-1,'裴朔对云昭说'],[1,'跟我来。'],[-1,'他望向云昭'],[1,'走吧。']]);
 assert.deepEqual(read('«Don’t go,» Alice said. “I’ll come back,” Bob replied.'),[[2,'Don’t go,'],[-1,'Alice said.'],[3,'I’ll come back,'],[-1,'Bob replied.']]);
 assert.deepEqual(read('Alice sighs, then says hello.'),[[-1,'Alice sighs, then says'],[2,'hello.']]);
 assert.deepEqual(read('I walk to her. How are you?',-2),[[-1,'I walk to her.'],[-2,'How are you?']]);
});
test('written words, internal voices and sounds stay intact even on a named live reply',()=>{
 for(const t of ['船票上印着一行朱字。「青丘至人间，二人同行。」','门上写着：“禁止入内！”她心想：“糟了！”','“咚”的一声，门开了。','她在心中默念：“别怕。”'])assert.deepEqual(read(t,1),[[-1,t]]);
 assert.deepEqual(read('她心里想：“这可怎么办？”接着笑道：“没事。”'),[[-1,'她心里想：“这可怎么办？”接着笑道'],[0,'没事。']]);
 const malformed='.'.repeat(64000)+'x';
 assert.deepEqual(read(malformed,1),[[1,malformed]]);
});
test('a time clause introducing an instruction belongs to the same spoken greeting',()=>{
 const line='上船之前，先听一听水里的动静。';
 assert.deepEqual(read(line,0),[[0,line]]);
 assert.deepEqual(read(line,-1),[[-3,line]]);
 assert.deepEqual(read(line,0,true),[[0,line]]);
 assert.deepEqual(read('进门前，请先敲门。',1),[[1,'进门前，请先敲门。']]);
 assert.deepEqual(read('我上船之前，先听了听水里的动静。',-2),[[-1,'我上船之前，先听了听水里的动静。']]);
});
test('two quoted lines amid detailed ferry narration, including on unassigned live turns',()=>{
 const intro='她的指尖在船舷上敲了敲，起初只是散碎的轻响，这会儿却沉了下去，一声接一声，闷在木板底下。撑船的没有回头，只朝着船和岸沿之间的暗水扬了扬下巴。';
 const first='听见没，底下的水换向了。刚才还平，这会儿潮头刚往里顶，水撞桩子的声儿发闷了。';
 const aside='话音刚落，船帮侧面传来一声钝响，像是有什么湿透的硬物擦着木壳滑过去。他顺手抄起靠在舱边的竹篙，探进水里往外一别。水面上浮起一圈细碎的沫子，很快被风吹散。他把解开的麻绳随手盘在船头，竹篙在石阶缝里一抵，船帮便稳稳靠住岸沿，不再晃动。';
 const second='潮刚起，这会儿上船正好。';
 const text=intro+'“'+first+'”'+aside+'“'+second+'”';
 for(const speaker of [0,-1]){
  const who=speaker===-1?-3:speaker;
  const expected=[[-1,intro],[who,first],[-1,aside],[who,second]];
  assert.deepEqual(read(text,speaker),expected);
  assert.deepEqual(split(text,{actors,user:'船帮',speaker}).map(v=>[v.speaker,v.text]),expected);
 }
 assert.deepEqual(read('临川点点头。“该走了。”',-1),[[-1,'临川点点头。'],[-3,'该走了。']]);
 assert.deepEqual(read('临川答道：“我来了。”',-1),[[-1,'临川答道'],[-2,'我来了。']]);
});
