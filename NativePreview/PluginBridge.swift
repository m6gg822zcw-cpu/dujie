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
  const canonical = name => name === 'chat:changed' ? 'chat:updated' : name;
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

  // Save whole snapshots, including private virtual files. Never resolve a path on disk.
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
  function update(key,map,k,value) {
    const next = dictionary(map);
    if (value === undefined) delete next[k];
    else next[k] = copy(value);
    if (JSON.stringify(next[k]) === JSON.stringify(map[k])) return;
    const limits = {storage:4096,variables:2048,settings:512};
    if (typeof TextEncoder !== 'undefined' && new TextEncoder().encode(JSON.stringify(next)).length > limits[key] * 1024)
      throw new Error('插件本地数据已超过容量限制，请先清理旧数据');
    post({op:'store',key,value:next});
    if (value === undefined) delete map[k];
    else map[k] = next[k];
  }
  const config = {
    get: k => copy(k === undefined ? settings : settings[k]),
    all: () => copy(settings),
    async set(k,v) {
      update('settings',settings,checked(k),v);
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
      post({op:'store',key:'storage',value:next});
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
    exists: async (p,o) => own(storage,fileKey(p,o)),
    async save(path,data,options) {
      update('storage',storage,fileKey(path,options),{data,encoding:options?.encoding || 'utf8'});
      return options?.scope === 'global' && !path.startsWith('plugin-global/') ? 'plugin-global/' + path : path;
    },
    delete: async (p,o) => update('storage',storage,fileKey(p,o),undefined),
    import:unsupported('外部文件导入'), export:unsupported('外部文件导出')
  };
  const rows = permissions.has('message') && Array.isArray(state.messages)
    ? state.messages.map(row => ({hidden:false,chatId,...row})) : [];
  const same = (a,b) => a != null && b != null && String(a) === String(b);
  const latest = [...rows].reverse().find(row => !row.hidden && row.role === 'assistant');
  const selected = state.action?.messageId != null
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
    update:unsupported('修改消息'), send:unsupported('发送消息'), delete:unsupported('删除消息')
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
  const api = {
    plugin,utils,toast,on,emit,i18n,storage:store,config,variable,variables:variable,file,
    app:{version:async()=>state.appVersion || '1.0'},
    chat:readOnly(chat),character:readOnly(state.character),user:persona,persona,message,messages:message,
    input:{get:async()=>permissions.has('input') ? state.input || '' : '',
      set:unsupported('修改输入框'),send:unsupported('发送消息')},
    preset:{...readOnly(null),import:unsupported('从插件导入预设')},
    lorebook:readOnly(null),regex:readOnly(null),
    generate:unsupported('模型生成'),image:{generate:unsupported('图片生成')},
    tts:{play:unsupported('语音播放'),stop:unsupported('语音播放')},
    network:{request:unsupported('插件联网'),fetch:unsupported('插件联网')}
  };
  api.v2 = {...api};
  window.tavo = window.Tavo = api;
  window.__springRun = async () => {
    try {
      const {kind,id} = state.action || {};
      if (!id) return;
      if (chat) await emit('chat:opened',{chatId});
      const group = ({sidebarActions:'sidebar',input:'inputActions',lastMessage:'lastMessageActions'})[kind] || kind;
      if (!['sidebar','inputActions','lastMessageActions'].includes(group)) throw new Error('无法识别插件动作');
      const last = group === 'lastMessageActions';
      if (last && !selected) throw new Error('请先选择一条可用的角色回复，并检查消息权限');
      const count = await emit(group + ':' + id,last ? {chatId,messageId:selected.id,role:selected.role} : undefined);
      if (!count) throw new Error('插件未注册该动作，请检查入口脚本');
    } catch(error) {
      await toast(error?.message || String(error));
    }
  };
})();
"""#
}

