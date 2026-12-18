import Foundation

// Accessed only on the controller's serial storage queue. Blobs are immutable
// and file names are generated IDs, never plugin paths. A single atomic index
// replacement commits the snapshot, so a failed save leaves the old one usable.
final class SnapshotStore {
    private let index: URL
    private let directory: URL
    private let manager = FileManager.default
    private var live = Set<String>()
    private var needsSweep = true
    private var loaded = false

    init(_ file: URL) {
        index = file
        directory = file.deletingLastPathComponent().appendingPathComponent("dujie-assets-v1", isDirectory: true)
    }
    private struct Invalid: LocalizedError {
        var errorDescription: String? { "存档索引或关联资源不完整" }
    }
    private func valid(_ id: String) -> Bool {
        id.utf8.count == 32 && id.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }
    private func file(_ id: String) -> URL { directory.appendingPathComponent(id) }
    private func write(_ text: String, to url: URL) throws {
        #if os(iOS)
        try Data(text.utf8).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try Data(text.utf8).write(to: url, options: .atomic)
        #endif
    }
    func load() throws -> Any {
        loaded = false
        live.removeAll()
        needsSweep = true
        let text: String
        do {
            text = try String(contentsOf: index, encoding: .utf8)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            loaded = true
            return ""
        }
        guard !text.isEmpty else { throw Invalid() }
        // Original 1.0 single-file saves are returned untouched. JSON is
        // validated in the web client before enabling the next checkpoint.
        guard text.hasPrefix("RFG1 ") else {
            loaded = true
            return text
        }
        guard let end = text.firstIndex(of: "\n") else { throw Invalid() }
        let header = text[..<end].split(separator: " ").map { String($0) }
        guard header.count >= 3, valid(header[1]) else { throw Invalid() }
        var assets: [String: String] = [:]
        for id in header.dropFirst(2) {
            guard valid(id), live.insert(id).inserted else { throw Invalid() }
            assets[id] = try String(contentsOf: file(id), encoding: .utf8)
        }
        let body = String(text[text.index(after: end)...])
        guard !body.isEmpty else { throw Invalid() }
        loaded = true
        return ["nonce":header[1], "value":body, "assets":assets] as [String:Any]
    }
    func save(_ packet: [String: Any]) throws {
        guard loaded, let value = packet["value"] as? String, !value.isEmpty,
              let nonce = packet["nonce"] as? String, valid(nonce),
              let names = packet["refs"] as? [String], names.allSatisfy(valid),
              let assets = packet["assets"] as? [String:String] else { throw Invalid() }
        let next = Set(names)
        // Never overwrite a live asset. Reject missing references before
        // touching a single file, including during a reload with a stale cache.
        guard next.count == names.count, next.subtracting(live) == Set(assets.keys) else { throw Invalid() }
        try manager.createDirectory(at: index.deletingLastPathComponent(), withIntermediateDirectories: true)
        if !assets.isEmpty {
            try manager.createDirectory(at: directory, withIntermediateDirectories: true)
        }
        do {
            for (id, data) in assets { try write(data, to: file(id)) }
            let header = next.isEmpty ? "" : "RFG1 " + nonce + " " + names.joined(separator:" ") + "\n"
            try write(header + value, to: index)
        } catch {
            needsSweep = true
            throw error
        }
        var retired = live.subtracting(next)
        live = next
        // Recover leftovers from any interrupted write on the first successful
        // save. Subsequent saves only consider assets retired in this revision.
        if needsSweep {
            if let files = try? manager.contentsOfDirectory(atPath: directory.path) {
                retired.formUnion(files.filter { valid($0) && !live.contains($0) })
            }
            needsSweep = false
        }
        for id in retired {
            do { try manager.removeItem(at: file(id)) }
            catch { needsSweep = true }
        }
    }
}
