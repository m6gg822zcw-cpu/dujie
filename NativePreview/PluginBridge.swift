enum PluginBridge {
    // The native host supplies a permission-filtered snapshot before this script runs.
    // Both the entry point and the panel share the event bus and private storage.
    static let script: String = #"""
(() => {
  'use strict';
  const copy = value => value == null ? value : JSON.parse(JSON.stringify(value));
  const state = copy(window.__spring || {});
  const permissions = new Set(state.permissions || []);
  const post = message => window.webkit.messageHandlers.spring.postMessage(copy(message));
  const rpc = async (op,args={}) => {
    if (!window.webkit?.messageHandlers?.springRPC) throw new Error('插件未连接到春庭');
    const result = await window.webkit.messageHandlers.springRPC.postMessage(copy({op,...args}));
    if (result?.problem) throw new Error(result.problem);
    return result?.value ?? null;
  };
  const toast = async value => post({op:'toast', text:String(value?.message ?? value?.text ?? value).slice(0,500)});
  const unsupported = feature => async () => { throw new Error('当前版本尚未接入' + feature); };
  const requirePermission = key => {
    if (!permissions.has(key)) throw new Error('请先授予插件权限 ' + key);
  };
  const own = (obj,key) => Object.prototype.hasOwnProperty.call(obj,key);
  const dictionary = obj => Object.assign(Object.create(null), obj || {});
  const schema = state.manifest?.contributes?.settings?.schema;
  const settings = dictionary(state.settings);
  for (const row of Array.isArray(schema) ? schema : []) {
    if (row?.key && !own(settings,row.key) && own(row,'default')) settings[row.key] = row.default;
  }
  const storage = dictionary(state.storage);
  const variables = dictionary(state.variables);
  const chat = state.chat?.id != null ? state.chat : null;
  const chatId = chat?.id;
  const locale = state.locale || 'zh-CN';
  const translations = dictionary(state.translations);
  const events = new Map();
  const canonical = name => ({'chat:changed':'chat:updated','input:before':'input:beforeSend',
    'input:submit':'input:beforeSend','generation:failed':'generation:error'})[name]||name;
  function on(name, handler) {
    if (!name || typeof handler !== 'function') throw new TypeError('插件事件格式无效');
    name = canonical(name);
    if (!events.has(name)) events.set(name,new Set());
    const list = events.get(name);
    list.add(handler);
    return () => list.delete(handler);
  }
  async function emit(name,data) {
    const handlers = Array.from(events.get(canonical(name)) || []);
    for (const fn of handlers) {
      if (data === undefined) await fn();
      else await fn(copy(data));
    }
    return handlers.length;
  }
  const action = kind => (id,fn) => on(kind + ':' + id,fn);
  const i18n = {
    locale, requestedLocale:locale,
    defaultLocale:state.manifest?.localization?.defaultLocale || locale,
    supportedLocales:Object.keys(state.manifest?.localization?.resources || {[locale]:true}),
    t(key,args={}) {
      key = key?.$t ?? key;
      return String(translations[key] ?? key).replace(/\{([\w.-]+)\}/g,
        (raw,k) => args && own(args,k) ? String(args[k]) : raw);
    },
    onChange: fn => on('i18n:changed',fn)
  };

  // Native writes update individual keys in the plugin's own namespace.
  const filePrefix = '__spring_file__:';
  const checked = key => {
    if (typeof key !== 'string' || !key || key.startsWith(filePrefix)) throw new TypeError('存储键无效');
    return key;
  };
  const scopeKey = scope => {
    const name = scope?.scope || scope || 'chat';
    if (name === 'global') return 'global';
    if (chatId == null) throw new Error('请先选择会话');
    return JSON.stringify([name,chatId]);
  };
  async function update(key,map,k,value) {
    const next = dictionary(map);
    if (value === undefined) delete next[k];
    else next[k] = copy(value);
    if (!state.rpc && JSON.stringify(next[k]) === JSON.stringify(map[k])) return;
    const limits = {storage:4096,variables:2048,settings:512};
    if (typeof TextEncoder !== 'undefined' && new TextEncoder().encode(JSON.stringify(next)).length > limits[key] * 1024)
      throw new Error('插件本地数据已超过容量限制，请先清理旧数据');
    if (state.rpc) await rpc('patch',{key,k,removing:value===undefined,field:value}); else post({op:'store',key,value:next});
    if (value === undefined) delete map[k];
    else map[k] = next[k];
  }
  const config = {
    get: k => copy(k === undefined ? settings : settings[k]),
    all: () => copy(settings),
    async set(k,v) {
      await update('settings',settings,checked(k),v);
      await emit('config:changed',{key:k,value:v,config:settings});
    }
  };
  const store = {
    get: async k => copy(storage[checked(k)]),
    set: async (k,v) => update('storage',storage,checked(k),v),
    remove: async k => update('storage',storage,checked(k),undefined),
    list: async () => Object.keys(storage).filter(k=>!k.startsWith(filePrefix)),
    async clear() {
      const keys = await store.list();
      const next = dictionary(storage);
      for (const k of keys) delete next[k];
      if (state.rpc) await rpc('clear'); else post({op:'store',key:'storage',value:next});
      for (const k of keys) delete storage[k];
    }
  };
  store.delete = store.remove;
  store.keys = store.list;
  const variableKey = (k,scope) => {
    requirePermission('variable');
    return JSON.stringify([scopeKey(scope),checked(k)]);
  };
  const variable = {
    get: async (k,s) => copy(variables[variableKey(k,s)] ?? null),
    set: async (k,v,s) => update('variables',variables,variableKey(k,s),v),
    remove: async (k,s) => update('variables',variables,variableKey(k,s),undefined)
  };
  variable.delete = variable.unset = variable.remove;
  const fileKey = (path,options) => {
    requirePermission('file');
    // A returned global path must remain usable when callers omit the scope.
    const global = checked(path).startsWith('plugin-global/');
    return filePrefix + JSON.stringify([scopeKey(global ? 'global' : options?.scope),
      global ? path.slice('plugin-global/'.length) : path]);
  };
  const file = {
    async load(p,o) {
      if(state.rpc && p?.startsWith('files/global/')) return rpc('mediaLoad',{path:p,asURL:o?.encoding==='dataUrl'});
      const record = storage[fileKey(p,o)];
      if (record == null) return null;
      if (o?.encoding === 'dataUrl' && record.encoding === 'base64') {
        const types = {png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',
          avif:'image/avif',mp4:'video/mp4',webm:'video/webm'};
        const mime = types[p.split('.').pop().toLowerCase()] || 'application/octet-stream';
        return 'data:' + mime + ';base64,' + record.data;
      }
      return copy(record.data);
    },
    exists: async (p,o) => state.rpc && p?.startsWith('files/global/') ? rpc('mediaExists',{path:p}) : own(storage,fileKey(p,o)),
    async save(path,data,options) {
      if(state.rpc && options?.encoding==='base64' && /\.(webp|png|gif|jpg|jpeg)$/i.test(path)) return rpc('mediaSave',{data,path});
      await update('storage',storage,fileKey(path,options),{data,encoding:options?.encoding || 'utf8'});
      return options?.scope === 'global' && !path.startsWith('plugin-global/') ? 'plugin-global/' + path : path;
    },
    delete: async (p,o) => state.rpc && p?.startsWith('files/global/') ? rpc('mediaRemove',{path:p}) : update('storage',storage,fileKey(p,o),undefined),
    import:unsupported('外部文件导入'), export:unsupported('外部文件导出')
  };
  const rows = permissions.has('message') && Array.isArray(state.messages)
    ? state.messages.map(row => ({hidden:false,chatId,...row})) : [];
  const same = (a,b) => a != null && b != null && String(a) === String(b);
  const latest = [...rows].reverse().find(row => !row.hidden && row.role === 'assistant');
  let selected = state.action?.messageId != null
    ? rows.find(row => same(row.id,state.action.messageId)) : latest;
  function range(index) {
    if (typeof index === 'number') {
      const row = rows[index < 0 ? rows.length + index : index];
      return row ? [row] : [];
    }
    if (!Array.isArray(index) || !index.length) return rows;
    const [from=0,until=-1] = index;
    const last = until < 0 ? rows.length + until : until;
    return rows.slice(from,Math.max(0,last + 1));
  }
  const message = {
    current:async () => copy(selected ?? null),
    get:async id => copy(rows.find(m=>same(m.id,id)) ?? null),
    async find(index=[],filter={}) {
      if (index && typeof index === 'object' && !Array.isArray(index)) filter = index;
      return copy(range(index).filter(row => (filter?.role == null || row.role === filter.role)
        && (filter?.hidden == null || !!row.hidden === filter.hidden)));
    },
    async update(value,patch) {
      const id=typeof value==='object' ? value.id:value;
      const old=rows.find(row=>same(row.id,id));
      if (!old) throw new Error('消息已不在当前会话');
      const content=typeof value==='object' ? value.content:patch?.content;
      await rpc('messageUpdate',{id,content,previous:old.content});
      old.content=old.text=old.message=content;
      await emit('message:updated',copy(old));
      return copy(old);
    }, send:unsupported('发送消息'), delete:unsupported('删除消息')
  };
  message.all = () => message.find();
  const readOnly = value => {
    const current = value && Object.keys(value).length ? value : null;
    return {
      current:async () => copy(current),
      get:async id => copy(id == null || same(id,current?.id) ? current : null),
      all:async () => current ? [copy(current)] : [],
      update:unsupported('修改会话或角色数据')
    };
  };
  const plugin = {
    id:state.id,pluginId:state.id,name:state.name,version:state.version,
    manifest:copy(state.manifest),fragmentId:state.fragmentId ?? null,
    callerMessageId:selected?.id ?? null, config,storage:store,store,i18n,
    on,emit,off:(name,fn)=>events.get(canonical(name))?.delete(fn),
    onSidebarAction:action('sidebar'),onInputAction:action('inputActions'),
    onLastMessageAction:action('lastMessageActions')
  };
  const utils = {
    toast,openUrl:unsupported('外部链接'),preview:unsupported('图片预览'),
    async ask(options) {
      const answer = window.prompt(String(options?.question ?? options),options?.defaultValue || '');
      return answer == null ? {status:'cancelled'} : {status:'answered',answer};
    },
    alert: async text => window.alert(String(text)),
    confirm: async text => window.confirm(String(text))
  };
  const persona = readOnly(state.user);
  const preset={
    all:async()=>copy(state.presets||[]),list:async()=>copy(state.presets||[]),
    current:async()=>copy(chat?.preset||null),
    get:async id=>copy((state.presets||[]).find(p=>same(p.id,id))||null),
    import:async source=>{
      const item=await rpc('presetImport',{text:typeof source==='string'?source:JSON.stringify(source)});
      state.presets=state.presets||[];state.presets.push(item);return item.id;
    }
  };
  const chatAPI=readOnly(chat);
  chatAPI.update=async value=>{
    if(!same(value?.id,chatId)||!value?.preset) throw new Error('仅支持更换本次会话预设');
    await rpc('presetActivate',{id:value.preset});
    chat.preset=await preset.get(value.preset);
    return copy(chat);
  };
  const listAPI=key=>({
    all:async()=>copy(state[key]||[]),list:async()=>copy(state[key]||[]),
    get:async id=>copy((state[key]||[]).find(row=>same(row.id,id))||null)
  });
  async function proxy(url,options={}) {
    if(options.signal?.aborted) throw new Error('已取消');
    const headers=Object.fromEntries(new Headers(options.headers||{}));
    const response=await rpc('network',{url:String(url),method:options.method||'GET',headers,body:options.body??null});
    if(options.signal?.aborted) throw new Error('已取消');
    const data=Uint8Array.from(atob(response.base64),c=>c.charCodeAt(0));
    return new Response(response.status===204 ? null:data,{status:response.status,headers:response.headers});
  }
  if (state.rpc && permissions.has('network')) {
    const local=window.fetch.bind(window);
    window.fetch=async(input,o={})=>{
      const url=typeof input==='string'?input:input?.url||String(input);
      if(!/^https?:/i.test(url))return local(input,o);
      if (typeof Request!=='undefined' && input instanceof Request) {
        const method=o.method||input.method;
        const body=o.body??(['GET','HEAD'].includes(method)?null:await input.clone().text());
        return proxy(url,{method,body,signal:input.signal,headers:input.headers,...o});
      }
      return proxy(url,o);
    };
  }
  const api = {
    plugin,utils,toast,on,emit,i18n,storage:store,config,variable,variables:variable,file,
    app:{version:async()=>state.appVersion || '1.0'},
    chat:chatAPI,character:readOnly(state.character),user:persona,persona,message,messages:message,
    input:{get:async()=>permissions.has('input') ? state.input || '' : '',
      set:unsupported('修改输入框'),send:unsupported('发送消息')},
    preset,
    lorebook:listAPI('lorebook'),regex:listAPI('regex'),
    generate:async(prompt,options)=>rpc('generate',{prompt,options}),image:{generate:async(prompt,options)=>rpc('image',{prompt,options})},
    tts:{play:unsupported('语音播放'),stop:unsupported('语音播放')},
    network:{request:async options=>rpc('network',{...options}),fetch:proxy}
  };
  api.v2 = {...api};
  window.tavo = window.Tavo = api;
  window.__springEvent = async (kind,input) => {
    const payload={...(input||{}),chatId};
    if(kind==='message:added' && permissions.has('message') && payload.messageId) {
      const row = rows.find(m=>same(m.id,payload.messageId));
      const current = {id:payload.messageId,chatId,role:payload.role,content:payload.content,
        text:payload.content,message:payload.content,hidden:false};
      if(row) Object.assign(row,current); else rows.push(current);
      if(payload.role==='assistant') {
        selected = row||current;
        plugin.callerMessageId=selected.id;
      }
      payload.message=copy(row||current);
    }
    let text=String(payload.text||'');
    const context=[];
    for(const fn of Array.from(events.get(kind)||[])) {
      const additions=[];
      try {
        const event={...payload,text};
        if(kind==='generation:prepare') event.addContext=row=>{
          if(!row||typeof row.text!=='string'||!row.text.trim()||row.text.length>100000) throw new Error('插件上下文无效');
          const pos=typeof row.position==='string'?row.position:row.position?.type;
          additions.push({content:row.text,role:['assistant','system','user'].includes(row.role)?row.role:'user',
              position:pos||'afterMainPrompt',depth:String(Math.max(0,Number(row.position?.depth??1)||0))});
        };
        const result=await fn(event);
        const next=typeof result==='string'?result:result?.text??event.text;
        if(kind==='input:beforeSend' && permissions.has('input')) state.input=next;
        if(typeof next==='string'&&next.length<=500000){
          text=next;context.push(...additions);
        }
      } catch(e) {await toast(e.message||String(e))}
    }
    return {text,context};
  };
  window.__springRun = async () => {
    try {
      if(state.inline && window.ResizeObserver && document.body) {
        const observer=new ResizeObserver(()=>post({op:'height',value:Math.ceil(document.body.getBoundingClientRect().height)}));
        observer.observe(document.body);
      }
      const {kind,id} = state.action || {};
      if (chat && !state.inline) await emit('chat:opened',{chatId});
      if (!id) return;
      const group = ({sidebarActions:'sidebar',input:'inputActions',lastMessage:'lastMessageActions'})[kind] || kind;
      if (!['sidebar','inputActions','lastMessageActions'].includes(group)) throw new Error('无法识别插件动作');
      const last = group === 'lastMessageActions';
      if (last && !selected) throw new Error('请先选择一条可用的角色回复，并检查消息权限');
      const count = await emit(group + ':' + id,last ? {chatId,messageId:selected.id,role:selected.role} : undefined);
      if (!count) throw new Error('插件未注册该动作，请检查入口脚本');
    } catch(error) {
      await toast(error?.message || String(error));
      if(state.rpc)throw error;
    }
  };
})();
"""#
}

