'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(__dirname + '/../Web/core.js', 'utf8');
const start = source.indexOf('/* 渡界 · OpenAI 兼容传输层');
const end = source.indexOf('/* 渡界 · 文本消息的 Gemini',start);
assert(start >= 0 && end > start);
const program = new vm.Script(source.slice(start,end));
const apiToken = 'sensitive_test_auth_123';
const base = 'https://service.example.test';
const run = async (input,settings={})=>{
  const raw = typeof input === 'string' ? input : JSON.stringify(input);
  const env = {window:{},URL,AbortController,TextDecoder,setTimeout,clearTimeout,fetch:async (_url,init)=>{
    assert.equal(JSON.parse(init.body).acceptTools,undefined);
    const bytes = new TextEncoder().encode(raw);
    return new Response(new ReadableStream({start(c){
      for(let i=0;i<bytes.length;i++)c.enqueue(bytes.slice(i,i+1));
      c.close();
    }}));
  }};
  program.runInNewContext(env);
  const result = await env.window.DJNet.request({url:base,key:'Bearer '+apiToken,body:{model:'mock',messages:[]},acceptTools:true,...settings});
  return JSON.parse(JSON.stringify(result));
};
const call = (id='call_a',name='read_book',args='{}')=>({id,type:'function',function:{name,arguments:args}});
const answer = (calls,finish_reason='tool_calls',extra={})=>({
  choices:[{message:{role:'assistant',content:null,tool_calls:calls,...extra},finish_reason}],usage:{total_tokens:12}
});
const sse = (...items)=>items.map(item=>'data: '+(typeof item==='string'?item:JSON.stringify(item))).join('\r\n\r\n')+'\r\n\r\n';
const event = (parts,finish_reason=null,extra={})=>({choices:[{index:0,delta:{tool_calls:parts,...extra},finish_reason}]});
const first={...call('call_a','rea','{"name":'),index:0};
const next={index:0,function:{name:'d_book',arguments:'"渡口🦊"}'}};
const other={index:1,...call('call_b','roll','{"n":')};
const tail={index:1,function:{arguments:'1}'}};

test('tool mode is opt-in, ordinary replies preserve text-only behavior',async()=>{
  for (const flag of [false,undefined,1,'true']) {
    await assert.rejects(run(answer([call()]),{acceptTools:flag}),/工具调用/);
  }
  await assert.rejects(run(sse(event([first]),event([next],'tool_calls'),'[DONE]'),{acceptTools:false}),/工具调用/);
  assert.deepEqual(await run(answer(undefined,'stop',{content:'已完成',reasoning_content:'internal'})),{text:'已完成',finishReason:'stop',usage:{total_tokens:12}});
  await assert.rejects(run(answer([call()],'length')),/长度/);
  await assert.rejects(run(answer([call()],'content_filter')),/过滤/);
});
test('JSON accepts tool-only message and keeps exact argument text and optional opaque continuation',async()=>{
  const tools=[call(),call('call_b','roll','{ "n": 1 }')],deltas=[];
  const result=await run(answer(tools,'tool_calls',{reasoning_content:'provider-continuation'}),{onDelta:t=>deltas.push(t)});
  assert.deepEqual(result,{text:'',finishReason:'tool_calls',toolCalls:tools,reasoningContent:'provider-continuation',usage:{total_tokens:12}});
  assert.deepEqual(deltas,[]);
  assert.equal((await run(answer([call()],'tool_calls',{content:'先查资料。'}))).text,'先查资料。');
});
test('interleaved SSE functions, fragmented UTF8, reasoning, text and final usage',async()=>{
  const deltas=[];
  const result=await run(sse(
    event(null,null,{reasoning_content:'part1-'}),
    event([other,first],null,{reasoning_content:'part2',content:'请稍候'}),
    event([next,tail]),event(undefined,'tool_calls'),
    {choices:[],usage:{total_tokens:8}},'[DONE]'
  ),{onDelta:t=>deltas.push(t)});
  assert.deepEqual(result,{text:'请稍候',finishReason:'tool_calls',usage:{total_tokens:8},reasoningContent:'part1-part2',
    toolCalls:[call('call_a','read_book','{"name":"渡口🦊"}'),call('call_b','roll','{"n":1}')]});
  assert.deepEqual(deltas,['请稍候']);
});
test('reject truncated payloads, mismatched indexes, missing IDs, invalid args and unsupported tool types',async()=>{
  for(const raw of [
    answer([]),answer(undefined),answer([call(),'other']),answer([call(),call()]),
    answer([{...call(),type:'other'}]),answer([call('')]),answer([call('x','','{}')]),
    ...['{','[]','null','1','"a"','{"n":1e500}',{},null].map(x=>answer([call('x','roll',x)])),
    answer([call()],'stop',{content:'done'}),answer([call()],null),
    sse(event([first]),event([next]),'[DONE]'), sse(event([first]),event([next])),
    sse(event([first]),event(null,'tool_calls'),'[DONE]'),
    sse(event([first]),event([{...next,id:'changed'}],'tool_calls')),
    sse(event([first,first]),event([next],'tool_calls')),
    sse(event([other]),event([tail],'tool_calls')),
    sse(event([first]),event([next],'tool_calls'),event([next])),
    sse(event([call()],'tool_calls')),sse(event([{index:-1,...call()}],'tool_calls'))
  ])await assert.rejects(run(raw),/工具|不完整/);
});
test('tool metadata and provider continuation reject credential echoes even split or escaped',async()=>{
  for(const raw of [
    answer([call(apiToken)]),answer([call('id',apiToken)]),
    answer([call('id','roll',JSON.stringify({value:apiToken}))]),
    answer([call('id','roll','{"value":"\\u0073ensitive_test_auth_123"}')]),
    answer([call()],'tool_calls',{reasoning_content:'echo '+apiToken}),
    sse(event([first],null,{reasoning_content:apiToken.slice(0,4)}),event([next],'tool_calls',{reasoning_content:apiToken.slice(4)})),
    sse(event([{...first,function:{name:'roll',arguments:'{"x":"'+apiToken.slice(0,9)}}]),
      event([{index:0,function:{arguments:apiToken.slice(9)+'"}'}}],'tool_calls'))
  ])await assert.rejects(run(raw),e=>/敏感/.test(e.message)&&!String(e).includes(apiToken));
});

// Feed native packets manually. An endpoint that has not yet sent its next
// event or EOF must already have produced its first callback in the chat.
const native = fs.readFileSync(__dirname+'/../Web/native.js','utf8');
const tools = fs.readFileSync(__dirname+'/../Web/tools.js','utf8');
const providers = source.slice(start,source.indexOf('/* 渡界 · 世界书向量',end));
function bridgeHarness(){
  const requests=[], cancelled=[];
  const env={
    URL, Headers, Request, Response, AbortController, DOMException, ReadableStream,
    TextDecoder, setTimeout, clearTimeout, document:{body:{}}, location:{href:base},
    lib:{services:{toolsEnabled:true,mcp:{url:base},tools:[{enabled:true,name:'read_book',spec:{name:'read_book'}}]}},
    frontNonce:()=>String(requests.length+1), frontId:()=>1, copyOf:structuredClone,
    secrets:[], vectorSecret:'', djMCP:async()=>({content:'渡口'}),
    djFileDecode64:value=>new Uint8Array(Buffer.from(value,'base64')),
    webkit:{messageHandlers:{dujie:{async postMessage({kind,args}){
      if(kind==='request')requests.push(args);
      if(kind==='cancel')cancelled.push(args.id);
    }}}}
  };
  env.window=env;
  vm.runInNewContext([providers,native,tools,'window.fetch=djFetch'].join('\n'),env);
  function receive(kind,data={}){
    env.djNetEvent({id:requests.at(-1).id,kind,...data});
  }
  function headers(){ receive('headers',{status:200,headers:{'content-type':'text/event-stream'}}) }
  function send(value){
    const bytes=Buffer.from(value);
    // Deliberately break across both UTF-8 codepoint and SSE boundaries.
    for(let i=0;i<bytes.length;i+=2)receive('data',{data:bytes.subarray(i,i+2).toString('base64')});
  }
  return {requests,cancelled,headers,send,receive,env};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
for(const provider of ['openai','claude','gemini']){
  test(provider+' delivers each native SSE prefix before the next packet, including after a tool call',async()=>{
    const b=bridgeHarness(), ctrl=new AbortController(), deltas=[];
    const payload={stream:true,model:'mock',messages:[{role:'user',content:'你听见了什么？'}]};
    if(provider==='openai')b.env.djToolAttach({provider},payload);
    const body=b.env.DJProvider.build(payload,provider);
    const result=b.env.djChatRequest({provider,url:base,model:'mock',body,stream:true,signal:ctrl.signal,
      onDelta:(part,full)=>deltas.push([part,full])},{},'mock');
    try{
      if(provider==='openai'){
        b.headers();
        b.send(sse(event([first]),event([next],'tool_calls'),'[DONE]'));
        b.receive('done');
        await tick();
        assert.equal(b.requests.length,2);
        assert.equal(JSON.parse(b.requests[1].body).messages.at(-1).role,'tool');
        assert.deepEqual(deltas,[]);
      }
      const req=b.requests.at(-1);
      assert.ok(b.requests.every(r=>r.headers.accept==='text/event-stream'));
      if(provider==='gemini')assert.match(req.url,/streamGenerateContent\?alt=sse$/);
      else assert.equal(JSON.parse(req.body).stream,true);
      const chunk=text=>provider==='gemini'?{candidates:[{content:{parts:[{text}]}}]}:
        provider==='claude'?{type:'content_block_delta',delta:{type:'text_delta',text}}:
        event(undefined,null,{content:text});
      b.headers();
      b.send(sse(chunk('水里🦊')));
      await tick();
      assert.deepEqual(deltas,[['水里🦊','水里🦊']]);
      b.send(sse(chunk('有声音。')));
      await tick();
      assert.deepEqual(deltas[1],['有声音。','水里🦊有声音。']);
      b.send(sse(provider==='gemini'?{candidates:[{finishReason:'STOP'}]}:
        provider==='claude'?{type:'message_stop'}:event(undefined,'stop'),'[DONE]'));
      b.receive('done');
      assert.equal((await result).text,'水里🦊有声音。');
    }finally{ctrl.abort();await result.catch(()=>{})}
  });
}
test('cancelling a live bridge response ignores late packets and cancels the native request',async()=>{
  const b=bridgeHarness(), ctrl=new AbortController(), deltas=[];
  const result=b.env.DJNet.request({url:base,body:{stream:true,messages:[]},signal:ctrl.signal,onDelta:d=>deltas.push(d)});
  b.headers();
  b.send(sse(event(null,null,{content:'第一段'})));
  await tick();
  ctrl.abort();
  b.send(sse(event(null,'stop',{content:'迟到的数据'}),'[DONE]'));
  await assert.rejects(result,{name:'AbortError'});
  assert.deepEqual(deltas,['第一段']);
  assert.deepEqual(b.cancelled,['1']);
});
