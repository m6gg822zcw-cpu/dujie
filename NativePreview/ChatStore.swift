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

private struct RestoredChats {
    var meta = ChatIndex()
    var tapes = [ChatKey:ThreadTape]()
    var bookmarks = [ChatKey:ThreadTape]()
    var damaged = Set<ChatKey>()
}
private final class ChatFiles {
    let directory: URL
    let queue = DispatchQueue(label:"app.dujie.chunting.conversations",qos:.utility)
    init(at path:URL) {
        directory = path
        try? FileManager.default.createDirectory(at:path, withIntermediateDirectories:true)
    }
    func readAll() throws -> RestoredChats {
        var result=RestoredChats()
        let names=try FileManager.default.contentsOfDirectory(atPath:directory.path)
        let decoder=PropertyListDecoder()
        if names.contains("index.plist") {
            let metadata=try Data(contentsOf:directory.appendingPathComponent("index.plist"))
            result.meta=try decoder.decode(ChatIndex.self,from:metadata)
        }
        for name in names where name.hasSuffix(".thread") {
            let parts=name.split(separator:".")
            guard parts.count==3,let w=Int(parts[0]),let p=Int(parts[1]) else {continue}
            let k=ChatKey(world:w,person:p)
            if result.meta.hidden.contains(k) { continue }
            do {
                let data=try Data(contentsOf:directory.appendingPathComponent(name))
                let record=try decoder.decode(Record.self,from:data)
                result.tapes[k]=record.tape
                result.bookmarks[k]=record.checkpoint
            } catch { result.damaged.insert(k) }
        }
        return result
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
    fileprivate var partial = ""
    @Published var rendered=[DialoguePiece]()
    @Published var revision=0
    private var renderJob:Task<Void,Never>?
    func feed(_ text:String,cast:[Person]) {
        partial += text
        guard renderJob==nil else {return}
        let generation=token
        renderJob=Task { @MainActor [weak self] in
            guard let self else {return}
            while self.token==generation && !Task.isCancelled {
                let raw=self.partial
                let activeActor=self.actor
                let batch=await Task.detached(priority:.userInitiated) {
                    RoleText.display(raw,actor:activeActor,cast:cast)
                }.value
                guard self.token==generation,!Task.isCancelled else {return}
                self.rendered=batch
                self.revision += 1
                try? await Task.sleep(nanoseconds:55_000_000)
                if raw.utf8.count==self.partial.utf8.count {break}
            }
            if self.token==generation { self.renderJob=nil }
        }
    }
    func clear() {
        renderJob?.cancel()
        renderJob=nil
        rendered=[]
        partial=""
    }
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
    @Published private var index = ChatIndex()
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
    }
    private(set) var damaged=Set<ChatKey>()
    var requestedCheckpoint:ChatKey?
    func load() async throws {
        let storage=files
        let saved=try await Task.detached(priority:.userInitiated) { try storage.readAll() }.value
        index=saved.meta
        threads=saved.tapes
        bookmarks=saved.bookmarks
        damaged=saved.damaged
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
    func erase(_ key:ChatKey,app:Studio) {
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
        let world=key.world
        let fallback:Int? = app.worlds.indices.contains(world) ? app.worlds[world].members.first : nil
        let owner:Int? = index.saved[world]?.person ?? fallback
        if owner==key.person {
            app.saves.removeAll{$0==world}
            index.saved[world]=nil
        }
        damaged.remove(key)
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
        let key=checkpoint ? index.saved[world] : last
        requestedCheckpoint=checkpoint ? key : nil
        let person=key?.person ?? app.worlds[world].members.first ?? 0
        app.talk(world:world,person:person)
    }
    func replace(_ key:ChatKey,with tape:ThreadTape) {
        guard !damaged.contains(key) else { return }
        if index.hidden.contains(key) { index.hidden.remove(key);changed() }
        threads[key]=tape
        files.write(Record(tape:tape,checkpoint:bookmarks[key]),name:key.id+".thread"){[weak self] in self?.storageFailure=true}
    }
    func activity(_ key:ChatKey) -> Date {
        max(index.lastVisited[key] ?? .distantPast,threads[key]?.updated ?? .distantPast)
    }
    func preview(_ k:ChatKey) -> String {
        if damaged.contains(k) {return "暂时无法读取这段会话"}
        if !draft(k).isEmpty { return "草稿 · "+String(draft(k).prefix(90)) }
        if busy.contains(k) { return "正在回复…" }
        if let last=threads[k]?.pieces.last { return last.speaker == -3 ? "［场景图］" : String(last.text.prefix(100)) }
        return openingHints[k.world % 4]
    }
    func list(_ app:Studio,query:String) -> [ChatKey] {
        var keys=Set(threads.keys).union(damaged)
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
        live.clear()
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
                        live.feed(delta,cast:app.cast)
                    }
                } else {
                    try await Task.sleep(nanoseconds:280_000_000)
                    if stream {
                        for c in line {
                            try Task.checkCancellation()
                            guard live.token==token else {return}
                            live.feed(String(c),cast:app.cast)
                            try await Task.sleep(nanoseconds:53_000_000)
                        }
                    } else { live.feed(line,cast:app.cast) }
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
        live.clear()
        busy.remove(key)
    }
    #if PREVIEW_CAPTURE
    func drain() async { await withCheckedContinuation { c in files.queue.async { c.resume() } } }
    #endif
}

