import Foundation
import SQLite3

struct ChatSummary:Codable {
    let key:ChatKey
    let last:String
    let updated:Date?
    let count:Int
    let revision:String
    let actors:Set<Int>
    init(_ key:ChatKey,_ tape:ThreadTape) {
        self.key=key
        let p=tape.pieces.last
        last=p?.speaker == -3 ? "［场景图］":String((p?.text ?? "").prefix(100))
        updated=tape.updated
        count=tape.pieces.count+tape.turns.count
        revision=UUID().uuidString
        actors=Set(tape.pieces.lazy.map(\.speaker).filter{$0>=0})
    }
}

struct SavedChat:Codable,Identifiable {
    let key:ChatKey
    let date:Date
    let preview:String
    let takes:Int
    let id:String
    let beforeRestore:Bool
    var actors:Set<Int>? = nil
}

struct ChatContext:Codable {
    var speaker:Int?
    var note:String?
    var draft:String?
    var plan:JourneyPlan?
}

struct ChatCheckpoint:Codable {
    var info:SavedChat
    var context:ChatContext
    var tape:ThreadTape
    init(key:ChatKey,tape:ThreadTape,context:ChatContext,backup:Bool=false) {
        let summary=ChatSummary(key,tape)
        var people=summary.actors
        if let speaker=context.speaker {people.insert(speaker)}
        if let plan=context.plan {people.formUnion(plan.referencedActors)}
        info=SavedChat(key:key,date:Date(),preview:summary.last,takes:tape.takes,id:UUID().uuidString,beforeRestore:backup,actors:people)
        self.tape=tape
        self.context=context
    }
}

struct ChatRecovery {
    var meta=ChatIndex()
    var summaries=[ChatKey:ChatSummary]()
    var checkpoints=[SavedChat]()
    var warm=[ChatKey:ThreadTape]()
    var warmCheckpoints=[ChatKey:ChatCheckpoint]()
    var indexRecovered=false
}

private struct LegacyRecord:Codable {
    var tape:ThreadTape
    var checkpoint:ThreadTape?
}

private enum SQLValue {case string(String),integer(Int),bytes(Data)}
private let chatTransient=unsafeBitCast(-1,to:sqlite3_destructor_type.self)
private final class ConversationDB {
    private let raw:OpaquePointer

    init(_ path:URL)throws {
        var pointer:OpaquePointer?
        let mode=SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
        guard sqlite3_open_v2(path.path,&pointer,mode,nil)==SQLITE_OK,let handle=pointer else {
            if let pointer {sqlite3_close(pointer)}
            throw ModelProblem("无法打开会话数据库，请检查可用空间。")
        }
        raw=handle
        sqlite3_busy_timeout(raw,4000)
        try execute("PRAGMA foreign_keys=ON")
    }
    deinit {sqlite3_close(raw)}
    private var problem:ModelProblem {
        ModelProblem("会话写入或读取失败（\(sqlite3_errcode(raw))）。原资料未覆盖。")
    }
    func execute(_ sql:String,_ arguments:[SQLValue]=[],row:((OpaquePointer)throws->Void)?=nil)throws {
        var tmp:OpaquePointer?
        guard sqlite3_prepare_v2(raw,sql,-1,&tmp,nil)==SQLITE_OK,let stmt=tmp else {throw problem}
        defer {sqlite3_finalize(stmt)}
        for (i,arg) in arguments.enumerated() {
            let pos=Int32(i+1)
            let status:Int32
            switch arg {
            case .integer(let n): status=sqlite3_bind_int64(stmt,pos,Int64(n))
            case .string(let text):
                status=text.withCString {sqlite3_bind_text(stmt,pos,$0,Int32(text.utf8.count),chatTransient)}
            case .bytes(let bytes):
                guard bytes.count<Int(Int32.max) else {throw ModelProblem("单条记录过大。")}
                status=bytes.withUnsafeBytes { (b:UnsafeRawBufferPointer) in
                    sqlite3_bind_blob(stmt,pos,b.baseAddress,Int32(b.count),chatTransient)
                }
            }
            guard status==SQLITE_OK else {throw problem}
        }
        while true {
            let r=sqlite3_step(stmt)
            if r==SQLITE_DONE {break}
            guard r==SQLITE_ROW else {throw problem}
            try row?(stmt)
        }
    }
    func write<T>(_ action:()throws->T)throws->T {
        try execute("BEGIN IMMEDIATE")
        do {
            let value=try action()
            try execute("COMMIT")
            return value
        }catch{
            try? execute("ROLLBACK")
            throw error
        }
    }
    static func data(_ stmt:OpaquePointer,_ i:Int32=0)throws->Data {
        guard let p=sqlite3_column_blob(stmt,i) else {throw ModelProblem("会话缺少必要字段。")}
        return Data(bytes:p,count:Int(sqlite3_column_bytes(stmt,i)))
    }
    static func text(_ stmt:OpaquePointer,_ i:Int32=0)->String {
        guard let ptr=sqlite3_column_text(stmt,i) else {return ""}
        return String(cString:ptr)
    }
    func first(_ sql:String,_ args:[SQLValue]=[])throws->Data? {
        var result:Data?
        try execute(sql,args) {result=try Self.data($0)}
        return result
    }
    func encode<T:Encodable>(_ value:T)throws->Data {
        let encoder=PropertyListEncoder()
        encoder.outputFormat = .binary
        return try encoder.encode(value)
    }
    func saveIndex(_ index:ChatIndex)throws {
        try execute("INSERT OR REPLACE INTO meta(k,v) VALUES('index',?)",[.bytes(try encode(index))])
    }
    func add(_ save:ChatCheckpoint)throws {
        try execute("INSERT INTO saves(id,thread,summary,body) VALUES(?,?,?,?)",[
            .string(save.info.id),.string(save.info.key.id),.bytes(try encode(save.info)),.bytes(try encode(save))
        ])
    }
    func remove(_ key:ChatKey)throws {
        let args=[SQLValue.string(key.id)]
        try execute("DELETE FROM saves WHERE thread=?",args)
        try execute("DELETE FROM segments WHERE thread=?",args)
        try execute("DELETE FROM rooms WHERE thread=?",args)
    }
    func put(_ summary:ChatSummary,_ tape:ThreadTape,prior:ThreadTape?,revision:String?)throws {
        let key=summary.key
        let previous=try first("SELECT summary FROM rooms WHERE thread=?",[.string(key.id)])
        let old=previous.flatMap{try? PropertyListDecoder().decode(ChatSummary.self,from:$0)}?.revision
        var head=tape
        head.turns=[]
        head.pieces=[]
        var a=0,b=0
        // The previous in-memory revision must equal the one that actually committed.
        // A failed queued write forces a complete repair on the next successful write.
        if let prior,let revision,old==revision {
            while a<prior.turns.count && a<tape.turns.count && prior.turns[a]==tape.turns[a] {a+=1}
            while b<prior.pieces.count && b<tape.pieces.count {
                let x=prior.pieces[b],y=tape.pieces[b]
                guard x.id==y.id,x.turnID==y.turnID,x.text==y.text,x.speaker==y.speaker else {break}
                b+=1
            }
        }
        try execute("INSERT OR REPLACE INTO rooms(thread,summary,header) VALUES(?,?,?)",
                    [.string(key.id),.bytes(try encode(summary)),.bytes(try encode(head))])
        for (kind,firstIndex) in [(0,a),(1,b)] {
            try execute("DELETE FROM segments WHERE thread=? AND kind=? AND n>=?",[.string(key.id),.integer(kind),.integer(firstIndex)])
        }
        let addSQL="INSERT INTO segments(thread,kind,n,body,plain) VALUES(?,?,?,?,?)"
        for i in a..<tape.turns.count {
            try execute(addSQL,[.string(key.id),.integer(0),.integer(i),.bytes(try encode(tape.turns[i])),.string("")])
        }
        for i in b..<tape.pieces.count {
            let piece=tape.pieces[i]
            let text=piece.speaker >= -2 ? piece.text.folding(options:[.caseInsensitive,.diacriticInsensitive],locale:.current):""
            try execute(addSQL,[.string(key.id),.integer(1),.integer(i),.bytes(try encode(piece)),.string(text)])
        }
    }
    func read(_ key:ChatKey)throws->ThreadTape {
        let args=[SQLValue.string(key.id)]
        let decoder=PropertyListDecoder()
        guard let bytes=try first("SELECT header FROM rooms WHERE thread=?",args),
              let summary=try first("SELECT summary FROM rooms WHERE thread=?",args) else {throw ModelProblem("此会话不存在。")}
        let head=try decoder.decode(ChatSummary.self,from:summary)
        var tape=try decoder.decode(ThreadTape.self,from:bytes)
        try execute("SELECT kind,n,body FROM segments WHERE thread=? ORDER BY kind,n",args){stmt in
            let n=Int(sqlite3_column_int64(stmt,1))
            let data=try Self.data(stmt,2)
            switch sqlite3_column_int(stmt,0) {
            case 0 where n==tape.turns.count: tape.turns.append(try decoder.decode([String:String].self,from:data))
            case 1 where n==tape.pieces.count: tape.pieces.append(try decoder.decode(DialoguePiece.self,from:data))
            default: throw ModelProblem("会话顺序异常。")
            }
        }
        guard head.key==key,head.count==tape.turns.count+tape.pieces.count else {throw ModelProblem("会话校验失败。")}
        return tape
    }
    func checkpoint(_ id:String)throws->ChatCheckpoint {
        guard let bytes=try first("SELECT body FROM saves WHERE id=?",[.string(id)]) else {throw ModelProblem("该存档已移除。")}
        return try PropertyListDecoder().decode(ChatCheckpoint.self,from:bytes)
    }
    func latest(_ key:ChatKey)throws->ChatCheckpoint? {
        var result:ChatCheckpoint?
        try execute("SELECT summary,body FROM saves WHERE thread=? ORDER BY rowid DESC",[.string(key.id)]) { s in
            guard result==nil else {return}
            let meta=try PropertyListDecoder().decode(SavedChat.self,from:Self.data(s))
            guard !meta.beforeRestore else {return}
            result=try PropertyListDecoder().decode(ChatCheckpoint.self,from:Self.data(s,1))
        }
        return result
    }

    // A failure rolls back the whole import. The old .thread files stay untouched.
    func prepare(_ folder:URL)throws {
        try execute("PRAGMA journal_mode=WAL")
        try execute("PRAGMA synchronous=FULL")
        try execute("CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,v BLOB NOT NULL)")
        try execute("CREATE TABLE IF NOT EXISTS rooms(thread TEXT PRIMARY KEY,summary BLOB NOT NULL,header BLOB NOT NULL)")
        try execute("CREATE TABLE IF NOT EXISTS segments(thread TEXT,kind INTEGER,n INTEGER,body BLOB NOT NULL,plain TEXT,PRIMARY KEY(thread,kind,n)) WITHOUT ROWID")
        try execute("CREATE TABLE IF NOT EXISTS saves(id TEXT UNIQUE,thread TEXT NOT NULL,summary BLOB NOT NULL,body BLOB NOT NULL)")
        try execute("CREATE INDEX IF NOT EXISTS saveByChat ON saves(thread)")
        if let v=try first("SELECT v FROM meta WHERE k='schema'") {
            guard v==Data([1]) else {throw ModelProblem("此会话数据库来自更高版本。")}
            return
        }
        try write {
            let legacy=folder.appendingPathComponent("index.plist")
            let fm=FileManager.default
            var index=ChatIndex()
            let decoder=PropertyListDecoder()
            if fm.fileExists(atPath:legacy.path) {
                let raw=try Data(contentsOf:legacy)
                if let meta=try? decoder.decode(ChatIndex.self,from:raw) {index=meta}
                else {try execute("INSERT INTO meta(k,v) VALUES('damagedIndex',?)",[.bytes(Data([1]))])}
            }
            for name in try fm.contentsOfDirectory(atPath:folder.path) where name.hasSuffix(".thread") {
                let parts=name.split(separator:".")
                guard parts.count==3,let w=Int(parts[0]),let p=Int(parts[1]),w>=0,p>=0 else {continue}
                let key=ChatKey(world:w,person:p)
                if index.hidden.contains(key) {continue}
                let raw=try Data(contentsOf:folder.appendingPathComponent(name))
                guard let row=try? decoder.decode(LegacyRecord.self,from:raw) else {
                    var bad=index.damaged ?? Set<ChatKey>();bad.insert(key);index.damaged=bad
                    continue
                }
                var tape=row.tape
                tape.ensureTurnIDs()
                try put(ChatSummary(key,tape),tape,prior:nil,revision:nil)
                let check=try read(key)
                guard check.turns==tape.turns,check.pieces.map(\.id)==tape.pieces.map(\.id) else {throw ModelProblem("迁移会话校验失败。")}
                if var snapshot=row.checkpoint {
                    snapshot.ensureTurnIDs()
                    let context=ChatContext(speaker:index.speakers[key],note:index.notes[key],draft:index.drafts[key],plan:nil)
                    try add(ChatCheckpoint(key:key,tape:snapshot,context:context))
                }
            }
            try saveIndex(index)
            try execute("INSERT INTO meta(k,v) VALUES('schema',?)",[.bytes(Data([1]))])
        }
    }

    func catalog()throws->ChatRecovery {
        let decoder=PropertyListDecoder()
        var out=ChatRecovery()
        out.indexRecovered=try first("SELECT v FROM meta WHERE k='damagedIndex'") != nil
        if let bytes=try first("SELECT v FROM meta WHERE k='index'") {
            if let index=try? decoder.decode(ChatIndex.self,from:bytes) {out.meta=index}
            else {out.indexRecovered=true}
        }
        var broken=out.meta.damaged ?? []
        try execute("SELECT thread,summary FROM rooms"){s in
            let id=Self.text(s)
            if let info=try? decoder.decode(ChatSummary.self,from:Self.data(s,1)),info.key.id==id {
                out.summaries[info.key]=info
            } else {out.indexRecovered=true}
        }
        try execute("SELECT summary FROM saves ORDER BY rowid DESC"){s in
            if let item=try? decoder.decode(SavedChat.self,from:Self.data(s)) {
                out.checkpoints.append(item)
                if !item.beforeRestore,out.meta.saved[item.key.world]==nil {out.meta.saved[item.key.world]=item.key}
            } else {out.indexRecovered=true}
        }
        // Tiny payloads may be prefetched. No startup work proportional to history length.
        for item in out.summaries.values.sorted(by:{($0.updated ?? .distantPast)>($1.updated ?? .distantPast)}).prefix(2) where item.count <= 32 {
            do {
                out.warm[item.key]=try read(item.key)
                out.warmCheckpoints[item.key]=try? latest(item.key)
            } catch {broken.insert(item.key)}
        }
        out.meta.damaged=broken
        return out
    }
}


// SQLite work, schema migration and plist decoding never run on the UI executor.
// The connection is opened and accessed exclusively on the serial queue below.
final class ChatFiles: @unchecked Sendable {
    let directory:URL
    let queue=DispatchQueue(label:"app.dujie.chunting.conversations",qos:.userInitiated)
    private var db:ConversationDB?
    init(at path:URL) {directory=path}
    private func open()throws->ConversationDB {
        dispatchPrecondition(condition:.onQueue(queue))
        if let db {return db}
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true)
        let path=directory.appendingPathComponent("conversations-v9.sqlite")
        let handle=try ConversationDB(path)
        try handle.prepare(directory)
        db=handle
        return handle
    }
    private func read<T>(_ work:@escaping (ConversationDB)throws->T)async throws->T {
        try await withCheckedThrowingContinuation { continuation in
            queue.async {
                do {continuation.resume(returning:try work(self.open()))}
                catch {continuation.resume(throwing:error)}
            }
        }
    }
    func load()async throws->ChatRecovery {
        try await read {try $0.catalog()}
    }
    func readRoom(_ key:ChatKey)async throws->(ThreadTape,ChatCheckpoint?) {
        try await read {db in
            let tape=try db.read(key)
            return (tape,try? db.latest(key))
        }
    }
    func saved(_ id:String)async throws->ChatCheckpoint {try await read {try $0.checkpoint(id)}}
    func fullText(_ needle:String)async throws->[ChatKey:DialoguePiece] {
        let normalized=needle.folding(options:[.caseInsensitive,.diacriticInsensitive],locale:.current)
        return try await read {db in
            var result=[ChatKey:DialoguePiece]()
            let sql="""
            SELECT r.summary,s.body FROM rooms r
            JOIN segments s ON r.thread=s.thread AND s.kind=1
            WHERE s.n=(SELECT MAX(n) FROM segments h WHERE h.thread=r.thread AND h.kind=1 AND instr(h.plain,?)>0)
            """
            try db.execute(sql,[.string(normalized)]) { stmt in
                let d=PropertyListDecoder()
                if let info=try? d.decode(ChatSummary.self,from:ConversationDB.data(stmt)),
                   let piece=try? d.decode(DialoguePiece.self,from:ConversationDB.data(stmt,1)) {
                    result[info.key]=piece
                }
            }
            return result
        }
    }
    func commit(_ index:ChatIndex,summary:ChatSummary?=nil,tape:ThreadTape?=nil,prior:ThreadTape?=nil,revision:String?=nil,
                save:ChatCheckpoint?=nil,erasing:ChatKey?=nil,removing:String?=nil,completion:@escaping @MainActor (Bool)->Void) {
        queue.async {
            do {
                let db=try self.open()
                try db.write {
                    if let erasing {try db.remove(erasing)}
                    if let removing {try db.execute("DELETE FROM saves WHERE id=?",[.string(removing)])}
                    if let summary,let tape {try db.put(summary,tape,prior:prior,revision:revision)}
                    if let save {try db.add(save)}
                    try db.saveIndex(index)
                }
                DispatchQueue.main.async { completion(true) }
            } catch {
                DispatchQueue.main.async { completion(false) }
            }
        }
    }
    func export(_ id:String)async throws->URL {
        try await read {db in
            let copy=try db.checkpoint(id)
            return try Self.packageURL(db.encode(copy))
        }
    }
    func loadExternal(_ file:URL)async throws->ChatPackage {
        guard file.isFileURL else {throw ModelProblem("请选择本机或 iCloud 中的存档。")}
        let allow=file.startAccessingSecurityScopedResource()
        defer {if allow {file.stopAccessingSecurityScopedResource()}}
        return try await Task.detached(priority:.userInitiated) {
            let meta=try file.resourceValues(forKeys:[.isRegularFileKey,.fileSizeKey,.isSymbolicLinkKey])
            guard meta.isRegularFile==true,meta.isSymbolicLink != true,(meta.fileSize ?? 0)<=128*1024*1024 else {
                throw ModelProblem("请选择不超过 128 MB 的春庭存档。")
            }
            let bytes=try Data(contentsOf:file,options:.mappedIfSafe)
            guard bytes.count<=128*1024*1024 else {throw ModelProblem("备份超过 128 MB。")}
            if let batch=try? PropertyListDecoder().decode(ChatPackage.self,from:bytes){return batch}
            guard let saved=try? PropertyListDecoder().decode(ChatCheckpoint.self,from:bytes) else {
                throw ModelProblem("请选择有效的春庭 .chats 会话存档。")
            }
            return ChatPackage(current:[saved])
        }.value
    }
}


struct ChatPackage:Codable {
    var version=1
    var current:[ChatCheckpoint]
    var saves:[ChatCheckpoint]=[]
}

extension ChatFiles {
    func exportAll(contexts:[ChatKey:ChatContext])async throws->URL {
        try await read {db in
            let package=try db.write { ()throws->ChatPackage in
                var result=ChatPackage(current:[])
                for (key,context) in contexts {
                    let tape=try db.read(key)
                    result.current.append(ChatCheckpoint(key:key,tape:tape,context:context))
                }
                try db.execute("SELECT body FROM saves ORDER BY rowid DESC") {s in
                    let copy=try PropertyListDecoder().decode(ChatCheckpoint.self,from:ConversationDB.data(s))
                    if contexts[copy.info.key] != nil {result.saves.append(copy)}
                }
                return result
            }
            return try Self.packageURL(db.encode(package))
        }
    }
    private static func packageURL(_ data:Data)throws->URL {
        guard data.count<=128*1024*1024 else {throw ModelProblem("备份超过 128 MB，请分开导出单份存档。")}
        let folder=FileManager.default.temporaryDirectory.appendingPathComponent("ChatExports")
        try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true)
        let url=folder.appendingPathComponent("春庭存档-\(UUID().uuidString.prefix(8)).chats")
        try data.write(to:url,options:[.atomic,.completeFileProtection])
        return url
    }
    func restore(_ rows:[(ChatSummary,ThreadTape)],saves:[ChatCheckpoint],index:ChatIndex)async throws {
        try await read {db in
            try db.write {
                for (summary,tape) in rows {
                    guard try db.first("SELECT summary FROM rooms WHERE thread=?",[.string(summary.key.id)])==nil else {
                        throw ModelProblem("副本编号重复，请重新导入。")
                    }
                    try db.put(summary,tape,prior:nil,revision:nil)
                    let check=try db.read(summary.key)
                    guard check.turns==tape.turns,check.pieces.map(\.id)==tape.pieces.map(\.id) else {
                        throw ModelProblem("会话副本校验失败。")
                    }
                }
                for save in saves.reversed() {try db.add(save)}
                try db.saveIndex(index)
            }
        }
    }
}

#if PREVIEW_CAPTURE
@MainActor enum ChatDatabaseChecks {
    static func run() async throws {
        let path=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:path,withIntermediateDirectories:true)
        defer {try? FileManager.default.removeItem(at:path)}
        let a=ChatKey(world:0,person:0)
        let b=ChatKey(world:0,person:1)
        let file=path.appendingPathComponent("0.0.thread")
        var tape=ThreadTape(pieces:[])
        for i in 0..<36 {
            let text=i==8 ? "渡口凭证":"旅人 \(i)"
            tape.pieces.append(DialoguePiece(i%2==0 ? -2:0,text))
            tape.turns.append(["role":i%2==0 ? "user":"assistant","content":text])
        }
        let payload=try PropertyListEncoder().encode(LegacyRecord(tape:tape,checkpoint:tape))
        try payload.write(to:file)
        try Data([1,3]).write(to:path.appendingPathComponent("0.1.thread"))
        let store=ChatArchive(folder:path)
        try await store.load()
        precondition(store.needsLoad(a) && store.damaged.contains(b))
        await store.fetch(a)
        guard var loaded=store.threads[a] else {throw ModelProblem("旧会话迁移失败。")}
        precondition(loaded.turns.count==36 && loaded.turns.allSatisfy{$0["id"] != nil})
        precondition(loaded.pieces[8].turnID==loaded.turns[8]["id"])
        let hits=try await store.files.fullText("凭证")
        precondition(hits[a]?.id==tape.pieces[8].id)
        loaded.pieces.append(DialoguePiece(-1,"新事件"))
        store.replace(a,with:loaded)
        let app=Studio()
        store.speaker(a,1)
        let ok:Bool=await withCheckedContinuation { reply in
            store.save(a,app:app){reply.resume(returning:$0)}
        }
        precondition(ok && store.savedChats.count==2)
        let restored=ChatArchive(folder:path)
        try await restored.load()
        await restored.fetch(a)
        precondition(restored.speaker(a)==1 && restored.bookmarks[a]?.pieces.last?.text=="新事件")
        guard restored.savedChats.first?.actors?.contains(1)==true else {
            throw ModelProblem("存档中的发言人未受删除保护。")
        }
        var plan=JourneyPlan()
        plan.members=[0,1]
        plan.second=2
        plan.guests=[JourneyGuest(name:"测试",occupation:"药师",knowledge:"",promoted:3)]
        plan.presetID="missing-"+UUID().uuidString
        let context=ChatContext(speaker:1,note:"测试",draft:nil,plan:plan)
        let onlySaved=ChatCheckpoint(key:a,tape:loaded,context:context)
        guard onlySaved.info.actors==Set([0,1,2,3]),!plan.useAvailablePreset(for:a),plan.presetID==nil else {
            throw ModelProblem("存档角色保护或已移除预设回退失败。")
        }
        let unchanged=try Data(contentsOf:file)
        precondition(unchanged==payload)
        let exported=try await restored.files.exportAll(contexts:[a:ChatContext(speaker:1,note:nil,draft:nil,plan:nil)])
        defer {try? FileManager.default.removeItem(at:exported)}
        let pack=try await restored.files.loadExternal(exported)
        precondition(pack.current.count==1 && pack.saves.count==2)
        let fork=ChatKey(world:0,person:0,journey:UUID().uuidString)
        try await restored.files.restore([(ChatSummary(fork,loaded),loaded)],saves:[],index:ChatIndex())
        let roundtrip=try await restored.files.readRoom(fork)
        precondition(roundtrip.0.turns==loaded.turns && roundtrip.0.pieces.count==37)
        do {
            try await restored.files.restore([(ChatSummary(b,loaded),loaded),(ChatSummary(fork,loaded),loaded)],saves:[],index:ChatIndex())
            throw ModelProblem("重复副本未被阻止。")
        } catch {
            let checked=try await restored.files.load()
            precondition(checked.summaries[b]==nil && checked.summaries[fork] != nil)
        }
    }
}
#endif
