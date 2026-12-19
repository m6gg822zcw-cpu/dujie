import Foundation
import SwiftUI

// A single atomic, versioned snapshot preserves the index relationships used
// by chat keys. Credentials, chats and transient view state live elsewhere.
struct StudioLibrary: Codable {
    private var format = 1
    private let worlds: [World]
    private let cast: [Person]
    private let featured: Int
    private let name: String
    private let persona: String
    private let avatar: Int
    private let favorites: Set<Int>
    private let selected: Set<Int>
    private let saves: [Int]
    private let guestWorlds: Set<Int>
    private let streaming: Bool
    private let showChoices: Bool
    private let fontSize: Double
    private let appearance: Int
    private let plugins: [Bool]
    private let currentPreset: String

    init(_ app: Studio) {
        worlds = app.worlds
        cast = app.cast
        featured = app.featured
        name = app.name
        persona = app.persona
        avatar = app.avatar
        favorites = app.favorites
        selected = app.selected
        saves = app.saves
        guestWorlds = app.guestWorlds
        streaming = app.streaming
        showChoices = app.showChoices
        fontSize = app.fontSize
        appearance = app.appearance
        plugins = app.plugins
        currentPreset = app.currentPreset
    }

    func restore(_ app: Studio) {
        app.worlds = worlds
        app.cast = cast
        app.featured = worlds.indices.contains(featured) ? featured : 0
        app.name = name
        app.persona = persona
        app.avatar = cast.indices.contains(avatar) ? avatar : 0
        app.favorites = favorites.filter { worlds.indices.contains($0) }
        app.selected = selected.filter { cast.indices.contains($0) }
        app.saves = saves.filter { worlds.indices.contains($0) }
        app.guestWorlds = guestWorlds.filter { worlds.indices.contains($0) }
        app.streaming = streaming
        app.showChoices = showChoices
        app.fontSize = min(24, max(14, fontSize))
        app.appearance = (0...2).contains(appearance) ? appearance : 0
        if plugins.count == app.pluginNames.count { app.plugins = plugins }
        app.currentPreset = currentPreset
    }

    #if PREVIEW_CAPTURE
    static func verifyRoundTrip() throws {
        let source = Studio()
        source.name = "旅人甲"
        source.cast.append(Person(name: "旅人乙", title: "", bio: "新角色", art: "cast1"))
        let id = source.cast.count - 1
        source.worlds[0].members = [id]
        source.avatar = id
        source.selected = [id]
        source.currentPreset = "新预设"
        source.paths[0] = [.plugins]
        source.room = StoryRoom(world: 0, person: id)
        let bytes = try JSONEncoder().encode(Self(source))
        let result = Studio()
        try JSONDecoder().decode(Self.self, from: bytes).restore(result)
        precondition(result.name == source.name && result.cast[id].bio == "新角色")
        precondition(result.worlds[0].members == [id] && result.avatar == id)
        precondition(result.currentPreset == source.currentPreset && result.selected.contains(id))
        precondition(result.paths[0].isEmpty && result.room == nil)
    }
    #endif

    static let writer = DispatchQueue(label: "app.dujie.chunting.library", qos: .utility)

    private static func file() throws -> URL {
        let root = try FileManager.default.url(for: .applicationSupportDirectory,
                                               in: .userDomainMask, appropriateFor: nil, create: true)
        return root.appendingPathComponent("studio-v1.json", isDirectory: false)
    }

    static func load() throws -> StudioLibrary? {
        let data: Data
        do {
            data = try Data(contentsOf: file())
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return nil
        }
        let record = try JSONDecoder().decode(Self.self, from: data)
        guard record.format == 1, !record.cast.isEmpty, !record.worlds.isEmpty,
              record.worlds.allSatisfy({ world in
                  world.members.allSatisfy { record.cast.indices.contains($0) }
              }) else { throw CocoaError(.fileReadCorruptFile) }
        return record
    }

    func store() throws {
        let data = try JSONEncoder().encode(self)
        try data.write(to: Self.file(), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}

struct StudioEntry: View {
    @EnvironmentObject private var app: Studio
    @State private var ready = false
    @State private var failed = false
    @State private var attempt = 0

    var body: some View {
        Group {
            if ready {
                ChuntingShell()
                #if PREVIEW_CAPTURE
                    .task { await captureDemo(app) }
                #endif
            } else if failed {
                ContentUnavailableView {
                    Label("无法读取本机资料", systemImage: "externaldrive.badge.exclamationmark")
                } description: {
                    Text("原文件已保留。请解锁设备后重试。")
                } actions: {
                    Button("重新读取") { failed = false; attempt += 1 }
                }
            } else {
                ZStack {
                    Color.paper.ignoresSafeArea()
                    ProgressView().tint(Color.cinnabar)
                }
            }
        }
        .task(id: attempt) {
            guard !ready else { return }
            do {
                try await app.restoreLibrary()
                await PluginVault.shared.load()
                ready = true
            } catch is CancellationError {
                return
            } catch {
                failed = true
            }
        }
    }
}
