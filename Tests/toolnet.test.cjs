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
