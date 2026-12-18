(() => {
  'use strict';
  const MiB = 1024 * 1024;
  const clean = (v, n = 8000) => (typeof v === 'string' || typeof v === 'number')
    ? String(v).replace(/\r\n?/g, '\n').replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, '').trim().slice(0, n) : '';
  const first = (...vals) => vals.find(v => clean(v, 1)) ?? '';
  const compact = (v, n) => clean(v, n).replace(/\s+/g, ' ');
  const record = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const values = v => Array.isArray(v) ? v : record(v) ? Object.values(v) : [];
  const utf8 = new TextDecoder('utf-8', {fatal: true});

  function parseJSON(text) {
    try { return JSON.parse(text.trim()); }
    catch { throw new Error('无法解析 JSON，请检查文件格式和编码。'); }
  }

  function parseText(text, isWorld) {
    const fields = {
      name: isWorld ? '世界名|世界名称|名称|name' : '姓名|名字|角色|角色名|名称|name',
      title: '身份|称号|头衔|title', desc: '介绍|简介|描述|人物介绍|角色描述|description|desc',
      setting: '背景|设定|世界观|世界设定|setting', place: '地点|位置|place|location',
      time: '时间|年代|时代|time', opening: '开场|开局|开场白|第一条消息|first_mes|opening'
    };
    const labels = Object.entries(fields).flatMap(([field, keys]) => keys.split('|').map(k => [k, field]));
    const keys = new Map(labels);
    const names = [...keys.keys()].join('|');
    const pattern = new RegExp('^(?:#+\\s*)?(?:【(' + names + ')】[:：]?|(' + names + ')\\s*[:：])\\s*(.*)$', 'i');
    const fallback = isWorld ? 'setting' : 'desc';
    let current = fallback;
    const out = {};
    for (const [i, raw] of text.split('\n', 100000).entries()) {
      const line = raw.trim(), hit = line.match(pattern);
      if (hit) {
        current = keys.get((hit[1] || hit[2]).toLowerCase());
        out[current] = out[current] ? out[current] + '\n' + hit[3] : hit[3];
      } else if (!i && /^[#\s]*[\p{L}\p{N}· _-]{1,16}$/u.test(line) && text.includes('\n')) {
        out.name = line.replace(/^#+\s*/, '');
        current = fallback;
      } else {
        if (out[current] && ['name', 'title', 'place', 'time'].includes(current)) current = fallback;
        out[current] = out[current] ? out[current] + '\n' + raw : raw;
      }
    }
    return out;
  }

  async function readPNG(file) {
    const bytes = new Uint8Array(await file.arrayBuffer()), view = new DataView(bytes.buffer);
    if (bytes.length < 33 || ![137,80,78,71,13,10,26,10].every((v,i) => bytes[i] === v)) {
      throw new Error('文件不是有效的 PNG 角色卡。');
    }
    const w = view.getUint32(16), h = view.getUint32(20);
    if (!w || !h || w > 8192 || h > 8192 || w*h > 20000000) throw new Error('角色卡图片分辨率过高。');
    let card;
    for (let pos = 8; pos + 12 <= bytes.length;) {
      const size = view.getUint32(pos);
      if (size > bytes.length - pos - 12) throw new Error('PNG 数据不完整，请重新导出角色卡。');
      const type = String.fromCharCode(...bytes.subarray(pos+4, pos+8));
      const data = bytes.subarray(pos+8, pos+8+size);
      pos += size + 12;
      if (type === 'IEND') break;
      if (!['tEXt', 'iTXt'].includes(type) || size > 8*MiB) continue;
      const split = data.indexOf(0);
      if (![4,5].includes(split)) continue;
      const key = String.fromCharCode(...data.subarray(0, split)).toLowerCase();
      if (!['chara', 'ccv3'].includes(key)) continue;
      let start = split + 1;
      if (type === 'iTXt') {
        if (data[start] !== 0) continue;
        start = data.indexOf(0, start+2) + 1;
        if (!start || !(start = data.indexOf(0, start) + 1)) continue;
      }
      try {
        const raw = utf8.decode(data.subarray(start)).trim();
        const value = parseJSON(raw.startsWith('{') ? raw : utf8.decode(Uint8Array.from(atob(raw), c => c.charCodeAt(0))));
        if (record(value)) { card = value; if (key === 'ccv3') break; }
      } catch { /* A second card chunk may still be valid. */ }
    }
    if (!card) throw new Error('图片中未找到可读取的 chara 或 ccv3 数据，请选择带角色设定的 PNG 卡。');
    const avatar = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('无法读取角色头像。'));
      r.readAsDataURL(file.slice(0, file.size, 'image/png'));
    });
    return {data:card, avatar};
  }

  async function load(file, isWorld) {
    if (!file || !file.size) throw new Error('请选择一个有内容的文件。');
    const ext = file.name.split('.').pop().toLowerCase();
    const name = compact(file.name.replace(/\.[^.]+$/, ''), 36);
    if (ext === 'png' && !isWorld) {
      if (file.size > 16*MiB) throw new Error('PNG 角色卡需小于 16 MB。');
      return {name, ...await readPNG(file)};
    }
    if (!['json','txt'].includes(ext)) throw new Error(isWorld ? '世界观支持 JSON 和 TXT。' : '角色支持 JSON、TXT 和 PNG 角色卡。');
    if (file.size > 8*MiB) throw new Error('文字文件需小于 8 MB。');
    const bytes = await file.arrayBuffer();
    let text;
    try { text = utf8.decode(bytes); }
    catch {
      try { text = new TextDecoder('gb18030', {fatal:true}).decode(bytes); }
      catch { throw new Error('无法识别文件编码，请保存为 UTF-8。'); }
    }
    text = clean(text, 8*MiB);
    if (!text) throw new Error('文件里没有可读取的文字。');
    if (ext === 'json') return {name, data: parseJSON(text)};
    if (/^[{\[]/.test(text) && /[}\]]$/.test(text)) {
      try { return {name, data: parseJSON(text)}; } catch { /* Brackets may be part of a story. */ }
    }
    return {name, data: parseText(text,isWorld)};
  }

  async function world(file) {
    const {data: raw, name} = await load(file,true);
    const d = [raw?.world, raw?.world_info, raw?.data, raw].find(record) || {};
    const book = d.character_book || d.world_book || d;
    const entries = values(Array.isArray(raw) ? raw : book.entries ?? raw?.entries);
    let setting = clean(first(d.setting, d.worldview, d.world, d.background, d.content, d.scenario, d['世界观'], d['设定'], d['背景'], typeof raw === 'string' ? raw : ''),64000);
    for (const e of entries) {
      if (setting.length >= 64000) break;
      if (!e || e.disable === true || e.enabled === false || e.disabled === true) continue;
      const content = clean(first(e.content, e.text, e.description, e), 64000);
      if (!content) continue;
      const label = compact(first(e.comment, e.name, e.title, e.keys?.[0], e.key?.[0]), 80);
      setting += (setting ? '\n\n' : '') + (label ? '【'+label+'】\n' : '') + content;
    }
    const synopsis = first(d.desc, d.description, d.summary, d.intro, d['简介'], d['描述'], raw?.description);
    if (!setting) setting = clean(synopsis,64000);
    const desc = clean(synopsis, 240);
    const opening = clean(first(d.opening, d.first_mes, d.start, d['开场白']),4000);
    if (!setting && !desc && !opening) throw new Error('没有找到世界设定或启用的世界书条目。');
    return {
      name: compact(first(d.name,d.title,d['世界名'],d['世界名称'],d['名称'],book.name,raw?.name,name,'新世界'),36),
      desc: desc || compact(setting || opening, 120), setting: setting.slice(0,64000) || desc,
      place: compact(first(d.place,d.location,d['地点']), 40),
      time: compact(first(d.time,d.era,d['时间']), 32), opening
    };
  }

  async function cast(file) {
    const {data:raw, name, avatar} = await load(file,false);
    const list = avatar ? [raw] : [raw, raw?.characters, raw?.cast, raw?.roles, raw?.['角色'], raw?.data, raw?.data?.characters].find(Array.isArray) || [raw?.character || raw];
    if (list.length > 60) throw new Error('一次最多导入 60 位角色，请分批选择。');
    if (!list.length) throw new Error('角色列表为空。');
    return list.map((item,i) => {
      const d = record(item?.data) ? item.data : item;
      if (!record(d)) throw new Error('第 '+(i+1)+' 位角色缺少设定。');
      const role = compact(first(d.name,d.char_name,d.character_name,d['姓名'],d['角色名'],d['名字'],d['名称'],item.name),32);
      const title = compact(first(d.title,d.identity,d.occupation,d.role,d['身份'],d['称号']), 32);
      const desc = [first(d.desc,d.description,d.char_persona,d.persona,d.profile,d['描述'],d['简介']), first(d.setting,d['设定'])].map(s=>clean(s,262144)).filter(Boolean).join('\n');
      const opening = clean(first(d.opening,d.first_mes,d.first_message,d.greeting,d.char_greeting,d['开场白']),4000);
      if (!role && (!desc && !opening || list.length > 1)) throw new Error('第 '+(i+1)+' 位角色缺少姓名或可读取的介绍。');
      return {name:role || name || '新角色', title, desc, opening,personality:clean(first(d.personality,d['性格']),80000),scenario:clean(first(d.scenario,d['背景']),80000),examples:clean(first(d.mes_example,d.examples),130000),nickname:compact(d.nickname,48),charVersion:clean(d.character_version,100),creatorNotes:clean(d.creator_notes,50000),depthPrompt:clean(d.extensions?.depth_prompt?.prompt,100000),noteDepth:Math.max(0,Number(d.extensions?.depth_prompt?.depth??4)||0),noteRole:['user','assistant','system'].includes(d.extensions?.depth_prompt?.role)?d.extensions.depth_prompt.role:'system',embeddedRegex:d.extensions?.regex_scripts||d.extensions?.regexScripts||d.regex_scripts||d.regexEntries||d.regexes||null,cardbook:d.character_book||d.world_book||null,systemPrompt:clean(d.system_prompt,130000),postHistory:clean(d.post_history_instructions,130000),...(avatar ? {avatar} : {})};
    });
  }

  window.DujieImport = {world, cast, load};
})();

/* 渡界 · 世界书。只处理本地纯数据，输入内容交给预设渲染器展开，绝不执行导入的脚本。 */
(() => {
  'use strict';
  const record = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const str = (x, fallback = '') => typeof x === 'string' || typeof x === 'number' ? String(x) : fallback;
  const bool = (x, d = false) => x == null || x === '' ? d : ![false,0,'0','false','no','off'].includes(typeof x === 'string' ? x.toLowerCase() : x);
  const int = (x, d = 0, min = 0, max = 1e9) =>
    x == null || x === '' || !Number.isFinite(+x) ? d : Math.max(min, Math.min(max, Math.trunc(+x)));
  const list = x => Array.from(new Set((Array.isArray(x) ? x : str(x).split(/[,，\r\n]/)).map(s => str(s).trim()).filter(Boolean)));
  function keyList(input){
    if(Array.isArray(input))return list(input);
    // One template or /regex/ per line can contain commas as part of its syntax.
    return list(str(input).split(/\r?\n/).flatMap(line=>{
      const t=line.trim();
      return t.includes('<%')||t.includes('{{')||/^\/.+\/[igmsu]*$/.test(t)?[t]:t.split(/[,，]/);
    }));
  }
  const uuid = () => globalThis.crypto?.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const n = Math.floor(Math.random()*16);
    return (c === 'x' ? n : (n & 3) | 8).toString(16);
  });
  const positions = ['before','after','noteBefore','noteAfter','depth','exampleBefore','exampleAfter'];
  const aliases = ['lorebookBefore','lorebookAfter','lorebookAfter','lorebookAfter','atDepth','topOfExampleMessages','bottomOfExampleMessages'];
  const extraPos = new Map([['before_char','before'],['after_char','after'],['worldInfoBefore','before'],['worldInfoAfter','after'],['absolute','depth'],['ANTop','noteBefore'],['ANBottom','noteAfter'],['EMTop','exampleBefore'],['EMBottom','exampleAfter']]);
  const roleNames = ['system','user','assistant'];
  const conditions = ['andAny','notAll','notAny','andAll','none'];
  const pos = s => positions.includes(s) ? s : extraPos.get(s) || positions[aliases.indexOf(s)] || positions[int(s,-1,-1,7)] || 'before';
  const role = s => roleNames.includes(s) ? s : roleNames[int(s,0,0,3)] || 'system';
  const extra = (obj,fields) => Object.fromEntries(Object.entries(obj).filter(([k]) => !fields.has(k) && !['__proto__','constructor','prototype'].includes(k)));
  const bookFields = new Set('name title id enabled entries scanDepth scan_depth recursive recursive_scanning _extra shelfId folders'.split(' '));
  const entryFields = new Set(('id uid identifier name title comment enabled disable disabled strategy constant vectorized keywords key keys keysecondary secondaryKeys secondary_keys secondaryKeywords '+
    'secondaryKeywordStrategy selective selectiveLogic logic position injectionPosition priority depth injectionDepth role injectionRole insertion_order order scanDepth scan_depth probability useProbability '+
    'content text caseSensitive case_sensitive matchWholeWord matchWholeWords wholeWords sticky cooldown delay ignoreBudget excludeRecursion preventRecursion delayUntilRecursion use_regex useRegex group groupWeight groupOverride _extra folderId').split(' '));

  // A named folder is a UI category. It never replaces the CCv3 inclusion group.
  // Keep identical ordered entries even when a folder is collapsed or disabled.
  const groupKey=v=>str(v).trim().slice(0,128);
  const validKey=v=>/^[A-Za-z0-9_-]{1,128}$/.test(v)&&!['prototype','constructor','__proto__'].includes(v);
  function readFolders(src,rows,book){
    const folderData=src.extensions?.dujieFolders??src.folders??src.entryGroups??src.entry_groups??src.groups;
    const folders=[],byId=new Map(),byName=new Map();
    function addFolder(source,label,flags={}){
      source=groupKey(source);
      label=str(label).trim().slice(0,128)||source;
      if(!label)return '';
      if(source&&byId.has(source))return byId.get(source);
      let id=validKey(source)?source:uuid();
      const g={id,name:label,enabled:bool(flags.enabled,!flags.disabled),collapsed:bool(flags.collapsed)};
      folders.push(g);byId.set(id,id);if(source)byId.set(source,id);
      if(!byName.has(label))byName.set(label,id);
      return id
    }
    if(Array.isArray(folderData)||record(folderData)){
      for(const [k,g] of Object.entries(folderData)){
        if(record(g))addFolder(g.id??g.identifier??k,g.name??g.title,g);
        else if(typeof g==='string')addFolder(k,g)
      }
    }
    for(const [i,row] of rows.entries()){
      const f=row.extensions||{},e=book.entries[i];
      const id=groupKey(f.dujieFolderId??row.folderId??row.folder_id??row.groupId??row.group_id??f.folderId??f.groupId);
      const name=str(row.folderName??row.groupName??f.folderName??f.groupName).trim();
      if(id||name)e.folderId=byId.get(id)||byName.get(id)||byName.get(name)||addFolder(id,name);
      if(f.dujieFolderId!=null&&f.dujieOwnEnabled!=null)e.enabled=bool(f.dujieOwnEnabled);
      // Remove local bookkeeping from the passthrough fields. A deleted folder
      // must not return when its former entry is exported and reimported.
      for(const obj of [e._extra,e._extra?.extensions])if(record(obj)){
        for(const key of ['dujieFolderId','dujieOwnEnabled','folder_id','groupId','group_id','folderName','groupName'])delete obj[key]
      }
      if(e._extra.extensions&&!Object.keys(e._extra.extensions).length)delete e._extra.extensions;
    }
    const meta=book._extra;
    if(record(meta.extensions)){
      meta.extensions={...meta.extensions};delete meta.extensions.dujieFolders;
      if(!Object.keys(meta.extensions).length)delete meta.extensions
    }
    if(folders.length){
      book.folders=folders;
      for(const k of ['entryGroups','entry_groups','groups'])delete meta[k]
    }
    return book
  }
  const closedList=folders=>new Set((folders||[]).filter(g=>g.enabled===false).map(g=>g.id));
  function forRequest(books,shelves=[]){
    const paused=closedList(shelves);
    return books.filter(b=>b&&b.enabled!==false&&!paused.has(b.shelfId)).map(book=>{
      const muted=closedList(book.folders);
      if(!muted.size)return book;
      return {...book,entries:book.entries.map(e=>muted.has(e.folderId)?{...e,enabled:false}:e)}
    })
  }
  function writeFolders(book,out){
    if(!book.folders?.length)return out;
    const index=new Map(book.folders.map(g=>[g.id,g]));
    out.extensions={...out.extensions,dujieFolders:book.folders.map(({id,name,enabled,collapsed})=>({id,name,enabled:enabled!==false,collapsed:!!collapsed}))};
    out.entries.forEach((v,i)=>{
      const e=book.entries[i],g=index.get(e.folderId);
      if(!g)return;
      v.extensions={...v.extensions,dujieFolderId:g.id};
      // Clients without these groups will still skip muted members.
      if(g.enabled===false){v.extensions.dujieOwnEnabled=e.enabled!==false;v.enabled=false}
    });
    return out
  }

  function entry(e, i, seen) {
    if (!record(e)) throw Error('世界书第 '+(i+1)+' 条不是有效的条目。');
    const ext = record(e.extensions) ? e.extensions : {};
    const f = (k, alias) => e[k] ?? (alias ? e[alias] : null) ?? ext[k] ?? (alias ? ext[alias] : null);
    const keywords = keyList(e.keywords ?? e.keys ?? e.key);
    const secondaryKeywords = keyList(e.secondaryKeywords ?? e.secondary_keys ?? e.secondaryKeys ?? e.keysecondary);
    const c = e.secondaryKeywordStrategy;
    let logic = conditions.indexOf(c);
    if (logic === -1) logic = !bool(e.selective,true) ? 4 : int(e.logic ?? f('selectiveLogic','selective_logic'),0,0,4);
    const vectorized = e.strategy === 'vectorized' || bool(f('vectorized'));
    const v = e.strategy ?? (bool(e.constant, !vectorized && keywords.length === 0 && e.keys == null && e.key == null && e.keywords == null) ? 'constant' : 'keyword');
    const scan = ext.dujieInheritDepth === true ? null : f('scanDepth','scan_depth');
    const notePosition = e.injectionPosition === 'lorebookAfter' && ['noteBefore','noteAfter'].includes(ext.dujiePosition);
    const rawPosition = notePosition ? ext.dujiePosition : e.injectionPosition ?? ext.position ?? e.position;
    const initial = str(e.identifier ?? ext.dujieIdentifier ?? e.id ?? e.uid);
    let id = /^[A-Za-z0-9_-]{1,120}$/.test(initial) && !['constructor','prototype','__proto__'].includes(initial) ? initial : uuid();
    if (seen.has(id)) id = uuid();
    seen.add(id);
    const original = {...extra(record(e._extra)?e._extra:{},entryFields), ...extra(e,entryFields)};
    if (record(original.extensions)) {
      original.extensions = extra(original.extensions,new Set([...entryFields,'dujiePosition','dujieInheritDepth','dujieIdentifier','selective_logic','ignore_budget','exclude_recursion','prevent_recursion','delay_until_recursion','match_whole_words','group_weight','group_override','use_probability']));
      if (!Object.keys(original.extensions).length) delete original.extensions;
    }
    return {
      id, name: str(e.name || e.comment || e.title).trim() || keywords[0] || '条目 '+(i+1),
      content: str(e.content ?? e.text),
      enabled: bool(e.enabled, !bool(e.disable ?? e.disabled)),
      strategy: v === 'constant' ? 'constant' : 'keyword',
      ...(vectorized && v!=='constant' ? {vectorized:true} : {}),
      keywords, secondaryKeywords, logic, position: pos(rawPosition),
      depth: int(e.injectionDepth ?? f('depth'),4),
      role: role(e.injectionRole ?? f('role')),
      order: int(f('order') ?? e.insertion_order ?? e.priority,100,-1e9),
      scanDepth: int(scan,null,0,1000),
      probability: bool(f('useProbability','use_probability'),true) ? int(f('probability'),100,0,100) : 100,
      sticky: int(f('sticky')), cooldown: int(f('cooldown')), delay: int(f('delay')),
      caseSensitive: bool(f('caseSensitive','case_sensitive')),
      wholeWords: bool(e.matchWholeWord ?? e.wholeWords ?? f('matchWholeWords','match_whole_words')),
      useRegex: bool(f('useRegex','use_regex')),
      excludeRecursion: bool(f('excludeRecursion','exclude_recursion')),
      preventRecursion: bool(f('preventRecursion','prevent_recursion')),
      delayUntilRecursion: int(f('delayUntilRecursion','delay_until_recursion'),0,0,100),
      ignoreBudget: bool(f('ignoreBudget','ignore_budget')),
      group: list(f('group')).join(', '),
      groupWeight: int(f('groupWeight','group_weight'),100,0,100000),
      groupOverride: bool(f('groupOverride','group_override')),
      _extra: original
    };
  }
  function parse(input, filename = '') {
    let raw = input;
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw.trim()); } catch { throw Error('世界书 JSON 解析失败，请检查文件内容。'); }
    }
    if (!record(raw) && !Array.isArray(raw)) throw Error('请选择含 entries 的世界书 JSON。');
    const d = record(raw.data)?raw.data:raw;
    const src = Array.isArray(raw) ? {entries:raw} :
      d.character_book ?? d.world_book ?? d.lorebook ?? raw.character_book ?? raw.world_book ?? raw.lorebook ?? (d.entries ? d : raw);
    const rows = Array.isArray(src?.entries) ? src.entries : record(src?.entries) ? Object.entries(src.entries).map(([uid,val])=>record(val)?{uid,...val}:val) : null;
    if (!rows || src.prompts || src.prompt_order || rows.some(r=>['builtin','marker','custom'].includes(r?.type) && (r?.active != null || ['relative','absolute'].includes(r?.injectionPosition)))) {
      throw Error('未找到世界书条目。请选择世界书或带内嵌世界书的角色卡。');
    }
    const seen = new Set();
    const base = str(filename).split(/[\\/]/).pop().replace(/\.(json|png)$/i,'');
    return readFolders(src,rows,{
      id: uuid(), name: str(src.name || src.title || d.name || raw.name || base).trim() || '新世界书',
      enabled: bool(src.enabled,true), entries: rows.map((r,i)=>entry(r,i,seen)),
      scanDepth: int(src.scanDepth ?? src.scan_depth,null,0,1000),
      recursive: bool(src.recursive_scanning ?? src.recursive),
      _extra: {...extra(record(src._extra)?src._extra:{},bookFields), ...extra(src,bookFields)}
    });
  }

  function serialize(book) {
    // Native Tavo fields take precedence on re-import. ST-only placement is retained separately.
    // A Spec 2 discriminator would classify this native TavoJS shape as CCv3.
    const {tavo_spec,tavo_spec_version,...metadata}=book._extra||{};
    return writeFolders(book,{
      ...metadata, name:book.name, enabled:book.enabled!==false, recursive_scanning:!!book.recursive,
      ...(book.scanDepth != null ? {scan_depth:book.scanDepth} : {}),
      entries:book.entries.map(e=>{
        const p = positions.indexOf(e.position);
        const v = {
          ...e._extra, identifier:str(e.id) || uuid(), name:e.name, content:e.content, enabled:e.enabled!==false,
          strategy:e.vectorized && e.strategy!=='constant'?'vectorized':e.strategy, keywords:list(e.keywords), secondaryKeywords:list(e.secondaryKeywords),
          secondaryKeywordStrategy: conditions[e.logic] || 'andAny',
          caseSensitive:!!e.caseSensitive, matchWholeWord:!!e.wholeWords,
          injectionPosition:aliases[p]||'lorebookBefore', injectionDepth:e.depth ?? 4, injectionRole:role(e.role),
          order:e.order ?? 100, probability:e.probability ?? 100, sticky:e.sticky || 0, cooldown:e.cooldown || 0, delay:e.delay || 0,
          use_regex:!!e.useRegex, excludeRecursion:!!e.excludeRecursion, preventRecursion:!!e.preventRecursion,
          delayUntilRecursion:e.delayUntilRecursion||0, ignoreBudget:!!e.ignoreBudget, group:e.group||'',
          groupWeight:e.groupWeight??100, groupOverride:!!e.groupOverride
        };
        if (e.scanDepth!=null || book.scanDepth!=null) v.scanDepth=e.scanDepth ?? book.scanDepth;
        if (e.scanDepth==null && book.scanDepth!=null) v.extensions={...v.extensions,dujieInheritDepth:true};
        // Older saves can contain a second vectorized flag in metadata. Never let
        // that shadow a strategy explicitly chosen in the editor.
        delete v.vectorized;
        if (record(v.extensions) && 'vectorized' in v.extensions) {
          const {vectorized,...rest}=v.extensions;
          if(Object.keys(rest).length)v.extensions=rest;
          else delete v.extensions;
        }
        if (p===2 || p===3) v.extensions = {...v.extensions, dujiePosition:e.position};
        return v;
      })
    });
  }

  // The bundled Chinese cards mark even unsegmented place names as whole words.
  const word = c => !!c && /[\p{L}\p{N}_]/u.test(c) && !/\p{Script=Han}/u.test(c);
  const boundary = (text,i) => word(text[i-1]) !== word(text[i]);
  function literal(text,key,whole) {
    if (!key) return false;
    if (!whole) return text.includes(key);
    for (let i=text.indexOf(key); i>=0; i=text.indexOf(key,i+1)) {
      if ((!word(key[0]) || !word(text[i-1])) && (!word(key.at(-1)) || !word(text[i+key.length]))) return true;
    }
    return false;
  }
  // The matcher is a small, bounded NFA, never a backtracking expression from a file.
  // It supports alternatives, groups, single-character sets, anchors, ? + * and counts.
  function pattern(s, ignoreCase, multiline, dotAll) {
    const fail=()=>{throw Error('正则包含未支持的语法或过长')};
    if (s.length>256) fail();
    const transitions = [], alloc=()=>{
      if(transitions.length>=4096)fail();
      return transitions.push([])-1;
    };
    const link=(a,b,consume,test)=>transitions[a].push([b,consume,test]);
    const fold=c=>ignoreCase?c.toLowerCase():c;
    const classes={w:c=>/\w/.test(c),s:c=>/\s/u.test(c),d:c=>/\d/.test(c)};
    let i=0;
    function unit() {
      let c=s[i++];
      if (c==='\\') {
        c=s[i++];
        if(!c || /[0-9pPkKUX]/.test(c))fail();
        if(c==='u'||c==='x'){
          const n=c==='u'?4:2, digits=s.slice(i,i+n);
          if(digits.length!==n||!/^[0-9a-f]+$/i.test(digits))fail();
          i+=n;
          const val=fold(String.fromCharCode(parseInt(digits,16)));
          return {val,test:x=>fold(x)===val};
        }
        if('sSwWdD'.includes(c)) return {test:x=>classes[c.toLowerCase()](x)===(c===c.toLowerCase())};
        if('nrt'.includes(c)) c={n:'\n',r:'\r',t:'\t'}[c];
      }
      const val=fold(c);
      return {val,test:x=>fold(x)===val};
    }
    function charset(){
      const neg=s[i]==='^'; if(neg)i++;
      const tests=[];
      while(i<s.length && s[i]!==']'){
        const a=unit();
        if (s[i]==='-' && i+1<s.length && s[i+1]!==']'){
          i++; const b=unit();
          if(!a.val||!b.val||a.val>b.val)fail();
          tests.push(x=>fold(x)>=a.val && fold(x)<=b.val);
        } else tests.push(a.test);
        if(tests.length>32)fail();
      }
      if (s[i++]!==']'||!tests.length)fail();
      return x=>tests.some(check=>check(x))!==neg;
    }
    function branch(start,end,level) {
      if(level>24)fail();
      let current=start;
      while(i<s.length && s[i]!==')'){
        const c=s[i++];
        if (c==='|'){link(current,end,false);current=start;continue}
        const a=alloc(),b=alloc();link(current,a,false);
        if(c==='('){
          if(s.slice(i,i+2)==='?:')i+=2;
          branch(a,b,level+1);
          if(s[i++]!==')')fail();
        } else if(c==='^')link(a,b,false,(t,k)=>!k||(multiline && t[k-1]==='\n'));
        else if(c==='$')link(a,b,false,(t,k)=>k===t.length||(multiline && t[k]==='\n'));
        else if(c==='\\' && (s[i]==='b'||s[i]==='B')){
          const yes=s[i++]==='b'; link(a,b,false,(t,k)=>boundary(t,k)===yes);
        } else if(c==='.')link(a,b,true,x=>dotAll || !/[\r\n]/.test(x));
        else if(c==='[')link(a,b,true,charset());
        else if('*+?{}'.includes(c))fail();
        else {i--;link(a,b,true,unit().test)}
        current=b;
        if(s[i]==='{'){
          const count=/^\{(\d+)(?:,(\d*))?\}/.exec(s.slice(i));
          if(!count)fail();
          const min=Number(count[1]),open=count[2]==='';
          const max=open?Math.max(1,min):Number(count[2]??count[1]);
          const width=transitions.length-a;
          if(max<min||max>1000||a+width*max>4096)fail();
          i+=count[0].length;
          // Copy only this atom's closed subgraph. The edge from the previous
          // atom originates outside it. No string expansion or backtracking.
          if(!max)transitions[a]=[];
          for(let n=1;n<max;n++){
            const offset=n*width;
            for(let j=a;j<a+width;j++){
              const state=alloc();
              if(j===b)continue;
              for(const [to,consume,test] of transitions[j])link(state,to+offset,consume,test);
            }
            link(current,a+offset,false);
            current=b+offset;
            if(n>=min)link(a+offset,current,false);
          }
          if(!min)link(a,b,false);
          if(open)link(current,current-1,false);
          if(s[i]==='?')i++;
        }else if(i<s.length && '?*+'.includes(s[i])){
          const q=s[i++]; if(q!=='?')link(b,a,false); if(q!=='+')link(a,b,false);
          if(s[i]==='?')i++;
        }
      }
      link(current,end,false);
    }
    const first=alloc(),last=alloc();
    branch(first,last,0);
    if(i!==s.length)fail();
    return (text,cost)=>{
      let now=new Set(),next=new Set();
      for(let k=0;k<=text.length;k++){
        now.add(first);
        for(const j of now){
          if(j===last)return true;
          if(--cost.left<0)throw Error('本轮正则扫描达到工作量上限');
          for(const [to,consume,test] of transitions[j]){
            if(consume){if(k<text.length&&test(text[k]))next.add(to)}
            else if(!test||test(text,k))now.add(to);
          }
        }
        [now,next]=[next,now];next.clear();
      }
      return false;
    };
  }
  function hash(s) {
    let n=2166136261;
    for(let i=0;i<s.length;i++)n=Math.imul(n^s.charCodeAt(i),16777619);
    n = Math.imul(n ^ (n>>>16),0x7feb352d);
    n = Math.imul(n ^ (n>>>15),0x846ca68b);
    return (n ^ n>>>16)>>>0;
  }
  const draw = seed => hash(seed)/4294967296;
  const charCount = s => { let count=0; for(const ch of s) count++; return count; };
  const textOf = m => Array.isArray(m?.content) ? m.content.map(x=>str(x?.text)).join('\n') : str(m?.content??m);
  function match(books,ctx={}) {
    const history = (Array.isArray(ctx.history)?ctx.history:[]).slice(-1000).map(textOf);
    // messageCount can refer to the full conversation even if history was truncated.
    const turn=int(ctx.messageCount,int(ctx.turn,Array.isArray(ctx.history)?ctx.history.length:0)), seed=str(ctx.seed)+'|'+turn+'|';
    const budget=int(ctx.budget), depth=int(ctx.scanDepth,2,0,1000);
    const csv = v => Array.isArray(v) ? v.map(x=>str(x?.name??x)).filter(Boolean).join(', ') : v;
    const names = {user:ctx.user, char:ctx.char, group:csv(ctx.group) ?? ctx.char, scenario:ctx.scenario,
      charifnotgroup:ctx.isGroup?(csv(ctx.group)??ctx.char):ctx.char, groupnotmuted:csv(ctx.groupNotMuted??ctx.group)??ctx.char};
    const normal = (s)=>str(s).replace(/\{\{\s*(user|char|group|scenario|charIfNotGroup|groupNotMuted)\s*\}\}/gi,(m,k)=>str(names[k.toLowerCase()],m));
    const prior=record(ctx.state)?ctx.state:{},state={},skipped=[],active=[],warnings=new Set();
    const vectors=ctx.vectors,vectorHits=[],scores=new Map();
    if(Array.isArray(vectors?.warnings))for(const msg of vectors.warnings)if(str(msg))warnings.add(str(msg));
    if(vectors?.mode!=='off' && Array.isArray(vectors?.hits))for(const h of vectors.hits){
      if(Number.isFinite(h?.score))scores.set(JSON.stringify([h.bookId,h.id]),h);
    }
    const pool=[],seenGroups=new Set(),compiled=new Map(),cost={left:2000000};
    const maxPass=int(ctx.maxRecursion,8,0,64);
    let remaining=budget, index=0, recycled='';
    const skip=(r,reason)=>{
      if(r.vector)r.vector.reason=reason;
      r.done=true;skipped.push({id:r.e.id,bookId:r.bookId,bookName:r.bookName,name:r.e.name,reason});
    };
    const paused=closedList(ctx.bookShelves);
    for(const [bi,book] of books.entries()){
      if(!book || book.enabled===false) continue;
      const muted=closedList(book.folders);
      if(paused.has(book.shelfId))continue;
      for(const [ei,e] of book.entries.entries()){
        const bookId=book.id??bi,bookName=book.name||'世界书';
        const key=JSON.stringify([bookId,e.id??ei]);
        const r={e,bookId,bookName,key,index:index++,order:int(e.order,100,-1e9),
          scan:int(e.scanDepth,int(book.scanDepth,depth,0,1000),0,1000),
          recursive:ctx.recursive??book.recursive,groups:list(e.group),done:false};
        if(muted.has(e.folderId)){skip(r,'条目分组已关闭');continue}
        if(e.enabled===false){skip(r,'条目已关闭');continue}
        if(!str(e.content).trim()){skip(r,'正文为空');continue}
        if((e.vectorized||e.strategy==='vectorized')&&e.strategy!=='constant'){
          const h=scores.get(key);
          if(h){
            r.vector={id:e.id??ei,bookId,name:e.name,bookName,score:h.score,hit:!!h.hit,activated:false,reason:str(h.reason)};
            vectorHits.push(r.vector);
            if(!h.hit)r.vectorReason=str(h.reason)||'向量未命中';
          }else if(!vectors || vectors.mode==='off'){
            warnings.add('向量检索未开启，向量条目仅检查关键词。');
            r.vectorReason='向量检索未开启';
          }else r.vectorReason='暂无向量检索结果';
        }
        if(turn<int(e.delay)){skip(r,'尚未达到延迟消息数');continue}
        const sticky=int(e.sticky),cooldown=int(e.cooldown);
        if (sticky || cooldown) {
          const sig=hash(JSON.stringify([e.vectorized?'vectorized':e.strategy,e.keywords,e.secondaryKeywords,e.logic,e.content,e.caseSensitive,e.wholeWords,e.probability,e.delay,sticky,cooldown]));
          const last=prior[key];
          r.timed={at:turn,sig};
          if(last && last.sig===sig && Number.isInteger(last.at) && last.at<=turn){
            const elapsed=turn-last.at;
            if(elapsed<=sticky+cooldown) {
              state[key]={at:last.at,sig};
              if(elapsed<=sticky)r.hold=true;
              else {skip(r,'冷却中');continue}
            }
          }
        }
        pool.push(r);
      }
    }
    // History is chronological. Cache a few recent windows, then reuse the full scan.
    const cache=new Map();
    function buffer(n){
      const size=Math.min(n,history.length);
      let text=cache.get(size);
      if(!text){
        const original=size?history.slice(-size).join('\n'):'';
        text={original,folded:original.toLowerCase()};
        if(cache.size>=8)cache.delete(cache.keys().next().value);
        cache.set(size,text);
      }
      return text;
    }
    function eligible(r,pass,extraBuffer){
      if(r.hold)return '持续生效';
      if(pass<int(r.e.delayUntilRecursion))return '';
      const e=r.e;
      if(e.strategy==='constant')return '常驻';
      const scan=buffer(r.scan);
      function find(raw){
        const k=normal(raw).trim();
        if(!k)return false;
        const slash=k[0]==='/' && k.lastIndexOf('/')>0 && /^[igmsu]*$/.test(k.slice(k.lastIndexOf('/')+1));
        if(e.useRegex || slash){
          if(cost.left<0)throw Error('本轮正则扫描达到工作量上限');
          const split=slash?k.lastIndexOf('/'):0, flags=slash?k.slice(split+1):'';
          const expression=slash?k.slice(1,split):k;
          const id=(e.caseSensitive?'s':'i')+k;
          let test=compiled.get(id);
          if(!test){
            test=pattern(expression,slash?flags.includes('i'):!e.caseSensitive,flags.includes('m'),flags.includes('s'));
            if(compiled.size>=64)compiled.delete(compiled.keys().next().value);
            compiled.set(id,test);
          }
          return !!((scan.original && test(scan.original,cost)) || (pass && extraBuffer.original && test(extraBuffer.original,cost)));
        }
        const value=e.caseSensitive?k:k.toLowerCase(),type=e.caseSensitive?'original':'folded';
        return literal(scan[type],value,e.wholeWords) || (pass && literal(extraBuffer[type],value,e.wholeWords));
      }
      const byVector=r.vector?.hit;
      const keyword=byVector?null:list(e.keywords).find(find);
      if(!byVector&&!keyword)return '';
      const others=list(e.secondaryKeywords);
      if(others.length){
        const ok=[()=>others.some(find),()=>!others.every(find),()=>!others.some(find),()=>others.every(find),()=>true];
        if(!ok[int(e.logic,0,0,4)]()){r.unsatisfied=true;return ''}
      }
      return byVector?'向量命中 · '+(r.vector.score*100).toFixed(1)+'%':(pass?'递归命中':'命中')+'「'+keyword+'」';
    }
    for(let pass=0;pass<=maxPass;pass++){
      const extraBuffer={original:recycled,folded:recycled.toLowerCase()};
      const candidates=[];
      for(const r of pool){
        if(r.done || (pass && (!r.recursive||r.e.excludeRecursion)))continue;
        try{r.reason=eligible(r,pass,extraBuffer)}
        catch(err){warnings.add(err.message+'，已跳过相关条目。');skip(r,err.message);continue}
        if(!r.reason)continue;
        const p=int(r.e.probability,100,0,100);
        if(!r.hold && draw(seed+r.key)>=p/100){skip(r,'概率未命中');continue}
        r.rank=r.hold?2:r.e.strategy==='constant'?1:0;
        r.lottery=-Math.log(Math.max(Number.EPSILON,draw(seed+'group'+r.key)))/Math.max(0.01,int(r.e.groupWeight,100));
        candidates.push(r);
      }
      if(!candidates.length)break;
      // Resolve exclusive groups first. A held entry wins over any new contender.
      const grouped=new Set();
      for(const r of candidates.filter(row=>row.groups.length).sort((a,b)=>
        (+!!b.hold)-(+!!a.hold) || (+!!b.e.groupOverride)-(+!!a.e.groupOverride) ||
        (a.e.groupOverride ? b.order-a.order : a.lottery-b.lottery) || a.index-b.index)){
        if(r.groups.some(g=>seenGroups.has(g)||grouped.has(g))){skip(r,'同组已有条目');continue}
        r.groups.forEach(g=>grouped.add(g));
      }
      const sources=[];
      for(const r of candidates.sort((a,b)=>b.rank-a.rank||b.order-a.order||a.index-b.index)){
        if(r.done)continue;
        const e=r.e;
        if(budget&&!e.ignoreBudget){
          const size=charCount(normal(e.content));
          if(size>remaining){skip(r,'超出本轮世界书字数预算');continue}
          remaining-=size;
        }
        if(r.vector){r.vector.activated=true;r.vector.reason=r.reason}
        r.done=true;active.push(r);r.groups.forEach(g=>seenGroups.add(g));
        if(r.timed&&!r.hold)state[r.key]=r.timed;
        if(!e.preventRecursion)sources.push(e.content);
      }
      if(!sources.length || !pool.some(r=>!r.done && r.recursive && !r.e.excludeRecursion))break;
      if(pass===maxPass){warnings.add('已达到递归扫描层数上限。');break}
      recycled+=(recycled?'\n':'')+normal(sources.join('\n'));
    }
    for(const r of pool)if(!r.done)skip(r,r.unsatisfied?'次级关键词条件不满足':r.e.delayUntilRecursion?'等待递归触发':
      r.vectorReason?r.vectorReason+(list(r.e.keywords).length?'，关键词未命中':''):list(r.e.keywords).length?'未命中主关键词':'未设置主关键词');
    // Larger insertion orders are nearer the end. Keep source order on equal values.
    const rows=active.sort((a,b)=>a.order-b.order||a.index-b.index).map(r=>({
      ...r.e,bookId:r.bookId,bookName:r.bookName,reason:r.reason
    }));
    return {active:rows,state,skipped,warnings:[...warnings],vectorHits:vectorHits.sort((a,b)=>b.score-a.score)};
  }
  // CCv3-compatible Tavo Spec 2 is a bare object; no lorebook_v3 envelope.
  // The display index is a UI position. The insertion order controls prompt position.
  function exportCardBook(book) {
    const ids = new Set();
    const entries = book.entries.map((e,i)=>{
      const {displayIndex,display_index,extensions,vectorized,useGroupScoring,automationId,...other} = e._extra || {};
      const old=record(extensions)?extensions:{};
      const p=Math.max(0,positions.indexOf(e.position)), secondary=list(e.secondaryKeywords);
      let id=/^(0|[1-9]\d{0,8})$/.test(String(e.id)) ? Number(e.id) : i;
      while(ids.has(id))id++;
      ids.add(id);
      const ext={
        ...old,
        selectiveLogic:e.logic===4?0:int(e.logic,0,0,3),position:p,depth:e.depth??4,role:roleNames.indexOf(role(e.role)),
        match_whole_words:!!e.wholeWords,probability:e.probability??100,useProbability:true,
        sticky:e.sticky||0,cooldown:e.cooldown||0,delay:e.delay||0,
        exclude_recursion:!!e.excludeRecursion,prevent_recursion:!!e.preventRecursion,
        delay_until_recursion:e.delayUntilRecursion||false,
        group:e.group||'',group_override:!!e.groupOverride,group_weight:e.groupWeight??100,
        use_group_scoring:bool(old.use_group_scoring??useGroupScoring),
        scan_depth:e.scanDepth??book.scanDepth??2,case_sensitive:!!e.caseSensitive,
        automation_id:str(old.automation_id??automationId),vectorized:e.strategy!=='constant'&&!!(e.vectorized??(e.strategy==='vectorized'||bool(old.vectorized??vectorized)))
      };
      // Preserve native identifiers and inherited defaults for a round trip through this app.
      if(e.id!=null && String(id)!==String(e.id)) ext.dujieIdentifier=str(e.id);
      if(e.scanDepth==null)ext.dujieInheritDepth=true;
      if(e.ignoreBudget)ext.ignore_budget=true;
      return {...other,keys:list(e.keywords),content:e.content,extensions:ext,
        enabled:e.enabled!==false,use_regex:!!e.useRegex,insertion_order:e.order??i+1,id,name:e.name,comment:e.name,
        selective:e.logic!==4,case_sensitive:!!e.caseSensitive,...(secondary.length?{secondary_keys:secondary}:{}),
        constant:e.strategy==='constant',position:p===0?'before_char':'after_char',display_index:int(display_index??displayIndex,i+1)};
    });
    const {tavo_spec,tavo_spec_version,...metadata}=book._extra||{};
    return writeFolders(book,{tavo_spec:'lorebook',tavo_spec_version:2,...metadata,name:book.name,
      ...(book.scanDepth!=null?{scan_depth:book.scanDepth}:{}),...(book.recursive?{recursive_scanning:true}:{}),
      ...(book.enabled===false?{enabled:false}:{}),entries});
  }
  window.DJLore={parse,match,export:serialize,exportCardBook,forRequest};
})();

/* 渡界：预设文件解析、消息组装。兼容 TavoJS 公开对象及 prompts/prompt_order 交换格式。
   不采信预设里提供的地址、模型、凭据或工具。EJS 仅委托给宿主显式传入的渲染器。 */
(() => {
  'use strict';
  const markers = new Map(Object.entries({
    worldInfoBefore:'世界书 · 角色前', personaDescription:'用户身份', charDescription:'角色描述',
    charPersonality:'角色性格', scenario:'场景描述', worldInfoAfter:'世界书 · 角色后',
    dialogueExamples:'示例对话', chatHistory:'聊天历史'
  }));
  const builtins = new Map(Object.entries({main:'主提示词',enhanceDefinitions:'强化定义',nsfw:'辅助提示词',jailbreak:'历史后指令'}));
  const templateNames = {
    persona:'persona_format', description:'description_format', personality:'personality_format',
    scenario:'scenario_format', exampleMessageStart:'new_example_chat_prompt',chatStart:'new_chat_prompt',
    groupChatStart:'new_group_chat_prompt',groupNudge:'group_nudge_prompt',
    continueNudge:'continue_nudge_prompt',impersonation:'impersonation_prompt',lorebook:'wi_format'
  };
  const defaults = {
    persona:'{{persona}}', description:'{{description}}', personality:'{{personality}}',
    scenario:'{{scenario}}',exampleMessageStart:'[Example Chat]',chatStart:'[Start a new Chat]',
    groupChatStart:'[Start a new group chat. Group members: {{group}}]',
    groupNudge:'[Write the next reply only as {{char}}.]',
    continueNudge:'[Continue your last message without repeating its original content.]',
    impersonation:"[Write your next reply from the point of view of {{user}}, using the chat history so far as a guideline for the writing style of {{user}}. Don't write as {{char}} or system. Don't describe actions of {{char}}.]",lorebook:'{0}'
  };
  const own = (v,k)=>Object.prototype.hasOwnProperty.call(v,k);
  const obj = v => v!==null && typeof v==='object' && !Array.isArray(v);
  const str = v => typeof v==='string'?v:v==null?'':String(v);
  const uid = ()=> 'p'+(window.crypto?.randomUUID?.() || Date.now().toString(36)+Math.random().toString(36).slice(2));
  const cleanName = v => str(v).replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,240);
  const flag = (v,fallback=true) => v==null?fallback:!(/^(false|0|off|no|)$/i.test(str(v).trim()));
  const idOf = o => str(obj(o)?o.identifier??o.id:o).trim();
  const number = (x,d) => x!=null && str(x).trim()!=='' && Number.isFinite(Number(x))?Number(x):d;
  const depth = x => Math.max(0,Math.trunc(number(x,4)));
  const roleOf = x => ['user','system','assistant'].includes(x)?x:'system';
  function templates(doc){
    const base={};
    for(const [key,alias] of Object.entries(templateNames)){
      const value=doc.basicPrompts?.[key]??doc[alias];
      base[key]=typeof value==='string'?value:defaults[key];
    }
    return base;
  }
  // Omitted values must stay absent so API model defaults remain in effect.
  function sampling(...sources){
    const names = {
      temperature:['temperature','temp'], top_p:['top_p','topP'], top_k:['top_k','topK'],
      frequency_penalty:['frequency_penalty','frequencyPenalty','freq_pen'],
      presence_penalty:['presence_penalty','presencePenalty','pres_pen'],
      max_tokens:['max_tokens','maxTokens','openai_max_tokens'],
      max_completion_tokens:['max_completion_tokens','maxCompletionTokens'],
      repetition_penalty:['repetition_penalty','repetitionPenalty'], min_p:['min_p','minP'], seed:['seed']
    };
    const out={};
    for(const src of sources.filter(obj)){
      for(const [key,aliases] of Object.entries(names)){
        const selected=aliases.find(a=>own(src,a));
        if(!selected)continue;
        const val=number(src[selected],null);
        if(val===null || (['max_tokens','max_completion_tokens','top_k'].includes(key)&&val<=0) || (key==='seed'&&val===-1)){
          delete out[key]; continue;
        }
        if(key==='max_tokens')delete out.max_completion_tokens;
        if(key==='max_completion_tokens')delete out.max_tokens;
        out[key]=['max_tokens','max_completion_tokens','top_k','seed'].includes(key)?Math.trunc(val):val;
      }
      if(own(src,'stop')){
        const s=src.stop;
        if(typeof s==='string'&&s)out.stop=s;
        else if(Array.isArray(s)&&s.length&&s.every(v=>typeof v==='string'))out.stop=s.slice();
        else delete out.stop;
      }
    }
    return out;
  }

  // Preserve inert provider-specific sampler options on file round trips. Keep
  // these separate from the allowlist used when constructing a network request.
  const handledKeys=new Set(('temperature temp top_p topP top_k topK frequency_penalty frequencyPenalty freq_pen '
    +'presence_penalty presencePenalty pres_pen max_tokens maxTokens openai_max_tokens max_completion_tokens '
    +'maxCompletionTokens repetition_penalty repetitionPenalty min_p minP seed stop').split(' '));
  function samplerExtras(src,root=false){
    if(!obj(src))return {};
    const result={};
    for(const [k,v] of Object.entries(src)){
      if(handledKeys.has(k)||!(/^[a-z][a-zA-Z0-9_]{0,63}$/.test(k)))continue;
      const label=k.replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase();
      if(/api|auth|pass|secret|key|credential|(?:access|refresh|session|bearer|private|id|client)_?token|^token$|private|cookie|url|host|endpoint|address|header|script|plugin|tool|prompt|message|extension|__|prototype|constructor|password|payload|model/i.test(label))continue;
      if(root&&!/^(?:mirostat|dry|dynamic|dynatemp|temperature|temp_|adaptive|top_|min_|max_|typical|tfs|tail_free|eta_|epsilon_|sampl|nucleus|rep_|repetition|penalty|no_repeat|repeat|length_penalty|xtc|smoothing|grammar_mode|beam|banned_token|truncation|trunc|logprob|logit_|minp|reasoning|thinking|effort|verbosity|include_reasoning|enable_thinking|response_length|frequency|presence|add_bos|skip_special|ignore_eos|use_beam|do_sample|stream_openai|n$|best_of|guidance_scale|openai_max_context)/.test(label))continue;
      if(typeof v==='boolean'||Number.isFinite(v))result[k]=v;
      else if(typeof v==='string'&&/^(?:low|medium|high|minimal|none|xhigh|auto|default|off|on|enabled|disabled|true|false|[-+]?\d+(?:\.\d+)?)$/i.test(v))result[k]=v;
      else if(Array.isArray(v)&&v.length<=256&&v.every(Number.isFinite))result[k]=v.slice();
      else if(Array.isArray(v)&&/^sampl/.test(label)&&v.every(x=>typeof x==='string'&&/^(?:top|typical|temp|dynatemp|tfs|penalt|freq|presence|mirostat|dry|xtc|rep|min|smooth|sigma|epsilon|eta|adaptive)[a-z0-9_ -]{0,38}$/i.test(x)))result[k]=v.slice();
    }
    return result;
  }

  function parse(raw,filename=''){
    if(typeof raw==='string'){
      try{raw=JSON.parse(raw.replace(/^\uFEFF/,''))}catch{throw Error('无法解析预设 JSON。')}
    }
    const doc=raw?.preset?.data??raw?.preset??raw;
    if(!obj(doc)&&!Array.isArray(doc))throw Error('请选择预设 JSON 文件。');
    const rows=Array.isArray(doc)?doc:doc.prompts??doc.entries??doc.items;
    if(!Array.isArray(rows)||!rows.length)throw Error('未找到预设条目。请检查 prompts 或 entries 列表。');
    if(doc.character_book||doc.spec==='lorebook_v3'||rows.some(r=>r&&('keywords' in Object(r)||'key' in Object(r)||'keys' in Object(r)||r.strategy==='constant'||r.strategy==='keyword')))throw Error('这是世界书数据，请从世界书页面导入。');
    const warnings=new Set(),definitions=new Map(),ordered=[],seen=new Set();
    for(const [j,v] of rows.entries()){
      if(!obj(v))throw Error('第 '+(j+1)+' 条预设格式无效。');
      const id=idOf(v)||'imported-'+j;
      if(definitions.has(id))throw Error('预设中存在重复标识 '+cleanName(id)+'，请修正后重试。');
      if(['__proto__','prototype','constructor'].includes(id)||/[\x00-\x1f]/.test(id))throw Error('第 '+(j+1)+' 条预设标识无效。');
      definitions.set(id,v);
    }
    const sequence=doc.prompt_order??doc.promptOrder;
    if(sequence!=null&&!Array.isArray(sequence))throw Error('预设顺序表格式无效。');
    const grouped=sequence?.some(r=>Array.isArray(r?.order));
    const preferred=grouped?(sequence.find(g=>str(g.character_id??g.characterId)==='100001')||sequence[0]):null;
    const order=grouped?preferred?.order:sequence;
    if(preferred&&sequence.length>1)warnings.add('有多组预设顺序，当前使用 '+(preferred.character_id??preferred.characterId??'第一')+' 组。');
    if(sequence?.length&&!Array.isArray(order))throw Error('预设中未找到可用的条目顺序。');
    const orderedWithMap=Array.isArray(order);
    function add(id,ref,listed){
      let row=definitions.get(id);
      if(!row){
        if(markers.has(id))row={identifier:id,marker:true};
        else{warnings.add('排序表中的部分条目缺少正文定义，已跳过。');return}
      }
      if(seen.has(id)){warnings.add('排序表中的重复条目仅采用首次出现的位置。');return}
      seen.add(id);
      const marker=markers.has(id)||row.type==='marker'||flag(row.marker??row.isMarker,false);
      const kind=marker?'marker':(row.type==='builtin'||builtins.has(id))?'builtin':'custom';
      const rawRole=str(row.role||'system').toLowerCase();
      const role=roleOf(rawRole==='model'?'assistant':rawRole);
      if(rawRole!==role)warnings.add('部分非标准角色已转换为标准消息角色。');
      const pos=str(row.injectionPosition??row.injection_position??row.position??'relative').toLowerCase();
      if(!['relative','absolute','depth','atdepth','0','1'].includes(pos))throw Error('无法识别条目注入位置，请检查 '+cleanName(id)+'。');
      const absolute=!marker&&['absolute','depth','atdepth','1'].includes(pos);
      const active=listed && flag(row.active??row.isActive) && flag(ref?.active);
      const enabled=active&&flag(ref?.enabled??ref?.isEnabled??row.enabled??row.isEnabled)&&!flag(ref?.disabled??row.disabled??row.disable,false);
      const content=row.content??row.text??row.prompt??'';
      if(typeof content!=='string')throw Error('第 '+(ordered.length+1)+' 条预设的正文必须为文本。');
      const triggers=row.injection_trigger??row.injectionTrigger??row.triggers;
      ordered.push({
        id:uid(),identifier:id,name:cleanName(row.name??row.title)||markers.get(id)||builtins.get(id)||cleanName(id),
        content,marker,role,enabled,active,type:kind,
        position:absolute?'depth':'relative',depth:depth(row.injectionDepth??row.injection_depth??row.depth),
        order:number(row.injectionOrder??row.injection_order??row.order,100),
        forbidOverrides:flag(row.forbid_overrides??row.forbidOverrides,false),
        systemPrompt:flag(row.system_prompt??row.systemPrompt,kind!=='custom'),
        triggers:Array.isArray(triggers)?triggers.filter(k=>typeof k==='string'):[]
      });
    }
    for(const ref of order||[])add(idOf(ref),ref,true);
    for(const id of definitions.keys())if(!seen.has(id))add(id,null,!orderedWithMap);
    if(doc.regex_scripts?.length||doc.extensions?.regex_scripts?.length||doc.regexScripts?.length||doc.extensions?.regexScripts?.length)warnings.add('内含正则扩展。如需启用，请在「正则脚本」导入此文件。');
    if(doc.assistant_prefill||doc.assistant_impersonation)warnings.add('此预设含供应商专用预填充，未加入通用请求。');
    const extraOrders=grouped?sequence.filter(g=>g!==preferred&&Array.isArray(g?.order)).map(g=>({
      character_id:g.character_id??g.characterId,
      order:g.order.map(x=>({identifier:idOf(x),enabled:flag(x?.enabled)}))
    })):[];
    const name=cleanName(doc.name??doc.title??raw?.metadata?.name)||cleanName(filename).split(/[\\/]/).pop().replace(/\.json(?:\.txt)?$/i,'')||'未命名预设';
    const extraSampling={root:samplerExtras(doc,true),settings:samplerExtras(doc.settings),params:samplerExtras(doc.params)};
    delete extraSampling.root.openai_max_context;
    return {id:uid(),name,items:ordered,basicPrompts:templates(doc),params:sampling(doc,doc.settings,doc.params),extraSampling,
      squash:flag(doc.squash_system_messages??doc.squash,false),context:number(doc.openai_max_context??doc.context,0),
      characterId:preferred?.character_id??preferred?.characterId??100001,extraOrders,warnings:[...warnings]};
  }

  function exportPreset(p){
    const base=templates(p);
    const params=sampling(p.params);
    const out={...samplerExtras(p.extraSampling?.root,true),name:p.name,prompts:[],prompt_order:[{character_id:p.characterId??100001,order:[]}],...params};
    for(const section of ['params','settings']){
      const extras=samplerExtras(p.extraSampling?.[section]);
      if(Object.keys(extras).length)out[section]=extras;
    }
    for(const [key,prop] of Object.entries(templateNames))out[prop]=base[key];
    if(own(params,'max_tokens')){out.openai_max_tokens=params.max_tokens;delete out.max_tokens}
    if(p.context>0)out.openai_max_context=p.context;
    if(p.squash)out.squash_system_messages=true;
    const activeIds=new Set();
    for(const item of p.items){
      const identifier=item.identifier||item.id||uid();
      if(activeIds.has(identifier))throw Error('无法导出重复标识的预设条目。');
      activeIds.add(identifier);
      const marker=markers.has(identifier)||!!item.marker;
      const row={identifier,name:item.name,system_prompt:item.systemPrompt??(marker||builtins.has(identifier)),marker};
      if(!marker)Object.assign(row,{role:roleOf(item.role),content:str(item.content),injection_position:item.position==='depth'?1:0,
        injection_depth:depth(item.depth),injection_order:number(item.order,100),forbid_overrides:!!item.forbidOverrides});
      else if(item.role&&item.role!=='system')row.role=roleOf(item.role);
      if(item.triggers?.length)row.injection_trigger=[...item.triggers];
      out.prompts.push(row);
      if(item.active!==false)out.prompt_order[0].order.push({identifier,enabled:item.enabled!==false});
    }
    for(const g of p.extraOrders||[])out.prompt_order.push({...g,order:g.order.filter(x=>activeIds.has(x.identifier)).map(x=>({...x}))});
    return out;
  }

  // Keep the host's state independent from previews and failed template evaluations.
  function snapshot(input){
    const data=Object.create(null);
    if(obj(input))for(const [key,val] of Object.entries(JSON.parse(JSON.stringify(input)))){
      if(!['__proto__','constructor','prototype'].includes(key))data[key]=val;
    }
    return data;
  }
  function replaceBag(dest,src){
    for(const key of Object.keys(dest))delete dest[key];
    Object.assign(dest,src);
  }
  function createRenderer(ctx,history,warnings,variables,globals){
    const last=role=>history.slice().reverse().find(x=>!role||x.role===role)?.content??'';
    const dt=new Date(ctx.now??Date.now()), clock=Number.isFinite(dt.getTime())?dt:new Date();
    const padded=v=>String(v).padStart(2,'0');
    const hhmm=padded(clock.getHours())+':'+padded(clock.getMinutes());
    let randomState=2166136261;
    for(const c of str(ctx.seed??Math.random()))randomState=Math.imul(randomState^c.charCodeAt(0),16777619);
    const random=()=>((randomState=Math.imul(randomState,1664525)+1013904223>>>0)/4294967296);
    const defs=new Map();
    const set=(keys,value)=>keys.split(' ').forEach(k=>defs.set(k,str(value)));
    set('char bot',ctx.char);set('user',ctx.user);
    set('group',ctx.group||ctx.char);
    set('charifnotgroup',ctx.isGroup?(ctx.group||ctx.char):ctx.char);
    set('groupnotmuted',ctx.groupNotMuted||ctx.group||ctx.char);
    set('lastmessage',last());set('lastusermessage',last('user'));set('lastcharmessage',history.slice().reverse().find(m=>m.role!=='user')?.content);
    set('input',ctx.input||last('user'));
    set('time isotime',hhmm);set('date',clock.toLocaleDateString('zh-CN'));
    set('weekday',clock.toLocaleDateString('zh-CN',{weekday:'long'}));
    set('isodate',clock.getFullYear()+'-'+padded(clock.getMonth()+1)+'-'+padded(clock.getDate()));
    set('idleduration idle_duration',ctx.idleDuration);
    set('noop','');set('mesexamplesraw',ctx.examples);
    set('charversion',ctx.charVersion);
    const expanded=new Map(),expanding=new Set();
    const fields={
      persona:['persona',ctx.persona],description:['description chardescription',ctx.description],
      personality:['personality charpersonality',ctx.personality],
      scenario:['scenario',ctx.scenario||ctx.charScenario],charscenario:['charscenario',ctx.charScenario??ctx.scenario],
      examples:['mesexamples',ctx.examples],prompt:['charprompt',ctx.systemPrompt],depth:['chardepthprompt',ctx.charDepthPrompt],
      instructions:['charinstruction charjailbreak',ctx.postHistoryInstructions],
      creator:['charcreatornotes creatornotes',ctx.creatorNotes]
    };
    const aliases=new Map();
    for(const [id,[keys]] of Object.entries(fields))for(const k of keys.split(' '))aliases.set(k,id);
    function resolve(key){
      if(defs.has(key))return defs.get(key);
      const id=aliases.get(key);
      if(!id)return;
      if(expanding.has(id)){warnings.add('角色或场景定义中出现循环宏，重复部分已留空。');return ''}
      if(expanded.has(id))return expanded.get(id);
      expanding.add(id);
      const value=render(fields[id][1],true,undefined,{kind:id==='persona'?'persona':'character',identifier:id});
      expanding.delete(id);
      expanded.set(id,value);return value;
    }
    function valueOf(s){
      if(/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)&&Number.isFinite(Number(s)))return Number(s);
      if(s.startsWith('[')||s.startsWith('"'))try{
        const v=JSON.parse(s);if(Array.isArray(v)||typeof v==='string')return v;
      }catch{}
      return s;
    }
    function substitution(rawCode,token,allowWrites){
      const code=rawCode.trim();
      if(code.startsWith('//'))return '';
      const [cmd,...args]=code.split('::'), k=cmd.trim().toLowerCase();
      const val=resolve(k);if(val!==undefined&&args.length===0)return val;
      if(k==='newline'||k==='space')return(k==='space'?' ':'\n').repeat(Math.min(4096,Math.max(0,Math.trunc(number(args[0],1)))));
      if(k==='random'&&args.length){
        const list=args.length===1?args[0].split(','):args;
        return list[Math.floor(random()*list.length)].trim();
      }
      if((k==='roll'||k==='dice')&&args.length){
        const dice=/^(\d{0,4})d(\d{1,9})$/i.exec(args[0].trim());
        if(dice&&Number(dice[2])>0){
          let n=0;for(let i=0;i<Math.min(1000,Number(dice[1]||1));i++)n+=1+Math.floor(random()*Number(dice[2]));
          return str(n);
        }
      }
      const zone=/^time(?:::|_)UTC([+-]\d{1,2})$/i.exec(code);
      if(zone&&Math.abs(+zone[1])<=14)return padded((clock.getUTCHours()+24+Number(zone[1]))%24)+':'+padded(clock.getUTCMinutes());
      const m=/^(get|set|add|inc|dec)(global)?var$/.exec(k);
      if(m&&args[0]){
        const vars=m[2]?globals:variables, id=args[0].trim(), op=m[1];
        if(!id||['__proto__','prototype','constructor'].includes(id))return '';
        const prev=vars[id];
        if(op==='get')return Array.isArray(prev)||obj(prev)?JSON.stringify(prev):str(prev);
        if(!allowWrites)return '';
        if(op==='inc'||op==='dec'){vars[id]=number(prev,0)+(op==='inc'?1:-1);return ''}
        const v=valueOf(args.slice(1).join('::').trim());
        if(op==='set'||prev==null)vars[id]=v;
        else if(Array.isArray(prev))vars[id]=prev.concat([v]);
        else if(typeof prev==='number'&&typeof v==='number')vars[id]=prev+v;
        else vars[id]=str(prev)+str(v);
        return '';
      }
      warnings.add('存在不支持的宏，未识别的内容按原文保留。');
      return token;
    }
    let total=0;
    // Tavo templates always run before ordinary macros. Never forward the
    // request, connection settings or raw objects supplied by the host.
    function render(value,write=true,insert,meta={}){
      let text=str(value);
      if(text.includes('<%')||text.includes('<#escape-ejs>')){
        if(typeof ctx.renderEjs!=='function')warnings.add('EJS 模板仅作文本发送，未执行脚本。');
        else {
          const entry={};
          for(const key of ['id','identifier','name','role','kind','position','depth','order','bookName','bookId']){
            if(['string','number','boolean'].includes(typeof meta[key]))entry[key]=meta[key];
          }
          try{
            const scope={
              user:defs.get('user'),char:defs.get('char'),userName:defs.get('user'),charName:defs.get('char'),
              characterId:str(ctx.characterId),group:defs.get('group'),isGroup:!!ctx.isGroup,
              input:defs.get('input'),lastUserMessage:last('user'),lastCharMessage:last('assistant'),lastMessage:last(),
              persona:str(ctx.persona),description:str(ctx.description),personality:str(ctx.personality),
              scenario:str(ctx.scenario||ctx.charScenario),examples:str(ctx.examples),
              history:history.map(({role,content})=>({role,content})),entry,
              variables:snapshot(variables),globalVariables:snapshot(globals)
            };
            const result=ctx.renderEjs(text,scope);
            if(typeof result!=='string')throw Error('EJS');
            if(write){
              const local=snapshot(scope.variables),global=snapshot(scope.globalVariables);
              replaceBag(variables,local);replaceBag(globals,global);
            }
            text=result;
          }catch{
            warnings.add('EJS 渲染失败，已保留该字段的原文。');
            return text;
          }
        }
      }
      if(!text.includes('{{')&&!text.includes('\\{')&&!text.includes('<')&&insert==null)return text;
      // Comments may span lines and include literal braces. JSON lists used
      // by setvar/addvar can contain objects as well as primitive values.
      const regex=/\\\{\\\{([^{}]*?)\\\}\\\}|\{\{(\/\/[\s\S]*?|\w+::[^:{}]+::\s*\[[\s\S]*?\]\s*|[^{}]*?)\}\}|<(USER|CHAR|BOT|GROUP|CHARIFNOTGROUP)>|\{0\}/g;
      let end=0,skip=0,trim=false;
      const out=[],stack=[];
      function push(value){
        if(skip||!value)return;
        let s=str(value);
        if(trim){s=s.trimStart();trim=!s}
        total+=s.length;
        if(total>32*1024*1024)throw Error('宏展开过长，请检查重复嵌套的占位符。');
        if(s)out.push(s);
      }
      for(const m of text.matchAll(regex)){
        push(text.slice(end,m.index));end=m.index+m[0].length;
        if(m[1]!==undefined){push('{{'+m[1]+'}}');continue}
        if(m[3]){push(resolve(m[3].toLowerCase()));continue}
        if(m[0]==='{0}'){push(insert??m[0]);continue}
        const cmd=m[2].trim(),condition=/^#if\s+([\w.-]+)$/i.exec(cmd);
        if(condition){
          const hide=!!skip||!resolve(condition[1].toLowerCase());
          stack.push(hide);if(hide)skip++;
          continue;
        }
        if(cmd==='/if'&&stack.length){if(stack.pop())skip--;continue}
        if(skip)continue;
        if(/^original$/i.test(cmd)&&typeof meta.original==='function'){
          push(meta.original());continue;
        }
        if(cmd==='trim'){
          while(out.length&&!out[out.length-1].trim())out.pop();
          if(out.length)out[out.length-1]=out[out.length-1].trimEnd();
          trim=true;continue;
        }
        push(substitution(cmd,m[0],write));
      }
      push(text.slice(end));
      if(stack.length)warnings.add('有条件宏未闭合，请检查预设。');
      return out.join('');
    }
    return {render,resolve};
  }

  function postprocess(rows,mode,squash,warnings){
    if(!['none','merge','single','strict','semi','system'].includes(mode)){
      warnings.add('未知消息后处理，已保持原顺序。');
      mode='none';
    }
    const all=[],source=[];
    let leftHeader=false;
    for(const msg of rows){
      let role=msg.role;
      if(role!=='system')leftHeader=true;
      if(mode==='single')role='user';
      if((mode==='strict'||mode==='semi')&&leftHeader&&role==='system')role='user';
      if(mode==='strict'&&role==='assistant'&&all.every(x=>x.role==='system')){
        // Without a preceding user turn, keep the text and avoid synthesizing a message.
        warnings.add('严格交替模式已将开头没有用户消息的助手文本归入用户消息。');
        role='user';
      }
      const merge=mode==='single'||mode==='merge'||mode==='semi'||mode==='strict'||((squash||mode==='system')&&role==='system');
      if(merge&&all.length&&all[all.length-1].role===role){
        all[all.length-1].content+='\n\n'+msg.content;
        source[source.length-1]+=' · '+msg.source;
      }else{
        all.push({role,content:msg.content});source.push(msg.source);
      }
    }
    return {messages:all,sources:source};
  }


  function prepare(ctx,warnings){
    const history=(ctx.history||[]).filter(x=>x&&x.hidden!==true&&x.visible!==false&&typeof x.content==='string'&&x.content.trim()!==''&&['user','assistant','system'].includes(x.role));
    const vars=snapshot(ctx.variables),globals=snapshot(ctx.globalVariables);
    return {history,vars,globals,...createRenderer(ctx,history,warnings,vars,globals)};
  }
  function renderText(value,ctx={}){
    const warnings=new Set(),{render,vars,globals}=prepare(ctx,warnings);
    const text=render(value,true,undefined,{kind:'text',...ctx.entry});
    return {text,variables:{...vars},globalVariables:{...globals},warnings:[...warnings]};
  }
  function build(p,ctx={}){
    if(!Array.isArray(p?.items))throw Error('未选择可用的预设。');
    const warnings=new Set(p.warnings||[]),base=templates(p);
    const {history,vars,globals,render,resolve}=prepare(ctx,warnings);
    const action=ctx.action||'normal';
    const items=p.items.filter(r=>r.enabled!==false&&r.active!==false&&(!r.triggers?.length||r.triggers.includes(action)));
    const available=new Set(items.map(i=>i.identifier));
    if(!available.has('chatHistory'))warnings.add('缺少已启用的聊天历史标记，历史、用户输入和指定深度的内容将被跳过。');
    for(const [id,pos] of [['worldInfoBefore','before'],['worldInfoAfter','after']]){
      if(!available.has(id)){
        const hit=ctx.lore?.some(l=>l.position===pos||(!l.position&&pos==='before'));
        warnings.add('缺少已启用的「'+markers.get(id)+'」标记'+(hit?'，该位置已触发的条目不会发送。':'。'));
      }
    }
    if(!available.has('scenario')&&ctx.scenario&&!items.some(x=>/\{\{\s*scenario\s*\}\}/i.test(x.content)))warnings.add('已填写场景，但当前预设没有启用场景标记或对应宏。');
    if(!available.has('charDescription')&&ctx.description&&!items.some(x=>/\{\{\s*(?:char)?description\s*\}\}/i.test(x.content)))warnings.add('已选择角色，但当前预设没有启用角色描述标记或对应宏。');
    const slots=new Map(),list=[],byPos=new Map();
    const basic=(identifier,insert)=>render(base[identifier],true,insert,{kind:'basic',identifier});
    const renderRow=(row,kind)=>render(row.content,true,undefined,{...row,kind});
    // Apply per-source text transforms after all EJS and macro expansion. A
    // merged role can contain many kinds of text, so this precedes merging.
    const transform=(stage,row,text)=>typeof ctx.transformEntry==='function'
      ?ctx.transformEntry(text,stage,row.position==='depth'?row.depth:0):text;
    function prompt(row){
      const id=row.identifier;
      const override=id==='main'?ctx.systemPrompt:id==='jailbreak'?ctx.postHistoryInstructions:'';
      if(row.forbidOverrides||ctx.preferCharacterPrompt!==true||typeof override!=='string'||!override.trim()){
        return transform('preset',row,renderRow(row,'preset'));
      }
      // Resolve the original only when requested by the rendered override.
      // This keeps the preset's text out of the card's EJS source code.
      let original;
      return transform('preset',row,render(override,true,undefined,{...row,kind:'character',original:()=>original??=renderRow(row,'preset')}));
    }
    function emit(role,content,source){
      if(typeof content==='string'&&content.trim())list.push({role:roleOf(role),content,source});
    }
    function defer(row,source,kind,orderOverride){
      const d=depth(row.depth), index=Math.max(0,history.length-d);
      if(!slots.has(index))slots.set(index,[]);
      slots.get(index).push({row,source,kind,d,order:orderOverride??number(row.order,100)});
    }
    for(const row of (ctx.lore||[])){
      if(row.enabled===false)continue;
      const source='世界书 · '+(row.bookName?row.bookName+' / ':'')+(row.name||'未命名条目');
      const pos=row.position||'before';
      if(pos==='depth'){defer(row,source,'lore');continue}
      if(pos==='noteBefore'||pos==='noteAfter'){
        defer({...row,depth:ctx.noteDepth??4},source,'lore',pos==='noteBefore'?-1e9:1e9);
        continue;
      }
      if((pos==='exampleBefore'||pos==='exampleAfter')&&!available.has('dialogueExamples'))warnings.add('缺少已启用的示例对话标记，该位置的世界书将被跳过。');
      if(!byPos.has(pos))byPos.set(pos,[]);
      byPos.get(pos).push({row,source});
    }
    if(ctx.note)defer({content:ctx.note,depth:ctx.noteDepth??4,role:ctx.noteRole||'system'},'作者注释','note');
    for(const row of items)if(!row.marker&&row.position==='depth')defer(row,'预设 · '+row.name,'preset');
    for(const q of slots.values())q.sort((a,b)=>(b.d-a.d)||(a.order-b.order));

    // Tavo's optional bottom-up mode changes variable evaluation, not the
    // output order. Exclude inactive or absent markers even from side effects.
    let evaluated=null;
    function formatted(entry){
      if(ctx.lorebookReverseVariableEval&&!evaluated){
        const plan=[],seen=new Set();
        const append=pos=>{for(const slot of byPos.get(pos)||[])plan.push(slot)};
        for(const item of items){
          if(seen.has(item.identifier))continue;
          seen.add(item.identifier);
          if(item.identifier==='worldInfoBefore')append('before');
          if(item.identifier==='worldInfoAfter')append('after');
          if(item.identifier==='dialogueExamples'){append('exampleBefore');append('exampleAfter')}
          if(item.identifier==='chatHistory'){
            for(const i of [...slots.keys()].sort((a,b)=>a-b)){
              for(const slot of slots.get(i))if(slot.kind==='lore')plan.push(slot);
            }
          }
        }
        evaluated=new Map();
        for(const slot of plan.reverse())evaluated.set(slot,renderRow(slot.row,'lore'));
      }
      const text=transform('world',entry.row,evaluated?.get(entry)??renderRow(entry.row,'lore'));
      return text.trim()?basic('lorebook',text):'';
    }
    function loreAt(pos){
      for(const entry of byPos.get(pos)||[])emit(entry.row.role,formatted(entry),entry.source);
    }
    function includeHistory(){
      emit('system',basic(ctx.isGroup?'groupChatStart':'chatStart'),ctx.isGroup?'群聊起始':'聊天起始');
      for(let i=0;i<=history.length;i++){
        const queue=slots.get(i)||[];
        for(const entry of queue){
          const {row,source,kind,d}=entry;
          const text=kind==='lore'?formatted(entry):kind==='preset'?prompt(row):renderRow(row,kind);
          emit(row.role,text,source+' · 深度 '+d);
        }
        if(i<history.length){
          const msg=history[i];
          emit(msg.role,msg.content,'聊天历史 · '+(i+1));
        }
      }
      if(action==='continue')emit('system',basic('continueNudge'),'继续推进');
      else if(action==='impersonate')emit('system',basic('impersonation'),'代用户回复');
      else if(ctx.isGroup&&ctx.groupNudge!==false)emit('system',basic('groupNudge'),'群聊推进');
    }
    // Worldbook example slots accept the same speaker-labelled lines as
    // character examples. Plain, unlabeled entries retain their own role.
    function dialogue(raw,role,source,fromBook=false){
      const includeStart=!fromBook||/<START>/i.test(raw);
      for(const part of raw.split(/<START>/i)){
        if(!part.trim())continue;
        if(includeStart)emit('system',basic('exampleMessageStart'),'示例对话起始');
        let who=role,buf=[];
        const flush=()=>{emit(who,buf.join('\n').trim(),source);buf=[]};
        for(const line of part.split(/\r?\n/)){
          const header=/^\s*([^:：\r\n]{1,160})[:：]\s*(.*)$/u.exec(line);
          const speaker=header?.[1].trim();
          if(header&&(speaker===ctx.user||speaker===ctx.char)){
            flush();who=speaker===ctx.user?'user':'assistant';buf.push(header[2]);
          }else buf.push(line);
        }
        flush();
      }
    }
    function examples(role){
      const at=pos=>{
        for(const entry of byPos.get(pos)||[])dialogue(formatted(entry),entry.row.role,entry.source,true);
      };
      at('exampleBefore');
      dialogue(resolve('mesexamples')||'',role,'示例对话');
      at('exampleAfter');
    }
    const done=new Set();
    for(const item of items){
      const id=item.identifier;
      if(item.marker||markers.has(id)){
        if(done.has(id)){warnings.add('相同的位置标记只执行一次。');continue}
        done.add(id);
        if(id==='chatHistory')includeHistory();
        else if(id==='worldInfoBefore')loreAt('before');
        else if(id==='worldInfoAfter')loreAt('after');
        else if(id==='dialogueExamples')examples(item.role);
        else {
          const field=({personaDescription:'persona',charDescription:'description',charPersonality:'personality',scenario:'scenario'})[id];
          if(!field){warnings.add('存在未识别的位置标记，已跳过。');continue}
          if(resolve(field)?.trim())emit(item.role,basic(field),markers.get(id));
        }
      }else if(item.position!=='depth')emit(item.role,prompt(item),'预设 · '+(item.name||id));
    }
    const {messages,sources}=postprocess(list,ctx.postprocess||'none',p.squash===true,warnings);
    if(!messages.length)warnings.add('当前预设没有生成可发送的消息。');
    const params=sampling(p.params,ctx.params);
    const body={model:str(ctx.model),messages,stream:!!ctx.stream,...params};
    return {body,sources,pluginRows:list,warnings:[...warnings],variables:{...vars},globalVariables:{...globals}};
  }
  window.DJPreset=Object.freeze({postprocess,parse,export:exportPreset,build,renderText});
})();


/* 渡界 · OpenAI 兼容传输层，密钥只经 Authorization 传递。 */
(() => {
  'use strict';
  class TransportError extends Error {
    constructor(message, name = 'TransportError') { super(message); this.name = name; }
  }
  const fail = message => { throw new TransportError(message); };
  const cancelled = () => new TransportError('已停止本轮请求。', 'AbortError');
  function endpoint(url, kind = 'chat') {
    const raw = String(url ?? '').trim();
    if (!raw) fail('请先填写 API 地址。');
    if (!/^https?:\/\/[^/]/i.test(raw) || /[?#\\\s\x00-\x1f]/.test(raw))
      fail('请填写完整的 API 地址，不要附加查询参数、密钥或片段。');
    let u;
    try { u = new URL(raw); } catch { fail('API 地址无效。'); }
    if (u.username || u.password || raw.split('/')[2].includes('@'))
      fail('请将密钥填入单独的 API Key 栏。');
    if (u.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
      fail('远程 API 地址须使用 HTTPS。');
    if (kind !== 'chat' && kind !== 'models') fail('请求类型无效。');
    const path = u.pathname.replace(/\/+$/, '');
    const base = path ? path.replace(/\/(?:chat\/completions|models)$/i, '') : '/v1';
    return u.origin + base + (kind === 'models' ? '/models' : '/chat/completions');
  }
  const httpErrors = {
    400:'请求格式不符，请核对模型支持的消息角色、参数与上下文长度。',
    401:'鉴权失败，请核对 API Key。', 402:'接口余额不足，请检查服务商账户。',
    403:'访问被拒绝，请核对模型权限。', 404:'路径或模型不存在，请检查 API 地址和模型名。',
    405:'接口不支持此请求方式。', 408:'服务端等待超时，请重试。',
    413:'请求过大，请缩短历史或减少注入内容。', 415:'接口不接受 JSON 请求。',
    422:'模型不接受当前请求参数。', 429:'请求过于频繁或额度不足，请稍后再试。',
    502:'网关暂时不可用。', 503:'服务暂时不可用。', 504:'网关超时，请稍后再试。'
  };
  function parseJson(s) {
    try { return JSON.parse(s); }
    catch { fail('接口返回了不完整或无法解析的 JSON，请核对 API 地址和协议。'); }
  }
  function checkPayload(p) {
    if (p?.error || p?.type === 'error') {
      const code = p?.error?.code;
      if (code === 'context_length_exceeded') fail('超出模型上下文长度，请缩短历史或减少注入内容。');
      if (code === 'invalid_api_key') fail('鉴权失败，请核对 API Key。');
      fail('接口返回错误，请核对地址、模型、参数和余额。');
    }
  }
  function textOf(content) {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content.filter(x => x && !x.thought && ['text','output_text'].includes(x.type) &&
      typeof x.text === 'string').map(x => x.text).join('');
  }
  // API-provided function requests stay out of the text stream. The host,
  // never the transport, decides which advertised functions may run.
  function toolCollector(guard) {
    const slots = new Map();
    let reasoning = '';
    const invalid = () => fail('工具调用格式无效或返回不完整，本轮未执行工具。');
    const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
    function append(message, streaming, finished) {
      if (message == null) return;
      if (!object(message) || message.function_call != null) invalid();
      if (message.reasoning_content != null) {
        if (typeof message.reasoning_content !== 'string' || finished && message.reasoning_content) invalid();
        reasoning += message.reasoning_content;
      }
      const parts = message.tool_calls;
      if (parts == null) return;
      if (!Array.isArray(parts) || finished && parts.length) invalid();
      const seen = new Set();
      for (const [position,part] of parts.entries()) {
        if (!object(part)) invalid();
        const index = !streaming && part.index === undefined ? position : part.index;
        if (!Number.isSafeInteger(index) || index < 0 || seen.has(index)) invalid();
        seen.add(index);
        const slot = slots.get(index) || {id:'',type:'',function:{name:'',arguments:''}};
        if (part.type != null) {
          if (part.type !== 'function') invalid();
          slot.type = part.type;
        }
        if (part.id != null) {
          if (typeof part.id !== 'string' || !part.id || /[\s\0]/.test(part.id) || slot.id && slot.id !== part.id) invalid();
          slot.id = part.id;
        }
        if (part.function != null) {
          if (!object(part.function)) invalid();
          for (const key of ['name','arguments']) {
            const value = part.function[key];
            if (value == null) continue;
            if (typeof value !== 'string') invalid();
            slot.function[key] += value;
          }
        } else if (!streaming || !part.id && !part.type) invalid();
        slots.set(index,slot);
      }
    }
    function result(text,usage) {
      if (!slots.size) invalid();
      const ids = new Set(), toolCalls = [];
      guard(reasoning);
      for (let i=0;i<slots.size;i++) {
        const item = slots.get(i);
        if (!item?.id || ids.has(item.id) || item.type !== 'function') invalid();
        const fn = item.function;
        if (!fn.name || /[\s\x00-\x1f]/.test(fn.name) || !fn.arguments.trim()) invalid();
        guard(item.id); guard(fn.name); guard(fn.arguments);
        let values;
        try {
          values = JSON.parse(fn.arguments,(key,value) => {
            guard(key);
            if (typeof value === 'string') guard(value);
            if (typeof value === 'number' && !Number.isFinite(value)) invalid();
            return value;
          });
        } catch(e) {
          if (e instanceof TransportError) throw e;
          invalid();
        }
        if (!object(values)) invalid();
        ids.add(item.id);toolCalls.push(item);
      }
      return {text,finishReason:'tool_calls',usage:usage ?? null,toolCalls,
        ...(reasoning ? {reasoningContent:reasoning} : {})};
    }
    return {append,result,hasCalls:() => slots.size > 0};
  }
  function finish(reason, text, usage, complete, tools) {
    if (['length','max_tokens','max_output_tokens'].includes(reason))
      fail('回复已达长度上限，本轮未完成。请提高输出上限或缩短上下文后重试。');
    if (reason === 'tool_calls' && tools) return tools.result(text,usage);
    if (['tool_calls','function_call'].includes(reason)) fail('模型请求了工具调用，本轮尚未生成完整正文。');
    if (reason === 'content_filter') fail('接口过滤了本轮回复。');
    if (tools?.hasCalls()) fail('工具调用缺少正确的结束标记，本轮未执行工具。');
    if (!complete && !reason) fail('流式回复在结束标记前断开，本轮未完成。');
    if (reason && !['stop','end_turn','stop_sequence','eos','eos_token','completed'].includes(reason))
      fail('接口未正常结束生成，请重试。');
    if (!text.trim()) fail('接口没有返回可用的角色正文，请核对模型和输出上限。');
    return { text, finishReason: reason || 'stop', usage: usage ?? null };
  }
  function modelNames(p) {
    checkPayload(p);
    const rows = Array.isArray(p) ? p : p?.data ?? p?.models;
    if (!Array.isArray(rows)) fail('无法解析模型列表，可手动填写模型名。');
    const names = rows.map(m => typeof m === 'string' ? m : m?.id ?? m?.name)
      .filter(id => typeof id === 'string' && id.trim() && !/[\r\n\0]/.test(id));
    if (!names.length) fail('接口没有返回可用的模型名，可手动填写。');
    return [...new Set(names)];
  }
  function sse(emit,tools) {
    let content = '', reason = '', usage, ended = false, event = [], tail = '', cr = false;
    function frame() {
      const data = event.join('\n').trim(); event = [];
      if (!data || ended) return;
      if (data === '[DONE]') { ended = true; return; }
      const p = parseJson(data);
      checkPayload(p);
      if (p?.usage) usage = p.usage;
      if (!Array.isArray(p?.choices)) return;
      const choice = p.choices.find(c => c && Number(c.index ?? 0) === 0);
      if (!choice) return;
      const message = choice.delta ?? choice.message;
      if (tools) {
        if (reason && choice.finish_reason) fail('接口返回了重复的结束标记。');
        tools.append(message,choice.delta != null,!!reason);
      }
      const delta = textOf(message?.content);
      if (delta) {
        if (reason) fail('结束标记后仍有正文，接口响应异常。');
        content += delta;
        emit(delta,content);
      }
      if (choice.finish_reason) reason = choice.finish_reason;
    }
    function line(s) {
      if (!s) { frame(); return; }
      if (s === 'event: error' || s === 'event:error') fail('服务端中止了流式回复。');
      if (!s.startsWith('data:')) return;
      if (/^data:\s*\[DONE\]\s*$/.test(s)) { frame(); ended = true; return; }
      // Some compatible gateways separate complete JSON records by only one newline.
      if (event.length === 1 && /\}\s*$/.test(event[0]) && /^data:\s*\{/.test(s)) frame();
      event.push(s.slice(5).replace(/^ /, ''));
    }
    function push(chunk) {
      if (cr && chunk[0] === '\n') chunk = chunk.slice(1);
      cr = chunk.endsWith('\r');
      const rows = chunk.split(/\r\n|\n|\r/);
      rows[0] = tail + rows[0];
      tail = rows.pop();
      for (const s of rows) {
        line(s);
        if (ended) break;
      }
      return ended;
    }
    return {push, result() {
      if (!ended && tail) line(tail);
      frame();
      return finish(reason, content, usage, ended,tools);
    }};
  }
  async function decode(res, kind, emit, signal, progress, tools) {
    const chat = kind === 'chat';
    let stream, raw = '', mode = chat ? '' : 'json', size = 0;
    const feed = chunk => {
      if (!chunk) return false;
      if (mode === 'sse') return stream.push(chunk);
      raw += chunk;
      if (mode === 'json' || !raw.trimStart()) return false;
      if (/^\s*[\[{]/.test(raw)) { mode = 'json'; return false; }
      mode = 'sse';
      stream = sse(emit,tools);
      return stream.push(raw.trimStart());
    };
    if (res.body?.getReader) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8', {fatal:true});
      const stop = () => { reader.cancel().catch(() => {}); };
      signal.addEventListener('abort', stop, {once:true});
      try {
        while (true) {
          if (signal.aborted) throw cancelled();
          const {value,done} = await reader.read();
          if (signal.aborted) throw cancelled();
          if (done) { feed(decoder.decode()); break; }
          progress();
          size += value.byteLength;
          if (size > 32 * 1024 * 1024) fail('接口响应过大，请缩短本次生成长度。');
          if (feed(decoder.decode(value,{stream:true}))) break;
        }
      } finally {
        signal.removeEventListener('abort', stop);
        stop();
        reader.releaseLock();
      }
    } else {
      feed(await res.text());
    }
    if (signal.aborted) throw cancelled();
    if (stream) return stream.result();
    const p = parseJson(raw);
    if (!chat) return modelNames(p);
    checkPayload(p);
    const c = Array.isArray(p?.choices) && p.choices.find(x => x && Number(x.index ?? 0) === 0);
    if (!c?.message) fail('接口未返回 Chat Completions 消息，请检查模型与接口协议。');
    tools?.append(c.message,false,false);
    const result = finish(c.finish_reason, textOf(c.message.content), p.usage, true,tools);
    if (result.text) emit(result.text, result.text);
    return result;
  }
  async function run(kind, {url,key,body,signal,onDelta,acceptTools}) {
    if (signal?.aborted) throw cancelled();
    const path = endpoint(url,kind);
    const token = String(key ?? '').trim().replace(/^Bearer\s+/i,'');
    if (token && !/^[\x21-\x7e]+$/.test(token)) fail('API Key 含空格或非法字符。');
    const chat = kind === 'chat', ctrl = new AbortController();
    const opt = {method: chat ? 'POST' : 'GET', headers:{}, signal:ctrl.signal,
      redirect:'error', credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store'};
    if (token) opt.headers.Authorization = 'Bearer ' + token;
    if (chat) {
      if (!body || typeof body !== 'object' || Array.isArray(body)) fail('缺少有效请求体。');
      opt.headers['Content-Type'] = 'application/json';
      if (body.stream) opt.headers.Accept = 'text/event-stream';
      try { opt.body = JSON.stringify(body); }
      catch { fail('请求体无法序列化为 JSON。'); }
    }
    let idle, total, interrupt, timeout = false, tail = '';
    const aborted = new Promise((_,reject) => { interrupt = reject; });
    const stop = () => { interrupt(cancelled()); ctrl.abort(); };
    const expire = () => { timeout = true; stop(); };
    const progress = () => { clearTimeout(idle); idle = setTimeout(expire, chat ? 120000 : 30000); };
    // Prevent a misconfigured proxy's credential echo from entering a saved transcript.
    const guard = text => {
      if (token.length >= 8 && text.includes(token)) fail('接口回显了敏感信息，本次响应已丢弃。');
    };
    const emit = (d,t) => {
      if (ctrl.signal.aborted) throw cancelled();
      if (token.length >= 8) {
        const span = tail + d;
        guard(span);
        tail = span.slice(1-token.length);
      }
      if (onDelta) onDelta(d,t);
    };
    async function execute() {
      const res = await fetch(path,opt);
      if (ctrl.signal.aborted) throw cancelled();
      if (res.redirected || res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400))
        fail('已拒绝重定向，请直接填写最终 API 地址。');
      if (!res.ok) {
        if (res.body) res.body.cancel().catch(() => {});
        const status = Number(res.status);
        fail('HTTP ' + status + ' · ' + (httpErrors[status] || '接口暂时不可用，请稍后重试。'));
      }
      progress();
      const tools = chat && acceptTools === true ? toolCollector(field => {
        if (token && field.includes(token)) fail('接口回显了敏感信息，本次响应已丢弃。');
      }) : null;
      return decode(res,kind,emit,ctrl.signal,progress,tools);
    }
    signal?.addEventListener('abort',stop,{once:true});
    total = setTimeout(expire,chat ? 600000 : 30000);
    progress();
    try {
      const result = await Promise.race([execute(),aborted]);
      if (ctrl.signal.aborted) throw cancelled();
      if (chat) guard(JSON.stringify(result.usage));
      else result.forEach(guard);
      return result;
    } catch (e) {
      if (timeout) throw new TransportError('接口请求超时，请检查网络或稍后重试。','TimeoutError');
      if (ctrl.signal.aborted) throw cancelled();
      if (e instanceof TransportError) throw e;
      // Never forward native exception strings, remote error payloads or request headers.
      fail('未能完成请求，请检查网络、接口地址及服务端的跨域设置（CORS）。');
    } finally {
      clearTimeout(idle); clearTimeout(total);
      signal?.removeEventListener('abort',stop);
    }
  }
  window.DJNet = Object.freeze({endpoint,request:options => run('chat',options),models:options => run('models',options)});
})();

/* 渡界 · 文本消息的 Gemini GenerateContent / Claude Messages 适配。
   请求体由预览与发送共用。凭据只出现在对应的请求头中。 */
(() => {
  'use strict';
  class Problem extends Error {
    constructor(message,name='ProviderError'){super(message);this.name=name}
  }
  const fail = message => {throw new Problem(message)};
  const cancelled=()=>new Problem('已停止本轮请求。','AbortError');
  const providerOf=p=>{
    if(!p||p==='openai')return 'openai';
    if(p==='gemini'||p==='claude')return p;
    fail('接口协议无效，请重新选择。');
  };
  function base(url,provider){
    const g=provider==='gemini';
    let raw=String(url??'').trim();
    if(g)raw=raw.replace(/:streamGenerateContent\?alt=sse$/,':streamGenerateContent');
    window.DJNet.endpoint(raw); // Reuse validation, retaining nonstandard gateway prefixes.
    const u=new URL(raw);
    let path=u.pathname.replace(/\/+$/,'');
    if(g)path=path.replace(/\/models(?:\/[^/]+:(?:generateContent|streamGenerateContent))?$/i,'');
    else path=path.replace(/\/(?:messages|models)$/i,'');
    if(!path)path=g?'/v1beta':'/v1';
    return u.origin+path;
  }
  function endpoint(url,provider,model,stream=false){
    const p=providerOf(provider);
    if(p==='openai')return window.DJNet.endpoint(url);
    const root=base(url,p);
    if(p==='claude')return root+'/messages';
    const id=String(model??'').trim().replace(/^models\//,'');
    if(!id||!/^[-a-z0-9._]+$/i.test(id)||id==='.'||id==='..')fail('请填写有效的 Gemini 模型 ID。');
    return root+'/models/'+id+(stream?':streamGenerateContent?alt=sse':':generateContent');
  }
  function modelsEndpoint(url,provider){
    const p=providerOf(provider);
    return p==='openai'?window.DJNet.endpoint(url,'models'):base(url,p)+'/models';
  }
  const assign=(obj,key,v)=>{if(v!==undefined&&v!==null)obj[key]=v};
  function build(body,provider){
    const p=providerOf(provider);
    if(p==='openai')return body;
    const g=p==='gemini',system=[],dialog=[];
    for(const m of body.messages||[]){
      const parts=Array.isArray(m.content)?m.content:[{type:'text',text:m.content}];
      if(!parts.every(x=>x?.type==='text'&&typeof x.text==='string'))fail('当前原生接口仅支持文本消息。');
      if(!['system','developer','user','assistant'].includes(m.role))fail('当前接口不支持该消息角色。');
      const blocks=parts.map(x=>g?{text:x.text}:{type:'text',text:x.text});
      // Only the leading system block belongs in the provider's system field.
      // Preserve depth and post-history injections at their original turn boundary.
      if(!dialog.length&&(m.role==='system'||m.role==='developer')){system.push(...blocks);continue}
      const role=m.role==='assistant'?(g?'model':'assistant'):'user';
      const field=g?'parts':'content',previous=dialog[dialog.length-1];
      if(previous?.role===role)previous[field].push(...blocks);
      else dialog.push({role,[field]:blocks});
    }
    const limit=body.max_completion_tokens??body.max_tokens;
    const stop=Array.isArray(body.stop)?body.stop:typeof body.stop==='string'&&body.stop?[body.stop]:[];
    if(g){
      const native={contents:dialog},gen={};
      if(system.length)native.systemInstruction={parts:system};
      for(const [x,y] of Object.entries({temperature:'temperature',top_p:'topP',top_k:'topK',seed:'seed',
          frequency_penalty:'frequencyPenalty',presence_penalty:'presencePenalty'}))assign(gen,y,body[x]);
      assign(gen,'maxOutputTokens',limit);
      if(stop.length)gen.stopSequences=stop;
      if(body.response_format?.type==='json_object'||body.response_format?.type==='json_schema'){
        gen.responseMimeType='application/json';
        assign(gen,'responseJsonSchema',body.response_format.json_schema?.schema);
      }
      const tc={};
      const level=body.thinking_level??body.thinking?.thinkingLevel??body.reasoning_effort;
      const budget=body.thinking_budget??body.thinking?.budget_tokens??body.thinking?.thinkingBudget;
      if(body.enable_thinking===false||body.thinking?.type==='disabled'||level==='none')tc.thinkingBudget=0;
      else if(budget!=null)tc.thinkingBudget=budget;
      else if(typeof level==='string'&&/^(minimal|low|medium|high)$/i.test(level))tc.thinkingLevel=level.toUpperCase();
      assign(tc,'includeThoughts',body.include_reasoning??body.thinking?.includeThoughts);
      if(Object.keys(tc).length)gen.thinkingConfig=tc;
      if(Object.keys(gen).length)native.generationConfig=gen;
      return native;
    }
    const native={model:body.model,messages:dialog,max_tokens:limit??4096,stream:!!body.stream};
    if(system.length)native.system=system;
    if(stop.length)native.stop_sequences=stop;
    for(const k of ['temperature','top_p','top_k'])assign(native,k,body[k]);
    const budget=body.thinking?.budget_tokens??body.thinking_budget;
    const mode=body.thinking?.type??(body.enable_thinking===false?'disabled':budget!=null?'enabled':'');
    if(['enabled','disabled','adaptive'].includes(mode)){
      native.thinking={type:mode};
      if(mode==='enabled'&&budget!=null)native.thinking.budget_tokens=budget;
      if(body.thinking?.display)native.thinking.display=body.thinking.display;
    }
    if(typeof body.reasoning_effort==='string'&&/^(low|medium|high|xhigh|max)$/.test(body.reasoning_effort))
      native.output_config={effort:body.reasoning_effort};
    if(body.response_format?.type==='json_schema'&&body.response_format.json_schema?.schema)
      native.output_config={...native.output_config,format:{type:'json_schema',schema:body.response_format.json_schema.schema}};
    return native;
  }
  function check(data){
    if(data?.error||data?.type==='error')fail('服务端返回错误，请核对模型、参数及上下文长度。');
  }
  // Parse one or more native records, including the final usage-only chunk.
  function responseDecoder(provider,emit){
    const g=provider==='gemini';
    let text='',reason='',usage=null,closed=false;
    const append=s=>{if(typeof s==='string'&&s){text+=s;emit(s,text)}};
    function consume(data){
      check(data);
      if(g){
        if(data?.promptFeedback?.blockReason)fail('Gemini 未接受本轮输入。');
        if(data.usageMetadata)usage=data.usageMetadata;
        const c=data.candidates?.find(x=>Number(x?.index??0)===0);
        if(!c)return;
        for(const part of c.content?.parts||[])if(!part.thought)append(part.text);
        if(c.finishReason)reason=c.finishReason;
      }else{
        const counts=data.usage??data.message?.usage;
        if(counts)usage={...usage,...counts};
        if(data.type==='message_stop')closed=true;
        if(data.stop_reason||data.delta?.stop_reason)reason=data.stop_reason||data.delta.stop_reason;
        if(data.type==='content_block_start'&&data.content_block?.type==='text')append(data.content_block.text);
        if(data.type==='content_block_delta'&&data.delta?.type==='text_delta')append(data.delta.text);
        if(Array.isArray(data.content))for(const block of data.content)if(block?.type==='text')append(block.text);
      }
    }
    function finish(sse){
      if(['MAX_TOKENS','max_tokens','model_context_window_exceeded'].includes(reason))fail('回复达到长度上限，本轮未完成。');
      if(reason&&!(g?['STOP']:['end_turn','stop_sequence']).includes(reason))
        fail('原生接口未正常结束文本生成，本轮未完成。');
      if(sse&&!closed&&!reason)fail('流式回复在结束标记前断开，本轮未完成。');
      if(!text.trim())fail('接口没有返回可用的正文。');
      return {text,finishReason:reason||'stop',usage};
    }
    return {consume,finish,done(){closed=true},get closed(){return closed}};
  }
  const parse=s=>{try{return JSON.parse(s)}catch{fail('无法解析响应，请检查接口协议及返回内容是否完整。')}};
  async function read(res,p,emit,ctrl,progress,listing){
    const reply=responseDecoder(p,emit);
    let format=listing?'json':'',raw='',tail='',event=[],cr=false;
    function dispatch(){
      const value=event.join('\n').trim();event=[];
      if(!value||reply.closed)return;
      if(value==='[DONE]')reply.done();
      else reply.consume(parse(value));
    }
    function feed(s){
      if(!s)return;
      if(format!=='sse'){
        raw+=s;
        if(format==='json'||!raw.trimStart())return;
        if(/^\s*[\[{]/.test(raw)){format='json';return}
        format='sse';s=raw.trimStart();raw='';
      }
      if(cr&&s[0]==='\n')s=s.slice(1);
      cr=s.endsWith('\r');
      const lines=(tail+s).split(/\r\n|\r|\n/);tail=lines.pop();
      for(const line of lines){
        if(!line)dispatch();
        else if(/^event:\s*error\s*$/.test(line))fail('接口终止了本轮生成。');
        else if(line.startsWith('data:')){
          const data=line.slice(5).replace(/^ /,'');
          if(event.length===1&&/\}\s*$/.test(event[0])&&/^\s*(?:\{|\[DONE\])/.test(data))dispatch();
          event.push(data);
          if(data.trim()==='[DONE]')dispatch();
        }
        if(reply.closed)break;
      }
    }
    if(res.body?.getReader){
      const reader=res.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
      const stop=()=>{reader.cancel().catch(()=>{})};
      let bytes=0;
      ctrl.signal.addEventListener('abort',stop,{once:true});
      try{
        while(!reply.closed){
          if(ctrl.signal.aborted)throw cancelled();
          const {value,done}=await reader.read();
          if(ctrl.signal.aborted)throw cancelled();
          if(done){feed(decoder.decode());break}
          progress();bytes+=value.byteLength;
          if(bytes>32*1024*1024)fail('接口响应过大，请缩短本次生成长度。');
          feed(decoder.decode(value,{stream:true}));
        }
      }finally{
        ctrl.signal.removeEventListener('abort',stop);
        stop();reader.releaseLock();
      }
    }else feed(await res.text());
    if(ctrl.signal.aborted)throw cancelled();
    if(format==='sse'){
      if(!reply.closed){feed('\n\n');dispatch()}
      return reply.finish(true);
    }
    const json=parse(raw);
    if(listing){check(json);return json}
    if(Array.isArray(json))json.forEach(reply.consume);
    else reply.consume(json);
    return reply.finish(Array.isArray(json));
  }
  const statuses={400:'请检查模型、消息顺序和参数。',401:'密钥无效。',403:'无权使用此接口或模型。',
    404:'未找到模型或接口路径。',413:'请求体过大。',422:'请核对原生接口的参数。',429:'请求过于频繁或额度不足。',529:'模型服务繁忙。'};
  async function run(options,listing){
    const {url,key,model,stream,body,signal,onDelta}=options;
    const p=providerOf(options.provider);
    if(p==='openai')return listing?window.DJNet.models(options):window.DJNet.request(options);
    if(signal?.aborted)throw cancelled();
    const g=p==='gemini',token=String(key??'').trim();
    if(token&&!/^[\x21-\x7e]+$/.test(token))fail('API Key 含空格或非法字符。');
    const path=listing?modelsEndpoint(url,p):endpoint(url,p,model,stream);
    const ctrl=new AbortController();
    const headers=g?{}:{'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'};
    if(token)headers[g?'x-goog-api-key':'x-api-key']=token;
    const init={method:listing?'GET':'POST',headers,signal:ctrl.signal,
      redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'};
    const guard=t=>{if(token.length>=8&&t.includes(token))fail('发现凭据信息，已中止请求。')};
    guard(path);
    if(!listing){
      if(!body||typeof body!=='object'||Array.isArray(body))fail('缺少有效的原生请求体。');
      if(!(g?body.contents:body.messages)?.length)fail('原生接口至少需要一条对话消息。');
      headers['Content-Type']='application/json';
      if(stream)headers.Accept='text/event-stream';
      try{init.body=JSON.stringify(body)}catch{fail('请求体无法序列化。')}
      guard(init.body);
    }
    let idle,total,interrupt,expired=false,tail='';
    const interruption=new Promise((_,reject)=>{interrupt=reject});
    const abort=()=>{interrupt(cancelled());ctrl.abort()};
    const expire=()=>{expired=true;abort()};
    const progress=()=>{clearTimeout(idle);idle=setTimeout(expire,listing?30000:120000)};
    function emit(d,full){
      if(ctrl.signal.aborted)throw cancelled();
      if(token.length>=8){tail+=d;guard(tail);tail=tail.slice(1-token.length)}
      if(onDelta)onDelta(d,full);
    }
    async function page(address){
      if(ctrl.signal.aborted)throw cancelled();
      guard(address);
      const res=await fetch(address,init);
      if(ctrl.signal.aborted)throw cancelled();
      if(res.redirected||res.type==='opaqueredirect'||(res.status>=300&&res.status<400))
        fail('已拒绝重定向，请直接填写最终 API 地址。');
      if(!res.ok){
        if(res.body)res.body.cancel().catch(()=>{});
        fail('HTTP '+Number(res.status)+' · '+(statuses[res.status]||'接口暂时不可用，请稍后重试。'));
      }
      progress();
      return read(res,p,emit,ctrl,progress,listing);
    }
    async function execute(){
      if(!listing){
        const result=await page(path);guard(JSON.stringify(result.usage));return result;
      }
      const names=new Set(),seen=new Set();
      let cursor='';
      do{
        const address=new URL(path);
        if(cursor)address.searchParams.set(g?'pageToken':'after_id',cursor);
        const data=await page(address.href),rows=g?data.models:data.data;
        if(!Array.isArray(rows))fail('模型列表格式异常，可手动填写模型 ID。');
        for(const row of rows){
          if(g&&Array.isArray(row?.supportedGenerationMethods)&&!row.supportedGenerationMethods.includes('generateContent'))continue;
          const id=g?row?.name:row?.id;
          if(typeof id!=='string'||!id.trim()||/[\r\n\0]/.test(id))continue;
          guard(id);
          names.add(g?id.replace(/^models\//,''):id);
        }
        cursor=g?data.nextPageToken:data.has_more?data.last_id:'';
        if(cursor){
          if(typeof cursor!=='string'||seen.has(cursor)||seen.size>=100)fail('模型列表分页异常，请手动填写模型名。');
          guard(cursor);seen.add(cursor);
        }
      }while(cursor);
      if(!names.size)fail('接口没有返回可用的模型名，请手动填写。');
      return Array.from(names);
    }
    signal?.addEventListener('abort',abort,{once:true});
    total=setTimeout(expire,listing?90000:600000);progress();
    try{
      const result=await Promise.race([execute(),interruption]);
      if(ctrl.signal.aborted)throw cancelled();
      return result;
    }catch(e){
      if(expired)throw new Problem('接口请求超时，请稍后重试。','TimeoutError');
      if(ctrl.signal.aborted)throw cancelled();
      if(e instanceof Problem)throw e;
      fail('未能完成请求，请检查网络、接口地址及浏览器跨域访问权限（CORS）。');
    }finally{
      clearTimeout(idle);clearTimeout(total);signal?.removeEventListener('abort',abort);
    }
  }
  window.DJProvider=Object.freeze({endpoint,modelsEndpoint,build,request:o=>run(o,false),models:o=>run(o,true)});
})();

/* 渡界 · 世界书向量。rank 无网络副作用，remote 仅供已启用的主动操作调用。 */
(() => {
  'use strict';
  const defaults = Object.freeze({mode:'off',threshold:0.2,depth:2,topK:5,url:'',model:'',persist:false});
  const number = (v,def) => v==null || v==='' || !Number.isFinite(Number(v)) ? def : Number(v);
  const count = (v,def) => Math.max(0,Math.trunc(number(v,def)));
  const str = v => typeof v==='string' ? v.trim() : '';
  const contexts = new Map();
  let bytes = 0, epoch = 0;
  // Serialize disk operations. An older in-flight request may finish after
  // clear(), but its generation is no longer permitted to repopulate either cache.
  let pending=Promise.resolve();
  function disk(mode,fn){
    const task=pending.then(()=>new Promise(resolve=>{
      let db,ended=false;
      const done=ok=>{ended=true;clearTimeout(timer);db?.close();resolve(ok===true)};
      const timer=setTimeout(done,2500);
      try{
        const req=globalThis.indexedDB.open('dujie-vectors',1);
        req.onblocked=req.onerror=()=>done(false);
        req.onupgradeneeded=()=>{
          req.result.createObjectStore('docs',{keyPath:'id'}).createIndex('time','time');
        };
        req.onsuccess=()=>{
          db=req.result;
          if(ended){db.close();return}
          clearTimeout(timer);
          try{
            const tx=db.transaction('docs',mode);
            tx.oncomplete=()=>done(true);
            tx.onabort=()=>done(false);
            fn(tx.objectStore('docs'));
          }catch{done(false)}
        };
      }catch{done(false)}
    }));
    pending=task.catch(()=>false);
    return pending;
  }
  const clear=()=>{
    contexts.clear();bytes=0;epoch++;
    return disk('readwrite',store=>store.clear());
  };
  async function identifiers(scope,entries){
    const ids=new Map();
    try{
      const encoder=new TextEncoder();
      for(const {text} of entries)if(!ids.has(text)){
        const key=await globalThis.crypto.subtle.digest('SHA-256',encoder.encode(scope+text));
        ids.set(text,Array.from(new Uint8Array(key),b=>b.toString(16).padStart(2,'0')).join(''));
      }
      return ids;
    }catch{return null}
  }
  function saveDocs(items,start){
    return disk('readwrite',store=>{
      if(start!==epoch)return;
      const time=Date.now();
      // At most 512 x 8192 float32 values (16 MiB of vector payload).
      for(const [id,v] of items.slice(-512))if(v.length<=8192)store.put({id,v,time});
      const count=store.count();
      count.onsuccess=()=>{
        let remove=count.result-512;
        if(remove<=0)return;
        const cursor=store.index('time').openCursor();
        cursor.onsuccess=()=>{
          const row=cursor.result;
          if(row){row.delete();if(--remove>0)row.continue()}
        };
      };
    });
  }
  class VectorError extends Error {
    constructor(message){super(message);this.name='VectorError'}
  }
  const fail=message=>{throw new VectorError(message)};
  function checkStop(signal) {
    if(signal?.aborted){const e=new Error('已停止向量检索。');e.name='AbortError';throw e}
  }
  function endpoint(url){
    const raw=str(url);
    if(!raw || !/^https?:\/\/[^/]/i.test(raw) || /[?#\\\s\x00-\x1f]/.test(raw))
      fail('请填写完整的向量 API 地址，不要附带查询参数或密钥。');
    let u;
    try{u=new URL(raw)}catch{fail('向量 API 地址无效。')}
    if(u.username||u.password||raw.split('/')[2].includes('@'))fail('请将向量 API 密钥填入单独的密钥栏。');
    if(u.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(u.hostname))
      fail('远程向量 API 地址须使用 HTTPS。');
    const path=u.pathname.replace(/\/+$/,'');
    return u.origin+(path?path.replace(/\/(?:embeddings|chat\/completions|models)$/i,''):'/v1')+'/embeddings';
  }
  function query(history,depth) {
    const lines=[];
    if(Array.isArray(history))for(let i=history.length-1;i>=0&&lines.length<depth;i--){
      const m=history[i];
      if(!m||m.hidden||m.isHidden||m.visible===false||m.excluded||!['user','assistant'].includes(m.role))continue;
      const text=Array.isArray(m.content)?m.content.filter(p=>p?.type==='text'&&!p.thought).map(p=>str(p.text)).filter(Boolean).join('\n'):str(m.content);
      if(text)lines.push(text);
    }
    return lines.reverse().join('\n');
  }
  function prepare(books,ctx,cfg) {
    const mode=['local','remote'].includes(cfg.mode)?cfg.mode:'off';
    const result={mode,count:0,hits:[],warnings:[],requests:0,cached:0};
    const entries=[];
    for(const [bi,b] of (books||[]).entries())if(b&&b.enabled!==false){
      for(const [i,e] of (b.entries||[]).entries()){
        if(!e||e.enabled===false||e.strategy==='constant'||!(e.vectorized||e.strategy==='vectorized'))continue;
        const text=str(e.content);
        if(text)entries.push({id:e.id??i,bookId:b.id??bi,name:e.name||'未命名条目',bookName:b.name||'世界书',text});
      }
    }
    result.count=entries.length;
    const question=query(ctx?.history,count(cfg.depth,defaults.depth));
    const limit=count(cfg.topK,defaults.topK);
    const threshold=Math.max(-1,Math.min(1,number(cfg.threshold,defaults.threshold)));
    if(entries.length&&mode!=='off'){
      if(!question)result.warnings.push('没有可用于向量查询的用户或角色消息，仅检查关键词。');
      if(!limit)result.warnings.push('向量候选数为 0，仅检查关键词。');
    }
    return {entries,question,limit,threshold,result,ready:!!(mode!=='off'&&entries.length&&question&&limit)};
  }
  function finish(job,similarities) {
    const {entries,limit,threshold,result}=job;
    result.hits=entries.map(({text,...row},i)=>{
      // Account for normalization to Float32 before applying an inclusive threshold.
      const s=similarities[i];
      return {...row,score:s>1-1e-7?1:s< -1+1e-7?-1:s};
    })
      .sort((a,b)=>b.score-a.score)
      .map((row,i)=>{
        const reason=row.score<threshold?'向量相似度低于阈值':i>=limit?'超出向量候选上限':'';
        return {...row,hit:!reason,reason};
      });
    return result;
  }

  // Word unigrams, plus Han character unigrams and overlapping bigrams.
  function terms(text) {
    const tf=new Map();
    const add=(term,weight=1)=>tf.set(term,(tf.get(term)||0)+weight);
    for(const [chunk] of text.normalize('NFKC').toLowerCase().matchAll(/\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu)){
      if(/\p{Script=Han}/u.test(chunk)){
        let prior='';
        for(const ch of chunk){add(ch);if(prior)add(prior+ch);prior=ch}
      }else add(chunk);
    }
    return tf;
  }
  function rank(books,ctx={},cfg={}) {
    const job=prepare(books,ctx,cfg);
    const {entries,question,result}=job;
    if(!job.ready)return result;
    if(result.mode==='remote'){
      result.warnings.push('本次预览未联网。发送或运行在线检索时，向量命中结果可能变化。');
      return result;
    }
    const q=terms(question);
    if(!q.size){result.warnings.push('查询消息缺少可匹配文字，仅检查关键词。');return result}
    const docs=entries.map(x=>terms(x.text)), df=new Map();
    for(const d of docs)for(const term of d.keys())df.set(term,(df.get(term)||0)+1);
    function weight(row){
      let norm=0;
      for(const [term,n] of row){
        const idf=1+Math.log((1+docs.length)/(1+(df.get(term)||0)));
        const w=(1+Math.log(n))*idf*(/^\p{Script=Han}$/u.test(term)?0.55:1);
        row.set(term,w);norm+=w*w;
      }
      return Math.sqrt(norm);
    }
    const qnorm=weight(q);
    return finish(job,docs.map(d=>{
      const dnorm=weight(d);
      if(!dnorm)return 0;
      let dot=0;
      for(const [key,w] of d)dot+=w*(q.get(key)||0);
      return dot/(qnorm*dnorm);
    }));
  }

  // The memory cache is scoped to the embedding endpoint and model.
  // The token itself and the query are never persisted or used as cache keys.
  function lookup(id) {
    const entry=contexts.get(id);
    if(entry){contexts.delete(id);contexts.set(id,entry)}
    return entry?.value;
  }
  function store(id,value) {
    const size=id.length*2+value.byteLength;
    if(size>24*1024*1024)return;
    if(contexts.has(id)){bytes-=contexts.get(id).size;contexts.delete(id)}
    while(contexts.size>=2048||bytes+size>24*1024*1024) {
      const oldest=contexts.keys().next().value;
      bytes-=contexts.get(oldest).size;contexts.delete(oldest);
    }
    contexts.set(id,{value,size});bytes+=size;
  }
  function unit(input) {
    if(!Array.isArray(input)||!input.length||input.length>65536||!input.every(Number.isFinite))
      fail('向量接口返回了无效数值或维度。');
    const norm=Math.sqrt(input.reduce((s,v)=>s+v*v,0));
    if(!norm||!Number.isFinite(norm))fail('向量必须为非零有限数值。');
    return Float32Array.from(input,v=>v/norm);
  }
  async function request(url,model,input,token,signal){
    checkStop(signal);
    const ac=new AbortController(),stop=()=>ac.abort();
    signal?.addEventListener('abort',stop,{once:true});
    const timer=setTimeout(stop,60000);
    try{
      const headers={'Content-Type':'application/json'};
      if(token)headers.Authorization='Bearer '+token;
      const reply=await fetch(url,{method:'POST',body:JSON.stringify({model,input,encoding_format:'float'}),
        headers,signal:ac.signal,cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
      if(!reply.ok){
        const code=Number(reply.status);
        const info=({400:'请检查模型名、输入长度或批量请求支持。',401:'请核对独立的向量密钥。',403:'请检查模型权限。',404:'请检查 /embeddings 地址或模型名称。',429:'接口限流或额度不足。'})[code];
        fail('向量接口错误 HTTP '+code+'。'+(info||'请核对服务状态。'));
      }
      if(Number(reply.headers?.get?.('Content-Length'))>32*1024*1024)fail('向量接口响应过大。');
      const json=await reply.json();
      checkStop(signal);
      if(json?.error||!Array.isArray(json?.data)||json.data.length!==input.length)
        fail('向量返回条数与输入不一致，请核对接口的批量处理能力。');
      const rows=new Array(input.length);
      json.data.forEach((r,i)=>{
        const index=r?.index??i;
        if(!Number.isInteger(index)||index<0||index>=rows.length||rows[index]) fail('向量接口返回了异常的结果索引。');
        rows[index]=unit(r?.embedding);
      });
      return rows;
    }catch(e){
      checkStop(signal);
      if(ac.signal.aborted)fail('向量检索超时，请稍后重试。');
      if(e instanceof VectorError)throw e;
      if(e?.name==='SyntaxError')fail('向量接口返回内容不是有效的 JSON。');
      fail('向量请求未完成。请检查网络、接口地址和浏览器跨域许可。');
    }finally{
      clearTimeout(timer);signal?.removeEventListener('abort',stop);
    }
  }
  async function remote(books,ctx={},cfg={},options={}){
    if(cfg.mode!=='remote')return rank(books,ctx,cfg);
    const {key,signal}=options;
    checkStop(signal);
    const job=prepare(books,ctx,cfg);
    const {entries,question,result}=job;
    if(!job.ready)return result;
    const url=endpoint(cfg.url),model=str(cfg.model),token=str(key).replace(/^Bearer\s+/i,'');
    if(!model||/[\x00-\x1f]/.test(model))fail('请填写向量模型名。');
    if(token&&!/^[\x21-\x7e]+$/.test(token))fail('向量密钥含有空白或非法字符。');
    const scope=JSON.stringify([url,model])+'|',start=epoch;
    const documents=new Map(),missing=[];
    const ids=cfg.persist===true?await identifiers(scope,entries):null;
    const fallback=()=>result.warnings.push('本地持久缓存不可用，已回退到页面内存缓存。');
    if(cfg.persist===true&&!ids)fallback();
    if(ids&&start===epoch){
      const ok=await disk('readonly',cache=>{
        if(start!==epoch)return;
        for(const [text,id] of ids)if(!contexts.has(scope+text)&&text!==question){
          const read=cache.get(id);
          read.onsuccess=()=>{
            const v=read.result?.v;
            if(start===epoch&&v instanceof Float32Array&&v.length&&v.length<=8192&&v.every(Number.isFinite))
              store(scope+text,v);
          };
        }
      });
      if(!ok)fallback();
    }
    for(const {text} of entries){
      if(documents.has(text))continue;
      const saved=lookup(scope+text);
      documents.set(text,saved);
      if(!saved&&text!==question)missing.push(text);
      if(saved)result.cached++;
    }
    let qvec;
    const queue=[question,...missing];
    for(let first=0;first<queue.length;){
      checkStop(signal);
      let end=first+1,chars=queue[first].length;
      while(end<queue.length && end-first<32 && chars+queue[end].length<=48000)chars+=queue[end++].length;
      const batch=queue.slice(first,end),vectors=await request(url,model,batch,token,signal);
      result.requests++;
      checkStop(signal);
      if(!qvec)qvec=vectors[0];
      for(let i=0;i<vectors.length;i++){
        const vector=vectors[i],text=batch[i];
        if(vector.length!==qvec.length)fail('同一向量模型返回了不同维度，请核对服务配置。');
        if(documents.has(text)){
          documents.set(text,vector);
          if(epoch===start)store(scope+text,vector);
        }
      }
      first=end;
    }
    const ranked=finish(job,entries.map(e=>{
      const vec=documents.get(e.text);
      if(vec?.length!==qvec.length){clear();fail('向量维度已变化。已清除旧缓存，请重新检索。')}
      let dot=0; for(let i=0;i<qvec.length;i++)dot+=qvec[i]*vec[i];
      return dot;
    }));
    if(ids&&start===epoch&&!result.warnings.length){
      const items=[];
      for(const [text,v] of documents)if(text!==question)items.push([ids.get(text),v]);
      if(items.length&&!await saveDocs(items,start))fallback();
      checkStop(signal);
    }
    return ranked;
  }
  window.DJVector=Object.freeze({rank,remote,endpoint,defaults,clear});
})();

/* Compare native request bodies locally. Never echo text, URLs or binary data. */
(() => {
  'use strict';
  const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
  const record = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const MAX_TEXT = 24 * 1024 * 1024, MAX_NODES = 200000, MAX_DEPTH = 64, MAX_SHOW = 100;
  const roles = new Set(['system','developer','user','assistant','tool','function','model']);
  const systemField = /^(?:system|systemInstruction|system_instruction|instructions)(?:\.|\[|$)/;
  const sampleField = /^(?:(?:generationConfig|generation_config|textConfig)\.)?(?:temperature|top_?[kp]|topK|topP|maxTokens|max_tokens|max_completion_tokens|maxOutputTokens|max_output_tokens|presencePenalty|frequencyPenalty|presence_penalty|frequency_penalty|candidateCount|candidate_count|seed|stop|stopSequences|stop_sequences|thinkingConfig|thinking_config|reasoning_effort)(?:\.|\[|$)/;
  const mediaField = /(?:^|\.)(?:inlineData|inline_data|fileData|file_data|source|audio|video|image_url|audio_url|input_audio|image|file|file_id|file_data|mimeType|media_type|mime_type|fileUri|file_uri|data|url)(?:\.|\[|$)/;
  const labels = new Set(['messages','content','role','name','type','text','image_url','url','detail','input_audio','audio','data','format','tool_calls','tool_call_id','function','arguments','index','id','reasoning_content','refusal','annotations','json_schema','schema','strict','properties','tool_choice','stop','max_tokens','cache_control','reasoning','effort','enabled','settings']);
  for(const key of ('contents systemInstruction system_instruction instructions input parts inlineData inline_data mimeType mime_type fileData file_data fileUri file_uri image source video media_type file file_id audio_url filename tools toolConfig tool_config functionCall function_call functionResponse function_response functionDeclarations function_declarations parameters args response generationConfig generation_config topP topK top_p top_k temperature maxTokens maxOutputTokens max_output_tokens max_completion_tokens candidateCount candidate_count frequencyPenalty presencePenalty frequency_penalty presence_penalty stopSequences stop_sequences seed responseMimeType response_mime_type responseSchema response_schema thinkingConfig thinking_config thinkingBudget thinking_budget includeThoughts include_thoughts thinkingLevel thinking_level thought thoughtSignature thought_signature safetySettings category threshold cachedContent budget_tokens thinking system stream ttl').split(' ')) labels.add(key);
  const credentialField = key => /^(?:(?:proxy)?authorization|(?:x|xgoog|openai|anthropic|google|azure)?apikey|(?:x)?(?:access|auth|bearer|id|refresh|session|csrf)?token|(?:set)?cookie|(?:api|client)?secret|secretkey|privatekey|password|passwd|sessionid|credentials|credential|key)$/.test(key.toLowerCase().replace(/[ _.-]/g,''));
  const safeMask = x => typeof x === 'string' && /^(?:(?:bearer|basic)\s+)?(?:sk-)?[\[<{(]?(?:[*.•●×…]+|x{3,}|redacted|removed|hidden|masked|omitted|your[_-]?(?:api[_-]?)?key|(?:已)?(?:隐去|脱敏|隐藏|删除|移除|打码))[\]}>)]?$/i.test(x.trim());
  function sensitive() { throw Error('发现可能未脱敏的凭证。请去掉请求头、Cookie、密钥和令牌后再对照。'); }
  function limit() { throw Error('请求数据过大或嵌套过深，请仅选取单次请求体。'); }
  function inspectText(value) {
    if (/(?:^|[^0-9A-Za-z])(?:sk-(?:proj-|ant-|or-)?[A-Za-z0-9_-]{10,}|AIza[A-Za-z0-9_-]{30,}|gh[pousr]_[A-Za-z0-9]{25,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,})|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|https?:\/\/[^\s/?#@]{1,300}:[^\s/?#@]{1,300}@/i.test(value)) sensitive();
    const inline = /(?:\bbearer[ \t]+|[?&](?:key|x-goog-signature|x-amz-signature)=|(?:^|[?&\s'"])(?:x[-_](?:goog[-_])?)?(?:api[-_]?key|access[-_]?token|refresh[-_]?token|authorization|password|token|cookie)['"]?[ \t]{0,20}[:=][ \t]{0,20}['"]?(?:(?:bearer|basic)[ \t]+)?)([^\s,;&'"]+)/gi;
    for (const match of value.matchAll(inline)) if (!safeMask(match[1])) sensitive();
  }
  function unpack(raw, label) {
    let nodes=0, chars=0;
    function check(x,depth=0) {
      if (++nodes > MAX_NODES || depth > MAX_DEPTH) limit();
      if (typeof x === 'string') {
        if ((chars+=x.length)>MAX_TEXT) limit();
        inspectText(x);
      } else if (Array.isArray(x)) {
        if (x.length>MAX_NODES) limit();
        for (const v of x) check(v,depth+1);
      } else if (record(x)) {
        const keys=Object.keys(x);
        if (keys.length>20000) limit();
        const name=Object.getOwnPropertyDescriptor(x,'name')?.value;
        const header = typeof name==='string' && name.length<100 && credentialField(name) && own(x,'value');
        for (const k of keys) {
          if (k.length>1024 || (chars+=k.length)>MAX_TEXT) limit();
          inspectText(k);
          const desc=Object.getOwnPropertyDescriptor(x,k);
          if (!desc || !own(desc,'value')) throw Error('请使用标准 JSON 对象。');
          const v=desc.value;
          if ((credentialField(k) || (header && k==='value')) && v!==null && v!=='') {
            const masked=v0=>v0===null || v0==='' || safeMask(v0);
            if (Array.isArray(v)) {
              if (v.length>100 || !v.every(masked)) sensitive();
            } else if (!masked(v) && !(record(v) && own(v,'type') && own(x,'key') && k==='key')) sensitive();
          }
          check(v,depth+1);
        }
      } else if (!(x===null || typeof x==='boolean' || Number.isFinite(x))) {
        throw Error('请使用标准 JSON 请求体。');
      }
    }
    let body=raw;
    if (record(raw) && !own(raw,'messages') && !own(raw,'contents') && !own(raw,'input') && own(raw,'body')) {
      const shell=Object.create(null);
      const keys=Object.keys(raw);
      if (keys.length>20000) limit();
      for (const k of keys) if (k!=='body') shell[k]=raw[k];
      check(shell);
      body=raw.body;
      if (typeof body==='string') {
        if (body.length>MAX_TEXT) limit();
        try { body=JSON.parse(body); } catch { throw Error(label+' 的 body 不是有效的请求 JSON。'); }
      }
    }
    check(body);
    if(record(body)) {
      const key=['messages','contents','input'].find(k=>own(body,k));
      if(key) {
        const rows=body[key];
        const n=Array.isArray(rows) && rows.every(record) ? rows.length :
          key==='input' && typeof rows==='string' && rows.length ? 1 : 0;
        if(n) return {body,key,n};
      }
    }
    throw Error(label+' 缺少有效的 messages、contents 或 input，请选择带完整消息的请求体。');
  }
  function lengths(a,b) {
    let common=0, i=0;
    while(i<a.length && i<b.length && a.codePointAt(i)===b.codePointAt(i)){
      i+=a.codePointAt(i)>65535?2:1;
      common++;
    }
    function count(s){
      let n=common;
      for (let j=i;j<s.length;n++) j+=s.codePointAt(j)>65535?2:1;
      return n;
    }
    return '第 '+(common+1)+' 个字符开始不同，Tavo '+count(a)+' 字符，本页 '+count(b)+' 字符';
  }
  const kind=x=>x===null?'空值':Array.isArray(x)?'数组':({string:'文本',number:'数字',object:'对象',boolean:'布尔值'})[typeof x];
  const role=x=>roles.has(x?.role)?x.role:(x && own(x,'role')?'自定义角色':'未标明角色');
  // Locate moved messages or parts by unique text. Duplicate or mixed parts
  // stay positional, so repeated dialogue cannot generate false move hints.
  function uniquePositions(rows) {
    const map=new Map();
    for(let i=0;i<rows.length;i++){
      const row=rows[i];
      const text=typeof row==='string'?row:row?.text??row?.content??row?.parts;
      const value=Array.isArray(text)&&text.length===1?text[0]?.text:text;
      if(typeof value==='string' && value)map.set(value,map.has(value)?-1:i);
    }
    return map;
  }
  function diff(expected,actual){
    const expectedData=unpack(expected,'Tavo 请求'), actualData=unpack(actual,'本页请求');
    const a=expectedData.body,b=actualData.body;
    const differences=[];
    let total=0, unknown=0;
    function field(key,path){
      if (labels.has(key) || (!path && /^[a-zA-Z][A-Za-z0-9_]{0,47}$/.test(key))) return (path?'.':'')+key;
      return '[自定义字段'+(++unknown)+']';
    }
    function walk(x,y,path='',actor='',missing='',hint=''){
      const msg=/^(?:messages|contents|input)\[\d+\]$/.test(path);
      if (msg) {
        actor=missing?role(x||y):role(x)===role(y)?role(x):role(x)+' → '+role(y);
      } else if(systemField.test(path)) actor='system';
      function report(reason){
        total++;
        if (differences.length<MAX_SHOW) {
          const category=sampleField.test(path)?'采样参数':mediaField.test(path)?'媒体部分':
            systemField.test(path)||actor==='system'||actor==='developer'?'系统提示':
            actor && /\.(?:text|content)$/.test(path)?'消息正文':'';
          const protocol=expectedData.key!==actualData.key && (path===expectedData.key || path===actualData.key)?
            '消息字段 '+expectedData.key+' → '+actualData.key+'，':'';
          differences.push(path+(actor?'（'+actor+'）':'')+' · '+(category?category+'，':'')+protocol+hint+reason);
        }
      }
      if(missing) return report(missing);
      if(x===y)return;
      if(kind(x)!==kind(y))return report('类型不同，Tavo 为'+kind(x)+'，本页为'+kind(y));
      if(Array.isArray(x)){
        let moved;
        if(differences.length<MAX_SHOW && /^(messages|input|contents|system|instructions)$|\.(?:parts|content)$/.test(path)){
          const left=uniquePositions(x),right=uniquePositions(y);
          moved=new Map();
          for (const [token,i] of left) {
            const j=right.get(token);
            if(i>=0 && j>=0 && i!==j)moved.set(i,'顺序变化，Tavo 第 '+(i+1)+' 项文本在本页第 '+(j+1)+' 项，');
          }
        }
        for(let i=0;i<Math.max(x.length,y.length);i++)walk(x[i],y[i],path+'['+i+']',actor,
          i>=x.length?'本页多出该项':i>=y.length?'本页缺少该项':'',moved?.get(i)||hint);
      } else if(record(x)){
        for(const k of Object.keys(x))walk(x[k],own(y,k)?y[k]:undefined,path+field(k,path),actor,own(y,k)?'':'本页缺少该字段',hint);
        for(const k of Object.keys(y))if(!own(x,k))walk(undefined,y[k],path+field(k,path),actor,'本页多出该字段',hint);
      } else if(typeof x==='string'){
        if (differences.length>=MAX_SHOW) {total++;return;}
        if(actor && path.endsWith('.role'))return report('消息角色不同');
        report(lengths(x,y));
      } else if(sampleField.test(path) && typeof x==='number' && typeof y==='number')report('Tavo 为 '+x+'，本页为 '+y);
      else report('取值不同');
    }
    walk(a,b);
    return {same:total===0,expectedCount:expectedData.n,actualCount:actualData.n,differences,total};
  }
  window.DJCompare=Object.freeze({diff});
})();

/* 青丘夜渡 · 离线互动短篇。分支可由公开的历史记录回放。 */
window.DujieStory = (() => {
  const scene = (rows, choices) => ({
    lines: rows.map(([speaker, text]) => ({speaker, text})),
    choices: [...choices]
  });
  const routes = [
    ['俯身看向水里', '问她为何叫我', '轻轻应一声「到」'],
    ['请提灯姑娘照亮岸边', '叫住那位佩剑客', '也敲三下船板'],
    ['问裴朔当年的事', '问云昭能否接他回来', '向孩子伸出手'],
    ['借我的影子搭桥', '请阿萤放一盏河灯', '让裴朔亲自去接'],
    ['问孩子想去哪里', '劝裴朔听他说完', '蹲下来，等他开口'],
    ['带他进城看灯', '约好白天同行，夜里各走', '让他们自己商量'],
    ['问云昭下一站', '向阿萤讨一盏灯', '与裴朔道别']
  ];
  const hints = [
    [/水|河|看|俯身|船底|探头|观察/, /名字|谁|为何|为什|云昭|狐狸|你是|你好|问/, /应|喊|到|我在|答|回应/],
    [/灯|姑娘|萤|照/, /裴|剑|黑衣|男人|男子/, /船|敲|叩|回应|模仿/],
    [/裴|当年|救|经历|过去|影子呢/, /云昭|怎么|能否|如何|办法|狐狸/, /手|孩子|拉|抱|碰/],
    [/借|我的|影|桥|自己来/, /灯|萤|火|光/, /裴|亲自|剑|接/],
    [/问|想|哪|去处/, /裴|劝|听他说/, /等|蹲|静|停|默/],
    [/城|灯|自由|去玩|独立/, /白天|夜里|约|轮流|晚上/, /自己|商量|选择|决定|随他/],
    [/云昭|船|渡|哪|狐狸/, /萤|灯|光/, /裴|别|谢/]
  ];
  function choice(stage, text) {
    const phrase = String(text || '').trim();
    const i = routes[stage].indexOf(phrase);
    if (i >= 0) return i;
    if (/^[123一二三]$/.test(phrase)) return '123一二三'.indexOf(phrase) % 3;
    return hints[stage].findIndex(test => test.test(phrase));
  }
  function run(worldId, history = [], input = '') {
    if (worldId !== 'qingqiu') return null;
    const rewind = '重温今夜的渡口';
    if (history.length >= 12) {
      if (input === rewind) history = [];
      else {
        for (let i = history.length - 1; i >= 12; i--) {
          if (history[i]?.input === rewind) { history = history.slice(i); break; }
        }
      }
    }
    const n = history.length;
    const pick = choice(Math.max(0, Math.min(n - 1, 6)), input);
    const previous = index => choice(index, history[index + 1]?.input);
    const next = (...rows) => scene(rows, routes[n]);
    switch (n) {
      case 0: return next(
        [-1, '乌篷船轻轻撞上石阶。船头的白狐女子拢起银发，唤了你的名字。'],
        [0, '嘘，先别应。听。'],
        [-1, '船底传来一声稚嫩的「到」。紧接着，有人敲了三下船板。']
      );
      case 1: return next(
        [
          [-1, '水下也有一座倒悬的青丘城。一个红袄孩子正踮起脚，够那块船板。'],
          [0, '我叫云昭，替人寻个走失的孩子。怪就怪在，今晚过客的名字，我每念一个，他都应。'],
          [-1, '水底又应了一声「到」。这回尾音拖得老长，末了，藏不住一声笑。']
        ][pick] || [0, '你也听见了？我在这儿摆了三百年的渡，头一回见水底下有人抢着答到。'],
        [-1, '提灯的姑娘急急跑下石阶，差点撞上一个黑衣剑客。水下的孩子也跟着打了个趔趄。'],
        [2, '云昭姐！你要找的那个人，我给你带来啦。']
      );
      case 2: return next(
        [
          [2, '好嘞！瞧，咱们脚下都有影子。裴大人脚下，怎么干干净净的？'],
          [1, '在下裴朔，镇夜司当值。姑娘说今夜有人捡到了……我丢了七年的影子。'],
          [-1, '笃，笃，笃。剑客无意识地叩了三下剑柄。水里的孩子跟着叩了三下腰间的小木剑。']
        ][pick] || [-1, '灯笼在夜风里打了个转。独独黑衣剑客脚下，空空荡荡。'],
        [-1, '剑客蹲下，孩子也蹲下。两人一大一小，连挑眉的神气都分毫不差。'],
        [0, '裴朔，七年了。你长这么高，他可还穿着当年那件小红袄。']
      );
      case 3: return next(
        [
          [1, '那年河水涨，我跳下去救人。爬上岸才发现，影子留在了水里。'],
          [0, '能。得从岸上搭条路，叫他的脚能踩着。'],
          [-1, '孩子也伸出手。两双指尖隔着薄薄一层水，怎么也碰不到。']
        ][pick] || [1, '七年里，我每逢月圆都来找他。今夜总算见着了。'],
        [2, '我叫阿萤，管着这河上的灯。影子呀，走不了石桥，得走我灯底下那条黑漆漆的小路。'],
        [-1, '东边的山脊托住了月亮。云昭解开缆绳，船离岸还有半步。']
      );
      case 4: return next(
        [
          [-1, '阿萤把灯移到你身后。一道长长的影子铺过水面，孩子踩着它跑了过来。'],
          [-1, '一盏莲灯打着旋漂向河心。花瓣的影子层层舒展，孩子沿着花瓣跳上了岸。'],
          [-1, '裴朔脱了靴，提灯走进水里。剑鞘的细影刚搭上船舷，孩子便顺着它爬了上来。']
        ][pick] || [-1, '月色将尽，云昭压低船篷。篷影恰好连上了石阶，孩子顺着它跑了上来。'],
        [1, '来。往我脚边一站，你就能回家了。'],
        [-1, '孩子却把小木剑抱在怀里，悄悄往后退了一步。']
      );
      case 5: return next(
        [
          [-1, '孩子往城里一指。满街鱼灯正游过屋脊，他的眼睛也跟着亮了。'],
          [1, '好，我听着。你慢慢说。'],
          [-1, '云昭也蹲下了。好半晌，那把小木剑才从红袄里露出个尖。']
        ][pick] || [-1, '云昭替孩子掸去肩上的水珠，把耳朵凑过去。'],
        [-1, '「要是还做你的影子，」孩子终于开口，「往后你站岗，我也得站岗吗？我想去看鱼灯。」'],
        [2, '噗，原来你怕这个！裴大人，你一年放几天假呀？']
      );
      case 6: return next(
        ...([
          [[1, '去吧。东街第一家卖糖画的认得我。想吃什么，记我账上。'], [-1, '红袄一闪，钻进了鱼灯里。裴朔脚下仍旧空着，嘴角却弯了起来。']],
          [[1, '成交。白天我走慢些。夜里你想往哪儿跑，都由你。'], [-1, '两根小指一勾。裴朔脚下多出一道影子，向他行了个歪歪扭扭的礼，转眼溜进了灯市。']],
          [[-1, '一大一小凑在一处嘀咕了半晌。裴朔摘下腰牌，系在孩子的小木剑上。'], [1, '谈好了。今夜我告假，陪他看完这一街的鱼灯。']]
        ][pick] || [[-1, '孩子试探着牵住了裴朔的衣角。'], [1, '走，咱们先去看灯。明天的事，明天再说。']]),
        [0, previous(0) === 2 ? '今夜应了两声「到」，可算把人都等齐了。你的船，还在这儿呢。' : '找回来一条影子，倒送出去一个自由人。今夜这趟渡，值了。']
      );
      case 7: return scene([
        [
          [0, '下一站？往雾里看。过了那道桥，就是你来的地方。'],
          [2, '这盏小的给你。想回青丘的时候，往水面一放，我就来接你！'],
          [1, '后会有期。下回若见着个穿红袄的小家伙去买糖，烦请替我保密。']
        ][pick] || [0, '不急，月亮落山前，这船都在。'],
        [-1, '船篷下忽然又响了三声。云昭卷起竹帘，帘后坐着一只衔信的白狐。'],
        [0, '咦？这是你的信。落款……怎么也是你？']
      ], ['拆开信', '先看看落款', '问白狐从哪儿来']);
      default: {
        const epilogue = [
          [[-1, '信纸薄如蝉翼，透出一行墨字。「等船靠岸，别让云昭一个人回去。」'], [0, '这笔迹我认得。上回见，还是三百年前。'], ['追问三百年前的事', '把信交给云昭', '听船外的声音']],
          [[-1, '雾里有铃声渐近。云昭从衣袖里取出一只缺了角的铜铃。'], [0, '三百年前，有个人拿它跟我换了一张船票。那个人说，等铃响就回来。'], ['看看铜铃', '问船票去了哪里', '循着铃声望去']],
          [[-1, '小白狐抖了抖耳朵，一张旧船票从颈下飘落。票上印着一行朱字。「青丘至人间，二人同行。」'], [0, '原来还给我留了一张。你说，人间如今还有桂花糕卖么？'], ['约她同行', '答应带她去尝尝', '留在青丘再等一夜']]
        ];
        const piece = epilogue[n - 8];
        if (piece) {
          const first = n === 8 ? (
            /落款|署名/.test(input) ? [-1, '落款处压着你的指印。纸背透出一句话。「等船靠岸，别让云昭一个人回去。」']
            : /白狐|哪儿来/.test(input) ? [-1, '白狐往雾里一指，尾巴扫开信纸。纸上写着「等船靠岸，别让云昭一个人回去」。']
            : null
          ) : null;
          return scene([first || piece[0],piece[1]],piece[2]);
        }
        if (n > 11) {
          const places = /留|等一|不走|不去|回头/.test(history[11]?.input) ? '青丘' : '人间';
          const banter = [
            [[0, '三百年没休过假了。今天，你来当我的引路人吧。'], [-1, '云昭把一枚小铜钱放在掌心。铜钱两面，一面刻着月亮，一面刻着一条船。']],
            [[-1, '小白狐甩了甩尾巴，认真地把两只前爪往袖子里藏。'], [0,'它以为只要藏好爪子，就能扮作寻常人家的书生。']],
            [[-1, '一缕桂花的甜香从巷子里飘出。云昭的耳尖先转了过去。'], [0,'咳，我只是想看看，那边排了多长的队。']]
          ];
          const views = [
            [[-1,places+'的晨雾正散。屋檐下挂着几盏熄了火的鱼灯。'], [0,'总有一天，我也要学会扎一盏。']],
            [[0, '瞧见墙上那两道影子了吗？'], [-1, '一大一小，两柄剑在白墙上比了一招，又飞快地跑远了。']],
            [[-1, '远远的河面上，有一盏小小的莲灯逆流而行。'], [0,'阿萤在跟我们打招呼呢。']]
          ];
          const bank = /云昭|说|听|问|狐狸/.test(input) ? banter : views;
          return scene(bank[(n - 12) % bank.length], ['望向远处','与云昭说话',rewind]);
        }
        const wait = /留|等一|不走|不去|回头/.test(input);
        return scene([
          [0, wait ? '那就再等一夜。等日头升起来，我带你去看青丘的早市。' : '好。这一趟，我也做一回乘客。'],
          [-1, wait ? '云昭把缆绳系回渡口。远处，第一家早点铺揭开了蒸笼。' : '船桨自己动了起来。两人一狐的影子，渐渐融进了人间的晨光。']
        ], ['望向远处', '与云昭说话', rewind]);
      }
    }
  }
  return {run};
})();

/* 渡界 · 世界观与角色生成。输入由调用方明确传入，模块本身不联网、不读写聊天状态。 */
(function(root,factory){
 'use strict';
 const api=factory(root);
 root.DJForge=api;
 if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis,function(root){
 'use strict';
 const str=v=>typeof v==='string'?v.trim():'';
 const obj=v=>v!=null&&typeof v==='object'&&!Array.isArray(v);
 const pick=(v,...keys)=>keys.map(k=>str(v?.[k])).find(Boolean)||'';
 const cut=(v,n)=>str(v).slice(0,n).replace(/[\ud800-\udbff]$/,'').trim();
 const one=(v,n)=>cut(str(v).replace(/\s+/g,' '),n);
 const list=(v)=>Array.isArray(v)?v:[];
 const count=c=>Math.max(1,Math.min(5,Math.trunc(Number(c.count))||1));
 const clean=v=>str(v).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,'').trim();
 // Never treat a model's generated card or expanded setting as an executable template.
 function inert(v,n=64000){
   return cut(clean(v).replace(/<think(?:ing)?\b[^>]*>[\s\S]*?<\/think(?:ing)?>/ig,'')
      .replace(/<%[\s\S]*?%>|\{\{[^{}]*\}\}|<\/?#escape-ejs>/gi,'')
      .replace(/\{\{/g,'｛｛').replace(/<(?=%|#escape-ejs|(?:USER|BOT|CHAR|GROUP|CHARIFNOTGROUP)>)/gi,'＜'),n)
 }
 const ordinaryName=v=>clean(v).normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
 function parse(input,filename=''){
   let raw=input;
   if(typeof raw==='string'){
     raw=raw.replace(/^\uFEFF/,'').trim();
     if(!raw)throw Error('扩写预设不能为空');
     if(/\.json$/i.test(filename)||/^(?:\{(?!\{)\s*"|\[\s*\{)/.test(raw)){
       try{raw=JSON.parse(raw)}catch{throw Error('扩写预设的 JSON 格式有误')}
     }
     if(typeof raw==='string')raw={prompt:raw};
   }
   const d=raw?.preset?.data??raw?.preset??raw;
   if(obj(d)&&!d.prompts&&!d.entries&&!d.items){
     const s=pick(d,'prompt','template','instruction','system_prompt','content','提示词','扩写提示词');
     if(s||Array.isArray(d.messages)){
       raw={...d,entries:s?[{identifier:'main',name:'扩写提示词',role:'system',content:s}]:d.messages,
         name:pick(d,'name','title')||str(filename).split(/[\\/]/).pop().replace(/\.(txt|json)$/i,'')||'自定义扩写',
         basicPrompts:{chatStart:'',...d.basicPrompts}};
     }
   }
   const preset=root.DJPreset.parse(raw,filename);
   if(!preset.items.some(e=>e.active&&e.enabled&&!e.marker&&str(e.content)))throw Error('扩写预设缺少已启用的提示词');
   return preset;
 }
 function facts(c){
   const w=c.world||{};
   const raw=pick(w,'setting','worldview','desc','opening');
   if(!raw)throw Error('请先填入世界观');
   const name=one(w.name,80)||'未命名世界',user=one(c.user,200)||'旅人';
   const meta=[w.genre,w.place,w.time].map(v=>one(v,120)).filter(Boolean).join(' · ');
   const notes=str(c.notes),scene=str(c.scene),opening=str(w.opening);
   const cast=list(c.cast).map(v=>typeof v==='string'?v:one(v?.name,80)).filter(Boolean);
   const reserved=[user,...cast,...list(c.existing).map(v=>one(v?.name||v,80))].filter(Boolean);
   return {w,raw,name,user,meta,notes,scene,opening,reserved,cast};
 }
 const worldTask='你是为长篇小说建立世界设定的编辑。保留原有事实、专有名词与未知之处，不改写人物立场，不替玩家作决定。沿着原文的因果，补出规则的代价与边界、普通人的生计、互相制约的势力和可追查的冲突。用一两个具体物件或风俗串起这些细节，避免设定清单。只交付可直接替换原文的完整世界观正文，不输出解释、代码或模板。';
 const npcTask='为当前世界创造彼此迥异、有独立生活和私心的配角。人物身份须适合此处的时代、地点和规则，每人只能知道自己有机会了解的事。外貌给出辨识细节，目标落到一件具体的事，背景写清他与世界的联系。第一句话须自然、能接当前场景，不代替用户发言。禁止复用已有姓名以及换称谓后冒充旧角色。只返回 JSON 数组，每个元素的字段均为非空字符串。格式为 [{"name":"姓名","title":"职业或身份","appearance":"外貌","personality":"性格与说话习惯","goal":"动机和目标","desc":"简历","scenario":"背景与此刻处境","opening":"初遇时的一句话"}]。不要输出解释、代码或模板。';
 function build(kind,c={}){
   const f=facts(c),{name,raw,user,meta,notes,scene,opening}=f;
   const task=kind==='npc'?'请生成 '+count(c)+' 位新 NPC，返回 JSON 数组。':'请按上述要求扩写世界观，返回完整正文。';
   const prompt=[task,'世界名　'+name,meta&&'背景　'+meta,'世界观原文\n'+raw,
      opening&&opening!==raw&&'开场参考\n'+opening,scene&&'当前场景\n'+scene,
      kind==='npc'&&'避免重名　'+[...new Set([user,...f.cast])].join('、'),notes&&'补充要求\n'+notes].filter(Boolean).join('\n\n');
   if(kind==='npc'||!c.preset)return {messages:[{role:'system',content:kind==='npc'?npcTask:worldTask},{role:'user',content:prompt}],parameters:{},warnings:[]};
   const p=Array.isArray(c.preset?.items)&&c.preset?.params?c.preset:parse(c.preset);
   const alias=t=>t.replace(/\{\{\s*(world|worldview|worldname)\s*\}\}/gi,(_,k)=>k.toLowerCase()==='worldname'?'{{char}}':'{{input}}');
   const items=p.items.map(e=>({...e,content:alias(e.content||'')}));
   const basicPrompts=Object.fromEntries(Object.entries(p.basicPrompts||{}).map(([k,v])=>[k,alias(v)]));
   const active=e=>e.enabled!==false&&e.active!==false&&(!e.triggers?.length||e.triggers.includes('normal'));
   if(!items.some(e=>e.identifier==='chatHistory'&&active(e))){
     items.push({identifier:'chatHistory',marker:true,enabled:true,active:true});
     basicPrompts.chatStart='';
   }
   let elapsed=0,invocations=0;
   const renderEjs=c.ejs===false?undefined:(t,scope)=>{
     if(++invocations>500||elapsed>1200)throw Error('扩写预设脚本超时');
     const started=Date.now();
     try{return alias(root.DJEjs.render(t,scope))}finally{elapsed+=Date.now()-started}
   };
   // Only a selected preset supplies code. Other fields reach the renderer as values.
   const built=root.DJPreset.build({...p,items,basicPrompts},{
      user,char:name,input:raw,description:'{{input}}',scenario:'{{input}}',persona:inert(c.persona,64000),
      history:[{role:'user',content:prompt}],variables:{world:raw,worldview:raw,worldName:name,notes},renderEjs
   });
   const {messages,model,stream,...parameters}=built.body;
   const slot=messages.findIndex(m=>m.role==='user'&&m.content===prompt);
   if(slot>=0&&messages.some((m,i)=>i!==slot&&m.content.includes(raw))){
     messages[slot]={role:'user',content:prompt.replace('世界观原文\n'+raw+'\n\n','').replace('世界观原文\n'+raw,'').trim()};
   }
   return {messages,parameters,warnings:built.warnings.filter(s=>!/^缺少已启用的「世界书|^已填写场景|^已选择角色/.test(s))};
 }
 function card(v,used){
   if(!obj(v))return;
   const d=obj(v.data)?v.data:v;
   const get=(...keys)=>inert(pick(d,...keys),3000);
   const name=one(get('name','char_name','character_name','姓名','名字','角色名','名称'),32);
   const norm=ordinaryName(name);
   if(!norm||used.has(norm)||/[<>{}\[\]\\]/.test(name)||['user','assistant','system','npc','用户','玩家','姓名','角色名','名字'].includes(norm))return;
   const title=one(get('title','job','role','identity','occupation','profession','职业','身份','称号','职业或身份'),72);
   const summary=get('desc','description','profile','bio','描述','介绍','人物介绍','简介','简历','人设');
   const appearance=get('appearance','look','外貌','外观','外形');
   const goal=get('goal','motivation','objective','目标','动机','动机和目标','目的');
   const story=get('scenario','background','relationship','connection','背景','与世界的联系','处境','世界关联','背景与此刻处境');
   const personality=get('personality','traits','性格','性格与说话习惯');
   const opening=get('opening','first_mes','greeting','开场白','开场','初遇时的一句话');
   const desc=[summary,appearance&&!summary.includes(appearance)&&'外貌　'+appearance,goal&&!summary.includes(goal)&&'目标　'+goal].filter(Boolean).join('\n');
   if(!desc&&!story&&!personality&&!opening)return;
   used.add(norm);
   return {name,title:title||'偶遇之人',desc,appearance,goal,scenario:story,personality,opening};
 }
 function decode(kind,reply,c={}){
   if(typeof reply==='string'&&reply.length>2000000)throw Error('生成结果过长，请缩短输出后再试');
   const raw=clean(reply).replace(/<think(?:ing)?\b[^>]*>[\s\S]*?<\/think(?:ing)?>/ig,'').trim();
   const fence=raw.match(/\x60{3}(?:json|txt|plaintext|text|md|markdown)?[ \t]*\n?([\s\S]*?)\x60{3}/i);
   let text=fence?fence[1].trim():raw;
   let data=typeof reply==='string'?null:reply;
   if(text&&(kind==='npc'||/^[\[{]/.test(text))){
     const first=text.search(/[\[{]/),last=Math.max(text.lastIndexOf('}'),text.lastIndexOf(']'));
     if(first>=0&&last>first)try{data=JSON.parse(text.slice(first,last+1))}catch{}
   }
   if(kind!=='npc'){
     if(data)text=typeof data==='string'?data:pick(data,'setting','worldview','world','content','text','世界观','设定','正文');
     if(text.length>64000)throw Error('扩写超过 64000 字，请在补充要求中缩短篇幅');
     const result=inert(text);
     if(!result)throw Error('没有得到世界观正文，请重试或调整扩写预设');
     return result;
   }
   const entries=[data,data?.npcs,data?.npc,data?.characters,data?.roles,data?.cast,data?.data,data?.['人物'],data?.['角色'],data?.['角色列表']].find(Array.isArray);
   const used=new Set([c.user||'旅人',...list(c.cast),...list(c.existing)].map(v=>ordinaryName(v?.name||v)));
   const result=[];
   for(const row of entries||[data?.npc||data]){
     const next=card(row,used);
     if(next)result.push(next);
     if(result.length===count(c))break;
   }
   if(!result.length)throw Error(data?'没有可用的新角色，姓名可能重复或内容缺失，请重试':'未读到完整的 NPC 数组，请重试或减少人数');
   return result;
 }
 // Offline sketches are explicitly template-based. Each hook has a different
 // chain of custody, cost of investigation and group of plausible witnesses.
 const motifs=[
  [/记忆.{0,9}船票|雾港|邮船/,
   '港边邮局','验票员|修表匠|邮袋缝补工|领航员|旧报摊主','一张打过两次孔的船票','退信簿',
   '买票前，岸上的人常去邮局给自己写封信。信里不能直写要交出去的记忆，只能写些边角，譬如赴约时皮鞋进了水，或对方那天没戴耳环。等到信件送回手上，即使想不起那个人，也还能记得该把伞带上。',
   '归港邮船上的信重得出奇。邮局拆了第一封，称过信纸，发现它恰好少了一个人的份量。在岸上等了二十年的家属坚持要亲手拆信，船行却拿出旧规，声称所有无人认领的记忆都该算作船资。',
   '我知道这信是寄给谁的。奇怪的是，笔迹是我的。'],
  [/末世|废土|灾变|避难所|丧尸|核冬|幸存者|辐射|地堡/,
   '取水站的黄线','滤芯修理工|配给员|车队向导|巡线员|旧城拾荒人','装着半管清水的试剂瓶','滤芯',
   '饮水按旧滤芯回收的重量配给。住在外圈的人只好从工地收集碎炭，掺进芯壳里换水。验重员知道这个窍门，碰到带孩子的人家往往只称一次。',
   '前天一车新滤芯被退回，里面全是晒干的泥。有人要把配水点搬进内城，外圈的修理铺却从泥里淘出了只在上游储备库使用的铅封。',
   '这点水你可以带走，瓶底那层沙得给我留下。'],
  [/科幻|太空|星际|联邦|宇宙|星球|星舰|太空站|机甲|飞船|行星|外星|未来|空间站|飞行舱/,
   '船坞的检修廊','轨道领航员|热控工程师|低温舱护理员|回收艇驾驶员|船坞调度员','一卷带编号的隔热膜','交接日志',
   '船只入港前要把余热卖给温室。靠外环的小船散热快，常在夜里拼成一支船队共用管线。谁家作物先熟，谁就先把新鲜蔬菜送到船上。',
   '一处早已封闭的泊位连续六夜送来热量。港务处怕旧管线漏气，催促关阀。温室里却有人发现，流量峰值和当年一艘失联救生艇的呼号节拍吻合。',
   '看这条温度曲线。它刚才又敲了三下。'],
  [/赛博|芯片|霓虹|义体|仿生|机械城|智能城|人工智能|数据城/,
   '高架桥下的维修街','离线信使|义体校准师|旧货掮客|数据修复员|夜班药师','一枚烧穿的接口','备份盘',
   '街区断电那十分钟，修理铺会把旧收音机摆上窗台。每台机子背后都有一份手抄地址簿，专给从公共数据库里消失的人送信。',
   '一批旧收音机突然同时播出明天的封街通知。承包商打算回收全部地址簿，信使却已查到录音里夹着三年前一座废站的到站铃。',
   '把联网的东西先关掉。我这儿有封信，只有纸本。'],
  [/校园|学校|大学|中学|高中|学生|学院生活/,
   '旧图书馆的还书口','校刊编辑|档案室管理员|社团会计|夜班保安|毕业班助教','一张盖错章的借书卡','校刊合订本',
   '每年毕业前，图书馆都留出一个周末让人匿名归还旧书。书页里的纸条会被装进牛皮纸袋，按年份存进校刊室。有人等了十几年，只为找一封夹在书中的信。',
   '今年退回的一本校刊多了四页，纸张和油墨却与当年相同。负责校史展的人急着收回原件，旧编辑部的几位成员则坚持当年的排版恰好少了四页。',
   '这本书的借阅栏空着，怎么会有你的座位号？'],
  [/恐怖|诡异|怪谈|灵异|鬼|惊悚|恐惧|阴间|怪物|无限流/,
   '值夜人的门房','守夜人|送信人|旧宅看守|抄录员|失物招领员','一串反挂的钥匙','门牌',
   '附近的人夜里投宿，习惯把鞋尖朝里摆。门房每过一个时辰便数一遍鞋，若多出一双，就在木牌上记一笔，天亮前谁都不许把鞋带走。',
   '近来门房里积了七块木牌，每一块背面都刻着同一天的日期。有人想烧掉它们，街尾却有家人拿着一双旧鞋，日日守在火盆旁不肯离开。',
   '先别关门。刚刚进来的那位，脚下有声音吗？'],
  [/现代|当代|现实|都市|城市|总裁|财阀|集团|医院|公寓|公司|警察|地铁|手机|科技|车站|都市|互联网|职场/,
   '旧街的末班车站','夜班调度员|社区医生|调查记者|旧铺店主|保险查勘员','一张手写的换乘单','乘车票据',
   '旧街每晚有一班车专等夜班工人。司机乐意多等五分钟，条件是迟到的人替整车乘客带上第二天的早报。报亭停业后，这份规矩改成了替邻里捎信。',
   '线路要被撤销了，末班车的客流却在报表上翻了三倍。运营方急着结账，沿线几户人家则想弄清，为什么拆掉多年的旧厂仍在按月替工人买票。',
   '往后翻一页，这几张票开在同一分钟，起点却隔了半座城。'],
  [/西幻|魔法|精灵|巫师|巨龙|龙族|城堡|魔王|骑士|魔力|教廷|王国|魔幻|魔兽/,
   '城门旁的钟铺','契约抄写员|炼金铺学徒|行会信使|守钟人|游商','一枚开裂的蜡印','铜钟',
   '行会以钟声为契约计时。迟到一响，买主便可扣下一枚铜钱。冬天金属收缩，守钟人要挨家收集炉灰给钟楼保温，穷商贩因此也在楼里留有一把钥匙。',
   '新钟铸成那晚，城外传来一声回响，几份债契上的日期随之往前挪了一天。债主催着行会认账，铸钟师却在模具底下找到一张写满人名的薄银片。',
   '听见回声了吗？这回可没有人去拉钟绳。'],
  [/江湖|武侠|侠客|门派|镖局|古风|王朝|朝堂|权谋|古代|皇帝|宫廷|大雍|县衙|京城/,
   '驿道的茶棚','递铺书吏|行商|盐帮船工|镖局趟子手|游医','一只缺角的木匣','关防印',
   '驿马每换一次，收信人便多付一份草料钱。家书走不起官道，百姓托茶棚顺路转交，封口压一片当地独有的茶叶，好让收信人认出信从何处来。',
   '一封官函近日在茶棚里转了三次手，封口的茶叶竟比驿站快马送来的新茶还鲜。驿丞想封棚查人，挑夫们却说，官道之外原本就有条路。',
   '这茶叶才摘了半日。若是从关外送来的，哪能这般鲜亮？'],
  [/海洋|海岛|海上|深海|大海|航海|海港|港口|海底|群岛|潮汐|渔船|海盗/,
   '避风港的石阶','引航员|修帆匠|潜水人|渔行账房|盐场巡守','一块布满藤壶的浮木','潮汐表',
   '港里用一根刻满船名的长桨记录救援。受过援手的船下一季必须空出一个货位，替遇险者家属运粮。渔户识字不多，桨上便多刻半幅帆形作记号。',
   '退潮后，礁石缝里又露出一根一模一样的桨。两根桨上有九个船名次序相反，恰是上月拒绝出海救人的那一队。港里为此停了三日的粮运。',
   '别踩下面那级台阶，潮水还要涨回来。'],
  [/渡口|渡船|青丘|白狐|河畔|河岸|河水|渡客|渡河/,
   '渡口的石阶','修篷匠|河图测绘人|卖灯人|摆渡人的旧徒|沿岸茶商','一截浸水的灯芯','渡船名册',
   '岸边人家留着一只裂口碗，每逢送人过河，便往碗里倒半碗河水。水渗尽前若听见叩门，守家人会把灯移到窗后，好让来客看清自己的影子。',
   '近来有三户人家的碗隔夜仍满着水。卖灯人想雇船沿岸去寻，修篷的老人却翻出一页旧账，三户送走的人在账上共用了一个名字。',
   '灯借你一会儿。等它照出第二道影子，记得把灯芯挑下来。'],
  [/玄幻|修仙|仙侠|仙人|修士|剑宗|宗门|灵气|修真|九天|天界|天宫|法术|灵力|妖|飞升/,
   '山门外的石坊','守炉人|采药人|阵师|外门执事|云游剑客','一块有裂纹的玉简','药簿',
   '坊间药铺收购灵草，先让采药人写下山路上的天气。百年累积，药簿记下了灵脉涨落的日子。病家出不起诊金，替药铺走一趟山也能抵账。',
   '近来各处药铺同时收到一批逆时而生的花。宗门悬赏寻根，山下几位老人却连夜将旧药簿埋进井边，单留下一页画着前朝山势的药方。',
   '这花开得早了整整一季。你看，根上还粘着雪。']
 ];
 const fallback=[null,'集市入口','修补匠|向导|信使|档案保管人|摊主','一枚磨平的印章','货单',
   '这里的人做买卖，愿意把约定记在一块木片上，再沿着木纹一分为二。即便相隔多年，拿着另一半来的人也能要求兑现承诺。',
   '近来集市上出现了三块严丝合缝的木片，却分别握在三个人手中。争执的双方都在寻找当初作证的那个人，第三位持有者却只想换一条离开的路。',
   '两块拼得上，第三块也拼得上。你见过这种木纹吗？'];
 const choose=v=>v[Math.floor(Math.random()*v.length)];
 const sample=v=>{const a=[...v];return ()=>a.splice(Math.floor(Math.random()*a.length),1)[0]};
 const sounds=[
  ['说话直截了当，遇到要紧事反而压低声音。','眉梢有一道旧伤，袖口卷得一边高一边低。','想找出最后接手这件东西的人。','把东西往桌沿推了推，手指依旧按着一角。'],
  ['做事讲究证据，先问时间再问缘由。','头发拢在耳后，指尖总沾着一点黑墨。','想在消息传开前替老友洗清嫌疑。','匆匆记下一笔，又把那行字划去。'],
  ['待人和气，涉及生计便寸步不让。','鬓边有一缕白发，衣领缝着细密的针脚。','想用这条线索换回一笔拖欠多年的报酬。','把价钱写在掌心，亮了一瞬便收起手。'],
  ['惜字如金，很少承诺自己办不到的事。','身形清瘦，左手戴着一枚磨旧的素戒。','想在天亮前找到一个失约的亲人。','停下来辨了辨脚步声，垂手遮住掌中的物件。'],
  ['好奇，爱用旁人的原话复述一件怪事。','笑起来露出一颗虎牙，肩上常挎着褪色的布袋。','想核实一段与亲身经历相悖的传闻。','把听来的话重复了一遍，偏偏略过了一个名字。'],
  ['慢条斯理，擅长装糊涂来探听消息。','常眯起眼看人，右腕绕着一道细绳。','打算赶在同行前面弄清事情的来龙去脉。','轻轻抬了一下下巴，示意旁边还有人在听。']
 ];
 const family='陆沈温苏裴许林顾晏唐闻陈宋魏秦叶江楚郁程杜季俞易柳宁周梁阮肖莫方谢金徐罗韩辛乔洛孟庄黎杨白郑陶袁';
 const given='沉舟 亦安 青禾 长明 远 舒 南风 望川 见微 砚之 辞 予白 云岫 怀朔 霁 照夜 迟 佩兰 竹声 松年 晓棠 行简 一鸣 清平 明月 时雨 初 澄 知秋 迟夏 文书 忱 知远 弥 月生 季春 安澜 言 允 星野 恒 山泽'.split(' ');
 const west='艾达 米拉 贝恩 罗温 伊芙 诺兰 卡琳 西蒙 伊安 露西 亚岱尔 格蕾 莱特 维拉 马丁 艾莉 诺尔 雷恩 凯特 希尔'.split(' ');
 const clan='沃林 格林 怀特 哈特 兰特 福克斯 贝克 柯林 霍尔 柏恩'.split(' ');
 function local(kind,c={}){
   const f=facts(c),{w,name,raw,meta,notes,scene}=f;
   const motif=motifs.find(m=>m[0].test([name,meta,raw,notes].join('\n')))||fallback;
   const [,location,occupations,token,object,custom,conflict,opening]=motif;
   const place=one(w.place,60)||location;
   if(kind!=='npc'){
     const extended=[raw,'【'+place+' · 旧例】\n'+custom,'【近来的风波】\n'+conflict,
       '【尚未说破的线索】\n'+choose(occupations.split('|'))+'手里有'+token+'，上面留着与'+object+'相同的记号。此人只肯当面交代来路，见面前还要有人担保。',notes&&'【补充设定】\n'+notes].filter(Boolean).join('\n\n');
     return decode('world',extended,c);
   }
   const occupationsPick=sample(occupations.split('|')),traits=sample(sounds);
   const used=new Set(f.reserved.map(ordinaryName));
   const batch=[],foreign=occupations.startsWith('契约抄写员');
   const greet=sample([opening,'你来得正好，替我认一认这个记号。','有件事得先说清，昨晚留在这儿的人少了一个。','要打听消息，得先说说你是从哪儿听来的。','我只答应带一段路。往后怎么走，还得你自己选。','那天的事我亲眼见过，可他们要我改口。']);
   const circumstances=sample([conflict,'几天前替人保管了'+token+'，对方过了约定时间也没来取。','有人出高价打听'+object+'的去向，话里却有好几处说不通。','为了追查一处反复出现的记号，在这里耽搁了三天。','见过一个神色匆忙的陌生人，此后常来这里等候。']);
   for(let i=0;i<count(c);i++){
     let n,attempts=0;
     do{
       n=foreign?choose(west)+'·'+choose(clan):choose(family)+choose(given);
       if(++attempts>30)n+=String(attempts);
     }while(used.has(ordinaryName(n)));
     used.add(ordinaryName(n));
     const [personality,appearance,goal,action]=traits();
     const title=occupationsPick();
     const desc='在「'+name+'」以'+title+'为业。'+circumstances();
     const at=scene?one(scene,110):place;
     batch.push({name:n,title,desc,appearance,personality,goal,scenario:at.replace(/[。！？]+$/,'')+'。'+n+action,opening:greet()});
   }
   return decode('npc',batch,c);
 }
 return Object.freeze({parse,build,decode,local});
});

// TPG reader. Archive bytes stay in memory and plugin code is always returned as data.
(function(root,factory){
 'use strict';
 const api=factory();
 root.DJTpg=api;
 if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof window==='object'?window:globalThis,function(){
 'use strict';
 const MiB=1024*1024, maxPackage=32*MiB,maxEntry=20*MiB,maxFiles=1200,maxTotal=48*MiB;
 const obj=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
 const own=(o,k)=>!!o&&Object.prototype.hasOwnProperty.call(o,k);
 const safe=k=>!['__proto__','prototype','constructor'].includes(k);
 const fail=m=>{throw new Error(m)};
 function utf8(bytes,what){
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
  catch{fail(what+' 必须使用 UTF-8 编码')}
 }
 function path(s){
  if(typeof s!=='string'||!s||s.length>768||/[\\\x00-\x1f\x7f:?#]/.test(s)||/%(?:2f|2e|5c|00)/i.test(s))fail('插件含有不安全的路径');
  const parts=s.split('/');
  if(parts.some(p=>!safe(p)||!p.trim()||p==='.'||p==='..'||p!==p.trim()))fail('插件含有不安全的路径');
  return s
 }
 const crcTable=Uint32Array.from({length:256},(_,c)=>{
  for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;
  return c>>>0
 });
 function crc(data){
  let sum=0xffffffff;
  for(let i=0;i<data.length;i++)sum=crcTable[(sum^data[i])&255]^(sum>>>8);
  return (~sum)>>>0
 }
 // Only ordinary stored and raw-DEFLATE ZIPs are accepted. Inspect all headers before inflating.
 function directory(data,allFiles=false){
  if(data.length<22)fail('文件不是完整的 TPG 或 ZIP 插件包');
  if(data.length>maxPackage)fail('插件包超过 32 MiB');
  const v=new DataView(data.buffer,data.byteOffset,data.byteLength);
  const w=i=>v.getUint16(i,true),d=i=>v.getUint32(i,true);
  let end=data.length-22,lo=Math.max(0,end-65535);
  while(end>=lo&&(d(end)!==0x06054b50||end+22+w(end+20)!==data.length))--end;
  if(end<lo)fail('未找到 ZIP 目录，请确认选择了 .tpg 或 .zip 文件');
  const n=w(end+10),start=d(end+16);
  if(w(end+4)||w(end+6)||n!==w(end+8)||n===65535||d(end+12)===0xffffffff)fail('暂不支持分卷或 ZIP64 插件包');
  if(!n||n>maxFiles)fail('插件包为空或文件数超过 '+maxFiles);
  if(start+d(end+12)!==end)fail('压缩包中央目录损坏');
  const rows=[],names=new Set(),ranges=[];
  let pos=start,total=0;
  for(let j=0;j<n;j++){
   if(pos+46>end||d(pos)!==0x02014b50)fail('压缩包目录条目损坏');
   const flags=w(pos+8),method=w(pos+10),sum=d(pos+16),packed=d(pos+20),length=d(pos+24),count=w(pos+28),offset=d(pos+42);
   if((flags&0x2041)||![0,8].includes(method))fail('不支持加密包或此压缩方式，请使用标准 ZIP');
   if(w(pos+34)||(d(pos+38)>>>16&0xf000)===0xa000)fail('不支持分卷或符号链接');
   const next=pos+46+count+w(pos+30)+w(pos+32);
   if(!count||count>3072||next>end)fail('插件文件路径异常');
   const raw=utf8(data.subarray(pos+46,pos+46+count),'插件路径');
   const folder=raw.endsWith('/'),name=path(folder?raw.slice(0,-1):raw);
   const folded=name.normalize('NFC').toLowerCase();
   if(names.has(folded))fail('插件含有重复路径 · '+name.slice(0,90));
   names.add(folded);
   if(length>maxEntry||(total+=length)>maxTotal)fail('解压大小超限，单文件最大 20 MiB，整包最大 48 MiB');
   if((!method&&length!==packed)||(folder&&length>0))fail('插件文件大小不一致');
   if(offset+30>start||d(offset)!==0x04034b50||w(offset+6)!==flags||w(offset+8)!==method||w(offset+26)!==count)fail('压缩包文件头不一致');
   const from=offset+30+count+w(offset+28),to=from+packed;
   if(to>start||utf8(data.subarray(offset+30,offset+30+count),'插件路径')!==raw)fail('压缩包文件路径或数据范围不一致');
   if(!(flags&8)&&(d(offset+14)!==sum||d(offset+18)!==packed||d(offset+22)!==length))fail('压缩包文件校验信息不一致');
   ranges.push({offset,to});
   if(!folder&&!/(^|\/)(__MACOSX|\.DS_Store|\._[^/]*)(\/|$)/.test(name))rows.push({name,method,length,sum,from,to});
   pos=next
  }
  if(pos!==end)fail('压缩包目录长度不匹配');
  ranges.sort((a,b)=>a.offset-b.offset);
  for(let j=1;j<ranges.length;j++)if(ranges[j].offset<ranges[j-1].to)fail('压缩包文件区域重叠');
  if(allFiles)return rows;
  const roots=rows.filter(r=>/(^|\/)manifest\.json$/.test(r.name));
  if(roots.length!==1)fail(roots.length?'发现多份 manifest.json，无法判断插件根目录':'未找到插件清单 manifest.json');
  const prefix=roots[0].name.slice(0,-13);
  return rows.filter(r=>r.name.startsWith(prefix)).map(r=>({...r,name:r.name.slice(prefix.length)}))
 }
 async function inflate(src,length){
  let dz;
  try{dz=new DecompressionStream('deflate-raw')}catch{fail('浏览器不支持 ZIP 解压，请使用新版 Safari 或 Chrome')}
  // Feed modest chunks so a forged compressed-size claim cannot enqueue an unbounded output.
  const out=new Uint8Array(length),reader=dz.readable.getReader(),writer=dz.writable.getWriter();
  let n=0;
  const feed=(async()=>{for(let i=0;i<src.length;i+=4096)await writer.write(src.subarray(i,i+4096));await writer.close()})();
  const read=(async()=>{while(true){
   const {done,value}=await reader.read();if(done)break;
   if(n+value.length>length)throw Error('size');
   out.set(value,n);n+=value.length
  }})();
  try{await Promise.all([feed,read])}
  catch{reader.cancel().catch(()=>{});writer.abort().catch(()=>{});fail('解压失败，文件损坏或超出声明大小')}
  if(n!==length)fail('解压后的文件长度不匹配');
  return out
 }
 const mime={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',bmp:'image/bmp',ico:'image/x-icon',avif:'image/avif',gif:'image/gif',svg:'image/svg+xml',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf',otf:'font/otf',mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',mp4:'video/mp4',webm:'video/webm',wasm:'application/wasm'};
 function uri(bytes,type){
  let s='';
  // 12 KiB is divisible by 3, so only the final block can contain base64 padding.
  for(let i=0;i<bytes.length;i+=12288)s+=btoa(String.fromCharCode(...bytes.subarray(i,i+12288)));
  return 'data:'+type+';base64,'+s
 }
 async function unpack(data){
  const entries=directory(data),files=Object.create(null);
  for(const part of entries){
   const name=part.name,raw=data.subarray(part.from,part.to);
   const bytes=part.method===8?await inflate(raw,part.length):raw;
   if(crc(bytes)!==part.sum)fail('插件文件校验失败 · '+name.slice(0,90));
   const ext=name.split('.').pop().toLowerCase();
   if(own(mime,ext))files[name]=uri(bytes,mime[ext]);
   else if(/^(?:js|mjs|cjs|html?|json|css|txt|md|ts|xml|map|yaml|yml)$/.test(ext))files[name]=utf8(bytes,name.slice(0,90));
   else{
    try{files[name]=utf8(bytes,name.slice(0,90))}
    catch{files[name]=uri(bytes,'application/octet-stream')}
   }
  }
  return files
 }
 function json(source,what,ordinary=false){
  if(typeof source!=='string'||source.length>(ordinary?maxEntry:2*MiB))fail(what+' 为空或超过 2 MiB');
  let out;
  try{out=JSON.parse(source.replace(/^\uFEFF/,''))}catch{fail(what+' 不是有效的 JSON 文件')}
  if(!obj(out)&&!(ordinary&&Array.isArray(out)))fail(what+' 必须为 JSON 对象');
  let visits=0;
  function check(value,depth){
   if(++visits>100000||depth>48)fail(what+' 结构过于复杂');
   if(typeof value==='number'&&!Number.isFinite(value))fail(what+' 含无效数字');
   if(value&&typeof value==='object')for(const k of Object.keys(value)){
    if(!safe(k))fail(what+' 含不支持的字段');
    check(value[k],depth+1)
   }
  }
  check(out,0);return out
 }
 function text(pkg,val){
  if(typeof val==='string')return val;
  if(obj(val)&&Object.keys(val).length===1&&typeof val.$t==='string'){
   const key=val.$t;
   return own(pkg?.locale,key)&&typeof pkg.locale[key]==='string'?pkg.locale[key]:key
  }
  return typeof val==='boolean'||typeof val==='number'?String(val):''
 }
 function localized(pkg,val){
  let total=0,visits=0;
  function tr(node,level){
   if(level>48||++visits>100000)fail('插件本地化结构过于复杂');
   if(Array.isArray(node))return node.map(v=>tr(v,level+1));
   if(!obj(node))return node;
   if(typeof node.$t==='string'&&Object.keys(node).length===1){
    const s=text(pkg,node);
    if((total+=s.length)>4*MiB)fail('插件本地化结果过长');
    return s
   }
   const output={};
   for(const k of Object.keys(node))if(safe(k))output[k]=tr(node[k],level+1);
   return output
  }
  return tr(val,0)
 }
 const clean=s=>typeof s==='string'?s.trim():'';
 const localeOK=s=>typeof s==='string'&&/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(s);
 function language(p,requested){
  const info=p.manifest.localization;
  if(p.specVersion===2&&(!obj(info)||!localeOK(info.defaultLocale)))fail('v2 插件缺少有效的 localization.defaultLocale');
  const resources=info?.resources??{};
  if(!obj(resources))fail('插件语言资源需要是对象');
  const tags=Object.keys(resources);
  if(tags.length>128)fail('语言资源过多');
  if(tags.some(k=>!localeOK(k)))fail('语言资源名称不正确');
  const defaultLocale=localeOK(info?.defaultLocale)?info.defaultLocale:'zh-CN';
  const requestedLocale=localeOK(requested)?requested:'zh-CN';
  const variants=tag=>{
   const low=tag.toLowerCase(),lang=low.split('-')[0];
   const zh=lang==='zh'?(/hant|(?:tw|hk|mo)$/.test(low)?['zh-hant','zh-tw','zh-hk']:['zh-hans','zh-cn','zh-hans-cn']):[];
   return [low,...zh,lang,...tags.map(t=>t.toLowerCase()).filter(t=>t.startsWith(lang+'-'))]
  };
  const tagMap=new Map(tags.map(k=>[k.toLowerCase(),k]));
  const order=[...new Set([...variants(requestedLocale),...variants('en'),...variants(defaultLocale)].map(k=>tagMap.get(k)).filter(Boolean))];
  const locale={};
  let used=0;
  for(const tag of tags){
   const file=path(resources[tag]);
   if(!own(p.files,file))fail('缺少插件语言资源 · '+file);
   if((used+=p.files[file].length)>8*MiB)fail('插件语言资源过大');
  }
  for(const tag of [...order].reverse()){
   const file=resources[tag],table=json(p.files[file],file);
   let ignored=0;
   for(const [key,value] of Object.entries(table)){
    if(!key.trim()||typeof value!=='string'||!value.trim()||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)){ignored++;continue}
    locale[key]=value
   }
   if(ignored)p.warnings.push(tag+' 有 '+ignored+' 条无效翻译，已忽略')
  }
  Object.assign(p,{locale,localeName:order[0]||defaultLocale,requestedLocale,defaultLocale,supportedLocales:tags})
 }
 function semver(v){
  const r=typeof v==='string'&&v.length<=128&&/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(v);
  return !!r&&(!r[4]||!r[4].split('.').some(k=>/^0\d+$/.test(k)))
 }
 function identify(files,requested='zh-CN'){
  const manifest=json(files['manifest.json'],'manifest.json');
  const specVersion=own(manifest,'specVersion')?manifest.specVersion:1;
  if(specVersion!==1&&specVersion!==2)fail('不支持该插件规范，请使用 Tavo v1 或 v2 插件');
  const id=clean(manifest.id).toLowerCase();
  if(!safe(id)||!/^[a-z0-9_.-]{1,200}$/.test(id)||id==='.'||id==='..')fail('插件 id 缺失或包含不支持的字符');
  const version=clean(manifest.version),warnings=[];
  if(!version||version.length>128||specVersion===2&&!semver(version))fail('插件版本无效，v2 须使用完整版本号');
  const minAppVersion=clean(manifest.minAppVersion);
  if(specVersion===2&&manifest.minAppVersion!=null){
   if(!semver(minAppVersion))fail('插件 minAppVersion 不是有效的版本号');
   const [a,b,c]=minAppVersion.split(/[.+-]/).map(Number);
   if(a>1||a===1&&(b>15||b===15&&c>0))warnings.push('插件要求 Tavo '+minAppVersion+'，高于当前参考版本 1.15.0，部分功能可能不可用')
  }
  const permissions=manifest.permissions??[];
  if(!Array.isArray(permissions)||permissions.some(v=>!clean(v)||v.length>120))fail('权限声明须为字符串数组');
  const p={id,version,specVersion,manifest,files,warnings,minAppVersion,permissions:[...new Set(permissions.map(v=>v.trim()))]};
  language(p,requested);
  const name=text(p,manifest.name).trim(),author=clean(manifest.author),description=text(p,manifest.description).trim();
  if(!name||name.length>350||/[\x00-\x1f]/.test(name))fail('插件名称缺失或不合法');
  if(specVersion===2&&(!author||!description))fail('v2 插件必须包含作者和简介');
  Object.assign(p,{name,author,description,releaseNotes:text(p,manifest.releaseNotes)});
  const adds=manifest.contributes??{};
  if(!obj(adds))fail('插件 contributes 需要为对象');
  function source(label,key){
   if(!own(files,path(key)))fail('缺少'+label+' · '+key);
   if(!files[key].trim()||/^data:[^,]+;base64,/.test(files[key]))fail(label+' 应为非空文本 · '+key);
   return files[key]
  }
  function scripts(input){
   if(input==null)return [];
   const values=typeof input==='string'?[input]:input;
   if(!Array.isArray(values)||!values.length||values.length>128)fail('入口脚本声明应为文件路径或有序数组');
   const paths=values.map(path);
   if(new Set(paths).size!==paths.length)fail('入口文件声明重复');
   return paths
  }
  const entryPaths=scripts(manifest.entry??manifest.scripts?.actions);
  const entry=entryPaths.map(key=>source('插件入口脚本',key)).join('\n;\n');
  let needsEntry=false,total=0,missingIcon=false;
  for(const group of ['inputActions','sidebar','lastMessageActions','htmlFragments','fileProcessors']){
   const items=adds[group]??[],ids=new Set();
   if(!Array.isArray(items)||(total+=items.length)>1000)fail('插件动作和页面须为数组，总数最多 1000 项');
   for(const it of items){
    if(!obj(it)||!clean(it.id)||!safe(it.id)||it.id.length>200||ids.has(it.id))fail(group+' 标识缺失或重复');
    ids.add(it.id);
    if(it.icon!=null&&!own(files,path(it.icon)))missingIcon=true;
    if(group==='htmlFragments'){
     if(!clean(it.mount))fail('插件 HTML 片段缺少挂载位置');
     source('插件前端页面',it.src)
    }else if(group==='fileProcessors'){
     if(it.entry!=null)for(const k of scripts(it.entry))source('文件处理器脚本',k);
     else needsEntry=true
    }else{
     needsEntry=true;
     if(group==='lastMessageActions'&&it.role!=null&&!['character','user','any'].includes(it.role))fail('末条消息动作的角色无效')
    }
   }
  }
  if(needsEntry&&!entryPaths.length)fail('插件声明了动作，必须指定入口脚本 entry');
  if(missingIcon)warnings.push('部分图标文件缺失，使用默认图标');
  const image=manifest.cover==null?'':files[path(manifest.cover)];
  const cover=/^data:image\/(?:jpeg|webp|gif|png|avif|bmp);base64,/.test(image||'')?image:'';
  if(manifest.cover&&!cover)warnings.push('封面缺失或格式不支持');
  const controls=adds.settings?.schema??manifest.settings?.schema??[];
  if(!Array.isArray(controls)||controls.length>2000||controls.some(it=>!obj(it)))fail('插件设置 schema 须为字段数组，最多 2000 项');
  const schema=localized(p,controls),defaults={},seen=new Set();
  for(const item of schema){
   if(item.key==null)continue;
   const key=clean(item.key);
   if(!key||!safe(key)||seen.has(key))fail('插件设置项名称无效或重复');
   seen.add(key);
   if(own(item,'default'))defaults[key]=item.default;
   else if(item.type==='list')defaults[key]=[]
  }
  return Object.assign(p,{entry,entryPaths,cover,schema,defaults})
 }
 async function parse(input,filename='',requestedLocale='zh-CN'){
  if(input?.size>maxPackage)fail('插件包超过 32 MiB');
  if(input?.arrayBuffer&&typeof input.arrayBuffer==='function'){
   filename=filename||input.name||'';input=await input.arrayBuffer()
  }
  if(ArrayBuffer.isView(input))input=new Uint8Array(input.buffer,input.byteOffset,input.byteLength);
  else if(Object.prototype.toString.call(input)==='[object ArrayBuffer]')input=new Uint8Array(input);
  else fail('请提供 .tpg 或 .zip 文件');
  const files=await unpack(input);
  const result=identify(files,requestedLocale);
  return Object.assign(result,{size:input.byteLength,filename:clean(filename).split(/[\\/]/).pop().slice(0,250)})
 }

 // Plain rule archives do not need a plugin manifest. Do not decode or evaluate non-JSON entries.
 async function zipJSON(input){
  if(input?.size>maxPackage)fail('ZIP 超过 32 MiB');
  if(typeof input?.arrayBuffer==='function')input=await input.arrayBuffer();
  if(ArrayBuffer.isView(input))input=new Uint8Array(input.buffer,input.byteOffset,input.byteLength);
  else if(Object.prototype.toString.call(input)==='[object ArrayBuffer]')input=new Uint8Array(input);
  else fail('请选择 ZIP 文件');
  const files=[];
  for(const part of directory(input,true)){
   if(!/\.json$/i.test(part.name))continue;
   const packed=input.subarray(part.from,part.to);
   const bytes=part.method===8?await inflate(packed,part.length):packed;
   if(crc(bytes)!==part.sum)fail('ZIP 文件校验失败 · '+part.name.slice(0,90));
   const label=part.name.slice(0,90);
   files.push({name:part.name,data:json(utf8(bytes,label),label,true)})
  }
  if(!files.length)fail('ZIP 中未找到 JSON 文件');
  return files
 }
 // Standard ZIP, stored entries, UTF-8 names. Write offsets only after checking the whole archive size.
 function zipStore(files){
  const entries=Array.isArray(files)?files.map(f=>Array.isArray(f)?f:[f.name,f.data]):Object.entries(files);
  if(!entries.length||entries.length>maxFiles)fail('ZIP 为空或文件数超过 '+maxFiles);
  const encoder=new TextEncoder(),names=new Set();
  let length=22;
  const rows=entries.map(([name,value])=>{
   const key=path(name).normalize('NFC').toLowerCase();
   if(names.has(key))fail('ZIP 文件名重复');
   names.add(key);
   const file=encoder.encode(name);
   let bytes;
   if(ArrayBuffer.isView(value))bytes=new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
   else if(Object.prototype.toString.call(value)==='[object ArrayBuffer]')bytes=new Uint8Array(value);
   else bytes=encoder.encode(typeof value==='string'?value:JSON.stringify(value));
   if(bytes.length>maxEntry)fail('ZIP 内单个文件不能超过 20 MiB');
   if((length+=76+file.length*2+bytes.length)>maxPackage)fail('ZIP 超过 32 MiB，请拆分导出');
   return {file,bytes}
  });
  const out=new Uint8Array(length),view=new DataView(out.buffer);
  const w=(i,x)=>view.setUint16(i,x,true),d=(i,x)=>view.setUint32(i,x,true);
  let p=0;
  for(const row of rows){
   const {bytes,file}=row;row.offset=p;
   d(p,0x04034b50);w(p+4,20);w(p+6,0x800);w(p+12,0x21);
   d(p+14,crc(bytes));d(p+18,bytes.length);d(p+22,bytes.length);w(p+26,file.length);
   out.set(file,p+30);out.set(bytes,p+30+file.length);p+=30+file.length+bytes.length
  }
  const start=p;
  for(const {offset,file} of rows){
   d(p,0x02014b50);w(p+4,20);
   out.set(out.subarray(offset+4,offset+28),p+6);
   d(p+42,offset);out.set(file,p+46);p+=46+file.length
  }
  d(p,0x06054b50);w(p+8,rows.length);w(p+10,rows.length);
  d(p+12,p-start);d(p+16,start);return out
 }
 return Object.freeze({parse,text,localized,zipJSON,zipStore})
});

(()=>{
'use strict';
const $=id=>document.getElementById(id),all=q=>Array.from(document.querySelectorAll(q)),body=document.body;
const esc=v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const ic=k=>`<svg aria-hidden="true" class="i"><use href="#${k==="home"?"i-home":k}"/></svg>`;
const btn=(go,text,style='pill',id='',icon='')=>`<button class="${style}" data-go="${go}" data-id="${esc(id)}">${icon?ic(icon):''}${esc(text)}</button>`;
const circle=(go,icon,hint)=>`<button class="circle" data-go="${go}" aria-label="${hint}" title="${hint}">${ic(icon)}</button>`;
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const short=(s,n)=>Array.from(s||'').length>n?Array.from(s).slice(0,n).join('')+'…':s;
const defaultWorlds=[
{id:'qingqiu',name:'青丘夜渡',genre:'东方玄幻',seal:'志怪',place:'青丘渡口',time:'子时 · 月圆',desc:'每逢月圆，青丘城外便会多出一座渡口。\n今夜，船上那位白狐女子，唤出了你的名字。',setting:'青丘与人间隔着一条倒流的河。月圆子时，乌篷船靠岸，白狐渡客。船家点名时，若有旁人先应，登船的便是那个人。\n\n镇夜司记载，七年前的上元夜，一名佩剑少年在此失去了影子。',art:0},
{id:'changan',name:'长安烬雪',genre:'古风权谋',seal:'悬疑',place:'长安 · 朱雀门',time:'酉时 · 霜降',desc:'宫门落锁前，有人将一封密诏塞进你手里。\n封蜡上，赫然印着你失踪多年的家徽。',setting:'大雍立朝一百四十年，先帝的最后一道诏书仍无下落。城中宵禁将至，巡夜人的铜铃已从街口响起。',opening:'朱雀门缓缓合拢。信纸上只有一行墨迹，叫你今夜去见一个早已死去的人。',art:1},
{id:'xing',name:'星阙遗梦',genre:'仙侠奇缘',seal:'寻梦',place:'九重天 · 星阙',time:'寅时 · 星落',desc:'一夜之间，司命殿上所有人的命灯都灭了。\n只有你手里那盏，亮起了陌生的名字。',setting:'星阙悬于云海之上，众生命灯由司命官看守。每逢星落，梦与现实短暂交叠，梦里答应的承诺也会成真。',opening:'云上的长阶尽头，半扇殿门敞开。你手中的灯影正指向那道门。',art:2},
{id:'zhu',name:'竹隐山居',genre:'江湖奇遇',seal:'武侠',place:'云溪 · 竹海',time:'辰时 · 初晴',desc:'竹林深处的客栈，只在雨停后开门。\n柜台上摆着一把旧剑，剑穗还在滴水。',setting:'云溪群山叠翠，入谷只有一条水路。江湖人说，店主从不收银钱，只收一个未说完的故事。',opening:'竹帘轻响。掌柜摆下两只茶盏，一只朝向你，另一只朝向空无一人的门外。',art:3}
];
const actors=[
['云昭','青丘引渡人','白狐化形，守渡三百年。说话总带三分笑意，唯独点名时格外认真。她记得渡过河的每一个人，却不肯提起自己的来处。','上船之前，先听一听水里的动静。'],
['裴朔','镇夜司剑客','寡言的巡夜剑客，剑柄缠着一根褪色的红绳。七年来他走遍各处渡口，找寻一段遗失的往事。','夜深了。你可曾在路上见过一个穿红袄的孩子？'],
['阿萤','上元灯灵','从一盏金鱼灯里化生的灯灵，爱热闹，耳朵很灵。提灯走过的地方，藏起来的影子也会现身。','你瞧，这盏灯一遇到秘密就会亮。'],
['望舒','司命星官','守着万盏命灯的星官，不肯轻易许诺。她说话慢，像在听远方传来的回声。','你来得正好。我这里有一桩因果，想请你辨一辨。']
].map(([name,title,desc,opening],n)=>({id:'c'+n,name,title,desc,opening,face:n}));

const key='dujie.02';
const copyOf=x=>JSON.parse(JSON.stringify(x));
const BASE = DJPreset.parse({name:'镜中人',entries:[
 {identifier:'main',type:'builtin',name:'角色扮演',content:'在此情境中扮演{{char}}，由玩家扮演{{user}}。只叙述当下可感知的行动、环境和对话。尊重每个人的立场与认知边界，让决定产生后果。不要代替玩家做决定、说话或揣测其内心。'},
 ...['worldInfoBefore','personaDescription','charDescription','charPersonality','scenario','worldInfoAfter','dialogueExamples','chatHistory'].map(identifier=>({identifier,type:'marker'})),
 {identifier:'jailbreak',type:'builtin',name:'对白与行动',content:'以简体中文续写当前一幕。叙述独立成段，台词以说话人的姓名加全角冒号开头。让角色根据情境自然行动，留出回应的空间。'}
 ],basicPrompts:{description:'{{description}}',persona:'{{persona}}',scenario:'{{scenario}}',chatStart:'[Start a new Chat]',groupNudge:'[仅扮演{{char}}作出下一次回应。]'}});
const BOOK = DJLore.parse({name:'青丘志',entries:[
 {name:'渡口的规矩',content:'青丘渡口只在月圆之夜开放。白狐为来客点名，最先应声的人才有资格登船。',strategy:'constant',injectionPosition:'lorebookBefore'},
 {name:'倒悬的城',keywords:['水下','水里','倒影','河底'],content:'青丘水下有另一座倒悬的城，活人的影子可以从那里折返。',strategy:'keyword',injectionPosition:'lorebookAfter'},
 {name:'失踪的影子',keywords:['影子','裴朔','红袄'],content:'七年前，裴朔为救一个红袄孩子失去影子。此事只有他和灯灵知晓。',strategy:'keyword',injectionPosition:'atDepth',injectionDepth:1},
 {name:'铜铃引路',content:'渡船上的铜铃响了三次，雾中才会出现回家的小路。<%- userName %>能听见自己的名字。',strategy:'vectorized',vectorized:true,keywords:[],injectionPosition:'lorebookAfter'}
 ]});BOOK.scope='w:qingqiu';
const initial={vector:{...DJVector.defaults,mode:'local'},ejs:true,worlds:[],cast:[],active:'qingqiu',team:['c0','c1','c2'],prefs:{name:'旅人',persona:'',font:'标准',fx:true,choices:true},api:{multi:false,main:0,live:false,stream:true,preferCard:true,reply:'all',post:'none',first:'',map:{c0:0,c1:1,c2:2,c3:1},profiles:['主接口','接口二','接口三'].map(name=>({name,model:'',url:''}))},slots:[],auto:null,presets:[BASE],preset:BASE.id,books:[BOOK],scan:2,budget:0,recursive:false};
let lib=initial,offline=false,current='home',modalSource=null,draft=null,editProfile=-1,playing=null,openingTimer,toastTimer;
let storage=null,revision=0;
async function restore(){
 let cached;
 try{
 storage=await new Promise((res,rej)=>{const r=indexedDB.open(key,1);r.onupgradeneeded=()=>r.result.createObjectStore('store');r.onsuccess=()=>res(r.result);r.onerror=r.onblocked=()=>rej()});
 cached=await new Promise((res,rej)=>{const r=storage.transaction('store').objectStore('store').get('app');r.onsuccess=()=>res(r.result);r.onerror=()=>rej()})
 }catch{storage=null}
 if(!cached)try{cached=JSON.parse(localStorage.getItem(key))}catch{}
 if(cached?.presets?.length&&cached.api?.profiles?.length&&cached.team?.length)lib=cached;
}
function persist(){
 revision++;
 if(storage)try{
 const tx=storage.transaction('store','readwrite');tx.onabort=tx.onerror=()=>{offline=true;toast('存储空间不足，当前修改仅在本页保留')};
 tx.objectStore('store').put(lib,'app');return true
 }catch{}
 try{localStorage.setItem(key,JSON.stringify(lib));return true}catch{offline=true;toast('浏览器未能保存数据，请及时导出预设或世界书');return false}
}
const chosen=()=>lib.presets.find(x=>x.id===lib.preset)||lib.presets[0];
const bound=(wid,ids,identity=lib.identity)=>DJLore.forRequest(lib.books.filter(b=>b.enabled!==false&&(!b.scope||b.scope==='global'||b.scope==='w:'+wid||b.scope==='u:'+identity||ids.some(id=>b.scope==='c:'+id))),lib.bookShelves);
function download(obj,filename){
 const a=document.createElement('a');const url=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:'application/json;charset=utf-8'}));
 a.href=url;a.download=filename.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_');document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)
}
function pickJSON(kind,callback){
 const picker=$('fileJSON');picker.value='';picker.onchange=async()=>{
 const file=picker.files[0];if(!file)return;
 try{if(file.size>50000000)throw Error('文件过大，请分批导入');let parsed;try{parsed=JSON.parse((await file.text()).replace(/^\uFEFF/,''))}catch{throw Error('无法解析 JSON，请检查格式和编码')}await callback(parsed,file.name)}catch(e){toast(e.message||'导入失败')}
 };picker.click()
}
async function readFiles(e){
 const input=e.target,files=Array.from(input.files);input.value='';if(!files.length)return;
 try{
 if(input.id==='fileW'){
 const f=files[0],raw=(await DujieImport.load(f,true)).data;
 const src=raw?.data||raw;
 if(src?.entries||src?.character_book||src?.world_book||Array.isArray(src)){
 const b=DJLore.parse(raw,f.name);b.scope='w:'+lib.active;lib.books.unshift(b);edState.book=b.id;persist();nav('books');toast('识别为世界书，已绑定当前世界');return
 }
 const w=await DujieImport.world(f);w.genre='自定义世界';w.art=3;nav('worlds');prepWorld(null,w)
 }else{
 const added=[],books=[];for(const file of files)for(const c of await DujieImport.cast(file)){
 c.id=uid();if(c.embeddedRegex){rxCardImport(c);delete c.embeddedRegex}if(c.cardbook?.entries){const b=DJLore.parse(c.cardbook,c.name+' · 角色书');b.scope='c:'+c.id;books.push(b)}delete c.cardbook;added.push(c)}
 lib.books.unshift(...books);lib.cast.unshift(...added);lib.team.unshift(...added.map(c=>c.id));persist();nav('cast');toast('已导入 '+added.length+' 位角色'+(books.length?'和 '+books.length+' 本角色书':''))
 }
 }catch(e){toast(e.message||'无法导入该文件')}
}
$('fileW').addEventListener('change',readFiles);$('fileC').addEventListener('change',readFiles);


// iOS may gray out JSON exports whose document type was registered by the source app.
// Check the actual file in the importer after selection.
if(typeof navigator!=='undefined'&&(/iPad|iPhone|iPod/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)){
 for(const name of ['fileW','fileC','fileJSON'])$(name).removeAttribute('accept')
}

const worlds=()=>[...lib.worlds,...defaultWorlds],roster=()=>[...lib.cast,...actors];
const world=(id=lib.active)=>worlds().find(x=>x.id===id)||defaultWorlds[0];
const char=id=>roster().find(x=>x.id===id)||playing?.guests?.find(v=>v.id===id)||lib.auto?.guests?.find(v=>v.id===id)||lib.slots.find(s=>s.guests?.some(v=>v.id===id))?.guests?.find(v=>v.id===id);
const team=()=>lib.team.map(char).filter(Boolean);
const has=id=>lib.team.includes(id);
const art=w=>'var(--scene'+(Number(w.art)||0)+')';
const astyle=c=>c.avatar&&/^data:image\/png;base64,[a-z0-9+/=]+$/i.test(c.avatar)?'url('+c.avatar+')':Number.isInteger(c.face)?'var(--cast'+c.face+')':'radial-gradient(ellipse at 50% 25%, #39617c,#091e30)';
const portrait=(c,x='mini')=>`<span class="pic ${x}" style="--pic:${astyle(c)}">${c.avatar||c.face!=null?'':esc(Array.from(c.name)[0])}</span>`;
function toast(msg){$('toast').textContent=msg;$('toast').classList.add('up');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('up'),2450)}
function modal(title,icon,content){
 if($('overlay').hidden)modalSource=document.activeElement;
 $('dialog').className='';$('dialog').innerHTML=`<div class="row dlgHead"><h2 id="dlgTitle">${ic(icon)}${esc(title)}</h2>${circle('close','close','关闭')}</div><div class="inner">${content}</div>`;
 $('overlay').hidden=false;$('app').inert=true;$('scene').inert=true;$('dialog').scrollTop=0;
 $('dialog').querySelector('.dlgHead button').focus({preventScroll:true});
}
function close(){
 if($('overlay').hidden)return;penKeep();cancelQuill();testCtrl?.abort();previewFetch?.abort();fetcher?.abort();
 $('overlay').hidden=true;$('app').inert=false;$('scene').inert=false;$('dialog').replaceChildren();
 modalSource?.focus?.({preventScroll:true});
}
function renderHome(){
 const w=world(),isFox=w.id==='qingqiu';
 document.title='渡界 · '+w.name;body.classList.toggle('alt',!isFox);
 $('sky').style.backgroundImage=isFox?'var(--spring)':art(w);
 $('genre').textContent=w.genre;$('seal').textContent=w.seal;
 $('title').className=isFox?'brush':'';$('title').textContent=w.name;$('title').title=w.name;$('title').classList.toggle('longTitle',!isFox&&w.name.length>6);
 $('place').textContent=w.place||'初始地点';$('time').textContent=w.time||'初入此境';
 $('npcBadge').textContent=npcDefaults(w.id).auto?'开局 NPC × '+npcDefaults(w.id).count:'随机 NPC';$('desc').innerHTML=esc(w.desc).replace(/\n/g,'<br>');
 $('mode').textContent= !lib.api.live?'本地试演':lib.api.multi?'多 API 分演':'单 API 共演';
 $('presetName').textContent=chosen().name;
 const player=lib.identity&&personaActive();
 $('userQuick').innerHTML=(player?portrait(player,'quickFace'):ic('person'))+'<span>用户设定</span>';$('userQuick').title='当前身份 · '+lib.prefs.name;
 const books=bound(w.id,lib.team);$('bookName').textContent=books.length>1?books.length+' 本启用':books[0]?.name||'未绑定';
 const list=team(),m=list.length>4?3:Math.min(list.length,4);
 $('party').innerHTML=list.slice(0,m).map(c=>`<button data-go="profile" data-id="${c.id}" aria-label="${esc(c.name)}">${portrait(c,'')}<span>${esc(c.name)}</span></button>`).join('')+
 (list.length===4?'':`<button data-go="cast" class="add"><span class="pic">${list.length>4?'+'+(list.length-3):ic('plus')}</span><span>${list.length>4?'全部':'添加'}</span></button>`);
}
function nav(to,keep=false){frontDrop();rfRelease();
 const pos=$('page').scrollTop;close();current=to;
 $('app').hidden=false;$('loading').hidden=true;$('scene').hidden=true;body.classList.remove('play','clear');
 body.classList.toggle('sub',to!=='home');$('home').hidden=$('hideUI').hidden=to!=='home';$('page').hidden=to==='home';
 for(const el of all('nav button')){el.classList.toggle('on',el.dataset.go===to);el.setAttribute('aria-current',el.dataset.go===to?'page':'false')}
 renderHome();
 if(to==='home')return;
 if(['presets','books'].includes(to)){$('page').innerHTML=editorPage();$('page').scrollTop=keep?pos:0;return}
 const W=to==='worlds',C=to==='cast',active=world().id;
 const [title,sub]=W?['世界图鉴','从一句设定出发，写下这次穿越的世界。']:C?['角色档案','已选 '+team().length+' 位 · PNG / JSON / TXT']:['旅途存档',offline?'当前浏览器无法写入本地存档，本次进度仅在此页保留。':'每轮自动记录。你也可以在剧情中手动存档。'];
 const action=W?'<div class="penTools">'+btn('importW','导入世界','pill','','import')+btn('penNew','新建世界','pill gold','','feather')+'</div>':C?'<div class="penTools">'+btn('importC','导入角色','pill','','import')+btn('penNPC','随机 NPC','pill gold','','star')+'</div>':btn('home','回到大厅','pill','','home');
 let content=`<div class="row pageHead ${W||C?'penPage':''}"><div><h2>${title}</h2><p class="muted">${sub}</p></div>${action}</div>`;
 if(W)content+=' <div class="grid">'+worlds().map(w=>`<article class="tile ${active===w.id?'onTile':''}" style="--pic:${art(w)}">
 <span class="badge">${active===w.id?ic('check')+'当前世界':esc(w.genre)}</span>
 <button class="fill" data-go="lore" data-id="${w.id}" aria-label="查看${esc(w.name)}"></button>
 <div class="row"><h3 class="clamp">${esc(w.name)}</h3>${btn('use',active===w.id?'返回大厅':'选择世界','pick',w.id)}</div>
 <p class="clamp">${esc(w.desc)}</p></article>`).join('')+'</div>';
 if(C)content+=`<div class="row teamBar"><span class="muted">点头像查看档案，勾选登场角色</span>${btn('home','完成选角','link','','check')}</div><div class="grid cast">`+roster().map(c=>`<article class="role ${has(c.id)?'onTile':''} ${c.generated?'npcTile':''}" style="--pic:${c.generated?art(world(c.origin)):astyle(c)}">${c.generated?'<span class="npcSeal">'+esc(Array.from(c.name)[0])+'</span>':''}
 ${has(c.id)?'<span class="badge">'+ic('star')+'登场</span>':''}
 <button class="fill" data-go="profile" data-id="${c.id}" aria-label="查看${esc(c.name)}"></button>
 <div class="row"><div><h3>${esc(c.name)}</h3><span class="muted" style="display:block">${esc(c.title||'自定义角色')}</span></div>
 <button class="pick ${has(c.id)?'activeBtn':''}" aria-label="${has(c.id)?'移出':'加入'}${esc(c.name)}" data-go="toggle" data-id="${c.id}">${ic(has(c.id)?'check':'plus')}</button></div></article>`).join('')+'</div>';
 if(to==='saves'){
 const slots=[lib.auto,...lib.slots].filter(Boolean);
 content+=slots.length?'<div class="grid">'+slots.map(s=>`<article class="slot" style="--pic:${art(world(s.wid))}"><div class="row"><h3 class="clamp">${esc(world(s.wid).name)}</h3><span class="chip" style="flex:none">${s.id==='auto'?'自动存档':'手动存档'}</span></div><p class="clamp">${esc(sceneTurn(s,s.history.at(-1))?.lines.at(-1)?.text||'本幕内容已隐藏')}</p><div class="row"><span class="hint">第 ${s.history.length} 幕 · ${new Date(s.date).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</span>${btn('load','继续旅途','pill',s.id)}</div></article>`).join('')+'</div>':`<div class="empty">${ic('save')}<h3>尚未踏上旅途</h3><p>第一次穿越后，故事会留在这里。</p>${btn('home','去选世界','pill gold')}</div>`;
 }
 $('page').innerHTML='<div class="'+(keep?'':'appear')+'">'+content+'</div>';$('page').scrollTop=keep?pos:0;
}
function lore(id){
 const w=world(id);
 modal(w.name,'world',`<div class="portrait" style="--pic:${art(w)}"></div><div class="chip">${esc([w.genre,w.place,w.time].filter(Boolean).join('　·　'))}</div><p class="copy">${esc(w.setting||w.desc)}</p>${w.opening?'<div><h3 class="smallhead">开场</h3><p class="copy">'+esc(w.opening)+'</p></div>':''}${w.rawSetting?'<details class="penDetails"><summary>查看世界观原稿</summary><p class="copy">'+esc(w.rawSetting)+'</p></details>':''}
 <div class="actionbar">${btn('penEdit',lib.worlds.includes(w)?'编辑世界观':'以此扩写','pill',id,'feather')+btn('use','选择此世界','pill gold',id)}</div>`)
}
function profile(id){
 const c=char(id);if(!c)return;
 const src=lib.api.profiles[lib.api.multi?lib.api.map[id]??0:lib.api.main];
 modal(c.name,'person',`${c.generated?'<div class="penScape" style="--pic:'+art(world(c.origin))+'"><span>'+esc(world(c.origin).name)+'</span><b>'+esc(c.name)+'</b></div>'+btn('penGetCard','导出角色卡','link',c.id,'download'):'<div class="portrait face" style="--pic:'+astyle(c)+'"></div>'}<div class="row"><h3>${esc(c.title||'自定义角色')}</h3><span class="chip">${has(id)?'已登场':'未登场'}</span></div>
 <p class="copy">${esc([c.desc,c.personality,c.scenario].filter(Boolean).join('\n')||'暂无人物介绍。')}</p>${c.opening?'<div><div class="smallhead">初遇</div><p class="copy">「'+esc(c.opening)+'」</p></div>':''}
 ${rxCardButton(c)}<div class="line"></div><div class="row"><span class="muted">扮演接口</span>${btn('api',short(src.name+' · '+(src.model||'未配置'),24),'link','','tune')}</div>
 <div class="actionbar">${btn('close','返回')}${btn('toggle',has(id)?'移出阵容':'加入阵容','pill '+(has(id)?'':'gold'),id)}</div>`);
}
function toggle(id){
 if(has(id)&&lib.team.length===1)return toast('请至少保留一位登场角色');
 lib.team=has(id)?lib.team.filter(x=>x!==id):[...lib.team,id];persist();nav(current,true);toast(char(id).name+(has(id)?'已加入阵容':'已移出阵容'))
}
function applyPrefs(){
 const p=lib.prefs;body.classList.toggle('still',!p.fx);$('specks').hidden=!p.fx;body.style.setProperty('--fs',({'小号':'15px','大号':'21px'})[p.font]||'');
}
let audioCtx=null,musicTimer=null,sounding=false;
async function music(){
 try{
 const el=document.querySelector('[data-go=music]');
 if(sounding){sounding=false;clearInterval(musicTimer);await audioCtx.suspend()}
 else{
 if(!audioCtx)audioCtx=new (window.AudioContext||window.webkitAudioContext)();
 await audioCtx.resume();sounding=true;
 const tones=[293.66,440,587.33,659.25,0,587.33,493.88,440,0,329.63,392,440,293.66,0,220,0,293.66,392,493.88,587.33,0,493.88,440,392,0,329.63,293.66,0,220,0,196,0];
 let n=0;
 const play=(f,t,g,d)=>{const osc=audioCtx.createOscillator(),amp=audioCtx.createGain();osc.frequency.value=f;osc.type='sine';amp.gain.setValueAtTime(.00001,t);amp.gain.exponentialRampToValueAtTime(g,t+.045);amp.gain.exponentialRampToValueAtTime(.00001,t+d);osc.connect(amp);amp.connect(audioCtx.destination);osc.start(t);osc.stop(t+d+.1)};
 const tick=()=>{let f=tones[n%tones.length],t=audioCtx.currentTime;if(f>0){play(f,t,.043,3.2);play(f*2.002,t,.009,1.5);play(f,t+.36,.009,3.7)}if(n%8===0)play([146.83,98,146.83,110][n%32/8],t,.044,7);n++};
 tick();musicTimer=setInterval(tick,620)
 }
 el.setAttribute('aria-pressed',String(sounding));toast(sounding?'已开启背景音乐':'已关闭背景音乐')
 }catch{toast('当前预览环境无法播放音乐')}
}
function altScript(w,party,h,input){
 const main=party[h.length%party.length],n=h.length;
 const speaker=n%party.length;
 const local=(main.opening||'').replace(/\{\{user\}\}/gi,playing.name).replace(/\{\{char\}\}/gi,main.name);
 if(!n)return{lines:[{speaker:-1,text:short((w.opening||w.desc).replace(/\{\{user\}\}/gi,()=>playing.name).replace(/\{\{char\}\}/gi,()=>main.name),280)},{speaker,text:short(local||'你也看到了？那边有人留下了东西。',240)}],choices:['向前走近','留意四周','和'+short(main.name,6)+'打招呼']};
 const tone=/看|留意|观察|检查/.test(input)?'角落里，一枚铜钱还在打着转。':/招呼|问|说|听/.test(input)?'话音刚落，风里便传来一声极轻的铃响。':'前方的雾气散开几分，露出一串泥泞的足迹。';
 const variants=[
 ['一封旧信顺风飘到了脚边。','拆开看看吧。说不定，信里还藏着他们没说完的事。'],
 [tone,'先别急着走。你看，这张纸上写着你的名字。'],
 ['折痕里的墨渐渐洇开，拼成一张地图。','我认得这条路。它原本通往一座早就消失的城。'],
 ['不远处的脚步声停了下来。','有人在等我们。听，就在那堵墙后。'],
 ['一只小小的纸鹤从墙后飞了出来。','原来一直跟着我们的，是这只鹤。']
 ];
 const pair=variants[n%variants.length];
 return {lines:[{speaker:-1,text:pair[0]},{speaker,text:n<party.length&&local?short(local,200):pair[1]}],choices:['仔细观察','接着往前走','询问'+short(main.name,6)]}
}


const providers={openai:'OpenAI 兼容 · Chat Completions',gemini:'Gemini · GenerateContent',claude:'Claude · Messages'};
let secrets=[],tempKeys=[],fetcher=null;
const options=(map,sel)=>Object.entries(map).map(([k,v])=>`<option value="${esc(k)}" ${String(sel)===k?'selected':''}>${esc(v)}</option>`).join('');
const switcher=(name,label,on)=>`<div class="row"><span>${label}</span><button id="${name}" data-go="flip" aria-label="${label}" class="slide" aria-pressed="${Boolean(on)}"></button></div>`;
function startAPI(){
 draft=copyOf(lib.api);tempKeys=secrets.slice();apiPage();
}
function apiPage(){
 const a=draft,m=a.multi;
 const pool=Object.fromEntries(a.profiles.map((p,i)=>[i,p.name+' · '+(p.model||'待配置')]));
 const list=$('scene').hidden?team():playing.ids.map(char);
 const assignment=m?list.map(c=>`<label class="assignment">${portrait(c)}<span class="name">${esc(c.name)}</span><select aria-label="${esc(c.name)}的接口" data-map="${c.id}" style="margin:0">${options(pool,a.map[c.id]??0)}</select></label>`).join(''):`<label>共用接口<select data-map="main">${options(pool,a.main)}</select></label>`;
 modal('API 配置','api',`<div class="tabs">${btn('liveMode','本地试演','tab '+(!a.live?'sel':''),'0')}${btn('liveMode','连接模型','tab '+(a.live?'sel':''),'1')}</div>
 <div class="row"><strong>接口分配</strong>${btn('manage','管理接口','link','','tune')}</div>
 <div class="tabs">${btn('mode','单 API 共演','tab '+(!m?'sel':''),'0')}${btn('mode','多 API 分演','tab '+(m?'sel':''),'1')}</div>
 <div class="stack">${assignment}</div>
 ${m?`<label>每轮发言<select id="reply" data-cfg="reply">${options({all:'全员回复',natural:'自然聊天 · 优先被提及者',mention:'指定发言 · @角色名'},a.reply)}</select></label>`:''}
 ${a.live?`<p class="tip">发送时会把请求预览中的内容交给所选接口。${!m?'每轮请求一次。':a.reply==='all'?'当前阵容每轮会分别请求 '+list.length+' 次。':'每位发言角色各请求一次。'}</p>
 <details class="advanced"><summary>请求及开场设置</summary><div class="stack">
 ${switcher('streamMode','流式返回',a.stream)}
 ${switcher('preferCard','优先使用角色卡的主提示与历史后指令',a.preferCard)}
 <label>消息后处理<select data-cfg="post">${options({none:'保留预设顺序',system:'合并相邻系统消息',merge:'合并相邻同角色消息',semi:'半严格交替',strict:'严格交替',single:'单一用户消息'},a.post)}</select></label>
 <label>自动发送的开场消息（选填）<textarea data-cfg="first" maxlength="4000" rows="2" placeholder="留空时展示开场白，等你发言再请求">${esc(a.first)}</textarea></label>
 </div></details>`:'<p class="tip">本地试演使用内置分支故事。可先在请求预览中核对预设和世界书，不消耗额度。</p>'}
 <div class="actionbar">${btn('close','取消')}${btn('applyAPI','保存配置','pill gold')}</div>`)
}
function manage(){
 modal('接口管理','tune',`<div class="hint">支持 OpenAI 兼容、Gemini 和 Claude 原生文本接口。密钥仅在当前页面使用，重新打开后请重新填写。</div>${draft.profiles.map((p,i)=>`<div class="row"><div class="profileName"><div class="smallhead">${esc(p.name)}</div><div class="muted">${esc((providers[p.provider||'openai']||'').split(' · ')[0]+' · '+(p.model||'未配置模型'))}${tempKeys[i]?' · 已填密钥':''}</div><div class="hint">${esc(p.url)}</div></div>${btn('editAPI','编辑','link',i,'edit')}</div>`).join('')}<div class="line"></div><div class="actionbar">${btn('apiBack','返回分配')}${btn('editAPI','添加接口','pill gold',-1,'plus')}</div>`)
}
function customParams(input,k){
 const text=String(input||'').trim();
 if(!text)return;
 let extra;
 try{extra=JSON.parse(text)}catch{throw Error('自定义参数需要有效的 JSON 对象')}
 if(!extra||typeof extra!=='object'||Array.isArray(extra))throw Error('请填写一个 JSON 对象');
 const allowed=new Set(('temperature top_p top_k min_p top_a typical_p frequency_penalty presence_penalty repetition_penalty max_tokens max_completion_tokens seed logit_bias stop stream_options reasoning_effort reasoning thinking enable_thinking thinking_budget thinking_level include_reasoning verbosity response_format logprobs top_logprobs min_tokens provider chat_template_kwargs').split(' '));
 for(const prop of Object.keys(extra))if(!allowed.has(prop))throw Error('不支持覆盖 '+prop.slice(0,40)+'，请检查参数名称');
 if(extra.max_tokens!==undefined&&extra.max_completion_tokens!==undefined)throw Error('只可指定一种输出长度参数');
 if(k&&k.length>=6&&JSON.stringify(extra).includes(k))throw Error('请勿在参数里粘贴密钥');
 const check={...extra,messages:[{role:'user',content:'自定义参数'}]};
 DJCompare.diff(check,check);
 return Object.keys(extra).length?extra:undefined;
}
function editAPI(id){
 editProfile=Number(id);const p=draft.profiles[editProfile]||{};
 modal(p.name?'编辑接口':'添加接口','api',`<label>接口名称<input id="apiname" maxlength="24" value="${esc(p.name)}" placeholder="如 云昭专用"></label>
 <label>请求协议<select id="provider">${options(providers,p.provider||'openai')}</select></label>
 <label>API 基础地址<input id="apiurl" maxlength="600" placeholder="https://example.com/v1" type="url" spellcheck="false" autocomplete="off"></label>
 <label>API Key<input id="secretField" type="password" placeholder="仅在当前页面使用" autocomplete="new-password" spellcheck="false"></label>
 <label>模型名称<input id="apimodel" value="${esc(p.model)}" maxlength="160" autocomplete="off" placeholder="填写模型 ID 或获取模型列表"></label>
 <div id="modelpicker" hidden></div>
 <div class="row"><span class="hint">访问当前地址的 /models</span>${btn('models','读取模型','link','','list')}</div>
 <details class="advanced"><summary>自定义请求参数</summary>
 <label>JSON 对象<textarea id="additionalParams" rows="4" maxlength="24000" autocomplete="off" spellcheck="false" placeholder='{"temperature":0.8,"reasoning_effort":"low"}'>${p.extra?esc(JSON.stringify(p.extra,null,2)):''}</textarea></label>
 <p class="hint">仅对本接口生效，优先于预设。支持采样、输出长度、推理和响应格式等字段。模型、消息和流式开关由页面管理。请勿粘贴密钥。</p></details>
 <p class="tip" id="apiHint">更改地址会清空已填密钥。直连需要接口支持浏览器跨域访问。</p>
 <div class="actionbar">${btn('manage','取消')}${btn('keepAPI','确认接口','pill gold')}</div>`);
 $('additionalParams').value=p.extra?JSON.stringify(p.extra,null,2):'';
 $('provider').value=p.provider||'openai';
 const hintURL=()=>{$('apiurl').placeholder=({openai:'https://example.com/v1',gemini:'https://generativelanguage.googleapis.com/v1beta',claude:'https://api.anthropic.com/v1'})[$('provider').value]};
 hintURL();$('provider').onchange=()=>{hintURL();$('apiurl').value='';$('apimodel').value='';$('apiurl').oninput()};
 $('apiurl').value=p.url||'';$('secretField').value=tempKeys[editProfile]||'';
 $('apiurl').oninput=()=>{$('secretField').value='';$('modelpicker').hidden=true;fetcher?.abort()};
}
async function readModels(el){
 const status=$('apiHint');const input=$('apimodel');const out=$('modelpicker');
 const url=$('apiurl').value.trim();const secret=$('secretField').value.trim();
 fetcher?.abort();fetcher=new AbortController();el.disabled=true;
 try{
 const provider=$('provider').value,address=DJProvider.modelsEndpoint(url,provider);status.textContent='正在读取 '+new URL(address).host;
 const models=await DJProvider.models({url,provider,key:secret,signal:fetcher.signal});
 if(!out.isConnected)return;
 out.hidden=false;out.innerHTML=`<label>选择模型<select>${models.map(m=>`<option>${esc(m)}</option>`).join('')}</select></label>`;
 const s=out.querySelector('select');if(models.includes(input.value))s.value=input.value;
 input.value=s.value;s.onchange=()=>input.value=s.value;status.textContent='已读取 '+models.length+' 个模型'
 }catch(e){status.textContent=e.message}finally{el.disabled=false}
}
function keepAPI(){
 const name=$('apiname').value.trim(),url=$('apiurl').value.trim(),model=$('apimodel').value.trim(),k=$('secretField').value.trim();
 if(!name||!model)return toast('请填写接口名称和模型名称');
 const provider=$('provider').value||'openai';DJProvider.endpoint(url,provider,model,draft.stream);
 if(k&&(url.includes(k)||model===k||name===k))return toast('请勿将密钥填入其他字段');
 if(draft.profiles.some((p,i)=>i!==editProfile&&p.name===name))return toast('接口名称已存在');
 const i=editProfile<0?draft.profiles.length:editProfile;
 const extra=customParams($('additionalParams').value,k);draft.profiles[i]={name,url,model,...(provider!=="openai"?{provider}:{}),...(extra?{extra}:{})};tempKeys[i]=k;manage()
}
function configured(a,ids){
 const indices=a.multi?ids.map(id=>a.map[id]??0):[a.main];
 for(const i of new Set(indices)){const p=a.profiles[i];if(!p?.model||!p.url)throw Error('请在「管理接口」中配置'+(p?.name||'模型')+'的地址和模型。');DJProvider.endpoint(p.url,p.provider,p.model,a.stream)}
}
function applyAPI(){
 if(draft.live)configured(draft,$('scene').hidden?lib.team:playing.ids);
 const needReset=failed&&JSON.stringify(draft)!==JSON.stringify(lib.api),previous=failed?.input;
 if(failed&&!draft.live)return toast('当前是模型会话，退出到大厅后可切换本地试演');
 lib.api=draft;secrets=tempKeys.slice();draft=null;tempKeys=[];close();if($('scene').hidden)renderHome();persist();if(needReset){failed=null;drawScene();$('say').value=previous;toast('接口设置有变化，已保留输入，请核对后重新发送')}else toast('已保存接口分配')
}
$('dialog').addEventListener('change',e=>{
 const code=e.target.dataset.map;if(!code||!draft)return;
 if(code==='main')draft.main=Number(e.target.value);else draft.map[code]=Number(e.target.value)
});
$('dialog').addEventListener('input',e=>{const k=e.target.dataset.cfg;if(k&&draft)draft[k]=e.target.value});
function settings(){
 const p=lib.prefs;
 modal('偏好设置','gear',`<div class="row"><span>用户设定</span>${btn('userCards',short(p.name,18),'link','','person')}</div>
 <div class="row"><span>API 配置</span>${btn('api',lib.api.live?(lib.api.multi?'多 API 分演':'单 API 共演'):'本地试演','link','','api')}</div>
 <div class="row"><span>世界书检索</span>${btn('vector',modeName(getVec().mode),'link','','search')}</div>
 <div class="row"><span>世界创作</span>${btn('penEdit','世界观扩写','link',lib.active,'feather')}</div>
 <div class="row"><span>人物生成</span>${btn('penNPC','随机 NPC','link','','people')}</div>
 <div class="row"><span>前端渲染</span>${btn('frontHub','前端与插件','link','','puzzle')}</div>
 <div class="row"><span>插件库</span>${btn('plugPanel','导入与管理 · '+plugPackages().length,'link','','import')}</div>
 <div class="row"><span>正则脚本</span>${btn('regex','管理规则 · '+rxCurrentRules({}).filter(r=>!r.disabled).length+' 条开启','link','','edit')}</div>
 <div class="row"><span>EJS 模板</span>${btn('ejs',lib.ejs===false?'未启用':'已启用','link','','code')}</div>
 <label>剧情字号<select id="font">${['小号','标准','大号'].map(k=>`<option ${p.font===k?'selected':''}>${k}</option>`).join('')}</select></label>${switcher('choices','试演时显示行动选项',p.choices)}${switcher('fx','落花与过渡动画',p.fx)}
 <div class="line"></div>${btn('protocolInfo','查看 Tavo 兼容说明','link','','book')}
 <p class="hint">渡界 3.2 · 设定和存档存入当前浏览器。聊天密钥与向量密钥只在页面内存中保留。</p>${btn('prefs','保存设置','pill gold')}`)
}


// Compile the same plan for on-screen inspection and dispatch. No preview sends a prompt.
let vectorSecret='',remoteBatch=null,previewFetch=null;
const getVec=()=>({...DJVector.defaults,mode:'local',...(lib.vector||{})});
const modeName=mode=>({off:'仅关键词',local:'本地向量',remote:'语义向量'})[mode]||'未启用';
const isTemplate=t=>typeof t==='string'&&(/<%|<#escape-ejs>/.test(t));
const planKey=(s,input)=>JSON.stringify([s.uuid,s.history.length,input,revision]);
// Keep raw history immutable. The same filtered messages feed keyword scans,
// embeddings, history macros and the wire, even across a preview and send.
const hasRxRules=()=>typeof regexText==='function'&&lib.regexScripts?.some(r=>r&&!r.disabled);
const scriptBudget=()=>({fuel:15000000,deadline:Date.now()+850});
const scriptNames=cs=>cs.map(c=>c.nickname||c.name).join(', ');
function scriptScope(s,cs,input,raw=[]){
 const w=world(s.wid);
 const last=role=>raw.findLast?.(x=>x.role===role)?.content;
 return {wid:s.wid,ids:cs.map(c=>c.id),identity:s.identity||lib.identity,presetId:lib.preset,user:s.name,char:scriptNames(cs),persona:s.persona,description:cs.map(c=>c.desc).filter(Boolean).join('\n'),scenario:w.setting||w.desc,
   input,lastUserMessage:last('user')??input,lastCharMessage:last('assistant')};
}
// A single received user message is shared by all API routes. Its send-only
// transformations still use each target's own scope.
let receivePreview=null;
function receiveInput(s,input){
 if(!input||!hasRxRules())return {input,log:[]};
 const version=planKey(s,input);
 if(receivePreview?.version===version)return receivePreview;
 const log=[],scope=scriptScope(s,s.ids.map(char),input);
 const text=regexText(input,'user','receive',{...scope,depth:0,log});
 return receivePreview={version,input:text,log}
}
let promptHistoryCache;
function filteredPrompt(s,input,raw,cs){
 if(!hasRxRules())return {history:raw,input,log:[]};
 const names=cs.map(c=>c.id).join(',');
 const version=planKey(s,input);
 if(promptHistoryCache?.version!==version)promptHistoryCache={version,byName:new Map()};
 const variants=promptHistoryCache.byName;
 if(variants.has(names))return variants.get(names);
 const received=receiveInput(s,input);
 if(received.input!==input&&raw.length){
  raw=raw.slice();raw[raw.length-1]={...raw.at(-1),content:received.input}
 }
 const log=[...received.log],scope=scriptScope(s,cs,received.input,raw),budget=scriptBudget();
 // Give the most recent turn priority even when a long archive reaches
 // the script budget. Preserve chronological order in the result.
 const history=raw.slice();
 for(let i=raw.length-1;i>=0;i--){
  const m=raw[i],content=regexText(m.content,m.role,'prompt',{...scope,depth:raw.length-i-1,log,budget});
  if(m.content!==content)history[i]={...m,content};
  if(budget.warned)break;
 }
 const prepared={history,log,input:input?history.at(-1).content:input};
 variants.set(names,prepared);
 return prepared;
}
function scriptRunner(log,test=false){
 if(lib.ejs===false&&!test)return;
 let used=0;
 return (t,ctx)=>{
  const start=Date.now();
  const row={source:ctx.entry?.name||ctx.entry?.identifier||({keyword:'关键词',greeting:'开场白',persona:'用户设定'})[ctx.entry?.kind]||'模板',text:t};
  log.push(row);
  try{
    if(used>1250||log.length>600)throw Error('本轮模板执行已达到保护上限');
    if(!window.DJEjs?.loaded)throw Error('脚本引擎尚未就绪');
    row.result=window.DJEjs.render(t,ctx);return row.result
  }catch(e){row.error=e.message;throw e}
  finally{row.duration=Date.now()-start;used+=row.duration}
 }
}
function prepareBookKeys(books,context,warnings){
 if(!books.length)return books;
 const process=(key,entry)=>{
   if(!isTemplate(key)&&!key.includes('{{'))return key;
   const result=DJPreset.renderText(key,{...context,entry:{kind:'keyword',name:entry.name+' · 关键词'}});
   warnings.push(...result.warnings);
   context.variables=result.variables;context.globalVariables=result.globalVariables;
   return result.text.trim()
 };
 return books.map(b=>({...b,entries:b.entries.map(e=>{
   if(!e.enabled||e.strategy==='constant'||![...e.keywords,...e.secondaryKeywords].some(k=>isTemplate(k)||k.includes('{{')))return e;
   return {...e,keywords:e.keywords.map(k=>process(k,e)).filter(Boolean),secondaryKeywords:e.secondaryKeywords.map(k=>process(k,e)).filter(Boolean)}
 })}))
}
function booksFor(s,cs){return bound(s.wid,cs.map(c=>c.id),s.identity||lib.identity)}
function needRemote(s,input){
 return getVec().mode==='remote'&&remoteBatch?.fingerprint!==planKey(s,input)&&partiesFor(s,input).some(p=>booksFor(s,p.cs).some(b=>b.entries.some(e=>e.enabled&&e.vectorized&&e.strategy!=='constant')))
}
async function gatherVectors(s,input,signal){
 const fingerprint=planKey(s,input),items=new Map(),queries=new Map(),raw=historyOf(s,input),cfg=getVec();
 const routes=partiesFor(s,input).map(route=>({route,...filteredPrompt(s,input,raw,route.cs)}));
 if(input&&routes.some(t=>!t.input.trim()))throw Error('正则脚本清空了本轮输入，未发送');
 for(const {route,history} of routes){
  const books=booksFor(s,route.cs);
  const group=JSON.stringify([books.map(b=>b.id),history===raw?null:history.map(x=>x.content)]);
  if(!queries.has(group))queries.set(group,await DJVector.remote(books,{history},cfg,{key:vectorSecret,signal}));
  items.set(route.key,queries.get(group))
 }
 if(signal.aborted||fingerprint!==planKey(s,input))throw Error('检索已停止或配置有变，请重新检索');
 remoteBatch={fingerprint,items};compiled=null;
}
async function remotePreview(el){
 const t=pane;if(!t||t.last)return;
 const text=$('previewText').value.trim();if(!text)return toast('请输入查询内容');
 previewFetch?.abort();const ctrl=previewFetch=new AbortController();el.disabled=true;el.textContent='语义检索中…';
 try{
  await gatherVectors(t.s,text,ctrl.signal);
  if(t===pane&&el.isConnected){t.text=text;t.tab='hit';showPreview()}
 }catch(e){if(el.isConnected)toast(e.message)}
 finally{if(previewFetch===ctrl)previewFetch=null;el.disabled=false;el.textContent='联网检索'}
}
function tipLines(items){return items.map(x=>'<p>'+esc(x)+'</p>').join('')}
function exampleInputs(){return ['我俯身看向水里，寻找那道影子。','渡船上的铜铃响了三次，雾中藏着什么？','我提起灯，朝远处走去。']}
function tryExample(id){
 const t=pane;t.text=(lib.api.reply==='mention'&&lib.api.multi?'@'+char(t.s.ids[0]).name+' ':'')+exampleInputs()[Number(id)];
 t.tab='hit';showPreview()
}
function scoreRows(rows){
 return rows.length?'<section class="scores">'+rows.slice(0,100).map(v=>`<div><b>${esc(v.name)}</b><span>${v.score.toFixed(3)}</span><div class="barScore"><i style="width:${Math.max(0,v.score*100)}%"></i></div><small>${esc(v.bookName)} · ${v.hit?'进入候选':'未入选'}${v.activated!=null?(v.activated?' · 触发':' · 未触发'):''}${v.reason?' · '+esc(v.reason):''}</small></div>`).join('')+(rows.length>100?'<p class="hint">仅显示前 100 项</p>':'')+'</section>':'';
}
function traceBook(p){
 const hits=p.matched.active,skips=p.matched.skipped;
 const loc={before:'角色前',after:'角色后',depth:'深度',noteBefore:'作者注释前',noteAfter:'作者注释后',exampleBefore:'示例前',exampleAfter:'示例后'};
 let top=scoreRows(p.matched.vectorHits||[]);
 if(top)top='<details class="notice" open><summary>'+modeName(p.vectors.mode)+' · 余弦相似度</summary>'+top+'</details>';
 return top+`<div class="msgList">${hits.length?hits.map(h=>{
  const n=p.sources.findIndex(x=>x.includes('世界书 · '+h.bookName+' / '+h.name));
  return `<details class="msg"><summary><span>${esc(h.bookName+' · '+h.name)}</span><small>${esc(h.reason)}</small></summary><div class="placeInfo">${esc(loc[h.position])}${h.position==='depth'?' '+h.depth:''} · ${n===-1?'未定位到有效注入，请检查标记或空正文':'组装消息 #'+(n+1)}</div><p>${esc(h.content)}</p></details>`
 }).join(''):'<p class="muted">当前没有触发条目。</p>'}</div>
 <details class="notice"><summary>未触发 · ${skips.length} 条</summary>${skips.map(d=>`<p>${esc(d.bookName+' / '+d.name)} · ${esc(d.reason)}</p>`).join('')}</details>`
}
function scriptLog(){
 const p=pane.plans[pane.index];const s=pane.s;
 const scripts=p.scripts.length?p.scripts.map(q=>`<details class="msg"><summary><span>${esc(q.source)}</span><small>${q.error?'已回退':q.duration+' ms'}</small></summary><p>${esc(q.text)}</p><p>${esc(q.error||q.result||'（空文本）')}</p></details>`).join(''):'<p class="hint">这一轮没有执行 EJS 代码。</p>';
 modal('模板与变量','code',`<div class="tip">${esc(s.name)} · ${esc(p.name)}<br>预览中的变量更改不会写入会话。</div><div>${scripts}</div><h3 class="smallhead">本轮变量</h3><pre class="raw">${esc(JSON.stringify({chat:p.state.variables,global:p.state.globalVariables},null,2))}</pre>${btn('backTrace','返回预览','pill gold')}`)
}
function mergeGlobals(before,plans){
 const result={...before};
 for(const p of plans){
  const gv=p.state.globalVariables||{};
  for(const key of Object.keys(before))if(!Object.hasOwn(gv,key))delete result[key];
  for(const [k,v] of Object.entries(gv))if(!['__proto__','constructor','prototype'].includes(k)&&JSON.stringify(v)!==JSON.stringify(before[k]))result[k]=v
 }
 return result
}


// A second, read-only conversion view for testing without an endpoint or a credential.
function protoView(id) {
 const p=pane.plans[pane.index],select=id||p.provider;
 if(!Object.hasOwn(providers,select))return;
 const trial=select===p.provider?p.body:DJProvider.build(p.outgoing,select);
 const routes={openai:'/v1/chat/completions',gemini:'/v1beta/models/{模型}:'+(p.stream?'streamGenerateContent?alt=sse':'generateContent'),claude:'/v1/messages'};
 const auth={openai:'Authorization · Bearer',gemini:'x-goog-api-key',claude:'x-api-key · anthropic-version 2023-06-01'};
 const info=select==='openai'?'按 messages 顺序提交，具体角色合并规则由预设和接口后处理决定。':select==='gemini'?'开头系统消息归入 systemInstruction，对话写入 contents，模型由路径指定。':'开头系统消息归入 system，随后按 messages 发送。未设置输出长度时使用 4096。';
 const actions=[['openai','OpenAI'],['gemini','Gemini'],['claude','Claude']].map(([k,t])=>btn('proto',t,'tab '+(k===select?'sel':''),k)).join('');
 modal('协议试算','code',`<p class="hint">仅在本地按另一种协议排版，不替换模型或修改接口配置。返回预览后仍以原接口为准。</p>
 <div class="tabs">${actions}</div>
 <div class="wireInfo hint">POST　${esc(routes[select])}<br>${esc(auth[select])}</div>
 <p class="tip">${esc(info)}</p>
 <pre class="raw">${esc(JSON.stringify(trial,null,2))}</pre>
 ${btn('backTrace','返回预览','pill gold')}`);
 $('dialog').classList.add('wide')
}



let activeJob=null,failed=null,lastPlans=null,pane=null,homeSession=null,compiled=null;
function session(){
 return {uuid:uid(),wid:lib.active,ids:lib.team.slice(),name:lib.prefs.name,identity:lib.identity,persona:lib.prefs.persona,live:lib.api.live,mult:lib.api.multi,history:[]}
}
function greeting(s){
 const p=s.ids.map(char),c=p[0],w=world(s.wid);
 const log=[],result=DJPreset.renderText(w.opening||c.opening||w.desc||'',{user:s.name,char:c.nickname||c.name,persona:s.persona,characterId:c.id,description:c.desc,scenario:w.setting||w.desc,globalVariables:lib.globals,renderEjs:scriptRunner(log),entry:{kind:'greeting'}});
 const text=result.text;
 return receiveRound(s,{input:'',lines:[{speaker:w.opening||!c.opening?-1:0,text}],choices:[],wire:[{role:'assistant',content:text}],initial:true,initialVars:result.variables,initialGlobals:result.globalVariables,warnings:result.warnings})
}
function initialPreview(){
 if(!homeSession||homeSession.rev!==revision){
 const s=session();if(!lib.api.first.trim())s.history.push(greeting(s));homeSession={rev:revision,session:s}
 }return homeSession.session
}
function partiesFor(s,input){
 const a=lib.api,cs=s.ids.map(char);
 if(!a.multi)return [{cs,key:'joint',index:a.main}];
 let members=cs;
 if(a.reply!=='all'){
 members=cs.filter(c=>input.includes('@'+c.name)||input.includes('＠'+c.name)||(a.reply==='natural'&&input.includes(c.name)));
 if(!members.length&&a.reply==='natural'){
 let h=17;for(const x of s.uuid+input+s.history.length)h=(h*31+x.charCodeAt(0))>>>0;members=[cs[h%cs.length]]
 }
 }
 return members.map(c=>({cs:[c],key:c.id,index:a.map[c.id]??0}))
}
function historyOf(s,input){
 const rows=[];
 for(const round of s.history){
 if(round.input&&!round.frontRows?.[-1]?.hidden)rows.push({role:'user',content:round.input});
 wireRows(s,round).forEach((m,i)=>{if(!round.frontRows?.[i]?.hidden)rows.push(m)})
 }
 if(input)rows.push({role:'user',content:input});return rows
}
function planRequests(s,input){
 const a=lib.api,w=world(s.wid),preset=chosen();
 const fingerprint=planKey(s,input);
 if(compiled?.fingerprint===fingerprint)return compiled.plans;
 const rawHistory=historyOf(s,input),prev=s.history.at(-1)?.state||{},turn=s.history.filter(r=>!r.initial).length;
 const now=Date.now(),group=s.ids.map(id=>char(id).nickname||char(id).name).join(', ');
 const plans=partiesFor(s,input).map(({cs,key,index})=>{
 const person=cs[0],p=a.profiles[index],pair=cs.length>1;
 const names=scriptNames(cs);
 const filtered=filteredPrompt(s,input,rawHistory,cs),history=filtered.history;
 const regexLog=filtered.log.slice(),scope=hasRxRules()?scriptScope(s,cs,filtered.input,history):null,budget=scriptBudget();
 const field=k=>cs.filter(c=>c[k]).map(c=>(pair?c.name+'\n':'')+c[k]).join('\n\n');
 const description=cs.map(c=>[pair?c.name:'',c.title,c.desc].filter(Boolean).join('\n')).join('\n\n');
 const scene=[w.setting||w.desc,field('scenario')].filter(Boolean).join('\n\n');
 const seed=s.uuid+'#'+turn+'#'+key;
 const scripts=[],renderEjs=scriptRunner(scripts),warnings=[...(s.history.at(-1)?.warnings||[])];
 const initial=s.history[0],previous=prev[key]||{};
 const context={history,input:filtered.input,seed,user:s.name,persona:s.persona??lib.prefs.persona,char:names,characterId:person.id,group,isGroup:a.multi&&s.ids.length>1,
   description,scenario:scene,personality:field('personality'),examples:field('examples'),renderEjs,
   variables:previous.variables??initial?.initialVars??{},globalVariables:s.history.length===1&&initial?.initialGlobals&&!initial.globalsApplied?initial.initialGlobals:lib.globals||{}};
 const books=prepareBookKeys(booksFor(s,cs),context,warnings);
 const cfg=getVec();
 const remote=remoteBatch?.fingerprint===fingerprint?remoteBatch.items.get(key):null;
 const vectors=remote||DJVector.rank(books,context,cfg);
 const pending=cfg.mode==='remote'&&!remote&&vectors.count>0;
 if(pending)warnings.push('尚未联网检索，本次预览只计算关键词与常驻条目。');
 const matched=DJLore.match(books,{...context,vectors,turn,messageCount:history.length,state:previous.lore||{},scanDepth:lib.scan,budget:lib.budget,recursive:lib.recursive||undefined});
 const built=DJPreset.build(preset,{...context,
    transformEntry:scope?(text,stage,depth)=>regexText(text,stage,'prompt',{...scope,depth,log:regexLog,budget}):undefined,
    lorebookReverseVariableEval:!!lib.reverse,charScenario:field('scenario'),charVersion:field('charVersion'),charDepthPrompt:field('depthPrompt'),creatorNotes:field('creatorNotes'),
    note:field('depthPrompt'),noteRole:person.noteRole||'system',noteDepth:person.noteDepth??4,
    isGroup:a.multi&&s.ids.length>1,description,personality:field('personality'),scenario:scene,examples:field('examples'),
    systemPrompt:!pair?person.systemPrompt:'',postHistoryInstructions:!pair?person.postHistory:'',preferCharacterPrompt:a.preferCard,
    lore:matched.active,now,seed,
    postprocess:a.post,model:p?.model||'',stream:a.stream});
 const suppressed=!!input&&!filtered.input.trim();
 if(suppressed)warnings.push('正则脚本清空了当前输入。请修改脚本或输入后重试。');
 warnings.push(...matched.warnings,...built.warnings);
 if(p?.extra){
  const extra=p.extra;
  if('max_tokens' in extra)delete built.body.max_completion_tokens;
  if('max_completion_tokens' in extra)delete built.body.max_tokens;
  built.body={...built.body,...extra};
  if(!built.body.stream)delete built.body.stream_options;
  warnings.push('已应用「'+p.name+'」自定义参数 · '+Object.keys(extra).join('、'))
 }
 if(!p?.model||!p?.url)warnings.unshift('当前接口尚未配置，预览会保留空模型名或地址。');
 const provider=p.provider||'openai',body=DJProvider.build(built.body,provider);
 if(provider!=='openai')warnings.push('原生协议会调整消息结构。消息顺序页显示转换前的内容，JSON 页显示实际请求体。');
 if(provider==='claude'&&!built.body.max_tokens&&!built.body.max_completion_tokens)warnings.push('Claude 需要输出长度，当前未填，使用 4096。');
 if(context.persona&&!built.sources.some(x=>x.includes('用户身份'))&&!preset.items.some(i=>i.enabled&&/\{\{\s*persona\s*\}\}/i.test(i.content)))warnings.push('本轮用户设定缺少位置标记或宏。');
 return {key,index,name:names,body,outgoing:built.body,provider,model:p.model,stream:a.stream,rows:built.body.messages,scripts,regexLog,suppressed,vectors,pending,sources:built.sources,pluginRows:built.pluginRows,matched,warnings:[...new Set(warnings)],api:p?.name||'',url:p?.url||'',
 state:{lore:matched.state,variables:built.variables,globalVariables:built.globalVariables}};
 });
 compiled={fingerprint,plans};return plans
}
function preview(){
 const inScene=!$('scene').hidden;
 const s=inScene?playing:initialPreview();
 const maybe=inScene?$('say')?.value||failed?.input||'':lib.api.first||'';
 pane={s,inScene,tab:'order',index:0,text:maybe.trim()||(lib.api.reply==='mention'&&lib.api.multi?'@'+char(s.ids[0]).name+' ':'')+'我俯身看向水里，寻找那道影子。',last:false};
 showPreview();
}
function showPreview(){
 const t=pane;const plans=t.plans=t.last?lastPlans:planRequests(t.s,t.text);
 t.index=Math.max(0,Math.min(t.index,plans.length-1));const p=plans[t.index];
 const heads=t.last?'上次请求':'请求预览';
 const roleBtns=plans.map((e,i)=>`<button class="route ${i===t.index?'picked':''}" data-go="choosePlan" data-id="${i}">${esc(short(e.name,20))}</button>`).join('');
 const header=`<div class="row"><span class="hint">${t.last?'会话内最近一次已提交的请求体':p?.pending?'尚未请求向量接口，当前预览不完整':p?.vectors.mode==='remote'?'已联网检索，未向对话模型发送':'当前预览只在本地计算'}</span>${t.inScene&&lastPlans?btn('inspectLast',t.last?'返回预览':'上次请求','link','','clock'):''}</div>
 ${t.last?'':`<label>本轮输入<div class="previewInput"><textarea id="previewText" rows="2" maxlength="16000">${esc(t.text)}</textarea>${btn('recalc','更新','pill gold')}</div></label>`}
 ${t.last?btn('inspectScripts','模板与变量','link'):`<div class="probes">${t.s.wid==='qingqiu'?btn('preSample','关键词示例','probe','0')+btn('preSample','铜铃示例','probe','1'):''}${p?btn('inspectScripts','模板与变量','probe'):''}${p?.pending?btn('vectorPreview','联网检索','probe hot'):''}</div>`}
 ${plans.length>1?'<div class="routeStrip">'+roleBtns+'</div>':''}`;
 if(!p){modal(heads,'code',header+'<p class="tip">指定发言模式需要在输入中加入 @角色名。</p>');return}
 const labels={order:'消息顺序',hit:'世界书',json:'JSON',diff:'请求对照'};
 const tabs=`<div class="tabs">${Object.entries(labels).map(([k,label])=>btn('preTab',label,'tab '+(t.tab===k?'sel':''),k)).join('')}</div>`;
 const summary=`<div class="reqStats"><b>${esc(short(p.name,30))}</b><span>${esc(providers[p.provider].split(' · ')[0])} · ${esc(p.api)} · ${esc(p.model||'待选模型')}</span></div>
 <div class="hint msgCount"><span>身份 ${esc(short(t.s.name,14))}</span><span>${p.rows.length} 条消息</span><span>${p.rows.reduce((n,m)=>n+m.content.length,0).toLocaleString()} 字符</span><span>触发 ${p.matched.active.length} 条</span></div>`;
 let main='';
 if(t.tab==='order'){
 const trace=p.regexLog||[];
 main=p.warnings.length?'<details class="notice"><summary>组装提示 · '+p.warnings.length+' 项</summary>'+p.warnings.map(q=>'<p>'+esc(q)+'</p>').join('')+'</details>':'';
 if(trace.length)main+='<details class="notice"><summary>正则脚本 · 请求处理记录 '+trace.length+' 条</summary>'+tipLines(trace.slice(0,200))+(trace.length>200?'<p>仅显示前 200 条</p>':'')+'</details>';
 main+='<div class="msgList">'+p.rows.map((m,i)=>`<details class="msg"><summary><b>${i+1}</b><em class="who ${m.role}">${m.role}</em><span>${esc(p.sources[i])}</span><small>${m.content.length} 字</small></summary><p>${esc(m.content)}</p></details>`).join('')+'</div>'
 }else if(t.tab==='hit'){
 main=traceBook(p);
 }else if(t.tab==='json'){
 main=`<div class="hint wireInfo">POST　${esc(p.url?DJProvider.endpoint(p.url,p.provider,p.model,p.stream):'…/v1/chat/completions')}<br>Content-Type · application/json　${p.provider==='gemini'?'x-goog-api-key':p.provider==='claude'?'x-api-key · anthropic-version 2023-06-01':'Authorization · Bearer'}（凭证不显示）</div>
 <div class="row"><b class="smallhead">请求正文</b>${btn('proto','协议试算','link',p.provider,'swap')}</div><pre class="raw">${esc(JSON.stringify(p.body,null,2))}</pre>`
 }else{
 main=`<p class="hint">粘贴同一轮的 Tavo 请求体或导入 JSON。仅对比正文和参数，请先移除请求头、密钥和私人信息。</p>
 <textarea rows="5" id="against" autocomplete="off" spellcheck="false" placeholder='{"model":"…","messages":[…]}'></textarea>
 <div class="actionbar">${btn('diffFile','导入 JSON','pill','','import')}${btn('diffNow','逐项对照','pill gold')}</div><section id="result" aria-live="polite"></section>`
 }
 modal(heads,'code',header+summary+tabs+main+`<div class="actionbar">${btn('reqExport','导出请求体','pill','','download')}${t.inScene&&!t.last&&$('say')?btn('toScene','填入对话框','pill gold'):btn('close','完成','pill gold')}</div>`);
 $('dialog').classList.add('wide')
}
function compareRaw(raw){
 const out=$('result');if(!out)return;
 try{const d=DJCompare.diff(raw,pane.plans[pane.index].body);
 out.innerHTML=`<div class="tip">${d.same?'两份请求体字段一致':'共 '+d.total+' 处差异'} · Tavo ${d.expectedCount} 条，本页 ${d.actualCount} 条</div>`+d.differences.map(x=>'<p class="diffLine">'+esc(x)+'</p>').join('')+(d.total>100?'<p class="hint">仅展示前 100 项</p>':'')
 }catch(e){out.textContent=e.message}
 out.scrollIntoView({block:'nearest'})
}
function inspectAct(go,id){
 const t=pane;
 if(t.plans[t.index]?.pending&&['reqExport','diffNow','diffFile'].includes(go))return toast('请先联网检索，或关闭语义向量后再核对完整请求');
 if(!t.last&&['reqExport','diffFile','diffNow'].includes(go)&&$('previewText')&&$('previewText').value.trim()!==t.text)return toast('输入内容已变化，请先点击「更新」再操作');
 if(go==='inspectLast'){t.last=!t.last;t.index=0}
 else if(go==='toScene'){const s=$('say');s.value=$('previewText').value;close();return s.focus()}
 else if(go==='diffNow'){let data;try{data=JSON.parse($('against').value.trim())}catch{return toast('请粘贴有效的请求体 JSON')}return compareRaw(data)}
 else if(go==='diffFile')return pickJSON('request',compareRaw);
 else if(go==='reqExport')return download(t.plans[t.index].body,'渡界_请求体.json');
 else if(go==='preTab')t.tab=id;
 else if(go==='choosePlan')t.index=Number(id);
 if(!t.last&&$('previewText'))t.text=$('previewText').value.trim();
 showPreview()
}

// In a shared response only explicit speaker labels outside a document start
// new messages. Keep fences, scripts and multiline HTML together.
const containsFront=t=>typeof frontHasBlock==='function'&&frontHasBlock(t);
function splitJoint(s,text){
 const names=s.ids.map(id=>char(id)?.name);
 const out=[];
 let fence='',element='',root=0,current=null;
 for(const ln of text.split(/\r?\n/)){
  const speaker=fence||element||root?-1:names.findIndex(n=>n&&(ln.startsWith(n+'：')||ln.startsWith(n+':')));
  const line=speaker<0?ln:ln.slice(names[speaker].length+1).trimStart();
  if(speaker>=0||!current){current={speaker,text:line};out.push(current)}
  else current.text+='\n'+line;
  const f=line.trimStart().match(/^(`{3,}|~{3,})(.*)$/);
  if(fence){
   if(f&&f[1][0]===fence[0]&&f[1].length>=fence.length&&!f[2].trim())fence='';
   continue
  }
  if(!element&&!root&&f){fence=f[1];continue}
  for(const m of line.matchAll(/<(\/?)(html|script|style|textarea|pre|body|div|details|section|main|article|table|form|svg|canvas|iframe|template)\b[^<>]*>/gi)){
   const key=m[2].toLowerCase();
   if(element){if(m[1]&&key===element)element='';continue}
   if(/\/\s*>$/.test(m[0]))continue;
   if(['script','style','textarea','pre','iframe'].includes(key)){if(!m[1])element=key}
   else root=Math.max(0,root+(m[1]?-1:1))
  }
 }
 return out.filter(row=>row.text.trim())
}
function replyLines(s,plan,text){
 if(!text.trim())return [];
 if(plan.key!=='joint')return [{speaker:s.ids.indexOf(plan.key),text:removeActorPrefix(text,plan.name)}];
 if(s.ids.length===1)return [{speaker:0,text:containsFront(text)?removeActorPrefix(text,char(s.ids[0]).name):text}];
 if(containsFront(text))return splitJoint(s,text);
 return text.split(/\n+/).filter(x=>x.trim()).map(line=>{
 const hit=s.ids.findIndex(id=>['：',':'].some(sep=>line.startsWith(char(id).name+sep)));
 return {speaker:hit,text:hit<0?line:line.slice(char(s.ids[hit]).name.length+1).trim()||line}
 })
}
function removeActorPrefix(text,name){
 return name&&(text.startsWith(name+'：')||text.startsWith(name+':'))?text.slice(name.length+1).trimStart():text
}
function wireRows(s,r){
 return r.wire||[{role:'assistant',content:r.lines.map(l=>(l.speaker>=0?char(s.ids[l.speaker]).name+'：':'')+l.text).join('\n')}]
}
function wireActor(s,r,i){
 if(r.initial)return null;
 if(r.actors)return r.actors[i]>=0?char(s.ids[r.actors[i]])||null:null;
 if(r.wire&&r.lines.length===r.wire.length&&(s.mult||r.wire.length>1))return char(s.ids[r.lines[i].speaker])||null;
 return null
}
function wireBody(s,r,i,content){
 const c=wireActor(s,r,i);
 return c?removeActorPrefix(content,c.nickname||c.name):content
}
function wireOutput(s,r,i,text){
 const c=wireActor(s,r,i);
 const name=c?.nickname||c?.name;
 return !name||!text||text.startsWith(name+'：')||text.startsWith(name+':')?text:name+'：'+text
}
function wireLines(s,r,i,text){
 if(!text.trim())return [];
 const c=wireActor(s,r,i);
 if(r.initial)return [{speaker:r.lines[0]?.speaker??-1,text}];
 if(c)return replyLines(s,{key:c.id,name:c.nickname||c.name},text);
 if(!r.wire&&!containsFront(text)&&s.ids.length===1){
  const name=char(s.ids[0]).name;
  return text.split(/\n+/).filter(Boolean).map(t=>t.startsWith(name+'：')?{speaker:0,text:t.slice(name.length+1)}:{speaker:-1,text:t})
 }
 return replyLines(s,{key:'joint'},text)
}
function linesFromWire(s,r,wire){
 return wire.flatMap((m,i)=>wireLines(s,r,i,m.content))
}
function receivedAnswer(s,r,i,input,text,stage,log){
 if(!text||!hasRxRules())return text;
 const c=wireActor(s,r,i);
 const scope=scriptScope(s,c?[c]:s.ids.map(char),input,[{role:'assistant',content:text}]);
 return regexText(text,'assistant',stage,{...scope,depth:0,log})
}
// Only receive and edit rules change the persisted transcript. Keep a separate
// backup out of wire strings and all API messages, including embedded prompts.
function receiveRound(s,r,plans=null){
 if(typeof frontTagRound==='function')r=frontTagRound(s,r);
 if(!hasRxRules())return r;
 const input=receiveInput(s,r.input||'').input,wire=wireRows(s,r);
 let changed=false;
 const adjusted=wire.map((m,i)=>{
   const body=wireBody(s,r,i,m.content);
   const result=receivedAnswer(s,r,i,input,body,'receive',plans?.[i]?.regexLog);
   if(result===body)return m;
   changed=true;
   return {role:'assistant',content:wireOutput(s,r,i,result)}
 });
 if(!changed&&input===r.input)return r;
 const backup={input:r.input,wire};
 return {...r,input,rxBackup:backup,...(changed?{wire:adjusted,lines:linesFromWire(s,r,adjusted)}:{})}
}
function editHistoryMessage(s,roundIndex,wireIndex,role,text,invalidate=true){
 if(!s||!Number.isInteger(roundIndex)||roundIndex<0||!s.history[roundIndex]||typeof text!=='string')throw Error('找不到要修改的消息');
 if(activeJob||failed&&s===playing)throw Error('请先处理未完成的对话');
 const r=s.history[roundIndex],wire=wireRows(s,r).slice();
 let input=r.input;
 if(role==='user'){
  if(!input)throw Error('本幕没有用户消息');
  if(text===input)return text;
  const scope=scriptScope(s,s.ids.map(char),text,wire);
  input=hasRxRules()?regexText(text,'user','edit',{...scope,depth:0}):text;
  if(!input.trim())throw Error('用户消息不能为空')
 }else if(role==='assistant'&&Number.isInteger(wireIndex)&&wire[wireIndex]){
  if(text===wire[wireIndex].content)return text;
  const body=wireBody(s,r,wireIndex,text);
  const result=receivedAnswer(s,r,wireIndex,input,body,'edit');
  wire[wireIndex]={role:'assistant',content:wireOutput(s,r,wireIndex,result)}
 }else throw Error('找不到要修改的角色回复');
 const updated={...r,input,rxBackup:r.rxBackup||{input:r.input,wire:wireRows(s,r)}};
 if(role==='assistant'){updated.lines=linesFromWire(s,r,wire);updated.wire=wire}
 s.history[roundIndex]=updated;
 if(invalidate)compiled=remoteBatch=receivePreview=promptHistoryCache=homeSession=lastPlans=null;
 return role==='user'?input:wire[wireIndex].content
}
async function liveStep(input,retry=false){
 if(activeJob)return;
 const s=playing;
 if(!s?.live||!lib.api.live)return toast('请先在 API 配置中启用连接模型');
 configured(lib.api,s.ids);
 if(!retry&&needRemote(s,input)){
   const ctrl=new AbortController(),temp=activeJob={ctrl,input};drawScene();
   if($('pending'))$('pending').textContent='正在检索世界书…';
   try{await gatherVectors(s,input,ctrl.signal)}catch(e){
    activeJob=null;drawScene();if($('say'))$('say').value=input;
    return toast(e.message||'检索失败，未发起对话请求')
   }finally{if(activeJob===temp)activeJob=null}
   if(ctrl.signal.aborted||s!==playing){drawScene();return}
   drawScene();if($('say'))$('say').value=input;
 }
 let plans=retry?failed?.plans:planRequests(s,input);
 if(retry&&plans&&plans.some(p=>{const cfg=lib.api.profiles[p.index];return !cfg||cfg.url!==p.url||cfg.model!==p.model||(cfg.provider||'openai')!==p.provider||p.index!==(lib.api.multi?(lib.api.map[p.key]??0):lib.api.main)}))return toast('接口分配有变化，请返回编辑后重新发送');
 if(!plans?.length)return toast('请用 @角色名 指定本轮发言者');
 if(plans.some(p=>p.suppressed))return toast('正则脚本清空了本轮输入，未发送');
 if(plans.some(p=>!p.rows.length))return toast('预设未生成有效消息，请检查启用条目');
 if(!chosen().items.some(i=>i.identifier==='chatHistory'&&i.active!==false&&i.enabled&&(!i.triggers?.length||i.triggers.includes('normal'))))return toast('请先在预设中启用聊天历史，以包含你的发言');
 if(!retry&&frontHooks(s,'generate').length){
  const preparing=activeJob={ctrl:new AbortController(),input};drawScene();
  if($('pending'))$('pending').textContent='正在应用插件提示词…';
  try{plans=await Promise.race([pluginPreparePlans(s,plans),new Promise(resolve=>preparing.ctrl.signal.addEventListener('abort',()=>resolve(null),{once:true}))])}
  catch(e){toast(e.message||'插件处理失败');plans=null}
  finally{if(activeJob===preparing)activeJob=null}
  if(!plans||s!==playing||preparing.ctrl.signal.aborted){drawScene();if($('say'))$('say').value=input;return}
 }
 if(!retry)failed=null;
 const job={plans,input,ctrl:new AbortController(),done:retry?failed.done:new Map(),parts:new Map(),errs:new Map()};
 job.stats=new Map(plans.map(p=>[p.key,{name:p.name,stream:p.stream,events:0}]));
 activeJob=job;lastPlans=plans;failed=null;
 drawScene();
 function interim(){rfStream(job,plans)}
 interim();
 const todo=plans.filter(p=>!job.done.has(p.key));
 async function runner(){
 while(todo.length&&!job.ctrl.signal.aborted){
 const p=todo.shift();
 try{
 const res=await DJProvider.request({provider:p.provider,stream:p.stream,model:p.model,url:p.url,key:secrets[p.index]||'',body:p.body,signal:job.ctrl.signal,onDelta:(_,full)=>{rfReceiveDelta(job,p,full);interim()}});
 job.done.set(p.key,frontHooks(s,'generate').length?await pluginFinish(s,p,res):res)
 }catch(e){frontReport(s,p,job.ctrl.signal.aborted);job.errs.set(p.key,e.message)}
 interim()
 }
 }
 await Promise.all(Array.from({length:Math.min(todo.length,4)},()=>runner()));
 if(activeJob!==job||s!==playing)return;
 activeJob=null;
 if(job.done.size!==plans.length){
 failed=job;drawScene();return
 }
 const state={...(s.history.at(-1)?.state||{})},wire=[],lines=[],actors=[];
 for(const p of plans){
 const answer=job.done.get(p.key).text;
 actors.push(p.key==='joint'?-1:s.ids.indexOf(p.key));
 state[p.key]=p.state;wire.push({role:'assistant',content:p.key==='joint'||answer.startsWith(p.name+'：')||answer.startsWith(p.name+':')?answer:p.name+'：'+answer});
 lines.push(...replyLines(s,p,answer))
 }
 lib.globals=mergeGlobals(lib.globals||{},plans);
 s.history.push(receiveRound(s,{input,lines,choices:[],state,wire,actors},plans));
 saveRound();drawScene();if(typeof frontEvent==='function')frontEvent('message',s)
}


function saveRound(hand=false){
 const data={...playing,history:playing.history.slice(),date:Date.now(),id:hand?uid():'auto'};
 lib.auto={...data,id:'auto'};if(hand)lib.slots.unshift(data);const ok=persist();
 if(hand)toast(ok?'已保存至旅途存档':'浏览器存储受限，仅本页可读档')
}
function boot(guests=[]){
 if(!team().length){toast('请先选择登场角色');return nav('cast')}
 close();clearTimeout(openingTimer);
 if(lib.api.live)configured(lib.api,lib.team);
 playing=lib.api.live?initialPreview():session();homeSession=null;lastPlans=null;failed=null;if(guests.length){playing.guests=guests;playing.ids.push(...guests.map(v=>v.id));compiled=null;}
 $('app').hidden=true;$('loading').hidden=false;$('scene').hidden=true;body.classList.remove('sub');
 $('loading').innerHTML=`<div class="orbit">${ic('sigil')}</div><h2>${esc(world().name)}</h2><div class="track"><i id="progress"></i></div><p role="status" id="stage">翻开世界书</p>${btn('skip','跳过','link')}`;
 const stages=['翻开世界书','唤醒 '+playing.ids.length+' 位角色',lib.api.live?'载入「'+chosen().name+'」':'载入试演剧本','穿越在即'];
 let idx=0;
 function step(){
 if(idx>=stages.length){enter();return}
 $('stage').textContent=stages[idx];$('progress').style.width=[17,43,74,100][idx++]+'%';openingTimer=setTimeout(step,lib.prefs.fx?190:35)
 }
 step()
}
function next(input=''){
 if(playing.live)return liveStep(input);
 const w=world(playing.wid),party=playing.ids.map(char),history=playing.history;
 const preset=w.id==='qingqiu'&&['c0','c1','c2'].every(id=>playing.ids.includes(id))&&party.length===3;
 const result=preset?DujieStory.run(w.id,history,input):altScript(w,party,history,input);
 if(preset)for(const line of result.lines)if(line.speaker>=0)line.speaker=playing.ids.indexOf('c'+line.speaker);
 history.push(receiveRound(playing,{input,...result}));saveRound();drawScene();if(typeof frontEvent==='function')frontEvent('message',playing);
}

function enter(restored=false){
 clearTimeout(openingTimer);$('loading').hidden=true;$('app').hidden=true;$('scene').hidden=false;
 body.classList.remove('sub');body.classList.add('play');$('sky').style.backgroundImage=art(world(playing.wid));
 if(restored){lastPlans=null;failed=null;return drawScene()}
 if(!playing.live)return next();
 if(!playing.history.length&&lib.api.first.trim()){
 drawScene();return liveStep(lib.api.first.trim()).catch(e=>{toast(e.message);if($('say'))$('say').value=lib.api.first.trim()})
 }
 const first=playing.history[0];if(first?.initialGlobals&&!first.globalsApplied){lib.globals=first.initialGlobals;first.globalsApplied=true}
 saveRound();drawScene();
}

// Persisted receive/edit results are independent of display-only formatting.
function scriptDisplay(s,text,role,depth=0,names,scope){
 if(!text||!hasRxRules())return text;
 scope=scope||scriptScope(s,s.ids.map(char),role==='user'?text:s.history.at(-1)?.input);
 return regexText(text,role,'display',{...scope,char:names||scope.char,depth});
}
function sceneTurn(s,r,offset=0,budget=scriptBudget()){
 if(!r)return r;
 // Old snapshots may have split fenced markup into lines. Their wire copy
 // is still intact, so reassemble it for presentation when appropriate.
 const hasDocument=r.wire?.some(m=>containsFront(m.content)||rfStoryEnvelope(m.content));
 const hidden=Object.values(r.frontRows||{}).some(m=>m.hidden);
 if(!hasRxRules()&&!hasDocument&&!hidden)return r;
 const wire=wireRows(s,r),scope={...scriptScope(s,s.ids.map(char),r.input,wire),budget};
 const input=r.frontRows?.[-1]?.hidden?'':scriptDisplay(s,r.input,'user',offset+wire.length,null,scope);
 const lines=wire.flatMap((m,i)=>{
  if(r.frontRows?.[i]?.hidden)return [];
  const depth=offset+wire.length-i-1,who=wireActor(s,r,i);
  const actorScope=who?{...scriptScope(s,[who],r.input,wire),budget}:scope;
  const body=wireBody(s,r,i,m.content);
  const content=scriptDisplay(s,body,'assistant',depth,who?.nickname||who?.name,actorScope);
  if(!content.trim())return [];
  if(rfStoryEnvelope(content)){
   const speaker=who?s.ids.indexOf(who.id):r.initial?r.lines[0]?.speaker??-1:s.ids.length===1?0:-1;
   return [{text:content,speaker,wireIndex:i,depth}]
  }
  if(containsFront(content)){
   return wireLines(s,r,i,content).map(l=>({...l,wireIndex:i,depth}))
  }
  if(content===body&&wire.length===1)return r.lines;
  if(content!==body&&rxUsesLayout(content)){
    const matches=s.ids.map(char).find(c=>c&&[c.name+'：',c.name+':'].some(t=>content.startsWith(t)));
    const speaker=who||matches;
    const prefix=speaker&&[speaker.name+'：',speaker.name+':'].find(t=>content.startsWith(t));
    return [{speaker:speaker?s.ids.indexOf(speaker.id):r.initial?r.lines[0]?.speaker??-1:-1,text:prefix?content.slice(prefix.length):content,layout:true}]
  }
  return wireLines(s,r,i,content).map(l=>({...l,wireIndex:i,depth}))
 });
 return {...r,input,lines,inputLayout:input!==r.input&&rxUsesLayout(input)};
}
function renderFrame(text,s,roundIndex,stage,speaker,depth,index,view,wireIndex=0){
 if(!text||typeof frontMarkup!=='function')return '';
 try{
  return frontMarkup(text,{s,roundIndex,stage,speaker,depth,index,view,wireIndex})||''
 }catch{return ''}
}
function mountFrames(root){
 if(typeof frontMount==='function')frontMount(root)
}
function log(end=playing.history.length){
 const n=playing.history.length;
 end=Math.min(n,end);const start=Math.max(0,end-10);
 const pages=(start?btn('rfLog','更早十轮','link',start,'up'):'')+(end<n?btn('rfLog','后续十轮','link',Math.min(n,end+10),'down'):'');
 const summary=rfShown(playing,start,end).map(({r,idx:i,offset:at})=>{
  const count=r.wire?.length??1;
  const edit=!failed&&!activeJob&&i===n-1?btn('histEdit','编辑本幕','link',i,'edit'):'';
  const user=r.input?renderFrame(r.input,playing,i,'user',-1,at+count,0,'log',-1)||(r.inputLayout?rxLayout(r.input):esc(r.input)):'';
  const lines=r.lines.map((l,j)=>{
   const body=renderFrame(l.text,playing,i,'assistant',l.speaker,l.depth??Math.max(at,at+count-j-1),j,'log',l.wireIndex??Math.min(count-1,j))||(l.layout?rxLayout(l.text):esc(l.text));
   return '<div>'+(l.speaker<0?'':'<b>'+esc(char(playing.ids[l.speaker]).name)+'　</b>')+body+'</div>'
  }).join('');
  const original=r.rxBackup?`<details class="notice"><summary>查看处理前原文</summary><p style="white-space:pre-wrap">${esc([r.rxBackup.input,...r.rxBackup.wire.map(m=>m.content)].filter(Boolean).join('\n\n'))}</p></details>`:'';
  const src=playing.history[i],masked=Object.keys(src.frontRows||{}).filter(j=>src.frontRows[j].hidden);
  const hidden=masked.length?'<details class="notice"><summary>隐藏消息 · 不发送给模型</summary><p style="white-space:pre-wrap">'+esc(masked.map(j=>j==='-1'?src.input:wireRows(playing,src)[j]?.content).join('\n\n'))+'</p></details>':'';
  return `<div class="logblock"><div class="row"><div class="smallhead">第 ${i+1} 幕</div>${edit}</div>${user?'<div class="muted">'+esc(playing.name)+'　'+user+'</div>':''}${lines}${hidden}${original}</div>`
 }).join('');
 modal('聊天记录','book',`<div class="row"><p class="hint">${playing.live?'已连接模型 · '+esc(chosen().name):'本地剧本试演 · 未联网'}</p>${btn('frontHub','前端与插件','link','','code')}</div>${pages}${summary}${pages}${end===n&&playing.history.length>1&&!failed?btn('undo','回到上一幕','pill','','clock'):''}`);
 mountFrames($('dialog'));$('dialog').scrollTop=$('dialog').scrollHeight
}
function historyEditAct(go,id){
 if(!playing||activeJob||failed)return;
 if(go==='histBack')return log();
 const i=Number(id),s=playing,r=s.history[i];
 if(!r||i!==s.history.length-1)return toast('目前只能手动修改最后一幕');
 const wire=wireRows(s,r),origin=r.rxBackup;
 if(go==='histEdit'){
  const box=(label,inputId,text)=>`<label>${esc(label)}<textarea rows="${inputId==='histInput'?2:6}" id="${inputId}" spellcheck="false">${'\n'+esc(text)}</textarea></label>`;
  const names=wire.map((m,j)=>wireActor(s,r,j)?.name||'回复'+(wire.length>1?' '+(j+1):''));
  modal('编辑第 '+(i+1)+' 幕','edit',`<p class="hint">只处理修改过的消息。启用「接收与编辑」的规则会在保存时运行。后续对话使用修改后的内容。</p>
  ${r.input?box(s.name,'histInput',r.input):''}
  ${wire.map((m,j)=>box(names[j],'histAnswer'+j,m.content)).join('')}
  ${origin?btn('histReset','恢复处理前原文','link',i,'clock'):''}
  <div class="actionbar">${btn('histBack','取消')+btn('histSave','保存修改','pill gold',i)}</div>`);
  return
 }
 if(go==='histReset'&&origin){
  s.history[i]={...r,input:origin.input,wire:origin.wire,lines:linesFromWire(s,r,origin.wire)};
  delete s.history[i].rxBackup;
  compiled=remoteBatch=receivePreview=promptHistoryCache=homeSession=lastPlans=null
 }else if(go==='histSave'){
  // Commit all edits atomically. A later invalid field leaves the original intact.
  const next={...s,history:s.history.slice()};
  if(r.input)editHistoryMessage(next,i,-1,'user',$('histInput').value);
  for(let j=0;j<wire.length;j++)editHistoryMessage(next,i,j,'assistant',$('histAnswer'+j).value);
  s.history[i]=next.history[i]
 }else return;
 const pending=$('say')?.value||'';
 close();saveRound();drawScene();
 if($('say'))$('say').value=pending;
 if(typeof frontEvent==='function')frontEvent('message',s)
}


// 预设和世界书共用的条目管理器。导入的标识、正文、模板始终作为文字处理。
const edState={book:null,query:'',filter:'all',pg:0,resource:null,size:40};
const edRoles={system:'系统',user:'用户',assistant:'助手'};
const edMarks={worldInfoBefore:'角色前世界书',personaDescription:'用户身份',charDescription:'角色描述',charPersonality:'角色性格',scenario:'场景设定',worldInfoAfter:'角色后世界书',dialogueExamples:'示例对话',chatHistory:'聊天历史'};
const edPositions={before:'角色描述前',after:'角色描述后',exampleBefore:'示例之前',exampleAfter:'示例之后',depth:'聊天深度',noteBefore:'作者注释前',noteAfter:'作者注释后'};
const edTemplates={persona:'用户身份',description:'角色描述',personality:'角色性格',scenario:'场景设定',lorebook:'世界书包装',exampleMessageStart:'示例开头',chatStart:'新聊天',groupChatStart:'新群聊',groupNudge:'群聊指定发言',continueNudge:'续写',impersonation:'代用户发言'};
const edOpts=(entries,value)=>Object.entries(entries).map(([v,s])=>`<option value="${esc(v)}" ${String(value)===v?'selected':''}>${esc(s)}</option>`).join('');
const edSelect=(key,title,options,value)=>`<label>${title}<select id="ej-${key}">${edOpts(options,value)}</select></label>`;
const edNote=(key,title,value,n=3,placeholder='')=>`<label>${title}<textarea id="ej-${key}" rows="${n}" spellcheck="false" placeholder="${esc(placeholder)}">${'\n'+esc(value)}</textarea></label>`;
const edText=(key,title,value,placeholder='')=>`<label>${title}<input id="ej-${key}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off"></label>`;
const edNumber=(key,title,value,min=0,max='',step=1,placeholder='')=>`<label>${title}<input id="ej-${key}" value="${esc(value)}" type="number" min="${min}" max="${max}" step="${step}" placeholder="${esc(placeholder)}"></label>`;
const edButton=(go,id,icon,title,off=false)=>`<button type="button" class="ej-small" data-go="${go}" data-id="${esc(id)}" aria-label="${esc(title)}" title="${esc(title)}" ${off?'disabled':''}>${ic(icon)}</button>`;
const edSwitch=(go,id,label,on)=>`<button type="button" class="slide" data-go="${go}" data-id="${esc(id)}" aria-label="${esc(label)}" aria-pressed="${!!on}"></button>`;
const edFlag=(key,title,value)=>`<div class="row ej-flag"><span>${title}</span>${edSwitch('edFlag',key,title,value)}</div>`;
const edVal=key=>$('ej-'+key)?.value??'';
const edBool=key=>$('dialog').querySelector('[data-go="edFlag"][data-id="'+key+'"]')?.getAttribute('aria-pressed')==='true';
const edNum=(key,fallback=0)=>edVal(key).trim()===''?fallback:Number(edVal(key));
const edBar=(op,title,id='')=>`<div class="actionbar">${btn('close','取消')}${btn(op,title,'pill gold',id)}</div>`;
function edData(){
 const B=current==='books',pool=B?lib.books:lib.presets,doc=pool.find(d=>d.id===(B?edState.book:lib.preset))||pool[0];
 return {B,pool,doc,list:(B?doc?.entries:doc?.items)||[],noun:B?'世界书':'预设',api:B?DJLore:DJPreset};
}
function edClear(){Object.assign(edState,{query:'',filter:'all',pg:0})}
function edCommit(message='',reset=false){
 if(reset)edClear();
 const stored=persist();nav(current,!reset);
 if(stored===false)toast('存储受限，本次修改仅在此页生效');else if(message)toast(message)
}
function edScope(book){
 const s=book.scope||'global';
 if(s.startsWith('u:'))return '用户 · '+(personaList().find(x=>x.id===s.slice(2))?.name||'已移除')+(lib.identity===s.slice(2)?'':'（未选用）');if(s==='global')return '所有世界与角色';
 const target=s.slice(2),w=s.startsWith('w:'),item=(w?worlds():roster()).find(c=>c.id===target);
 return (w?'世界 · ':'角色 · ')+(item?.name||'未找到')+((w?world().id===target:team().some(c=>c.id===target))?'':w?'（非当前世界）':'（未登场）');
}
function edIsOn(e){return e.enabled!==false&&e.active!==false}
function edStrategy(e){
 return e.strategy==='constant'?'constant':(e.vectorized||e.strategy==='vectorized')?'vectorized':'keyword';
}
function edHasEJS(e){
 return !e.marker&&[e.content,...(e.keywords||[]),...(e.secondaryKeywords||[])].some(x=>typeof x==='string'&&x.includes('<%'));
}
function edFiltered(list){
 const q=edState.query.trim().toLowerCase(),f=edState.filter,result=[];
 const names=current==='books'?new Map((edData().doc?.folders||[]).map(g=>[g.id,g.name])):null;
 for(let i=0;i<list.length;i++){
  const e=list[i];
  if(f==='on'&&!edIsOn(e)||f==='off'&&edIsOn(e)||f==='marker'&&!e.marker||f==='depth'&&e.position!=='depth'||f==='archived'&&e.active!==false)continue;
  if(f==='ejs'&&!edHasEJS(e)||['keyword','constant','vectorized'].includes(f)&&edStrategy(e)!==f)continue;
  if(q&&![e.name,e.identifier,e.content,e.group,names?.get(e.folderId),...(e.keywords||[]),...(e.secondaryKeywords||[])].some(s=>String(s??'').toLowerCase().includes(q)))continue;
  result.push(i);
 }
 return result;
}
function edRows(){
 const {B,doc,list}=edData();
 if(!doc)return '';
 const indices=edFiltered(list),count=indices.length,n=edState.size;
 const folders=new Map((doc.folders||[]).map(g=>[g.id,g]));
 edState.pg=Math.min(Math.max(0,edState.pg),Math.max(0,Math.ceil(count/n)-1));
 const first=edState.pg*n;
 const row=i=>{
  const r=list[i],on=edIsOn(r);
  const method=r.position==='depth'?'深度 '+r.depth:B?edPositions[r.position]:'相对位置';
  const strategy=B?edStrategy(r):'';
  const info=B?[strategy==='constant'?'常驻':strategy==='vectorized'?(r.keywords.length?'向量或关键词':'向量检索'):'关键词',method,strategy!=='constant'&&r.keywords.length?r.keywords.join('、'):'顺序 '+r.order]:
    [r.active===false?'已归档':'',r.marker?'占位标记':edRoles[r.role],r.marker?(edMarks[r.identifier]||r.identifier):method];
  if(B&&r.group)info.unshift('互斥 · '+r.group);
  if(B&&edState.flat&&folders.has(r.folderId))info.unshift(folders.get(r.folderId).name);
  if(edHasEJS(r))info.unshift('EJS');
  return `<div class="ej-row ${on?'':'ej-disabled'}">
   <button data-go="edEntry" data-id="${i}" class="ej-entry" aria-label="编辑${esc(r.name)}">
    <span class="ej-index">${String(i+1).padStart(2,'0')}</span>
    <span class="ej-desc"><b>${esc(r.name)}</b><small>${esc(info.filter(Boolean).join(' · ').slice(0,220))}</small></span>
   </button>
   ${B?'':`<div class="ej-move">${edButton('edUp',i,'up','上移 '+r.name,i===0)}${edButton('edDown',i,'down','下移 '+r.name,i===list.length-1)}</div>`}
   ${edSwitch('edToggle',i,r.name,on)}
  </div>`;
 };
 if(B&&folders.size&&!edState.flat)return grRows(doc,indices,row);
 const rows=indices.slice(first,first+n).map(row).join('');
 return `<div class="ej-meta"><span>${count===list.length?'共 '+count+' 条':'找到 '+count+' / '+list.length+' 条'} · 启用 ${list.filter(edIsOn).length} 条</span>${btn('edEntry','添加条目','link','-1','plus')}</div>`+
 (rows||`<div class="ej-empty">${list.length?'没有符合条件的条目':'还没有条目'}${list.length?btn('edReset','清除筛选','link'):btn('edEntry','创建第一条','link','-1')}</div>`)+
 (count>n?`<div class="ej-pager">${edButton('edPage',-1,'back','上一页',!first)}<span>${edState.pg+1} / ${Math.ceil(count/n)}</span>${edButton('edPage',1,'next','下一页',first+n>=count)}</div>`:'');
}
function edRefresh(){if($('ej-rows'))$('ej-rows').innerHTML=edRows()}
function editorPage(){
 const {B,pool,doc,list,noun}=edData();
 if(edState.resource!==doc?.id){edClear();edState.resource=doc?.id;edState.flat=false;edState.grPages={};edState.unfiledCollapsed=false}
 const tools=`<div class="ej-actions">${btn('edNew','新建','pill','','plus')}${btn('edImport','导入','pill gold','','import')}</div>`;
 const head=`<div class="row pageHead"><div><h2>${noun}</h2><p class="muted">${B?'按世界和角色绑定设定，支持关键词与向量检索。':'每次请求按下方顺序组装消息。'}</p></div>${tools}</div>`;
 const controls=(B?btn('edScan','扫描设置','link','','tune')+btn('vector','向量检索','link','','api'):btn('edParams','模型参数','link','','tune')+btn('edBasic','基础格式','link','','list'))+btn('ejs','EJS 模板','link','','code')+btn('regex','正则脚本','link','','edit');
 if(!doc)return `<section class="ej">${head}<div class="ej-tools ej-tools-empty">${controls}</div><div class="ej-empty">尚无${noun}。可导入 Tavo JSON 或新建。</div></section>`;
 const values=B?grBooks(pool,doc):pool.map((v,i)=>`<option value="${i}" ${v===doc?'selected':''}>${esc(v.name)}</option>`).join('');
 const filters={all:'全部条目',on:'已启用',off:'已停用',...(B?{constant:'常驻',keyword:'关键词',vectorized:'向量检索'}:{marker:'占位标记',archived:'已归档'}),ejs:'EJS 模板',depth:'按深度'};
 const selector=`<div class="ej-selector"><span>${B?'当前书目':'使用预设'}</span><select id="ej-resource" aria-label="${B?'选择世界书':'选择预设'}">${values}</select>${B?edSwitch('edBookOn','',doc.name+' 整本启用',doc.enabled):''}${edButton('edManage','','edit',B?'书名与绑定范围':'重命名与管理')}</div>`;
 return `<section class="ej">${head}${selector}
 ${B?`<div class="ej-bind">${btn('edManage',edScope(doc),'link','','pin')}<span>已开启 ${pool.filter(x=>x.enabled&&!grShelfMuted(x)).length} / ${pool.length} 本</span></div>`:''}
 <div class="ej-tools">${controls}${btn('edExport','导出','link','','download')}${btn('preview','请求预览','link','','eye')}</div>
 ${doc.warnings?.length?`<details class="ej-warn"><summary>导入提示 · ${doc.warnings.length} 项</summary>${doc.warnings.map(w=>'<p>'+esc(w)+'</p>').join('')}</details>`:''}
 <div class="ej-search"><label>${ic('search')}<input type="search" autocomplete="off" id="ej-search" aria-label="检索条目" placeholder="搜索名称、正文${B?'、关键词':''}" value="${esc(edState.query)}"></label><select id="ej-filter" aria-label="筛选条目">${edOpts(filters,edState.filter)}</select></div>
 ${B?grBar(doc):''}
 <div id="ej-rows">${edRows()}</div></section>`;
}
function edUpdateMode(){
 if($('ej-keyFields'))$('ej-keyFields').hidden=edVal('strategy')==='constant';
 if($('ej-vectorHint'))$('ej-vectorHint').hidden=edVal('strategy')!=='vectorized';
 if($('ej-depthBox'))$('ej-depthBox').hidden=edVal('position')!=='depth';
 if($('ej-custom'))$('ej-custom').hidden=!!edVal('newtype');
}
document.addEventListener('input',e=>{
 if(e.target.id==='ej-search'){edState.query=e.target.value;edState.pg=0;edState.grPages={};edRefresh()}
 if(e.target.id==='ej-gr-search'&&grDraft){grDraft.filter=e.target.value;grDraft.pg=0;grListRefresh()}
});
document.addEventListener('change',e=>{
 const t=e.target;
 if(t.id==='ej-filter'){edState.filter=t.value;edState.pg=0;edState.grPages={};edRefresh()}
 if(t.id==='ej-resource'){
  const {B,pool}=edData(),doc=pool[+t.value];if(!doc)return;
  if(B){edState.book=doc.id;nav(current)}
  else{lib.preset=doc.id;edCommit('已切换预设',true)}
 }
 if(['ej-position','ej-strategy','ej-newtype'].includes(t.id))edUpdateMode()
});
function edManage(create=false){
 const {B,doc,noun}=edData(),item=create?{}:doc;
 let more='';
 if(B){
  const scopes={global:'所有世界与角色'};personaList().forEach(u=>scopes['u:'+u.id]='用户 · '+u.name);
  worlds().forEach(w=>scopes['w:'+w.id]='世界 · '+w.name);
  roster().forEach(c=>scopes['c:'+c.id]='角色 · '+c.name);
  const s=item.scope||'w:'+world().id;if(!Object.hasOwn(scopes,s))scopes[s]='原绑定已失效';
  more=edSelect('scope','绑定范围',scopes,s)+grSelect('shelf',item.shelfId)+edFlag('enabled','启用这本世界书',item.enabled!==false)+edNumber('bookScan','本书扫描消息数',item.scanDepth,0,1000,1,'继承全局设置')+edFlag('bookRecursive','本书递归匹配',item.recursive);
 }
 modal((create?'新建':'管理')+noun,B?'book':'list',edText('docname',noun+'名称',item.name,'输入名称')+more+
 (!B&&create?'<p class="hint">新预设包含用户身份、角色设定、世界书、示例对话和聊天历史标记。</p>':'')+
 edBar('edSaveDoc',create?'创建并选用':'保存',create?'new':'edit')+
 (create?'':`<div class="row">${btn('edDuplicate','复制'+noun,'link','','copy')}${btn('edRemove','删除'+noun,'link ej-danger','doc','trash')}</div>`))
}
function edSaveDoc(create){
 const {B,doc,pool,noun}=edData(),name=edVal('docname').trim();
 if(!name)return toast('请填写'+noun+'名称');
 let d=doc;
 if(create){
  if(B)d=DJLore.parse({name,entries:[]});
  else d=DJPreset.parse({name,entries:[{identifier:'main',name:'主提示词',type:'builtin',content:'扮演{{char}}，根据人物设定和眼前情境接续故事。把{{user}}的行动、决定与对白留给本人。'},...Object.entries(edMarks).map(([identifier,name])=>({identifier,name,type:'marker'}))]});
 }
 d.name=name;
 if(B)Object.assign(d,{scope:edVal('scope'),enabled:edBool('enabled'),scanDepth:edNum('bookScan',null),recursive:edBool('bookRecursive')});
 if(B)grAssign(d,'shelf',edVal('gr-shelf'));
 if(create){pool.unshift(d);if(B)edState.book=d.id;else lib.preset=d.id}
 edCommit(create?'已创建'+noun:'已保存',create)
}
function edScan(){
 modal('世界书扫描','tune',edNumber('scan','默认扫描消息数',lib.scan,0,1000)+edNumber('budget','注入字数上限',lib.budget,0,'',1,'0 表示不限制')+
 edFlag('recursive','全局递归匹配',lib.recursive)+edFlag('reverse','从下往上计算世界书变量',lib.reverse)+'<p class="hint">反向计算只影响变量求值，条目的输出顺序不变。</p>'+
 '<p class="hint">条目单独指定的扫描数优先，其次采用本书设置。递归匹配会让已命中的内容继续触发其他条目。字数上限填 0 表示不限制。</p>'+edBar('edSaveScan','保存'))
}
const edParams=[
 ['temperature','温度',0,'','any'],['top_p','Top P',0,1,'any'],['top_k','Top K',1],['min_p','Min P',0,1,'any'],
 ['frequency_penalty','频率惩罚','','','any'],['presence_penalty','存在惩罚','','','any'],['repetition_penalty','重复惩罚',0,'','any'],['seed','随机种子',''],
 ['max_tokens','max_tokens',1],['max_completion_tokens','max_completion_tokens',1]
];
function edSampling(d){
 modal('模型参数','tune','<p class="hint">留空的参数不随请求发送。两种输出长度参数最多填写一项。</p><div class="grid2 ej-fields">'+
 edParams.map(([k,title,min,max,step])=>edNumber(k,title,d.params[k],min,max,step,'默认')).join('')+'</div>'+
 edNote('stop','停止序列（JSON 字符串或字符串数组）',d.params.stop?JSON.stringify(d.params.stop):'',2,'["<END>"]')+edFlag('squash','合并相邻系统消息',d.squash)+edBar('edSaveParams','保存'))
}
function edSaveParams(d){
 const next={...d.params};
 for(const [key] of edParams){
  if(edVal(key)==='')delete next[key];else next[key]=edNum(key)
 }
 if(next.max_tokens&&next.max_completion_tokens)return toast('请只保留一种输出长度参数');
 if(edVal('stop').trim()){
  try{
   const v=JSON.parse(edVal('stop'));
   if(!(typeof v==='string'&&v||Array.isArray(v)&&v.length&&v.every(x=>typeof x==='string'&&x.length)))throw Error();
   next.stop=v
  }catch{return toast('请使用 JSON 字符串或非空字符串数组')}
 }else delete next.stop;
 d.params=next;d.squash=edBool('squash');edCommit('已保存模型参数')
}


const edSnippets=[
 ['角色名','<%- charName %>'],['用户名','<%- userName %>'],
 ['读变量','<%- getvar("地点", "渡口") %>'],
 ['条件','<% if (getvar("初遇", true)) { %>','<% } %>']
];
function edBody(text){
 return '<div class="ej-body">'+edNote('body','正文',text,6,'支持 {{user}}、{{char}} 和 EJS 模板')+
  '<details class="ej-snippets"><summary>'+ic('code')+'插入 EJS 片段</summary><div>'+
  edSnippets.map(([label],n)=>btn('edInsert',label,'ej-snippet',n)).join('')+
  '</div><p class="hint">在光标处插入。选中文字后点「条件」可包裹原文。启用模板时先处理 EJS，再展开 {{char}} 等宏。</p></details></div>';
}
function edInsert(n){
 const field=$('ej-body'),part=edSnippets[n];
 if(!field||!part)return;
 const start=field.selectionStart,end=field.selectionEnd;
 const middle=part[2]?(field.value.slice(start,end)||'在这里填写内容'):'';
 const text=part[1]+middle+(part[2]||'');
 field.focus({preventScroll:true});
 field.setRangeText(text,start,end,'end');
 if(middle)field.setSelectionRange(start+part[1].length,start+part[1].length+middle.length);
}
function edEntry(i,folderId){
 const {B,list}=edData(),create=i<0;
 const d=create?(B?DJLore.parse({entries:[{strategy:'keyword'}]}).entries[0]:DJPreset.parse({entries:[{identifier:uid(),type:'custom'}]}).items[0]):list[i];
 if(!d)return;
 const head=edText('name','条目名称',create?'':d.name,'输入条目名称');
 const content=edBody(d.content);
 const role=edSelect('role','消息角色',{system:'系统 · system',user:'用户 · user',assistant:'助手 · assistant'},d.role);
 const depth=edNumber('depth','深度',d.depth);
 const order=edNumber('order','注入顺序',d.order,-1000000000,1000000000);
 let form='';
 if(B){
  form=head+grSelect('entry',folderId||d.folderId)+edSelect('strategy','触发方式',{keyword:'关键词触发',constant:'常驻',vectorized:'向量检索'},edStrategy(d))+
   `<div class="stack" id="ej-keyFields"><p id="ej-vectorHint" class="hint" hidden>主关键词可以留空。填写后，向量或关键词命中均可触发。请在世界书的「向量检索」中配置检索方式。</p>${edNote('keys','主关键词',d.keywords.join('\n'),2,'逗号或换行分隔，模板每行一个')}
   <details class="ej-details" ${d.secondaryKeywords.length?'open':''}><summary>次级条件与匹配方式</summary><div class="stack">
    ${edNote('secondary','次级关键词',d.secondaryKeywords.join('\n'),2,'可用逗号或换行分隔')}
    ${edSelect('logic','主关键词命中后',{0:'至少匹配一个次级词',3:'匹配全部次级词',1:'次级词不全匹配',2:'不匹配任何次级词',4:'忽略次级词'},d.logic)}
    ${edFlag('case','区分大小写',d.caseSensitive)}${edFlag('whole','全词匹配',d.wholeWords)}${edFlag('regex','按正则表达式匹配',d.useRegex)}
    ${edNumber('entryScan','扫描消息数',d.scanDepth,0,1000,1,'继承世界书设置')}
   </div></details></div>`+content+
   `<div class="grid2">${edSelect('position','插入位置',edPositions,d.position)}${order}</div>
   <div class="grid2"><div id="ej-depthBox">${depth}</div>${role}</div>
   <details class="ej-details"><summary>概率、时效与递归</summary><div class="stack">
   <div class="grid2">${edNumber('chance','触发概率（%）',d.probability,0,100)}${edNumber('sticky','持续消息数',d.sticky)}${edNumber('delay','延迟消息数',d.delay)}${edNumber('cooldown','冷却消息数',d.cooldown)}</div>
   ${edFlag('ignore','不计入字数上限',d.ignoreBudget)}${edFlag('exclude','不接受其他条目触发',d.excludeRecursion)}${edFlag('prevent','不触发其他条目',d.preventRecursion)}
   ${edNumber('later','延迟递归层数',d.delayUntilRecursion,0,100)}
   ${edText('group','互斥组',d.group,'同组条目只选一条')}${edNumber('weight','组内权重',d.groupWeight,0,100000)}${edFlag('override','组内按顺序优先',d.groupOverride)}
   </div></details>`;
 }else{
  const extras=Object.fromEntries(Object.entries(edMarks).filter(([key])=>!list.some(x=>x.identifier===key)));
  const override=['main','jailbreak'].includes(d.identifier)?edFlag('forbid','禁止角色卡覆盖本条',d.forbidOverrides):'';
  const triggers=d.triggers?.length?edText('triggers','触发动作（逗号分隔，留空为全部）',d.triggers.join(', ')):'';
  const intro=create&&Object.keys(extras).length?edSelect('newtype','条目类型',{'':'自定义提示词',...extras},''):'';
  const placement=edNumber('rank','列表位置',create?list.length+1:i+1,1,list.length+(create?1:0));
  form=intro+(d.marker?head+`<p class="hint">发送时在这里插入「${esc(edMarks[d.identifier]||d.identifier)}」。内容由本次角色、世界书与对话决定。</p>`:
   `<div class="stack" id="ej-custom">${head}${content}
   <div class="grid2">${role}${edSelect('position','注入方式',{relative:'按列表顺序',depth:'指定聊天深度'},d.position)}</div>
   <div id="ej-depthBox" class="stack"><div class="grid2">${depth}${order}</div><p class="hint">0 插在最新消息之后，1 插在最新消息之前。</p></div>
   ${override}${triggers}${!create?'<p class="hint">标识　'+esc(d.identifier)+'</p>':''}
   </div>`)+placement;
 }
 const archive=B?'':edFlag('archived','仅归档，不加入请求顺序',d.active===false);
 modal(create?'添加条目':'编辑条目',B?'book':'edit',form+edFlag('enabled','启用条目',edIsOn(d))+archive+edBar('edSaveEntry',create?'添加':'保存修改',i)+(!create?btn('edRemove','删除条目','link ej-danger',i,'trash'):''));
 edUpdateMode();
}
function edReadKeys(key,old){
 const s=edVal(key);
 if(s===old.join('\n'))return old;
 return [...new Set(s.split(/\r?\n/).flatMap(line=>line.includes('<%')||line.includes('{{')||/^\/.+\/[a-z]*$/i.test(line.trim())?[line]:line.split(/[,，]/)).map(x=>x.trim()).filter(Boolean))];
}
function edSaveEntry(i){
 const {B,list}=edData(),create=i<0;
 const marker=create&&!B?edVal('newtype'):'';
 const name=marker?edMarks[marker]:edVal('name').trim();
 if(!name)return toast('请填写条目名称');
 const enabled=edBool('enabled');
 let e=create?(B?DJLore.parse({entries:[{strategy:'keyword'}]}).entries[0]:DJPreset.parse({entries:[{identifier:marker||uid(),type:marker?'marker':'custom'}]}).items[0]):{...list[i]};
 if(!e)return;
 Object.assign(e,{name,enabled});
 if(!e.marker){
  if(e.content.replace(/\r\n?/g,'\n')!==edVal('body'))e.content=edVal('body');
  e.position=edVal('position');e.role=edVal('role');e.order=edNum('order',100);e.depth=edNum('depth',4);
 }
 if(B){
  Object.assign(e,{strategy:edVal('strategy')==='constant'?'constant':'keyword',vectorized:edVal('strategy')==='vectorized',useRegex:edBool('regex'),keywords:edReadKeys('keys',e.keywords),secondaryKeywords:edReadKeys('secondary',e.secondaryKeywords),logic:edNum('logic'),
   scanDepth:edNum('entryScan',null),caseSensitive:edBool('case'),wholeWords:edBool('whole'),probability:edNum('chance',100),sticky:edNum('sticky'),delay:edNum('delay'),cooldown:edNum('cooldown'),
   excludeRecursion:edBool('exclude'),preventRecursion:edBool('prevent'),ignoreBudget:edBool('ignore'),delayUntilRecursion:edNum('later'),
   group:edVal('group').trim(),groupWeight:edNum('weight',100),groupOverride:edBool('override')});
  if(e.enabled&&e.strategy==='keyword'&&!e.vectorized&&!e.keywords.length)return toast('请填写主关键词，或切换触发方式');
  if(e.enabled&&!e.content.trim())return toast('请填写条目正文');
  grAssign(e,'entry',edVal('gr-entry'));
 }else{
  e.active=enabled||!edBool('archived');
  if(!e.marker&&['main','jailbreak'].includes(e.identifier))e.forbidOverrides=edBool('forbid');
  if($('ej-triggers'))e.triggers=edVal('triggers').split(/[,，]/).map(x=>x.trim()).filter(Boolean)
 }
 const rank=B?(create?list.length:i):edNum('rank',create?list.length+1:i+1)-1;
 if(!create)list.splice(i,1);
 list.splice(rank,0,e);
 if(create||rank!==i){edClear();edState.pg=Math.floor(rank/edState.size)}
 if(B&&!edState.flat){
  const folder=edData().doc.folders?.find(g=>g.id===e.folderId);
  if(folder)folder.collapsed=false;else edState.unfiledCollapsed=false;
  (edState.grPages??={})[e.folderId||'']=Math.floor(list.slice(0,rank).filter(r=>r.folderId===e.folderId).length/edState.size)
 }
 edCommit(create?'已添加条目':'已保存修改');
 if(create||rank!==i)edReveal(rank);
}
function edReveal(n){
 if(!document.querySelector('.ej-row [data-go="edEntry"][data-id="'+n+'"]'))return;
 const cell=document.querySelector('.ej-row [data-go="edEntry"][data-id="'+n+'"]').closest('.ej-row');
 cell.scrollIntoView({block:'nearest'});cell.classList.add('ej-highlight');
}
function editorAct(go,id,el){
 const {B,pool,list,doc,noun,api}=edData(),i=Number(id);
 if(go.startsWith('edSave')){
  const invalid=all('#dialog input[type=number]').find(x=>!x.closest('[hidden]')&&!x.checkValidity());
  if(invalid){const group=invalid.closest('details');if(group)group.open=true;invalid.reportValidity();return}
 }
 try{
 if(B&&go.startsWith('edGr'))return grAct(go,id,el);
 switch(go){
  case 'edInsert':return edInsert(i);
  case 'edFlag':{
   const on=el.getAttribute('aria-pressed')!=='true';
   el.setAttribute('aria-pressed',on);
   if(!B&&on&&['archived','enabled'].includes(id)){
    const other=id==='archived'?'enabled':'archived';
    $('dialog').querySelector('[data-go="edFlag"][data-id="'+other+'"]')?.setAttribute('aria-pressed','false');
   }
   return
  }
  case 'edReset':edClear();nav(current,true);return;
  case 'edPage':edState.pg+=i;edRefresh();$('ej-search').closest('.ej-search').scrollIntoView({block:'start'});return;
  case 'edImport':{
   const from=current,binding=world().id;
   return pickJSON(from,(raw,file)=>{
    if(B&&raw?.spec==='dujie_books_v1')return grRestore(raw,binding);
    const incoming=api.parse(raw,file);
    if(B){incoming.scope='w:'+binding;edState.book=incoming.id;lib.books.unshift(incoming)}
    else{lib.preset=incoming.id;lib.presets.unshift(incoming)}
    edClear();const saved=persist();nav(from);
    toast(saved===false?'本次导入仅在当前页面有效':B?'已导入并绑定当前世界':'已导入并选用预设')
   })
  }
  case 'edExport':if(B)return modal('导出世界书','download','<p class="muted">在 Tavo 或兼容角色卡工具中导入时，优先选择 CCv3。</p>'+btn('edCardBook','Tavo 1.15 · CCv3 世界书','pill gold')+btn('edTavoJS','TavoJS 条目格式','pill'));return download(api.export(doc),doc.name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,72)+'.json');
  case 'edCardBook':download(DJLore.exportCardBook(doc),doc.name.slice(0,72)+'.json');return close();
  case 'edTavoJS':download(DJLore.export(doc),doc.name.slice(0,72)+'_TavoJS.json');return close();
  case 'edManage':return edManage(false);
  case 'edNew':return edManage(true);
  case 'edSaveDoc':return edSaveDoc(id==='new');
  case 'edBookOn':doc.enabled=!doc.enabled;edCommit(doc.enabled?'已启用世界书':'已停用世界书');return;
  case 'edEntry':return edEntry(i);
  case 'edSaveEntry':return edSaveEntry(i);
  case 'edToggle':{
   const e=list[i];if(!e)return;
   e.enabled=!edIsOn(e);if(!B&&e.enabled)e.active=true;
   return edCommit()
  }
  case 'edUp':case 'edDown':{
   const j=i+(go==='edUp'?-1:1);if(!list[i]||!list[j])return;
   [list[i],list[j]]=[list[j],list[i]];const where=edFiltered(list).indexOf(j);if(where>=0)edState.pg=Math.floor(where/edState.size);
   edCommit();edReveal(j);return
  }
  case 'edParams':return edSampling(doc);
  case 'edSaveParams':return edSaveParams(doc);
  case 'edBasic':return modal('基础格式','list','<p class="hint">在对应模板中保留替换标记。世界书正文用 {0} 表示。</p>'+Object.entries(edTemplates).map(([k,title])=>edNote('tpl-'+k,title,doc.basicPrompts[k],2)).join('')+edBar('edSaveBasic','保存格式'));
  case 'edSaveBasic':for(const k of Object.keys(edTemplates))doc.basicPrompts[k]=edVal('tpl-'+k);return edCommit('已保存格式');
  case 'edScan':return edScan();
  case 'edSaveScan':lib.scan=edNum('scan',2);lib.budget=edNum('budget');lib.recursive=edBool('recursive');lib.reverse=edBool('reverse');return edCommit('已保存扫描设置');
  case 'edDuplicate':{
   const copy=JSON.parse(JSON.stringify(doc));copy.id=uid();copy.name+=' · 副本';pool.unshift(copy);
   if(B){copy.enabled=false;edState.book=copy.id}else lib.preset=copy.id;
   return edCommit(B?'已复制，副本默认停用':'已选用副本',true)
  }
  case 'edRemove':{
   if(id==='doc'&&!B&&pool.length<2)return toast('请至少保留一套预设');
   const target=id==='doc'?doc:list[i];
   return modal('删除'+(id==='doc'?noun:'条目'),'trash',`<p class="copy">确定删除「${esc(target.name)}」？${id==='doc'?'其中的条目也会移除。':''}此操作无法撤销。</p>`+edBar('edDelete','确认删除',id))
  }
  case 'edDelete':{
   if(id==='doc'){
    if(!B&&pool.length<2)return;
    pool.splice(pool.indexOf(doc),1);
    if(B)edState.book=pool[0]?.id??null;else lib.preset=pool[0].id;
   }else list.splice(i,1);
   return edCommit('已删除',id==='doc')
  }
 }
 }catch(e){toast(e.message||'无法处理该条目')}
}


// 书架、条目分组各司其职，按索引呈现，保持原数组、注入顺序及互斥组不变。
let grDraft=null;
const grExclusive=e=>[...new Set(String(e.group||'').split(/[,，\r\n]/).map(s=>s.trim()).filter(Boolean))];
function grData(kind){
 const {doc,list,pool}=edData(),shelf=kind==='shelf';
 if(kind==='exclusive'){
  const groups=[...new Set(list.flatMap(grExclusive))].map(name=>({name,id:name}));
  return {groups,members:list,title:'互斥组',unit:'条'}
 }
 return {groups:shelf?lib.bookShelves??=[]:doc.folders??=[],members:shelf?pool:list,key:shelf?'shelfId':'folderId',title:shelf?'书架分组':'条目分组',unit:shelf?'本':'条'}
}
function grSelect(kind,id){
 const {groups,title}=grData(kind);
 if(!groups.length)return '';
 return edSelect('gr-'+kind,title,Object.fromEntries([['','未分组'],...groups.map(g=>[g.id,g.name+(g.enabled===false?'（已停用）':'')])]),id||'');
}
function grAssign(item,kind,id){
 const {key,groups}=grData(kind);
 if(id&&groups.some(g=>g.id===id))item[key]=id;
 else delete item[key];
}
function grShelfMuted(b){return lib.bookShelves?.some(g=>g.id===b.shelfId&&g.enabled===false)}
function grBuckets(groups,members,key,indices){
 const all=[...groups,{id:'',name:'未分组'}].map((g,i)=>({g,i,ids:[]}));
 const byId=new Map(all.map(b=>[b.g.id,b.ids]));
 for(const i of indices)(byId.get(members[i][key])||byId.get('')).push(i);
 return all;
}
function grBooks(pool,doc){
 const option=i=>`<option value="${i}" ${pool[i]===doc?'selected':''}>${esc(pool[i].name)}</option>`;
 if(!lib.bookShelves?.length)return pool.map((_,i)=>option(i)).join('');
 return grBuckets(lib.bookShelves,pool,'shelfId',pool.keys()).filter(b=>b.ids.length).map(({g,ids})=>`<optgroup label="${esc(g.name)}${g.enabled===false?' · 已停用':''}">${ids.map(option).join('')}</optgroup>`).join('')
}
function grBar(doc){
 const shelf=lib.bookShelves?.find(g=>g.id===doc.shelfId);
 return `<div class="gr-bar">${btn('edGrOpen','条目分组','link','entry','list')}${btn('edGrOpen','书架分组','link','shelf','book')}${doc.folders?.length?btn('edGrFlat',edState.flat?'分组显示':'按原顺序','link'):''}</div>`+
 (shelf?`<div class="gr-path">书架 · ${esc(shelf.name)}${shelf.enabled===false?'（已停用，本书不会参与请求）':''}</div>`:'')
}
function grPager(go,id,pg,pages){
 return pages<2?'':`<div class="ej-pager">${edButton(go,id+':-1','back','上一页',pg===0)}<span>${pg+1} / ${pages}</span>${edButton(go,id+':1','next','下一页',pg+1>=pages)}</div>`
}
function grRows(doc,indices,row){
 const filtering=edState.query.trim()||edState.filter!=='all',n=edState.size;
 const nodes=grBuckets(doc.folders,doc.entries,'folderId',indices).map(({g,i,ids})=>{
  if(!ids.length&&(filtering||!g.id))return '';
  const folded=!filtering&&(g.id?g.collapsed:edState.unfiledCollapsed);
  const pages=Math.ceil(ids.length/n),pg=Math.max(0,Math.min(Number(edState.grPages?.[g.id])||0,pages-1));
  (edState.grPages??={})[g.id]=pg;
  const paused=g.enabled===false;
  return `<section class="gr-part" id="ej-gr-part-${i}"><div class="gr-head">
    <button class="gr-label" aria-expanded="${!folded}" data-go="edGrFold" data-id="${i}" ${filtering?'disabled':''}>${ic(folded?'next':'down')} <b>${esc(g.name)}</b><small>${ids.length} 条${paused?' · 已停用':''}</small></button>
    ${edButton('edGrAdd',i,'plus','新增条目到'+g.name)}
    ${g.id?edButton('edGrEdit','entry:'+i,'edit','编辑分组与成员')+edSwitch('edGrToggle','entry:'+i,'启用分组 '+g.name,!paused):''}
   </div>${folded?'':`<div class="${paused?'gr-muted':''}">${ids.slice(pg*n,pg*n+n).map(row).join('')||'<div class="gr-path">暂无条目，点加号添加或点编辑批量移入。</div>'}${grPager('edGrPage',i,pg,pages)}</div>`}</section>`
 }).join('');
 return `<div class="ej-meta"><span>${filtering?'找到 ':'共 '}${indices.length} 条 · ${doc.folders.length} 组</span>${btn('edEntry','添加条目','link','-1','plus')}</div>`+
 (nodes||`<div class="ej-empty">没有符合条件的条目${btn('edReset','清除筛选','link')}</div>`)
}
function grPanel(kind){
 const {groups,members,key,title,unit}=grData(kind),shelf=kind==='shelf';
 if(kind==='exclusive'){
  const counts=new Map();
  for(const m of members)for(const s of grExclusive(m))counts.set(s,(counts.get(s)||0)+1);
  return modal('互斥组','list',btn('edGrEdit','新建互斥组','pill gold','exclusive:-1','plus')+
   '<p class="muted">同时满足条件的同组条目只选一条。一个条目可加入多个互斥组，权重和优先顺序可在条目详情里设置。此处仅管理本书的成员。</p>'+
   (groups.map((g,i)=>'<div class="gr-line"><button class="gr-label" data-go="edGrEdit" data-id="exclusive:'+i+'"><b>'+esc(g.name)+'</b><small>'+counts.get(g.name)+' 条</small></button>'+edButton('edGrEdit','exclusive:'+i,'edit','编辑互斥组')+'</div>').join('')||'<div class="ej-empty">本书尚无互斥组</div>')+
   '<div class="actionbar">'+btn('edGrOpen','返回条目分组','pill','entry')+'</div>')
 }
 const counts=new Map();
 for(const m of members)counts.set(m[key],(counts.get(m[key])||0)+1);
 modal(title,shelf?'book':'list',
  `<div class="gr-bar">${btn('edGrEdit','新建分组','pill gold',kind+':-1','plus')}${shelf?btn('edGrBackup','导出全部书架','link','','download'):btn('edGrOpen','书架分组','link','shelf','book')}</div>
  <p class="muted">${shelf?'一个书架可以收纳多本书。关闭书架后，整架书暂停参与请求。导出的书架可在世界书页重新导入，统一绑定到导入时的当前世界。':'每个条目可归入一个分组。关闭分组后，组内条目暂停触发，保留各自开关。分组不影响注入顺序。'}</p>`+
  (shelf?'':btn('edGrOpen','单独管理互斥组','link','exclusive','tune'))+
  (groups.map((g,i)=>`<div class="gr-line"><button class="gr-label" data-go="edGrEdit" data-id="${kind}:${i}"><b>${esc(g.name)}</b><small>${counts.get(g.id)||0} ${unit}</small></button>
   ${edButton('edGrEdit',kind+':'+i,'edit','改名与批量选取成员')}${edButton('edGrRemove',kind+':'+i,'trash','删除分组')}${edSwitch('edGrToggle',kind+':'+i,'启用分组 '+g.name,g.enabled!==false)}</div>`).join('')||'<div class="ej-empty">尚无分组</div>')+
  `<div class="gr-path">未分组 · ${counts.get(undefined)||0} ${unit}</div><div class="actionbar">${btn('close','完成')}</div>`)
}
function grEdit(kind,index){
 const {groups,members,key,title,unit}=grData(kind),g=groups[index],selected=new Set();
 const exclusive=kind==='exclusive';
 if(g)members.forEach((m,i)=>{if(exclusive?grExclusive(m).includes(g.name):m[key]===g.id)selected.add(i)});
 const names=new Map(groups.map(g=>[g.id,g.name]));
 grDraft={kind,index,unit,members,selected,filter:'',pg:0,labels:members.map(m=>(exclusive?m.group:names.get(m[key]))||'未分组')};
 modal((g?'编辑':'新建')+title,'edit',
 edText('gr-name','分组名称',g?.name||'',kind==='shelf'?'如 · 海港系列':'如 · 风土人情')+(exclusive?'':edFlag('gr-enabled','启用分组',g?.enabled!==false))+
 `<p class="muted">${exclusive?'勾选本书中的成员，保留其他互斥关系。清空并保存可移除本组。':'勾选后移入本组，取消原成员的勾选会将其移至未分组。保存后生效。'}</p><input type="search" id="ej-gr-search" placeholder="按名称、所属分组筛选" aria-label="搜索成员"><div id="ej-gr-members"></div>`+edBar('edGrSave','保存分组'));
 grListRefresh();
}
function grListRefresh(){
 const d=grDraft,q=d.filter.toLowerCase().trim(),n=30;
 d.matches=d.members.map((_,i)=>i).filter(i=>!q||[d.members[i].name,d.labels[i]].some(s=>s.toLowerCase().includes(q)));
 const page=d.matches.slice(d.pg*n,d.pg*n+n);
 $('ej-gr-members').innerHTML=`<div class="gr-bar"><span id="ej-gr-count">已选 ${d.selected.size} ${d.unit}</span>${btn('edGrBatch',q?'全选结果':'全选','link','all')}${btn('edGrBatch',q?'取消结果':'清空','link','none')}</div>
 <div class="gr-picker">${page.map(i=>`<label><input type="checkbox" data-gr-pick="${i}" ${d.selected.has(i)?'checked':''}><span>${esc(d.members[i].name)}</span><small>${esc(d.labels[i])}</small></label>`).join('')||'<p class="muted">没有可选成员</p>'}</div>
 ${grPager('edGrPickPage','pick',d.pg,Math.ceil(d.matches.length/n))}`
}
document.addEventListener('change',e=>{
 const index=e.target.dataset?.grPick;
 if(index==null||!grDraft)return;
 const {selected,unit}=grDraft;
 if(e.target.checked)selected.add(+index);else selected.delete(+index);
 $('ej-gr-count').textContent=`已选 ${selected.size} ${unit}`;
});
function grSave(){
 const {kind,index,selected}=grDraft,{groups,members,key}=grData(kind),name=edVal('gr-name').trim();
 if(!name||name.length>128)return toast('分组名称须为 1 至 128 个字符');
 if(groups.some((g,i)=>i!==index&&g.name===name))return toast('已有同名分组');
 if(kind==='exclusive'){
  if(/[,，\r\n]/.test(name))return toast('请填写单个互斥组名，不含逗号');
  if(index<0&&!selected.size)return toast('请选择至少一条成员');
  const prev=groups[index]?.name;
  members.forEach((m,i)=>{
   const existing=grExclusive(m);
   if(!selected.has(i)&&!existing.includes(prev))return;
   const retained=existing.filter(s=>s!==prev);
   if(selected.has(i))retained.push(name);
   m.group=retained.join(', ')
  });
  grDraft=null;
  return edCommit(selected.size?'已保存互斥组':'本书已移除该互斥组')
 }
 const g=groups[index]||{id:uid(),collapsed:false};
 if(index===-1)groups.push(g);
 g.name=name;g.enabled=edBool('gr-enabled');
 members.forEach((m,i)=>{if(selected.has(i))m[key]=g.id;else if(m[key]===g.id)delete m[key]});
 grDraft=null;edState.flat=false;edState.grPages={};
 edCommit('已保存分组 · '+selected.size+' 个成员',true)
}
function grRestore(raw,binding){
 if(!Array.isArray(raw.shelves)||!Array.isArray(raw.books)||!raw.books.length)throw Error('书架文件缺少分组或书目');
 const ids=new Map(),names=new Set((lib.bookShelves||[]).map(g=>g.name));
 const added=raw.shelves.map(g=>{
  if(typeof g?.name!=='string'||!g.name.trim()||!g.id||ids.has(g.id))throw Error('书架信息不完整或重复');
  const base=g.name.trim().slice(0,118),id=uid();let name=base,i=1;
  while(names.has(name))name=base+' ('+(++i)+')';
  names.add(name);ids.set(g.id,id);return {id,name,enabled:g.enabled!==false}
 });
 const imported=raw.books.map(item=>{
  const b=DJLore.parse(item.book);b.id=uid();b.scope='w:'+binding;b.enabled=item.enabled!==false;
  if(ids.has(item.shelfId))b.shelfId=ids.get(item.shelfId);
  return b
 });
 lib.bookShelves=[...added,...(lib.bookShelves||[])];lib.books=[...imported,...lib.books];
 edState.book=imported[0].id;edCommit('已导入 '+added.length+' 个书架、'+imported.length+' 本世界书，并绑定当前世界',true)
}
function grAct(go,id,el){
 const {doc}=edData(),[kind,index]=String(id).split(':'),i=Number(index),k=Number(kind);
 switch(go){
  case 'edGrOpen':return grPanel(kind);
  case 'edGrFlat':edState.flat=!edState.flat;return nav(current,true);
  case 'edGrAdd':return edEntry(-1,doc.folders[k]?.id);
  case 'edGrFold':{
   const g=doc.folders[k];if(g)g.collapsed=!g.collapsed;else edState.unfiledCollapsed=!edState.unfiledCollapsed;
   persist();return edRefresh()
  }
  case 'edGrPage':{
   const key=doc.folders[k]?.id||'';
   edState.grPages[key]=(Number(edState.grPages[key])||0)+i;edRefresh();$('ej-gr-part-'+k)?.scrollIntoView({block:'start'});return
  }
  case 'edGrEdit':return grEdit(kind,i);
  case 'edGrBatch':
   for(const n of grDraft.matches)if(id==='all')grDraft.selected.add(n);else grDraft.selected.delete(n);
   return grListRefresh();
  case 'edGrPickPage':grDraft.pg+=i;return grListRefresh();
  case 'edGrSave':return grSave();
  case 'edGrToggle':{
   const g=grData(kind).groups[i];g.enabled=g.enabled===false;
   if(el?.closest('#dialog')){edCommit();return grPanel(kind)}
   return edCommit()
  }
  case 'edGrRemove':{
   const g=grData(kind).groups[i];
   return modal('删除分组','trash',`<p>删除「${esc(g.name)}」后，所有成员移至未分组，按各自的开关生效。保留所有成员和正文。</p>`+edBar('edGrDelete','删除分组',id))
  }
  case 'edGrDelete':{
   const {groups,members,key}=grData(kind),[g]=groups.splice(i,1);
   for(const m of members)if(m[key]===g.id)delete m[key];
   return edCommit('分组已删除，成员已保留')
  }
  case 'edGrBackup':return download({spec:'dujie_books_v1',shelves:lib.bookShelves||[],books:lib.books.map(b=>({shelfId:b.shelfId,enabled:b.enabled!==false,book:DJLore.exportCardBook(b)}))},'渡界_全部书架.json')
 }
}


// 渡界 · 用户身份。对话只取选定的名字与正文，头像不进入提示词。
const personaFields={nickname:'昵称',identity:'身份',appearance:'外貌',personality:'性格',background:'背景',relation:'人物关系'};
const personaText=p=>[p.bio,...Object.entries(personaFields).map(([key,label])=>typeof p[key]==='string'&&p[key].trim()?label+'：'+p[key].trim():'')].filter(Boolean).join('\n');
const personaRaw=id=>lib.identities?.find(p=>p.id===id);
const personaPublic=p=>({id:p.id,name:p.name,description:personaText(p),avatar:p.avatar||'',face:p.face});
function personaList(){return (lib.identities||[]).map(personaPublic)}
function personaActive(){
 const p=personaRaw(lib.identity)||lib.identities?.[0];
 return p?personaPublic(p):{id:'traveler',name:lib.prefs.name||'旅人',description:lib.prefs.persona||'',avatar:''}
}
function personaInit(){
 if(!lib.identities?.length){
  lib.identities=[
   {id:'traveler',name:lib.prefs.name||'旅人',bio:lib.prefs.persona||''},
   {id:'archivist',face:1,name:'沈砚',identity:'镇夜司录事',bio:'{{user}}奉命追查七年前的失踪案，腰间挂着一枚破旧铜牌。',relation:'曾在旧卷宗中见过云昭的名字，两人从未见面。'},
   {id:'herbalist',face:3,name:'月白',identity:'云溪药师',bio:'常年背着药箱行走四方。此行寻一株只在满月盛开的水草。',personality:'心细，遇事先看再问。'}
  ];
 }
 lib.worldIdentities??={};
 if(!personaRaw(lib.identityDefault))lib.identityDefault=lib.identities[0].id;
 if(!personaRaw(lib.identity))return personaWorld();
 personaSync(lib.identity)
}
function personaSync(id){
 const p=personaRaw(id)||lib.identities[0];
 lib.identity=p.id;lib.prefs.name=p.name;lib.prefs.persona=personaText(p)
}
function personaWorld(){
 if(!lib.identities?.length)return personaInit();
 const target=lib.worldIdentities?.[lib.active];
 personaSync(personaRaw(target)?target:lib.identityDefault)
}
function personaCommit(message){
 personaSync(lib.identity);
 const ok=persist();
 if($('scene').hidden)nav(current,true);
 if(message)toast(ok===false?'存储空间受限，改动仅在本页生效':message)
}
function personaFace(p){
 return '<span class="pc-face" style="--pf:'+(p.face!=null||p.avatar?astyle(p):'var(--scene0)')+'">'+(p.avatar||p.face!=null?'':'<i>'+esc(Array.from(p.name||'旅')[0])+'</i>')+'</span>'
}
function personaPanel(title,html){
 modal(title,'person',html);$('dialog').classList.add('pc-modal')
}
function personaCards(){
 personaInit();
 const a=personaActive(),pinned=personaRaw(lib.worldIdentities[lib.active]),pin=pinned?.id===a.id,dflt=lib.identityDefault===a.id;
 const rows=lib.identities.filter(x=>x.id!==a.id).map(p=>`<div class="pc-row">
 <button class="pc-item" data-go="userEdit" data-id="${esc(p.id)}">${personaFace(p)}<span class="pc-words"><b>${esc(p.name)}${p.id===lib.identityDefault?'<small>默认</small>':''}</b><span>${esc(short(p.identity||p.bio||p.nickname||'编辑身份',80))}</span></span></button>
 ${btn('userSelect','选用','pill',p.id)}</div>`).join('');
 personaPanel('用户设定',`<div class="pc-hero"><div class="pc-current">${personaFace(a)}<div><div class="pc-topline">当前身份${dflt?'　·　默认':''}</div><h3>${esc(a.name)}</h3></div></div>${btn('userEdit','编辑','pill',a.id,'edit')}</div>
 <div><div class="row"><b class="pc-caption">身份原文</b>${btn('preview','请求预览','link','','eye')}</div>
 <p class="pc-copy">${esc(a.description||'尚未填写描述，点「编辑」补充身世和人物关系。')}</p></div>
 <div class="pc-preferences"><div class="row"><span>在「${esc(short(world().name,14))}」自动选用</span><button data-go="userPin" class="slide" aria-pressed="${pin}" aria-label="在当前世界自动选用"></button></div>
 ${pinned&&!pin?'<span class="hint">下次进入此世界将选用「'+esc(short(pinned.name,20))+'」。启用上方开关可更换绑定。</span>':''}
 <div class="row">${dflt?'<span class="hint">未绑定的世界使用此身份</span>':btn('userDefault','设为默认','link','','star')}${btn('userExport','导出身份','link',a.id,'download')}</div></div>
 <div><div class="row pc-bar"><b class="pc-caption">我的身份</b>${btn('userImport','导入','link','','import')}${btn('userNew','新建','link','','plus')}</div>
 ${rows||'<p class="hint">可以导入 JSON 或带身份数据的 PNG。</p>'}</div>
 <div class="hint">{{user}} 对应姓名，{{persona}} 对应身份原文。变更用于下一次穿越，旧存档保留原有身份。</div>
 ${btn('close','完成','pill gold')}`)
}
let personaDraft=null;
function personaEdit(source){
 const p=personaDraft={...source};
 const text=(key,label,place='',len=1)=>`<label>${label}${len===1?`<input id="pc-${key}" maxlength="${key==='name'?128:512}" autocomplete="off" placeholder="${esc(place)}" value="${esc(p[key])}">`:`<textarea id="pc-${key}" rows="${len}" placeholder="${esc(place)}">\n${esc(p[key])}</textarea>`}</label>`;
 const info=Object.keys(personaFields).map((k,i)=>text(k,personaFields[k],'选填',i<2?1:2)).join('');
 personaPanel(p.id?'编辑身份':'新建身份',`<div class="pc-edit"><button aria-label="选择头像" data-go="userAvatar" id="pc-image">${personaFace(p)}<span>更换头像</span></button>
 ${text('name','姓名 · {{user}}','角色如何称呼你')}</div>
 <div class="pc-colors" id="pc-style"></div>
 ${text('bio','身份描述','你是谁，为什么来到这里，与 {{char}} 有什么关系？',4)}
 <details class="pc-details" ${Object.keys(personaFields).some(k=>p[k])?'open':''}><summary>补充身份、外貌与关系</summary><div class="pc-fields">${info}</div></details>
 <details class="pc-details"><summary>预览身份原文 · {{persona}}</summary><p class="pc-copy" id="pc-preview"></p></details>
 <div class="actionbar">${btn('userCards','返回')}${btn('userSave','保存并选用','pill gold')}</div>
 ${p.id?`<div class="row">${btn('userClone','复制身份','link',p.id,'copy')}${btn('userDelete','删除身份','link',p.id,'trash')}</div>`:''}`);
 personaStyles();
 for(const k of ['name','bio',...Object.keys(personaFields)])$('pc-'+k).oninput=e=>{
  p[k]=e.target.value;
  if(k==='name'&&!p.avatar&&p.face==null)$('pc-image').innerHTML=personaFace(p)+'<span>更换头像</span>';
  $('pc-preview').textContent=personaText(p)||'只使用姓名'
 };
 $('pc-preview').textContent=personaText(p)||'只使用姓名'
}
function personaStyles(){
 const p=personaDraft;
 $('pc-image').innerHTML=personaFace(p)+'<span>更换头像</span>';
 $('pc-style').innerHTML=[null,0,1,2,3].map((n,i)=>`<button aria-label="${i?'预设头像 '+i:'使用名字首字'}" aria-pressed="${!p.avatar&&(p.face??null)===n}" data-go="userFace" data-id="${i}">${personaFace({name:p.name,face:n})}</button>`).join('')+btn('userAvatar','上传','link','','import')
}
function personaChoose(p){
 personaSync(p.id);personaCommit('已选用「'+p.name+'」');personaCards()
}
function personaExportData(p){
 const {name,description,avatar}=personaPublic(p);
 const fields={bio:p.bio||'',face:p.face};
 for(const k of Object.keys(personaFields))if(p[k])fields[k]=p[k];
 return {spec:'tavo_persona_v1',format:'tavo_persona_v1',name,description,dujie:fields,...(avatar?{avatar}:{})}
}
function personaParse(raw){
 const isObj=x=>x&&typeof x==='object'&&!Array.isArray(x);
 const outer=raw?.power_user||raw;
 let items=Array.isArray(raw)?raw:Array.isArray(outer?.personas)?outer.personas:[raw];
 if(isObj(outer?.personas)){
  items=Object.entries(outer.personas).map(([k,v])=>{const item=outer.persona_descriptions?.[k];return isObj(v)?v:{name:v,description:typeof item==='string'?item:item?.description||''}})
 }
 if(!items.length||items.length>150)throw Error('请选择含有 1 到 150 个身份的文件');
 return items.map(item=>{
  const p=[item?.data?.persona,item?.persona,item?.data,item?.personaData,item].find(x=>isObj(x)&&(x.name||x.personaName));
  const name=String(p?.name||p?.personaName||'').trim();
  if(!name||!p||!['description','personaDescription','personaTraits','personaDesc','desc','bio'].some(k=>typeof p[k]==='string'))throw Error('未找到身份名称和描述，请选择用户身份 JSON 或 PNG');
  const description=p.description??p.personaDescription??p.personaDesc??p.personaTraits??p.desc??p.bio;
  if(typeof description!=='string')throw Error('身份描述需要使用文本');
  const result={id:uid(),name,bio:description};
  const extras=p.dujie||item.dujie;
  if(isObj(extras)&&personaText(extras)===description){
   for(const k of ['bio',...Object.keys(personaFields)])if(typeof extras[k]==='string')result[k]=extras[k];
   if(Number.isInteger(extras.face)&&extras.face>=0&&extras.face<=3)result.face=extras.face;
  }
  const av=p.avatarDataUrl??p.avatar??item.avatarDataUrl;
  if(typeof av==='string'&&/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(av))result.avatar=av;
  return result
 })
}
function personaPick(avatar){
 const picker=document.createElement('input');picker.type='file';
 if(avatar)picker.accept='image/png,image/jpeg,image/webp';
 picker.style.display='none';document.body.append(picker);
 const root=$('dialog').querySelector('.inner');
 picker.oncancel=()=>picker.remove();
 picker.onchange=async()=>{
  const f=picker.files?.[0];picker.remove();if(!f||!root.isConnected)return;
  try{
   if(f.size>16000000)throw Error('请使用小于 16 MB 的文件');
   if(avatar){
    const data=await personaPicture(f);
    if(root.isConnected){personaDraft.avatar=data;delete personaDraft.face;personaStyles()}
    return
   }
   const png=/\.png$/i.test(f.name)||f.type==='image/png';
   let obj;
   if(png)obj=personaReadPNG(new Uint8Array(await f.arrayBuffer()));
   else try{obj=JSON.parse((await f.text()).replace(/^\uFEFF/,''))}catch{throw Error('请使用身份 JSON 或 PNG 文件')}
   const list=personaParse(obj);
   if(png)list[0].avatar=await personaPicture(f);
   for(const p of list)if(p.avatar&&!png)p.avatar=await personaPicture(p.avatar);
   if(!root.isConnected)return;
   lib.identities.unshift(...list);personaCommit('已导入 '+list.length+' 个身份');personaCards()
  }catch(e){toast(e.message||'未能导入身份')}
 };
 picker.click()
}
async function personaPicture(file){
 const image=new Image();
 if(typeof file!=='string'&&!/^image\/(png|jpeg|webp)$/i.test(file.type)&&!/\.(png|jpe?g|webp)$/i.test(file.name)){throw Error('请选择 PNG、JPEG 或 WebP 图片')}
 try{
  const uri=typeof file==='string'?file:await new Promise((resolve,reject)=>{
   const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;
   const suffix=file.name.split('.').pop().toLowerCase();
   r.readAsDataURL(file.slice(0,file.size,'image/'+(suffix==='webp'?'webp':suffix==='png'?'png':'jpeg')))
  });
  if(!/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(uri))throw Error();
  image.src=uri;await image.decode();
  if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>36000000)throw Error();
  const n=Math.min(image.naturalWidth,image.naturalHeight),c=document.createElement('canvas');
  c.width=c.height=Math.min(n,448);
  c.getContext('2d').drawImage(image,(image.naturalWidth-n)/2,(image.naturalHeight-n)/2,n,n,0,0,c.width,c.height);
  return c.toDataURL('image/png')
 }catch{throw Error('无法读取头像，请换一张较小的静态图片')}

}


function personaFrom64(s){
 return Uint8Array.from(atob(s),x=>x.charCodeAt(0))
}
function personaTo64(bytes){
 let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return btoa(binary)
}
function personaReadPNG(bytes){
 if(bytes.length<33||![137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n))throw Error('不是有效的 PNG 文件');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),utf=new TextDecoder('utf-8',{fatal:true});
 if(view.getUint32(16)*view.getUint32(20)>36000000)throw Error('身份卡分辨率过高');
 for(let pos=8;pos+12<=bytes.length;){
  const size=view.getUint32(pos),tag=String.fromCharCode(...bytes.subarray(pos+4,pos+8));
  if(size>bytes.length-pos-12)throw Error('PNG 文件不完整');
  const data=bytes.subarray(pos+8,pos+8+size);pos+=12+size;
  if(tag==='IEND')break;
  if(!['tEXt','iTXt'].includes(tag)||size>8000000)continue;
  const cut=data.indexOf(0);if(cut<1||cut>79)continue;
  const key=String.fromCharCode(...data.subarray(0,cut)).toLowerCase();
  if(!/^(?:tavo_persona(?:_v1)?|persona|personadata|tavo)$/.test(key))continue;
  let off=cut+1;
  if(tag==='iTXt'){
   if(data[off]!==0)continue;
   off=data.indexOf(0,off+2)+1;if(!off)continue;
   off=data.indexOf(0,off)+1;if(!off)continue;
  }
  try{
   const source=utf.decode(data.subarray(off)).trim();
   return JSON.parse(source.startsWith('{')?source:utf.decode(personaFrom64(source)))
  }catch{}
 }
 throw Error('未找到身份数据。普通图片请在「编辑」里设为头像')
}
function personaPNG(bytes,metadata){
 if(bytes.length<33||String.fromCharCode(...bytes.subarray(-8,-4))!=='IEND')throw Error('PNG 头像不完整');
 const utf=new TextEncoder();
 const payload=utf.encode('tavo_persona\0'+personaTo64(utf.encode(JSON.stringify(metadata))));
 const chunk=new Uint8Array(12+payload.length),view=new DataView(chunk.buffer);
 view.setUint32(0,payload.length);chunk.set(utf.encode('tEXt'),4);chunk.set(payload,8);
 let crc=0xffffffff;
 for(let i=4;i<chunk.length-4;i++){
  crc^=chunk[i];for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)
 }
 view.setUint32(chunk.length-4,(crc^0xffffffff)>>>0);
 const result=new Uint8Array(bytes.length+chunk.length);
 result.set(bytes.subarray(0,-12));result.set(chunk,bytes.length-12);result.set(bytes.subarray(-12),result.length-12);
 return result
}
async function personaSavePNG(p){
 const meta=personaExportData(p);let uri=meta.avatar;
 if(!uri){
  const art=getComputedStyle(document.documentElement).getPropertyValue(p.face!=null?'--cast'+p.face:'--scene0').trim().match(/data:image\/webp;base64,[a-zA-Z0-9+/=]+/);
  if(!art)throw Error('预置头像不可用，请先上传头像');
  uri=await personaPicture(art[0])
 }
 delete meta.avatar;
 const bytes=personaPNG(personaFrom64(uri.split(',')[1]),meta);
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));a.download=p.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,64)+'_用户身份.png';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function personaAct(go,id,el){
 const p=personaRaw(id);
 switch(go){
 case 'userCards':return personaCards();
 case 'userEdit':if(p)return personaEdit(p);return;
 case 'userNew':return personaEdit({name:'',bio:''});
 case 'userFace':{
  const n=Number(id);
  if(!personaDraft||n<0||n>4)return;
  delete personaDraft.avatar;personaDraft.face=n?n-1:undefined;return personaStyles()
 }
 case 'userAvatar':return personaPick(true);
 case 'userImport':return personaPick(false);
 case 'userSelect':if(p)return personaChoose(p);return;
 case 'userClone':if(personaDraft)return personaEdit({...personaDraft,id:undefined,name:short(personaDraft.name,119)+' · 副本'});return;
 case 'userPin':{
  const pins=lib.worldIdentities;
  if(pins[lib.active]===lib.identity)delete pins[lib.active];else pins[lib.active]=lib.identity;
  personaCommit(pins[lib.active]?'已绑定当前世界':'已解除绑定');return personaCards()
 }
 case 'userDefault':lib.identityDefault=lib.identity;personaCommit('已设为默认身份');return personaCards();
 case 'userSave':{
  const next={...personaDraft};
  for(const k of ['name','bio',...Object.keys(personaFields)])next[k]=$('pc-'+k).value;
  next.name=next.name.trim();
  if(!next.name){$('pc-name').focus();return toast('请输入姓名')}
  const index=lib.identities.findIndex(x=>x.id===next.id);
  if(index===-1){next.id=uid();lib.identities.unshift(next)}else lib.identities[index]=next;
  personaDraft=null;return personaChoose(next)
 }
 case 'userDelete':{
  if(!p)return;
  if(lib.identities.length===1)return toast('请至少保留一个身份');
  if(p.id===lib.identityDefault)return toast('请先将其他身份设为默认，再删除此身份');
  const names=worlds().filter(w=>lib.worldIdentities[w.id]===p.id).map(w=>w.name);
  const boundCount=(lib.books||[]).filter(book=>book.scope==='u:'+p.id).length;
  return personaPanel('删除身份',`<p class="copy">确认删除「${esc(p.name)}」？${names.length?'将解除与「'+esc(names.join('、'))+'」的绑定。':''}${boundCount?'专属世界书仍会保留，需重新绑定后使用。':''}旧存档的身份描述会保留。</p><div class="actionbar">${btn('userEdit','取消','pill',id)}${btn('userRemove','确认删除','pill gold',id)}</div>`)
 }
 case 'userRemove':{
  if(!p||p.id===lib.identityDefault||lib.identities.length===1)return;
  lib.identities=lib.identities.filter(x=>x.id!==p.id);
  for(const [k,v] of Object.entries(lib.worldIdentities))if(v===p.id)delete lib.worldIdentities[k];
  if(lib.identity===p.id)personaWorld();
  personaCommit('已删除身份');return personaCards()
 }
 case 'userExport':return personaPanel('导出身份',`<div class="pc-current">${personaFace(p)}<b>${esc(p.name)}</b></div>
 <p class="hint">包含姓名和完整身份描述。PNG 会嵌入头像和文字，分享图片时也会分享设定。</p>
 ${btn('userJson','导出 JSON','pill gold',id,'download')}${btn('userPng','导出 PNG 身份卡','pill',id,'download')}${btn('userCards','返回','link')}`);
 case 'userJson':if(p)return download(personaExportData(p),p.name.slice(0,64)+'_用户身份.json');return;
 case 'userPng':if(p)return personaSavePNG(p);return;
 }
}



const sampleEJS=`<% incvar("相逢") %>
<%- userName %>，这是我们第 <%= getvar("相逢") %> 次见面。
<% if (lastUserMessage.includes("渡船")) { %>{{char}}将灯笼放在船头。<% } else { %>{{char}}等在渡口。<% } %>`;
function templateAct(go){
 if(go==='ejs'){
  const main=team()[0];
  modal('EJS 模板','code',`
   ${switcher('ejsOn','在提示词中启用 EJS',lib.ejs!==false)}
   <p class="hint">${window.DJEjs?.loaded?'本地脚本引擎已就绪':'脚本引擎未就绪，请检查 WebAssembly 支持'} · 先执行脚本，再展开双花括号宏。出错时保留原文。仅启用可信模板。</p>
   <div class="row"><h3 class="smallhead">试运行</h3>${btn('ejsReset','恢复示例','link')}</div>
   <label>扮演角色<select id="ejsc">${options(Object.fromEntries(team().map(c=>[c.id,c.name])),main.id)}</select></label>
   <label>模拟输入<textarea rows="2" id="ejstext">我想登上渡船。</textarea></label>
   <label>模板正文<textarea class="codeTxt" rows="7" id="ejscode" spellcheck="false">${esc(sampleEJS)}</textarea></label>
   <details class="advanced"><summary>测试变量与用法</summary>
   <label>会话变量 · JSON<textarea id="ejsvars" class="codeTxt" rows="2">{"相逢": 2}</textarea></label>
   <p>可使用 charName、userName、characterId、lastUserMessage、lastCharMessage，以及 getvar、setvar、incvar、decvar、delvar 和 _.get 等路径工具。</p><p>模板可写入会话与全局变量。试运行只修改副本，正式对话随成功回复保存。本页不开放联网、文件和浏览器接口。</p></details>
   <div class="actionbar">${btn('ejsRun','试运行','pill','','code')}${btn('ejsSave','保存开关','pill gold')}</div>
   <section id="ejsout" hidden></section><p class="hint">这里的示例用于调试。要参与正式请求，请把模板写入预设、世界书或角色设定。</p>`);return
 }
 if(go==='ejsSave'){lib.ejs=$('ejsOn').getAttribute('aria-pressed')==='true';persist();close();toast('已保存 EJS 设置');return}
 if(go==='ejsReset'){$('ejscode').value=sampleEJS;$('ejstext').value='我想登上渡船。';$('ejsvars').value='{"相逢": 2}';$('ejsout').hidden=true;return}
 let vars;
 try{vars=JSON.parse($('ejsvars').value||'{}');if(!vars||typeof vars!=='object'||Array.isArray(vars))throw Error()}catch{return toast('测试变量应是 JSON 对象')}
 const log=[],c=char($('ejsc').value)||team()[0],input=$('ejstext').value;
 const result=DJPreset.renderText($('ejscode').value,{characterId:c.id,user:lib.prefs.name,char:c.nickname||c.name,persona:lib.prefs.persona,description:c.desc,personality:c.personality,scenario:world().setting||world().desc,renderEjs:scriptRunner(log,true),variables:vars,globalVariables:lib.globals,input,history:[{role:'assistant',content:c.opening||''},{role:'user',content:input}]});
 const out=$('ejsout');out.hidden=false;
 out.innerHTML=`<div class="tip">${esc(log[0]?.error?'未渲染 · '+log[0].error:log.length?'已运行 · '+log[0].duration+' ms':'已展开宏')}${tipLines(result.warnings)}</div>
 <div class="placeInfo">最终文本</div><pre class="raw">${esc(result.text||'（空）')}</pre><div class="placeInfo">变量副本</div><pre class="raw">${esc(JSON.stringify({chat:result.variables,global:result.globalVariables},null,2))}</pre>`;out.scrollIntoView({block:'nearest'})
}
let testCtrl=null;
function vecInputs(){
 const n=(id,lo,hi,whole)=>{const el=$(id),v=Number(el.value);if(!el.value||!Number.isFinite(v)||v<lo||v>hi||whole&&!Number.isInteger(v))throw Error('请检查阈值、扫描条数和候选数量');return v};
 const cfg={persist:$('vecPersist').getAttribute('aria-pressed')==='true',mode:$('vecMode').value,threshold:n('vecT',-1,1,false),depth:n('vecD',1,1000,true),topK:n('vecK',1,1000,true),url:$('vecUrl').value.trim(),model:$('vecModel').value.trim()};
 const key=$('vecKey').value.trim();
 if(cfg.url)DJVector.endpoint(cfg.url);
 if(cfg.mode==='remote'&&(!cfg.url||!cfg.model))throw Error('请填写向量地址和模型名');
 if(key&&(cfg.url.includes(key)||cfg.model===key))throw Error('请只在密钥栏填写向量密钥');
 return {cfg,key}
}
async function vectorAct(go,el){
 if(go==='vector'){
  const v=getVec(),books=bound(lib.active,lib.team),size=books.reduce((k,b)=>k+b.entries.filter(e=>e.enabled&&e.vectorized&&e.strategy!=='constant').length,0);
  modal('向量检索','search',`<label>检索方式<select id="vecMode">${options({off:'关闭向量 · 常规触发',local:'本地向量 · TF-IDF',remote:'语义向量 · Embeddings API'},v.mode)}</select></label>
  <p class="hint" id="vecExplain"></p>
  <section id="vecNet" class="stack">
   <label>向量接口地址<input id="vecUrl" type="url" spellcheck="false" autocomplete="off" placeholder="https://example.com/v1" value="${esc(v.url)}"></label>
   <label>向量模型<input id="vecModel" value="${esc(v.model)}" placeholder="填写服务商提供的模型 ID"></label>
   <label>独立 API Key<input type="password" autocomplete="new-password" id="vecKey" placeholder="仅本次打开有效"></label>
   ${switcher('vecPersist','在本机缓存条目向量',v.persist)}
   <p class="hint">开启后保存条目摘要和向量。聊天查询与密钥不会写入这份缓存。</p>
   <p class="tip">联网试查或正式发送时，会将符合范围的向量条目正文和最近消息交给此接口。向量与对话分别计费。普通预览不会自动联网。</p>
  </section>
  <section id="vecConfig" class="stack">
   <div class="grid2"><label>最近消息条数<input id="vecD" value="${v.depth}" type="number" min="1" max="1000"></label>
   <label>候选上限 · Top K<input id="vecK" value="${v.topK}" type="number" min="1" max="1000"></label></div>
   <label>相似度阈值<input type="number" id="vecT" min="-1" max="1" step="0.01" value="${v.threshold}"></label>
   <p class="hint">当前共 ${size} 条向量条目，来自 ${books.length} 本已绑定世界书。所有书共用上限，命中后仍检查次级词、冷却和预算。</p>
   <label>检索测试<textarea id="vecText" rows="2">${esc(exampleInputs()[1])}</textarea></label>
   <div class="row">${btn('vectorClear','清除缓存','link','','trash')}${btn('vectorTry','试查','pill','','search')}${btn('vectorCancel','停止检索','pill')}</div>
   <section id="vecOut" hidden></section>
  </section>
  <div class="actionbar">${btn('close','取消')}${btn('vectorSave','保存设置','pill gold')}</div>`);
  $('vecKey').value=vectorSecret;
  const refresh=()=>{const m=$('vecMode').value;$('vecExplain').textContent=({off:'保留常驻及关键词触发。',local:'按字词重叠程度计算余弦相似度，适合离线试用。语义匹配请用向量接口。',remote:'使用所填模型计算语义向量。同一模型的条目向量会在当前页面内复用。'})[m];$('vecOut').hidden=true;
    $('vecConfig').hidden=m==='off';$('vecNet').hidden=m!=='remote';$('dialog').querySelector('[data-go="vectorTry"]').textContent=m==='remote'?'联网试查':'本地试查'};
  $('dialog').querySelector('[data-go="vectorCancel"]').hidden=true;
  $('vecMode').onchange=()=>{const m=$('vecMode').value;$('vecT').value=m===v.mode?v.threshold:m==='remote'?0.65:0.2;refresh()};
  $('vecUrl').oninput=()=>{$('vecKey').value='';testCtrl?.abort()};
  refresh();return
 }
 if(go==='vectorCancel')return testCtrl?.abort();
 if(go==='vectorClear'){await DJVector.clear();compiled=null;remoteBatch=null;$('vecOut').hidden=true;return toast('已清除向量缓存')}
 const {cfg,key}=vecInputs();
 if(go==='vectorSave'){
  testCtrl?.abort();if((vectorSecret&&vectorSecret!==key)||cfg.url!==getVec().url||cfg.model!==getVec().model||getVec().persist&&!cfg.persist)await DJVector.clear();
  vectorSecret=key;lib.vector=cfg;remoteBatch=null;persist();close();return toast('已保存检索设置')
 }
 const query=$('vecText').value.trim();if(!query)return toast('请输入要试查的文字');
 const box=$('vecOut'),stop=$('dialog').querySelector('[data-go="vectorCancel"]'),books=bound(lib.active,lib.team),ctx={history:[{role:'user',content:query}]};
 const ctl=testCtrl=new AbortController();
 el.hidden=true;stop.hidden=false;box.hidden=false;box.textContent='正在计算相似度…';
 try{
   const result=cfg.mode==='remote'?await DJVector.remote(books,ctx,cfg,{key,signal:ctl.signal}):DJVector.rank(books,ctx,cfg);
   box.innerHTML=`<div class="tip">${result.count?'入选 '+result.hits.filter(x=>x.hit).length+' / '+result.count+' 条':'请先给绑定的世界书添加向量条目'}${result.requests?' · '+result.requests+' 次请求，'+result.cached+' 条复用缓存':''}${tipLines(result.warnings)}</div>`+scoreRows(result.hits)
 }catch(e){box.textContent=e.message}
 finally{el.hidden=false;stop.hidden=true;if(testCtrl===ctl)testCtrl=null;box.scrollIntoView({block:'nearest'})}
}
function referencePanel(){
 modal('Tavo 兼容说明','book',`<p class="tip">参考你提供的 Tavo 1.15.0（1150）安装包和公开文档。已核对 6 份内置世界书共 21 条记录，以及一套包含 100 条提示的导出预设。</p>
 <div class="copy"><b>预设与世界书</b><p>读取提示词顺序、归档与开关、角色卡覆盖、群聊提示和深度。世界书支持常驻、关键词、向量、时效、递归与互斥组。提供 CCv3 与 TavoJS 导出。旧版本顺序迁移规则未确认，导入后请核对排列。</p></div>
 <div class="copy"><b>脚本与检索</b><p>EJS 使用独立 QuickJS 环境。执行模板、变量与宏，错误回退为原文。试运行不写入对话。会话和全局变量在成功生成后保存。插件与聊天前端在独立的隔离页面内运行，不能直接读取模型密钥。离线向量采用词频，语义表现取决于所配的向量模型。</p></div>
 <div class="copy"><b>创作与正则</b><p>扩写与 NPC 生成各自请求，不套用聊天预设。离线使用本地模板，导入的扩写指令需连接模型。正则可在接收和编辑时写回结果，也可只处理显示或发送的副本。替换后的 HTML 和 CSS 可直接显示。JavaScript 默认关闭，可单条运行或在「前端与插件」开启本页授权。</p></div>
 <div class="copy"><b>最终请求</b><p>支持三种文本对话协议。原生 Gemini、Claude 会提取开头的系统消息，将后续系统内容按用户消息保留在原位置。Claude 未指定输出长度时使用 4096。服务商默认值、合并分隔符与真实客户端仍待同轮对照。</p></div>
 <p class="hint">在剧情中打开请求预览，选上次请求，再进入请求对照。仅导入脱敏 JSON。比较不包括网络请求头与服务端处理。</p>${btn('close','知道了','pill gold')}`)
}


// 世界写作与角色生成。待选内容和请求仅在本次编辑过程中保留。
let manuscript=null, casting=null, penTask=null;
function quill(){
 lib.forgePrefs??={automatic:false,source:'main',presets:[],selected:'',notes:'',npc:{}};
 return lib.forgePrefs
}
function cancelQuill(){if(penTask){const q=penTask;penTask=null;q.abort()}}
const penLabel=(s='main')=>{
 const a=lib.api,p=genProfile(s);
 return !a.live||s==='offline'?'本地模板 · 不联网':(p.cfg?.name||'未配置')+' · '+(p.cfg?.model||'待选模型')
};
function genProfile(s){
 const a=lib.api;
 const i=s==='main'||s==='offline'||s==null?(a.multi?(a.map[lib.team[0]]??0):a.main):Number(s);
 return {cfg:a.profiles[i],i}
}
function penSources(current,label){
 const choices={main:'跟随对话 · '+penLabel('main'),offline:'始终使用本地模板'};
 if(lib.api.live)lib.api.profiles.forEach((p,i)=>{if(p.model&&p.url)choices[String(i)]=p.name+' · '+p.model});
 const order=['main','offline',...Object.keys(choices).filter(k=>/^\d+$/.test(k))];
 return `<label>${label}<select id="penSource">${order.map(k=>`<option value="${k}" ${k===current?'selected':''}>${esc(choices[k])}</option>`).join('')}</select></label>`
}
function penToggle(id,title,explain,checked){
 return `<div class="penToggle"><div><b>${esc(title)}</b><small>${esc(explain)}</small></div><button type="button" data-go="penToggle" data-id="${id}" aria-pressed="${checked?'true':'false'}" aria-label="${esc(title)}" class="slide" id="${id}"></button></div>`
}
const penLocal=s=>!lib.api.live||s==='offline';
function makePlan(type,ctx,source){
 const {cfg,i}=genProfile(source),loc=penLocal(source),provider=cfg?.provider||'openai';
 const raw=DJForge.build(type,ctx);
 const stream=!!lib.api.stream;
 const params={...(raw.parameters||{})};
 const extra=cfg?.extra||{};
 if('max_tokens' in extra)delete params.max_completion_tokens;
 if('max_completion_tokens' in extra)delete params.max_tokens;
 const req={...params,...extra,model:cfg?.model||'',messages:raw.messages,stream};
 if(!stream)delete req.stream_options;
 if(!req.messages?.length)throw Error('预设没有生成有效的请求，请检查预设条目。');
 const body=DJProvider.build(req,provider);
 return {body,index:i,provider,model:req.model,url:cfg?.url||'',stream,warnings:raw.warnings||[],loc}
}
function penTrace(p){
 return `<details class="notice penTrace"><summary>${p.loc?'查看模型请求试算':'查看本次请求'} · ${esc(providers[p.provider].split(' · ')[0])}</summary>${p.warnings.map(s=>'<p>'+esc(s)+'</p>').join('')}<pre class="raw">${esc(JSON.stringify(p.body,null,2))}</pre></details>`
}
async function penRun(kind,ctx,source,host,auto=false){
 if(penTask)return;
 const local=penLocal(source);
 if(local&&ctx.preset)throw Error('专属预设需要连接模型。可先预览请求，或选择内置模板离线体验。');
 const plan=local?null:makePlan(kind,ctx,source);
 if(!local&&(!plan.url||!plan.model))throw Error('生成接口未配置。请在「API 配置」里填写地址和模型。');
 const ctrl=penTask=new AbortController();
 host.plan=plan;host.offline=local;
 const title=kind==='world'?'正在扩写世界观':'正在生成 NPC';
 const label=auto?'跳过本次生成':'停止生成';
 modal(title,kind==='world'?'feather':'people',`<p class="hint">${esc(penLabel(source))}</p><div class="penBusy"><span></span></div><div id="penStream" role="status">${local?'正在整理设定…':'等待返回…'}</div>${btn(auto?'penSkip':'penStop',label,'pill')}`);
 try{
  if(local)return DJForge.local(kind,ctx);
  const r=await DJProvider.request({...plan,key:secrets[plan.index]||'',signal:ctrl.signal,onDelta:(_,full)=>{
    if(penTask!==ctrl||!$('penStream'))return;
    const div=$('penStream');div.textContent=kind==='world'?full:'已收到 '+full.length+' 个字符';div.scrollTop=div.scrollHeight
  }});
  if(penTask!==ctrl||ctrl.signal.aborted)return;
  return DJForge.decode(kind,r.text,ctx)
 }catch(e){if(!ctrl.signal.aborted)throw e}finally{if(penTask===ctrl)penTask=null}
}
function readWorldForm(){
 const m=manuscript;if(!m)return;
 if($('penTitle')){
  m.name=$('penTitle').value;m.setting=$('penSeed').value;m.genre=$('penGenre').value;
  m.opening=$('penOpening').value;m.time=$('penTime').value;m.place=$('penPlace').value;m.art=Number($('penArt').value);
  m.notes=$('penNotes').value;m.automatic=$('penAuto').getAttribute('aria-pressed')==='true';
  m.selected=$('penPreset').value;m.source=$('penSource').value;
 }
 if($('penResult'))m.result=$('penResult').value
}
let penShelf=null;
function penKeep(){
 if(!manuscript||(!$('penTitle')&&!$('penResult')))return;
 readWorldForm();
 if(manuscript.setting.trim()||manuscript.name.trim()||manuscript.notes.trim())penShelf=manuscript
}
function prepWorld(id,imported){
 const w=imported||(id?world(id):null);
 const existing=w&&!imported&&lib.worlds.some(v=>v.id===w.id);
 const raw=w?.rawSetting||w?.setting||w?.desc||'';
 const q=quill(),ds=w?.creation||q;
 manuscript={id:existing?w.id:'',copy:!existing&&!!id,init:w,name:w?.name||'',genre:w?.genre||'',setting:raw,opening:w?.opening||'',place:w?.place||'',time:w?.time||'',art:w?.art??3,
 automatic:(!existing&&!!id)?true:ds.automatic??q.automatic,selected:ds.selected??q.selected,notes:ds.notes??'',source:ds.source||'main',result:w?.rawSetting?w.setting:'',hasResult:!!w?.rawSetting};
 worldForm()
}
function worldForm(message=''){
 const m=manuscript,q=quill(),selected=q.presets.find(v=>v.id===m.selected);
 const resumable=penShelf&&penShelf!==m&&!m.init;
 const kind=m.id?'编辑世界观':m.copy?'以此为蓝本':'新建世界';
 const list=Object.fromEntries(q.presets.map(p=>[p.id,p.name+' · '+p.items.filter(i=>i.enabled).length+' 条启用']));
 modal(kind,'feather',`${resumable?`<div class="penLine penResume"><span>${esc(short(penShelf.name||penShelf.setting,12))}</span>${btn('penResume','恢复上次草稿','link','','clock')}</div>`:''}<div class="penLine"><span class="penInk">${ic('flower')} 世界原稿</span>${m.hasResult?btn('penOld','查看上次成稿','link','','clock'):(m.setting?'':btn('penSample','填入示例','link','','edit'))}</div>
 <div class="penPair"><label>世界名称<input maxlength="36" id="penTitle" placeholder="如 雾港来信" value="${esc(m.name)}"></label><label>题材（选填）<input maxlength="18" id="penGenre" placeholder="都市奇谭" value="${esc(m.genre)}"></label></div>
 <label>世界观原稿<textarea id="penSeed" rows="5" placeholder="写下一条规则、一个地点，或世界的起源。比如，雨停之前，所有被遗忘的事都会在邮局找到收件人。">${esc(m.setting)}</textarea></label>
 <details class="penDetails"><summary>地点、时间、开场白与封面</summary><div class="stack"><div class="penPair"><label>初始地点<input id="penPlace" maxlength="32" value="${esc(m.place)}"></label><label>时间<input id="penTime" maxlength="32" value="${esc(m.time)}"></label></div>
 <label>开场白<textarea id="penOpening" rows="3" placeholder="留空使用角色开场白">${esc(m.opening)}</textarea></label>
 <label>场景封面<select id="penArt">${options({0:'月下渡口',1:'长安雪夜',2:'星阙云海',3:'山林竹影'},m.art)}</select></label></div></details>
 ${penToggle('penAuto','自动扩写','提交原稿时扩写一次，采用前可以修改。',m.automatic)}
 <div class="penPrefs" id="penConfig" ${m.automatic?'':'hidden'}>
 <div class="penLine"><b>专属扩写预设</b>${btn('penImport','导入预设','link','','import')}</div>
 <select aria-label="专属扩写预设" id="penPreset">${options({'':'内置 · 世界脉络',...list},m.selected)}</select>
 <div class="penMeta">${btn('penCreate','手写预设','link','','plus')}${selected?btn('penExport','导出','link','','download')+btn('penForget','移除','link','','trash'):''}</div>
 <p class="hint">支持 Tavo、酒馆 JSON 和 TXT。用 {{world}} 引用原稿，{{worldName}} 引用世界名。与扮演预设分开保存。</p>
 <label>扩写要求（选填）<textarea id="penNotes" rows="2" maxlength="6000" placeholder="如 细化两座城市的矛盾，保留已有时间线">${esc(m.notes)}</textarea></label>
 ${penSources(m.source,'扩写接口')}
 <p class="hint" id="penPolicy"></p>${!lib.api.live?btn('penConnect','保留草稿，去配置 API','link','','api'):''}<div class="penLine">${btn('penPreview','预览扩写请求','link','','code')}${btn('penSavePlain','直接用原稿','link')}</div>
 </div>
 ${message?'<p role="alert" class="tip penAlert">'+esc(message)+'</p>':''}
 <div class="actionbar penBar">${btn('close','取消')}${btn('penSubmit',m.automatic?'提交并扩写':'保存并使用','pill gold')}</div>`);
 $('dialog').classList.add('wide','penWindow');
 penAdvice();if(message)$('dialog').scrollTop=$('dialog').scrollHeight
}
function penAdvice(){
 if(!$('penPolicy'))return;
 const src=$('penSource').value;
 $('penPolicy').textContent=penLocal(src)?($('penPreset').value?'专属预设已选。请先在大厅的 API 配置中连接模型，本地仅可预览请求。':'离线模板会保留补充文字。使用专属预设推演世界观需连接模型。'):'提交后将原稿与要求发送给所选模型。专属预设可引用用户设定，发送前可预览请求。';
}
function penCollect(){
 readWorldForm();
 const m=manuscript;
 if(!m.setting.trim())throw Error('请先填写世界观原稿');
 if(!m.name.trim())m.name=short(m.setting.trim().split(/[\r\n。！？：，]/)[0]||'未命名世界',10);
 const w={name:m.name.trim(),genre:m.genre.trim()||'自定义世界',place:m.place.trim(),time:m.time.trim(),art:m.art,setting:m.setting.trim(),opening:m.opening.trim()};
 const preset=quill().presets.find(x=>x.id===m.selected)||null;
 const player=personaRaw(lib.worldIdentities?.[m.id])||personaRaw(lib.identityDefault);
 return {world:w,user:player?.name||lib.prefs.name,persona:player?personaText(player):lib.prefs.persona,preset,notes:m.notes.trim(),cast:[],ejs:lib.ejs!==false}
}
function penRemember(){
 const m=manuscript,q=quill();
 const creation={source:m.source,automatic:m.automatic,selected:m.selected||''};
 Object.assign(q,creation);
 return {...creation,notes:m.notes}
}
function commitWorld(expanded){
 const ctx=penCollect(),m=manuscript,raw=ctx.world.setting;
 const value=expanded?m.result?.trim():raw;if(!value)throw Error('请填写要采用的正文');
 const w={...ctx.world,id:m.id||uid(),creation:penRemember(),desc:short(raw.replace(/\s+/g,' '),98),seal:expanded?'扩写':'自建',setting:value};
 if(expanded)w.rawSetting=raw;
 if(m.id)lib.worlds[lib.worlds.findIndex(v=>v.id===m.id)]=w;else lib.worlds.unshift(w);
 lib.active=w.id;personaWorld();persist();if(penShelf===manuscript)penShelf=null;manuscript=null;nav('home');toast(expanded?'已采用扩写稿，原稿保留在世界详情中':'已保存并选用「'+w.name+'」')
}
function worldReview(){
 const m=manuscript;
 modal('核对扩写稿','feather',`<div class="penLine"><b class="penInk">${esc(m.name)}</b><span class="chip">${m.offline===undefined?'已保存':m.offline?'离线扩写':'模型扩写'}</span></div>
 <details class="penDetails" open><summary>世界观原稿 · ${m.setting.trim().length} 字符</summary><p class="copy penOriginal">${esc(m.setting.trim())}</p></details>
 <label>扩写正文 · 可编辑<textarea id="penResult" rows="12">${esc(m.result)}</textarea></label>
 ${m.plan?penTrace(m.plan):'<p class="hint">采用后，正文将作为场景设定进入对话。</p>'}
 <div class="penLine">${btn('penBack','修改原稿','link','','edit')}${btn('penAgain','重新扩写','link','','swap')}</div>
 <div class="actionbar penBar">${btn('penSavePlain','使用原稿')+btn('penAccept','采用并使用','pill gold')}</div>`);
 $('dialog').classList.add('wide','penWindow')
}
async function penExpand(){
 const ctx=penCollect(),m=manuscript;
 try{
  const result=await penRun('world',ctx,m.source,m);
  if(!result||manuscript!==m)return;
  m.result=result;m.hasResult=true;worldReview()
 }catch(e){worldForm(e.message||'扩写失败，原稿已保留')}
}
function penAdd(input,name){
 const p=DJForge.parse(input,name);p.id='exp-'+uid();
 if(quill().presets.some(x=>x.name===p.name))p.name+=' · '+(quill().presets.length+1);
 quill().presets.unshift(p);manuscript.selected=p.id;manuscript.automatic=true;
 persist();worldForm();$('penPreset').scrollIntoView({block:'center'});toast('已导入专属预设 · '+p.name)
}
function penReadFile(){
 readWorldForm();const m=manuscript;
 const f=$('fileForge');f.value='';
 f.onchange=async()=>{
   const file=f.files?.[0];if(!file)return;
   try{
    if(file.size>50000000)throw Error('预设过大，请分批整理');
    const txt=(await file.text()).replace(/^\uFEFF/,'');
    if(manuscript!==m||!$('penTitle'))return;
    if(/\.json$/i.test(file.name)){let obj;try{obj=JSON.parse(txt)}catch{throw Error('JSON 格式有误，请检查文件')}penAdd(obj,file.name)}
    else penAdd(txt,file.name)
   }catch(e){toast(e.message)}
 };
 f.click()
}
function penCustom(){
 readWorldForm();
 modal('手写扩写预设','edit',`<label>预设名称<input id="penNewName" maxlength="64" value="我的世界扩写"></label>
 <label>专属指令<textarea id="penNewText" rows="8">请以《{{worldName}}》为背景，扩写下面这段原稿。
保留已知事实，补充地理、社会习俗、两股互相制约的势力与一个悬念。只返回完整的世界设定。
{{world}}</textarea></label><p class="hint">原稿引用可用 {{world}} 或 {{input}}，玩家姓名用 {{user}}。</p>
 <div class="actionbar">${btn('penBack','返回')+btn('penCreateSave','保存预设','pill gold')}</div>`)
}
function penPreview(kind){
 const isW=kind==='world';
 const ctx=isW?penCollect():npcCollect();
 const source=isW?manuscript.source:casting.source;
 const plan=makePlan(kind,ctx,source);
 modal(isW?'扩写请求':'NPC 生成请求','code',`<p class="hint">仅作预览，不会发送。${esc(penLabel(source))}</p>${plan.warnings.map(s=>'<p class="tip">'+esc(s)+'</p>').join('')}
 <pre class="raw">${esc(JSON.stringify(plan.body,null,2))}</pre>${btn(isW?'penBack':'penNPCBack','返回编辑','pill gold')}`);
 $('dialog').classList.add('wide')
}

function npcDefaults(wid){
 return {count:1,auto:false,notes:'',source:'main',...(quill().npc[wid]||{})}
}
function newCasting(inScene){
 const s=inScene?playing:null,wid=s?.wid||lib.active;
 return {...npcDefaults(wid),s,wid,brief:$('say')?.value||'',results:[],excluded:[]}
}
function openCasting(){
 if(failed&&!$('scene').hidden)return toast('请先处理未完成的对话，再添加 NPC');
 casting=newCasting(!$('scene').hidden);
 npcForm()
}
function npcCollect(){
 const d=casting,s=d.s;
 if($('npcCount')){
  d.count=Number($('npcCount').value);d.auto=$('penSpawn').getAttribute('aria-pressed')==='true';
  d.notes=$('npcNotes').value.trim();d.source=$('penSource').value
 }
 const cast=s?s.ids.map(char):team();
 const scene=s?filteredPrompt(s,'',historyOf(s,''),cast).history.slice(-4).map(v=>v.content).join('\n').slice(-2000):'';
 return {world:world(d.wid),cast,count:d.count,notes:d.notes,scene,user:s?.name||lib.prefs.name,existing:[...roster().map(v=>v.name),...d.excluded],persona:'',ejs:false}
}
function saveNPCSettings(){
 const d=casting;
 quill().npc[d.wid]={count:d.count,auto:d.auto,notes:d.notes,source:d.source};
 persist()
}
function npcHint(){
 if(!$('npcHint'))return;
 const local=penLocal($('penSource').value);
 $('npcHint').textContent=local?'离线模板按题材与地点组合人物，补充要求原样写入设定。':'每批只请求一次。模型会收到世界观、登场角色与用户姓名和要求'+(casting.s?'，以及最近 4 条消息的末尾 2000 个字符。':'。')
}
function npcForm(error=''){
 const d=casting,w=world(d.wid);
 const members=(d.s?.ids||lib.team).map(char).filter(v=>v?.generated);
 modal('随机 NPC','people',`<div class="penScape" style="--pic:${art(w)}"><span>${esc(w.genre)}</span><b>${esc(w.name)}</b><small>${esc(w.place||'故事开端')} · ${d.s?'剧情中':'穿越前'}</small></div>
 ${members.length?'<details class="penDetails"><summary>已登场的 NPC · '+members.length+'</summary>'+members.map(v=>`<section class="penFig"><b>${esc(v.name)} · ${esc(v.title)}</b><p>${esc([v.desc,v.personality,v.scenario].filter(Boolean).join('\n'))}</p>${btn('penGetCard','导出角色卡','link',v.id,'download')}</section>`).join('')+'</details>':''}
 <div class="penPair"><label>生成数量<select id="npcCount">${options({1:'1 位',2:'2 位',3:'3 位',4:'4 位',5:'5 位'},d.count)}</select></label>${penSources(d.source,'生成接口')}</div>
 <label>人物要求（选填）<textarea rows="3" id="npcNotes" maxlength="3000" placeholder="如 一位在码头守夜的药师，正在找一封迟到的信">${esc(d.notes)}</textarea></label>
 <div class="penLine"><span class="hint" id="npcHint"></span>${btn('penNPCPreview','预览请求','link','','code')}</div>
 ${penToggle('penSpawn','穿越时自动生成','仅此世界的新开局生效。临时角色随存档保留，读档不重抽。',d.auto)}
 ${error?'<p role="alert" class="tip">'+esc(error)+'</p>':''}
 <div class="actionbar penBar">${btn('penNPCSave','保存设置')+btn('penRoll','生成 NPC','pill gold','','star')}</div>`);
 npcHint();if(error)$('dialog').scrollTop=$('dialog').scrollHeight
}
function npcPick(){
 const d=casting;
 const block=d.results.map((v,i)=>`<section class="penFig">
 <div class="penLine"><div class="penWho"><span>${esc(Array.from(v.name)[0])}</span><div><b>${esc(v.name)}</b><small>${esc(v.title)}</small></div></div>
 <button type="button" class="slide" data-go="penToggle" data-id="penPick${i}" id="penPick${i}" aria-pressed="true" aria-label="选用${esc(v.name)}"></button></div>
 <p>${esc(v.desc)}</p>${v.personality?'<p><em>性格</em>'+esc(v.personality)+'</p>':''}${v.scenario?'<p><em>处境</em>'+esc(v.scenario)+'</p>':''}
 ${v.opening?'<blockquote>「'+esc(v.opening)+'」</blockquote>':''}
 <details class="penDetails"><summary>修改角色</summary><div class="stack">
 <div class="penPair"><label>姓名<input id="penName${i}" value="${esc(v.name)}" maxlength="32"></label><label>身份<input id="penJob${i}" value="${esc(v.title)}" maxlength="72"></label></div>
 ${[['desc','人物介绍与目标'],['personality','性格'],['scenario','处境'],['opening','初遇台词']].map(([k,t])=>`<label>${t}<textarea id="pen${k}${i}" rows="${k==='desc'?4:2}">${esc(v[k])}</textarea></label>`).join('')}
 </div></details></section>`).join('');
 modal('选择登场人物','people',`<div class="penLine"><span class="hint">${d.offline?'本地模板':'模型生成'} · 生成 ${d.results.length} / ${d.count} 位</span>${btn('penRoll','换一批','link','','swap')}</div>
 ${block}${d.plan?penTrace(d.plan):''}
 ${d.s?'<p class="hint">加入本次剧情，后续对话将使用新人物设定。</p>':`<label>加入方式<select id="penMode">${options({append:'加入现有阵容',replace:'仅让选中的 NPC 登场',archive:'保存到角色档案，暂不登场'},'append')}</select></label>`}
 <p class="hint">${!lib.api.live?'本地试演不消耗模型额度。':lib.api.multi?'新角色沿用首位角色的接口，可在 API 配置里调整。全员回复时，每位角色会增加一次对话请求。':'共用同一接口时，所有人物在一轮内回应。'}</p>
 <div class="actionbar penBar">${btn('penNPCBack','返回设置')+btn('penNPCAdd',d.s?'加入剧情':'保存选中人物','pill gold')}</div>`);
 $('dialog').classList.add('wide','penWindow')
}
function npcItems(){
 const d=casting,arr=[];
 for(const [i,r] of d.results.entries()){
   if($('penPick'+i).getAttribute('aria-pressed')!=='true')continue;
   const v={name:$('penName'+i).value.trim(),title:$('penJob'+i).value.trim()||'偶遇之人'};
   for(const k of ['desc','personality','scenario','opening'])v[k]=$('pen'+k+i).value.trim();
   if(!v.name||!(v.desc||v.personality||v.scenario||v.opening))throw Error('请填写姓名和人物设定');
   arr.push(v)
 }
 if(!arr.length)throw Error('请至少选用一位 NPC');
 const names=new Set([...(d.s?.ids||[]).map(char),...roster()].map(c=>c.name.trim().toLowerCase()));
 names.add((d.s?.name||lib.prefs.name).trim().toLowerCase());
 for(const v of arr){
   const k=v.name.toLowerCase();if(names.has(k))throw Error('「'+v.name+'」与已有姓名重复，请在修改角色中更名');names.add(k)
 }
 return arr
}
function makeNpcs(list,session=null){
 const index=lib.api.map[session?.ids?.[0]||lib.team[0]]??0;
 return list.map(v=>{
  const c={...v,id:'n'+uid(),generated:true,origin:casting.wid};
  if(index)lib.api.map[c.id]=index;
  return c
 })
}
function npcJoin(){
 const d=casting,mode=$('penMode')?.value||'append';
 const arr=makeNpcs(npcItems(),d.s),ids=arr.map(c=>c.id);
 if(d.s){
   if(playing!==d.s)throw Error('当前旅途已变更，请重新生成');
   d.s.guests=[...(d.s.guests||[]),...arr];d.s.ids.push(...ids);
   lastPlans=null;compiled=null;
   close();saveRound();drawScene();if($('say'))$('say').value=d.brief;
 }else{
   lib.cast.unshift(...arr);
   if(mode==='replace')lib.team=ids;else if(mode!=='archive')lib.team.push(...ids);
   persist();nav('cast')
 }
 casting=null;toast(arr.length+' 位 NPC 已'+(mode==='archive'?'存入档案':'加入阵容'))
}
function cardExport(id){
 const c=char(id);if(!c)return;
 const data={name:c.name,description:c.desc,personality:c.personality||'',scenario:c.scenario||'',first_mes:c.opening||'',mes_example:'',creator_notes:'',system_prompt:'',post_history_instructions:'',alternate_greetings:[],tags:[c.title||'NPC'],creator:'渡界',character_version:'1.0',extensions:{},title:c.title};
 download({spec:'chara_card_v2',spec_version:'2.0',data},c.name+'_角色卡.json')
}
async function npcRoll(auto=false){
 const d=casting,ctx=npcCollect();
 if(!auto)saveNPCSettings();
 try{
  const result=await penRun('npc',ctx,d.source,d,auto);
  if(!result||d!==casting)return;
  if(auto){
    const guests=makeNpcs(result);casting=null;boot(guests);
    toast('本次旅途新登场 · '+guests.map(v=>v.name).join('、'));return
  }
  d.results=result;d.excluded.push(...result.map(x=>x.name));d.excluded=d.excluded.slice(-20);npcPick()
 }catch(e){
  if(auto)return modal('开局 NPC 未生成','people',`<p class="tip">${esc(e.message||'生成失败')}</p><div class="actionbar">${btn('penSkip','直接穿越')+btn('penRetry','重试生成','pill gold')}</div>`);
  npcForm(e.message||'生成失败，请调整设置后重试')
 }
}
function penStart(){
 if(!npcDefaults(lib.active).auto)return boot();
 if(lib.api.live)configured(lib.api,lib.team);
 casting=newCasting(false);return npcRoll(true)
}
function penAct(go,id,el){
 if(go==='penStop'){cancelQuill();return $('dlgTitle').textContent.includes('扩写')?worldForm('已停止，原稿未修改'):npcForm('已停止生成')}
 if(go==='penSkip'){cancelQuill();casting=null;return boot()}
 if(penTask)return;
 switch(go){
 case 'penToggle':{
  const enabled=el.getAttribute('aria-pressed')!=='true';
  el.setAttribute('aria-pressed',enabled?'true':'false');
  if(id==='penAuto'){
   $('penConfig').hidden=!enabled;
   $('dialog').querySelector('[data-go=penSubmit]').textContent=enabled?'提交并扩写':'保存并使用';
   if(enabled)$('penConfig').scrollIntoView({block:'nearest',behavior:'smooth'})
  }return}
 case 'penNew':return prepWorld();
 case 'penResume':if(penShelf){manuscript=penShelf;penShelf=null;return worldForm()}return;
 case 'penConnect':penKeep();startAPI();return toast('已暂存本页草稿。配置后点「写世界观」恢复。');
 case 'penEdit':return prepWorld(id||lib.active);
 case 'penSample':{
  if($('penTitle').value.trim()||$('penSeed').value.trim())return toast('已有原稿，示例未覆盖你的内容');$('penTitle').value='雾港来信';
  if(!$('penSeed').value.trim())$('penSeed').value='雾港的人用记忆换船票。昨夜，一艘失踪二十年的邮船忽然靠岸，甲板上没有一个人，所有信封上都写着今天的日期。';
  if(!$('penPlace').value.trim())$('penPlace').value='旧邮局';
  if(!$('penGenre').value.trim())$('penGenre').value='都市奇谭';
  return}
 case 'penImport':return penReadFile();
 case 'penCreate':return penCustom();
 case 'penCreateSave':return penAdd({name:$('penNewName').value.trim()||'手写扩写预设',prompt:$('penNewText').value},'手写扩写预设.txt');
 case 'penExport':{
  readWorldForm();const p=quill().presets.find(v=>v.id===manuscript.selected);
  if(p)download(DJPreset.export(p),p.name+'.json');return}
 case 'penForget':{
  readWorldForm();const p=quill().presets.find(v=>v.id===manuscript.selected);
  if(p)modal('移除扩写预设','trash',`<p class="copy">从专属预设中移除「${esc(p.name)}」？已生成的世界不受影响。</p><div class="actionbar">${btn('penBack','取消')+btn('penDelete','确认移除','pill gold',p.id)}</div>`);return}
 case 'penDelete':{
  const q=quill();q.presets=q.presets.filter(p=>p.id!==id);if(penShelf?.selected===id)penShelf.selected="";
  if(q.selected===id)q.selected='';
  for(const w of lib.worlds)if(w.creation?.selected===id)w.creation.selected='';
  manuscript.selected='';persist();return worldForm()}
 case 'penPreview':return penPreview('world');
 case 'penBack':readWorldForm();return worldForm();
 case 'penOld':readWorldForm();return worldReview();
 case 'penSavePlain':return commitWorld(false);
 case 'penAccept':return commitWorld(true);
 case 'penSubmit':readWorldForm();return manuscript.automatic?penExpand():commitWorld(false);
 case 'penAgain':return penExpand();
 case 'penNPC':return openCasting();
 case 'penNPCAdd':return npcJoin();
 case 'penNPCBack':return npcForm();
 case 'penNPCPreview':return penPreview('npc');
 case 'penNPCSave':npcCollect();saveNPCSettings();close();if(!casting.s)nav(current,true);return toast('已保存「'+world(casting.wid).name+'」的 NPC 设置');
 case 'penRoll':return npcRoll();
 case 'penRetry':return penStart();
 case 'penGetCard':return cardExport(id)
 }
}
$('dialog').addEventListener('change',e=>{
 if(e.target.id==='penSource')return $('penPolicy')?penAdvice():npcHint();
 if(e.target.id==='penPreset'){
  readWorldForm();worldForm();$('penPreset').scrollIntoView({block:'center'})
 }
});

// 正则分组与触发。只执行正则，交互文档交给独立渲染器。
const rxStages={user:'用户输入',assistant:'角色回复',world:'世界书',reasoning:'推理文本',preset:'预设提示词'};
const rxTiming={display:'仅显示',send:'仅发送',sendAndDisplay:'发送与显示',receive:'接收时写入',editAndReceive:'接收与编辑时写入'};
const rxCodes={user:1,assistant:2,world:5,preset:7,reasoning:6,slash:3};
const rxPlacement={1:'user',user:'user',userinput:'user',input:'user',2:'assistant',assistant:'assistant',aioutput:'assistant',ai:'assistant',char:'assistant',character:'assistant',3:'slash',slash:'slash',5:'world',lorebook:'world',world:'world',worldinfo:'world',6:'reasoning',reasoning:'reasoning',7:'preset',preset:'preset',prompt:'preset'};
const rxNativeKeys={1:'user',2:'char',5:'lorebook',6:'reasoning',7:'preset'};
const rxDepth=v=>v==null||v===''||!(Number(v)>=0)||!Number.isFinite(+v)?null:Math.floor(+v);
const rxOff=v=>v===false||v===0||v==='false';
const rxOn=v=>v===true||v===1||v==='true';
function rxRead(row,off=false){
 const raw=row.placements??row.placement??row.targets??['assistant'];
 const scopes=[...new Set((Array.isArray(raw)?raw:[raw]).map(k=>{const key=String(k).toLowerCase().replace(/[\s_-]/g,'');return Object.hasOwn(rxPlacement,key)?rxPlacement[key]:String(k)}))];
 const subst=row.substitution??row.substituteRegex??0;
 const timing=typeof row.timing==='string'?row.timing:(rxOn(row.promptOnly)&&rxOn(row.markdownOnly)?'sendAndDisplay':rxOn(row.promptOnly)?'send':rxOn(row.markdownOnly)?'display':rxOn(row.runOnEdit)?'editAndReceive':Object.hasOwn(row,'promptOnly')&&Object.hasOwn(row,'markdownOnly')?'receive':Array.isArray(row.placements)?'display':'sendAndDisplay');
 const trims=row.trimStrings??[];
 return {
  scriptName:String(row.scriptName??row.name??row.title??'未命名规则'),findRegex:String(row.findRegex??row.pattern??row.regex??row.find??''),replaceString:String(row.replaceString??row.replacement??row.replace??''),
  disabled:!!off||rxOn(row.disabled)||rxOff(row.enabled),placement:scopes.map(k=>Object.hasOwn(rxCodes,k)?rxCodes[k]:k),timing,
  substituteRegex:subst==='escaped'?2:subst==='raw'?1:[0,1,2].includes(Number(subst))?Number(subst):0,
  trimStrings:(Array.isArray(trims)?trims:String(trims).split(/\r?\n/)).filter(x=>typeof x==='string'&&x),
  minDepth:rxDepth(row.minDepth),maxDepth:rxDepth(row.maxDepth)
 }
}
function rxDump(r){
 const {timing,rxGroupId,...rest}=r;
 return {...rest,markdownOnly:timing==='display'||timing==='sendAndDisplay',promptOnly:timing==='send'||timing==='sendAndDisplay',runOnEdit:timing==='editAndReceive',...(timing==='receive'||timing==='editAndReceive'?{timing}:{})}
}
function rxNativeEntry(row){
 const r=rxRead(row);
 return {name:r.scriptName,findRegex:r.findRegex,replaceString:r.replaceString,trimStrings:r.trimStrings.slice(),
  placements:r.placement.map(p=>rxNativeKeys[p]||String(p)),timing:r.timing,substitution:['none','raw','escaped'][r.substituteRegex],
  minDepth:r.minDepth,maxDepth:r.maxDepth,enabled:!r.disabled}
}
function rxSplit(data,filename='导入规则'){
 const groups=[];let count=0,visited=0;
 const fallback=filename.split(/[\\/]/).pop().replace(/\.json(?:\.txt)?$/i,'')||'导入规则';
 function group(name,off){
  const g={name:String(name||fallback).slice(0,180),enabled:!off,entries:[]};
  groups.push(g);return g
 }
 function visit(node,parent=null,off=false,depth=0){
  if(!node||typeof node!=='object'||depth>10)return;
  if(++visited>15000)throw Error('正则数据层级过多');
  if(Array.isArray(node)){
   const own=parent||group(null,off);
   for(const row of node)visit(row,own,off,depth+1);return
  }
  if(typeof node.findRegex==='string'||typeof node.pattern==='string'&&(node.replacement!=null||node.replaceString!=null||node.replace!=null||node.placements!=null)||typeof node.find==='string'&&typeof node.replace==='string'||typeof node.regex==='string'&&(node.replacement!=null||node.replaceString!=null||node.replace!=null)){
   if(++count>1000)throw Error('每次最多导入 1000 条正则，请拆分文件');
   (parent||group(null,off)).entries.push(rxRead(node));return
  }
  const disable=off||rxOff(node.enabled)||rxOn(node.disabled);
  let own=parent;
  if(node.entries||node.rules||node.scripts||node.regex_scripts||node.regexEntries||node.regexScripts){
   own=group(node.name||node.title||parent?.name,disable);
  }
  for(const key of ['regex_scripts','regexScripts','regexEntries','regexes','regex','scripts','extensions','data','entries','rules','groups','payload','preset','character']){
   const v=node[key];if(typeof v!=='object'||!v)continue;
   visit(key==='entries'&&!Array.isArray(v)?Object.values(v):v,own,disable,depth+1)
  }
 }
 visit(data);return groups.filter(g=>g.entries.length)
}
function regexExtract(data){return rxSplit(data).flatMap(g=>g.entries.map(r=>g.enabled?r:{...r,disabled:true}))}
function rxGroupDefs(){
 return [{id:0,name:'默认组',scope:'global',enabled:lib.regexDefaultEnabled!==false},...(lib.regexGroups||[])]
}
function rxBound(g,c={}){
 const s=g.scope||'global';
 if(s==='global')return true;
 const id=s.slice(2);
 return s.startsWith('w:')?id===(c.wid??lib.active):s.startsWith('c:')?(c.ids??lib.team??[]).includes(id):
    s.startsWith('p:')?id===(c.presetId??lib.preset):s.startsWith('u:')?id===(c.identity??lib.identity):false
}
function rxBuckets(ctx={},activeOnly=false){
 const groups=rxGroupDefs().filter(g=>!activeOnly||g.enabled!==false&&rxBound(g,ctx)).map(g=>({...g,entries:[]}));
 const map=new Map(groups.map(g=>[g.id,g]));
 for(const row of lib.regexScripts||[])if(row)map.get(row.rxGroupId??0)?.entries.push(row);
 return groups
}
function rxNativeGroups(ctx={},activeOnly=false){
 return rxBuckets(ctx,activeOnly).filter(g=>g.id||g.entries.length).map(g=>({id:g.id,name:g.name,entries:g.entries.map(rxNativeEntry)}))
}
function rxCurrentRules(ctx={}){
 const grouped=lib.regexGroups?.length||lib.regexDefaultEnabled===false;
 const rules=grouped?rxBuckets(ctx,true).flatMap(g=>g.entries):lib.regexScripts||[];
 return ctx.rules?.length?[...rules,...ctx.rules]:rules
}
function rxNewGroup(name,scope='global',enabled=true){
 const groups=lib.regexGroups??=[];
 const id=groups.reduce((n,g)=>Math.max(n,g.id),lib.regexSerial||0)+1;
 const g={id,name,enabled,scope};lib.regexSerial=id;groups.push(g);return g
}
function rxInstall(group,scope='global',enabled=group.enabled!==false){
 const g=rxNewGroup(group.name,scope,enabled);
 let invalid=0;
 for(const entry of group.entries){
  const r=rxRead(entry);r.rxGroupId=g.id;
  try{if(!Object.hasOwn(rxTiming,r.timing))throw Error();rxValidate(r)}
  catch{r.disabled=true;invalid++}
  rxPool().push(r)
 }
 return {g,invalid}
}
function rxCardImport(c){
 if(!c?.id||!c.embeddedRegex)return 0;
 let n=0;
 try{
  for(const group of rxSplit(c.embeddedRegex,c.name+' · 角色正则')){
   rxInstall(group,'c:'+c.id,false);n+=group.entries.length
  }
 }catch{}
 return n
}
const rxCardButton=c=>{
 const groups=(lib.regexGroups||[]).filter(g=>g.scope==='c:'+c.id);
 if(!groups.length)return '';
 return btn('rxCard','角色正则 · '+groups.filter(g=>g.enabled).length+' / '+groups.length+' 组启用','link',groups[0].id,'code')
}
function rxExpand(s,c,mode=1,max=2000000){
 let sum=0;
 return !mode?s:s.replace(/\{\{\s*(user|char|bot|group|charIfNotGroup|groupNotMuted|userName|charName|persona|scenario|description|charDescription|input|lastUserMessage|lastCharMessage|lastMessage|time|isoTime|date|isoDate|weekday)\s*\}\}/gi,(whole,k)=>{
  const a=k.toLowerCase();
  let v={user:c.user,username:c.user,char:c.char,charname:c.char,bot:c.char,group:c.group||c.char,groupnotmuted:c.groupNotMuted||c.group||c.char,charifnotgroup:c.isGroup?(c.group||c.char):c.char,
   persona:c.persona,scenario:c.scenario,description:c.description,chardescription:c.description,input:c.input,
   lastusermessage:c.lastUserMessage??c.input,lastcharmessage:c.lastCharMessage,lastmessage:c.lastMessage??c.input}[a];
  if(['time','isotime','date','isodate','weekday'].includes(a)){
   const d=new Date(c.now??Date.now()),pad=n=>String(n).padStart(2,'0');
   v=a==='date'?d.toLocaleDateString('zh-CN'):a==='isodate'?d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()):a==='weekday'?d.toLocaleDateString('zh-CN',{weekday:'long'}):pad(d.getHours())+':'+pad(d.getMinutes())
  }
  if(v==null)return whole;
  if((sum+=String(v).length)>max)throw Error('宏展开后过长');
  return mode===2?String(v).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'):String(v)
 })
}
const rxPrograms=new Map();
function rxCompile(raw,c={},mode=0){
 if(!raw||raw.length>8192)throw Error('匹配式需在 1 到 8192 字符之间');
 let src=raw,flags='',end=raw.lastIndexOf('/');
 if(raw[0]==='/'&&end>0){flags=raw.slice(end+1);src=raw.slice(1,end)}
 if(/[^dgimsuy]/.test(flags)||new Set(flags).size!==flags.length)throw Error('可用标记 g、i、m、s、u、y、d，不能重复');
 src=rxExpand(src,c,mode,8192);
 const key=flags+'|'+src;if(rxPrograms.has(key))return rxPrograms.get(key);
 if(!src||src.length>8192)throw Error('匹配式为空或过长');
 const unicode=flags.includes('u'),ignore=flags.includes('i'),atomFlags=flags.replace(/[dgy]/g,'')+'y';
 let i=0,groups=0,count=0;
 const names=Object.create(null),bk=[];
 const named=()=>{const j=src.indexOf('>',i),name=src.slice(i,j);if(j<0||!name||/[^\p{L}\p{N}_$]/u.test(name)||/^\d/.test(name))throw Error('命名分组格式有误');i=j+1;return name};
 function atom(lvl){
  const start=i,ch=src[i++];
  if(ch==='('){
   let capture=true,look=false,invert=false,back=false,name='';
   if(src[i]==='?'){
    ++i;capture=false;
    if(src[i]===':')i++;
    else if(src[i]==='<'&&!['=','!'].includes(src[i+1])){++i;name=named();capture=true}
    else{
     if(src[i]==='<'){back=true;i++}
     if(!['!','='].includes(src[i]))throw Error('暂不支持此分组语法');
     look=true;invert=src[i++]==='!'
    }
   }
   const ref=capture?++groups:0;
   if(groups>64)throw Error('捕获组超过 64 个');
   if(name){if(Object.hasOwn(names,name))throw Error('分组重名');names[name]=ref}
   const body=parse(lvl+1);
   if(src[i++]!==')')throw Error('缺少右括号');
   return {op:'group',ref,body,look,invert,back}
  }
  if(ch==='['){
   while(i<src.length&&src[i]!==']'){if(src[i]==='\\')i++;i++}
   if(src[i++]!==']')throw Error('缺少右方括号')
  }else if(ch==='\\'){
   const a=src[i++];
   if(!a)throw Error('反斜杠后缺少内容');
   if(/[1-9]/.test(a)||a==='k'&&src[i]==='<'){
    let ref;
    if(a==='k'){i++;ref=named()}else{while(/\d/.test(src[i]||''))i++;ref=Number(src.slice(start+1,i))}
    const node={op:'backref',ref};bk.push(node);return node
   }
   if(unicode&&/[pPu]/.test(a)&&src[i]==='{'){
    const j=src.indexOf('}',i);
    if(j<0||!/^[a-zA-Z0-9_=]+$/.test(src.slice(i+1,j)))throw Error('Unicode 字符格式有误');i=j+1
   }else if(a==='u'&&/^[A-Fa-f0-9]{4}/.test(src.slice(i,i+4)))i+=4;
   else if(a==='x'&&/^[a-fA-F0-9]{2}/.test(src.slice(i,i+2)))i+=2;
   else if(a==='c'&&/[a-zA-Z]/.test(src[i]||''))i++;
  }else if('*+?'.includes(ch)||ch==='{'&&/^\d+(?:,\d*)?\}/.test(src.slice(i)))throw Error('量词前缺少内容');
  else if(unicode&&src.codePointAt(start)>65535)i++;
  let re;
  try{re=new RegExp(src.slice(start,i),atomFlags)}catch{throw Error('字符或转义格式有误')}
  return {op:'test',re,anchor:ch==='^'||ch==='$'||ch==='\\'&&/[bB]/.test(src[start+1])}
 }
 function parse(lvl){
  if(lvl>30)throw Error('括号嵌套过深');
  const branches=[[]];
  while(i<src.length&&src[i]!==')'){
   if(++count>4096)throw Error('匹配式过于复杂');
   if(src[i]==='|'){i++;branches.push([]);continue}
   const first=groups+1,a=atom(lvl),q=src[i];
   let min=1,max=1,repeated=false;
   if(q==='*'||q==='+'||q==='?'){i++;min=q==='+'?1:0;max=q==='?'?1:Infinity;repeated=true}
   else if(q==='{'){
    const m=/^\{(\d+)(,(\d*))?\}/.exec(src.slice(i));if(m){i+=m[0].length;min=+m[1];max=!m[2]?min:m[3]?+m[3]:Infinity;repeated=true}
   }
   if(repeated){
    if(min>max||a.anchor||a.look)throw Error('该量词范围无效');
    const lazy=src[i]==='?';if(lazy)i++;
    a.quant={min,max,lazy,first,last:groups}
   }
   branches[branches.length-1].push(a)
  }return branches
 }
 const ast=parse(0);if(i!==src.length)throw Error('出现多余的右括号');
 for(const n of bk){if(typeof n.ref==='string')n.ref=names[n.ref];if(!n.ref||n.ref>groups)throw Error('没有找到引用的捕获组')}
 function codeOf(tree,next,dir){
  let head;
  for(let b=tree.length-1;b>=0;b--){
   let pc=next;
   for(const a of dir>0?[...tree[b]].reverse():tree[b]){
    const q=a.quant,repeat=q&&{op:'repeat',...q,next:pc};
    let tail=q?{op:'again',next:repeat}:pc;
    if(a.op==='group'){
     if(a.look){const d=a.back?-1:1;tail={op:'look',invert:a.invert,body:codeOf(a.body,null,d),d,next:tail}}
     else{
      if(a.ref)tail={op:'save',slot:a.ref*2+(dir>0?1:0),next:tail};
      tail=codeOf(a.body,tail,dir);
      if(a.ref)tail={op:'save',slot:a.ref*2+(dir>0?0:1),next:tail}
     }
    }else tail={...a,next:tail};
    if(q){repeat.body=tail;pc=repeat}else pc=tail
   }
   head=b===tree.length-1?pc:{op:'choice',first:pc,other:head}
  }return head
 }
 const code=codeOf(ast,null,1),global=flags.includes('g'),sticky=flags.includes('y');
 function apply(text,fn,budget){
  const stop=()=>{throw Error('匹配过于耗时，已保留原文')};
  const step=(p,d)=>p+d*(unicode&&(d===1?text.codePointAt(p)>65535:p>1&&text.codePointAt(p-2)>65535)?2:1);
  let fuel=Math.min(2200000,budget?.fuel??2200000),remaining=fuel;
  const deadline=Math.min(Date.now()+110,budget?.deadline??Infinity),maxStack=Math.min(80000,1200000/(groups+1));
  function run(pc,p,s,dir){
   let mark=null;const alt=[];
   while(pc){
    if(--fuel<0||(!(fuel&2047)&&Date.now()>deadline)||alt.length>maxStack)stop();
    if(pc.op==='test'){
     const index=dir>0||pc.anchor?p:step(p,-1);
     pc.re.lastIndex=index;
     if(index>=0&&pc.re.test(text)){p=dir>0?pc.re.lastIndex:index;pc=pc.next;continue}
    }else if(pc.op==='save'){s=s.slice();s[pc.slot]=p;pc=pc.next;continue}
    else if(pc.op==='choice'){alt.push([pc.other,p,s,mark]);pc=pc.first;continue}
    else if(pc.op==='repeat'){
     const n=mark?.key===pc?mark.n:0,prev=n?mark.prev:mark;
     if(n>=pc.max){mark=prev;pc=pc.next;continue}
     let fresh=s;
     if(pc.first<=pc.last){fresh=s.slice();fresh.fill(undefined,pc.first*2,pc.last*2+2)}
     const inner={key:pc,n:n+1,at:p,prev};
     if(n>=pc.min){
      if(pc.lazy){alt.push([pc.body,p,fresh,inner]);mark=prev;pc=pc.next;continue}
      alt.push([pc.next,p,s,prev])
     }
     s=fresh;mark=inner;pc=pc.body;continue
    }else if(pc.op==='again'){
     if(mark.at!==p||mark.n<=pc.next.min){pc=pc.next;continue}
    }else if(pc.op==='look'){
     const matched=run(pc.body,p,s,pc.d);
     if(Boolean(matched)!==pc.invert){if(matched)s=matched.s;pc=pc.next;continue}
    }else if(pc.op==='backref'){
     const idx=pc.ref*2,x=s[idx],y=s[idx+1],v=x==null||y==null?'':text.slice(x,y),at=dir>0?p:p-v.length;
     fuel-=v.length;
     const val=text.slice(at,at+v.length);
     if(at>=0&&(ignore?val.toLowerCase()===v.toLowerCase():val===v)){p+=dir*v.length;pc=pc.next;continue}
    }
    if(!alt.length)return null;
    [pc,p,s,mark]=alt.pop()
   }
   return {p,s}
  }
  let cursor=0,out='',hits=0;
  try{
   for(let i=0;i<=text.length;){
    const result=run(code,i,[],1);
    if(!result){if(sticky)break;i=step(i,1);continue}
    const {p,s}=result,match=[text.slice(i,p)];
    for(let k=1;k<=groups;k++)match.push(s[2*k]==null?'':text.slice(s[2*k],s[2*k+1]));
    out+=text.slice(cursor,i)+fn(match,names,i,p);
    if(++hits>25000||out.length>2000000)throw Error('替换结果过长，已保留原文');
    cursor=p;if(!global)break;i=p>i?p:step(i,1)
   }
   return {text:out+text.slice(cursor),hits}
  }finally{if(budget)budget.fuel-=remaining-Math.max(0,fuel)}
 }
 if(rxPrograms.size>=48)rxPrograms.delete(rxPrograms.keys().next().value);rxPrograms.set(key,apply);return apply
}

function rxFits(r,stage,channel,depth){
 if(r.disabled||!r.placement.includes(rxCodes[stage])||!Object.hasOwn(rxTiming,r.timing))return false;
 const sending=channel==='prompt'||channel==='send';
 const run=sending?(r.timing==='send'||r.timing==='sendAndDisplay'):
  channel==='display'?(r.timing==='display'||r.timing==='sendAndDisplay'):
  channel==='receive'?(r.timing==='receive'||r.timing==='editAndReceive'):
  channel==='edit'&&r.timing==='editAndReceive';
 if(!run)return false;
 if(stage==='world'||stage==='preset')return sending;
 return depth==null||((r.minDepth==null||depth>=r.minDepth)&&(r.maxDepth==null||depth<=r.maxDepth))
}
function regexActive(stage,channel,ctx={}){
 return rxCurrentRules(ctx).some(row=>rxFits(rxRead(row),stage,channel,ctx.depth))
}
function rxRun(r,text,c={},budget){
 if(text.length>1500000||r.replaceString.length>1500000||r.trimStrings.length>128)throw Error('规则或输入过长，已保留原文');
 const regex=rxCompile(r.findRegex,c,r.substituteRegex);
 let trimBudget=100000;
 const trim=r.trimStrings.map(x=>{const value=rxExpand(x,c,1,trimBudget);if((trimBudget-=value.length)<0)throw Error('清理字符串过长');return value}).filter(Boolean),rep=r.replaceString;
 // Literal name substitutions never introduce replacement metacharacters.
 const expanded=new Map();
 let work=0,bytes=0;
 return regex(text,(match,names,start,end)=>{
  if((work+=rep.length)>4000000)throw Error('替换次数过多，已保留原文');
  const cleaned=new Map();
  function group(k){
   if(cleaned.has(k))return cleaned.get(k);
   let s=match[k]||'';
   for(const part of trim){
    if((work+=s.length+part.length)>6000000)throw Error('清理字符串过多，已保留原文');
    s=s.replaceAll(part,'')
   }
   cleaned.set(k,s);return s
  }
  return rep.replace(/\{\{\s*[\w]+\s*\}\}|\$(?:[$&'\x60]|\d{1,2}|<[^<>]*>|\{[^{}]*\})/gi,t=>{
   let val=t,k=t[1];
   if(t[0]==='{'){
    if(/^\{\{\s*match\s*\}\}$/i.test(t))val=group(0);
    else{
     if(!expanded.has(t)&&expanded.size<256)expanded.set(t,rxExpand(t,c));
     val=expanded.get(t)??rxExpand(t,c)
    }
   }
   else if(k==='$')val='$';
   else if(k==='&')val=group(0);
   else if(k==='\x60')val=text.slice(0,start);
   else if(k==="'")val=text.slice(end);
   else if(k==='<'||k==='{'){
    const id=t.slice(2,-1);
    if(Object.hasOwn(names,id))val=group(names[id]);
    else if(/^\d+$/.test(id)&&Number(id)<match.length)val=group(Number(id));
   }else if(Number(t.slice(1))<match.length)val=group(Number(t.slice(1)));
   else if(t.length===3&&Number(k)<match.length)val=group(Number(k))+t[2];
   if((bytes+=val.length)>2000000)throw Error('替换结果过长，已保留原文');
   return val
  })
 },budget)
}
function regexText(text,stage,channel,ctx={}){
 if(typeof text!=='string'||!text)return text;
 const log=ctx.log,budget=ctx.budget||{fuel:3500000,deadline:Date.now()+250};
 for(const row of rxCurrentRules(ctx)){
  const r=rxRead(row);
  if(!rxFits(r,stage,channel,ctx.depth??0))continue;
  if(budget.fuel<=0||Date.now()>budget.deadline){if(!budget.warned)log?.push('正则执行已达到保护上限，其余规则跳过');budget.warned=true;break}
  try{
   const result=rxRun(r,text,ctx,budget);
   if(result.hits)log?.push(r.scriptName+' · '+rxStages[stage]+' · 命中 '+result.hits+' 处');
   text=result.text
  }catch(e){log?.push(r.scriptName+' · 已跳过 · '+e.message)}
 }
 return text
}
const rxExamples=[
 {scriptName:'隐去附注',findRegex:'/<附注>[\\s\\S]*?<\\/附注>\\s*/g',replaceString:'',markdownOnly:true,placement:[2],trial:'云昭把灯递给了你。\n<附注>下次在渡口相遇。\n时间未定。</附注>岸边雾气渐浓。'},
 {scriptName:'整理对白',findRegex:'/^(?<name>[^：:\\n]{1,12})[：:]\\s*「([^」]+)」/gm',replaceString:'【$<name>】$2',markdownOnly:true,placement:[2],trial:'云昭：「你也听见了？」\n裴朔：「是铜铃。」'},
 {scriptName:'补全称谓',findRegex:'/\\[旅人\\]/g',replaceString:'{{user}}',promptOnly:true,placement:[1,5,7],trial:'城门口的告示上，写着[旅人]的名字。'}
];
let rxDraft=null;
const rxPool=()=>lib.regexScripts||(lib.regexScripts=[]);
const rxCtx=()=>({user:lib.prefs?.name,char:team()[0]?.name||'',persona:lib.prefs?.persona,scenario:world().setting||world().desc,description:team()[0]?.desc,group:team().map(c=>c.name).join(', '),isGroup:team().length>1});
const rxLabel=r=>r.placement.map(p=>rxStages[rxPlacement[p]]||'未接入的来源').join('、')||'未选择来源';
let rxSelected=0;
const rxGroupOptions=()=>Object.fromEntries(rxBuckets().map(g=>[g.id,(g.enabled?'':'已停用 · ')+g.name+'（'+g.entries.length+'）']));
function rxScopes(){
 const map={global:'全局'};
 for(const [key,label,list] of [['c','角色',roster()],['w','世界',worlds()],['u','身份',lib.identities],['p','预设',lib.presets]]){
  for(const v of list||[])map[key+':'+v.id]=label+' · '+(v.name||v.title||v.id)
 }
 return map
}
function rxGroupEditor(g){
 const scopes=rxScopes();
 if(g&&!Object.hasOwn(scopes,g.scope))scopes[g.scope]='绑定对象已删除';
 modal(g?'编辑正则组':'新建正则组','code',`
 <label>组名<input id="rxGroupName" maxlength="180" placeholder="例如，渡口状态栏" value="${esc(g?.name||'')}"></label>
 <label>生效范围<select id="rxScope">${options(scopes,g?.scope||'global')}</select></label>
 <p class="hint">选择角色、世界、玩家身份或预设后，仅在对应场景下应用这组规则。</p>
 <div class="actionbar">${btn('rxList','取消')}${btn('rxGroupSave','保存分组','pill gold',g?.id||0)}</div>`)
}
const rxZipName=s=>Array.from(String(s||'正则组').replace(/[<>:"/\\|?*%#\x00-\x1f\x7f]/g,'_').trim()).slice(0,52).join('')||'正则组';
function rxZipBytes(group){
 if(!group?.entries?.length)throw Error('请先添加正则规则');
 if(group.entries.length>1000)throw Error('请将规则拆分至每组 1000 条以内');
 const files=group.entries.map((entry,i)=>{
  const row=rxRead(entry);
  const name=String(i+1).padStart(4,'0')+'_'+rxZipName(row.scriptName)+'.json';
  return {name,data:JSON.stringify(rxDump(row),null,2)}
 });
 return DJTpg.zipStore(files)
}
function rxDownloadZip(group){
 const bytes=rxZipBytes(group);
 const url=URL.createObjectURL(new Blob([bytes],{type:'application/zip'}));
 const a=document.createElement('a');a.href=url;a.download=rxZipName(group.name)+'.zip';
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)
}
async function rxImportFile(f){
 if(!/\.zip$/i.test(f.name)&&f.type!=='application/zip'&&f.type!=='application/x-zip-compressed'){
  if(f.size>20000000)throw Error('单个 JSON 文件不能超过 20 MB');
  let data;
  try{data=JSON.parse((await f.text()).replace(/^\uFEFF/,''))}catch{throw Error('无法解析 JSON，请检查文件格式')}
  return rxSplit(data,f.name)
 }
 const entries=[],name=String(f.name||'').split(/[\\/]/).pop().replace(/\.zip$/i,'').trim().slice(0,180)||'导入规则';
 for(const file of await DJTpg.zipJSON(f)){
  const rules=regexExtract(file.data);
  if(entries.length+rules.length>1000)throw Error('每份 ZIP 最多导入 1000 条正则');
  entries.push(...rules)
 }
 if(!entries.length)throw Error('ZIP 中未找到正则规则');
 return [{name,enabled:true,entries}]
}
function regexPanel(anchor=''){
 const rows=rxPool(),groups=rxGroupDefs(),g=groups.find(x=>x.id===rxSelected)||groups[0];
 rxSelected=g.id;
 const list=rows.map((r,i)=>i).filter(i=>(rows[i].rxGroupId??0)===g.id),n=list.filter(i=>!rows[i].disabled).length;
 const scope=rxScopes()[g.scope]||'绑定对象已删除',pos=groups.indexOf(g);
 rxDraft=null;
 modal('正则脚本','code',`
 <div class="rx-groups">
 <div class="rx-head"><select aria-label="切换正则组" id="rxSelect">${options(rxGroupOptions(),g.id)}</select>${btn('rxGroupNew','新建组','link','','plus')}</div>
 <div class="rx-head"><div><small>${esc(scope)} · ${g.enabled?rxBound(g)?'已启用':'当前未匹配':'整组停用'}</small></div>${edSwitch('rxGroupToggle',g.id,'启用正则组',g.enabled)}</div>
 ${g.id?`<div class="rx-ops">${edButton('rxGroupUp',g.id,'up','上移正则组',pos===1)}${edButton('rxGroupDown',g.id,'down','下移正则组',pos===groups.length-1)}${btn('rxGroupEdit','组名与范围','link',g.id)}${btn('rxGroupExport','导出组','link',g.id)}${edButton('rxGroupDelete',g.id,'trash','删除正则组')}</div>`:list.length?btn('rxGroupExport','导出默认组','link'):''}
 </div>
 <div class="rx-head"><div><b>本组规则 · ${n} / ${list.length}</b><small>按组与规则的先后顺序执行</small></div>${btn('rxNew','新建规则','pill gold','','plus')}</div>
 <div class="rx-tools">${btn('rxImport','导入 JSON / ZIP','link','','import')}${rows.length?btn('rxExportGroups','导出全部组','link','','download'):''}</div>
 ${list.length?`<div class="rx-tools rx-tight">${btn('rxExportZip','导出本组 ZIP','link','','download')}${btn('rxExport','导出酒馆 JSON','link')}</div>`:''}
 <div class="rx-list">${list.map((i,j)=>{const r=rows[i];return `<article id="rx-item-${i}">
  <div class="rx-head"><button class="rx-info" data-go="rxEdit" data-id="${i}"><b>${esc(r.scriptName)}</b><small>${esc(rxLabel(r))} · ${esc(Object.hasOwn(rxTiming,r.timing)?rxTiming[r.timing]:'未识别时机')}</small></button>${edSwitch('rxToggle',i,'启用'+r.scriptName,!r.disabled)}</div>
  <div class="rx-ops">${edButton('rxUp',i,'up','上移'+r.scriptName,j===0)}${edButton('rxDown',i,'down','下移'+r.scriptName,j===list.length-1)}${btn('rxEdit','编辑与测试','link',i)}${btn('rxExportOne','导出','link',i)}${edButton('rxDelete',i,'trash','删除'+r.scriptName)}</div>
 </article>`}).join('')}</div>
 <div><h3 class="smallhead">从示例开始</h3><p class="hint">点开即可试跑，保存后才会启用。</p>
 <div class="rx-ex">${[...rxExamples,rxFoldSample,rxInteractiveSample].map((r,i)=>btn('rxExample',r.scriptName,'probe',i)).join('')}</div></div>
 <details class="advanced" ${!rows.length?'open':''}><summary>导入及生效范围</summary><p>支持 Tavo 正则组、酒馆单条、数组和角色卡 JSON。可多选 JSON 和 ZIP，每份 ZIP 按压缩包名建组。导出 ZIP 时，每条规则分别保存为酒馆格式 JSON。此处导入的规则默认为全局组。从角色页导入的随卡正则组仅绑定该角色，默认停用。</p><p>仅显示改变你看到的文本，仅发送改变传给模型的文本。接收和编辑会写入消息。世界书与预设仅在发送时处理。深度仅作用于历史消息。</p><p>交互页面在独立沙箱中打开。请先检查第三方脚本。超出匹配预算的规则会跳过。</p></details>
 <input type="file" id="rxFile" multiple hidden>${btn('close','完成','pill')}`);
 $('rxSelect').onchange=e=>{rxSelected=Number(e.target.value);regexPanel()};
 $('rxFile').onchange=async e=>{
  const files=Array.from(e.target.files||[]);if(!files.length)return;
  const added=[];let skipped=0,invalid=0,count=0,problem='';
  for(const f of files){
   if(!e.target.isConnected)return;
   try{
    const found=await rxImportFile(f);
    const n=found.reduce((total,g)=>total+g.entries.length,0);
    if(count+n>1000)throw Error('每次最多导入 1000 条正则，请拆分文件');
    if(!n){skipped++;continue}
    count+=n;added.push(...found)
   }catch(err){skipped++;problem=err.message}
  }
  if(!e.target.isConnected)return;
  e.target.value='';
  if(!added.length)return toast(problem||'请提供含正则规则的 JSON 或 ZIP 文件');
  added.forEach((group,i)=>{const result=rxInstall(group);invalid+=result.invalid;if(!i)rxSelected=result.g.id});
  persist();regexPanel();
  toast('已导入 '+added.length+' 组，共 '+count+' 条'+(invalid?'，'+invalid+' 条需修改，已停用':'')+(skipped?'，跳过 '+skipped+' 份文件':''))
 };
 if(anchor!=='')$('rx-item-'+anchor)?.scrollIntoView({block:'nearest'})
}
function rxEdit(r,index=-1,sample=''){
 rxDraft={index,r};
 modal(index<0?'新建正则':'编辑正则','code',`
 <div class="rx-head">${btn('rxList','返回列表','link','','back')}<span style="margin-left:auto">启用规则</span>${edSwitch('rxEnabled','','启用规则',!r.disabled)}</div>
 <label>所属正则组<select id="rxGroupChoice">${options(rxGroupOptions(),r.rxGroupId??rxSelected)}</select></label>
 <label>规则名称<input id="rxName" maxlength="200" value="${esc(r.scriptName)}" placeholder="例如，整理对白"></label>
 <label>匹配式<textarea autocapitalize="off" autocorrect="off" spellcheck="false" rows="2" id="rxPattern" class="codeTxt" placeholder="/表达式/g">${'\n'+esc(r.findRegex)}</textarea></label>
 <label>替换内容<textarea rows="2" id="rxReplace" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="留空即移除匹配内容">${'\n'+esc(r.replaceString)}</textarea></label>
 <p class="hint rx-tight">$1、$2 表示捕获组，$& 或 {{match}} 表示完整匹配。支持 $&lt;分组名&gt;、{{user}} 和 {{char}}。</p>
 <div><span>处理来源</span><div class="rx-targets">${Object.entries(rxStages).map(([stage,label])=>`<button class="probe" data-go="rxStage" data-id="${stage}" aria-pressed="${r.placement.includes(rxCodes[stage])}">${label}</button>`).join('')}</div></div>
 <label>执行时机<select id="rxWhen">${options(rxTiming,r.timing)}</select></label>
 <p class="hint rx-tight" id="rxNote"></p>
 <details class="advanced"><summary>宏、深度及清理字符串</summary>
  <label>匹配式中的宏<select id="rxMacro">${options({0:'不替换',1:'直接替换',2:'替换并转义正则特殊字符'},r.substituteRegex)}</select></label>
  <div class="grid2"><label>最小深度<input type="number" min="0" id="rxMin" placeholder="不限" value="${esc(r.minDepth)}"></label><label>最大深度<input type="number" min="0" id="rxMax" placeholder="不限" value="${esc(r.maxDepth)}"></label></div>
  <p>最新消息深度为 0，上一条为 1。留空不限。</p>
  <label>从捕获内容中移除<textarea rows="3" id="rxTrim" placeholder="每行一个文本片段">${'\n'+esc(r.trimStrings.join('\n'))}</textarea></label>
 </details>
 <label>测试文本<textarea rows="3" id="rxTestInput" placeholder="输入一段原文">${'\n'+esc(sample)}</textarea></label>
 <div class="actionbar">${btn('rxRun','试运行','pill','','code')}${btn('rxSave','保存规则','pill gold')}</div>
 <div id="rxOut" role="status" hidden></div>`);
 const f=$('rxWhen');f.onchange=()=>{$('rxNote').textContent={send:'仅改变传给模型的内容。',display:'只改变界面显示。',receive:'接收时替换并保存，后续发送和显示使用替换后的消息。',editAndReceive:'接收与手动编辑消息时替换并保存。'}[f.value]||'同时处理发送与显示，已存原文不变。'};f.onchange();
 $('dialog').querySelector('.inner').oninput=()=>{$('rxOut').hidden=true}
}
function rxFields(){
 const base=rxDraft.r;
 return {...base,rxGroupId:Number($('rxGroupChoice').value),scriptName:$('rxName').value.trim(),findRegex:$('rxPattern').value,replaceString:$('rxReplace').value,
  placement:[...all('#dialog [data-go="rxStage"][aria-pressed="true"]').map(el=>rxCodes[el.dataset.id]),...base.placement.filter(p=>!Object.hasOwn(rxStages,rxPlacement[p]))],
  disabled:$('dialog').querySelector('[data-go="rxEnabled"]').getAttribute('aria-pressed')!=='true',
  timing:$('rxWhen').value,substituteRegex:Number($('rxMacro').value),minDepth:rxDepth($('rxMin').value),maxDepth:rxDepth($('rxMax').value),trimStrings:$('rxTrim').value.split(/\r?\n/).filter(Boolean)}
}
function rxValidate(r){
 if(r.minDepth!=null&&r.maxDepth!=null&&r.minDepth>r.maxDepth)throw Error('最小深度不能大于最大深度');
 if(!r.placement.some(k=>Object.hasOwn(rxStages,rxPlacement[k])))throw Error('请选择处理来源');
 if(!Object.hasOwn(rxTiming,r.timing))throw Error('请选择执行时机');
 if(!['send','sendAndDisplay'].includes(r.timing)&&!r.placement.some(k=>k===1||k===2||k===6))throw Error('世界书和预设仅在发送时生效，请更改时机');
 rxCompile(r.findRegex,rxCtx(),r.substituteRegex)
}
function regexAct(go,id,el){
 const rows=rxPool(),i=Number(id),r=rows[i];
 if(go==='rxCard'){rxSelected=i;return regexPanel()}
 if(go==='rxExportZip')return rxDownloadZip(rxNativeGroups().find(g=>g.id===rxSelected));
 if(go==='rxGroupNew')return rxGroupEditor();
 if(go.startsWith('rxGroup')||go==='rxExportGroups'||go==='rxExport'){
  const groups=lib.regexGroups??=[],g=rxGroupDefs().find(v=>v.id===rxSelected);
  if(go==='rxGroupEdit')return rxGroupEditor(g);
  if(go==='rxExport')return download(rows.filter(row=>(row.rxGroupId??0)===g.id).map(rxDump),g.name+'_酒馆.json');
  if(go==='rxExportGroups'||go==='rxGroupExport'){
   const data=rxBuckets().filter(v=>v.entries.length||v.id).map(v=>({name:v.name,enabled:v.enabled,entries:v.entries.map(rxNativeEntry)}));
   return go==='rxExportGroups'?download(data,'渡界_正则组.json'):download({name:g.name,enabled:g.enabled,entries:rows.filter(row=>(row.rxGroupId??0)===g.id).map(rxNativeEntry)},g.name+'.json')
  }
  if(go==='rxGroupDelete')return modal('删除正则组','trash','<p>将删除「'+esc(g.name)+'」及其全部规则。确认删除？</p><div class="actionbar">'+btn('rxList','取消')+btn('rxGroupConfirm','确认删除','pill gold',g.id)+'</div>');
  if(go==='rxGroupSave'){
   const name=$('rxGroupName').value.trim(),scope=$('rxScope').value;
   if(!name)return toast('请填写组名');
   if(i)Object.assign(g,{name,scope});else rxSelected=rxNewGroup(name,scope).id
  }else if(go==='rxGroupToggle'){
   if(g.id)g.enabled=!g.enabled;else lib.regexDefaultEnabled=!g.enabled
  }else if(go==='rxGroupConfirm'&&g.id){
   lib.regexGroups=groups.filter(v=>v.id!==g.id);lib.regexScripts=rows.filter(v=>v.rxGroupId!==g.id);rxSelected=0
  }else if(go==='rxGroupUp'||go==='rxGroupDown'){
   const at=groups.indexOf(g),to=at+(go==='rxGroupUp'?-1:1);
   if(at<0||!groups[to])return;
   [groups[at],groups[to]]=[groups[to],groups[at]]
  }else return;
  persist();return regexPanel()
 }
 if(go==='rxInteract'){
  const draft=rxFields(),sample=$('rxTestInput').value,index=rxDraft.index;
  const result=rxRun(draft,sample,rxCtx());
  return openFrontTest(result.text,()=>{rxEdit(draft,index,sample);regexAct('rxRun','')})
 }
 if(go==='rxList')return regexPanel();
 if(go==='rxNew')return rxEdit(rxRead({scriptName:'',findRegex:'',markdownOnly:true}));
 if(go==='rxExample'){const v=[...rxExamples,rxFoldSample,rxInteractiveSample][i];return rxEdit(rxRead(v),-1,v.trial)}
 if(go==='rxEdit')return rxEdit(r,i);
 if(go==='rxImport')return $('rxFile').click();
 if(go==='rxExportOne')return download(rxDump(r),r.scriptName+'.json');
 if(go==='rxEnabled'||go==='rxStage'){el.setAttribute('aria-pressed',String(el.getAttribute('aria-pressed')!=='true'));return}
 if(go==='rxDelete')return modal('删除正则','trash','<p>确认删除「'+esc(r.scriptName)+'」？已保存的对话原文不会改变。</p><div class="actionbar">'+btn('rxList','取消')+btn('rxConfirm','确认删除','pill gold',i)+'</div>');
 if(go==='rxRun'){
  const out=$('rxOut'),raw=$('rxTestInput').value;
  if(!raw)return toast('请填写测试文本');
  out.hidden=false;
  try{
   const result=rxRun(rxFields(),raw,rxCtx());
   const html=/<[a-zA-Z!][^<>]*>/.test(result.text),interactive=html&&/<(?:html|script|style|button|body|head)\b/i.test(result.text);
   out.innerHTML=(html&&typeof openFrontTest==='function'?btn('rxInteract','交互预览','pill gold','','eye'):'')+'<p class="placeInfo">仅试跑当前表达式 · 命中 '+result.hits+' 处</p>'+(!interactive&&rxUsesLayout(result.text)?rxLayout(result.text)+'<details><summary>查看替换源码</summary><pre class="raw">'+esc(result.text)+'</pre></details>':'<pre class="raw">'+esc(result.text||'（替换后为空）')+'</pre>')
  }catch(e){out.textContent=e.message}
  out.scrollIntoView({block:'nearest'});return
 }
 let index=i;
 if(go==='rxSave'){
  const draft=rxFields();
  if(!draft.scriptName)return toast('请给规则起名');
  if(!$('rxMin').validity.valid||!$('rxMax').validity.valid)return toast('深度应为非负整数');
  rxValidate(draft);rxSelected=draft.rxGroupId;index=rxDraft.index<0?rows.length:rxDraft.index;rows[index]=draft
 }else if(go==='rxConfirm')rows.splice(i,1);
 else if(go==='rxToggle'){if(r.disabled)rxValidate(r);r.disabled=!r.disabled}
 else if(go==='rxUp'||go==='rxDown'){
  const step=go==='rxUp'?-1:1;
  do{index+=step}while(rows[index]&&(rows[index].rxGroupId??0)!==(r.rxGroupId??0));
  if(!rows[index])return;[rows[i],rows[index]]=[rows[index],rows[i]]
 }else return;
 persist();regexPanel(String(index))
}


// 只重建排版标签。第三方内容、属性和网址不会直接进入页面。
const rxUsesLayout=t=>typeof t==='string'&&/<(?:details|summary|b|strong|i|u|em|div|p|span|br|hr|mark|s|small|code|pre|blockquote|h[1-4])\b[^>]{0,768}>/i.test(t);
function rxLayout(text){
 const allow={details:'details',summary:'summary',b:'strong',strong:'strong',i:'em',em:'em',s:'s',u:'u',small:'small',div:'div',span:'span',p:'div',mark:'mark',pre:'pre',code:'code',blockquote:'blockquote',h1:'strong',h2:'strong',h3:'strong',h4:'strong'};
 let stack=[],out='',at=0,seen=0;
 for(const m of text.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^<>]{0,768})>/g)){
  if(++seen>4500)return esc(text);
  out+=esc(text.slice(at,m.index));at=m.index+m[0].length;
  const name=m[2].toLowerCase(),attrs=m[3];
  if(name==='br'||name==='hr'){if(!m[1])out+='<'+name+'>';continue}
  if(!Object.hasOwn(allow,name)){out+=esc(m[0]);continue}
  if(m[1]){
   if(stack.at(-1)===name)out+='</'+allow[stack.pop()]+'>';
   continue
  }
  if(stack.length>24)continue;
  stack.push(name);
  const open=name==='details'&&/^\s+open(?:\s|=|$)/.test(attrs);
  const hex=attrs.match(/(?:^|["';\s])color\s*:\s*(#[a-f0-9]{3,8})\b/i)?.[1];
  out+='<'+allow[name]+(open?' open':'')+(hex?' style="color:'+hex+'"':'')+'>'
 }
 out+=esc(text.slice(at));while(stack.length)out+='</'+allow[stack.pop()]+'>';
 return '<div class="rxRendered">'+out+'</div>'
}
const rxFoldSample={scriptName:'折叠附注',findRegex:'/<附注>([\\s\\S]*?)<\\/附注>/g',replaceString:'<details><summary>随行手记</summary>$1</details>',markdownOnly:true,placement:[2],trial:'夜色渐深，渡船悄悄离了岸。\n<附注>船上有四个人，水里却只有三道倒影。\n再看时，铜铃已经停了。</附注>'};

const rxInteractiveSample={
 scriptName:'交互状态卡',findRegex:'/<状态>([^<>]+)<\\/状态>/',
 replaceString:`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><style>
body{margin:0;padding:24px;color:#f8e5bf;background:linear-gradient(125deg,#202f32,#365753);font:16px/1.7 serif}
h2{margin:0 0 8px;font-weight:500}button{border:1px solid #d9c6a0;border-radius:22px;color:inherit;background:none;padding:8px 16px;font:inherit;cursor:pointer}
output{margin-left:12px}small{letter-spacing:.2em}
</style></head><body>
<small>渡口手札</small><h2>$1</h2><button id="bell">摇响铜铃</button><output id="count">已响 0 次</output>
<script>
let n=0;
document.getElementById("bell").onclick=()=>{
 document.getElementById("count").textContent="已响 "+(++n)+" 次"
}
<\/script></body></html>`,
 markdownOnly:true,placement:[2],trial:'<状态>青丘渡口</状态>'
};


function frontExampleBytes(){return Uint8Array.from(atob('UEsDBBQAAAAIANmikl11gwn2qQEAANoBAAAIAAAAbm90ZS5wbmfrDPBz5+WS4mJgYOD19HAJAtIJIMzBBiQfzSi3YGBgXOjp4hhSMeft3YO+zIYCDoHNlwTMpRYwi3RyTRSQvcCwfQqLeE0kC1Pqm/zzf8Idyt7Kv1d6NuGaiuckldBi48dK57+XyxuvE3778q9RTX1bXML1XnspyaQT7Ok3fywWVMxbbG/w+tl2s7TchYxG+XXie49tYBA1298dk/1D2eO/sNCCS9v3d0dtVmcoK23ouv9PL+ntPIYZjAlsDZIMaWiMuSu459+PW+ld//nTh45YaUtG7dy67Dd/ffg33HpWfqX2J1+DL7+DXX69813xIqawbod7/N/CL2QJauxjxmqc5YRMvpQCvhSxBw7LNNiN4mVONMicEHlmjaEQxIjY1Xgm7/8jD/MJkaX3PkyewjxzrtIPvoalMifefJEDit7M/BxdrND8WZbBmOEMgwHzAR4EY7fVgZ75VVGhR27ZMm6YwCDq73hlFpC1gWGqn+OTKGd/h1aOi9k89SypfQZJuf9mPJfP+Z48z31324maWarAQC60YyzdkluYLJzwHBhnDJ6ufi7rnBKaAFBLAwQUAAAACADZopJdOdVus6YBAABSBAAADQAAAG1hbmlmZXN0Lmpzb26NUjtSwzAQ7XMKj4cyOAllugwzVEBJw6SQ5U0sYktCWmXiZHwDWg7ALTgRXAN9Ykcefqksv7eft2/3MEqSlBXpPEkpzwrzxCBbgVINFwjp2LFbUJoJ7kJm2TSbBpSTGix0sG/7d4GO9pgFWh9BDJZCOfzj/e3z9SXkFaCpYhJDxUF6TPVVasYXUj7EGmazToSWQE/UlceAo2pcoH9kTzqESlA10y5SW/Ix9GVcGvS86wRakzV0v1uiGMkrP9DSl6gEJRXbk6H2AlbEVHjrSOdIui8vr++7Kgq0MIqC7hOSLmJ+rAh64gEr1dYdd0HA4wjggfZs27tDhR2S5QajBmGqBcXBrEnfvl844xoU9h3dhCSHKlIaLSfY2uPtKP4uj9NWRONdsPGM/s+mu7EOpmHF7vYyydcxp0Rwl/DmTMVOzH+CS6yrG0XWtR3vT625EJu4r1bUwYZNvFhXJ6ZrYbgXMaElwUkuisausEh/FKEBkfH14EQ0LaEmkaJkOOIG/I1LBSu2izr/YklviktII6IdpGIjvckIOxwWPV65I797ujxd5aj9AlBLAwQUAAAACADZopJdQO/yA+ABAADyAgAACAAAAGVudHJ5LmpzlVFBTxNBFL73V6ynmbEwyI3ELMYjifwC5DBpZ5eJuzPrzlu1gSYNIQRaFFpTDVoPakyMBwQ0phT5NexO3ZN/wdmWmhr04GUyee993/u+72EvkRUQSmKyXnIqSmpwNKu5D3jNXQT2SNEoSHwhqZhfkBSwrZPbk0EBPNTuCjI7bdNs5s97eeckb3SG54c/ds6yo28/v+8Nu4dmaz89f2GefbDd4autfPN9tv/J7LYuG5topsDmL49Me9v036aDgYWY0y/Z57PstJ/2B+lF1/R2bT3rfTSt19OoYa+VHbTN8df8zbsC1T1OB9v2tavTftMuyhqd7OKkmF+1iqe9KLkkowTujo0jITWPAc0wXZMVTNxFm4RzZbHi+e401FY94VMWBLjIwXHYYyZgzC4KUsqiiMsqxhZJo5h74snGBkKkPAprZZnBGvUCpWI8+sZMVlWIyc1RmwZc+rBGVq9xJyACTUExDdjeB6OqkhwRUnLq5Jq7e3ZqmWvNfD7x+DBRwCcW18Nxc6la/9Nt6E6tvBqiPgf8GzAWJjx8I7xThAFcAok5JLH8h1AeRlCzSv+elrbk6LKxh8rhhI5CLGwiVEeBADx3X5bnCGWAZ+dtLRAVjmcXbpGyRT1F/5VTqU7s0X4BUEsDBBQAAAAIANmikl3HMCC6AgEAAFYBAAASAAAAbG9jYWxlcy96aC1DTi5qc29uXY/NTsJAFIX3PEUza5/AtyFaExJpmzIbY0yqkSoVMwGphYkaumhi4g8VEmgK5WWce4eufAWnHTa6uYt77jn3O+cNwyBWs22SQ4OUz0ORjUvOdnFfvufkoBKPzc6R23Joy7aqGwxCkXn4wjGLcb4oh18/mz4GBbBHjLqlNxLZh+TXkDKR3317V5D6pdfTSxULwSuOttBNdtsHNTH2lV2GE7meiGIK/gI+uShCjJbABnCTqwSNYVrUPdMA1S8dpaXTZofWymAMyvr0BizRimVTXexvJcc1T6q1DoHevdx4+7K2VRtgNf+HuadoO7SmgJRjNAU2E+tE/1X9cHmLlzPSuPgFUEsDBBQAAAAIANmikl1NY2v8oAAAAP4AAAAPAAAAbG9jYWxlcy9lbi5qc29uTU5BDsIwDLvvFVbPiAdwRhwRPCGsGVRsaZVmggrxd9ptB05WbMf2pwOc0MTuAHdi1QKJxtntmuA59xqShShNPyq9QAKWPs5irPXwSCP1jGAIghJnhVcabL8msJiW/1/ql7RFHClb065zrYQ9GI3BGIRXQ5vSDOeKtxifK5uUh8ZeKob3tjQKbzWDYU6ejP02YUpW1hRMnDPdOaOwue77A1BLAwQUAAAACADZopJdGlhCbXUCAACIAwAADAAAAHVpL25vdGUuaHRtbI2TTW/TQBCG/8poEcfUXnv9Ecn2gROXXjlwc+x1va3jmLXT0J4CUqO0tEJqL9APoSJ6qSgCgUQa2h74K9hpcupfYJK0IAQHLmvveN7nndlZO4lIVyCWPHKJkiXtJZHmSpAuhO1lwRciLuVa2iq40hbK9LkQ5DkByROX5MVawvOY84J4TtMXqefE3A+59Jw881NvcrRbDl7B969QvTsc908dZRZ2eNOb7L8cH29fvx86Cu4c5U4XilUIEj/PXeLLKTZfXYJVwTsPWk9dooIKuqmCzQh0RFjELqGqep+AL4Vfi0UY8tQlhWxzVAZCBgmHAHWaRQkEay7RdSx9uicQiQRbuBdFnDUsonhO5hfxXZTWWYP5BEKXLKKlCgZFa0sHzYC6BdQGqtWBqUCxGk3HgAa6hW+YgQHLngp0VZtKpwVr6iObPVQf/+Vj6gFT73wQy3RgFEwUo4VqgoFskwGzQdMoGHXQbBUYQy4mWjM2Zf9mR1HA7dseqGqAyWLTSmoWGHHN0NablNW0J9SoYfk6A3X9lz4vZGuFI6HRaNTrwZyAjVg0NmnTwGpiy2rSGtVipjcRaMUWWzSwZyPWZkep4NRwxWEiEgTqM9lqZjjPcf+8HGyNDjerg4NycFoOhzcX26OPXyZHb8vBsPzWLc/71ctTTCgHm5Nne1V3t7r8dHPxxlEyz/FzEXLPabSLopXOuKH0O8Qb7aC6e3125Sjzb3/kdKQo8EJUvdfVxsn4ag/X0XHvd6pyi41aeL3lTFKIDAUb/dHWJVKxxKq3U/U+Vx/2y8ELtBqdnfzoPneUuQQR89ufB1JkBeQy+L9faTkn08OaqbyfUEsDBBQAAAAIANmikl0vdRUR5wEAAHkCAAAKAAAAdWkvbm90ZS5qc3VRy07bQBTd8xXeVGMryGrXkVm06qLfgFgY23FHNWMrmTREEMm8ApQEE6BQ0qRq00ZFCIhToWLIA6m/Us/YXvUXOuOmpapUaXR1NXPOueeeEXNFpGFoI1FamhI0GxWwMF9WoK7M6LZWXDAQlk0DP7UM3j4uP9NFqEvZ31A15RaUWUC3GlFrh+w1qH+VtDs/hjW6us7Paz9qu/HWTRi8iprrxN0no/53dxVMc0o42CW1jbjTTzZrxDsim7dh4NJ3TXr8OdnvM5Hk+JJxyeXX+O5NvDYKgzqr0eHpvcIwoNs7dLcbjrx4b0Rapxz/6YrNYlLRWy+6DaKV3h88rZ2RIfdD23dMn/QGdHucHKyRj344fE/bXW6y5dOjG06ZY5taBhag8pB182UR6Hm1BCTZRpoFtReKKCkzS1ARYeaR9GCShmwZyMTPsxzu5O0FBzMCNhbxExthlqIywc3CuRSDofMPAETn5wLIpKoZIEQXY+HbtUC8Xjjokmqd1jt8t4sxqExclfIQG3/ZUgtlpKXefv2TljMVrL60ZccqmhDJ7DYHTVm1LFHKqiUVYiF9hsgpYrlgYFFkFNnJGzm4uLwMgJS5Ny39zzW5/kKqJ2SjG48PWKUfqjxhv0lbZ8RrJO4Kj7QyVZHY0J9QSwMEFAAAAAgA2aKSXT9Q70nXAQAAegMAAAsAAAB1aS9ub3RlLmNzc3WT626jMBCFXwUpqrTVhiyGQBrzNL6MwS3YyHZaUsS77ziEhF2p4g+yPHPO+WbMrbxOPXONNjSrByalNg3+cSY+GmcvRtLgmPEDc2DC3DNtJmVNoKQaxj/kUJWJB6dVza2T4FLHpL54So7DWAvbWUd3ioOQRW0/wanOftFWSwlmq9BpA8ylTSxGlV+kKiU0+x3JclFU+11xOuWVSI7nFzyrCnHMkjJ7eUXNMfUtk9hUGw8hyW4fGcZkh5olJ8dsboGhsT3zWsIktR86dqWqg7FmnW5MqgP0ngrUBVe/X3zQ6poKjIgnFHMLSDmEL0DLDRsoyTDZyilCSHI8SVadBCvM1EHAbmmsjtcOOfQz9Au4MkOHiGfl9sSwY7J4y+E/lOWGpFJnJLmqxybnYZwPzIXEfzaPdLyz4qNeppoGO9Dqfms/7JW14YFjK76AvV2bfpj+MD2C5zF4BJ3VPYq0oJsWs6FQ/dimGDf1+hsoeUMD/BKCNdO/6U5bmmQJtC18ptemRWDhh828Q6OxhbedlgnSkooX1bmOw6bkrv97tbGJrhSUXKyUC8gZ4feqQzkvxJ7R47hjoIRE8wHGkN42ad2hexuey1yU9fJYjrfHgm8FDae3wc9/AVBLAQIUAxQAAAAIANmikl11gwn2qQEAANoBAAAIAAAAAAAAAAAAAACAAQAAAABub3RlLnBuZ1BLAQIUAxQAAAAIANmikl051W6zpgEAAFIEAAANAAAAAAAAAAAAAACAAc8BAABtYW5pZmVzdC5qc29uUEsBAhQDFAAAAAgA2aKSXUDv8gPgAQAA8gIAAAgAAAAAAAAAAAAAAIABoAMAAGVudHJ5LmpzUEsBAhQDFAAAAAgA2aKSXccwILoCAQAAVgEAABIAAAAAAAAAAAAAAIABpgUAAGxvY2FsZXMvemgtQ04uanNvblBLAQIUAxQAAAAIANmikl1NY2v8oAAAAP4AAAAPAAAAAAAAAAAAAACAAdgGAABsb2NhbGVzL2VuLmpzb25QSwECFAMUAAAACADZopJdGlhCbXUCAACIAwAADAAAAAAAAAAAAAAAgAGlBwAAdWkvbm90ZS5odG1sUEsBAhQDFAAAAAgA2aKSXS91FRHnAQAAeQIAAAoAAAAAAAAAAAAAAIABRAoAAHVpL25vdGUuanNQSwECFAMUAAAACADZopJdP1DvSdcBAAB6AwAACwAAAAAAAAAAAAAAgAFTDAAAdWkvbm90ZS5jc3NQSwUGAAAAAAgACADPAQAAUw4AAAAA'),v=>v.charCodeAt(0))}

/* Inject only the stringified function into a sandbox. The host owns all
   authorization and persistence. No host references or credentials in boot. */
function setupTavoSDK(boot, rpc, subscribe) {
  'use strict';
  const p = boot.plugin || {};
  const own = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
  const copy = x => x == null ? x : JSON.parse(JSON.stringify(x));
  const call = async (method, ...args) => rpc(method, args);
  const api = (prefix, names) => Object.fromEntries(names.split(' ').map(name =>
    [name, (...args) => call(prefix + '.' + name, ...args)]));
  const resource = 'all create delete find get update';
  const portable = resource + ' export import';
  const generate = (...args) => call('generate', ...args);
  const errors = e => console.error('[Tavo]', e && e.message || e);
  const sdk = {
    userName: boot.userName, charName: boot.charName, themeName: boot.theme,
    app: {
      host: '渡界',
      version: async () => boot.apiVersion || '1.15.0',
      versionNumber: async () => boot.apiVersionNumber || 1150
    },
    input: api('input','get set append clear send'),
    message: {
      ...api('message','current get find count append update delete'),
      variant: api('message.variant','list create update select delete')
    },
    chat: api('chat','current get find create copy update delete open import export inspectImport'),
    character: api('character', portable), persona: api('persona', resource),
    preset: api('preset', portable), regex: api('regex', portable), lorebook: api('lorebook', portable),
    theme: { ...api('theme', portable), assets: api('theme.assets','list import export rename delete') },
    memory: api('memory','current getShortTermLength update append'),
    tts: api('tts','isAvailable play stop'), image: api('image','generate isAvailable'),
    text: { generate, ...api('text','isAvailable') }, generate,
    utils: api('utils','toast export openUrl'),
    file: {
      ...api('file','load save import export list exists delete'),
      url(name, scope='chat') {
        if (typeof name !== 'string' || !name || /[\\\0]/.test(name) ||
            name.split('/').some(s => !s || s === '..' || s === '.')) throw Error('文件路径无效');
        if (/^files\/(chat|global|tmp)\//.test(name)) return name;
        if (!['chat','global','tmp'].includes(scope)) throw Error('文件作用域无效');
        return 'files/' + scope + '/' + name;
      }
    }
  };
  Object.defineProperty(sdk,'v1',{get:()=>sdk});
  for (const op of ['load','exists','delete','save']) {
    sdk.file[op] = async (name,second,third) => {
      const opts = op === 'save' ? third : second;
      const requested = typeof opts === 'string' ? opts : opts?.scope;
      const virtual = /^files\/(chat|global|tmp)\/(.+)$/.exec(name);
      if (virtual && requested && virtual[1] !== requested) throw Error('文件路径与作用域不匹配');
      const scope = virtual?.[1] || requested || 'chat';
      const key = virtual?.[2] || name;
      return op === 'save' ? call('file.save',key,second,scope) : call('file.' + op,key,scope);
    };
  }
  sdk.file.list = async (opts={}) => {
    const scope = typeof opts === 'string' ? opts : (opts.scope || 'chat');
    const size = opts.limit ?? 100;
    if (!Number.isInteger(size) || size < 1 || size > 200) throw Error('分页条数须为 1 到 200');
    const names = await call('file.list',scope);
    if (!Array.isArray(names) || typeof opts === 'string') return names;
    const prefix = 'files/' + scope + '/';
    if (opts.cursor && !opts.cursor.startsWith(prefix)) throw Error('文件列表游标无效');
    const remaining = names.sort().filter(name=>!opts.cursor || prefix+name > opts.cursor);
    const files = remaining.slice(0,size).map(name=>({name,path:prefix+name}));
    return remaining.length > size ? {files,nextCursor:files.at(-1).path} : {files};
  };

  // Legacy synchronous variables are local snapshots. All cross-frame changes
  // travel through the same RPCs as asynchronous variable operations.
  const scopes = copy(boot.variables || {});
  function variablePath(name, scope) {
    const keys = typeof name === 'string' ? name.split('.') : [];
    if (!['chat','global','message','plugin'].includes(scope) || !keys.length ||
        keys.some(k => !k || ['constructor','prototype','__proto__'].includes(k))) throw Error('变量名或作用域无效');
    return keys;
  }
  function mutate(op, key, value, scope) {
    const parts = variablePath(key,scope), last = parts.pop();
    if (!scopes[scope] || typeof scopes[scope] !== 'object') scopes[scope] = {};
    let obj = scopes[scope];
    for (const part of parts) {
      if (!own(obj,part) || obj[part] == null || typeof obj[part] !== 'object') {
        if (op === 'get' || op === 'unset') return;
        obj[part] = {};
      }
      obj = obj[part];
    }
    if (op === 'get') return own(obj,last) ? copy(obj[last]) : undefined;
    if (op === 'unset') delete obj[last];
    else if (op === 'update') obj[last] = { ...(own(obj,last) ? obj[last] : {}), ...copy(value) };
    else obj[last] = copy(value);
  }
  sdk.variable = {
    async list(scope='chat') {
      const result = await call('variable.list',scope);
      if (['chat','global','message','plugin'].includes(scope) && result && typeof result === 'object' && !Array.isArray(result))
        scopes[scope] = copy(result);
      return result;
    }
  };
  sdk.variable.all = sdk.variable.list;
  for (const op of ['get','set','update','unset']) {
    const pair = op === 'get' || op === 'unset';
    const unpack = (name, second, third) => {
      const scope = (pair ? second : third) ?? 'chat';
      variablePath(name,scope);
      return [scope, pair ? [name,scope] : [name,second,scope]];
    };
    sdk.variable[op] = async (key,second,third) => {
      const [scope,args] = unpack(key,second,third);
      const result = await call('variable.' + op,...args);
      if (op === 'get') mutate('set',key,result,scope);
      else if (result !== false) mutate(op,key,second,scope);
      return result;
    };
    sdk[op] = (key,second,third) => {
      const [scope,args] = unpack(key,second,third);
      const local = mutate(op,key,second,scope);
      if (op !== 'get') call('variable.' + op,...args).catch(errors);
      return local;
    };
  }

  // UI prompts stay inside the unprivileged document and never insert HTML
  // from labels, translations or model output.
  function dialog(opts, mode) {
    return new Promise((resolve,reject) => {
      const dark = boot.theme === 'dark';
      const block = document.createElement('section');
      block.setAttribute('role','dialog');
      block.style.cssText = 'display:grid;gap:10px;position:relative;z-index:2147483647;box-sizing:border-box;width:100%;padding:15px;max-height:480px;overflow:auto;border-radius:12px;box-shadow:0 1px 12px #0002;white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.6 system-ui;color:'+
        (dark ? '#fff;background:#272729' : '#25292b;background:#fff');
      const add = (tag, text='') => {
        const node = document.createElement(tag);
        node.textContent = text;
        block.appendChild(node);
        return node;
      };
      const cancel = mode === 'ask' ? {status:'cancelled'} : null;
      function finish(value) { block.remove(); resolve(value); }
      function answer(value,source) { finish(mode === 'ask' ? {status:'answered',answer:value,source} : value); }
      function button(label,fn,active) {
        const el = add('button',label);
        el.type = 'button';
        el.style.cssText = 'border:1px solid #8885;border-radius:8px;color:inherit;padding:9px 12px;cursor:pointer;font:inherit;white-space:pre-wrap;background:'+(active ? '#44958244':'#8881');
        el.onclick = fn;
        return el;
      }
      if (mode === 'ask' && (typeof opts.question !== 'string' || !opts.question.trim())) return reject(Error('问题不能为空'));
      if (opts.question) add('strong',opts.question);
      if (mode === 'preview') {
        const img = add('img');
        img.style.cssText = 'max-width:100%;max-height:360px;margin:auto';
        img.src = opts.src;
      }
      const options = opts.options ?? [];
      if (!Array.isArray(options)) return reject(Error('选项必须是数组'));
      const seen = new Set();
      for (const o of options) {
        const {value:raw,label,description,meta} = typeof o === 'string' ? {value:o} : o || {};
        const value = typeof raw === 'string' ? raw.trim() : '';
        if (!value || seen.has(value) || (label != null && !String(label).trim())) return reject(Error('选项须为非空且不重复的文本'));
        seen.add(value);
        button((label ?? value) + (meta ? ' · '+meta : '') + (description ? '\n'+description : ''),()=>answer(value,'option'),value === opts.defaultValue);
      }
      if (mode === 'ask' && opts.allowOther === false && opts.defaultValue != null && !seen.has(opts.defaultValue))
        return reject(Error('默认回答须为有效选项'));
      let first;
      if (mode === 'prompt' || (mode === 'ask' && opts.allowOther !== false)) {
        first = add('textarea');
        first.placeholder = opts.placeholder || '填写回答';
        first.style.cssText = 'box-sizing:border-box;padding:9px;width:100%;background:#8881;color:inherit;border:1px solid #8886;border-radius:8px;font:inherit';
        first.value = seen.has(opts.defaultValue) ? '' : (opts.defaultValue ?? '');
        button('确定',()=>{if (mode === 'prompt' || first.value.trim()) answer(mode === 'ask' ? first.value.trim() : first.value,'custom');},true);
      } else if (['confirm','alert','preview'].includes(mode)) {
        first = button('确定',()=>finish(true),true);
      } else if (!options.length) return reject(Error('请至少提供一个选项或允许自定义回答'));
      if (!['alert','preview'].includes(mode)) button('取消',()=>finish(mode === 'confirm' ? false : cancel));
      block.onkeydown = e => { if (e.key === 'Escape') finish(mode === 'confirm' ? false : cancel); };
      const root = document.body || document.documentElement;
      root.insertBefore(block, root.firstChild);
      first?.focus();
    });
  }
  Object.assign(sdk.utils, {
    ask: opts => dialog(typeof opts === 'string' ? {question:opts} : opts,'ask'),
    select: (options,question,defaultValue) => dialog({options,question,defaultValue},'select'),
    prompt: (question,defaultValue) => dialog({question,defaultValue},'prompt'),
    alert: question => dialog({question},'alert'),
    confirm: question => dialog({question},'confirm'),
    preview: src => /^data:image\/(?:png|gif|webp|jpeg|avif);base64,/i.test(src) ?
      dialog({src},'preview') : call('utils.preview',src)
  });


  const events = new Map();
  const canonical = type => type === 'chat:changed' ? 'chat:updated' : type;
  const on = (type, fn) => {
    type = canonical(type);
    if (typeof type !== 'string' || !type || typeof fn !== 'function') throw TypeError('事件或处理函数无效');
    if (!events.has(type)) events.set(type,new Set());
    const handlers = events.get(type);
    handlers.add(fn);
    return () => handlers.delete(fn);
  };
  async function notify(type,payload,propagate=false) {
    const list = [...(events.get(canonical(type)) || [])];
    for (const fn of list) {
      try { if (payload===undefined) await fn(); else await fn(copy(payload)); }
      catch (err) { if (propagate || type==='chat:opened') throw err; errors(err); }
    }
    return list.length;
  }
  function action(group) {
    return (id, fn) => {
      if (typeof id !== 'string' || !id.trim()) throw TypeError('动作标识为空');
      return on(group + ':' + id,fn);
    };
  }
  const storage = api('plugin.storage','get set remove clear list');
  storage.delete = storage.remove;
  storage.keys = storage.list;
  const defaults = { ...p.defaults };
  for (const item of p.manifest?.contributes?.settings?.schema || []) {
    if (item?.key && item.key !== '__proto__' && own(item,'default') && !own(defaults,item.key))
      defaults[item.key] = item.default;
  }
  let settings = { ...defaults, ...p.config };
  let translations = p.locale || {};
  let locale = p.localeName || p.requestedLocale || p.defaultLocale || 'zh-CN';
  let requested = p.requestedLocale || locale;
  const i18n = {
    get locale() { return locale; },
    get requestedLocale() { return requested; },
    get defaultLocale() { return p.defaultLocale || p.manifest?.localization?.defaultLocale || locale; },
    get supportedLocales() { return [...(p.supportedLocales || [locale])]; },
    t(key,values={}) {
      const pattern = own(translations,key) ? translations[key] : key;
      return String(pattern).replace(/\{([\w.-]+)\}/g,(whole,k) =>
        own(values,k) && ['string','number','boolean'].includes(typeof values[k]) ? String(values[k]) : whole);
    },
    onChange: fn => on('i18n:changed',fn)
  };
  if (boot.kind === 'plugin' || boot.plugin) {
    sdk.plugin = {
      id:p.id, pluginId:p.id, fragmentId:boot.fragmentId??null, callerMessageId:boot.messageId??null, name:p.name, version:p.version, storage, store:storage, i18n, on,
      config:{
        get(key) { return key === undefined ? copy(settings) : own(settings,key) ? copy(settings[key]) : undefined; },
        all:()=>copy(settings)
      },
      onInputAction:action('inputActions'), onSidebarAction:action('sidebar'),
      onLastMessageAction:action('lastMessageActions'),
      async emit(type,payload) {
        if (typeof type !== 'string' || !/^[a-z][a-z0-9_-]*$/i.test(type)) throw Error('自定义事件名称无效');
        if(boot.eventRelay)await call('plugin.relay',type,copy(payload));
        return notify(type,copy(payload));
      }
    };
  }
  async function transform(type,event) {
    const out = {text:event.text,contexts:[],cancelled:false,reason:''};
    for (const fn of [...(events.get(type)||[])]) {
      const pending = [];
      let cancelled = false, reason = '';
      const e = {...copy(event),text:out.text};
      if (type === 'input:beforeSend') e.cancel = msg => { cancelled=true; reason=String(msg??''); };
      if (type === 'generation:prepare') e.addContext = item => {
        if (typeof item?.text !== 'string') throw TypeError('上下文必须含有文本');
        if(item.role!==undefined&&!['user','assistant','system'].includes(item.role))throw TypeError('上下文角色无效');
        const pos=item.position;
        if(pos!==undefined&&(!['beforeMainPrompt','afterMainPrompt','beforeChatHistory','afterChatHistory','atDepth'].includes(pos?.type)||pos.type==='atDepth'&&pos.depth!==undefined&&(!Number.isSafeInteger(pos.depth)||pos.depth<0)))throw TypeError('上下文位置无效');
        pending.push(copy(item));
      };
      try {
        await fn(e);
        if (typeof e.text !== 'string' || (type === 'generation:success' && !e.text.trim())) continue;
        out.text = e.text;
        out.contexts.push(...pending);
        if (cancelled) { out.cancelled=true; out.reason=reason; break; }
      } catch(err) { errors(err); }
    }
    return out;
  }
  subscribe(async (type, data={}) => {
    data = data || {};
    const chatId = data.chatId ?? boot.chatId;
    if (type === 'relay') return notify(data.key,copy(data.value));
    if (type === 'action') {
      try {
        let group = data.kind || data.group;
        if (group === 'sidebarActions') group = 'sidebar';
        if (!['sidebar','inputActions','lastMessageActions'].includes(group)) throw Error('未知的插件动作');
        const detail = group === 'lastMessageActions'
          ? {chatId,messageId:data.messageId ?? boot.messageId,role:data.role || 'assistant'} : undefined;
        const count = await notify(group + ':' + (data.id ?? data.actionId),detail,true);
        if (!count) throw Error('未注册该插件动作');
      } catch(err) {
        errors(err);
        await call('utils.toast',String(err?.message || err)).catch(errors);
      } finally {
        await call('host.actionDone').catch(errors);
      }
      return;
    }
    if (type === 'locale' || type === 'i18n:changed') {
      locale = data.localeName || (typeof data.locale === 'string' ? data.locale : locale);
      requested = data.requestedLocale || locale;
      translations = data.translations || (typeof data.locale === 'object' && data.locale) || translations;
      return notify('i18n:changed',{locale,requestedLocale:requested});
    }
    if (type === 'config' || type === 'config:changed') {
      settings = {...defaults,...(data.config || data)};
      return notify('config:changed',settings);
    }
    if (type === 'ready') type = 'chat:opened';
    if (type === 'message') type = 'message:' + (data.change || 'added');
    type = canonical(type);
    const event = {at:new Date().toISOString(),...data,type,chatId,pluginId:p.id};
    if (['input:beforeSend','generation:prepare','generation:success'].includes(type)) return transform(type,event);
    if (/^message:(added|updated|deleted)$/.test(type)) {
      event.change = type.slice(8);
      await notify(type,event);
      return notify('message:changed',{...event,type:'message:changed'});
    }
    return notify(type,event);
  });
  window.triggerSlash = async command => {
    let result;
    for (const part of String(command).split(/\s*\|\s*(?=\/)/)) {
      const m = /^\/(send|setinput|input|trigger|sendas)\b\s*([\s\S]*)$/i.exec(part.trim());
      if (!m) throw Error('不支持该斜杠命令');
      if (m[1].toLowerCase() === 'trigger') result = await sdk.input.send();
      else result = await sdk.input.set(m[2]);
    }
    return result;
  };
  if (sdk.plugin) {
    const api = sdk.plugin;
    const current = node => !node || node===document || node.ownerDocument===document ? api : null;
    const context = {pluginId:p.id,fragmentId:api.fragmentId,callerMessageId:api.callerMessageId,get config(){return api.config.all()}};
    window.tav = {messageId:boot.messageId??null,pluginHtmlFragments:{current,context}};
    api.context=context;
    if(api.fragmentId && typeof document!=='undefined' && document.documentElement){
      const node=document.documentElement;
      node.setAttribute('data-tavo-plugin-html-fragment','');
      node.setAttribute('data-tavo-plugin-fragment-host','');
      node.setAttribute('data-tavo-plugin',p.id);
      node.setAttribute('data-tavo-fragment',api.fragmentId);
      if(api.callerMessageId!=null)node.setAttribute('data-tavo-caller-message-id',api.callerMessageId);
    }
  }
  window.tavo = sdk;
  return sdk;
}


/* Resolve package references without attaching untrusted markup to a DOM or
   fetching external resources. Only feed the result to an isolated srcdoc. */
function sdkPluginAssets(html,plugin,basePath,activate) {
  'use strict';
  basePath = basePath || '';
  const files = plugin?.files || {};
  const prefix = '/plugins/' + plugin?.id + '/';
  const cache = new Map(), active = new Set();
  let budget = 48 * 1024 * 1024;
  function lookup(raw,base) {
    let path;
    try { path = decodeURIComponent(raw.trim().split(/[?#]/)[0]); }
    catch (_) { return ''; }
    if (!path || /[:\\\0]/.test(path) || path.startsWith('//')) return '';
    const absolute = path.startsWith('/');
    if (absolute) {
      if (!path.startsWith(prefix)) return '';
      path = path.slice(prefix.length);
    }
    const parts = absolute ? [] : base.split('/').slice(0,-1);
    for (const piece of path.split('/')) {
      if (!piece || piece === '.') continue;
      if (piece === '..') { if (!parts.length) return ''; parts.pop(); }
      else parts.push(piece);
    }
    const name = parts.join('/');
    return Object.prototype.hasOwnProperty.call(files,name) ? name : '';
  }
  function encode(text,type) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i=0;i<bytes.length;i+=16384) bin += String.fromCharCode(...bytes.subarray(i,i+16384));
    return 'data:' + type + ';base64,' + btoa(bin);
  }
  function resource(ref,base) {
    const name = lookup(ref,base);
    if (!name || active.has(name) || active.size > 6) return '';
    if (!cache.has(name)) {
      const source = files[name];
      if (typeof source !== 'string') return '';
      active.add(name);
      let url = '';
      if (/^data:[\w+./-]+;base64,[A-Za-z0-9+/=]*$/.test(source)) url = source;
      else if (/\.m?js$/i.test(name)) url = encode(typeof rfPanelSource==='function'?rfPanelSource(plugin,name,source):source,'text/javascript');
      else if (/\.css$/i.test(name)) url = encode(styles(source,name),'text/css');
      else if (/\.svg$/i.test(name)) url = encode(source,'image/svg+xml');
      active.delete(name);
      cache.set(name,url);
    }
    const url = cache.get(name);
    budget -= url.length;
    if (budget < 0) throw Error('插件展开后的资源体积超出限制');
    return url;
  }
  function styles(css,base) {
    return css.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]+))\s*\)|@import\s+["']([^"']+)["']/gi,
      (whole,a,b,c,d) => {
        const uri = resource(a ?? b ?? c ?? d,base);
        if (!uri) return whole;
        return (d ? '@import ' : '') + 'url(' + uri + ')';
      });
  }
  const token = /\x3c!--[\s\S]*?-->|<(script|style|textarea|title)\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>([\s\S]*?)(<\/\1\s*>|$)|<[\w:-]+(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
  function tag(raw) {
    const local = /^<(?:script|link|img|video|audio|source|image|track|input|use)\b/i.test(raw);
    return raw.replace(/(\s+)([\w:.-]+)(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g,
      (whole,gap,key,eq,dq,sq,bare) => {
        const text = dq ?? sq ?? bare;
        const attr = key.toLowerCase();
        let value;
        if (attr === 'style') value = styles(text,basePath);
        else if (local && /^(?:src|href|xlink:href|poster)$/.test(attr)) value = resource(text,basePath);
        else if (local && attr === 'srcset' && !/data:/i.test(text)) {
          value = text.replace(/(^|,\s*)([^,\s]+)/g,(all,separator,path) => separator + (resource(path,basePath)||path));
        }
        if (!value || value === text) return whole;
        const q = sq !== undefined ? "'" : '"';
        return gap + key + eq + q + value + q;
      });
  }
  return String(html).replace(token,(whole,kind,attrs,body,end) => {
    if (whole.startsWith('\x3c!--')) return whole;
    if (!kind) return tag(whole);
    // Parser-inserted deferred scripts run in document order, with the complete DOM.
    // Leave data blocks, module tags, and plain HTML message scripts alone.
    if (activate && kind.toLowerCase()==='script') {
      const type=attrs.match(/\stype\s*=\s*["']?([^\s"'>]+)/i)?.[1]||'';
      if(!type||/^(?:text|application)\/(?:java|ecma)script$/i.test(type)){
        const attr=attrs.replace(/\s+(?:async|defer)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?(?=\s|$)/gi,'');
        if(/\ssrc\s*=/i.test(attr))return tag('<script defer'+attr+'>')+end;
        const code='(function(tavo,window,document){\n'+body+'\n}).call(window,window.tavo,window,document);';
        return '<script defer'+attr+' src="'+encode(code,'text/javascript')+'">'+end;
      }
    }
    return tag('<'+kind+attrs+'>') + (kind.toLowerCase() === 'style' ? styles(body,basePath) : body) + end;
  });
}



// 插件元数据、显示位置和设置。这里不执行包内代码。
const plugLocations={inputActions:'输入菜单',composerActions:'输入操作',sidebar:'侧边栏',lastMessageActions:'最后一条消息',chat:'聊天页面',messages:'消息区域'};
const plugPermNames={input:'输入框',message:'对话消息',chat:'会话',generate:'模型生成',variable:'变量',file:'文件',network:'网络',tts:'语音',character:'角色',persona:'用户设定',lorebook:'世界书',preset:'预设',regex:'正则',memory:'记忆',storage:'本地存储',ui:'界面'};
const plugPackages=()=>lib.plugins??=([]);
const plugById=id=>plugPackages().find(p=>p.id===id);
const plugValidKey=k=>typeof k==='string'&&k.length>0&&!['__proto__','constructor','prototype'].includes(k);
const plugList=v=>Array.isArray(v)?v:[];
const plugObject=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const plugCleanObject=v=>Object.fromEntries(Object.entries(plugObject(v)?v:{}).filter(([k])=>plugValidKey(k)));
const plugClone=v=>JSON.parse(JSON.stringify(v));
const plugSize=n=>n>1048576?(n/1048576).toFixed(1)+' MB':Math.max(1,Math.ceil((n||1)/1024))+' KB';
let plugSelection='',plugBatch=null,plugDraft=null;
function pluginVisible(p,k){
 const fallback=p?.manifest?.contributes?.visible;
 return Object.hasOwn(p?.visible||{},k)?p.visible[k]!==false:fallback?.[k]!==false
}
function plugContributions(p){
 const contrib=p.manifest?.contributes||{},result=[];
 for(const kind of ['lastMessageActions','inputActions','composerActions','sidebar','htmlFragments']){
  for(const item of plugList(contrib[kind])){
   if(!item||typeof item!=='object')continue;
   const location=kind!=='htmlFragments'?kind:String(item.mount||'').startsWith('/messages')?'messages':'chat';
   const id=String(item.id||item.src||'');
   if(!id)continue;
   const label=DJTpg.text(p,item.label||item.name||item.title||'')||(kind==='htmlFragments'?'打开 · '+(p.name||id):id);
   const role=['user','character','any'].includes(item.role)?item.role:'character';
   result.push({kind,id,label,role,location,src:item.src||'',mount:item.mount||'',icon:item.icon||''})
  }
 }
 return result
}
function pluginActions(p){return p.enabled?plugContributions(p).filter(x=>pluginVisible(p,x.location)):[]}
function plugActionLink(p,x){
 const icon=p.files?.[x.icon];
 return `<button type="button" data-go="plugRun" data-id="${esc(JSON.stringify([p.id,x.kind,x.id]))}" class="plug-run" title="${esc(p.name+' · '+x.label)}">${plugImage(icon,'')||ic(x.kind==='lastMessageActions'?'star':x.kind==='htmlFragments'?'code':'feather')}<span>${esc(x.label)}</span></button>`
}
function pluginShortcuts(role='character',only=''){
 return plugPackages().map(p=>{
  const list=pluginActions(p).filter(x=>x.kind!=='htmlFragments'&&(!only||x.kind===only)&&(x.kind!=='lastMessageActions'||x.role==='any'||x.role===role));
  return list.length?`<section class="plug-quick"><b>${esc(p.name)}</b><div class="plug-links">${list.map(x=>plugActionLink(p,x)).join('')}</div></section>`:''
 }).join('')
}
function plugImage(source,alt){
 return typeof source==='string'&&source.length<6000000&&/^data:image\/(?:png|gif|webp|jpeg|bmp);base64,[a-z0-9+/]+=*$/i.test(source)?'<img loading="lazy" alt="'+esc(alt)+'" src="'+source+'">':''
}
function plugIdentity(p){
 return `<div class="plug-name"><span class="plug-cover">${plugImage(p.cover,'')||ic('feather')}</span><div><b>${esc(p.name||p.id)}</b><small>v${esc(p.version||'—')} · ${esc(p.author||'作者未标注')}</small></div></div>`
}
function plugSafety(p){
 const perms=plugList(p.permissions).filter(x=>typeof x==='string');
 const warnings=[...plugList(p.warnings)];
 const unsupported=perms.filter(x=>!['input','message','chat','generate','variable','character','persona','lorebook','preset','regex','storage','ui','file'].includes(x));
 if(unsupported.length)warnings.push('未开放或需额外支持的权限 · '+unsupported.join('、'));
 if(perms.includes('generate'))warnings.push('调用模型可能产生费用，请按需授权。');
 if(p.manifest?.contributes?.fileProcessors?.length)warnings.push('文件处理器需要原生支持。');
 const labels=perms.map(k=>Object.hasOwn(plugPermNames,k)?plugPermNames[k]:k).join('、');
 return `<p class="plug-hint">声明权限　${esc(labels||'未声明')}</p>${warnings.length?'<div class="tip">'+warnings.map(x=>'<p>'+esc(x)+'</p>').join('')+'</div>':''}`
}
function plugNotice(message){const ok=persist();toast(ok===false?'浏览器空间不足，变更只在本页保留':message)}
function plugHalt(p){if(typeof pluginStop==='function')pluginStop(p.id)}
function pluginPanel(id=''){
 plugBatch=null;plugDraft=null;
 if(typeof id==='string'&&id&&plugById(id))return plugInfo(id);
 const list=plugPackages(),n=list.filter(p=>p.enabled).length;
 modal('Tavo 插件','api',`<div class="row"><div><b>已安装 ${list.length} 个</b><div class="plug-hint">${n} 个已启用</div></div>${btn('plugImport','导入插件','pill gold','','import')}</div>
 <input type="file" id="plugFiles" hidden multiple>
 ${btn('plugExample','体验示例插件','link','','star')}
 <p id="plugStatus" class="plug-hint" aria-live="polite">支持多选 .tpg 或 .zip 插件包。导入后默认停用，请先核对来源、权限和版本。</p>
 ${list.length?'<div class="plug-list">'+list.map(p=>`<article><div class="row"><button class="plug-open" data-go="plugInfo" data-id="${esc(p.id)}">${plugIdentity(p)}</button>${edSwitch('plugToggle',p.id,'启用'+p.name,p.enabled)}</div><div class="row"><span class="plug-hint">${p.enabled?'已启用':'未启用'} · ${plugSize(p.size)} · ${plugContributions(p).length} 个入口</span>${btn('plugInfo','查看详情','link',p.id,'next')}</div></article>`).join('')+'</div>':'<div class="plug-zero">'+ic('feather')+'<b>还没有安装插件</b><span>可先体验示例，再从本机选取插件包。</span></div>'}
 <div class="actionbar">${btn('frontHub','前端与插件')+btn('close','完成','pill gold')}</div>`);
 $('plugFiles').onchange=plugReceive;
}
async function plugReceive(e){
 const input=e.target,files=Array.from(input.files||[]),status=$('plugStatus');
 if(!files.length)return;
 const button=$('dialog').querySelector('[data-go="plugImport"]');
 if(button)button.disabled=true;
 const batch={items:[],issues:[]},ids=new Set();
 for(let i=0;i<files.length;i++){
  if(input.isConnected===false)return;
  const file=files[i];status.textContent='读取 '+(i+1)+' / '+files.length+'　'+file.name;
  try{
   if(file.size>33554432)throw Error('单个压缩包超过 32 MB');
   const p=await DJTpg.parse(new Uint8Array(await file.arrayBuffer()),file.name);
   if(!p||!plugValidKey(p.id))throw Error('缺少有效的插件编号');
   if(ids.has(p.id))throw Error('这批文件中已包含同编号插件');
   ids.add(p.id);
   batch.items.push({p,prior:plugById(p.id)})
  }catch(e){batch.issues.push(file.name+' · '+String(e.message||'插件包无法读取').slice(0,320))}
 }
 if(input.isConnected===false)return;
 input.value='';if(button)button.disabled=false;
 if(!batch.items.length){status.textContent=batch.issues.join('\n');return}
 plugBatch=batch;
 plugReview()
}
function plugReview(){
 const {items,issues}=plugBatch;
 modal('核对插件包','import',`<p class="plug-hint">${items.length} 个可安装，${issues.length} 个已跳过。安装不会运行插件代码。</p>
 ${items.map(({p,prior},i)=>`<section class="plug-check">
 <div class="row">${plugIdentity(p)}<button class="slide" type="button" data-go="plugCheck" id="plugChoose${i}" aria-pressed="${!prior}" aria-label="${esc((prior?'替换':'安装')+p.name)}"></button></div>
 <small>${esc(p.id)}</small>${p.description?'<p class="plug-summary">'+esc(p.description)+'</p>':''}
 ${plugSafety(p)}
 ${prior?'<p class="tip">已有同编号插件「'+esc(prior.name)+'」v'+esc(prior.version)+'。勾选后替换其程序，保留本地变量和兼容设置，重置为停用。请确认作者与来源。</p>':''}
 </section>`).join('')}
 ${issues.length?'<details class="advanced"><summary>查看跳过原因</summary><p class="plug-summary">'+esc(issues.join('\n'))+'</p></details>':''}
 <div class="actionbar plug-btm">${btn('plugPanel','取消')+btn('plugInstall','确认安装','pill gold')}</div>`)
}
function plugRecord(p,old){
 const config=plugCleanObject(p.defaults);
 for(const f of plugSettings(p)){
  if(!plugValidKey(f.key)||Object.hasOwn(config,f.key))continue;
  if(f.type==='switch')config[f.key]=false;
  if(f.type==='list')config[f.key]=[];
  if(['text','textarea'].includes(f.type))config[f.key]='';
  if(f.type==='slider')config[f.key]=f.min??0;
 }
 if(old?.config)for(const [k,v] of Object.entries(old.config)){
  if(Object.hasOwn(config,k)&&typeof config[k]===typeof v&&Array.isArray(config[k])===Array.isArray(v))config[k]=v
 }
 return {...p,enabled:false,rfInstall:frontNonce(),rfAuto:false,rfPermissions:null,config:plugClone(config),store:plugCleanObject(old?.store),visible:plugCleanObject(old?.visible)}
}
function plugInstall(){
 if(!plugBatch)return;
 const selected=plugBatch.items.filter((o,i)=>$('plugChoose'+i)?.getAttribute('aria-pressed')==='true');
 if(!selected.length)return toast('请先勾选要安装或替换的插件');
 const list=plugPackages().slice();
 for(const {p,prior} of selected){
  const ix=list.findIndex(v=>v.id===p.id);
  if(prior!==list[ix])throw Error('插件已变化，请重新导入');
  const record=plugRecord(p,prior);
  if(ix<0)list.push(record);else{plugHalt(prior);rfPermissionForget(prior);list[ix]=record}
 }
 lib.plugins=list;plugBatch=null;
 plugNotice('已安装 '+selected.length+' 个插件，请按需启用');
 pluginPanel(selected.length===1?selected[0].p.id:'')
}
function plugInfo(id){
 const p=plugById(id);if(!p)return pluginPanel();
 plugSelection=id;plugDraft=null;
 const items=plugContributions(p),locs=[...new Set(items.map(x=>x.location))];
 const hasSettings=plugList(p.schema).length;
 const lastRole=typeof playing!=='undefined'&&playing?.history?.length&&!$('scene').hidden?'character':'';
 const groups=locs.map(k=>{
   const actions=items.filter(x=>x.location===k);
   return `<section class="plug-position"><div class="row"><span>${esc(plugLocations[k])} · ${actions.length}</span>${edSwitch('plugVisible',k,'显示'+plugLocations[k],pluginVisible(p,k))}</div>
   ${pluginVisible(p,k)?'<div class="plug-links">'+actions.map(x=>
    p.enabled&&!(k==='lastMessageActions'&&(!lastRole||!['any',lastRole].includes(x.role)))?plugActionLink(p,x):'<span class="plug-off">'+esc(x.label)+'</span>').join('')+'</div>':''}
   ${k==='lastMessageActions'&&!lastRole?'<small>进入剧情后可对最后一条消息执行操作。</small>':''}</section>`
 }).join('');
 modal('插件详情','api',`<div class="row">${plugIdentity(p)}${edSwitch('plugToggle',p.id,'启用'+p.name,p.enabled)}</div>
 <p class="plug-hint">${esc(p.id)} · ${plugSize(p.size)}</p>
 ${p.description?'<p class="plug-summary">'+esc(p.description)+'</p>':''}
 ${plugSafety(p)}
 <div class="actionbar">${hasSettings?btn('plugConfig','插件设置','pill',id,'tune'):''}${p.enabled?btn('plugLaunch','打开插件','pill gold',id,'api'):btn('plugToggle','启用插件','pill gold',id,'check')}</div>
 ${typeof frontPinButton==='function'?frontPinButton(p):''}<p class="plug-hint">${p.enabled?'可手动运行动作，进入剧情后也可挂载到本场。':'当前已停用。启用前请确认插件来自可信来源。'}不提供跨站请求或系统文件访问，返回大厅后停止。</p>
 ${groups?'<div><div class="row"><b>显示位置与动作</b>'+btn('plugVisReset','恢复默认','link')+'</div>'+groups+'</div>':''}
 <details class="advanced"><summary>版本与本地数据</summary><div class="stack"><p class="plug-hint">规范 v${esc(p.specVersion||1)} · 最低 Tavo 版本 ${esc(p.manifest?.minAppVersion||'未指定')}<br>包内文件 ${Object.keys(p.files||{}).length} 个 · 已存 ${Object.keys(p.store||{}).length} 个变量</p>
 ${p.manifest?.releaseNotes?'<p class="plug-summary">'+esc(DJTpg.text(p,p.manifest.releaseNotes))+'</p>':''}
 ${btn('plugClear','清除本地变量','link',id,'trash')+btn('plugRemove','卸载插件','link',id,'trash')}</div></details>
 ${btn('plugPanel','返回插件列表','pill','','back')}`)
}


// 配置条件只读取前置可见字段，无脚本、动态属性或函数调用。
function plugWhen(source,ctx){
 if(!source)return true;
 if(typeof source!=='string'||source.length>1800)return false;
 try{
  const s=source.trim(),re=/\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[A-Za-z_][\w-]*|-?\d+(?:\.\d+)?|&&|\|\||==|!=|>=|<=|[<>![\](),.])/y;
  const tokens=[];let n=0,j=0;
  while(n<s.length){
   if(tokens.length>300)return false;
   re.lastIndex=n;const m=re.exec(s);if(!m)return false;
   tokens.push(m[1]);n=re.lastIndex
  }
  function requireToken(x){if(tokens[j++]!==x)throw Error()}
  function literal(x){if(!/^['"]/.test(x||''))throw Error();return x.slice(1,-1).replace(/\\(['"\\nrt])/g,(_,v)=>({n:'\n',r:'\r',t:'\t'})[v]??v)}
  function unit(){
   const t=tokens[j++];
   if(t==='!')return !unit();
   if(t==='('){const v=or();requireToken(')');return v}
   if(t==='contains'){requireToken('(');const str=unit();requireToken(',');const sub=unit();requireToken(')');return typeof str==='string'&&typeof sub==='string'&&str.includes(sub)}
   if(t==='true'||t==='false')return t==='true';
   if(t==='config'){
    let k;
    if(tokens[j]==='.'){j++;k=tokens[j++]}else{requireToken('[');k=literal(tokens[j++]);requireToken(']')}
    return plugValidKey(k)&&Object.hasOwn(ctx,k)?ctx[k]:undefined
   }
   if(t!=null&&Number.isFinite(Number(t)))return Number(t);
   return literal(t)
  }
  function cmp(){
   const a=unit(),op=tokens[j];
   if(!['==','!=','>','<','>=','<='].includes(op))return a;
   j++;const b=unit();if(a===undefined||b===undefined)return false;
   if(op==='==')return a===b;
   if(op==='!=')return a!==b;
   if(typeof a!=='number'||typeof b!=='number')return false;
   return op==='>'?a>b:op==='<'?a<b:op==='>='?a>=b:a<=b
  }
  function and(){let v=cmp();while(tokens[j]==='&&'){j++;const b=cmp();v=v&&b}return v}
  function or(){let v=and();while(tokens[j]==='||'){j++;const b=and();v=v||b}return v}
  return or()===true&&j===tokens.length
 }catch{return false}
}
function plugSettings(p){
 const schema=Array.isArray(p.schema)?p.schema:DJTpg.localized(p,p.manifest?.contributes?.settings?.schema||[]);
 return plugList(schema).filter(t=>plugObject(t)&&['switch','text','slider','textarea','select','list','header','info','break','divider','number'].includes(t.type)&&(plugValidKey(t.key)||['header','info','break','divider'].includes(t.type)))
}
function plugConditions(schema,data){
 const ctx=Object.create(null);
 return schema.map(f=>{
  const shown=plugWhen(f.when,ctx);
  if(shown&&plugValidKey(f.key)&&f.type!=='list')ctx[f.key]=data[f.key];
  return shown
 })
}
function plugFields(f){return plugList(f.items?.fields).filter(k=>plugValidKey(k?.key)&&['text','textarea'].includes(k?.type))}
function plugNewEntry(f){
 return Object.fromEntries(plugFields(f).map(field=>[field.key,typeof field.default==='string'?field.default:'']))
}
function plugInput(f,id,v,inList=false){
 const hint=esc(f.placeholder??(inList?'':f.label||f.key)),label=esc(f.label||f.key);
 const attrs=`id="${id}" placeholder="${hint}" autocomplete="off"${f.required?' required':''}`;
 return f.type==='textarea'?`<label>${label}<textarea ${attrs} rows="${Math.max(2,Math.min(12,Number(f.minLines)||3))}">${'\n'+esc(v)}</textarea></label>`:`<label>${label}<input ${attrs} type="${f.type==='number'?'number':'text'}" value="${esc(v)}"></label>`
}
function plugSetting(f,i){
 const v=plugDraft.data[f.key],k='plugF'+i,name=esc(f.label||f.key),note=f.description?'<small>'+esc(f.description)+'</small>':'';
 const opts=plugList(f.options);
 switch(f.type){
  case 'info':return `<p class="${f.icon==='warning'?'tip':'plug-hint'}">${esc(f.text)}</p>`;
  case 'header':return '<h3>'+name+'</h3>';
  case 'divider':return '<div class="line"></div>';
  case 'break':return '<div class="plug-break"></div>';
  case 'switch':return `<div class="row"><span>${name}</span>${edSwitch('plugSwitch',i,f.label||f.key,!!v)}</div>`+note;
  case 'select':return `<label>${name}<select id="${k}">${opts.map(o=>{
    const val=String(o?.value??o),txt=o?.label??val;
    return `<option value="${esc(val)}" ${String(v)===val?'selected':''}>${esc(txt)}</option>`
  }).join('')}</select></label>`+note;
  case 'slider':return `<label>${name} <output id="${k}out">${esc(v??f.min)}</output><input id="${k}" type="range" min="${esc(f.min??0)}" max="${esc(f.max??100)}" step="${esc(f.step??1)}" value="${esc(v??f.min)}"></label>`+note;
  case 'list':{
   const arr=plugList(v),fields=plugFields(f);
   return `<div class="row"><b>${name} · ${arr.length}</b>${!f.fixed&&arr.length<(f.max??Infinity)?btn('plugAddRow','新增','link',i,'plus'):''}</div>${note}${arr.map((item,n)=>{
    const ref=i+':'+n,sortable=f.sortable?edButton('plugUp',ref,'up','上移',n===0)+edButton('plugDown',ref,'down','下移',n===arr.length-1):'';
    return `<details class="plug-entry" id="plugR${i}-${n}"><summary>${n+1}　${esc(short(String(item?.[f.items?.titleKey]||f.label||f.key),50))}</summary><div class="stack">
     ${fields.map((field,j)=>plugInput(field,k+'-'+n+'-'+j,item?.[field.key]||'',true)).join('')}
     <div class="plug-links">${sortable}${!f.fixed&&arr.length>(f.min??0)?btn('plugDrop', '移除此项','link',ref,'trash'):''}</div></div></details>`
   }).join('')}`
  }
  default:return plugInput(f,k,v??'')+note
 }
}
function plugReadSettings(){
 const {schema,data}=plugDraft;
 for(const [i,f] of schema.entries()){
  if(!plugValidKey(f.key))continue;
  const key='plugF'+i,d=$(key);
  if(f.type==='list'){
   const fields=plugFields(f);
   data[f.key]=plugList(data[f.key]).map((v,n)=>fields.length?{...plugCleanObject(v),...Object.fromEntries(fields.map((field,j)=>[field.key,$(key+'-'+n+'-'+j)?.value??v?.[field.key]??'']))}:v);
  }else if(d){
   data[f.key]=['number','slider'].includes(f.type)?Number(d.value):d.value;
   if(f.type==='slider'&&$(key+'out'))$(key+'out').textContent=d.value
  }
 }
 const visible=plugConditions(schema,data);
 visible.forEach((v,i)=>{if($('plugBox'+i))$('plugBox'+i).hidden=!v});
 return visible
}
function plugForm(p,refresh=false,focus=''){
 if(!refresh)plugDraft={p,schema:plugSettings(p),data:plugClone({...plugCleanObject(p.defaults),...plugCleanObject(p.config)})};
 const {schema,data}=plugDraft;
 for(const f of schema){
  if(plugValidKey(f.key)&&!(f.key in data))data[f.key]=f.default??(f.type==='list'?[]:f.type==='switch'?false:'')
 }
 const visible=plugConditions(schema,data);
 const markup=schema.map((f,i)=>`<section class="plug-box" id="plugBox${i}" ${visible[i]?'':'hidden'}>${plugSetting(f,i)}</section>`).join('');
 modal('插件设置','tune',`<div class="row"><b class="plug-title">${esc(p.name)}</b>${btn('plugDefaults','恢复默认','link')}</div>
 <div id="plugFields">${markup}</div><div class="actionbar plug-btm">${btn('plugInfo','取消','pill',p.id)+btn('plugSave','保存设置','pill gold',p.id)}</div>`);
 $('plugFields').oninput=$('plugFields').onchange=plugReadSettings;
 if(focus&&$(focus)){$(focus).open=true;$(focus).scrollIntoView({block:'center'})}
}
function plugRow(go,id){
 const {p,schema,data}=plugDraft;
 plugReadSettings();
 const [i,n]=id.split(':').map(Number),f=schema[i],a=data[f.key];
 let next=n;
 if(go==='plugAddRow'&&!f.fixed&&a.length<(f.max??Infinity)){a.push(plugNewEntry(f));next=a.length-1}
 if(go==='plugDrop'&&!f.fixed&&a.length>(f.min??0)){a.splice(n,1);next=Math.min(n,a.length-1)}
 if((go==='plugUp'||go==='plugDown')&&f.sortable){
  next=n+(go==='plugUp'?-1:1);
  if(a[next])[a[n],a[next]]=[a[next],a[n]]
 }
 plugForm(p,true,next>=0?'plugR'+i+'-'+next:'plugBox'+i)
}
function plugSaveSettings(){
 const {p,schema,data}=plugDraft,show=plugReadSettings();
 const valid=plugCleanObject(p.config);
 for(const [i,f] of schema.entries()){
  if(!show[i]||!plugValidKey(f.key))continue;
  const v=data[f.key],label=f.label||f.key;
  if(f.type==='list'){
   if(v.length<(f.min||0)||v.length>(f.max??Infinity))return toast('请检查「'+label+'」的条目数量');
   for(const [n,o] of v.entries()){
    const bad=plugFields(f).find(field=>field.required&&!String(o[field.key]||'').trim());
    if(bad){
     const item=$('plugR'+i+'-'+n);item.open=true;item.scrollIntoView({block:'center'});
     return toast('请填写「'+label+'」第 '+(n+1)+' 项的'+(bad.label||bad.key))
    }
   }
  }else if(f.required&&!String(v??'').trim())return toast('请填写「'+label+'」');
  valid[f.key]=v
 }
 if(plugDraft.reset)for(const [i,f] of schema.entries())if(plugValidKey(f.key)&&!show[i])valid[f.key]=data[f.key];
 p.config=valid;plugHalt(p);plugNotice('插件设置已保存，下次打开生效');plugInfo(p.id)
}
async function pluginImport(bytes,filename){
 const p=await DJTpg.parse(bytes,filename);if(!p||!plugValidKey(p.id))throw Error('插件编号无效');
 plugBatch={items:[{p,prior:plugById(p.id)}],issues:[]};plugReview()
}
function pluginAct(go,id,el){
 if(go==='plugRevoke')return rfRevokeGrant(id);
 if(go==='plugAutoOff')return rfSetAuto(id,false);
 if(go==='plugAutoOn')return frontPin(id,true);
 if(go==='plugPanel')return pluginPanel();
 if(go==='plugImport')return $('plugFiles').click();
 if(go==='plugExample')return pluginImport(frontExampleBytes(),'青丘随行笺.tpg');
 if(go==='plugInstall')return plugInstall();
 if(go==='plugCheck'){el.setAttribute('aria-pressed',String(el.getAttribute('aria-pressed')!=='true'));return}
 if(go==='plugRun'){
  if(el?.closest?.('#rfTray'))rfMenu(true);
  const [pid,kind,actionId]=JSON.parse(id),p=plugById(pid);
  if(!p?.enabled||!pluginActions(p).some(a=>a.id===actionId&&a.kind===kind))return toast('该入口已停用');
  return pluginLaunch(pid,kind,actionId)
 }
 const p=plugById(['plugVisible','plugVisReset','plugDefaults','plugSwitch','plugAddRow','plugDrop','plugUp','plugDown'].includes(go)?plugSelection:id);
 if(!p)return pluginPanel();
 if(go==='plugInfo')return plugInfo(p.id);
 if(go==='plugLaunch'){if(p.enabled)return pluginLaunch(p.id,'panel','');return toast('请先启用此插件')}
 if(go==='plugToggle'){
  const isList=!!$('plugFiles');
  if(p.enabled)plugHalt(p);
  p.enabled=!p.enabled;if(!p.enabled)p.rfAuto=false;if(frontSession())mountFrames($('scene'));plugNotice(p.enabled?'已启用，点击插件入口运行':'已停用');
  return isList?pluginPanel():plugInfo(p.id)
 }
 if(go==='plugConfig')return plugForm(p);
 if(go==='plugVisible'){
  if(!Object.hasOwn(plugLocations,id))return;
  const value=!pluginVisible(p,id);
  p.visible={...p.visible,[id]:value};
  if(!value)plugHalt(p);
  persist();return plugInfo(p.id)
 }
 if(go==='plugVisReset'){p.visible={};plugHalt(p);persist();return plugInfo(p.id)}
 if(go==='plugSwitch'){
  const f=plugDraft.schema[Number(id)];
  plugDraft.data[f.key]=!plugDraft.data[f.key];el.setAttribute('aria-pressed',String(plugDraft.data[f.key]));return plugReadSettings()
 }
 if(['plugAddRow','plugDrop','plugUp','plugDown'].includes(go))return plugRow(go,id);
 if(go==='plugDefaults'){
  plugDraft.data=plugCleanObject(plugClone(p.defaults||{}));plugDraft.reset=true;
  return plugForm(p,true)
 }
 if(go==='plugSave')return plugSaveSettings();
 if(go==='plugClear'||go==='plugRemove'){
  const remove=go==='plugRemove',title=remove?'卸载插件':'清除本地变量';
  modal(title,'trash',`<p class="copy">${remove?'将移除插件、设置和该插件保存的变量。':'仅清除此插件独立保存的变量。插件及设置将保留。'}请确认要对「${esc(p.name)}」执行此操作。</p>
   <div class="actionbar">${btn('plugInfo','取消','pill',p.id)+btn(remove?'plugRemoveOK':'plugClearOK',title,'pill gold',p.id)}</div>`);return
 }
 if(go==='plugClearOK'){plugHalt(p);p.store={};plugNotice('已清除插件本地变量');return plugInfo(p.id)}
 if(go==='plugRemoveOK'){plugHalt(p);rfPermissionForget(p);lib.plugins=plugPackages().filter(q=>q!==p);plugNotice('已卸载插件');return pluginPanel()}
}


// Read-only TavoJS views. Keep resource and connection permissions separate.
async function frontResourceRPC(ctx,path,args){
 const [kind,op,extra]=path.split('.');
 const names={regex:'正则分组',lorebook:'世界书',persona:'用户身份',character:'角色卡',preset:'预设'};
 if(!Object.hasOwn(names,kind)||extra!==undefined||!['all','get','find','export'].includes(op))throw Error('不支持的资料操作 '+path);
 await frontRequire(ctx,kind,'读取'+names[kind]);
 const [query,options]=args;
 const items=kind==='regex'?rxNativeGroups({},false):kind==='character'?roster():kind==='persona'?personaList():kind==='lorebook'?lib.books:lib.presets;
 const idOf=item=>frontId(String(item.id));
 const brief=item=>({id:idOf(item),name:item.name,...(kind==='character'?{avatar:item.avatar||''}:{})});
 // Preserve portable resource extensions while dropping private connection metadata.
 function snapshot(value){
  const restricted=/^(?:__proto__|constructor|prototype|api|api[_-]?(?:key|token|secret|profiles?)|authorization|proxy[_-]?authorization|(?:access|refresh|auth|bearer)[_-]?token|token|password|secret|credentials|headers)$/i;
  return JSON.parse(JSON.stringify(value,(key,v)=>restricted.test(key)?undefined:v))
 }
 function detail(item){
  const b=brief(item);
  if(kind==='regex')return {...b,entries:item.entries};
  if(kind==='lorebook')return {...DJLore.export(item),...b};
  if(kind==='persona')return {...b,description:item.description||'',avatar:item.avatar||'',active:item.id===(lib.identityDefault??lib.identity),sortIndex:items.indexOf(item)};
  if(kind==='character')return {...b,description:item.desc||'',firstMes:item.opening||'',personality:item.personality||'',scenario:item.scenario||'',
   mesExample:item.examples||'',creatorNotes:item.creatorNotes||'',systemPrompt:item.systemPrompt||'',postHistoryInstructions:item.postHistory||'',
   alternateGreetings:item.alternateGreetings||[],tags:item.tags||(item.title?[item.title]:[]),creator:item.creator||'',characterVersion:item.charVersion||'',
   nickname:item.nickname||'',groupOnlyGreetings:item.groupOnlyGreetings||[]};
  return {...b,basicPrompts:item.basicPrompts||{},entries:item.items.map(e=>({
   identifier:e.identifier||e.id,name:e.name,content:e.content||'',enabled:e.enabled!==false,active:e.active!==false,
   type:e.type||(e.marker?'marker':'custom'),role:e.role||'system',injectionPosition:e.position==='depth'?'absolute':'relative',injectionDepth:e.depth??4
  }))}
 }
 if(op==='all')return items.map(brief);
 if(op==='find'){
  if(typeof query!=='string')throw Error('按名称查找需要文本');
  const match=options?.match??'exact';
  if(!['exact','prefix','suffix','contains'].includes(match))throw Error('未知的名称匹配方式');
  return snapshot(items.filter(({name})=>match==='prefix'?name.startsWith(query):match==='suffix'?name.endsWith(query):match==='contains'?name.includes(query):name===query).map(detail))
 }
 const id=query?.id??query;
 const item=items.find(x=>String(idOf(x))===String(id))||items.find(x=>String(x.id)===String(id));
 if(op==='get')return item?snapshot(detail(item)):null;
 if(!item)throw Error('所选资料不存在');
 if(kind==='persona')throw Error('用户身份暂不支持导出');
 const format=options?.format??(kind==='regex'?'zip':'json');
 if(format!=='object'&&(format!=='json'||kind==='regex'))throw Error('此格式暂不可用，请指定 format 为 object');
 let portable;
 if(kind==='character'){
  const c=detail(item);
  portable={spec:'chara_card_v3',spec_version:'3.0',data:{
   name:c.name,description:c.description,first_mes:c.firstMes,personality:c.personality,scenario:c.scenario,mes_example:c.mesExample,
   creator_notes:c.creatorNotes,system_prompt:c.systemPrompt,post_history_instructions:c.postHistoryInstructions,alternate_greetings:c.alternateGreetings,
   tags:c.tags,creator:c.creator,character_version:c.characterVersion,nickname:c.nickname,group_only_greetings:c.groupOnlyGreetings,
   extensions:item.depthPrompt?{depth_prompt:{prompt:item.depthPrompt,depth:item.noteDepth??4,role:item.noteRole||'system'}}:{}
  }}
 }else if(kind==='lorebook')portable=DJLore.exportCardBook(item);
 else if(kind==='preset')portable=DJPreset.export(item);
 else portable={name:item.name,entries:item.entries};
 const obj=snapshot(portable);
 if(format==='object')return obj;
 const name=kind+'-'+idOf(item)+'.json',content=JSON.stringify(obj);
 const saved=await frontFile(ctx,'file.save',[name,content,'chat']);
 return {name,path:saved,size:new TextEncoder().encode(content).length,mimeType:'application/json'}
}



// Public TavoJS messages are a projection of the round transcript. Keep all
// application metadata, secrets, backups and nonselected variants off the wire.
function frontTagRound(s,r){
 return r.frontKey?r:{...r,frontKey:uid()}
}
function frontRowId(s,r,i,j){
 return r.frontRows?.[j]?.id??frontId([s.uuid,'msg',r.frontKey||'old'+i,j].join('/'))
}
function frontMessages(s){
 const rows=[];
 if(!s)return rows;
 s.history.forEach((r,roundIndex)=>{
  const push=(wireIndex,role,content,characterId)=>rows.push({
   id:frontRowId(s,r,roundIndex,wireIndex),role,characterId,content,
   hidden:!!r.frontRows?.[wireIndex]?.hidden,roundIndex,wireIndex
  });
  if(r.input)push(-1,'user',r.input,0);
  wireRows(s,r).forEach((msg,j)=>{
   const actor=wireActor(s,r,j);
   const speaker=actor?.id??s.ids[r.lines[j]?.speaker]??s.ids[0];
   push(j,'assistant',wireBody(s,r,j,msg.content),speaker==null?0:frontId(speaker))
  })
 });
 return rows
}
function frontPublicMessage(m){
 if(!m)return null;
 const {id,role,content,hidden}=m;
 return role==='user'?{id,role,content,hidden}:{id,role,characterId:m.characterId,content,hidden}
}
function frontFindMessages(rows,range,filter){
 if(filter!=null){
  if(typeof filter!=='object'||Array.isArray(filter))return [];
  const {role,hidden,characters}=filter;
  if(characters!=null&&!Array.isArray(characters))return [];
  rows=rows.filter(m=>(role==null||m.role===role)&&(hidden==null||m.hidden===hidden)&&
   (!characters?.length||m.role==='assistant'&&characters.includes(m.characterId)))
 }
 if(range==null)return rows;
 if(Number.isSafeInteger(range)){
  const one=rows.at(range);return one?[one]:[]
 }
 if(!Array.isArray(range)||range.length>2||!range.every(Number.isSafeInteger))return [];
 if(!range.length)return rows;
 const resolve=i=>i<0?rows.length+i:i;
 const first=Math.max(0,resolve(range[0]));
 const last=range.length===1?rows.length-1:resolve(range[1]);
 return last<first?[]:rows.slice(first,last+1)
}
function frontChatSummary(s){
 if(!s)return null;
 const w=world(s.wid),p=chosen(),cs=s.ids.map(char).filter(Boolean);
 const brief=c=>({id:frontId(c.id),name:c.name||''});
 const rules=typeof rxNativeGroups==='function'?rxNativeGroups(scriptScope(s,cs,''),true):[];
 return {
  id:frontId(s.uuid),name:w.name||'',characters:cs.map(brief),
  persona:s.identity?{id:frontId(s.identity),name:s.name||''}:null,
  preset:p?{id:frontId(p.id||lib.preset||'preset'),name:p.name||''}:null,
  lorebooks:booksFor(s,cs).map(brief),
  regexes:rules.map(brief),
  overrideScenario:w.setting||w.desc||'',allowSelfResponses:false,
  responseMode:!lib.api.multi?'scenario':({mention:'manual',natural:'natural',all:'everyone'}[lib.api.reply]||'everyone')
 }
}
function frontCandidate(id,content,reasoning){
 const result={id,content};
 if(typeof reasoning==='string'&&reasoning)result.reasoning=reasoning;
 return result
}
function frontVariants(meta){
 return (meta.variants||[]).filter(v=>v.id!==meta.selected).map(v=>frontCandidate(v.id,v.content,v.reasoning))
}
// Remove just one wire row. Older saves did not have separate speaker or
// message identifiers. Freeze both before changing the positions they used.
function frontRemoveRow(s,m){
 const i=m.roundIndex,j=m.wireIndex,r=s.history[i],old=wireRows(s,r);
 const keep=old.map((_,k)=>k).filter(k=>k!==j);
 const input=j===-1?'':r.input;
 if(!input&&!keep.length){
  s.history=s.history.map((q,k)=>q.frontKey?q:{...q,frontKey:'old'+k});
  s.history.splice(i,1);
  return
 }
 const wire=keep.map(k=>old[k]);
 const actors=keep.map(k=>s.ids.indexOf(wireActor(s,r,k)?.id));
 const frontRows={};
 if(input&&r.frontRows?.[-1])frontRows[-1]=r.frontRows[-1];
 keep.forEach((k,index)=>{frontRows[index]={...r.frontRows?.[k],id:frontRowId(s,r,i,k)}});
 const replacement={...r,input,actors,wire,frontRows};
 if(r.rxBackup)replacement.rxBackup={input:j===-1?'':r.rxBackup.input,wire:keep.map(k=>r.rxBackup.wire[k])};
 replacement.lines=linesFromWire(s,replacement,wire);
 s.history[i]=replacement
}
function frontStoreMeta(s,m,meta){
 const i=m.roundIndex,r=s.history[i];
 s.history[i]={...r,frontRows:{...r.frontRows,[m.wireIndex]:{...meta,id:m.id}}}
}
// A candidate contains already stored text. Selecting it a second time must
// not run receive/edit replacements again.
function frontSelectVariant(s,m,v){
 const i=m.roundIndex,j=m.wireIndex,r=s.history[i],wire=wireRows(s,r).slice();
 const row={...r,rxBackup:r.rxBackup||{input:r.input,wire:wire.slice()}};
 if(j===-1){
  if(!v.content.trim())return false;
  row.input=v.content
 }else{
  wire[j]={role:'assistant',content:wireOutput(s,r,j,v.content)};
  row.wire=wire;row.lines=linesFromWire(s,row,wire)
 }
 s.history[i]=row;return true
}
function frontCandidateSummary(v){
 return v.content+(v.reasoning?'\n推理文本\n'+v.reasoning:'')
}
function frontVariantChange(s,m,action,payload,opts){
 const i=m.roundIndex,j=m.wireIndex,meta={...s.history[i].frontRows?.[j]};
 const fresh=()=>frontId(s.uuid+'/variant/'+m.id+'/'+uid());
 const current=meta.selected??fresh();
 let variants=(meta.variants||[{}]).map(v=>v.id==null||v.id===current?frontCandidate(current,m.content,meta.reasoning):v);
 let id,description,select=false;
 if(action==='create'||action==='update'){
  if(!payload||typeof payload!=='object')return null;
  const {content,reasoning}=payload;
  if((content!==undefined&&typeof content!=='string')||(reasoning!=null&&typeof reasoning!=='string'))return null;
  if(action==='create'){
   if(typeof content!=='string'||j===-1&&!content.trim())return null;
   id=fresh();select=opts?.select!==false;
   const v=frontCandidate(id,content,reasoning);
   variants.push(v);
   description=(select?'新增并选中候选':'新增候选')+'\n'+frontCandidateSummary(v)
  }else{
   id=payload.id;
   const prev=variants.find(v=>v.id===id);
   if(!prev||id===current||content===undefined&&reasoning===undefined||j===-1&&content!=null&&!content.trim())return null;
   const v=frontCandidate(id,content??prev.content,reasoning===undefined?prev.reasoning:reasoning);
   variants=variants.map(item=>item.id===id?v:item);
   description='修改候选\n'+frontCandidateSummary(prev)+'\n改为\n'+frontCandidateSummary(v)
  }
 }else{
  id=payload;
  const v=variants.find(v=>v.id===id);
  if(!v||id===current)return null;
  select=action==='select';
  if(!select)variants=variants.filter(item=>item.id!==id);
  description=(select?'选中候选':'删除候选')+'\n'+frontCandidateSummary(v)
 }
 if(select){
  const chosen=variants.find(v=>v.id===id);
  if(!frontSelectVariant(s,m,chosen))return null;
  meta.reasoning=chosen.reasoning;
  description='当前消息\n'+m.content+'\n'+description
 }
 if(variants.length===1){delete meta.variants;delete meta.selected}
 else{meta.variants=variants;meta.selected=select?id:current}
 frontStoreMeta(s,m,meta);
 return {id,description,refresh:select}
}

function frontAppendRow(s,data){
 if(!data||typeof data.content!=='string'||data.hidden!=null&&typeof data.hidden!=='boolean')return null;
 const {content,characterId}=data,role=data.role??'assistant';
 if(!['user','assistant'].includes(role)||role==='user'&&!content.trim())return null;
 const r={input:'',lines:[],wire:[],actors:[],choices:[],state:s.history.at(-1)?.state};
 let speaker=s.name;
 if(role==='user')r.input=content;
 else{
  const index=characterId==null&&s.ids.length===1?0:s.ids.findIndex(id=>frontId(id)===characterId);
  if(index<0)return null;
  speaker=char(s.ids[index]).name;
  r.actors=[s.ids.length===1?-1:index];
  r.wire=[{role,content:s.ids.length===1?content:wireOutput(s,r,0,content)}];
  r.lines=linesFromWire(s,r,r.wire)
 }
 const row=receiveRound(s,r);
 if(role==='user'&&!row.input.trim())return null;
 s.history.push(row);
 const m=frontMessages(s).at(-1);
 if(!m||m.roundIndex!==s.history.length-1)return null;
 if(data.hidden)frontStoreMeta(s,m,{hidden:true});
 return {id:m.id,refresh:!data.hidden,description:'追加'+(data.hidden?'隐藏':'')+'消息 · '+speaker+'\n'+m.content}
}
function frontUpdateRow(s,m,data){
 if(typeof data.content!=='string'||data.hidden!=null&&typeof data.hidden!=='boolean'||
   data.reasoning!=null&&typeof data.reasoning!=='string'||m.role==='user'&&!data.content.trim())return null;
 const row=s.history[m.roundIndex],meta={...row.frontRows?.[m.wireIndex],hidden:!!data.hidden};
 if(data.content!==m.content)editHistoryMessage(s,m.roundIndex,m.wireIndex,m.role,data.content,false);
 if(data.reasoning!==undefined)meta.reasoning=data.reasoning||undefined;
 frontStoreMeta(s,m,meta);
 const next=frontMessages(s).find(x=>x.id===m.id);
 if(!next)return null;
 return {id:m.id,refresh:m.content!==next.content||m.hidden!==meta.hidden,
  description:'原消息\n'+m.content+'\n改为'+(meta.hidden?'隐藏':'可见')+'消息\n'+frontCandidateSummary({...next,reasoning:meta.reasoning})}
}
async function frontHistoryRPC(ctx,path,args=[]){
 const s=ctx.s,[first,second,third]=args;
 const isVariant=path.startsWith('message.variant.');
 const action=path.split('.').at(-1);
 const read=['message.current','message.get','message.count','message.find','message.variant.list',
  'chat.current','memory.current','memory.getShortTermLength'].includes(path);
 const write=['message.append','message.update','message.delete','message.variant.create','message.variant.update',
  'message.variant.delete','message.variant.select'].includes(path);
 if(!read&&!write)throw Error('当前不支持 '+path);
 if(!s){
  if(path==='message.count'||path==='memory.getShortTermLength')return 0;
  if(path==='message.find')return [];
  if(path==='memory.current')return {enabled:false,memories:[]};
  return null
 }
 if(s!==playing)throw Error('对话已切换，请重新打开');
 if(read&&(path!=='message.current'||ctx.mid==null)){
  await frontRequire(ctx,'history','读取当前对话和角色资料');
  if(s!==playing)throw Error('对话已切换，请重新打开')
 }
 if(path==='chat.current')return frontChatSummary(s);
 if(path==='memory.getShortTermLength')return 0;
 if(path==='memory.current')return {id:frontId(s.uuid+'/memory'),enabled:!!s.memory?.enabled,
  memories:Array.isArray(s.memory?.memories)?s.memory.memories.filter(t=>typeof t==='string'):[]};
 if(path==='message.current'||path==='message.get'){
  if(path==='message.get'&&Number.isSafeInteger(first?.index))return frontPublicMessage(rfRowAt(s,first.index));
  const id=path==='message.current'?ctx.mid:first;
  if(id==null&&path==='message.current')return frontPublicMessage(rfLastRow(s));
  const round=ctx.meta?.roundIndex;
  const local=Number.isInteger(round)?rfRowsIn(s,round,round+1).find(m=>m.id===id):null;
  return frontPublicMessage(local||rfGetRow(s,id))
 }
 const rows=frontMessages(s);
 const byId=id=>Number.isSafeInteger(id)?rows.find(m=>m.id===id):undefined;
 if(path==='message.count')return rows.length;
 if(path==='message.find')return frontFindMessages(rows,first,second).map(frontPublicMessage);
 const m=byId(path==='message.update'?first?.id:first);
 if(!m&&path!=='message.append')return null;
 if(path==='message.variant.list')return frontVariants(s.history[m.roundIndex].frontRows?.[m.wireIndex]||{});
 if(activeJob||failed)throw Error('请先处理未完成的对话');
 // Prepare a detached change. A denial or a concurrent user action must never
 // leave a partial mutation behind or alter a manual save.
 const before=s.history.slice(),next={...s,history:before.slice()};
 let change;
 if(path==='message.append')change=frontAppendRow(next,first);
 else if(path==='message.update')change=frontUpdateRow(next,m,first);
 else if(path==='message.delete'){
  frontRemoveRow(next,m);
  change={id:m.id,refresh:true,description:'删除消息和它的候选\n'+m.content}
 }else if(isVariant)change=frontVariantChange(next,m,action,second,third);
 if(!change)return null;
 const label=m?'第 '+(m.roundIndex+1)+' 幕 · '+(m.role==='user'?s.name:'角色回复')+'\n':'';
 await frontConfirm(ctx,'确认修改对话',label+change.description,{op:path});
 if(s!==playing||activeJob||failed||s.history.length!==before.length||before.some((r,i)=>s.history[i]!==r))
  throw Error('对话已变化，请重试');
 s.history=next.history;
 compiled=remoteBatch=receivePreview=promptHistoryCache=homeSession=lastPlans=null;
 saveRound();
 if(change.refresh&&!(path==='message.update'&&second?.reuseContext===true&&ctx.mid===m.id)){
  const type=action==='delete'?'deleted':action==='append'?'added':'updated';
  const row=type==='deleted'?m:frontMessages(s).find(row=>row.id===(m?.id??change.id));
  frontRefresh(s,type,frontPublicMessage(row))
 }
 return change.id
}



// Hosted Tavo-compatible bridge. No general host dispatch or parent access.
function frontId(value){
 let h=2166136261;
 for(const ch of String(value))h=Math.imul(h^ch.codePointAt(0),16777619);
 return (h>>>0)||1
}
const frontSession=()=>!$('scene')?.hidden&&playing||null;
let frontDialog=null,frontDummy='',frontTemp={};
function frontGuard(c){
 if(!c.frame?.isConnected||c.dead||(c.s&&c.s!==frontSession())||(c.p&&(!c.p.enabled||plugById(c.p.id)!==c.p)))throw Error('当前页面已关闭');
 if(c.kind==='message'&&!c.run)throw Error('此条脚本未运行')
}
function frontConfirm(c,title,detail){
 frontGuard(c);
 if(frontDialog)throw Error('请先处理上一次授权');
 if(c.denied)throw Error('本页已拒绝授权，请重新打开');
 const panel=document.createElement('dialog');frontDialog=panel;panel.className='frontPermit';
 panel.innerHTML='<h3></h3><p></p><pre></pre><div class="actionbar"><button class="pill">拒绝</button><button class="pill gold">允许本次操作</button></div>';
 panel.querySelector('h3').textContent=title;
 panel.querySelector('p').textContent=(c.p?.name||c.title||'聊天前端')+' 请求授权。请核对来源及内容。';
 panel.querySelector('pre').textContent=String(detail||'');
 panel.onkeydown=e=>e.stopPropagation();
 document.body.appendChild(panel);
 return new Promise((res,rej)=>{
  function finish(yes){
   if(frontDialog!==panel)return;
   frontDialog=null;c.cancelPermit=null;panel.close();panel.remove();
   if(yes){try{frontGuard(c);res(true)}catch(e){rej(e)}}else{c.denied=true;rej(Error('用户已拒绝'))}
  }
  c.cancelPermit=()=>finish(false);
  panel.oncancel=e=>{e.preventDefault();finish(false)};
  const buttons=panel.querySelectorAll('button');buttons[0].onclick=()=>finish(false);buttons[1].onclick=()=>finish(true);
  panel.showModal();buttons[0].focus()
 })
}
async function frontRequire(c,key,label){
 frontGuard(c);
 if(c.grants.has(key))return;
 if(c.waits[key])return c.waits[key];
 return c.waits[key]=frontConfirm(c,label,'仅对这一个交互页面有效。关闭或重新加载后需再次授权。').then(()=>c.grants.add(key)).finally(()=>delete c.waits[key])
}
function frontRefresh(s,change='',message){
 if(s!==frontSession()||activeJob)return;
 const old=$('say')?.value;frontPaused=true;
 try{drawScene()}finally{frontPaused=false}
 if($('say')&&old)$('say').value=old;
 if(change)frontEvent('message',s,change,message)
}
function frontEvent(type,s,change='added',message){
 for(const c of frontPool.values())if(!c.dead&&c.ready&&c.s===s&&c.kind==='plugin'&&c.runtime&&c.p.permissions.includes('message')){
  const rows=message?[message]:rfRowsIn(s,s.history.length-1,s.history.length);
  for(const m of rows)frontEmit(c,type,{chatId:frontId(s.uuid),message:frontPublicMessage(m),change,messageId:m.id})
 }
}
function frontValid(k){
 if(typeof k!=='string'||!k||k.length>500||/[\0-\x1f]/.test(k)||['__proto__','prototype','constructor'].includes(k))throw Error('名称无效');return k
}
function frontPut(dict,k,v){
 if(JSON.stringify(v??null).length>1800000)throw Error('数据过大');dict[frontValid(k)]=v;persist()
}
function frontStore(c,op,args){
 if(!c.p)throw Error('当前页面未绑定插件');
 const store=c.p.store??={};const [k,v]=args;
 if(op==='clear'){c.p.store={};persist();return true}
 if(op==='list')return Object.keys(store);
 frontValid(k);
 if(op==='get')return Object.hasOwn(store,k)?store[k]:null;
 if(op==='set'){frontPut(store,k,v);return true}
 if(op==='remove'){delete store[k];persist();return true}
 throw Error('未知的存储操作')
}
async function frontFile(c,path,args){
 const op=path.split('.')[1],name=args[0],scope=(op==='save'?args[2]:op==='list'?args[0]:args[1])||'chat';
 if(!['chat','global','tmp'].includes(scope))throw Error('文件作用域无效');
 const k=JSON.stringify([c.p?.id||'message',scope,scope==='chat'?c.s?.uuid||'preview':'']);
 if(!c.p&&c.s)await frontRequire(c,'file','读写前端本地文件');
 const d=(scope==='tmp'?frontTemp:lib.frontFiles??={})[k]??={};
 if(op==='list')return Object.keys(d);
 frontValid(name);
 if(name.split('/').some(x=>!x||x==='.'||x==='..')||/[\\:]/.test(name))throw Error('文件路径无效');
 if(op==='exists')return Object.hasOwn(d,name);
 if(op==='load')return Object.hasOwn(d,name)?d[name]:null;
 if(op==='save'){frontPut(d,name,args[1]);return 'files/'+scope+'/'+name}
 if(op==='delete'){delete d[name];persist();return true}
 throw Error('不支持系统文件选择器，仅支持浏览器内的插件文件')
}
async function frontVariable(c,op,args){
 const [name,val]=args,scope=(op==='list'?name:['get','unset'].includes(op)?val:args[2])??'chat';
 if(!['global','chat','message','plugin'].includes(scope)||scope==='plugin'&&!c.p)throw Error('无效变量范围');
 const parts=op==='list'?[]:frontValid(name).split('.').map(frontValid);
 if(parts.length>40)throw Error('变量层级过深');
 const save=!['get','list'].includes(op);
 if(c.s&&scope!=='plugin')await frontRequire(c,'variables-'+scope,'读写'+({global:'全局',chat:'当前会话',message:'当前消息'}[scope])+'变量');
 const s=c.s,r=s?.history.at(-1),k=s?.mult?s.ids[0]:'joint';
 const seed=scope==='global'&&s?lib.globals:scope==='chat'&&s?r?.state?.[k]?.variables??s.frontVars??s.history[0]?.initialVars:undefined;
 const id=JSON.stringify([scope,scope==='plugin'?c.p.id:s?.uuid||c.p?.id||'preview',scope==='message'?c.mid:'']);
 const source=seed||lib.frontVars?.[id]||{};
 if(op==='list')return copyOf(source);
 const vars=save?copyOf(source):source;
 let o=vars;const last=parts.pop();
 for(const a of parts){
  if(!Object.hasOwn(o,a)||!o[a]||typeof o[a]!=='object'){
   if(!save||op==='unset')return null;o[a]={}
  }o=o[a]
 }
 const prev=Object.hasOwn(o,last)?o[last]:null;
 if(op==='get')return prev&&typeof prev==='object'?copyOf(prev):prev;
 if(op==='unset')delete o[last];
 else if(op==='set'||op==='update')o[last]=op==='update'?{...prev,...val}:val;
 else throw Error('不支持此变量操作');
 if(JSON.stringify(vars).length>1800000)throw Error('变量过大');
 if(s&&scope==='global'){lib.globals=vars;persist();compiled=null}
 else if(s&&scope==='chat'){
  s.frontVars=vars;
  if(r){r.state={...r.state,[k]:{...r.state?.[k],variables:vars}}}
  saveRound();compiled=null
 }else frontPut(lib.frontVars??={},id,vars);
 return op==='unset'?true:o[last]
}
function frontMirror(c,value){
 const box=$('frontDraft');
 if(box&&c.frame.closest('#dialog'))box.value=value
}
async function frontInput(c,op,args){
 const real=!!c.s;
 if(real)await frontRequire(c,'input','读取和编辑行动输入框');
 frontGuard(c);
 const target=real?$('say'):null;
 if(real&&(!target||activeJob))throw Error('当前不能编辑行动');
 const old=real?target.value:frontDummy;
 if(op==='get')return old;
 const value=String(args[0]??'');
 if(op==='send'){
  const text=(value||old).trim();
  if(!text||!real)return {ok:false,text,reason:!real?'请先开始穿越':'输入为空'};
  if(text.length>16000)throw Error('输入过长');
  await frontConfirm(c,c.s.live?'发送给当前模型':'推进本地剧情',text,{op:'send'});
  if(activeJob)throw Error('已有进行中的请求');
  if(c.runtime&&frontSending)throw Error('请勿在输入事件中递归发送');close();const ok=await frontSubmit(text,'tavojs');return {ok,text}
 }
 if(!['append','set','clear'].includes(op))throw Error('未知输入操作');
 const nextText=op==='append'?old+value:op==='set'?value:'';
 if(nextText.length>16000)throw Error('输入过长');
 if(real)target.value=nextText;else frontDummy=nextText;
 frontMirror(c,nextText);frontStatus(c,real?'已更新行动草稿':'已写入试用输入框');
 return nextText
}
async function frontGenerate(c,args){
 const [prompt,opt={}]=args;
 if(typeof prompt!=='string'||!prompt.trim())throw Error('请输入提示词');
 const i=lib.api.main,p=lib.api.profiles[i],provider=p?.provider||'openai';
 if(!lib.api.live||!p?.url||!p.model)throw Error('请先启用主模型');
 const incl=!!(c.s&&opt?.context!==false&&opt?.context!=='none');
 let wire=incl?planRequests(c.s,prompt)[0]?.outgoing:null;
 wire=wire?copyOf(wire):{messages:[{role:'user',content:prompt}]};
 wire.model=p.model;wire.stream=false;
 for(const field of ['temperature','top_p','max_tokens','frequency_penalty','presence_penalty']){
  const value=opt?.settings?.[field]??opt?.[field];if(Number.isFinite(value))wire[field]=value
 }
 const body=DJProvider.build(wire,provider);
 await frontConfirm(c,'允许调用模型并将回复交给脚本？',p.name+' · '+p.model+'\n'+JSON.stringify(body,null,2));
 if(activeJob||c.abort)throw Error('已有生成任务');
 c.abort=new AbortController();frontStatus(c,'正在生成…');
 try{
  const res=await DJProvider.request({url:p.url,provider,model:p.model,key:secrets[i]||'',stream:false,body,signal:c.abort.signal});
  frontStatus(c,'已返回结果');return res.text
 }catch{throw Error('模型请求失败，请检查主接口设置')}finally{c.abort=null}
}
async function frontRPC(c,path,args){
 frontGuard(c);
 if(typeof path!=='string'||path.length>100||!Array.isArray(args)||args.length>30)throw Error('调用格式错误');
 const [group,op]=path.split('.');
 if(c.p&&['variable','input','message','chat','memory','generate','character','persona','lorebook','preset','regex','file'].includes(group)){
  const perm=group==='memory'?'chat':group;
  if(!c.p.permissions?.includes(perm)&&!(perm==='chat'&&c.p.permissions?.includes('message')))throw Error('未声明权限 · '+perm)
 }
 if(path==='plugin.asset')return rfPluginAsset(c,args);
 if(path==='plugin.relay'&&c.p&&c.s&&(c.runtime||c.fragment&&c.mid==null)){
  const [key,value]=args;if(typeof key!=='string'||!/^[a-z][a-z0-9_-]*$/i.test(key))throw Error('事件名称无效');
  rfRelay(c,{key,value});
  return true
 }
 if(group==='input')return frontInput(c,op,args);
 if(group==='variable')return frontVariable(c,op,args);
 if(group==='file')return frontFile(c,path,args);
 if(path.startsWith('plugin.storage.'))return frontStore(c,path.slice(15),args);
 if(path==='utils.toast'){toast(String(args[0]??'').slice(0,150));return true}
 if(path==='host.actionDone'){frontMirror(c,c.s?$('say')?.value||'':frontDummy);return true}
 if(path==='generate')return frontGenerate(c,args);
 if(path==='text.isAvailable')return !!(lib.api.live&&lib.api.profiles[lib.api.main]?.model);
 if(path.endsWith('.isAvailable'))return false;
 if(c.p&&path==='message.current'&&c.mid==null&&!c.s)return null;
 if(group==='regex')return frontRegexRPC(c,path,args);
 if(['message','chat','memory'].includes(group))return frontHistoryRPC(c,path,args);
 if(['character','persona','lorebook','preset'].includes(group))return frontResourceRPC(c,path,args);
 throw Error('网页版暂不支持 '+path)
}


// Presentation code for messages and for standalone plugin pages.
const frontPool=new Map();
let frontTrust=false,frontPaused=false,frontBack=null,frontEditor=null,frontWatcher;
const frontPattern=/<(?:!doctype\s+html|html|head|body|title|main|article|section|style|script|div|details|summary|footer|header|form|button|label|input|textarea|select|option|canvas|svg|table|picture|figure|video|audio|img|link|progress|meter|nav|pre|code|ul|ol|h[1-6]|p|span|a|b|i|u|strong|em|br|hr|small|mark|blockquote|dialog|aside|ruby|template)(?:[\s/>]|$)/i;
const frontFence=/```[ \t]*(html?|xml|svg|css|javascript|js|mjs)?[ \t]*\r?\n([\s\S]*?)```/gi;
function frontHasBlock(x){
 const t=String(x||'');return frontPattern.test(t)||/```\s*(?:html?|css|js|mjs|javascript|svg)\s*\n/i.test(t)
}
function frontSections(text){
 const raw=String(text??'');
 const outside=t=>!t.trim()?'':frontPattern.test(t)?t:'<div class="dj-narration">'+esc(t.trim())+'</div>';
 let out='',start=0;
 for(const match of raw.matchAll(frontFence)){
  out+=outside(raw.slice(start,match.index));const k=(match[1]||'').toLowerCase(),x=match[2];start=match.index+match[0].length;
  if(k==='css')out+='<style>'+x+'<\/style>';
  else if(['javascript','js','mjs'].includes(k))out+='<script'+(k==='mjs'?' type="module"':'')+'>'+x+'<\/script>';
  else out+=x
 }
 return out+outside(raw.slice(start))
}
function frontNonce(){
 const xs=crypto.getRandomValues(new Uint32Array(4));return Array.from(xs,x=>x.toString(16).padStart(8,'0')).join('')
}
function frontBridgeInit(boot,ticket,setup,makeSurface){
 'use strict';
 const channel=new MessageChannel(),port=channel.port1,waiting=new Map();
 let notify,serial=0;
 const post=x=>port.postMessage(JSON.stringify(x));
 const surface=makeSurface?.(boot,post);
 const report=e=>post({error:String(e?.message||e?.reason?.message||e?.reason||e||'脚本错误').slice(0,300)});
 window.addEventListener('error',e=>{if(e.message)report(e);else if(e.target?.tagName==='SCRIPT')report('脚本加载失败，请检查插件资源路径')},true);
 window.addEventListener('unhandledrejection',report);
 const rpc=(path,args)=>new Promise((resolve,reject)=>{
  const id=++serial;if(waiting.size>=80)return reject(Error('等待中的操作过多'));
  waiting.set(id,{resolve,reject,path});post({id,path,args})
 });
 port.onmessage=async e=>{
  const r=e.data;
  if(r.present){surface?.present();return}
  if(r.layout){window.dispatchEvent(new Event('resize'));return}
  if(r.event&&notify){try{const value=await notify(r.event,r.data);if(r.handle)post({handle:r.handle,value})}catch(ex){report(ex)}return}
  const p=waiting.get(r.id);if(!p)return;waiting.delete(r.id);
  if(r.fail)p.reject(Error(r.fail));else {if(p.path==='message.current')surface?.message(r.value);p.resolve(r.value)}
 };
 parent.postMessage({dj32:ticket},'*',[channel.port2]);
 if(setup)setup(boot,rpc,f=>{notify=f});
 let scheduled=false,last=0;
 function measure(){
  scheduled=false;
  if(!document.body||surface||boot.runtime)return;
  const b=document.body,rect=b.getBoundingClientRect(),margin=parseFloat(getComputedStyle(b).marginBottom)||0;
  const h=Math.ceil(rect.top+Math.max(rect.height,b.scrollHeight)+margin);
  if(h!==last){last=h;post({height:h})}
 }
 function change(){if(!scheduled){scheduled=true;requestAnimationFrame(measure)}}
 window.addEventListener('load',change);
 document.addEventListener('DOMContentLoaded',()=>{
  if(!surface&&!boot.runtime){change();if(self.ResizeObserver)new ResizeObserver(change).observe(document.body)}
  document.addEventListener('toggle',change,true);
  document.addEventListener('click',e=>{const a=e.target.closest?.('a');if(a&&a.getAttribute('href')?.startsWith('#')===false)e.preventDefault()});
  setTimeout(()=>post({ready:true}),0)
 })
}
function frontDoc(c){
 const nonce=frontNonce(),s=c.s,p=c.p;
 const guest=c.meta?.speaker;
 const boot={eventRelay:!!(c.s&&c.p&&(c.runtime||c.fragment&&c.mid==null)),kind:c.kind,fragmentId:c.fragmentId??null,basePath:c.basePath||'',theme:'light',userName:s?.name||lib.prefs.name,charName:char(s?.ids[guest>=0?guest:0]||lib.team[0])?.name||'',chatId:s?frontId(s.uuid):null,messageId:c.mid??null};
 if(p)boot.plugin={id:p.id,name:p.name,version:p.version,manifest:p.manifest,config:p.config,defaults:p.defaults,locale:p.locale,localeName:p.localeName};
 const js=c.run?"'unsafe-inline' data: blob:":"'nonce-"+nonce+"'";
 const rules="default-src 'none'; connect-src 'none'; frame-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline' data:; font-src data: blob:; base-uri 'none'; form-action 'none'; object-src 'none'; script-src "+js;
 const code='('+frontBridgeInit.toString()+')('+JSON.stringify(boot).replaceAll('<','\\u003c')+',"'+c.ticket+'",'+(c.run?setupTavoSDK.toString():'null')+','+(p&&c.run&&!c.runtime?rfPageSurface.toString():'null')+');';
 const script='<script nonce="'+nonce+'">'+code.replace(/<\/script/gi,'<\\/script')+'<\/script>';
 const wrap=source=>'(function(tavo,window,document){\n'+source+'\n}).call(window,window.tavo,window,document);';
 const entry=p?.entry&&c.run&&!c.fragment?'<script defer type="text/javascript" src="data:text/javascript;charset=utf-8;base64,'+frontB64(wrap(p.entry))+'"><\/script>':'';
 const style='<style>body{margin:0;color:#402f29;font:16px/1.75 system-ui,sans-serif;overflow-wrap:anywhere}img,video,canvas{max-width:100%}button,input,textarea,select{font:inherit}button{cursor:pointer}*{box-sizing:border-box}.dj-narration{white-space:pre-wrap;line-height:1.9;margin:.38em 0}pre{white-space:pre-wrap}</style>';
 const head='<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+rules+'"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">'+style+script+entry;
 let content=p?sdkPluginAssets(c.src,p,c.basePath||''):c.src;
 content=content.replace(/^\s*<!doctype[^>]*>/i,'').replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh\b[^>]*>/gi,'');
 if(/^\s*<html\b[^>]*>\s*<head\b[^>]*>/i.test(content))content=content.replace(/^(\s*<html\b[^>]*>\s*<head\b[^>]*>)/i,m=>m+head);
 else content=head+content;
 return '<!doctype html>'+content
}
function frontB64(s){
 const b=new TextEncoder().encode(s);let raw='';for(let i=0;i<b.length;i+=24576)raw+=String.fromCharCode(...b.subarray(i,i+24576));return btoa(raw)
}
function frontStatus(c,msg,err=false){
 const note=c.box?.querySelector('.front-status');if(!note)return;
 note.textContent=msg;note.title=msg;note.classList.toggle('front-bad',err)
}
function frontEmit(c,event,data){
 if(!c.dead&&c.run&&c.port)c.port.postMessage({event,data})
}
function frontReady(c){
 clearTimeout(c.startTimer);c.ready=true;c.onBoot?.();c.onBoot=null;frontStatus(c,c.fault||(!c.run?'静态预览':c.p?'插件运行中':'交互已启用'),!!c.fault);
 if(!c.run)return;
 const chatId=c.s?frontId(c.s.uuid):null;
 frontEmit(c,'ready',{chatId});
 if(c.p)rfPluginReady(c);
 if(c.presentOnReady)rfShowPlugin(c);
 if(c.action){
  const m=c.s?rfLastRow(c.s,c.action.kind==='lastMessageActions'&&c.action.role==='character'?'assistant':null):null;
  frontEmit(c,'action',{kind:c.action.kind==='composerActions'?'inputActions':c.action.kind,id:c.action.id,chatId,messageId:m?.id??null,role:m?.role||'assistant'})
 }
}
async function frontReceive(c,port,ev){
 if(c.dead||port!==c.port||!c.frame.isConnected||typeof ev.data!=='string'||ev.data.length>2100000)return;
 let v;try{v=JSON.parse(ev.data)}catch{return}
 if(!v||typeof v!=='object')return;
 if(v.handle&&c.runtime){c.pending?.get(v.handle)?.(v.value);return}
 if(v.surface){rfSetSurface(c,v.surface);return}
 if(Number.isFinite(v.height)&&!c.p){const h=Math.min(1800,Math.max(38,Math.ceil(v.height)));c.frame.style.height=h+'px';return}
 if(v.ready){if(!c.ready)frontReady(c);return}
 if(v.error){rfMountFault(c,v.error);return}
 if(!Number.isSafeInteger(v.id)||!c.run)return;
 const id=v.id;
 try{
  const now=Date.now();
  if(!c.calledAt||now-c.calledAt>10000){c.calls=0;c.calledAt=now}
  if(++c.calls>2000)throw Error('调用过于频繁，请稍后重试');
  // MessagePort already makes a structured clone. Avoid re-encoding entire files.
  const val=await frontRPC(c,v.path,v.args);
  if(!c.dead&&c.port===port)port.postMessage({id,value:val??null})
 }catch(e){const msg=String(e?.message||'不支持此调用').slice(0,250);frontStatus(c,msg,true);if(!c.dead)port.postMessage({id,fail:msg})}
}
window.addEventListener?.('message',e=>{
 if(typeof e.data?.dj32!=='string'||!e.ports?.[0])return;
 for(const c of frontPool.values()){
  if(c.ticket!==e.data.dj32||c.dead||c.port||!c.frame?.isConnected||c.frame.contentWindow!==e.source)continue;
  const port=c.port=e.ports[0];port.onmessage=ev=>frontReceive(c,port,ev);break
 }
});
function frontDispose(c){
 clearTimeout(c.suspendTimer);c.suspendTimer=null;if(c.box&&c.fragment&&c.mid!=null)rfAttachmentObserver?.unobserve(c.box);
 clearTimeout(c.startTimer);c.early=null;c.earlySize=0;c.dead=true;c.onBoot?.();c.onBoot=null;frontClean(c);c.abort?.abort();c.cancelPermit?.();c.port?.close();c.port=null;frontPool.delete(c.id)
}
function frontSweep(){
 for(const c of frontPool.values())if(c.box&&!c.box.isConnected||c.s&&c.s!==frontSession()){
  if(c.frame?.isConnected)c.frame.remove();frontDispose(c)
 }
}
function pluginStop(id){
 for(const c of frontPool.values())if(c.p?.id===id){frontDispose(c);c.box?.closest?.('.front-inline')?.remove();c.frame?.remove()}
 rfMountNotice(frontSession())
}
function frontFrame(src,meta={},extra={}){
 const id=uid(),kind=extra.kind||'message';
 const c={src,meta,id,kind,run:kind!=='message'||frontTrust&&!frontPaused,s:meta.s||null,...extra};
 frontPool.set(id,c);
 if(kind==='plugin')return `<section class="front-frame front-plugin" data-rf-surface="pending" data-front="${id}"><div class="front-mount"></div></section>`;
 if(kind==='message'&&meta.view==='scene')return `<section class="front-frame front-message rf-widget" data-front="${id}"><div class="front-mount"></div>${btn('frontExpand','收起','rf-shrink',id)}</section>`;
 const switcher=kind==='message'?btn('frontSwitch',c.run?'停用 JS':'运行 JS','link',id):'';
 return `<section class="front-frame front-${kind}" data-front="${id}"><div class="front-mount"></div><div class="front-bar"><span class="front-status">加载中…</span>${switcher}${kind==='message'?btn('frontSource','源码','link',id):''}${btn('frontExpand','展开','link',id,'eye')}</div></section>`
}
function frontReload(c){
 if(c.frame){frontDispose(c);frontPool.set(c.id,c)}
 Object.assign(c,{ticket:frontNonce(),dead:false,ready:false,fault:'',denied:false,grants:new Set(),waits:Object.create(null),calls:0});
 const f=c.frame=document.createElement('iframe');f.title=c.p?.name||c.title||'消息前端';f.setAttribute('sandbox','allow-scripts');f.referrerPolicy='no-referrer';
 f.setAttribute('allow',"camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'");
 f.srcdoc=frontDoc(c);
 if(c.runtime||c.fragment)c.startTimer=setTimeout(()=>{if(!c.dead&&!c.ready)rfMountFault(c,'初始化超时，请重试')},10000);
 c.box.querySelector('.front-mount').replaceChildren(f);
 const b=c.box.querySelector('[data-go="frontSwitch"]');if(b)b.textContent=c.run?'停用 JS':'运行 JS';
 frontStatus(c,'加载中…')
}
function frontMarkup(text,meta){
 if(lib.frontOff||!frontHasBlock(text))return '';
 if(text.length>1800000)return '<p class="hint">前端超过 180 万字符，已停止渲染。</p>';
 const r=meta.s?.history[meta.roundIndex],mid=r?frontRowId(meta.s,r,meta.roundIndex,meta.stage==='user'?-1:meta.wireIndex):null;
 return frontFrame(frontSections(text),meta,{mid,raw:text,title:meta.stage==='user'?'用户消息':'角色消息'})
}
function frontMount(root){
 if(!root?.querySelectorAll)return;
 if(root===$('scene'))frontSceneSlots(playing);
 if(!frontWatcher&&typeof MutationObserver!=='undefined'){
  frontWatcher=new MutationObserver(rfObserveRemoval);frontWatcher.observe(document.body,{subtree:true,childList:true})
 }
 for(const box of root.querySelectorAll('[data-front]')){
  const c=frontPool.get(box.dataset.front);if(!c||c.box)continue;
  c.box=box;
  if(rfWatchAttachment(c))continue;
  try{frontReload(c)}catch(e){rfMountFault(c,e.message)}
 }
 frontSweep()
}

const frontDefault={
 html:`<main>
  <div class="moon"></div>
  <div class="lanterns" id="lights"></div>
  <span>青丘渡口　·　子时</span>
  <h1>一盏河灯</h1>
  <p id="wish">岸边系着一盏写了你名字的灯。</p>
  <button id="float">放一盏灯</button>
  <button id="keep">写入输入框</button>
</main>`,
 css:`body{margin:0;background:transparent}
main{position:relative;isolation:isolate;overflow:hidden;border-radius:16px;color:#fef4db;padding:23px 24px;background:linear-gradient(160deg,#152e39,#355759 59%,#163c46);font-family:serif}
main:before,main:after{content:"";position:absolute;inset:36% 0 0 0;clip-path:polygon(0 52%,26% 16%,40% 40%,61% 4%,75% 34%,84% 19%,90% 26%,100% 1%,100% 100%,0 100%);background:#224347;z-index:-2}
main:after{inset:47% 0 0 0;transform:scaleX(-1);background:linear-gradient(#153138,#183438 58%,#25464a 59%,#173238)}
.moon{position:absolute;right:11%;top:14%;width:59px;height:59px;border-radius:100%;background:#ffe7bc;box-shadow:0 0 30px 8px #ffc57a55;z-index:-3}
span{color:#fcdaac;font-size:13px;letter-spacing:.21em}
h1{margin:6px 0;font-size:28px;letter-spacing:.14em}
p{margin:0 0 16px;line-height:1.8;font-size:15px;max-width:80%;text-shadow:0 2px 4px #122}
button{border:1px solid #f6d4a9a8;border-radius:30px;padding:8px 14px;font-size:14px;color:#ffecd5;background:#143039b0}
button:first-of-type{background:#fce0b0;color:#422e1b}
#lights i{position:absolute;bottom:24%;width:8px;height:12px;background:#ffc378;border-radius:3px 3px 6px 6px;box-shadow:0 0 10px #ff8f31;animation:rise 4s ease-in-out infinite alternate;z-index:-1}
@keyframes rise{to{transform:translate(9px,-34px) rotate(8deg)}}`,
 js:`const byId = id => document.getElementById(id);
let count = 0;
byId('float').onclick = () => {
  const light = document.createElement('i');
  light.style.left = (65 + (++count * 13) % 30) + '%';
  light.style.bottom = (15 + count * 7 % 37) + '%';
  byId('lights').append(light);
  byId('wish').textContent = '第 ' + count + ' 盏灯顺流而下，雾中传来一声铃响。';
};
byId('keep').onclick = async () => {
  await tavo.input.set(count ? '我追着第 ' + count + ' 盏河灯，走向雾深处。' : '我低头辨认河灯上的字迹。');
};`
};
function frontCompose(d){return frontSections(d.html)+(d.css?'<style>'+d.css+'<\/style>':'')+(d.js?'<script>'+d.js+'<\/script>':'')}
function frontDraftMarkup(s){
 return `<label class="front-draft">${s?'当前行动草稿 · 关闭面板后可发送':'试用输入框 · 不会发送消息'}<textarea id="frontDraft" data-bound="${s?'1':'0'}" rows="2" maxlength="16000" placeholder="页面写入的文字会出现在这里">${esc(s?$('say')?.value||'':frontDummy)}</textarea></label>`
}
function frontAttach(){
 const draft=$('frontDraft'),s=draft?.dataset.bound==='1'?frontSession():null;
 if(draft)draft.oninput=()=>{if(s&&$('say'))$('say').value=draft.value;else frontDummy=draft.value};
 frontMount($('dialog'))
}
function rfPageControls(s){
 if(!s)return '';
 const items=[];
 for(const c of frontPool.values()){
  if(c.kind!=='message'||c.meta?.view!=='scene'||c.s!==s||c.dead||!c.box?.isConnected)continue;
  const title='第 '+(c.meta.roundIndex+1)+' 幕 · '+c.title;
  items.push('<div class="row front-line"><b>'+esc(title)+'</b><div class="front-controls">'+
    btn('frontSwitch',c.run?'停用 JS':'运行 JS','link',c.id)+btn('frontSource','源码','link',c.id)+btn('frontExpand','全屏','link',c.id)+'</div></div>')
 }
 return items.length?'<h3>聊天中的交互页面</h3>'+items.reverse().join(''):''
}
function frontHub(){
 const count=plugPackages().filter(p=>p.enabled).length;
 const active=frontSession();
 frontBack=null;
 const role=rfLastRow(active)?.role==='user'?'user':'character';
 const shortcuts=(active?plugPackages().filter(p=>p.enabled).map(p=>btn('frontPin',(frontRunning.has(p.id)?'停止 · ':'挂载 · ')+p.name,'link',p.id,'puzzle')).join(''):'')+pluginShortcuts(role)+plugPackages().map(p=>pluginActions(p).filter(x=>x.kind==='htmlFragments').map(x=>plugActionLink(p,x)).join('')).join('');
 const toggle=(k,yes,t,h)=>`<div class="row front-line"><div><b>${t}</b><small>${h}</small></div><button role="switch" aria-label="${t}" aria-checked="${yes}" aria-pressed="${yes}" data-go="${k}" class="slide"></button></div>`;
 modal('前端与插件','puzzle',`<div class="front-nav">
 ${btn('plugPanel','Tavo 插件'+(count?' · '+count:''),'pill gold','','puzzle')+btn('regex','正则脚本','pill','','edit')+btn('frontLab','前端试验台','pill','','code')}</div>
 ${shortcuts?'<div class="front-quick">'+shortcuts+'</div>':''}
 ${rfPageControls(active)}
 ${toggle('frontHtml',!lib.frontOff,'渲染 HTML 与 CSS','用于消息正文和正则替换结果。')}
 ${toggle('frontJs',frontTrust,'自动运行消息脚本','仅对本次打开有效。只为可信内容开启。')}
 <div class="front-demo-title"><b>交互示例</b>${btn('frontDemo','查看代码','link','','code')}</div>
 ${frontFrame(frontCompose(frontDefault),{},{kind:'test',title:'河灯示例'})}${frontDraftMarkup(null)}
 <p class="front-help">导入后先启用插件，再选择「挂载」即可在聊天里使用。自动挂载与已记住的权限可在插件详情中管理。</p>`);
 $('dialog').classList.add('wide');frontAttach()
}
function pluginLaunch(id,kind='panel',actionId=''){
 const p=plugById(id);if(!p?.enabled)return toast('请先启用插件');
 const list=pluginActions(p),action=kind==='panel'?null:list.find(x=>x.kind===kind&&x.id===actionId);
 if(kind!=='panel'&&!action)return toast('该入口已隐藏或移除');
 const frag=kind==='htmlFragments'?action:list.find(x=>x.kind==='htmlFragments'&&x.location==='chat')||list.find(x=>x.kind==='htmlFragments');
 let path=String(frag?.src||'').replace(/^\.?\//,'');
 if(path.startsWith('plugins/'+p.id+'/'))path=path.slice(9+p.id.length);
 const content=path&&Object.hasOwn(p.files,path)?p.files[path]:'';
 if(frag&&!content)return toast('未找到页面资源 · '+path);
 const s=frontSession(),m=s?rfLastRow(s,kind==='lastMessageActions'&&action?.role==='character'?'assistant':null):null,role=m?.role==='user'?'user':'character';
 const runtime=frontRunning.get(id);
 if(s&&runtime?.s===s&&!runtime.dead){
  const target=[...frontPool.values()].find(c=>!c.dead&&c.s===s&&c.p===p&&c.fragment&&c.fragmentId===frag?.id&&(c.mid==null||c.mid===m?.id));
  if(action&&kind!=='htmlFragments'){
   if(!$('overlay').hidden)close();
   const detail={kind:kind==='composerActions'?'inputActions':kind,id:actionId,chatId:frontId(s.uuid),messageId:m?.id??null,role:m?.role||'assistant'};
   if(!runtime.ready){runtime.nextAction=detail;return}
   if(target?.mid==null&&p.id==='dev.tavo.zhihuiji'&&['studio','illustrate'].includes(actionId))rfShowPlugin(target);
   return frontEmit(runtime,'action',detail)
  }
  if(target){close();return rfShowPlugin(target)}
 }
 const links=list.filter(x=>x.kind!=='lastMessageActions'||x.role==='any'||x.role===role);
 const src=content||'<p style="font-size:14px;color:#775950;padding:10px 0">已加载插件脚本。请选择上方操作。</p>';
 const block=frontFrame(src,{s},{kind:'plugin',p,basePath:path,fragmentId:frag?.id??null,presentOnReady:!!frag,mid:frag?.location==='messages'?m?.id:null,action:kind!=='htmlFragments'?action:null});
 modal(p.name,'puzzle',`<div class="row front-actions"><span class="front-help">${s?esc(world(s.wid).name)+' · 当前剧情':'大厅试用 · 无聊天记录'}</span>${frontPinButton(p)}${btn('plugInfo','插件详情','link',id,'gear')}</div><div class="plug-links front-actions">${links.map(x=>plugActionLink(p,x)).join('')}</div>${block}${frontDraftMarkup(s)}
 <div class="actionbar">${btn('frontHub','返回前端与插件')+btn('close',s?'回到剧情':'完成','pill gold')}</div>`);
 $('dialog').classList.add('wide');frontAttach()
}
function openFrontTest(html,callback){
 frontBack=callback;
 modal('正则交互预览','code',`<p class="front-help">在隔离页面执行替换结果。此处使用试用输入框。</p>${frontFrame(frontSections(html),{},{kind:'test',title:'正则试运行',run:false})}<div class="actionbar">${btn('frontReturn','返回编辑')+btn('frontPlayTest','运行 JavaScript','pill gold')}</div>${frontDraftMarkup(null)}`);
 $('dialog').classList.add('wide');frontAttach()
}
function frontCapture(){
 if(frontEditor&&$('frontCode'))frontEditor.src[frontEditor.key]=$('frontCode').value
}
function frontCodeTab(k){
 frontCapture();frontEditor.key=k;
 const code=$('frontCode');code.value=frontEditor.src[k]||'';code.setAttribute('aria-label',k+' 源码');
 for(const b of $('dialog').querySelectorAll('[data-go="frontTab"]'))b.setAttribute('aria-pressed',b.dataset.id===k?'true':'false')
}
function frontRun(){
 frontCapture();const host=$('frontResult');
 host.innerHTML=frontFrame(frontCompose(frontEditor.src),{},{kind:'test',title:'前端试验台'});
 frontMount(host);host.scrollIntoView?.({block:'nearest',behavior:'smooth'})
}
function frontLab(d){
 frontEditor={src:copyOf(d||lib.frontProject||frontDefault),key:'html'};
 modal('前端试验台','code',`<div class="row">${btn('frontHub','前端与插件','link','','back')}${btn('frontImport','导入文件','link','','import')}<input type="file" hidden id="frontChooser" multiple></div>
 <div class="front-tabs">${['html','css','js'].map((k,i)=>btn('frontTab',['HTML','CSS','JavaScript'][i],'pill',k)).join('')}</div>
 <textarea id="frontCode" rows="8" aria-label="HTML 源码" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off"></textarea>
 <div class="front-controls">${btn('frontSave','保存草稿','link','','save')+btn('frontExport','导出 HTML','link','','download')+btn('frontRun','运行预览','pill gold','','eye')}</div>
 <div id="frontResult"><p class="front-help">支持完整 HTML 文件，或分开编写页面、样式与脚本。仅运行你信任的代码。试验台可用 tavo.input.set() 写入试用输入框。</p></div>${frontDraftMarkup(null)}`);
 $('dialog').classList.add('wide');$('frontCode').value=frontEditor.src.html;frontCodeTab('html');frontAttach();
 $('frontChooser').onchange=async ev=>{
  try{
   const files=[...ev.target.files];if(!files.length)return;
   const src={html:'',css:'',js:''};let k;
   for(const f of files){
    if(f.size>1800000)throw Error('文件过大');
    const ext=f.name.split('.').pop().toLowerCase();k=({htm:'html',html:'html',txt:'html',js:'js',css:'css'})[ext];
    if(!['html','css','js'].includes(k))throw Error('请选择 HTML、CSS、JS 或 TXT 文件');
    src[k]+=await f.text()+'\n'
   }
   if(!ev.target.isConnected)return;
   frontCapture();
   if(!src.html)src.html=frontEditor.src.html;
   frontLab(src);if(files.length===1)frontCodeTab(k);toast('文件已导入，尚未运行')
  }catch(e){toast(e.message)}
 }
}
function frontAct(go,id,el){
 const c=frontPool.get(id);
 switch(go){
 case 'frontPin':return frontPin(id);
 case 'frontPinOK':return frontPinOK(id);
 case 'frontAlways':return rfSetAuto(id,true);
 case 'frontRetryPlugin':return rfRetryPlugin(id);
 case 'frontHub':return frontHub();
 case 'frontHtml':lib.frontOff=!lib.frontOff;persist();if(frontSession())frontRefresh(playing);return frontHub();
 case 'frontJs':
  if(!frontTrust)return modal('自动运行消息脚本','code',`<div class="tip">开启后，角色卡、正则替换和模型消息中的 JavaScript 会在隔离页面运行，可能占用较多资源。只在信任这些来源时开启。关闭网页后恢复为手动运行。</div><div class="actionbar">${btn('frontHub','取消')+btn('frontAllow','本页开启','pill gold')}</div>`);
  frontTrust=false;if(frontSession())frontRefresh(playing);return frontHub();
 case 'frontAllow':frontTrust=true;lib.frontOff=false;persist();if(frontSession()){const draft=$('say')?.value;drawScene();if($('say'))$('say').value=draft||''}return frontHub();
 case 'frontLab':return frontLab();
 case 'frontDemo':return frontLab(frontDefault);
 case 'frontImport':return $('frontChooser').click();
 case 'frontRun':return frontRun();
 case 'frontTab':return frontCodeTab(id);
 case 'frontSave':frontCapture();lib.frontProject=copyOf(frontEditor.src);return toast(persist()?'已保存到本机':'本机空间不足');
 case 'frontExport':{
  frontCapture();const html=frontCompose(frontEditor.src);
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));a.download='渡界_交互页面.html';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000);return
 }
 case 'frontPlayTest':{
  const x=frontPool.get($('dialog').querySelector('[data-front]').dataset.front);x.run=!x.run;frontReload(x);el.textContent=x.run?'停止脚本':'运行 JavaScript';return
 }
 case 'frontReturn':return frontBack?frontBack():frontHub();
 case 'frontSwitch':if(c){if(c.meta.view==='scene')close();c.run=!c.run;frontReload(c)}return;
 case 'frontSource':if(c)return modal('消息源码','code',`<pre class="front-raw">${esc(c.raw)}</pre><div class="actionbar">${btn(c.meta.view==='log'?'log':'close','返回')+btn('frontEditSource','导入试验台','pill gold')}</div><textarea hidden id="frontSrc">${esc(c.raw)}</textarea>`);return;
 case 'frontEditSource':return frontLab({html:$('frontSrc').value,css:'',js:''});
 case 'frontExpand':if(c){if(c.meta.view==='scene'&&!c.box.classList.contains('front-large'))close();const full=c.box.classList.toggle('front-large');if(c.meta.view!=='scene')el.textContent=full?'收起':'展开';if(!full)c.box.scrollIntoView({block:'nearest'})}return
 }
}

// Regex resource RPC. All writes show the actual normalized rules as plain
// text, including the entire replacement markup, before touching the library.
async function frontRegexRPC(ctx,path,args){
 if(['regex.all','regex.get','regex.find'].includes(path))return frontResourceRPC(ctx,path,args);
 const [input,options]=args;
 if(path==='regex.export'){
  const format=options?.format??'zip';
  if(!['object','zip'].includes(format))throw Error('正则仅支持导出 ZIP 或对象');
  const g=await frontResourceRPC(ctx,'regex.get',[input]);
  if(!g)throw Error('找不到正则组');
  const entries=g.entries.map(r=>rxRead(r));
  if(format==='object')return {name:g.name,entries:entries.map(rxDump)};
  const bytes=rxZipBytes({name:g.name,entries});
  const name=rxZipName(g.name)+'-g'+g.id+'.zip';
  let raw='';
  for(let n=0;n<bytes.length;n+=16384)raw+=String.fromCharCode(...bytes.subarray(n,n+16384));
  const saved=await frontFile(ctx,'file.save',[name,'data:application/zip;base64,'+btoa(raw),'chat']);
  return {path:saved,name,size:bytes.byteLength,mimeType:'application/zip'}
 }
 const op=path.split('.')[1],labels={create:'新建',import:'导入',update:'修改',delete:'删除'};
 if(!Object.hasOwn(labels,op)||path!=='regex.'+op)throw Error('不支持的正则操作');
 const old=op==='update'||op==='delete';
 const target=old?(input?.id??input):null;
 function previous(){
  const groups=rxBuckets();
  return groups.find(g=>String(frontId(String(g.id)))===String(target))||groups.find(g=>String(g.id)===String(target))
 }
 const current=old?previous():null;
 if(old&&!current)throw Error('找不到目标正则组');
 const snapshot=JSON.stringify(current);
 let proposed=input;
 if(op==='import'&&typeof input==='string'){
  if(!/^files\/chat\/[^/\\]+\.zip$/i.test(input))throw Error('请选择当前聊天文件区内的正则 ZIP');
  const name=input.slice('files/chat/'.length);
  const data=await frontFile(ctx,'file.load',[name,'chat']);
  if(typeof data!=='string'||!/^data:application\/(?:zip|x-zip-compressed|octet-stream);base64,/i.test(data))throw Error('找不到正则 ZIP 文件或格式不正确');
  const bytes=Uint8Array.from(atob(data.slice(data.indexOf(',')+1)),ch=>ch.charCodeAt(0));
  const files=await DJTpg.zipJSON(bytes);
  const entries=[];
  for(const f of files){
   const rules=regexExtract(f.data);
   if(entries.length+rules.length>1000)throw Error('每组最多 1000 条正则规则');
   entries.push(...rules)
  }
  if(!entries.length)throw Error('ZIP 内未找到正则规则');
  proposed={name:name.replace(/(?:-g\d+)?\.zip$/i,''),entries}
 }
 let groupName=current?.name,rows=[];
 if(op!=='delete'){
  if(!proposed||typeof proposed!=='object'||Array.isArray(proposed))throw Error('请提供正则组对象');
  groupName=typeof proposed.name==='string'?proposed.name.trim():'';
  if(op==='import'&&!groupName)groupName='Regex';
  if(!groupName||groupName.length>180)throw Error('组名需在 1 到 180 个字符之间');
  if(current?.id===0&&groupName!==current.name)throw Error('默认组不支持改名');
  const source=proposed.entries??current?.entries??[];
  if(!Array.isArray(source)||source.length>1000)throw Error('规则必须为数组，每组最多 1000 条');
  rows=source.map((entry,i)=>{
   if(!entry||typeof entry!=='object'||typeof entry.findRegex!=='string')throw Error('第 '+(i+1)+' 条规则缺少匹配式');
   const r=rxRead(entry);
   if(op!=='import'&&entry.timing==null&&!entry.placement)r.timing='display';
   if(!r.scriptName.trim())throw Error('请填写规则名称');
   try{rxValidate(r)}catch(err){throw Error('第 '+(i+1)+' 条规则无效 · '+err.message)}
   return r
  })
 }
 const plan={
  操作:labels[op]+'正则组',生效范围:current?.scope||'global',分组启用:current?.enabled!==false,
  ...(current?{原分组:current.name,原规则:current.entries.map(rxNativeEntry)}:{}),
  ...(op!=='delete'?{目标分组:groupName,新规则:rows.map(rxNativeEntry)}:{})
 };
 const detail='请核对匹配式和 replaceString 替换全文。替换内容可包含 HTML 和 JavaScript，启用后可改变消息显示、存档或模型请求。\n'+
  JSON.stringify(plan,null,2).replace(/[\u202a-\u202e\u2066-\u2069]/g,ch=>'\\u'+ch.charCodeAt(0).toString(16));
 const allowed=await frontConfirm(ctx,'允许'+labels[op]+'正则组？',detail,{op:path,area:current?.scope||'global'});
 if(!allowed)throw Error('用户已拒绝');
 if(old&&JSON.stringify(previous())!==snapshot)throw Error('确认期间正则组有变化，请重新操作');
 const group=current||rxNewGroup(groupName);
 const id=group.id;
 if(op==='delete'){
  lib.regexGroups=(lib.regexGroups||[]).filter(g=>g.id!==id);
  if(typeof rxSelected!=='undefined'&&rxSelected===id)rxSelected=0
 }else if(current&&id)lib.regexGroups.find(g=>g.id===id).name=groupName;
 const kept=(lib.regexScripts||[]).filter(r=>(r.rxGroupId??0)!==id);
 lib.regexScripts=kept.concat(rows.map(row=>({...row,rxGroupId:id})));
 persist();
 return op==='delete'?true:frontId(String(id))
}


// Generation hooks only receive their own event payload. The application's
// provider config, authorization and full transcript stay on the host.
function pluginGenerationSource(s){
 return (s.mult??lib.api.multi)&&s.ids.length>1?'groupReply':'reply'
}
function pluginPlanRows(plan){
 if(Array.isArray(plan.pluginRows)&&typeof DJPreset.postprocess==='function')
  return plan.pluginRows.map(r=>({...r}));
 return (plan.rows||plan.outgoing.messages).map((r,i)=>({...r,source:plan.sources?.[i]||''}))
}
function pluginLocations(rows,preset){
 const history=[];
 const main=preset?.items?.find(r=>r.identifier==='main'&&r.enabled!==false&&r.active!==false&&(!r.triggers?.length||r.triggers.includes('normal')));
 const name=main?.name||'main';
 let prompt=-1;
 rows.forEach((r,i)=>{
  const source=r.source||'';
  if(/(?:^| · )聊天历史(?: · \d+|$)/.test(source))history.push(i);
  if(prompt===-1&&(main?source==='预设 · '+name:/^(?:预设 · )?(?:主提示词?|main|Main Prompt)$/i.test(source)))prompt=i
 });
 let start=history[0],end=history.length?history.at(-1)+1:undefined;
 if(history.length){
  while(start>0&&/^(?:聊天起始|群聊起始)$| · 深度 \d+$/.test(rows[start-1].source))start--;
  while(end<rows.length&&/^(?:群聊推进|继续推进|代用户回复)$| · 深度 0$/.test(rows[end].source))end++
 }
 const user=history.findLast(i=>rows[i].role==='user')??(!history.length?rows.findLastIndex(r=>r.role==='user'):-1);
 function locate(pos){
  if(pos===undefined)pos={type:'afterMainPrompt'};
  if(!pos||typeof pos!=='object'||Array.isArray(pos))return;
  switch(pos.type){
   case 'beforeMainPrompt':return prompt>=0?prompt:start;
   case 'afterMainPrompt':return prompt>=0?prompt+1:start;
   case 'beforeChatHistory':return start;
   case 'afterChatHistory':return end;
   case 'atDepth':{
    const d=pos.depth===undefined?1:pos.depth;
    if(!history.length||!Number.isSafeInteger(d)||d<0)return;
    return d===0?history.at(-1)+1:history[Math.max(0,history.length-d)]
   }
  }
 }
 return {locate,user}
}
async function pluginPreparePlans(s,plans){
 if(!frontHooks(s,'generate').length)return plans;
 const preset=chosen(),mode=lib.api.post||'none',source=pluginGenerationSource(s);
 const prepared=[];
 for(const plan of plans){
  const rows=pluginPlanRows(plan),{locate,user}=pluginLocations(rows,preset);
  const text=user>=0?rows[user].content:'',generationId=uid();
  const event={text,chatId:frontId(s.uuid),generationId,source};
  const result=await frontTransform(s,'generation:prepare',event,'generate');
  const warnings=new Set(plan.warnings||[]);
  const changed=user>=0&&typeof result?.text==='string'&&text!==result.text;
  if(changed){
   rows[user].content=result.text;
   rows[user].source+=' · 插件改写';
   warnings.add('插件已改写本次请求的用户消息，存档保留原文。')
  }
  const slots=new Map();
  let count=0,skipped=0;
  for(const item of Array.isArray(result?.contexts)?result.contexts:[]){
   const at=locate(item?.position),role=item?.role===undefined?'user':item.role;
   if(!Number.isInteger(at)||!['user','assistant','system'].includes(role)||typeof item?.text!=='string'||!item.text.trim()){
    skipped++;continue
   }
   if(!slots.has(at))slots.set(at,[]);
   slots.get(at).push({role,content:item.text,source:'插件 · '+(++count)})
  }
  if(count)warnings.add('插件已为本次请求补充 '+count+' 条上下文。');
  if(skipped)warnings.add('缺少插入位置或内容无效，已跳过 '+skipped+' 条插件上下文。');
  const merged=[];
  for(let i=0;i<=rows.length;i++){
   for(const extra of slots.get(i)||[])merged.push(extra);
   if(i<rows.length)merged.push(rows[i])
  }
  const processed=Array.isArray(plan.pluginRows)&&typeof DJPreset.postprocess==='function'
   ?DJPreset.postprocess(merged,mode,preset?.squash===true,warnings)
   :{messages:merged.map(({source,...m})=>m),sources:merged.map(r=>r.source)};
  const outgoing={...plan.outgoing,messages:processed.messages};
  prepared.push({...plan,generationId,generationSource:source,outgoing,
   rows:outgoing.messages,sources:processed.sources,body:DJProvider.build(outgoing,plan.provider),
   warnings:[...warnings],regexLog:[...(plan.regexLog||[])]})
 }
 return prepared
}
async function pluginFinish(s,plan,res){
 if(!frontHooks(s,'generate').length||typeof res?.text!=='string')return res;
 const event={text:res.text,chatId:frontId(s.uuid),generationId:plan.generationId||uid(),
  source:plan.generationSource||pluginGenerationSource(s)};
 const result=await frontTransform(s,'generation:success',event,'generate');
 return typeof result?.text==='string'&&result.text.trim()&&result.text!==res.text?{...res,text:result.text}:res
}


// The user explicitly attaches each plugin to the open story, never to future sessions.
const frontRunning=new Map();
let frontSending=false;
function frontPinButton(p){
 if(!frontSession()||!p.enabled)return '';
 return btn('frontPin',frontRunning.has(p.id)?'停止本场插件':'挂载到本场','pill',p.id,'pin')
}
function frontPin(id,autoOnly=false){
 const p=plugById(id),s=frontSession();
 if(!p?.enabled||(!autoOnly&&!s))return toast('请先进入剧情并启用插件');
 if(!autoOnly&&frontRunning.has(id)){
  pluginStop(id);close();frontRefresh(s,'');return toast('已停止本场插件')
 }
 const scopes=p.permissions||[];
 const labels=[scopes.includes('input')&&'拦截和改写即将发送的输入',scopes.includes('message')&&'接收本场新增及修改的消息',scopes.includes('generate')&&'读取并修改本轮请求中的用户文本，加入提示词和改写模型回复'].filter(Boolean);
 modal(autoOnly?'自动挂载':'挂载到本场','puzzle',`${plugIdentity(p)}<p class="copy">返回大厅或刷新网页后自动停止。插件入口将在本场持续运行，页面片段将显示在聊天区或对应消息旁。</p>${labels.length?'<div class="tip">本次授权包括'+labels.join('、')+'。</div>':''}<p class="front-help">只挂载可信插件。选择「以后自动挂载」后，每次进入聊天都会启动此插件，可在插件详情中关闭。自动挂载和单项权限分别设置。</p><div class="actionbar">${btn('plugInfo','取消','pill',id)+(autoOnly?'':btn('frontPinOK','仅本场','pill gold',id))+btn('frontAlways','以后自动挂载','pill',id)}</div>`)
}
function frontPinOK(id){
 const p=plugById(id),s=frontSession();
 if(!p?.enabled||!s||frontRunning.has(id))return;
 close();rfMountPlugin(p,s)
}
function frontHooks(s,permission){
 return [...frontRunning.values()].filter(c=>!c.dead&&c.s===s&&c.p.enabled&&(!permission||c.p.permissions?.includes(permission)))
}
function frontClean(c){
 if(c.runtime){
  if(frontRunning.get(c.p.id)===c)frontRunning.delete(c.p.id);
  for(const fn of c.pending?.values()||[])fn(null);
  c.host?.remove()
 }
}
function frontDrop(){
 for(const c of [...frontRunning.values()]){frontEmit(c,'chat:closed',{chatId:frontId(c.s.uuid)});pluginStop(c.p.id)}
}
function frontHookWait(c,type,data){
 return new Promise(resolve=>{
  if(c.dead||!c.ready||!c.port)return resolve(null);
  const handle=uid(),pending=c.pending??=new Map();
  const done=value=>{clearTimeout(t);pending.delete(handle);resolve(value)};
  const t=setTimeout(()=>{toast('插件处理超时，已保留原文 · '+c.p.name);done(null)},type==='generation:prepare'?15000:5000);
  pending.set(handle,done);c.port.postMessage({handle,event:type,data})
 })
}
async function frontTransform(s,type,data,permission){
 const result={text:data.text||'',contexts:[],cancelled:false};
 for(const c of frontHooks(s,permission)){
  if(!c.ready)await new Promise(res=>{const t=setTimeout(res,5000);c.onBoot=()=>{clearTimeout(t);res()}});
  const response=await frontHookWait(c,type,{...data,text:result.text});
  if(c.dead||!response||s!==frontSession())continue;
  if(typeof response.text==='string'&&response.text.length<=1500000&&(type!=='generation:success'||response.text.trim()))result.text=response.text;
  if(Array.isArray(response.contexts))result.contexts.push(...response.contexts.slice(0,128).filter(x=>typeof x?.text==='string'&&x.text.trim()));
  if(type==='input:beforeSend'&&response.cancelled){result.cancelled=true;result.reason=String(response.reason||'插件取消了本次发送');break}
 }
 return result
}
async function frontSubmit(text,source='ui'){
 const s=frontSession();
 if(!s||frontSending||activeJob)return false;
 if(!frontHooks(s,'input').length){await next(text);return true}
 frontSending=true;
 try{
  const chatId=frontId(s.uuid);
  const t=await frontTransform(s,'input:beforeSend',{text,source,chatId},'input');
  if(s!==frontSession()||activeJob)return false;
  if(t.cancelled||!t.text.trim()||t.text.length>16000){toast(t.reason||'插件返回了空输入或输入过长');return false}
  for(const c of frontHooks(s,'input'))frontEmit(c,'input:afterSend',{text:t.text,chatId,source});
  await next(t.text);return true
 }finally{frontSending=false}
}
function frontReport(s,plan,cancelled){
 for(const c of frontHooks(s,'generate'))frontEmit(c,cancelled?'generation:cancelled':'generation:error',{generationId:plan.generationId,chatId:frontId(s.uuid),source:plan.generationSource||pluginGenerationSource(s),partial:false,error:cancelled?'已停止':'模型请求失败'})
}

function act(go,id,el){
 if(/^user[A-Z]/.test(go))return personaAct(go,id,el);
 if(/^ed[A-Z]/.test(go))return editorAct(go,id,el);
 if(['rfLatest','rfOlder','rfNewer'].includes(go))return rfAct(go,id);
 if(activeJob&&go!=='stop')return toast('请先停止本轮生成');
 if(/^rf[A-Z]/.test(go))return rfAct(go,id);
 if(/^hist[A-Z]/.test(go))return historyEditAct(go,id,el);
 if(/^plug[A-Z]/.test(go))return pluginAct(go,id,el);
 if(/^front[A-Z]/.test(go))return frontAct(go,id,el);
 if(/^pen[A-Z]/.test(go))return penAct(go,id,el);
 if(/^rx[A-Z]/.test(go))return regexAct(go,id,el);
 if(go==='regex')return regexPanel();
 if(['inspectLast','toScene','preTab','choosePlan','recalc','diffFile','diffNow','reqExport'].includes(go))return inspectAct(go,id);
 switch(go){
 case 'home':case 'worlds':case 'cast':case 'books':case 'presets':case 'saves':return nav(go);
 case 'close':return close();
 case 'profile':return profile(id);
 case 'lore':return lore(id);
 case 'toggle':return toggle(id);
 case 'use':lib.active=id;personaWorld();persist();return nav('home');
 case 'importW':return $('fileW').click();
 case 'importC':return $('fileC').click();
 case 'api':return startAPI();
 case 'apiBack':return apiPage();
 case 'liveMode':draft.live=id==='1';return apiPage();
 case 'mode':draft.multi=id==='1';return apiPage();
 case 'manage':return manage();
 case 'editAPI':return editAPI(id);
 case 'keepAPI':return keepAPI();
 case 'models':return readModels(el);
 case 'applyAPI':return applyAPI();
 case 'settings':return settings();
 case 'vector':case 'vectorClear':case 'vectorTry':case 'vectorSave':case 'vectorCancel':case 'vectorEdit':return vectorAct(go,el);
 case 'ejs':case 'ejsRun':case 'ejsSave':case 'ejsReset':return templateAct(go);
 case 'vectorPreview':return remotePreview(el);
 case 'protocolInfo':return referencePanel();
 case 'proto':return protoView(id);
 case 'backTrace':return showPreview();
 case 'inspectScripts':return scriptLog();
 case 'preSample':return tryExample(id);
 case 'flip':{
 const on=el.getAttribute('aria-pressed')!=='true';el.setAttribute('aria-pressed',on);
 if(el.id==='streamMode')draft.stream=on;
 if(el.id==='preferCard')draft.preferCard=on;
 return}
 case 'prefs':
 lib.prefs={...lib.prefs,font:$('font').value,choices:$('choices').getAttribute('aria-pressed')==='true',fx:$('fx').getAttribute('aria-pressed')==='true'};
 close();applyPrefs();return toast(persist()?'已保存偏好设置':'设置仅在本页保留');
 case 'preview':return preview();
 case 'music':return music();
 case 'eye':body.classList.add('clear');$('app').inert=true;return;
 case 'start':return penStart();
 case 'skip':return enter();
 case 'choose':return frontSubmit(playing.history.at(-1).choices[Number(id)]);
 case 'send':return rfSend();
 case 'stop':return activeJob?.ctrl.abort();
 case 'resetTurn':{const text=failed.input;failed=null;drawScene();$('say').value=text;return}
 case 'retry':return liveStep(failed.input,true);
 case 'log':return log();
 case 'undo':playing.history.pop();lastPlans=null;close();saveRound();return drawScene();
 case 'save':if(playing.history.length)return saveRound(true);else return toast('尚无可保存的剧情');
 case 'load':{const data=[lib.auto,...lib.slots].find(s=>s?.id===id);if(data){
 if(data.live&&!lib.api.live)return toast('该存档使用在线模型，请先在大厅启用连接模型');
 playing=copyOf(data);enter(true)}return}
 }
}
function reveal(){body.classList.remove('clear');$('app').inert=false}
function invoke(...args){try{const task=act(...args);if(task?.catch)task.catch(e=>toast(e.message||'未能完成操作'))}catch(e){toast(e.message||'未能完成操作')}}
document.addEventListener('click',e=>{
 if(body.classList.contains('clear'))return reveal();
 if(e.target===$('overlay'))return close();
 const el=e.target.closest('[data-go]');if(el)invoke(el.dataset.go,el.dataset.id,el)
});
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'){
 const expanded=document.querySelector('.front-large');if(expanded){const b=expanded.querySelector('[data-go="frontExpand"]');if(b){frontAct('frontExpand',b.dataset.id,b);return}}
 if(activeJob)return activeJob.ctrl.abort();
 if(body.classList.contains('clear'))reveal();
 else if(!$('overlay').hidden)close();
 else if(!$('loading').hidden){clearTimeout(openingTimer);nav('home')}
 else if(!$('scene').hidden||current!=='home')nav('home');
 }
 if(e.key==='Enter'&&e.target.id==='say'&&!e.isComposing&&!e.repeat){e.preventDefault();invoke('send')}
 if(e.key==='Tab'&&!$('overlay').hidden){const group=all('#dialog button:not(:disabled),#dialog input:not(:disabled),#dialog select,#dialog textarea,#dialog summary').filter(x=>x.getClientRects().length),start=group[0],end=group.at(-1);if(e.shiftKey&&document.activeElement===start){e.preventDefault();end.focus()}else if(!e.shiftKey&&document.activeElement===end){e.preventDefault();start.focus()}}
});
for(let j=0;j<13;j++){
 const i=document.createElement('i');i.style.cssText=`left:${(j*41.73)%99}%;top:${(j*17.91+8)%96}%;animation-delay:-${(j*3.32)%11}s;animation-duration:${8+j%8}s;width:${4+j%4}px;height:${8+j%5}px`;$('specks').append(i);
}
$('app').inert=true;
Promise.all([restore(),window.DJEjs?.ready]).finally(()=>{personaInit();$('app').inert=false;applyPrefs();nav('home')})
})();
