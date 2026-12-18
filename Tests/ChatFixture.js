// Injected into a disposable copy of the packaged page by ChatPreview.swift.
// Only self-contained test packages are run inside the plugin sandboxes.
window.__runChatFixture = async () => {
  function runtime() {
    const p = window.tavo.plugin;
    if (p.pluginId !== 'test.rf.chat') throw Error('Missing runtime pluginId');
    p.on('chat:opened', () => p.storage.set('opened', true));
    p.on('message:added', ({message}) => {
      if (message.role === 'user') return p.storage.set('sent', message.content);
    });
    p.on('rf-request', payload => p.emit('rf-response', payload));
    p.on('rf-hello', id => p.emit('rf-welcome', id));
    p.storage.set('registered', true);
  }

  function inline() {
    const p = window.tavo.plugin;
    const context = window.tav.pluginHtmlFragments.current(document.currentScript);
    if (context?.pluginId !== 'test.rf.chat' || p.pluginId !== context.pluginId || p.fragmentId !== 'test')
      throw Error('Missing fragment metadata');
    if (document.getElementById('probe')?.textContent !== '聊天挂件')
      throw Error('Inline script ran before its DOM was ready');
    p.on('rf-welcome', id => p.storage.set('handshake', id));
    p.emit('rf-hello', p.fragmentId);
  }

  function panel() {
    const p = window.tavo.plugin;
    const label = document.getElementById('probe');
    if (label?.textContent !== '聊天挂件') throw Error('Missing plugin UI');
    let count = 0;
    p.on('rf-ping', seq => p.emit('rf-request', seq));
    p.on('rf-response', seq => {
      label.textContent = '已响应 ' + seq + '/' + (++count);
      return p.storage.set('response', label.textContent);
    });
    p.storage.set('rendered', true);
  }

  if (lib.api.live) throw Error('Offline demo required');
  const manifest = {
    specVersion: 2, id: 'test.rf.chat', version: '1.0.0',
    name: '聊天挂件', author: 'Tests', description: 'WebKit offline integration test',
    localization: {defaultLocale: 'zh-CN'},
    permissions: ['message', 'storage'], entry: 'main.js',
    contributes: {htmlFragments: [{id: 'test', mount: '/chat/body/end', src: 'ui/index.html'}]}
  };
  const archive = DJTpg.zipStore({
    'manifest.json': JSON.stringify(manifest),
    'main.js': 'return (' + runtime.toString() + ')()',
    'ui/index.html': '<!doctype html><html><head></head><body>' +
                     '<script>return (' + inline.toString() + ')()<\/script>' +
                     '<span id="probe">聊天挂件</span>' +
                     '<script src="./panel.js"><\/script></body></html>',
    'ui/panel.js': '(' + panel.toString() + ')()'
  });
  const plugin = plugRecord(await DJTpg.parse(archive, 'test.tpg'));
  if (!window.crypto?.subtle) throw Error('WebCrypto unavailable on packaged file URL');
  const permission = path => rfPermissionKey(plugin, rfPermissionScope(null, '', '', {
    op: 'model', url: 'https://fixture.invalid/private-path/' + path + '?token=demo-value', model: 'demo-model'
  }));
  const key = await permission('one'), other = await permission('two');
  if (![key, other].every(entry => /^[0-9a-f]{64}$/.test(entry?.key)) ||
      /private-path|demo-value|demo-model/.test(JSON.stringify(key)) ||
      (await permission('one'))?.key !== key.key || other.key === key.key)
    throw Error('Invalid remembered permission key');

  plugin.enabled = true;
  lib.plugins = [plugin];
  boot();
  enter();
  await frontPinOK(plugin.id);

  const frames = () => [...frontPool.values()].filter(c => c.p === plugin && !c.dead);
  const fragments = () => frames().filter(c => c.fragment && c.mid == null && $('rfFeed')?.contains(c.frame));
  const running = () => frontRunning.get(plugin.id);
  const wait = async (test, reason) => {
    for (let i = 0; i < 120; i++) {
      const fault = frames().find(c => c.fault);
      if (fault) throw Error(reason + ' · ' + fault.fault);
      if (test()) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw Error(reason + ' · frames=' + frames().length + ' fragments=' + fragments().length +
                ' ready=' + frames().filter(c => c.ready).length + ' flags=' + Object.keys(plugin.store));
  };
  const probe = async seq => {
    await wait(() => {
      const [ui, duplicate] = fragments();
      if (!ui?.ready || duplicate || !plugin.store.rendered) return false;
      const box = ui.frame.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(ui.frame).visibility === 'visible';
    }, 'Chat fragment missing or not ready ' + seq);
    // Only inject the initial ping. Both legs of the reply use the real SDK,
    // MessageChannels, host relay, sandbox DOM and plugin storage.
    frontEmit(fragments()[0], 'relay', {key: 'rf-ping', value: seq});
    await wait(() => plugin.store.response === '已响应 ' + seq + '/' + seq, 'Missing relay or lost iframe state ' + seq);
  };

  await wait(() => running()?.ready && plugin.store.registered && plugin.store.opened, 'Runtime did not initialize');
  await wait(() => plugin.store.handshake === 'test', 'No reply to the fragment startup event');
  const initial = running();
  await probe(1);
  const initialFrame = fragments()[0].frame;
  const line = '我走到船边，低声问道：“什么动静？”';
  $('say').value = line;
  await rfSend();
  await wait(() => plugin.store.sent === line &&
      playing.history.at(-1).input === line &&
      document.querySelector('#rfTurns .rf-turn:last-child .userline .rf-mine .rf-bubble')?.textContent === '什么动静？' &&
      document.querySelector('#rfTurns .rf-turn:last-child .userline .rf-narration')?.textContent.includes('我走到船边'),
      'User projection changed the saved input or message:added event');
  if (running() !== initial) throw Error('Chat runtime restarted during send');
  await probe(2);
  if (fragments()[0].frame !== initialFrame) throw Error('Chat iframe replaced during send');
  // Verify the real permission dialog, persistence across fresh chat frames, and revocation.
  const permit = () => document.querySelector('dialog.frontPermit[open]');
  const choose = async text => {
    await wait(permit, 'Missing permission prompt');
    const button = Array.from(permit().querySelectorAll('button')).find(node=>node.textContent===text);
    if (!button || !button.getBoundingClientRect().width) throw Error('No permission button '+text);
    button.click()
  };
  const grant = frontRPC(fragments()[0], 'message.count', []);
  await choose('允许并不再询问');
  if (!(await grant) || rfPermissionList(plugin).length!==1) throw Error('Grant was not remembered');
  const cloned = JSON.parse(JSON.stringify(plugin));
  if (rfPermissionList(cloned).length!==1 || rfPermissionList(plugRecord(cloned,plugin)).length) throw Error('Install lifetime');
  rfSetAuto(plugin.id,true); close();
  nav('home');
  if (running() || frames().length) throw Error('Leaked old chat plugin');
  boot();enter();
  await wait(() => running()?.ready && fragments()[0]?.ready, 'Automatic activation failed');
  if (fragments()[0].frame===initialFrame) throw Error('Old frame reused across sessions');
  const again = frontRPC(fragments()[0], 'message.count', []);
  let answer = null; again.then(value=>{answer=value});
  await wait(() => answer!=null || permit(), 'Permission did not resolve');
  if (permit() || !(await again)) throw Error('Remembered permission was requested twice');
  plugInfo(plugin.id);
  const remove = document.querySelector('#dialog [data-go="plugRevoke"]');
  if (!remove) throw Error('No revoke control');
  remove.click(); close();
  if (rfPermissionList(plugin).length) throw Error('Permission not revoked');
  const fresh = frontRPC(fragments()[0], 'message.count', []);
  await choose('允许本页');
  if (!(await fresh) || rfPermissionList(plugin).length) throw Error('Temporary permission persisted');
  pluginStop(plugin.id);
  if (running() || frames().length) throw Error('Plugin did not stop cleanly');

  // A second package models a floating control and an initially empty attachment
  // slot. The host must not treat either as a scrollable, framed document.
  function floatingRuntime() {
    const p = window.tavo.plugin;
    p.onLastMessageAction('preview', ({messageId}) => p.emit('open-screen', messageId));
  }
  function floatingPage() {
    const p = window.tavo.plugin;
    const camera = document.getElementById('camera');
    const panel = document.getElementById('panel');
    const dismiss = document.getElementById('dismiss');
    let opens = 0;
    function show(id) {
      panel.hidden = false;
      camera.hidden = true;
      return p.storage.set('preview', {id, count:++opens});
    }
    camera.onclick = () => show(null);
    dismiss.onclick = () => { panel.hidden = true; camera.hidden = false };
    p.on('open-screen', show);
    p.on('dismiss-screen', () => dismiss.click());
  }
  const screenManifest = {
    ...manifest, id:'test.rf.surface', name:'浮窗测试',
    contributes:{
      lastMessageActions:[{id:'preview', label:'预览最新回复', role:'character'}],
      htmlFragments:[
        {id:'camera', mount:'/chat/body/end', src:'screen.html'},
        {id:'attachment', mount:'/messages/end?role=character', src:'attachment.html'}
      ]
    }
  };
  const z = DJTpg.zipStore({
    'manifest.json':JSON.stringify(screenManifest),
    'main.js':'(' + floatingRuntime.toString() + ')()',
    'screen.html':'<button id="camera" style="position:fixed;right:16px;bottom:90px;width:48px;height:48px">相机</button>' +
      '<section hidden id="panel" style="position:fixed;inset:12px;background:white;overflow:auto">' +
      '<button id="dismiss">关闭</button><p>最新回复</p></section>' +
      '<script>(' + floatingPage.toString() + ')()<\/script>',
    'attachment.html':'<span hidden data-attachment-anchor></span>'
  });
  const screen = plugRecord(await DJTpg.parse(z, 'floating.tpg'));
  screen.enabled = true;
  lib.plugins = [screen];
  await frontPinOK(screen.id);
  const limit = performance.now() + 14000;
  const live = () => [...frontPool.values()].filter(c => c.p===screen && !c.dead);
  const mode = c => c?.box?.dataset.rfSurface;
  const ui = () => live().find(c => c.fragment && c.mid==null);
  const attachment = id => live().find(c => c.fragment && c.mid===id);
  const ready = async (check, reason) => {
    while (performance.now()<limit) {
      const failed = live().find(c => c.fault);
      if (failed) throw Error(reason+' · '+failed.fault);
      if (check()) return;
      await new Promise(resolve => setTimeout(resolve,40));
    }
    const modes = live().map(c => [c.fragmentId, mode(c), c.frame?.getBoundingClientRect().height]);
    throw Error(reason+' · '+JSON.stringify(modes));
  };
  const feed = $('rfFeed');
  const hit = () => document.elementFromPoint(innerWidth/2, innerHeight/2);
  const latest = () => frontMessages(playing).findLast(m=>m.role==='assistant' && !m.hidden).id;
  const isFloating = () => ui()?.ready && mode(ui())==='float' && feed.contains(hit());
  await ready(isFloating, 'Floating button blocks the chat');
  const retained = ui().frame;
  const verifySurface = async count => {
    const id = latest();
    await ready(() => attachment(id)?.ready && mode(attachment(id))==='empty' && isFloating(), 'Empty attachment slot');
    const slot = attachment(id).box;
    if ((slot.closest('.front-inline') || slot).getBoundingClientRect().height>1)
      throw Error('Empty attachment reserved a chat row');
    for (const c of live().filter(c => c.fragment)) {
      const root = c.box.closest('.front-inline') || c.box;
      if (root.querySelector('.front-bar,.front-inline-title,[data-go="frontExpand"]'))
        throw Error('Extra plugin toolbar in chat');
    }
    if (feed.querySelector('#rfActions,[data-go="plugRun"]')) throw Error('Action row still in the feed');
    const extent = feed.scrollHeight;
    if ($('rfTray').hidden) $('rfPlus').click();
    const action = document.querySelector('#rfTray #rfActions [data-go="plugRun"]');
    if (!action || !action.getBoundingClientRect().width) throw Error('Missing last message action');
    action.click();
    await ready(() => $('rfTray').hidden && mode(ui())==='panel' && screen.store.preview?.count===count && hit()===retained,
      'Single action did not open the panel');
    const panel = retained.getBoundingClientRect();
    if (panel.width<innerWidth*.85 || panel.height<innerHeight*.85) throw Error('Clipped plugin panel '+panel.width+' × '+panel.height);
    if (screen.store.preview.id!==id) throw Error('Panel used the wrong message');
    if (Math.abs(feed.scrollHeight-extent)>1) throw Error('Plugin overlay changed the scroll range');
    frontEmit(ui(),'relay',{key:'dismiss-screen'});
    await ready(isFloating,'Panel did not give control back to the chat');
    if (ui().frame!==retained || Math.abs(feed.scrollHeight-extent)>1) throw Error('Panel reset on close');
  };
  await verifySurface(1);
  await frontSubmit('渡船来了吗？');
  await frontSubmit('那我们出发吧。');
  await verifySurface(2);
  pluginStop(screen.id);
  if (live().length || retained.isConnected) throw Error('Floating panel leaked after plugin stop');

  // Exercise the real feed with disposable wire messages. No network, generation,
  // persistence, or hooks are used while the synthetic live turn is in memory.
  const session = playing;
  const length = session.history.length;
  const wasLive = session.live;
  const plans = [{key:session.ids[0], name:char(session.ids[0]).name, stream:true}];
  const job = {plans, input:'我抬起头。', ctrl:new AbortController(), parts:new Map(), done:new Map(), errs:new Map()};
  const append = content => {
    session.history.push({input:'', frontKey:uid(), actors:[0], choices:[],
      lines:[{speaker:0, text:content}], wire:[{role:'assistant',content}]});
    drawScene();
    return $('rfTurns').lastElementChild;
  };
  try {
    session.live = true;
    activeJob = job;
    drawScene();
    const chunk = '<think>暂时不显示</think><div>她抬起头，低声说：“留步。”';
    const partial = async (raw, expected) => {
      job.parts.set(plans[0].key, raw);
      rfStream(job, plans);
      await wait(() => $('pending')?.textContent.includes(expected), 'Partial text hidden until completion '+expected);
      const pending = $('pending');
      if (/暂时不显示|<\/?(?:think|div)>/.test(pending.textContent) ||
          pending.querySelector('iframe,script') || session.history.length!==length || job.done.size)
        throw Error('Live preview leaked markup, executed a frame or committed early');
    };
    await partial(chunk, '留步');
    await partial(chunk+'她走上石阶。</div>', '石阶');
    activeJob = null;
    drawScene();
    if ($('pending')) throw Error('Stale streaming preview');

    const raw = '<style>.novel{color:#322}</style><div class="novel"><p>云昭俯下身，低声说道：“先别出声。”她抬手指了指河面。</p>' +
      '<hr><small>字数：未知 | 楼层：1 | 校验：未校验</small></div>';
    const story = append(raw);
    const dialogue = story.querySelector('.rf-peer .rf-bubble');
    const prose = [...story.querySelectorAll('.rf-narration')].map(el=>el.textContent).join('');
    if (dialogue?.textContent !== '先别出声。' || !prose.includes('俯下身') || !prose.includes('指了指河面') ||
        prose.includes('先别出声') || story.querySelector('iframe,.front-bar,style,script') ||
        /字数|楼层|校验|novel/.test(story.textContent))
      throw Error('Failed passive HTML projection · '+story.textContent.slice(0,150));
    if (session.history.at(-1).wire[0].content !== raw) throw Error('Display altered the source');

    const widget = append('<section><button id="light">点灯</button>' +
      '<script>document.getElementById("light").onclick = () => document.body.textContent = "灯亮了"<\/script></section>');
    const frame = widget.querySelector('iframe');
    if (!frame?.hasAttribute('sandbox') || widget.querySelector('.front-bar,[data-go="frontSwitch"],[data-go="frontSource"]'))
      throw Error('Interactive card missing sandbox or showing toolbar');
    await wait(() => [...frontPool.values()].some(c => c.frame === frame && c.ready), 'Interactive card failed to initialize');
    const card = frame.closest('[data-front]');
    const shrink = card.querySelector('[data-go="frontExpand"]');
    if (!shrink || shrink.getClientRects().length) throw Error('Fullscreen control visible inline');
    frontHub();
    const control = name => [...$('dialog').querySelectorAll('[data-go]')].find(
      button => button.dataset.go === name && button.dataset.id === card.dataset.front);
    if (!control('frontSource') || !control('frontSwitch') || !control('frontExpand'))
      throw Error('Message controls not available in the plugin hub');
    control('frontExpand').click();
    if (!$('overlay').hidden || !shrink.getClientRects().length) throw Error('Unable to exit full screen');
    shrink.click();
    if (shrink.getClientRects().length || !frame.isConnected) throw Error('Interactive card lost on collapse');
  } finally {
    activeJob = null;
    session.history.length = length;
    session.live = wasLive;
    drawScene();
  }
  return 'OK · .tpg · permission digest · chat:opened · htmlFragments DOM + metadata · startup relay · message:added · retained iframe · automatic activation · remembered and revoked permission · stop · one tap full viewport · no blank attachment or toolbar · retained floating control · mixed user speech · live partials · passive prose · sandboxed widget';
};
