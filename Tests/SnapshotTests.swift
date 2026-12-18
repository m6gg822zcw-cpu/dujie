import Foundation

// This executable only exists on the build host. It exercises real disk IO in a
// temporary directory and deliberately fails the write of one asset.
@main struct SnapshotTests {
    static func main() throws {
        let fm = FileManager.default
        let folder = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory:true)
        try fm.createDirectory(at:folder,withIntermediateDirectories:true)
        defer {try? fm.removeItem(at:folder)}
        let url = folder.appendingPathComponent("dujie.json")
        let store = SnapshotStore(url)
        let empty = try store.load()
        precondition((empty as? String) == "")
        let old = "{\"team\":[\"一\"]}"
        try Data(old.utf8).write(to:url)
        let legacy = try store.load()
        precondition((legacy as? String) == old)

        let nonce = String(repeating:"c",count:32)
        let a = String(repeating:"a",count:32), b = String(repeating:"b",count:32)
        let root = folder.appendingPathComponent("dujie-assets-v1",isDirectory:true)
        let first = root.appendingPathComponent(a), second = root.appendingPathComponent(b)
        func save(_ text:String,_ names:[String],_ data:[String:String]) throws {
            try store.save(["value":text, "nonce":nonce, "refs":names, "assets":data])
        }
        try save("first",[a],[a:"山河🌙"])
        let reopened = try SnapshotStore(url).load() as! [String:Any]
        precondition((reopened["value"] as? String) == "first")
        precondition((reopened["assets"] as? [String:String])?[a] == "山河🌙")
        do { try save("overwrite",[a],[a:"evil"]);fatalError("Overwrote a live asset") } catch {}
        do { try save("missing",[b],[:]);fatalError("Allowed missing asset") } catch {}
        do { try save("escape",["../aaa"],["../aaa":"bad"]);fatalError("Allowed invalid key") } catch {}

        // A directory in place of a file forces a real write failure even for
        // test hosts running as root. Verify that the old snapshot is intact.
        try fm.createDirectory(at:second,withIntermediateDirectories:true)
        try Data([1]).write(to:second.appendingPathComponent("occupied"))
        do { try save("broken",[b],[b:"test"]);fatalError("Unexpected successful write") } catch {}
        let contents = try Data(contentsOf:first)
        precondition(contents == Data("山河🌙".utf8))
        let after = try SnapshotStore(url).load() as! [String:Any]
        precondition((after["value"] as? String) == "first")
        try fm.removeItem(at:second)
        let orphan = root.appendingPathComponent(nonce)
        try Data([1,2,3]).write(to:orphan)
        try save("next",[a],[:])
        precondition(!fm.fileExists(atPath:orphan.path))
        try save("last",[b],[b:"灯"])
        precondition(!fm.fileExists(atPath:first.path))
        try fm.removeItem(at:second)
        do { _ = try store.load();fatalError("Ignored missing asset") } catch {}
        do { try save("empty",[],[:]);fatalError("Overwrote broken save") } catch {}
        print("OK · legacy save · immutable assets · failed write recovery · orphan cleanup · missing asset protection")
    }
}
