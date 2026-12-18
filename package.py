from pathlib import Path
import sys, shutil, base64, plistlib, re
from Tests.catalog_patches import patch
from Tests.Info import info
web=Path('Web')
dest=Path(sys.argv[1])
dest.mkdir(parents=True,exist_ok=True)
(dest/'Web').mkdir(exist_ok=True)
def read(name): return (web/name).read_text(encoding='utf-8')
app=patch(read('core.js'))
def swap(a,b):
 global app
 if a not in app:raise ValueError(a[:110])
 app=app.replace(a,b,1)
def add(before,code):swap(before,code+'\n'+before)
swap("async function unpack(data){\n  const entries=directory(data),","async function unpack(data,all=false){\n  const entries=directory(data,all),")
swap("return Object.freeze({parse,text,localized,zipJSON,zipStore})","return Object.freeze({parse,text,localized,zipJSON,zipStore,unpack})")
swap("if(input)rows.push({role:'user',content:input});return rows","if(input)rows.push({role:'user',content:input});return djMemoryLimit(rows,input)")
swap("const built=DJPreset.build(preset,{...context,","const built=DJPreset.build(preset,{...context,djMemoryText:djMemoryPrompt(s,filtered.input,history),")
swap("function includeHistory(){","function includeHistory(){if(ctx.djMemoryText)emit('system',ctx.djMemoryText,'长期记忆');")
swap('if(lib.frontOff||!frontHasBlock(text))return','if(lib.frontOff||(!frontHasBlock(text)&&!djThemeCurrent(meta.s)))return')
swap("const boot={eventRelay:", "const boot={runtime:!!c.runtime,themeId:djThemeCurrent(c.s)?.id??null,eventRelay:")
swap('localeName:p.localeName};','localeName:p.localeName,supportedLocales:p.supportedLocales,defaultLocale:p.defaultLocale,requestedLocale:p.requestedLocale};')
swap("let content=p?sdkPluginAssets(c.src,p,c.basePath||''):c.src;", "let content=p?sdkPluginAssets(c.src,p,c.basePath||'',c.run):djThemeHTML(c.src,c);")
swap('ev.data.length>2100000','ev.data.length>47185920')
swap('JSON.stringify(v??null).length>1800000','JSON.stringify(v??null).length>46500000')
swap("if(p.manifest?.contributes?.fileProcessors?.length)warnings.push('文件处理器需要原生支持。');","")
swap("'storage','ui','file'","'storage','ui','file','theme','tts','image','network','vector','decision','memory','embedding','mcp'")
swap("p.config=valid;plugHalt(p);", """p.djConfigured=plugDraft.reset?[]:Object.keys(valid).filter(k=>JSON.stringify(valid[k])!==JSON.stringify(p.defaults?.[k]));
 p.config=valid;for(const c of frontPool.values())if(c.p===p)frontEmit(c,'config',{config:p.config});""")
swap("插件设置已保存，下次打开生效","已保存插件设置")
swap("if(!value)plugHalt(p);","if(frontSession())mountFrames($('scene'));")
swap("p.visible={};plugHalt(p);","p.visible={};if(frontSession())mountFrames($('scene'));")
swap("不提供跨站请求或系统文件访问，返回大厅后停止。","使用系统文件和访问网络需要授权，返回大厅后停止。")
swap("${plugSafety(p)}\n <div class=\"actionbar\">","${plugSafety(p)}${rfPluginSettings(p)}${djProcessorPanel(p)}\n <div class=\"actionbar\">")
swap("${btn('plugExample','体验示例插件','link','','star')}","${btn('plugExample','体验示例插件','link','','star')}${djProcessorButtons()}")
swap('${shortcuts?',"""<div class="front-nav">${btn('themePanel','聊天主题','pill','','flower')+btn('djServices','原生服务','pill','','tune')+(frontSession()?btn('djMemory','长期记忆','pill','','book'):'')+djProcessorButtons()}</div>
 ${shortcuts?""")
swap("if(/^hist[A-Z]/.test(go))", """if(/^theme[A-Z]/.test(go))return djThemeAct(go,id,el);
 if(/^proc[A-Z]/.test(go))return djProcessorAct(go,id,el);
 if(/^dj[A-Z]/.test(go))return djNativeAct(go,id,el);
 if(/^hist[A-Z]/.test(go))""")
swap("""if(c.p&&['variable','input','message','chat','memory','generate','character','persona','lorebook','preset','regex','file'].includes(group)){""","""if(['vector','embedding','memory'].includes(group))return djVectorRPC(c,path,args);
 if(group==='processor')return djProcessorsRPC(c,path,args);
 if(c.p&&['variable','input','message','chat','generate','character','persona','lorebook','preset','regex','file','theme','network','mcp','decision','image','tts'].includes(group)){""")
swap("throw Error('未声明权限 · '+perm)","await frontRequire(c,'permission-'+perm,'插件未声明此权限，允许本次页面使用「'+(plugPermNames[perm]||perm)+'」？')")
add(" if(path==='plugin.relay'", """ if(group==='file'||group==='utils'&&!['openUrl','toast'].includes(op))return djFilesRPC(c,path,args);
 if(group==='theme')return djThemeRPC(c,path,args);
 if(['character','persona','preset','lorebook','chat'].includes(group))return djCatalog(c,path,args);
 if(['tool','mcp','decision','image','tts','network'].includes(group)||path==='utils.openUrl')return djAdvancedRPC(c,path,args);""")
swap("if(path==='generate')return frontGenerate(c,args);","if(path==='generate')return djGenerate(c,args);")
app=app[:app.index("async function frontGenerate(c,args)")] +app[app.index("async function frontRPC(c,path,args)"):]
swap('网页版暂不支持','当前尚不支持')
swap("if(to==='home')return;","if(to==='home'){djHomeSoon();return}")
swap("function persist(){\n revision++;","function persist(){\n revision++;if(djPort)return djQueueSave();")
swap("lib.api=draft;secrets=tempKeys.slice();","lib.api=draft;secrets=tempKeys.slice();if(lib.vault)djVaultStore().catch(e=>toast(e.message));")
swap("vectorSecret=key;lib.vector=cfg;","vectorSecret=key;lib.vector=cfg;if(lib.vault)djVaultStore().catch(e=>toast(e.message));")
swap("密钥仅在当前页面使用，重新打开后请重新填写","默认仅在运行期间保存密钥，可在「原生服务与密钥」开启钥匙串")
swap("渡界 3.2 · 设定和存档存入当前浏览器。","渡界 4.0 · 设定和存档保存在设备内。")
swap("聊天密钥与向量密钥只在页面内存中保留。","可选用 iOS 钥匙串保存密钥。")
swap('<div class="row"><span>前端渲染</span>',"""<div class="row"><span>iOS 服务</span>${btn('djServices','原生服务与密钥','link','','tune')}</div>
 <div class="row"><span>导入数据</span>${btn('djImport','从文件导入','link','','import')}</div>
 <div class="row"><span>前端渲染</span>""")
swap("e.target.id==='say'&&!e.isComposing", "e.target.id==='say'&&!e.shiftKey&&!e.isComposing")
swap("Promise.all([restore(),window.DJEjs?.ready]).finally(()=>{personaInit();","djInstall();Promise.all([djRestore(),window.DJEjs?.ready]).finally(()=>{djLaunchReady=true;rfRestorePlugins();personaInit();")
swap("const provider=p.provider||'openai',body=DJProvider.build(built.body,provider);", "djToolAttach(p,built.body);const provider=p.provider||'openai',body=DJProvider.build(built.body,provider);")
swap("const res=await DJProvider.request({provider:p.provider,stream:p.stream", "const res=await djChatRequest({provider:p.provider,stream:p.stream")
swap('rfReceiveDelta(job,p,full);interim()}});','rfReceiveDelta(job,p,full);interim()}},s,p.name);')
app=app[:app.index('function frontConfirm(c,title,detail)')]+read('permission.js')+'\n'+app[app.index('function frontRefresh(s,change='):]
app=app[:app.index("function frontMessages(s){")]+read("readCache.js")+'\n'+app[app.index("function frontPublicMessage(m){"):]
extensions=[]
for name in ['native','catalog','vector','theme','files','processors','services','tools','speech','storyFormats','storyBody','streamView','pluginFiles','pluginSurface','pluginMount','chat']:
 source=read(name+'.js')
 if 'function setupDJ' in source:
  start=source.index('function setupDJ')
  end=source.index('\n}',start)+2
  sdk=source[start:end];source=source[:start]+source[end:]
  add('  window.tavo = sdk;', '  ('+sdk+')(sdk,rpc,boot);')
 extensions.append(source)
add("function act(go,id,el){",'\n'.join(extensions))
app=app.replace('渡界','软饭馆').replace('软饭馆 4.0','软饭馆 1.0.2')
app=app.replace('<!--',r'\x3c!--').replace('</script',r'<\/script')
Path('build').mkdir(exist_ok=True)
Path('build/combined.js').write_text(app)
html=read('shell.html').replace("frame-src 'self' data: blob:;","frame-src 'self' data: blob:; worker-src blob:;")
html=html.replace('.compose input','.compose textarea').replace('</style>',"""#say{box-sizing:border-box;resize:none;min-height:46px;max-height:96px;line-height:1.45;font-size:16px}
.dj-import{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:20px 0}.dj-import .pill{justify-content:center}
#dialog input,#dialog textarea,#dialog select{font-size:16px}#dialog .stack select{max-width:100%}
</style>""",1)
html=html.replace('渡界','软饭馆').replace('</style>',read('chat.css')+'</style>',1)
for img in (web/'media').glob('*.webp'):
 html=html.replace('!!'+img.name+'!!',base64.b64encode(img.read_bytes()).decode('ascii'))
 shutil.copyfile(img,dest/img.name)
for img in Path('Dujie').glob('*.png'):shutil.copyfile(img,dest/img.name)
html=html.replace('/*#QUICKJS#*/',read('quickjs.js')).replace('/*#ENGINE#*/',app)
assert html.count('</script>')==2 and '/*#ENGINE#*/' not in html and '!!cast0.webp!!' not in html
assert all(x not in html for x in ['/workspace/','PRIVATE_STUB_','Payload/','app.bitbear','MOCK_TOKEN','dev.tavoai.conversation-enhancer'])
(dest/'Web/index.html').write_text(html,encoding='utf8')
(dest/'Info.plist').write_bytes(plistlib.dumps(info(),fmt=plistlib.FMT_BINARY))
print('Application resources ready',len(html.encode()),'bytes')

