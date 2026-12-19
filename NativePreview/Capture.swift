#if PREVIEW_CAPTURE
import Foundation
import SwiftUI
import UIKit
import UniformTypeIdentifiers
import WebKit

// Only defined for the simulator QA target. No capture code is linked in the
// device preview. All files use that target's own disposable app container.
@MainActor
private enum NativeDemoCapture {
    static var started = false

    static func pause(_ millis: Int) async {
        try? await Task.sleep(nanoseconds: UInt64(millis) * 1_000_000)
    }

    static func visibleWindow() -> UIWindow? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        for scene in scenes where scene.activationState == .foregroundActive {
            if let window = scene.windows.first(where: {
                $0.isKeyWindow && !$0.isHidden && $0.bounds.width > 0 && $0.bounds.height > 0
            }) { return window }
        }
        return nil
    }

    static func save(_ stem: String, in destination: URL, settle: Int = 900) async throws {
        try (stem + "\n").write(to: destination.appendingPathComponent("capture-progress.txt"),
                                   atomically: true, encoding: .utf8)
        await pause(settle)
        for attempt in 0..<14 {
            if let window = visibleWindow() {
                let frame: Data? = autoreleasepool {
                    window.layoutIfNeeded()
                    let format = UIGraphicsImageRendererFormat()
                    format.scale = 2
                    format.opaque = true
                    let bounds = window.bounds
                    let renderer = UIGraphicsImageRenderer(bounds: bounds, format: format)
                    let shot = renderer.image { context in
                        UIColor.systemBackground.setFill()
                        context.fill(bounds)
                        if !window.drawHierarchy(in: bounds, afterScreenUpdates: true) {
                            window.layer.render(in: context.cgContext)
                        }
                    }
                    return shot.jpegData(compressionQuality: 0.95)
                }
                if let frame = frame, frame.count > 9_000 {
                    try frame.write(to: destination.appendingPathComponent(stem + ".jpg"), options: .atomic)
                    return
                }
            }
            if attempt < 13 { await pause(300) }
        }
        throw NSError(domain: "NativePreview", code: 1, userInfo: [
            NSLocalizedDescriptionKey: "No usable foreground frame at " + stem
        ])
    }

    static func navigate(_ app: Studio, at tab: Int, route: Route?) {
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            app.paths[tab] = route.map { [$0] } ?? []
            app.tab = tab
        }
    }

    static func waitForInput(_ desk:ImportDesk) async throws {
        for _ in 0..<250 {
            if !desk.loading {return}
            await pause(60)
        }
        throw ModelProblem("文件读取超时")
    }

    static func checkImport(_ app:Studio,destination:URL) async throws {
        let desk=ImportDesk.shared
        let file=URL.documentsDirectory.appendingPathComponent("渡口·夜航_测试.json")
        let broken=URL.documentsDirectory.appendingPathComponent("残缺预设.json")
        defer {
            try? FileManager.default.removeItem(at:file)
            try? FileManager.default.removeItem(at:broken)
            desk.reset()
        }

        // Synthetic contents only, matching the size and order table of a large export.
        var prompts=[[String:Any]]()
        var order=[[String:Any]]()
        let headers=["叙事基调","人物视角","世界线索","对白与动作"]
        let samples=["水声与月色贯穿渡口的夜。", "人物只知道亲历和听人说起的事。","灯笼每晃动一次，水面就多出一圈涟漪。","动作单独成行，人物对白保留各自语气。"]
        for i in 0..<100 {
            let label=i<4 ? headers[i] : "夜航 \(i+1)"
            let body=i<92 ? samples[i % 4] : ""
            prompts.append(["identifier":"p\(i)","name":label,"marker":i>=92,"content":body,"role":"system"])
            order.append(["identifier":"p\(i)","enabled":i<90])
        }
        let group:[String:Any]=["character_id":100001,"order":order]
        let payload:[String:Any]=["prompts":prompts,"prompt_order":[group]]
        var data=try JSONSerialization.data(withJSONObject:payload)
        let padding=262533-data.count
        guard padding>0 else {throw ModelProblem("样本超出目标大小")}
        prompts[91]["content"]=samples[3]+String(repeating:"潮",count:padding/3)+String(repeating:"a",count:padding%3)
        data=try JSONSerialization.data(withJSONObject:["prompts":prompts,"prompt_order":[group]] as [String:Any])
        guard data.count==262533 else {throw ModelProblem("样本长度不符")}
        try data.write(to:file,options:.atomic)
        try Data("{".utf8).write(to:broken)
        await desk.refreshFolder()
        guard desk.localFiles.contains(where:{$0.lastPathComponent==file.lastPathComponent}) else {throw ModelProblem("本机文件枚举失败")}
        desk.receive(broken,app:app)
        try await waitForInput(desk)
        guard !desk.error.isEmpty,desk.current==nil else {throw ModelProblem("损坏 JSON 未正确报告")}
        let shelf=ArchiveStore.shared
        let before=shelf.prompts
        let receiver=SpringDocumentPicker.Receiver { url in
            if let url {desk.receive(url,app:app)}
        }
        let picker=UIDocumentPickerViewController(forOpeningContentTypes:[.data],asCopy:true)
        receiver.documentPicker(picker,didPickDocumentsAt:[file])
        try await waitForInput(desk)
        guard let batch=desk.current,desk.error.isEmpty,batch.kind=="预设",batch.items.count==92,
              batch.markers==8,batch.items.filter({$0.active}).count==90,shelf.prompts.count==before.count else {
            throw ModelProblem("预览读取失败 "+desk.error)
        }
        try await save("importreview",in:destination)
        desk.append(app)
        guard shelf.prompts.count==before.count+92,shelf.prompts.suffix(92).filter({$0.active}).count==90,
              shelf.prompts.last?.body.utf8.count==samples[3].utf8.count+padding else {throw ModelProblem("追加导入失败")}
        try await save("importresult",in:destination,settle:2350)
        navigate(app,at:3,route:.materials)
        try await save("materials",in:destination,settle:950)
        let ids=Set(shelf.prompts.suffix(92).map(\.id))
        desk.receive(file,app:app)
        try await waitForInput(desk)
        desk.append(app)
        guard shelf.prompts.count==before.count+92,desk.saved.contains("已导入过") else {throw ModelProblem("重复导入未拦截")}
        try shelf.discard(.preset,ids:ids,name:"演示预设")
        guard let bin=shelf.deleted.first,bin.items.count==92,shelf.prompts.count==before.count else {throw ModelProblem("整组删除失败")}
        try shelf.finishRemoval(bin.id,purge:false)
        guard Set(shelf.prompts.suffix(92).map(\.id))==ids else {throw ModelProblem("恢复改变了条目 ID")}
        try shelf.discard(.preset,ids:ids,name:"演示预设")
        guard let last=shelf.deleted.first else {throw ModelProblem("最近删除为空")}
        try shelf.finishRemoval(last.id,purge:true)
        guard !shelf.deleted.contains(where:{$0.id==last.id}) else {throw ModelProblem("彻底删除失败")}
        try LocalImports.discard(file)
        guard let trashed=LocalImports.files().first(where:{$0.lastPathComponent==file.lastPathComponent}) else {throw ModelProblem("本机文件删除失败")}
        try LocalImports.finish(trashed,purge:false)
        guard try Data(contentsOf:file)==data else {throw ModelProblem("本机文件恢复不完整")}
        Compendium.selectWorldPreset("",world:desk.target)
        shelf.replace(.preset,before)
        desk.paste("雨落城南。",app:app)
        try await waitForInput(desk)
        guard desk.current?.kind=="世界" else {throw ModelProblem("正文粘贴失败")}
        desk.external(file,app:app)
        try await waitForInput(desk)
        guard desk.current?.items.count==92 else {throw ModelProblem("文件打开失败")}
        try ImportZip.check()
    }

    static func waitForPanel() async throws {
        // The sidebar action must open the panel on its own. Then exercise the
        // other registered action and the real form button inside the WebView.
        let probe = #"""
        (() => {
            const panel = document.getElementById('ready-panel');
            if (!panel) return '未加载面板';
            if (panel.dataset.probe) return panel.dataset.probe;
            const visible = () => !panel.hidden && panel.offsetWidth > 0 && panel.offsetHeight > 0;
            if (!visible()) return '侧栏动作未打开面板';
            if (getComputedStyle(panel).borderRadius !== '20px') return '面板样式未加载';
            panel.dataset.probe = '等待输入栏动作';
            panel.hidden = true;
            window.tavo.plugin.emit('inputActions:studio').then(() => {
                if (!visible()) throw new Error('输入栏动作未打开面板');
                panel.querySelector('button[type="submit"]').click();
                panel.dataset.probe = panel.querySelector('#note-status').textContent.startsWith('已落印')
                    ? 'OK' : '未响应落印按钮';
            }).catch(e => { panel.dataset.probe = String(e); });
            return panel.dataset.probe;
        })()
        """#
        var pending = false
        var status = "插件窗口未就绪"
        // Keep a bounded wait even if WebKit never invokes the completion.
        let deadline=ProcessInfo.processInfo.systemUptime+125
        while ProcessInfo.processInfo.systemUptime<deadline {
            if !PluginProbe.failure.isEmpty {throw ModelProblem("插件启动失败 · "+PluginProbe.failure)}
            if status == "OK" { return }
            if let web=PluginProbe.web,!PluginProbe.ready {
                status=web.window==nil ? "窗口未挂载":(web.isLoading ? "页面仍在加载":"入口动作尚未完成")
            }
            if !pending,PluginProbe.ready,let web=PluginProbe.web,web.window != nil,!web.isLoading {
                pending = true
                web.evaluateJavaScript(probe) { value, error in
                    status = (value as? String) ?? error?.localizedDescription ?? "面板检查未返回结果"
                    pending = false
                }
            }
            await pause(150)
        }
        throw ModelProblem("插件交互检查超时 · " + status)
    }

    static func checkPlugins(_ app: Studio, destination: URL) async throws {
        try PluginPackage.check()
        let desk = ImportDesk.shared
        let vault = PluginVault.shared
        let id = "app.spring.sample"
        let file = URL.documentsDirectory.appendingPathComponent("渡口随行笺.tpg")
        await vault.load()
        if vault.revision(id) != nil { try vault.remove(id) }
        defer {
            if vault.revision(id) != nil { try? vault.remove(id) }
            try? FileManager.default.removeItem(at: file)
            desk.reset()
        }
        try PluginFixtures.panel.write(to: file, options: .atomic)
        await desk.refreshFolder()
        guard desk.localFiles.contains(where: { $0.lastPathComponent == file.lastPathComponent }) else {
            throw ModelProblem("本机文件列表缺少 TPG 插件")
        }
        desk.receive(file, app: app)
        try await waitForInput(desk)
        guard let p = desk.current?.plugin, p.id == id, desk.error.isEmpty,
              vault.revision(id) == nil else {
            throw ModelProblem("插件包预览失败 · " + desk.error)
        }
        navigate(app, at: 3, route: .imports)
        try await save("pluginreview", in: destination)
        await desk.install(app)
        guard desk.installedID == id, let revision = vault.revision(id), !vault.isEnabled(id),
              vault.grants(id).isEmpty, desk.error.isEmpty else {
            throw ModelProblem("插件未正确安装或初始授权错误 · " + desk.error)
        }
        try vault.enable(id, true)
        guard (try? vault.allow(id, permission: "file", granted: true)) == nil else {
            throw ModelProblem("插件获得了未声明的权限")
        }
        try vault.allow(id, permission: "message", granted: true)
        try vault.allow(id, permission: "message", granted: false)
        guard vault.grants(id).isEmpty else { throw ModelProblem("撤销插件权限失败") }
        for permission in ["message", "variable"] {
            try vault.allow(id, permission: permission, granted: true)
        }
        try vault.set(id, key: "storage", value: ["note": "渡口"])
        let restored = PluginVault()
        await restored.load()
        guard restored.revision(id) == revision, restored.isEnabled(id),
              restored.grants(id) == Set(["message", "variable"]),
              restored.values(id, key: "storage")["note"] as? String == "渡口" else {
            throw ModelProblem("重新读取插件、授权或本地数据失败 · " + restored.error)
        }
        navigate(app, at: 3, route: .plugins)
        try await save("pluginlist", in: destination, settle: 2350)
        guard var presenter = visibleWindow()?.rootViewController else {
            throw ModelProblem("无法找到插件窗口的宿主")
        }
        while let top = presenter.presentedViewController { presenter = top }
        let launch = PluginLaunch(package: p, action: p.actions.first, key: nil)
        let host = UIHostingController(rootView: PluginWindow(launch: launch).environmentObject(app))
        host.modalPresentationStyle = .fullScreen
        PluginProbe.web=nil
        PluginProbe.failure=""
        PluginProbe.ready=false
        presenter.present(host, animated: false)
        defer { host.dismiss(animated: false) }
        do {try await waitForPanel()}
        catch {
            try? await save("pluginfailure", in:destination, settle:500)
            throw error
        }
        try await save("pluginwindow", in: destination, settle: 2500)
    }

    static func run(_ app: Studio) async {
        let files = FileManager.default
        guard let documents = files.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
        let destination = documents.appendingPathComponent("native-demo", isDirectory: true)
        let outcome = destination.appendingPathComponent("result.txt")
        do {
            try files.createDirectory(at: destination, withIntermediateDirectories: true)
            // Load the same launch scene, data and resources as the device app.
            await pause(1200)
            guard app.paths.count >= 4, !app.worlds.isEmpty, !app.cast.isEmpty else {
                throw NSError(domain: "NativePreview", code: 2, userInfo: [
                    NSLocalizedDescriptionKey: "Preview navigation or content is not ready"
                ])
            }
            navigate(app, at: 0, route: nil)
            try await save("home", in: destination, settle: 1100)
            app.talk(world: 0, person: 0)
            await pause(200)
            guard app.room != nil else {
                throw NSError(domain: "NativePreview", code: 3, userInfo: [
                    NSLocalizedDescriptionKey: "Could not present the sample conversation"
                ])
            }
            try await save("chat", in: destination, settle: 1450)
            let store=ChatArchive.shared
            guard let deck=store.deck else { throw ModelProblem("无法打开快捷会话") }
            let main=ChatKey(world:0,person:0),second=ChatKey(world:1,person:1)
            store.draft(second,"信还在我手里。")
            deck.opened=true
            try await save("sidebar",in:destination)
            deck.search="裴朔"
            try await save("filtered",in:destination)
            precondition(store.list(app,query:deck.search)==[second])
            deck.select(second,app:app)
            try await save("switched",in:destination)
            precondition(store.visible==second && store.draft(main).isEmpty)
            deck.select(main,app:app)
            await pause(440)
            precondition(store.visible==main && store.draft(second)=="信还在我手里。")
            store.draft(second,"")
            app.featured=0
            app.room = nil
            await pause(1000)
            app.make()
            try await save("create", in: destination, settle: 1350)
            for (n, stem) in ["launch","worldnew","personnew"].enumerated() {
                app.creation = n + 1
                try await save(stem,in:destination,settle:1250)
            }
            app.creator = false
            await pause(1050)

            navigate(app, at: 1, route: nil)
            try await save("conversations", in: destination)
            navigate(app, at: 2, route: nil)
            try await save("collection", in: destination)
            app.libraryTab = 1
            try await save("worlds",in:destination)
            app.libraryTab = 2
            try await save("settings",in:destination)
            let collection: [(String, Route)] = [
                ("world1", .world(1)), ("world2", .world(2)), ("world3", .world(3)),
                ("person1", .person(1)), ("person2", .person(2)), ("person3", .person(3)),
                ("world", .world(0)), ("person", .person(0)), ("gallery", .gallery),
                ("people", .people), ("book", .book), ("presets", .presets),
                ("regex", .regex), ("memory", .memory)
            ]
            for (stem, route) in collection {
                navigate(app, at: 2, route: route)
                try await save(stem, in: destination)
            }
            navigate(app, at: 2, route: nil)
            await pause(430)
            navigate(app, at: 3, route: nil)
            try await save("profile", in: destination)
            let profile: [(String, Route)] = [
                ("persona", .persona), ("connections", .connections), ("plugins", .plugins),
                ("backups",.backups),("archiveoptions",.archiveOptions),("requests",.requests),("saves", .saves), ("appearance", .appearance), ("imports", .imports), ("about", .about)
            ]
            for (stem, route) in profile {
                navigate(app, at: 3, route: route)
                try await save(stem, in: destination)
                if stem=="imports" {try await checkImport(app,destination:destination)}
            }
            navigate(app, at: 3, route: nil)
            await pause(430)
            navigate(app, at: 0, route: nil)
            await pause(650)
            navigate(app, at: 0, route: .search)
            try await save("search", in: destination)
            try "Testing conversation isolation and rendering".write(to:destination.appendingPathComponent("capture-progress.txt"),atomically:true,encoding:.utf8)
            try await ChatChecks.check(app)
            try "Checking migration and recovery".write(to:destination.appendingPathComponent("capture-progress.txt"),atomically:true,encoding:.utf8)
            try await ChatDatabaseChecks.run()
            try "Checking requests and recovery".write(to:destination.appendingPathComponent("capture-progress.txt"),atomically:true,encoding:.utf8)
            try RequestChecks.check()
            try "Checking journeys".write(to:destination.appendingPathComponent("capture-progress.txt"),atomically:true,encoding:.utf8)
            try JourneyChecks.run()
            try "Checking prompt and plugin runtime".write(to:destination.appendingPathComponent("capture-progress.txt"),atomically:true,encoding:.utf8)
            try await PresetChecks.run()
            try PluginRPCChecks.check()
            try "Testing plugin imports and panel".write(to:destination.appendingPathComponent("capture-progress.txt"),atomically:true,encoding:.utf8)
            try await checkPlugins(app, destination: destination)
            try "OK\n".write(to: outcome, atomically: true, encoding: .utf8)
        } catch {
            try? ("ERROR " + error.localizedDescription).write(to: outcome, atomically: true, encoding: .utf8)
        }
    }
}

@MainActor
func captureDemo(_ app: Studio) async {
    guard !NativeDemoCapture.started else { return }
    NativeDemoCapture.started = true
    // Presenting a cover cancels a view-bound SwiftUI .task on some releases.
    // The capture must outlive those transitions.
    let capture = Task { @MainActor in
        await NativeDemoCapture.run(app)
    }
    await capture.value
}
#endif
