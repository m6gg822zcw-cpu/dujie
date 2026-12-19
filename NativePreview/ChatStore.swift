import Foundation
import SwiftUI

struct ChatKey: Hashable, Identifiable, Codable {
    let world: Int
    let person: Int
    var id: String { "\(world).\(person)" }
    var room: StoryRoom { StoryRoom(world: world, person: person) }
}

struct ThreadTape: Codable {
    var pieces: [DialoguePiece]
    var updated: Date?
    var takes = 0
    // Display pieces are not the API transcript. Preserve the exact user input.
    var turns = [[String:String]]()
}

private struct ChatIndex: Codable {
    var pinned: Set<ChatKey> = [.init(world: 0, person: 0)]
    var hidden = Set<ChatKey>()
    var unread = Set<ChatKey>()
    var notes = [ChatKey:String]()
    var drafts = [ChatKey:String]()
    var lastVisited = [ChatKey:Date]()
    var speakers = [ChatKey:Int]()
    var saved = [Int:ChatKey]()
}

private struct Record: Codable {
    var tape: ThreadTape
    var checkpoint: ThreadTape?
}

private final class ChatFiles {
    let directory: URL
    let queue = DispatchQueue(label:"app.dujie.chunting.conversations",qos:.utility)
    init(at path:URL) {
        directory = path
        try? FileManager.default.createDirectory(at:path, withIntermediateDirectories:true)
    }
    func read<T:Decodable>(_ type:T.Type, name:String) -> T? {
        guard let data = try? Data(contentsOf:directory.appendingPathComponent(name)) else { return nil }
        return try? PropertyListDecoder().decode(type,from:data)
    }
    func write<T:Encodable>(_ value:T, name:String, failure:@escaping @MainActor () -> Void) {
        let file=directory.appendingPathComponent(name)
        queue.async {
            do {
                let coder=PropertyListEncoder()
                coder.outputFormat = .binary
                try coder.encode(value).write(to:file,options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication])
            } catch { DispatchQueue.main.async { failure() } }
        }
    }
    func delete(_ key:ChatKey) {
        let path=directory.appendingPathComponent(key.id+".thread")
        queue.async { try? FileManager.default.removeItem(at:path) }
    }
}

@MainActor final class ChatLive:ObservableObject {
    @Published var partial = ""
    @Published var running = false
    @Published var error = ""
    var token = UUID()
    var writing: Task<Void,Never>?
    var actor: Int = 0
    var retry: ThreadTape?
    var alternate = 0
}

@MainActor final class ChatArchive: ObservableObject {
    static let shared = ChatArchive()
    private let files: ChatFiles
    @Published private var index: ChatIndex
    @Published private(set) var threads = [ChatKey:ThreadTape]()
    @Published private(set) var bookmarks = [ChatKey:ThreadTape]()
    @Published private(set) var busy = Set<ChatKey>()
    @Published var storageFailure = false
    private var sessions = [ChatKey:ChatLive]()
    private var scheduled: Task<Void,Never>?
    private(set) var visible: ChatKey?
    weak var deck: ChatDeck?

    init(folder:URL? = nil) {
        let base = FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0]
        let storage = ChatFiles(at:folder ?? base.appendingPathComponent("Chats-v1",isDirectory:true))
        files=storage
        let meta=storage.read(ChatIndex.self,name:"index.plist") ?? ChatIndex()
        index=meta
        // One file per room. A draft never causes history to be re-encoded.
        for name in (try? FileManager.default.contentsOfDirectory(atPath:storage.directory.path)) ?? [] where name.hasSuffix(".thread") {
            let parts=name.split(separator:".")
            guard parts.count == 3,let w=Int(parts[0]),let p=Int(parts[1]) else {continue}
            let k=ChatKey(world:w,person:p)
            if meta.hidden.contains(k) { continue }
            if let record=storage.read(Record.self,name:name) {
                threads[k]=record.tape
                bookmarks[k]=record.checkpoint
            }
        }
    }
    func session(_ key:ChatKey) -> ChatLive {
        if let existing=sessions[key] { return existing }
        let fresh=ChatLive()
        sessions[key]=fresh
        return fresh
    }
    func flush() {
        scheduled?.cancel()
        scheduled=nil
        files.write(index,name:"index.plist"){ [weak self] in self?.storageFailure=true }
    }
    private func changed() {
        scheduled?.cancel()
        scheduled=Task { [weak self] in
            do { try await Task.sleep(nanoseconds:310_000_000) } catch { return }
            self?.flush()
        }
    }
    func note(_ key:ChatKey) -> String { index.notes[key] ?? "" }
    func note(_ key:ChatKey,_ text:String) { index.notes[key]=text; changed() }
    func draft(_ key:ChatKey) -> String { index.drafts[key] ?? "" }
    func draft(_ key:ChatKey,_ text:String) { index.drafts[key]=text.isEmpty ? nil : text; changed() }
    func speaker(_ key:ChatKey) -> Int { index.speakers[key] ?? key.person }
    func speaker(_ key:ChatKey,_ person:Int) { index.speakers[key]=person; changed() }
    var pinned:Set<ChatKey> { index.pinned }
    var unread:Set<ChatKey> { index.unread }
    func visit(_ key:ChatKey) {
        visible=key
        index.hidden.remove(key)
        index.unread.remove(key)
        index.lastVisited[key]=Date()
        changed()
    }
    func leave(_ key:ChatKey) {
        if visible==key { visible=nil }
        flush()
    }
    func favorite(_ key:ChatKey) {
        if index.pinned.contains(key) { index.pinned.remove(key) }
        else { index.pinned.insert(key) }
        changed()
    }
    func erase(_ key:ChatKey) {
        if let live=sessions.removeValue(forKey:key) {
            live.token=UUID()
            live.writing?.cancel()
            live.writing=nil
        }
        busy.remove(key)
        index.hidden.insert(key)
        index.pinned.remove(key)
        index.unread.remove(key)
        index.drafts[key]=nil
        index.notes[key]=nil
        index.lastVisited[key]=nil
        index.speakers[key]=nil
        if index.saved[key.world]==key { index.saved[key.world]=nil }
        bookmarks[key]=nil
        threads[key]=nil
        files.delete(key)
        Compendium.eraseAutomatic(world:key.world,person:key.person)
        flush()
    }
    func save(_ key:ChatKey,app:Studio) {
        guard let tape=threads[key] else { return }
        bookmarks[key]=tape
        index.saved[key.world]=key
        app.saves.removeAll { $0==key.world }
        app.saves.insert(key.world,at:0)
        replace(key,with:tape)
        flush()
    }
    func resume(_ world:Int,app:Studio,checkpoint:Bool=true) {
        guard app.worlds.indices.contains(world) else { return }
        let last=index.lastVisited.filter { $0.key.world==world && !index.hidden.contains($0.key) }.max { $0.value<$1.value }?.key
        let key=(checkpoint ? index.saved[world] : nil) ?? last
        let person=key?.person ?? app.worlds[world].members.first ?? 0
        app.talk(world:world,person:person)
    }
    func replace(_ key:ChatKey,with tape:ThreadTape) {
        if index.hidden.contains(key) { index.hidden.remove(key);changed() }
        threads[key]=tape
        files.write(Record(tape:tape,checkpoint:bookmarks[key]),name:key.id+".thread"){[weak self] in self?.storageFailure=true}
    }
    func activity(_ key:ChatKey) -> Date {
        max(index.lastVisited[key] ?? .distantPast,threads[key]?.updated ?? .distantPast)
    }
    func preview(_ k:ChatKey) -> String {
        if !draft(k).isEmpty { return "草稿 · "+String(draft(k).prefix(90)) }
        if busy.contains(k) { return "正在回复…" }
        if let last=threads[k]?.pieces.last { return last.speaker == -3 ? "［场景图］" : String(last.text.prefix(100)) }
        return openingHints[k.world % 4]
    }
    func list(_ app:Studio,query:String) -> [ChatKey] {
        var keys=Set(threads.keys)
        for i in app.worlds.indices.prefix(4) {
            keys.insert(ChatKey(world:i,person:app.worlds[i].members.first ?? i))
        }
        if let visible { keys.insert(visible) }
        let q=query.trimmingCharacters(in:.whitespacesAndNewlines)
        let result=keys.filter { k in
            guard app.worlds.indices.contains(k.world),app.cast.indices.contains(k.person),!index.hidden.contains(k) else { return false }
            if q.isEmpty { return true }
            let fields=[app.worlds[k.world].name,app.cast[k.person].name,preview(k),threads[k]?.pieces.last?.text ?? ""]
            return fields.contains { $0.localizedCaseInsensitiveContains(q) }
        }
        return result.sorted { x,y in
            let a=activity(x),b=activity(y)
            if a==b { return x.world==y.world ? x.person<y.person : x.world<y.world }
            return a>b
        }
    }

    // Capture a key and generation token before starting work. Never infer a
    // destination from the currently visible screen after a suspension.
    func start(_ key:ChatKey, actor:Int, history:ThreadTape, app:Studio) {
        let live=session(key)
        guard !live.running,let text=history.turns.last?["content"] else { return }
        let token=UUID()
        live.token=token
        live.actor=actor
        live.error=""
        live.partial=""
        live.running=true
        live.retry=history
        busy.insert(key)
        let stream=app.streaming
        let online=ModelHub.shared.enabled
        var current=history
        let i=key.world % 4
        let order=max(0,current.takes-1+live.alternate)
        let line=storyLines[i][order % storyLines[i].count]
        if !online {
            if app.guestWorlds.contains(key.world) && (current.takes == 1 || current.takes % 3 == 0) {
                let entries=["挑灯的小贩从你身边经过，递来一封没有署名的短笺。","一位披着薄斗篷的旅人向你点点头，像是认出了你。","一名背着药篓的姑娘停下脚步，向你问路。"]
                current.pieces.append(DialoguePiece(-1,entries.randomElement() ?? entries[0]))
            } else { current.pieces.append(DialoguePiece(-1,sceneBeats[i][(order+1)%2])) }
        }
        replace(key,with:current)
        flush()
        live.writing=Task { @MainActor [weak self,weak live] in
            guard let self,let live,live.token==token,!Task.isCancelled else { return }
            do {
                if online {
                    let base=RoleText.messages(app:app,room:key.room,actor:actor,previous:Array(history.turns.dropLast().suffix(60)),input:text)
                    let messages=Compendium.enrich(base,app:app,room:key.room,actor:actor)
                    guard let request=try ModelHub.shared.request(actor:actor,messages:messages,streaming:stream) else { throw URLError(.badURL) }
                    try await RoleTransport.send(request,streaming:stream) { delta in
                        guard live.token==token,!Task.isCancelled else {return}
                        live.partial += delta
                    }
                } else {
                    try await Task.sleep(nanoseconds:280_000_000)
                    if stream {
                        for c in line {
                            try Task.checkCancellation()
                            guard live.token==token else {return}
                            live.partial.append(c)
                            try await Task.sleep(nanoseconds:53_000_000)
                        }
                    } else { live.partial=line }
                }
                try Task.checkCancellation()
                guard live.token==token else {return}
                self.finish(key,token:token,app:app,problem:nil)
            } catch {
                guard live.token==token,!Task.isCancelled else { return }
                self.finish(key,token:token,app:app,problem:error.localizedDescription)
            }
        }
    }
    func stop(_ key:ChatKey,app:Studio) {
        guard let live=sessions[key],live.running else {return}
        live.writing?.cancel()
        finish(key,token:live.token,app:app,problem:nil,stopped:true)
    }
    private func finish(_ key:ChatKey,token:UUID,app:Studio,problem:String?,stopped:Bool=false) {
        guard let live=sessions[key],live.token==token,live.running else { return }
        live.token=UUID()
        live.writing=nil
        let raw=live.partial
        let pieces=RoleText.display(Compendium.display(raw,world:key.world),actor:live.actor,cast:app.cast)
        if var tape=threads[key],!pieces.isEmpty {
            tape.pieces.append(contentsOf:pieces)
            tape.turns.append(["role":"assistant","content":raw])
            if !stopped && problem==nil && ModelHub.shared.enabled { Compendium.remember(tape.turns,room:key.room,world:app.worlds[key.world].name) }
            tape.updated=Date()
            replace(key,with:tape)
            if key != visible && !stopped { index.unread.insert(key);changed() }
        }
        live.error=problem ?? (pieces.isEmpty && !stopped ? "没有收到可显示的正文，请检查接口或重新生成。" : "")
        live.running=false
        live.partial=""
        busy.remove(key)
    }
    #if PREVIEW_CAPTURE
    func drain() async { await withCheckedContinuation { c in files.queue.async { c.resume() } } }
    #endif
}

