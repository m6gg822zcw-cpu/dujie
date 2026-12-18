import UIKit
import SwiftUI
import WebKit
import AVFoundation
import Security

@main
@MainActor final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    private let controller = CrossingController()
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let w = UIWindow(frame: UIScreen.main.bounds)
        w.rootViewController = controller
        w.overrideUserInterfaceStyle = .light
        window = w
        w.makeKeyAndVisible()
        return true
    }
    func application(_ app:UIApplication, open url:URL, options:[UIApplication.OpenURLOptionsKey:Any] = [:]) -> Bool {
        guard url.isFileURL else {return false}
        controller.openDocument(url)
        return true
    }
    func applicationDidEnterBackground(_ application: UIApplication) {controller.saveBeforeSleep()}
}

private enum Vault {
    private static var query: [String:Any] {
        [kSecClass as String:kSecClassGenericPassword,
         kSecAttrService as String:(Bundle.main.bundleIdentifier ?? "app.dujie") + ".vault",
         kSecAttrAccount as String:"connections"]
    }
    static func read() -> String {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary,&result) == errSecSuccess, let data = result as? Data else {return ""}
        return String(decoding:data,as:UTF8.self)
    }
    static func set(_ value:String) -> Bool {
        if value.isEmpty {
            let status = SecItemDelete(query as CFDictionary)
            return status == errSecSuccess || status == errSecItemNotFound
        }
        let attrs = [kSecValueData as String:Data(value.utf8), kSecAttrAccessible as String:kSecAttrAccessibleWhenUnlockedThisDeviceOnly] as [String:Any]
        let status = SecItemUpdate(query as CFDictionary,attrs as CFDictionary)
        if status == errSecItemNotFound {
            return SecItemAdd(query.merging(attrs){_,new in new} as CFDictionary,nil) == errSecSuccess
        }
        return status == errSecSuccess
    }
}
@MainActor final class CrossingController: UIViewController, WKNavigationDelegate, WKScriptMessageHandlerWithReply, WKUIDelegate {
    private var web: WKWebView!
    private var home: UIHostingController<HomeView>?
    private var ready = false
    private var queued = [[String:Any]]()
    private lazy var synth = AVSpeechSynthesizer()
    private lazy var documents = DocumentHub(owner:self)
    private let ioQueue = DispatchQueue(label:"dujie.save")
    private let vaultQueue = DispatchQueue(label:"dujie.vault", qos: .userInitiated)
    private let exportQueue = DispatchQueue(label:"dujie.export", qos: .userInitiated)
    private lazy var snapshots = SnapshotStore(dataURL)
    private var sleeping: UIBackgroundTaskIdentifier = .invalid
    private lazy var network = NativeNetwork { [weak self] payload in self?.queuePacket(payload) }
    private var packets: [[String:Any]] = []
    private var packetFlushScheduled = false
    private var removeLobby: DispatchWorkItem?
    private var deadline: DispatchWorkItem?
    private let root = Bundle.main.resourceURL!.appendingPathComponent("Web",isDirectory:true)
    private var mainURL: URL { root.appendingPathComponent("index.html") }
    private var dataURL: URL {
        FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("dujie.json")
    }
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red:1,green:0.977,blue:0.94,alpha:1)
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"dujie")
        config.allowsInlineMediaPlayback = true
        config.websiteDataStore = .default()
        web = WKWebView(frame:.zero,configuration:config)
        web.isOpaque = true
        web.backgroundColor = view.backgroundColor
        web.scrollView.backgroundColor = view.backgroundColor
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.allowsBackForwardNavigationGestures = false
        web.navigationDelegate = self
        web.uiDelegate = self
        mount(web)
        reloadApp()
    }
    private func mount(_ v:UIView) {
        v.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(v)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([v.topAnchor.constraint(equalTo:safe.topAnchor),v.bottomAnchor.constraint(equalTo:safe.bottomAnchor),v.leadingAnchor.constraint(equalTo:safe.leadingAnchor),v.trailingAnchor.constraint(equalTo:safe.trailingAnchor)])
    }
    private func reloadApp() {
        ready = false
        network.cancelAll()
        packets.removeAll()
        display(HomeData())
        deadline?.cancel()
        let task = DispatchWorkItem { [weak self] in
            guard let self, !self.ready else {return}
            self.fail("界面载入时间过长，请重新载入。")
        }
        deadline = task
        DispatchQueue.main.asyncAfter(deadline:.now()+22,execute:task)
        web.loadFileURL(mainURL,allowingReadAccessTo:root)
    }
    private func display(_ model:HomeData) {
        removeLobby?.cancel()
        removeLobby = nil
        if let home, home.rootView.data == model {
            home.view.isHidden = false
            return
        }
        let content = HomeView(data:model) { [weak self] name,id in self?.command(name,id) }
        if let home {home.rootView = content; home.view.isHidden = false;return}
        let host = UIHostingController(rootView:content)
        addChild(host);mount(host.view);host.didMove(toParent:self);home = host
    }
    // Brief tool visits can reuse the existing view. During longer sessions,
    // release the hidden SwiftUI layout and all its keyboard/safe-area updates.
    private func hideLobby() {
        guard let host = home, !host.view.isHidden else { return }
        host.view.isHidden = true
        let task = DispatchWorkItem { [weak self, weak host] in
            guard let self, let host, self.home === host,
                  host.view.isHidden, host.presentedViewController == nil else { return }
            host.willMove(toParent:nil)
            host.view.removeFromSuperview()
            host.removeFromParent()
            self.home = nil
            self.removeLobby = nil
        }
        removeLobby = task
        DispatchQueue.main.asyncAfter(deadline:.now() + 1.5,execute:task)
    }
    private func command(_ name:String,_ id:String) {
        if name == "reload" {reloadApp();return}
        guard ready else {return}
        hideLobby()
        event("action",["go":name,"id":id])
    }
    func openDocument(_ url:URL) {
        documents.read(url:url) { [weak self] result in
            guard let self else {return}
            switch result {
            case .success(let rows): self.queued.append(contentsOf:rows);self.flush()
            case .failure(let e): self.alert(e.localizedDescription)
            }
        }
    }
    private func flush() {
        if ready && !queued.isEmpty {
            hideLobby()
            let items = queued;queued.removeAll()
            event("incoming",["items":items])
        }
    }
    func saveBeforeSleep() {
        guard ready else {return}
        finishSleep()
        sleeping = UIApplication.shared.beginBackgroundTask(withName:"保存当前旅程") { [weak self] in
            self?.finishSleep()
        }
        let task = sleeping
        web.callAsyncJavaScript("return await window.dujieReceive('sleep',{});",arguments:[:],in:nil,in:.page) { [weak self] _ in
            if self?.sleeping == task { self?.finishSleep() }
        }
    }
    private func finishSleep() {
        guard sleeping != .invalid else { return }
        let task = sleeping
        sleeping = .invalid
        UIApplication.shared.endBackgroundTask(task)
    }
    private func fail(_ reason:String) {
        deadline?.cancel()
        var data = HomeData()
        data.error = reason
        display(data)
    }
    private func alert(_ message:String) {
        let box = UIAlertController(title:"软饭馆",message:message,preferredStyle:.alert)
        box.addAction(UIAlertAction(title:"好",style:.default))
        (presentedViewController ?? self).present(box,animated:true)
    }
    private func event(_ name:String,_ data:[String:Any]) {
        web.callAsyncJavaScript("return await window.dujieReceive(kind, payload);",arguments:["kind":name,"payload":data],in:nil,in:.page,completionHandler:{ [weak self] result in
            if case .failure(_) = result, name == "action" { self?.fail("页面响应中断，请重新载入。") }
        })
    }
    // Keep header, body and completion packets in arrival order. Multiple
    // characters streaming together share a WebKit IPC call per short burst.
    private func queuePacket(_ packet: [String:Any]) {
        packets.append(packet)
        if packets.count >= 4 { flushPackets(); return }
        guard !packetFlushScheduled else { return }
        packetFlushScheduled = true
        DispatchQueue.main.asyncAfter(deadline:.now() + .milliseconds(12)) { [weak self] in
            self?.packetFlushScheduled = false
            self?.flushPackets()
        }
    }
    private func flushPackets() {
        guard !packets.isEmpty else { return }
        let batch = packets
        packets.removeAll()
        web.callAsyncJavaScript("for (const packet of batch) window.dujieReceive('net',packet);",
                                arguments:["batch":batch],in:nil,in:.page,completionHandler:nil)
    }
    func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        guard let frame = action.targetFrame,let url = action.request.url else {decisionHandler(.cancel);return}
        if frame.isMainFrame {
            decisionHandler(url.isFileURL && url.standardizedFileURL.path == mainURL.standardizedFileURL.path ? .allow:.cancel)
        } else {
            decisionHandler(["about:blank","about:srcdoc"].contains(url.absoluteString.components(separatedBy:"#")[0]) ? .allow:.cancel)
        }
    }
    func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) {
        if !ready && (error as NSError).code != NSURLErrorCancelled {fail(error.localizedDescription)}
    }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView) {reloadApp()}
    func webView(_ webView:WKWebView,runJavaScriptConfirmPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping(Bool)->Void) {
        guard frame.isMainFrame,presentedViewController == nil else {completionHandler(false);return}
        let a = UIAlertController(title:"软饭馆",message:message,preferredStyle:.alert)
        a.addAction(UIAlertAction(title:"取消",style:.cancel){_ in completionHandler(false)})
        a.addAction(UIAlertAction(title:"确定",style:.default){_ in completionHandler(true)})
        present(a,animated:true)
    }
    func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage,replyHandler:@escaping(Any?,String?)->Void) {
        guard message.webView === web,message.frameInfo.isMainFrame,
              let src = message.frameInfo.request.url,src.isFileURL,src.standardizedFileURL.path == mainURL.standardizedFileURL.path,
              let packet = message.body as? [String:Any],let kind = packet["kind"] as? String else {
            replyHandler(nil,"页面来源无效");return
        }
        let p = packet["args"] as? [String:Any] ?? [:]
        let value = p["value"] as? String ?? ""
        do {
            switch kind {
            case "home":
                ready = true;deadline?.cancel()
                display(HomeData(data:p));replyHandler(true,nil);flush()
            case "pick":
                documents.pick(multiple:p["multiple"] as? Bool == true,extensions:p["extensions"] as? [String] ?? []){ r in
                    switch r {
                    case .success(let items):replyHandler(items,nil)
                    case .failure(let e):
                        if (e as NSError).code == NSUserCancelledError {replyHandler([],nil)} else {replyHandler(nil,e.localizedDescription)}
                    }
                }
            case "export":
                let hub = documents
                exportQueue.async {
                    let bytes = (p["data"] as? String).flatMap { Data(base64Encoded:$0) }
                    DispatchQueue.main.async {
                        guard let bytes else {replyHandler(nil,"无效的文件");return}
                        hub.export(name:p["name"] as? String ?? "软饭馆导出",data:bytes,share:p["share"] as? Bool == true){r in
                            switch r {case .success(let ok):replyHandler(ok,nil);case .failure(let e):replyHandler(nil,e.localizedDescription)}
                        }
                    }
                }
            case "request":try network.start(p);replyHandler(true,nil)
            case "cancel":network.cancel(p["id"] as? String ?? "");replyHandler(true,nil)
            case "load", "save":
                let store = snapshots
                ioQueue.async {
                    do {
                        let result: Any
                        if kind == "load" {result = try store.load()}
                        else {try store.save(p);result = true}
                        DispatchQueue.main.async {replyHandler(result,nil)}
                    } catch {
                        let detail = error.localizedDescription
                        DispatchQueue.main.async {replyHandler(nil,detail)}
                    }
                }
            case "vaultRead":
                vaultQueue.async {
                    let result = Vault.read()
                    DispatchQueue.main.async {replyHandler(result,nil)}
                }
            case "vaultWrite":
                vaultQueue.async {
                    let result = Vault.set(value)
                    DispatchQueue.main.async {replyHandler(result,nil)}
                }
            case "open":
                guard let url = URL(string:value),url.scheme?.lowercased()=="https",url.host != nil else {replyHandler(false,nil);return}
                UIApplication.shared.open(url,options:[:]) { ok in replyHandler(ok,nil) }
            case "voices":
                replyHandler(AVSpeechSynthesisVoice.speechVoices().map{["name":$0.name,"language":$0.language,"id":$0.identifier]},nil)
            case "say":
                let utterance = AVSpeechUtterance(string:value)
                if let id = p["voice"] as? String,let voice = AVSpeechSynthesisVoice(identifier:id) {utterance.voice = voice}
                else {utterance.voice = AVSpeechSynthesisVoice(language:"zh-CN")}
                if p["queue"] as? Bool != true {synth.stopSpeaking(at:.immediate)}
                synth.speak(utterance);replyHandler(true,nil)
            case "quiet":synth.stopSpeaking(at:.immediate);replyHandler(true,nil)
            case "pulse":UIImpactFeedbackGenerator(style:.light).impactOccurred();replyHandler(true,nil)
            default:replyHandler(nil,"未知的原生操作")
            }
        } catch { replyHandler(nil,error.localizedDescription) }
    }
}
