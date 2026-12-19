import SwiftUI
import WebKit
import UniformTypeIdentifiers

struct PluginLaunch: Identifiable {
    let id = UUID()
    let package: PluginPackage
    let action: PluginAction?
    let key: ChatKey?
    var messageID:String? = nil
    var fragmentID:String? = nil
    var worker=false
    var input=""
}

#if PREVIEW_CAPTURE
@MainActor enum PluginProbe {
    static weak var web: WKWebView?
    static var ready=false
    static var failure=""
}
#endif

struct PluginWindow: View {
    let launch: PluginLaunch
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var app: Studio
    @ObservedObject private var vault = PluginVault.shared
    @State private var note = ""
    @State private var waiting = true
    @State private var failure = ""
    @State private var attempt = UUID()

    var body: some View {
        NavigationStack {
            ZStack {
                Color.paper.ignoresSafeArea()
                if !vault.isEnabled(launch.package.id) {
                    ContentUnavailableView("插件尚未启用", systemImage:"puzzlepiece.extension")
                } else if !failure.isEmpty {
                    ContentUnavailableView {
                        Label("无法打开插件",systemImage:"exclamationmark.triangle")
                    } description: {
                        Text(failure)
                    } actions: {
                        Button("重新加载") { waiting=true; attempt=UUID(); failure="" }
                    }
                } else {
                    PluginFrame(launch:launch,app:app) { event in
                        switch event {
                        case .height: break
                        case .ready: waiting=false
                        case .notice(let text): note=text
                        case .failed(let text): failure=text; waiting=false
                        }
                    }.id(attempt)
                    if waiting {ProgressView("正在打开插件").padding().background(.regularMaterial,in:RoundedRectangle(cornerRadius:16))}
                }
            }
            .navigationTitle(launch.package.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement:.confirmationAction) {Button("完成") {dismiss()} }
            }
            .overlay(alignment:.bottom) {
                if !note.isEmpty {
                    Text(note).font(.subheadline).lineLimit(5).padding(14)
                        .background(.regularMaterial,in:RoundedRectangle(cornerRadius:16)).padding()
                        .onTapGesture {note=""}
                }
            }
            .task(id:note) {
                guard !note.isEmpty else {return}
                try? await Task.sleep(nanoseconds:4_500_000_000)
                if !Task.isCancelled {note=""}
            }
        }.tint(Color.cinnabar)
    }
}

private enum FrameEvent {
    case ready, notice(String), failed(String), height(CGFloat)
}

// The scheme serves a single package from memory. Nothing here resolves paths
// against the device's file system, Documents folder, or other installations.
@MainActor private final class PackageScheme: NSObject, WKURLSchemeHandler {
    let base:String
    let page:URL
    let html:Data
    let package:PluginPackage
    let fragment:PluginFragment?

    init(_ launch:PluginLaunch) {
        let p=launch.package
        package=p
        let root="/plugins/"+p.id+"/"
        base=root
        let address=URL(string:"springpkg://local"+root+UUID().uuidString+".html")!
        page=address
        let selector=launch.fragmentID ?? launch.action?.id
        let fragment:PluginFragment? = launch.worker ? nil:(p.fragments.first(where:{$0.id==selector})
            ?? p.fragments.first(where:{$0.mount.hasPrefix("/chat/")})
            ?? p.fragments.first)
        self.fragment=fragment
        let allowed=CharacterSet.alphanumerics.union(CharacterSet(charactersIn:"-._~/"))
        let scripts=(launch.fragmentID == nil ? p.entries:[]).compactMap { file -> String? in
            guard let path=file.addingPercentEncoding(withAllowedCharacters:allowed) else {return nil}
            return "<script src=\"\(root)\(path)\"></script>"
        }.joined(separator:"\n")
        let content:String
        if launch.worker {content=""}
        else if let src=fragment?.src,let data=p.files[src] {
            content=String(decoding:data,as:UTF8.self)
        } else {
            content="""
            <main style="font:17px -apple-system;text-align:center;padding:25vh 24px 10px;color:#756355">
            <h3>此插件使用脚本动作</h3><p>插件没有独立面板，运行反馈将显示在这里。</p>
            <div id="spring-result"></div></main>
            """
        }
        let policy="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' springpkg:; style-src 'unsafe-inline' springpkg:; img-src data: blob: springpkg:; font-src data: springpkg:; media-src blob: data: springpkg:; connect-src springpkg:; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'"
        html=Data("""
        <!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="\(policy)">
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
        <style>body{margin:0;font-family:-apple-system;color:#332820;background:\(launch.fragmentID==nil ? "#faf8f4":"transparent")}</style>
        </head><body>\(scripts)
        \(content)
        </body></html>
        """.utf8)
        super.init()
    }

    func webView(_ webView:WKWebView,start task:WKURLSchemeTask) {
        guard let url=task.request.url,url.scheme=="springpkg",url.host=="local",
              url.path.hasPrefix(base) else {task.didFailWithError(URLError(.badURL));return}
        let key=String(url.path.dropFirst(base.count))
        let body:Data
        let mime:String
        if url==page {
            body=html
            mime="text/html"
        } else {
            guard let bytes=package.files[key] else {task.didFailWithError(URLError(.fileDoesNotExist));return}
            body=bytes
            switch url.pathExtension.lowercased() {
            case "js","mjs": mime="text/javascript"
            case "css": mime="text/css"
            case "html","htm": mime="text/html"
            case "json": mime="application/json"
            default: mime=UTType(filenameExtension:url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            }
        }
        task.didReceive(URLResponse(url:url,mimeType:mime,expectedContentLength:body.count,
                                    textEncodingName:mime.hasPrefix("text/") ? "utf-8":nil))
        task.didReceive(body)
        task.didFinish()
    }
    func webView(_ webView:WKWebView,stop task:WKURLSchemeTask) {}
}

@MainActor private struct PluginFrame: UIViewRepresentable {
    let launch:PluginLaunch
    let app:Studio
    let report:(FrameEvent)->Void
    func makeCoordinator()->Host {Host(launch:launch,report:report)}
    func makeUIView(context:Context)->WKWebView {
        makeWeb(context.coordinator)
    }
    func makeWeb(_ host:Host)->WKWebView {
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically=false
        config.setURLSchemeHandler(host.scheme,forURLScheme:"springpkg")
        let content=config.userContentController
        content.add(host,name:"spring")
        let rpc=PluginRPC(launch,app)
        host.rpc=rpc
        content.addScriptMessageHandler(rpc,contentWorld:.page,name:"springRPC")
        do {
            let source=try host.bootstrap(app)
            content.addUserScript(WKUserScript(source:source,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        } catch {
            let description=error.localizedDescription
            DispatchQueue.main.async {host.fail(description)}
            return WKWebView(frame:.zero,configuration:config)
        }
        let web=WKWebView(frame:.zero,configuration:config)
        web.navigationDelegate=host
        web.uiDelegate=host
        web.allowsLinkPreview=false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        #if PREVIEW_CAPTURE
        if !launch.worker && launch.fragmentID==nil {PluginProbe.web=web}
        #endif
        if launch.fragmentID != nil {
            web.isOpaque=false
            web.backgroundColor = .clear
            web.scrollView.backgroundColor = .clear
            web.scrollView.bounces=false
        }
        host.watch("插件页面加载", seconds:launch.worker ? 15:60)
        web.load(URLRequest(url:host.scheme.page))
        return web
    }
    func updateUIView(_ web:WKWebView,context:Context) {}
    static func dismantleUIView(_ web:WKWebView,coordinator:Host) {
        coordinator.closed=true
        coordinator.timeout?.cancel()
        coordinator.rpc?.stop()
        web.configuration.userContentController.removeScriptMessageHandler(forName:"springRPC",contentWorld:.page)
        web.navigationDelegate=nil
        web.uiDelegate=nil
        web.configuration.userContentController.removeScriptMessageHandler(forName:"spring")
        web.stopLoading()
    }

    @MainActor final class Host:NSObject,WKScriptMessageHandler,WKNavigationDelegate,WKUIDelegate {
        let launch:PluginLaunch
        let report:(FrameEvent)->Void
        let scheme:PackageScheme
        let revision:UUID?
        let vault=PluginVault.shared
        var closed=false
        var ready=false
        var failed=false
        var rpc:PluginRPC?
        var timeout:Task<Void,Never>?
        // A cold WebKit process can take longer than running the plugin itself.
        // Each stage gets a bounded deadline. Dismissing the view cancels both.
        func watch(_ stage:String,seconds:UInt64) {
            timeout?.cancel()
            timeout=Task { @MainActor [weak self] in
                do {try await Task.sleep(nanoseconds:seconds*1_000_000_000)}
                catch {return}
                guard !Task.isCancelled,let self,!self.ready else {return}
                self.fail(stage+"超时，请重新加载。")
            }
        }
        func fail(_ text:String) {
            guard !closed,!failed else {return}
            #if PREVIEW_CAPTURE
            if !launch.worker && launch.fragmentID==nil {PluginProbe.failure=text}
            #endif
            failed=true
            timeout?.cancel()
            rpc?.stop()
            report(.failed(text))
        }
        init(launch:PluginLaunch,report:@escaping (FrameEvent)->Void) {
            self.launch=launch
            self.report=report
            self.scheme=PackageScheme(launch)
            self.revision=PluginVault.shared.revision(launch.package.id)
            super.init()
        }
        var valid:Bool {
            let id=launch.package.id
            return !closed && !failed && revision != nil && vault.isEnabled(id) && vault.revision(id)==revision
        }

        func bootstrap(_ app:Studio)throws -> String {
            let p=launch.package
            guard valid, vault.packages.first(where:{$0.id==p.id})?.raw==p.raw else {
                throw ModelProblem("插件已更新或停用，请返回插件列表重新打开。")
            }
            let rights=vault.grants(p.id)
            var own=vault.values(p.id,key:"storage")
            if !rights.contains("file") {own=own.filter{!$0.key.hasPrefix("__spring_file__:")}}
            var seed:[String:Any]=[
                "id":p.id,"name":p.name,"version":p.version,"appVersion":"2.0.0",
                "rpc":true,"inline":launch.fragmentID != nil,"input":rights.contains("input") ? launch.input:"",
                "manifest":p.manifest,"locale":"zh-CN","translations":p.translations,
                "settings":vault.values(p.id,key:"settings"),"storage":own,
                "permissions":Array(rights),"chat":["id":"studio"]
            ]
            if let fragment=scheme.fragment {seed["fragmentId"]=fragment.id}
            var action=[String:String]()
            if let item=launch.action {action=["kind":item.kind,"id":item.id]}
            if let mid=launch.messageID {action["messageId"]=mid}
            seed["action"]=action
            if rights.contains("variable") {seed["variables"]=vault.values(p.id,key:"variables")}
            if let key=launch.key,app.worlds.indices.contains(key.world) {
                let archive=ChatArchive.shared
                let world=app.worlds[key.world]
                var chat:[String:Any]=["id":"studio"]
                if !rights.isDisjoint(with:["message","chat","variable","file","input","generate"]) {chat["id"]=key.id}
                if rights.contains("chat") {chat["name"]=world.name; chat["title"]=world.name; chat["place"]=world.place}
                if rights.contains("preset") {
                    seed["presets"]=Compendium.presets(room:key.room)
                    if let selected=Compendium.currentPreset(room:key.room) {chat["preset"]=selected}
                }
                for category in ["lorebook","regex"] where rights.contains(category) {
                    let source=category=="lorebook" ? ArchiveStore.shared.lore:ArchiveStore.shared.scripts
                    seed[category]=source.filter{$0.active && ($0.world == -1 || $0.world==key.world)}.map {
                        ["id":$0.id.uuidString,"name":$0.title,"content":$0.body,"replacement":$0.replacement]
                    }
                }
                seed["chat"]=chat
                if rights.contains("character") {
                    let index=archive.speaker(key)
                    if app.cast.indices.contains(index) {
                        let person=app.cast[index]
                        seed["character"]=["id":String(index),"name":person.name,"description":person.bio,"title":person.title]
                    }
                    let plan=JourneyBook.shared.plan(key)
                    seed["user"]=["id":"self","name":plan?.name ?? app.name,"description":plan?.persona ?? app.persona]
                }
                if rights.contains("message"),let tape=archive.threads[key] {
                    var rows=[[String:Any]]()
                    var turns=Array(tape.turns.suffix(80))
                    if let mid=launch.messageID,let selected=tape.turns.last(where:{$0["id"]==mid}) {
                        if launch.fragmentID != nil {turns=[selected]}
                        else if !turns.contains(where:{$0["id"]==mid}) {turns.append(selected)}
                    }
                    var total=0
                    for n in turns.indices.reversed() {
                        guard let body=turns[n]["content"],let role=turns[n]["role"],
                              role=="user" || role=="assistant" else {continue}
                        total+=body.utf8.count
                        if total>4*1024*1024 {break}
                        rows.append(["id":turns[n]["id"] ?? "\(key.id)-\(n)","role":role,"content":body,"text":body,"message":body,"hidden":false])
                    }
                    if tape.turns.isEmpty {
                        let body=tape.pieces.filter{$0.speaker >= -1}.map(\.text).joined(separator:"\n")
                        if !body.isEmpty {rows.append(["id":"\(key.id)-0","role":"assistant","content":body,"text":body,"hidden":false])}
                    }
                    seed["messages"]=Array(rows.reversed())
                }
            }
            let data=try JSONSerialization.data(withJSONObject:seed)
            let encoded=try JSONSerialization.data(withJSONObject:[String(decoding:data,as:UTF8.self)])
            return "window.__spring=JSON.parse("+String(decoding:encoded,as:UTF8.self)+"[0]);\n"+PluginBridge.script
        }


        func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage) {
            guard valid,message.frameInfo.isMainFrame,message.name=="spring",
                  let data=message.body as? [String:Any],let op=data["op"] as? String else {return}
            if op=="toast",let text=data["text"] as? String {
                report(.notice(String(text.prefix(500))))
                return
            }
            if op=="height",launch.fragmentID != nil,let h=data["value"] as? Double,h.isFinite {
                report(.height(CGFloat(min(500,max(1,h)))))
            }
        }

        func webView(_ webView:WKWebView, decidePolicyFor navigationAction:WKNavigationAction,
                     decisionHandler:@escaping (WKNavigationActionPolicy)->Void) {
            let target=navigationAction.request.url?.absoluteString.components(separatedBy:"#").first
            let permitted=valid && navigationAction.targetFrame?.isMainFrame==true && target==scheme.page.absoluteString
            decisionHandler(permitted ? .allow : .cancel)
        }
        func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) {
            guard valid else {return}
            watch("插件入口执行",seconds:launch.worker ? 15:45)
            webView.callAsyncJavaScript("await window.__springRun();return true;",arguments:[:],in:nil,in:.page) { [weak self] result in
                guard let self,self.valid else {return}
                switch result {
                case .success:
                    self.timeout?.cancel()
                    self.ready=true
                    #if PREVIEW_CAPTURE
                    if PluginProbe.web === webView {PluginProbe.ready=true}
                    #endif
                    self.report(.ready)
                case .failure(let error):self.fail(error.localizedDescription)
                }
            }
        }
        func webView(_ webView:WKWebView,didFail navigation:WKNavigation!,withError error:Error) {
            if valid {fail(error.localizedDescription)}
        }
        func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) {
            if valid {fail(error.localizedDescription)}
        }
        func webViewWebContentProcessDidTerminate(_ webView:WKWebView) {
            if valid {fail("插件已停止运行，请重新加载。")}
        }

        private func dialog(_ web:WKWebView,_ text:String,input:String?,cancel:Bool,finish:@escaping (String?)->Void) {
            guard valid,var top=web.window?.rootViewController else {finish(nil);return}
            while let child=top.presentedViewController {top=child}
            guard !(top is UIAlertController),!top.isBeingDismissed else {finish(nil);return}
            let alert=UIAlertController(title:"插件 · "+launch.package.name,message:String(text.prefix(1000)),preferredStyle:.alert)
            if let input {alert.addTextField{$0.text=input}}
            if cancel {alert.addAction(UIAlertAction(title:"取消",style:.cancel){_ in finish(nil)})}
            alert.addAction(UIAlertAction(title:"确定",style:.default){[weak alert] _ in finish(alert?.textFields?.first?.text ?? "")})
            top.present(alert,animated:true)
        }
        func webView(_ webView:WKWebView,runJavaScriptAlertPanelWithMessage message:String,
                     initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping ()->Void) {
            dialog(webView,message,input:nil,cancel:false){_ in completionHandler()}
        }
        func webView(_ webView:WKWebView,runJavaScriptConfirmPanelWithMessage message:String,
                     initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping (Bool)->Void) {
            dialog(webView,message,input:nil,cancel:true){completionHandler($0 != nil)}
        }
        func webView(_ webView:WKWebView,runJavaScriptTextInputPanelWithPrompt prompt:String,defaultText:String?,
                     initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping (String?)->Void) {
            dialog(webView,prompt,input:defaultText ?? "",cancel:true,finish:completionHandler)
        }
    }
}

struct ChatPluginButton: View {
    let key:ChatKey
    @ObservedObject private var vault=PluginVault.shared
    @State private var launch:PluginLaunch?
    private var enabled:[PluginPackage] {vault.packages.filter{vault.isEnabled($0.id)}}
    private var icon:some View {
        Image(systemName:"puzzlepiece.extension").font(.system(size:17,weight:.medium))
            .frame(width:39,height:39).background(.thinMaterial,in:Circle())
            .overlay(Circle().stroke(.white.opacity(0.16),lineWidth:0.6))
    }
    private func actions(_ package:PluginPackage)->[PluginAction] {
        var ids=Set<String>()
        return package.actions.filter {ids.insert($0.id).inserted}
    }
    private func open(_ p:PluginPackage,_ a:PluginAction?) {
        launch=PluginLaunch(package:p,action:a,key:key)
    }
    var body:some View {
        Group {
            if let p=enabled.first,enabled.count==1,actions(p).count<=1 {
                Button {open(p,actions(p).first)} label:{icon}.accessibilityLabel("打开"+p.name)
            } else if !enabled.isEmpty {
                Menu {
                    ForEach(enabled,id:\.id) { p in
                        let items=actions(p)
                        if items.count<=1 {
                            Button(p.name) {open(p,items.first)}
                        } else {
                            Section(p.name) {
                                ForEach(items) { a in Button(a.label){open(p,a)} }
                            }
                        }
                    }
                } label:{icon}.accessibilityLabel("插件")
            }
        }.fullScreenCover(item:$launch) { item in PluginWindow(launch:item).preferredColorScheme(.light) }
    }
}

// Each mount is tied to the persisted turn, including a turn ending in narration.
// Never instantiate inline WebKit views for offscreen or streaming fragments.
struct PluginMessageRow:View {
    let key:ChatKey
    let piece:DialoguePiece
    @ObservedObject private var vault=PluginVault.shared
    @EnvironmentObject private var app:Studio
    @State private var selected:PluginLaunch?

    private var available:[PluginPackage] {
        vault.packages.filter { p in
            vault.isEnabled(p.id) && vault.control(p.id,"inline")=="yes" && vault.grants(p.id).contains("message")
        }
    }
    private func mounts(_ p:PluginPackage,_ role:String)->[PluginFragment] {
        p.fragments.filter { fragment in
            guard fragment.mount.hasPrefix("/messages/") else {return false}
            let query=URLComponents(string:fragment.mount)?.queryItems
            switch query?.first(where:{$0.name=="role"})?.value {
            case "character","assistant":return role=="assistant"
            case "user":return role=="user"
            default:return true
            }
        }
    }
    private func inlineView(_ package:PluginPackage, _ fragment:PluginFragment, _ mid:String) -> some View {
        let launch = PluginLaunch(package:package,action:nil,key:key,messageID:mid,fragmentID:fragment.id)
        let revision = vault.revision(package.id)?.uuidString ?? ""
        let identity = [mid, package.id, fragment.id, revision]
        return InlinePlugin(launch:launch).id(identity)
    }

    @ViewBuilder
    private func controls(_ package:PluginPackage, _ role:String, _ mid:String) -> some View {
        ForEach(mounts(package,role)) { fragment in
            inlineView(package,fragment,mid)
        }
        if role=="assistant" {
            let actions = package.actions.filter { $0.kind=="lastMessageActions" }
            ForEach(actions) { item in
                Button {
                    selected=PluginLaunch(package:package,action:item,key:key,messageID:mid)
                } label:{
                    Text(item.label).font(.footnote).padding(.horizontal,12).padding(.vertical,6)
                        .background(.ultraThinMaterial,in:Capsule())
                }.buttonStyle(.plain)
            }
        }
    }

    var body:some View {
        let packages=available
        if !packages.isEmpty,let mid=piece.turnID,
           let row=ChatArchive.shared.threads[key]?.turns.last(where:{$0["id"]==mid}),let role=row["role"] {
            VStack(spacing:1) {
                ForEach(packages,id:\.id) { package in
                    controls(package,role,mid)
                }
            }.fullScreenCover(item:$selected) { launch in PluginWindow(launch:launch).environmentObject(app) }
        }
    }
}

private struct InlinePlugin:View {
    let launch:PluginLaunch
    @EnvironmentObject private var app:Studio
    @State private var mounted=false
    @State private var height:CGFloat=1
    @State private var error=""
    var body:some View {
        Group {
            if !error.isEmpty {
                Button("重新加载 "+launch.package.name){error=""}.font(.footnote).accessibilityHint(error)
            } else if mounted {
                PluginFrame(launch:launch,app:app){ event in
                    switch event {
                    case .height(let h): if abs(height-h)>0.5 {height=h}
                    case .notice(let text):app.notice(text)
                    case .failed(let text):error=text
                    case .ready:break
                    }
                }.frame(height:height)
            } else {Color.clear.frame(height:height)}
        }.task {
            try? await Task.sleep(nanoseconds:180_000_000)
            if !Task.isCancelled {mounted=true}
        }.onDisappear {mounted=false}
    }
}

// A turn owns each worker from input preprocessing through the final callback.
// Running in another chat cannot overwrite this worker's selected message.
@MainActor enum PluginFlow {
    private static var active=[ChatKey:[Worker]]()
    @MainActor private final class Worker {
        let host:PluginFrame.Host
        let web:WKWebView
        let grants:Set<String>
        var id:String {host.launch.package.id}
        var valid:Bool {
            host.valid && host.vault.control(id,"events")=="yes" && grants==host.vault.grants(id)
        }
        init(_ package:PluginPackage,_ key:ChatKey,_ app:Studio,_ text:String) {
            grants=PluginVault.shared.grants(package.id)
            let launch=PluginLaunch(package:package,action:nil,key:key,worker:true,input:text)
            let frame=PluginFrame(launch:launch,app:app){ event in
                switch event {
                case .notice(let text),.failed(let text):app.notice(package.name+" · "+text)
                default:break
                }
            }
            let coordinator=frame.makeCoordinator()
            host=coordinator
            web=frame.makeWeb(coordinator)
        }
        func close() {
            if !host.closed {PluginFrame.dismantleUIView(web,coordinator:host)}
        }
        func call(_ kind:String,_ payload:[String:Any],until limit:TimeInterval) async -> [String:Any]? {
            func available()->Bool {valid && !Task.isCancelled && ProcessInfo.processInfo.systemUptime<limit}
            while available() && !host.ready {try? await Task.sleep(nanoseconds:20_000_000)}
            guard available() && host.ready else {close();return nil}
            var done=false
            var response:[String:Any]?
            web.callAsyncJavaScript("return await window.__springEvent(kind,payload);",
                                    arguments:["kind":kind,"payload":payload],in:nil,in:.page){ result in
                if case .success(let value)=result {response=value as? [String:Any]}
                done=true
            }
            while !done && available() {try? await Task.sleep(nanoseconds:20_000_000)}
            guard available(),done else {close();return nil}
            return response
        }
    }
    static func prepare(app:Studio,key:ChatKey,input:String) async -> (text:String,context:[[String:String]]) {
        let vault=PluginVault.shared
        await vault.load()
        for old in active.removeValue(forKey:key) ?? [] {old.close()}
        var text=input
        var context=[[String:String]]()
        let deadline=ProcessInfo.processInfo.systemUptime+6
        let packages=vault.packages.filter {vault.isEnabled($0.id) && vault.control($0.id,"events")=="yes" && !$0.entries.isEmpty}
        guard !packages.isEmpty else {return (input,[])}
        let user=ChatArchive.shared.threads[key]?.turns.last
        for p in packages {
            guard !Task.isCancelled,ProcessInfo.processInfo.systemUptime<deadline else {break}
            let worker=Worker(p,key,app,text)
            active[key,default:[]].append(worker)
            if worker.grants.contains("input"),
               let result=await worker.call("input:beforeSend",["text":text],until:deadline),
               let filtered=result["text"] as? String,filtered.utf8.count<=512*1024 {
                text=filtered
            }
            if worker.grants.contains("message"),let user,user["role"]=="user",let mid=user["id"] {
                _=await worker.call("message:added",["messageId":mid,"role":"user","text":text,"content":text],until:deadline)
            }
            let expose=worker.grants.contains("input") || worker.grants.contains("message")
            if let result=await worker.call("generation:prepare",["text":expose ? text:""],until:deadline),
               worker.grants.contains("generate"),let rows=result["context"] as? [[String:String]] {
                for row in rows where context.count<64 {
                    guard let value=row["content"],value.utf8.count<=128*1024,["system","assistant","user"].contains(row["role"] ?? "") else {continue}
                    context.append(row)
                }
            }
            if !worker.valid && !Task.isCancelled {app.notice(p.name+" 的自动处理未完成，已跳过。")}
        }
        return (text,context)
    }
    static func finish(app:Studio,key:ChatKey,event:String,content:String) async {
        guard let workers=active.removeValue(forKey:key) else {return}
        let turn=ChatArchive.shared.threads[key]?.turns.last
        let deadline=ProcessInfo.processInfo.systemUptime+(event=="success" ? 155:5)
        for worker in workers {
            defer {worker.close()}
            guard worker.valid else {continue}
            var data=[String:Any]()
            if worker.grants.contains("message") {
                data=["content":content,"text":content,"role":"assistant"]
                if event=="success",let mid=turn?["id"],turn?["role"]=="assistant" {
                    data["messageId"]=mid
                    _=await worker.call("message:added",data,until:deadline)
                }
            }
            _=await worker.call("generation:"+event,data,until:deadline)
            _=await worker.call("chat:closed",[:],until:deadline)
        }
    }
}
