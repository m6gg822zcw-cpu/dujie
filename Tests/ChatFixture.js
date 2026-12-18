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

// This screenshot is produced on a disposable copy after all of the plugin tests.
// Exercise the same saved-message projection as reopening a chat. We inject only
// the wire data, never preformatted bubbles or custom styles in the host DOM.
window.__mixedChatPreview = async () => {
  nav('home');
  lib.plugins = [];
  boot();
  clearTimeout(toastTimer);
  $('toast').classList.remove('up');
  const input = '什么动静？';
  const first = '听见没？底下的水换向了。刚才还平，这会儿潮头刚往里顶，水撞桩子的声儿发闷了。';
  const second = '潮刚起，这会儿上船正好。';
  const style = '<style>' +
    '.dream-story{color:#302728}.dream-story p{margin:0;line-height:1.75}' +
    'details{background:linear-gradient(110deg,#fff3f3,#fbdfe8);border:1px solid #f7bfcf;border-radius:14px;color:#853d58;font:15px/1.6 system-ui;overflow:hidden}' +
    'summary{display:flex;align-items:center;gap:10px;list-style:none;padding:10px 16px;font-weight:600;letter-spacing:2px;cursor:pointer}' +
    'summary::-webkit-details-marker{display:none}summary span{font-size:21px;line-height:26px}' +
    'summary:after{content:"";margin-left:auto;width:8px;height:8px;border:solid #a46179;border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}' +
    'details[open] summary:after{transform:rotate(225deg)}details aside{padding:0 16px 10px}' +
    'details pre{white-space:pre-wrap;padding:0 16px 10px;margin:0}</style>';
  const summary = '<summary><span>🐇</span>梦境推演</summary>';
  const a = '云昭把竹篙抵在石阶上，侧过脸望向你。“'+first+'”';
  const b = '她抬起竹篙，水珠顺着篙尖滴回河里。『'+second+'』';
  const wrapped = '<div class="dream-story">'+style+
    '<details>'+summary+'<aside>月照渡口，潮水初涨。</aside></details>' +
    '<div class="novel"><p>'+a+'</p><p>'+b+'</p></div>' +
    '<footer>字数：<span id="words">未知</span> | 楼层：1 | 校验：未校验</footer>' +
    '<script>document.getElementById("words").textContent=document.querySelector(".novel").textContent.length;<\/script></div>';
  const bare = style+'<details>'+summary+'<pre>月照渡口，潮水初涨。</pre></details>\n\n'+a+'\n\n'+b+
    '\n\n<div style="border-top:1px solid pink;text-align:right">字数：未知 | 楼层：1 | 校验：未校验</div>';
  async function verify(raw) {
    playing.live = true;
    playing.history = [{input, frontKey:uid(), actors:[0], choices:[],
      lines:[{speaker:0, text:raw}], wire:[{role:'assistant', content:raw}]}];
    enter(true);
    const story = $('rfTurns').lastElementChild;
    const peers = [...story.querySelectorAll('.rf-peer .rf-bubble')];
    const mine = story.querySelector('.rf-mine .rf-bubble');
    const narration = [...story.querySelectorAll('.rf-narration')];
    const card = story.querySelector('iframe');
    const fail = reason => { throw Error(reason+' · '+story.textContent.slice(0,220)) };
    if (mine?.textContent !== input || peers.length!==2 || peers[0].textContent!==first || peers[1].textContent!==second)
      fail('Mixed reply must split two speeches from the styled card');
    const text = narration.map(row=>row.textContent).join('');
    if (!text.includes('竹篙抵在石阶上') || !text.includes('水珠顺着篙尖') ||
        narration.some(row => getComputedStyle(row).textAlign!=='center') || text.includes(first) || text.includes(second))
      fail('Lost or duplicated narration');
    if (!card?.hasAttribute('sandbox') || story.querySelectorAll('iframe').length!==1 ||
        story.querySelector('style,script,.front-bar,details,footer') || /梦境推演|月照渡口|字数|楼层|校验/.test(story.textContent))
      fail('Mixed reply leaked card or counters into native text');
    const c = [...frontPool.values()].find(item => item.frame===card);
    if (!c || !c.src.includes('梦境推演') || !/<details\b/i.test(c.src) ||
        /竹篙抵在石阶上|潮刚起|听见没|字数：|校验：/.test(c.src))
      fail('Isolated card missing or contains surrounding prose');
    const projected = [mine, card, narration[0], peers[0], narration.at(-1), peers[1]];
    for (let i=1; i<projected.length; i++) {
      if (!(projected[i-1].compareDocumentPosition(projected[i]) & Node.DOCUMENT_POSITION_FOLLOWING))
        fail('Card and text displayed out of order');
    }
    if (playing.history[0].wire[0].content!==raw || frontMessages(playing).at(-1).content!==raw)
      fail('Mixed projection changed stored content');
    const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
    for (let n=0; n<90&&!c.ready; n++) await delay(40);
    if (!c.ready || c.fault) fail('Collapsible card did not initialize');
    await document.fonts.ready;
    await delay(460);
    const bounds = $('rfFeed').getBoundingClientRect();
    if (card.getBoundingClientRect().height<20 || mine.getBoundingClientRect().top<bounds.top-1 ||
        peers[1].getBoundingClientRect().bottom>bounds.bottom+1 || $('rfFeed').scrollWidth>$('rfFeed').clientWidth+1)
      fail('Mixed scene clipped in preview');
  }
  await verify(wrapped);
  await verify(bare);
  return 'isolated dream card · 2 character bubbles · centered narration · wire preserved';
};
