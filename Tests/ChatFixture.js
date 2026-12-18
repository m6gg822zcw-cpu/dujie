// Injected into a disposable copy of the packaged page by ChatPreview.swift.
// Only the self-contained code below runs in the two plugin sandboxes.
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
  const line = '你刚才听到了吗？';
  await frontSubmit(line);
  await wait(() => plugin.store.sent === line &&
      [...$('rfFeed').querySelectorAll('.rf-mine .rf-bubble')].some(node => node.textContent.includes(line)),
      'Missing user message or message:added event');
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
  return 'OK · .tpg · permission digest · chat:opened · htmlFragments DOM + metadata · startup relay · message:added · retained iframe · automatic activation · remembered and revoked permission · stop';
};
