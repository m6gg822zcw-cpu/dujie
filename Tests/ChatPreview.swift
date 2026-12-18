// Exercise the packaged offline chat in macOS WebKit and capture the actual page.
// swiftc -parse-as-library -swift-version 5 Tests/ChatPreview.swift -o build/preview
// build/preview build/Payload/Dujie.app/Web/index.html build/chat.png
import Cocoa
import WebKit

@main @MainActor final class ChatPreview: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    private let viewport = NSRect(x: 0, y: 0, width: 390, height: 780)
    private var window: NSWindow!
    private var web: WKWebView!
    private var started = false
    private var page: URL!
    private var output: URL!
    private var fixturePage: URL?

    static func main() {
        guard CommandLine.arguments.count == 3 else {
            print("Usage: preview Web/index.html chat.png")
            exit(2)
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + 44) {
            print("WebKit test exceeded its deadline")
            exit(1)
        }
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let runner = ChatPreview()
        runner.page = URL(fileURLWithPath: CommandLine.arguments[1]).standardizedFileURL
        runner.output = URL(fileURLWithPath: CommandLine.arguments[2]).standardizedFileURL
        runner.start()
        withExtendedLifetime(runner) { app.run() }
    }

    private func fail(_ reason: String) -> Never {
        print("Chat preview failed – \(reason.prefix(1100))")
        exit(1)
    }

    private func start() {
        guard FileManager.default.isReadableFile(atPath: page.path) else {
            fail("Missing file \(page.path)")
        }
        let filter = #"[{"trigger":{"url-filter":"^https?://.*"},"action":{"type":"block"}},{"trigger":{"url-filter":"^wss?://.*"},"action":{"type":"block"}}]"#
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "chat-preview-offline", encodedContentRuleList: filter
        ) { rules, error in
            guard let rules else { self.fail("Content rules: \(String(describing: error))") }
            self.openPage(rules)
        }
    }

    private func openPage(_ rules: WKContentRuleList) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let controller = config.userContentController
        controller.add(rules)
        controller.addScriptMessageHandler(self, contentWorld: .page, name: "dujie")
        let diagnostics = #"""
        (() => {
          const report = value => window.webkit.messageHandlers.dujie.postMessage({
            kind:'previewError',args:{value:String(value).slice(0,750)}
          });
          addEventListener('error', e => report('Line '+e.lineno+':'+e.colno+' '+e.message));
          addEventListener('unhandledrejection', e => report('Unhandled promise '+String(e.reason)));
        })();
        """#
        controller.addUserScript(WKUserScript(source: diagnostics, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: viewport, configuration: config)
        web.navigationDelegate = self
        window = NSWindow(contentRect: viewport, styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = web
        window.center()
        window.makeKeyAndOrderFront(nil)
        web.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        fail(error.localizedDescription)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        fail(error.localizedDescription)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        fail("Web content process terminated")
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.webView === web, message.frameInfo.isMainFrame,
              let data = message.body as? [String: Any], let kind = data["kind"] as? String else {
            replyHandler(nil, "Invalid frame")
            return
        }
        switch kind {
        case "load", "vaultRead":
            replyHandler("", nil)
        case "save", "pulse", "quiet":
            replyHandler(true, nil)
        case "home":
            replyHandler(true, nil)
            if !started {
                started = true
                DispatchQueue.main.async { self.exercise() }
            } else if let fixturePage, web.url?.lastPathComponent == fixturePage.lastPathComponent {
                self.fixturePage = nil
                DispatchQueue.main.async { self.exercisePlugin(fixturePage) }
            }
        case "previewError":
            let args = data["args"] as? [String: Any]
            replyHandler(true, nil)
            fail(args?["value"] as? String ?? "JavaScript error")
        default:
            replyHandler(nil, "Unavailable in offline test")
            fail("Unexpected native command \(kind)")
        }
    }

    private func exercise() {
        let program = #"""
        const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
        const one = selector => document.querySelector(selector);
        const all = selector => Array.from(document.querySelectorAll(selector));
        const check = (condition, name) => { if (!condition) throw Error(name) };
        const wait = async (test, name) => {
          for (let i=0; i<100; i++) { if (test()) return; await delay(45) }
          throw Error(name+' · '+(one('#scene')?.innerText || one('#toast')?.innerText || '').slice(0,260));
        };
        const peer = '#scene .rf-peer .rf-bubble', mine = '#scene .rf-mine .rf-bubble';
        const narration = '#scene .rf-narration';
        const visible = node => node && node.getBoundingClientRect().width > 0 && node.getBoundingClientRect().height > 0;
        const text = node => node.textContent.trim();
        try {
          await window.dujieReceive('action',{go:'start',id:''});
          await delay(180);
          if (one('#loading') && !one('#loading').hidden) await window.dujieReceive('action',{go:'skip',id:''});
          await wait(() => visible(one(peer)) && visible(one(narration)) && visible(one('#say')), 'Missing opening chat');
          const opening = text(one(peer));
          const openingNarration = text(one(narration));
          check(opening.includes('先别应'), 'First character line missing');
          check(openingNarration.includes('乌篷船'), 'Opening narration missing');
          check(!one(narration).closest('.rf-bubble'),'Narration inside speech bubble');
          const {color,visibility,opacity} = getComputedStyle(one(narration));
          check(visibility==='visible' && Number(opacity)>0 && color!=='rgba(0, 0, 0, 0)', 'Invisible narration');
          check(one('#rfFeed')?.contains(one(peer)) && one('#rfFeed').contains(one(narration)), 'Opening outside chat feed');
          const before = all(peer).length;
          const input = one('#say'), send = one('#scene [data-go="send"]');
          check(!one('#rfMode') && !one('#rfFeed .front-bar'), 'Unexpected manual mode or frontend controls');
          const question = '你也听到了吗？';
          input.value = '我走到船边，低声说：“'+question+'”';
          input.dispatchEvent(new Event('input',{bubbles:true}));
          check(visible(send) && !send.disabled, 'Send control unavailable');
          send.click();
          await wait(() => all(mine).some(row => text(row)===question) && all(peer).length>before,'Reply not received');
          const userLine = all(mine).find(row => text(row)===question);
          const action = userLine.closest('.userline')?.querySelector('.rf-narration');
          check(visible(action) && text(action).includes('我走到船边') && !text(action).includes(question),
                'User action and dialogue not separated');
          check(action.compareDocumentPosition(userLine) & Node.DOCUMENT_POSITION_FOLLOWING, 'Action order changed');
          check(!all(peer).some(row => text(row)==='到'), 'Unassigned sound was attributed to an actor');
          check(all(narration).some(row => text(row).includes('水底又应了一声「到」')), 'Lost quoted narration');
          await document.fonts.ready;
          await delay(480);
          const previous = all(peer).find(row => text(row)===opening);
          check(visible(previous) && all(narration).some(row => text(row)===openingNarration), 'Earlier turn disappeared');
          const theirs = previous.getBoundingClientRect(), ours = userLine?.getBoundingClientRect();
          check(visible(userLine) && ours.left>theirs.left && ours.right>theirs.right, 'Wrong bubble alignment');
          check(innerWidth===390 && innerHeight===780, 'Unexpected viewport '+innerWidth+' × '+innerHeight);
          for (const node of [document.documentElement, one('#scene'), one('#scene .script')]) {
            if (node) check(node.scrollWidth<=node.clientWidth+1, 'Horizontal overflow in '+(node.id||node.className||node.nodeName));
          }
          for (const node of all([peer,mine,narration].join(','))) {
            const box = node.getBoundingClientRect();
            check(box.left>=-1 && box.right<=innerWidth+1, 'Clipped chat line: '+text(node).slice(0,40));
          }
          return 'OK · '+all(peer).length+' character bubbles · '+all(mine).length+' user bubbles · '+all(narration).length+' narrations · '+color;
        } catch(e) { return 'ERROR '+String(e)+' '+String(e?.stack||'').slice(0,450) }
        """#
        web.callAsyncJavaScript(program, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .failure(let error):
                self.fail(String(describing: error as NSError))
            case .success(let value):
                guard let detail = value as? String, detail.hasPrefix("OK") else {
                    self.fail(String(describing: value))
                }
                print(detail)
                do { try self.openFixture() }
                catch { self.fail(error.localizedDescription) }
            }
        }
    }

    private func snapshot() {
        let config = WKSnapshotConfiguration()
        config.rect = web.bounds
        config.snapshotWidth = NSNumber(value: 780)
        config.afterScreenUpdates = true
        web.takeSnapshot(with: config) { image, error in
            guard let raw = image?.tiffRepresentation, let bitmap = NSBitmapImageRep(data: raw),
                  let png = bitmap.representation(using: .png, properties: [:]), png.count > 4096 else {
                self.fail("Empty snapshot: \(String(describing: error))")
            }
            do {
                try png.write(to: self.output, options: .atomic)
                print("WebKit PNG \(bitmap.pixelsWide) × \(bitmap.pixelsHigh)")
                exit(0)
            } catch {
                self.fail(error.localizedDescription)
            }
        }
    }

    // Inject the regression scenarios in a separate page outside the IPA.
    private func openFixture() throws {
        let source = URL(fileURLWithPath: "Tests/ChatFixture.js")
        let script = try String(contentsOf: source, encoding: .utf8)
        var html = try String(contentsOf: page, encoding: .utf8)
        let marker = "window.dujieReceive=(kind,p)=>{"
        guard let point = html.range(of: marker), !script.lowercased().contains("</script") else {
            fail("Cannot insert the WebKit plugin test")
        }
        html.insert(contentsOf: script + "\n", at: point.lowerBound)
        let copy = output.deletingLastPathComponent().appendingPathComponent("ChatFixture-\(UUID().uuidString).html")
        try html.write(to: copy, atomically: true, encoding: .utf8)
        fixturePage = copy
        web.loadFileURL(copy, allowingReadAccessTo: copy.deletingLastPathComponent())
    }

    private func exercisePlugin(_ copy: URL) {
        let program = #"""
        try {
          const plugin = await window.__runChatFixture();
          const preview = await window.__mixedChatPreview();
          return plugin+' · '+preview;
        }
        catch(e) { return 'ERROR '+String(e)+' '+String(e?.stack||'').slice(0,450) }
        """#
        web.callAsyncJavaScript(program, arguments: [:], in: nil, in: .page) { result in
            try? FileManager.default.removeItem(at: copy)
            switch result {
            case .failure(let error):
                self.fail(String(describing: error as NSError))
            case .success(let value):
                guard let detail = value as? String, detail.hasPrefix("OK") else {
                    self.fail(String(describing: value))
                }
                print(detail)
                self.snapshot()
            }
        }
    }
}
