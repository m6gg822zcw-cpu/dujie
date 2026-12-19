#if PREVIEW_CAPTURE
import Foundation
import SwiftUI
import UIKit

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
                ("saves", .saves), ("appearance", .appearance), ("imports", .imports), ("about", .about)
            ]
            for (stem, route) in profile {
                navigate(app, at: 3, route: route)
                try await save(stem, in: destination)
            }
            navigate(app, at: 3, route: nil)
            await pause(430)
            navigate(app, at: 0, route: nil)
            await pause(650)
            navigate(app, at: 0, route: .search)
            try await save("search", in: destination)
            try "Testing conversation isolation and rendering".write(to:destination.appendingPathComponent("capture-progress.txt"),atomically:true,encoding:.utf8)
            try await ChatChecks.check(app)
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
