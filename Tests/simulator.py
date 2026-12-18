# Create a separate simulator-only copy. Test commands cannot be dispatched to the device application.
from pathlib import Path
import subprocess, shutil, plistlib, time, json, platform
def run(*args,capture=False,timeout=240):
    print('Running', ' '.join(args[:4]),flush=True)
    cp=subprocess.run(args,check=True,timeout=timeout,stdout=subprocess.PIPE if capture else None,text=True)
    return cp.stdout.strip() if capture else None
def sim(*args,**opts):
    return run('xcrun','simctl',*args,**opts)
d=Path('build/Test')
d.mkdir(parents=True,exist_ok=True)
app=d/'Dujie.app'
shutil.copytree('build/Payload/Dujie.app',app,dirs_exist_ok=True)
(app/'Dujie').unlink(missing_ok=True)
info=plistlib.loads((app/'Info.plist').read_bytes())
info.update(CFBundleSupportedPlatforms=['iPhoneSimulator'],CFBundleIdentifier='app.dujie.qa',UIRequiredDeviceCapabilities=[])
(app/'Info.plist').write_bytes(plistlib.dumps(info))
index=app/'Web/index.html'
js="""
 if(kind==='smoke'){
 (async()=>{
  try{
   const check=(ok,step)=>{if(!ok)throw Error(step)};
   check(world().name&&team().length,'world');
   check(window.DJEjs?.loaded&&window.DJEjs.render('月<%= 2+3 %>')==='月5','EJS');
   const query=planRequests(initialPreview(),'谁在渡口？');
   check(query.length&&query[0].rows?.length,'request');
   const p=plugRecord(await DJTpg.parse(frontExampleBytes(),'ferry.tpg'));
   p.enabled=true;lib.plugins=[p];frontDummy='';
   pluginLaunch(p.id,'inputActions','insert');
   const frame=[...frontPool.values()].find(x=>x.p===p);
   for(let i=0;i<90&&!frontDummy;i++)await new Promise(f=>setTimeout(f,100));
   check(frame&&frame.ready&&frontDummy,'plugin '+(frame?.fault||frame?.box?.querySelector('.front-status')?.textContent||'no frame'));
   const proof=frontDummy;
   close();p.rfAuto=true;boot();enter();
   const fragment=()=>[...frontPool.values()].find(f=>f.p===p&&f.fragment&&!f.dead);
   for(let i=0;i<120&&!fragment()?.ready;i++)await new Promise(f=>setTimeout(f,100));
   const widget=fragment();
   check(widget?.ready&&!widget.fault&&widget.fragmentId==='book'&&$('rfFeed').contains(widget.frame),'chat fragment '+(widget?.fault||'not ready'));
   const view=widget.frame;
   const first=document.querySelector('#rfTurns .rf-peer .rf-bubble');
   check(first?.textContent.includes('先别应')&&document.querySelectorAll('#rfTurns .rf-narration').length===2,'dialogue split');
   check(!$('rfMode')&&!$('rfFeed').querySelector('.front-bar'),'no manual mode or inline toolbar');
   const mixed='我走到船边，低声问道：“什么动静？”';
   $('say').value=mixed;await rfSend();
   const sent=document.querySelector('#rfTurns .rf-turn:last-child .userline');
   check(first.isConnected&&sent?.querySelector('.rf-mine .rf-bubble')?.textContent==='什么动静？','retain and align');
   check(playing.history.at(-1).input===mixed&&sent.querySelector('.rf-narration')?.textContent.includes('我走到船边'),'user mixed action and speech');
   check(fragment()?.frame===view&&view.isConnected&&!widget.fault,'fragment state');
   frontRefresh(playing);
   check(fragment()?.frame===view&&view.isConnected,'fragment refresh');
   pluginStop(p.id);
   check(!fragment()&&!frontRunning.has(p.id),'stop');
   const action='我俯下身，仔细听着水里的动静。';
   $('say').value=action;await rfSend();
   const motion=document.querySelector('#rfTurns .rf-turn:last-child .userline');
   check(playing.history.at(-1).input===action&&!motion?.querySelector('.rf-bubble')&&motion?.querySelector('.rf-narration')?.textContent===action,'unmarked action input');
   const row=playing.history.at(-1);
   for(let i=0;i<500;i++)playing.history.push({...row,frontKey:uid()});
   drawScene();check(document.querySelectorAll('#rfTurns .rf-turn').length===18,'bounded history');
   rfAct('rfOlder');check(rfState.end===playing.history.length-18,'paging');rfAct('rfLatest');
   check(rfState.end===playing.history.length&&$('rfFeed').scrollWidth<=$('rfFeed').clientWidth+1,'latest');
   await djNative('smokeResult',{value:'OK · QuickJS EJS · '+world().name+' · '+p.name+' · '+proof+' · retained chat widget · 503 rounds / 18 visible · speech and actions'});
  }catch(e){await djNative('smokeResult',{value:'ERROR '+String(e?.message||e)})}
 })();return true
 }
"""
html=index.read_text()
marker='window.dujieReceive=(kind,p)=>{'
assert html.count(marker)==1
diag="""<script>function traceQA(value){window.webkit.messageHandlers.dujie.postMessage({kind:'traceQA',args:{value:String(value)}}).catch(()=>{})}
addEventListener('error',e=>traceQA('line '+e.lineno+' · '+e.message));
addEventListener('unhandledrejection',e=>traceQA('async · '+String(e.reason)));
traceQA('DOM startup')</script>"""
index.write_text(html.replace(marker,marker+js).replace('</head>',diag+'</head>',1))
src=Path('Dujie/App.swift').read_text().replace('case "pick":','''case "traceQA":
                try value.write(to:FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("trace.txt"),atomically:true,encoding:.utf8)
                replyHandler(true,nil)
            case "smokeResult":
                try value.write(to:FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("qa.txt"),atomically:true,encoding:.utf8)
                replyHandler(true,nil)
            case "pick":''').replace('replyHandler(true,nil);flush()','''replyHandler(true,nil);flush()
                DispatchQueue.main.asyncAfter(deadline:.now()+1.2){
                    self.home?.view.isHidden = true
                    self.event("smoke",[:])
                }''')
(d/'App.swift').write_text(src)
sdk=run('xcrun','--sdk','iphonesimulator','--show-sdk-path',capture=True)
target=platform.machine()+'-apple-ios17.0-simulator'
run('xcrun','--sdk','iphonesimulator','swiftc','-sdk',sdk,'-target',target,'-parse-as-library','-swift-version','5','-module-name','Dujie',str(d/'App.swift'),*[str(x) for x in Path('Dujie').glob('*.swift') if x.name!='App.swift'],'-o',str(app/'Dujie'))
run('codesign','--force','--sign','-',str(app))
# Avoid running Xcode processes while a new device is booting.
devices=json.loads(sim('list','devices','available','-j',capture=True))['devices']
options=[x for name,rows in sorted(devices.items(),reverse=True) if '.iOS-' in name for x in rows if x['name'].startswith('iPhone') and x['isAvailable']]
if not options:raise SystemExit('No iPhone simulator available')
dev=options[0]['udid'];print('Testing',options[0]['name'],flush=True)
if options[0]['state']!='Booted':sim('boot',dev,timeout=90)
sim('bootstatus',dev,timeout=360)
try:
    sim('install',dev,str(app))
    sim('launch',dev,info['CFBundleIdentifier'])
    data=Path(sim('get_app_container',dev,info['CFBundleIdentifier'],'data',capture=True))
    qa=data/'Documents/qa.txt'
    for _ in range(75):
        if qa.exists():break
        time.sleep(1)
    outcome=qa.read_text() if qa.exists() else 'Startup or native bridge did not report'
    trace=data/'Documents/trace.txt'
    if trace.exists():print(trace.read_text()[:500],flush=True)
    print(outcome,flush=True)
    if not outcome.startswith('OK'):raise SystemExit(1)
finally:
    subprocess.run(['xcrun','simctl','shutdown',dev],check=False,timeout=180)
