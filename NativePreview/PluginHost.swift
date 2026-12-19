import SwiftUI
import WebKit
import UniformTypeIdentifiers

struct PluginLaunch: Identifiable {
    let id = UUID()
    let package: PluginPackage
    let action: PluginAction?
    let key: ChatKey?
}

#if PREVIEW_CAPTURE
@MainActor enum PluginProbe {
    static weak var web: WKWebView?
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
    case ready, notice(String), failed(String)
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
        let fragment=p.fragments.first(where:{$0.id==launch.action?.id})
            ?? p.fragments.first(where:{$0.mount.hasPrefix("/chat/")})
            ?? p.fragments.first
        self.fragment=fragment
        let allowed=CharacterSet.alphanumerics.union(CharacterSet(charactersIn:"-._~/"))
        let scripts=p.entries.compactMap { file -> String? in
            guard let path=file.addingPercentEncoding(withAllowedCharacters:allowed) else {return nil}
            return "<script src=\"\(root)\(path)\"></script>"
        }.joined(separator:"\n")
        let content:String
        if let src=fragment?.src,let data=p.files[src] {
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
        <style>body{margin:0;font-family:-apple-system;color:#332820;background:#faf8f4}</style>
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
        let host=context.coordinator
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically=false
        config.setURLSchemeHandler(host.scheme,forURLScheme:"springpkg")
        let content=config.userContentController
        content.add(host,name:"spring")
        do {
            let source=try host.bootstrap(app)
            content.addUserScript(WKUserScript(source:source,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        } catch {
            let description=error.localizedDescription
            DispatchQueue.main.async {host.report(.failed(description))}
            return WKWebView(frame:.zero,configuration:config)
        }
        let web=WKWebView(frame:.zero,configuration:config)
        web.navigationDelegate=host
        web.uiDelegate=host
        web.allowsLinkPreview=false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        #if PREVIEW_CAPTURE
        PluginProbe.web=web
        #endif
        web.load(URLRequest(url:host.scheme.page))
        return web
    }
    func updateUIView(_ web:WKWebView,context:Context) {}
    static func dismantleUIView(_ web:WKWebView,coordinator:Host) {
        coordinator.closed=true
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
        init(launch:PluginLaunch,report:@escaping (FrameEvent)->Void) {
            self.launch=launch
            self.report=report
            self.scheme=PackageScheme(launch)
            self.revision=PluginVault.shared.revision(launch.package.id)
            super.init()
        }
        var valid:Bool {
            let id=launch.package.id
            return !closed && revision != nil && vault.isEnabled(id) && vault.revision(id)==revision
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
                "manifest":p.manifest,"locale":"zh-CN","translations":p.translations,
                "settings":vault.values(p.id,key:"settings"),"storage":own,
                "permissions":Array(rights),"chat":["id":"studio"]
            ]
            if let fragment=scheme.fragment {seed["fragmentId"]=fragment.id}
            if let item=launch.action {seed["action"]=["kind":item.kind,"id":item.id]}
            if rights.contains("variable") {seed["variables"]=vault.values(p.id,key:"variables")}
            if let key=launch.key,app.worlds.indices.contains(key.world) {
                let archive=ChatArchive.shared
                let world=app.worlds[key.world]
                var chat=["id":"studio"]
                if !rights.isDisjoint(with:["message","chat","variable","file"]) {chat["id"]=key.id}
                if rights.contains("chat") {chat["name"]=world.name; chat["title"]=world.name; chat["place"]=world.place}
                seed["chat"]=chat
                if rights.contains("character") {
                    let index=archive.speaker(key)
                    if app.cast.indices.contains(index) {
                        let person=app.cast[index]
                        seed["character"]=["id":String(index),"name":person.name,"description":person.bio,"title":person.title]
                    }
                    seed["user"]=["id":"self","name":app.name,"description":app.persona]
                }
                if rights.contains("message"),let tape=archive.threads[key] {
                    var rows=[[String:Any]]()
                    let turns=tape.turns.suffix(80)
                    var total=0
                    for n in turns.indices.reversed() {
                        guard let body=turns[n]["content"],let role=turns[n]["role"],
                              role=="user" || role=="assistant" else {continue}
                        total+=body.utf8.count
                        if total>4*1024*1024 {break}
                        rows.append(["id":"\(key.id)-\(n)","role":role,"content":body,"text":body,"message":body,"hidden":false])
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
            guard op=="store",let key=data["key"] as? String,
                  ["storage","settings","variables"].contains(key),
                  var values=data["value"] as? [String:Any] else {return}
            let id=launch.package.id
            let grants=vault.grants(id)
            if key=="variables" && !grants.contains("variable") {return}
            if key=="storage" && !grants.contains("file") {
                guard !values.keys.contains(where:{$0.hasPrefix("__spring_file__:")}) else {return}
                for (k,v) in vault.values(id,key:key) where k.hasPrefix("__spring_file__:") {values[k]=v}
            }
            do {try vault.set(id,key:key,value:values)}
            catch {report(.notice("无法保存："+error.localizedDescription))}
        }

        func webView(_ webView:WKWebView, decidePolicyFor navigationAction:WKNavigationAction,
                     decisionHandler:@escaping (WKNavigationActionPolicy)->Void) {
            let target=navigationAction.request.url?.absoluteString.components(separatedBy:"#").first
            let permitted=valid && navigationAction.targetFrame?.isMainFrame==true && target==scheme.page.absoluteString
            decisionHandler(permitted ? .allow : .cancel)
        }
        func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) {
            guard valid else {return}
            let script="void window.__springRun()"
            webView.evaluateJavaScript(script) { [weak self] _,error in
                guard let self,self.valid else {return}
                if let error {self.report(.failed(error.localizedDescription))} else {self.report(.ready)}
            }
        }
        func webView(_ webView:WKWebView,didFail navigation:WKNavigation!,withError error:Error) {
            if valid {report(.failed(error.localizedDescription))}
        }
        func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) {
            if valid {report(.failed(error.localizedDescription))}
        }
        func webViewWebContentProcessDidTerminate(_ webView:WKWebView) {
            if valid {report(.failed("插件已停止运行，请重新加载。"))}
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
