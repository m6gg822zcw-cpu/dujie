import Foundation
import SwiftUI

struct ChatKey: Hashable, Identifiable, Codable {
    let world: Int
    let person: Int
    var journey: String? = nil
    var id: String { "\(world).\(person)" + (journey.map { "." + $0 } ?? "") }
    var room: StoryRoom { StoryRoom(world: world, person: person, journey:journey) }
}

struct ThreadTape: Codable {
    var pieces: [DialoguePiece]
    var updated: Date?
    var takes = 0
    var turns = [[String:String]]()
    var pending: RequestDraft? = nil

    // Old thread files had no raw-message IDs. Assign permanent IDs at migration,
    // leaving auto-generated scenery and notes out of the dialogue mapping.
    mutating func ensureTurnIDs() {
        var seen=Set<String>()
        for i in turns.indices {
            if let id=turns[i]["id"], !id.isEmpty,seen.insert(id).inserted {continue}
            let id=UUID().uuidString
            turns[i]["id"]=id
            seen.insert(id)
        }
        guard !turns.isEmpty else { return }
        var cursor=0
        for i in pieces.indices where pieces[i].speaker >= -2 {
            let piece=pieces[i]
            if let expected=piece.turnID,seen.contains(expected) {
                if cursor<turns.count,turns[cursor]["id"] != expected,
                   let next=turns[cursor...].firstIndex(where:{$0["id"]==expected}) {cursor=next}
                continue
            }
            let role=piece.speaker == -2 ? "user":"assistant"
            var next=cursor
            while next<turns.count,turns[next]["role"] != role {next+=1}
            guard next<turns.count else {continue}
            cursor=next
            pieces[i].turnID=turns[next]["id"]
            if role=="user" && i+1<pieces.count && pieces[i+1].speaker != -2 {cursor+=1}
        }
    }
}

struct ChatIndex: Codable {
    var pinned: Set<ChatKey> = [.init(world: 0, person: 0)]
    var hidden = Set<ChatKey>()
    var unread = Set<ChatKey>()
    var notes = [ChatKey:String]()
    var drafts = [ChatKey:String]()
    var lastVisited = [ChatKey:Date]()
    var speakers = [ChatKey:Int]()
    var saved = [Int:ChatKey]()
    var damaged: Set<ChatKey>? = nil
}


@MainActor final class ChatLive:ObservableObject {
    fileprivate var partial = ""
    @Published var rendered=[DialoguePiece]()
    @Published var revision=0
    @Published var interrupted=""
    fileprivate var plan:RequestDraft?
    fileprivate var trace:UUID?
    fileprivate var lastSnapshot:TimeInterval=0
    private var parser=DialogueStream()
    fileprivate var usesNetwork=false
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
                let seed=self.parser
                let (next,batch)=await Task.detached(priority:.userInitiated) {
                    var next=seed
                    let pieces=next.render(raw,actor:activeActor,cast:cast)
                    return (next,pieces)
                }.value
                guard self.token==generation,!Task.isCancelled else {return}
                self.parser=next
                self.rendered=batch
                if !batch.isEmpty {RequestLog.shared.rendered(self.trace)}
                self.revision += 1
                try? await Task.sleep(nanoseconds:45_000_000)
                if raw.utf8.count==self.partial.utf8.count {break}
            }
            if self.token==generation && !Task.isCancelled { self.renderJob=nil }
        }
    }
    func recover(_ tape:ThreadTape?) {
        guard !running else {return}
        retry=nil
        plan=nil
        interrupted=""
        error=""
        alternate=0
        guard let tape else {return}
        guard let draft=tape.pending,let base=draft.base(from:tape) else {
            guard let last=tape.turns.last,last["role"]=="assistant",let id=last["id"],
                  let lead=Int(last["actor"] ?? ""),tape.pieces.last?.turnID==id,
                  let first=tape.pieces.firstIndex(where:{$0.turnID==id}),
                  let user=tape.turns.last(where:{$0["role"]=="user"}),
                  let source=user["content"],let userID=user["id"] else {return}
            let previous=tape.turns.dropLast().last
            let item=RequestDraft(actor:lead,next:nil,followUp:previous?["role"]=="assistant",
                turnCount:tape.turns.count-1,pieceCount:first,text:"",failure:"",
                source:user["original"] ?? source,submitted:source,multi:last["multi"]=="1",
                pendingID:UUID().uuidString,userID:userID)
            actor=lead
            plan=item
            retry=item.base(from:tape)
            return
        }
        plan=draft
        actor=draft.actor
        retry=base
        interrupted=draft.text
        error=draft.failure.isEmpty ? "上次生成未完成，可重新生成。":draft.failure
    }
    func clear() {
        renderJob?.cancel()
        renderJob=nil
        parser=DialogueStream()
        rendered=[]
        partial=""
        trace=nil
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
    static let shared=ChatArchive()
    let files:ChatFiles
    @Published private var index=ChatIndex()
    @Published private(set) var threads=[ChatKey:ThreadTape]()
    @Published private(set) var bookmarks=[ChatKey:ThreadTape]()
    @Published private(set) var savedChats=[SavedChat]()
    @Published private(set) var busy=Set<ChatKey>()
    @Published private(set) var damaged=Set<ChatKey>()
    @Published private(set) var indexRecovered=false
    @Published private(set) var summaries=[ChatKey:ChatSummary]()
    @Published private(set) var hits=[ChatKey:DialoguePiece]()
    @Published var storageFailure=false
    private var savedContexts=[ChatKey:ChatContext]()
    private var sessions=[ChatKey:ChatLive]()
    private var scheduled:Task<Void,Never>?
    private var lookup:Task<Void,Never>?
    private var searchText=""
    private var dirty=Set<ChatKey>()
    private var mutations=[ChatKey:UUID]()
    private(set) var visible:ChatKey?
    weak var deck:ChatDeck?
    var requestedCheckpoint:ChatKey?

    init(folder:URL?=nil) {
        let base=URL.applicationSupportDirectory.appendingPathComponent("Chats-v1",isDirectory:true)
        files=ChatFiles(at:folder ?? base)
    }
    func load() async throws {
        let recovered=try await files.load()
        index=recovered.meta
        indexRecovered=recovered.indexRecovered
        summaries=recovered.summaries
        savedChats=recovered.checkpoints
        damaged=index.damaged ?? []
        threads=recovered.warm
        bookmarks=recovered.warmCheckpoints.mapValues(\.tape)
        savedContexts=recovered.warmCheckpoints.mapValues(\.context)
    }
    func needsLoad(_ key:ChatKey)->Bool {
        summaries[key] != nil && threads[key]==nil && !damaged.contains(key) && !index.hidden.contains(key)
    }
    func fetch(_ key:ChatKey)async {
        guard needsLoad(key),let rev=summaries[key]?.revision else {return}
        do {
            let (tape,checkpoint)=try await files.readRoom(key)
            guard rev==summaries[key]?.revision,needsLoad(key) else {return}
            if let checkpoint {bookmarks[key]=checkpoint.tape;savedContexts[key]=checkpoint.context}
            threads[key]=tape
            if let live=sessions[key],!live.running {live.recover(tape)}
            prune(except:key)
        }catch{
            if rev==summaries[key]?.revision,needsLoad(key) {damaged.insert(key)}
        }
    }
    private func prune(except current:ChatKey) {
        let stale=threads.keys.filter {k in
            k != current && k != visible && !busy.contains(k) && !dirty.contains(k) && sessions[k]?.running != true && mutations[k]==nil
        }.sorted{activity($0)>activity($1)}
        for k in stale.dropFirst(5) {
            threads[k]=nil
            bookmarks[k]=nil
            savedContexts[k]=nil
            sessions[k]=nil
        }
    }
    func session(_ key:ChatKey)->ChatLive {
        if let existing=sessions[key] {return existing}
        let fresh=ChatLive()
        fresh.recover(threads[key])
        sessions[key]=fresh
        return fresh
    }

    func flush() {
        scheduled?.cancel()
        scheduled=nil
        for key in Array(dirty) {
            if let tape=threads[key] {replace(key,with:tape)}
        }
        files.commit(index){[weak self] ok in if !ok {self?.storageFailure=true}}
    }
    private func changed(){
        scheduled?.cancel()
        scheduled=Task { [weak self] in
            do {try await Task.sleep(nanoseconds:310_000_000)}catch{return}
            self?.flush()
        }
    }
    func note(_ key:ChatKey)->String {index.notes[key] ?? ""}
    func note(_ key:ChatKey,_ text:String) {index.notes[key]=text;changed()}
    func draft(_ key:ChatKey)->String {index.drafts[key] ?? ""}
    func draft(_ key:ChatKey,_ text:String) {index.drafts[key]=text.isEmpty ? nil:text;changed()}
    func speaker(_ key:ChatKey)->Int {index.speakers[key] ?? key.person}
    func speaker(_ key:ChatKey,_ person:Int) {index.speakers[key]=person;changed()}
    var pinned:Set<ChatKey> {index.pinned}
    var unread:Set<ChatKey> {index.unread}
    func visit(_ key:ChatKey) {
        visible=key
        index.hidden.remove(key)
        index.unread.remove(key)
        index.lastVisited[key]=Date()
        changed()
    }
    func leave(_ key:ChatKey) {
        if visible==key {visible=nil}
        flush()
    }
    func favorite(_ key:ChatKey) {
        if index.pinned.contains(key) {index.pinned.remove(key)} else {index.pinned.insert(key)}
        changed()
    }
    func references(world:Int)->Bool {
        summaries.keys.contains{$0.world==world} || damaged.contains{$0.world==world}
            || savedChats.contains{$0.key.world==world} || index.drafts.keys.contains{$0.world==world}
    }
    func references(person:Int)->Bool {
        summaries.contains{$0.key.person==person || $0.value.actors.contains(person)}
            || index.speakers.values.contains(person) || damaged.contains{$0.person==person}
            || savedChats.contains{$0.key.person==person || $0.actors?.contains(person)==true}
            || index.drafts.keys.contains{$0.person==person}
            || JourneyBook.shared.plans.values.contains{$0.referencedActors.contains(person)}
    }
    private func refreshSaved(_ world:Int,app:Studio) {
        if let recent=savedChats.first(where:{$0.key.world==world && !$0.beforeRestore}) {
            index.saved[world]=recent.key
            app.saves.removeAll{$0==world}
            app.saves.insert(world,at:0)
        } else {
            index.saved[world]=nil
            app.saves.removeAll{$0==world}
        }
        app.flushLibrary()
    }
    func erase(_ key:ChatKey,app:Studio) {
        if let live=sessions.removeValue(forKey:key) {
            live.token=UUID()
            live.writing?.cancel()
            live.writing=nil
        }
        mutations[key]=nil
        dirty.remove(key)
        busy.remove(key)
        index.hidden.insert(key)
        index.pinned.remove(key)
        index.unread.remove(key)
        index.drafts[key]=nil
        index.notes[key]=nil
        index.lastVisited[key]=nil
        index.speakers[key]=nil
        let world=key.world
        let wasSaved=index.saved[world]==key || (index.saved[world]==nil && key.journey==nil &&
            app.worlds.indices.contains(world) && app.worlds[world].members.first==key.person)
        savedChats.removeAll{$0.key==key}
        if wasSaved {refreshSaved(world,app:app)}
        damaged.remove(key);index.damaged=damaged
        bookmarks[key]=nil
        savedContexts[key]=nil
        threads[key]=nil
        summaries[key]=nil
        hits[key]=nil
        files.commit(index,erasing:key){[weak self] ok in
            guard let self else {return}
            if ok {
                guard self.index.hidden.contains(key) else {return}
                RequestLog.shared.samples.removeAll{$0.key==key}
                Compendium.eraseAutomatic(room:key.room)
                do {try JourneyBook.shared.remove(key)} catch {self.storageFailure=true}
            } else {
                self.storageFailure=true
                app.notice("未能删除会话，请重新打开后再试。")
            }
        }
    }
    private func context(_ key:ChatKey)->ChatContext {
        ChatContext(speaker:speaker(key),note:index.notes[key],draft:index.drafts[key],plan:JourneyBook.shared.plan(key))
    }
    func save(_ key:ChatKey,app:Studio,completion:((Bool)->Void)?=nil) {
        guard let tape=threads[key],!busy.contains(key),mutations[key]==nil else {completion?(false);return}
        let snapshot=ChatCheckpoint(key:key,tape:tape,context:context(key))
        let token=UUID()
        mutations[key]=token
        let previous=index.saved[key.world]
        index.saved[key.world]=key
        let summary=summaries[key] ?? ChatSummary(key,tape)
        files.commit(index,summary:summary,tape:tape,prior:tape,revision:summaries[key]?.revision,save:snapshot){[weak self] ok in
            guard let self,self.mutations[key]==token else {completion?(false);return}
            self.mutations[key]=nil
            guard ok else {
                if self.index.saved[key.world]==key {self.index.saved[key.world]=previous}
                self.storageFailure=true
                completion?(false)
                return
            }
            self.bookmarks[key]=tape
            self.savedContexts[key]=snapshot.context
            self.savedChats.insert(snapshot.info,at:0)
            self.refreshSaved(key.world,app:app)
            completion?(true)
        }
    }
    func removeSave(_ id:String,app:Studio)async throws {
        guard let old=savedChats.first(where:{$0.id==id}),mutations[old.key]==nil else {throw ModelProblem("正在保存，稍后再试。")}
        let key=old.key
        let token=UUID()
        mutations[key]=token
        defer {if mutations[key]==token {mutations[key]=nil}}
        let remaining=savedChats.filter{$0.id != id && !$0.beforeRestore}
        let next=remaining.first(where:{$0.key==key})
        let copy:ChatCheckpoint?
        if let next {copy=try await files.saved(next.id)}else{copy=nil}
        guard mutations[key]==token else {throw ModelProblem("会话已改变。")}
        var meta=index
        meta.saved[key.world]=remaining.first(where:{$0.key.world==key.world})?.key
        let ok:Bool=await withCheckedContinuation { done in
            files.commit(meta,removing:id){done.resume(returning:$0)}
        }
        guard ok,mutations[key]==token else {throw ModelProblem("无法删除存档，请重试。")}
        savedChats.removeAll{$0.id==id}
        bookmarks[key]=copy?.tape
        savedContexts[key]=copy?.context
        refreshSaved(key.world,app:app)
        flush()
    }
    func resume(_ world:Int,app:Studio,checkpoint:Bool=true) {
        guard app.worlds.indices.contains(world) else {return}
        let last=index.lastVisited.filter{$0.key.world==world && !index.hidden.contains($0.key)}.max{$0.value<$1.value}?.key
        let key=checkpoint ? index.saved[world] : last
        requestedCheckpoint=checkpoint ? key:nil
        let person=key?.person ?? app.worlds[world].members.first ?? 0
        app.talk(world:world,person:person,journey:key?.journey)
    }
    private func apply(_ context:ChatContext,key:ChatKey,app:Studio)throws {
        if var plan=context.plan {
            let available=plan.useAvailablePreset(for:key)
            try JourneyBook.shared.apply(plan,for:key,app:app)
            if !available {app.notice("存档使用的预设已移除，现沿用世界设置。")}
        }
        if let character=context.speaker,app.cast.indices.contains(character),app.cast[character].removed != true {
            index.speakers[key]=character
        } else {index.speakers[key]=nil}
        index.notes[key]=context.note
        index.drafts[key]=context.draft
    }
    @discardableResult
    func restoreCheckpoint(_ key:ChatKey,app:Studio)->Bool {
        guard var copy=bookmarks[key],let present=threads[key],!busy.contains(key),mutations[key]==nil else {return false}
        let prior=ChatCheckpoint(key:key,tape:present,context:context(key),backup:true)
        do {
            if let saved=savedContexts[key] {try apply(saved,key:key,app:app)}
        }catch{app.notice(error.localizedDescription);return false}
        copy.pending=nil
        sessions[key]?.recover(copy)
        let summary=ChatSummary(key,copy)
        let revision=summaries[key]?.revision
        threads[key]=copy
        summaries[key]=summary
        let restoredTurns=copy.turns
        let token=UUID()
        mutations[key]=token
        files.commit(index,summary:summary,tape:copy,prior:present,revision:revision,save:prior){[weak self] ok in
            guard let self,self.mutations[key]==token else {return}
            self.mutations[key]=nil
            if ok {
                Compendium.rewind(room:key.room,history:restoredTurns)
                self.savedChats.insert(prior.info,at:0)
            } else {
                self.storageFailure=true
                if self.summaries[key]?.revision==summary.revision {
                    self.sessions[key]?.recover(present)
                    self.threads[key]=present
                    self.summaries[key]=ChatSummary(key,present)
                    try? self.apply(prior.context,key:key,app:app)
                }
                app.notice("未能提交回档，原会话仍在。")
            }
        }
        return true
    }
    func exportAll()async throws -> URL {
        let available=summaries.keys.filter{!damaged.contains($0)}
        guard !available.isEmpty else {throw ModelProblem("暂无可导出的会话。")}
        guard dirty.isEmpty else {throw ModelProblem("有会话尚未写入，请检查可用空间后重试。")}
        let contexts=Dictionary(uniqueKeysWithValues:available.map{($0,context($0))})
        return try await files.exportAll(contexts:contexts)
    }
    func importSave(_ package:ChatPackage,app:Studio)async throws->ChatKey {
        guard package.version==1,!package.current.isEmpty,
              package.current.count<=5000,package.saves.count<=10000 else {
            throw ModelProblem("存档格式无法识别或数量超过限制。")
        }
        var mapping=[ChatKey:ChatKey]()
        var contexts=[ChatKey:ChatContext]()
        var rows=[(ChatSummary,ThreadTape)]()
        var checkpoints=[ChatCheckpoint]()
        func validate(_ copy:ChatCheckpoint)throws {
            let old=copy.info.key
            guard app.worlds.indices.contains(old.world),app.cast.indices.contains(old.person),
                  app.worlds[old.world].removed != true,app.cast[old.person].removed != true,
                  copy.tape.takes>=0,copy.tape.takes<1_000_000,
                  copy.tape.pieces.allSatisfy({$0.speaker >= -4 && $0.speaker<app.cast.count &&
                     ($0.speaker != -3 || ["scene0","scene1","scene2","scene3"].contains($0.text))}),
                  Set(copy.tape.pieces.map(\.id)).count==copy.tape.pieces.count else {
                throw ModelProblem("存档内的世界、角色或消息无法匹配，请先恢复原资料。")
            }
        }
        for copy in package.current {
            try validate(copy)
            let old=copy.info.key
            guard mapping[old]==nil else {throw ModelProblem("备份包含重复的会话。")}
            let key=ChatKey(world:old.world,person:old.person,journey:UUID().uuidString)
            mapping[old]=key
            var tape=copy.tape
            tape.pending=nil
            tape.updated=Date()
            tape.ensureTurnIDs()
            rows.append((ChatSummary(key,tape),tape))
            var restored=copy.context
            var plan=restored.plan ?? JourneyPlan.defaults(key,app:app)
            plan.title+=" · 回忆"
            restored.plan=try plan.validated(key,app:app)
            contexts[key]=restored
        }
        for copy in package.saves {
            try validate(copy)
            guard let key=mapping[copy.info.key] else {throw ModelProblem("存档找不到归属会话。")}
            var tape=copy.tape
            tape.pending=nil
            tape.ensureTurnIDs()
            var entry=ChatCheckpoint(key:key,tape:tape,context:copy.context,backup:copy.info.beforeRestore)
            entry.info=SavedChat(key:key,date:copy.info.date,preview:entry.info.preview,takes:tape.takes,id:entry.info.id,beforeRestore:copy.info.beforeRestore,actors:entry.info.actors)
            checkpoints.append(entry)
        }
        guard let first=rows.first?.0.key else {throw ModelProblem("无可恢复的记录。")}
        do {
            for (key,snapshot) in contexts {
                try apply(snapshot,key:key,app:app)
                index.lastVisited[key]=Date()
            }
            try await files.restore(rows,saves:checkpoints,index:index)
        } catch {
            for key in contexts.keys {
                index.lastVisited[key]=nil
                index.notes[key]=nil;index.drafts[key]=nil;index.speakers[key]=nil
                try? JourneyBook.shared.remove(key)
                Compendium.eraseAutomatic(room:key.room)
            }
            flush()
            throw error
        }
        for (summary,_) in rows {summaries[summary.key]=summary}
        savedChats.insert(contentsOf:checkpoints.map(\.info),at:0)
        for world in Set(checkpoints.map{$0.info.key.world}) {refreshSaved(world,app:app)}
        flush()
        return first
    }

    func replace(_ key:ChatKey,with tape:ThreadTape) {
        guard !damaged.contains(key),!needsLoad(key) else {return}
        if index.hidden.contains(key) {index.hidden.remove(key);changed()}
        var normalized=tape
        if normalized.turns.last?["id"]==nil || normalized.turns.first?["id"]==nil {normalized.ensureTurnIDs()}
        let summary=ChatSummary(key,normalized)
        let prior=threads[key]
        let revision=summaries[key]?.revision
        threads[key]=normalized
        summaries[key]=summary
        dirty.remove(key)
        files.commit(index,summary:summary,tape:normalized,prior:prior,revision:revision){[weak self] ok in
            guard let self,self.summaries[key]?.revision==summary.revision else {return}
            if !ok {self.storageFailure=true; self.dirty.insert(key)}
        }
    }
    func updated(_ key:ChatKey)->Date? {summaries[key]?.updated}
    func activity(_ key:ChatKey)->Date {
        max(index.lastVisited[key] ?? .distantPast,updated(key) ?? .distantPast)
    }
    func searchHit(_ k:ChatKey)->UUID? {hits[k]?.id}
    func preview(_ k:ChatKey,matching query:String="")->String {
        if damaged.contains(k) {return "暂时无法读取这段会话"}
        let q=query.trimmingCharacters(in:.whitespacesAndNewlines)
        if !q.isEmpty,let text=hits[k]?.text,let r=text.range(of:q,options:[.caseInsensitive,.diacriticInsensitive]) {
            return "…"+String(text[..<r.lowerBound].suffix(16))+String(text[r.lowerBound...].prefix(64))
        }
        if !draft(k).isEmpty {return "草稿 · "+String(draft(k).prefix(90))}
        if busy.contains(k) {return "正在回复…"}
        if let last=summaries[k]?.last,!last.isEmpty {return last}
        return openingHints[k.world % 4]
    }
    func list(_ app:Studio,query:String)->[ChatKey] {
        var keys=Set(summaries.keys).union(damaged)
        for i in app.worlds.indices.prefix(4) {keys.insert(ChatKey(world:i,person:app.worlds[i].members.first ?? i))}
        if let visible {keys.insert(visible)}
        let q=query.trimmingCharacters(in:.whitespacesAndNewlines)
        if q != searchText {
            searchText=q
            lookup?.cancel()
            lookup=Task { [weak self] in
                guard let self else {return}
                await Task.yield()
                if Task.isCancelled {return}
                self.hits=[:]
                if q.isEmpty {return}
                do {
                    try await Task.sleep(nanoseconds:180_000_000)
                    let found=try await self.files.fullText(q)
                    if !Task.isCancelled,self.searchText==q {self.hits=found}
                }catch{}
            }
        }
        let result=keys.filter { k in
            guard app.worlds.indices.contains(k.world),app.cast.indices.contains(k.person),!index.hidden.contains(k),
                  app.worlds[k.world].removed != true,app.cast[k.person].removed != true else {return false}
            if q.isEmpty || hits[k]?.text.localizedCaseInsensitiveContains(q)==true {return true}
            let title=JourneyBook.shared.plan(k)?.title ?? ""
            return [app.worlds[k.world].name,app.cast[k.person].name,preview(k),title].contains{$0.localizedCaseInsensitiveContains(q)}
        }
        return result.sorted { x,y in
            let a=activity(x),b=activity(y)
            if a==b {return x.id<y.id}
            return a>b
        }
    }



    // The committed message is never replaced by a streaming candidate.
    // A retry can therefore fail without invalidating the prior answer.
    func isSaving(_ key:ChatKey)->Bool {mutations[key] != nil}
    func resumePartial(_ key:ChatKey,app:Studio) {
        guard let live=sessions[key],!live.running,!live.interrupted.isEmpty,let prior=live.retry else {return}
        guard ModelHub.shared.enabled else {live.error="请先启用模型接口。";return}
        start(key,actor:live.actor,history:prior,app:app,retry:true,continuation:live.interrupted)
    }
    func start(_ key:ChatKey,actor:Int,history:ThreadTape,app:Studio,retry:Bool=false,continuation:String="") {
        guard !isSaving(key) else {app.notice("正在写入存档，请稍后再试。");return}
        let live=session(key)
        guard !live.running,let last=history.turns.last,let fallback=last["content"],
              app.worlds.indices.contains(key.world) else {return}
        let previous=retry ? live.plan:nil
        let lead=previous?.actor ?? actor
        guard app.cast.indices.contains(lead),app.cast[lead].removed != true else {
            live.error="原发言人已移除，请在旅途中选择其他角色。"
            return
        }
        let journey=JourneyBook.shared.plan(key)
        let multi=previous?.multi ?? journey?.multi ?? ModelHub.shared.multi
        let requested=previous != nil ? previous?.next : journey?.second
        let second=requested.flatMap {n in
            multi && n != lead && app.cast.indices.contains(n) && app.cast[n].removed != true ? n:nil
        }
        let online=ModelHub.shared.enabled
        let stream=app.streaming
        var original=history
        original.pending=nil
        let id=original.turns.count-1
        if original.turns[id]["id"]==nil {original.turns[id]["id"]=UUID().uuidString}
        let userID=previous?.userID ?? original.turns[id]["id"] ?? ""
        let source=previous?.source ?? fallback
        let candidate=RequestDraft(actor:lead,next:online ? second:nil,followUp:previous?.followUp ?? false,
            turnCount:original.turns.count,pieceCount:original.pieces.count,text:retry ? live.interrupted:"",failure:"",source:source,
            submitted:previous?.submitted ?? source,multi:multi,pendingID:UUID().uuidString,userID:userID)
        live.token=UUID()
        let token=live.token
        live.actor=lead
        live.error=""
        live.interrupted=""
        live.clear()
        live.running=true
        live.usesNetwork=online
        live.partial=continuation
        live.plan=candidate
        live.retry=original
        live.lastSnapshot=0
        busy.insert(key)
        var staged=retry ? (threads[key] ?? original):original
        staged.pending=candidate
        replace(key,with:staged)
        flush()
        let i=key.world % 4
        let order=max(0,original.takes-1+live.alternate)
        let offlineLine=storyLines[i][order % storyLines[i].count]
        let initialCast=app.cast
        live.writing=Task { @MainActor [weak self,weak live] in
            guard let self,let live,live.token==token,!Task.isCancelled else {return}
            do {
                if online {
                    let prepared=await PluginFlow.prepare(app:app,key:key,input:source)
                    try Task.checkCancellation()
                    guard live.token==token else {return}
                    if !candidate.followUp {
                        let outgoing=continuation.isEmpty ? prepared.text:candidate.submitted
                        let changed=outgoing.trimmingCharacters(in:.whitespacesAndNewlines)
                        guard !changed.isEmpty else {throw ModelProblem("插件未返回可发送的正文，已保留原稿。")}
                        self.updateSubmitted(key,live:live,text:outgoing,cast:initialCast,isRetry:retry)
                    }
                    while let draft=live.plan {
                        try Task.checkCancellation()
                        guard live.token==token,let history=live.retry,initialCast.indices.contains(draft.actor) else {return}
                        let text:String
                        var past=multi ? RequestParts.sharedHistory(history,for:draft.actor,cast:initialCast) : history.turns
                        if draft.followUp {
                            text="由\(initialCast[draft.actor].name)承接刚才已经公开的对话，仅补充自己的回应。不代替他人作答，也不要重复上一段。"
                        } else {
                            text=draft.submitted
                            if !past.isEmpty {past.removeLast()}
                        }
                        var base=RoleText.messages(app:app,room:key.room,actor:draft.actor,previous:past,input:text)
                        if draft.next != nil,let first=base.first?["content"] {
                            base[0]["content"]=first+"\n本次为分角色轮流回应，只写\(initialCast[draft.actor].name)能感知的内容和本人的台词，其他人稍后独立回应。"
                        }
                        var compiled=try await Compendium.prepare(base,app:app,room:key.room,actor:draft.actor)
                        try Task.checkCancellation()
                        if draft.pendingID==candidate.pendingID && !continuation.isEmpty {
                            guard let index=compiled.lastIndex(where:{$0["_source"]=="玩家输入"}) else {
                                throw ModelProblem("预设缺少可续写的输入位置。")
                            }
                            compiled.insert(contentsOf:[
                                ["role":"assistant","content":continuation,"_source":"未完成稿"],
                                ["role":"user","content":"从最后一个字之后继续写本轮未完的回复，保持原有格式，不重复已有内容。","_source":"续写指令"]
                            ],at:index+1)
                        }
                        let content=compiled
                        let limit=RequestLog.shared.window
                        let output=Compendium.parameters["max_tokens"] as? Int ?? 0
                        let parts=try await Task.detached(priority:.userInitiated) {
                            try RequestParts.assemble(content,extras:prepared.context,window:limit,output:output)
                        }.value
                        try Task.checkCancellation()
                        guard live.token==token else {return}
                        guard let route=ModelHub.shared.link(for:draft.actor,multi:multi),
                              let request=try ModelHub.shared.request(actor:draft.actor,messages:parts.messages,streaming:stream,multi:multi)
                        else {throw ModelProblem("所选接口已停用，请重新选择。")}
                        let fallbackLabel=multi && ModelHub.shared.settings.roles[draft.actor]==nil ? "默认 · ":""
                        let label=initialCast[draft.actor].name+" · "+fallbackLabel+route.label+" / "+route.model
                        let trace=RequestLog.shared.begin(request,key:key,label:label,parts:parts,stream:stream)
                        live.trace=trace
                        try await RoleTransport.receive(request,streaming:stream,timing:{ stats in
                            RequestLog.shared.complete(trace,stats)
                        }) { delta in
                            guard live.token==token,!Task.isCancelled else {return}
                            live.feed(delta,cast:initialCast)
                            let now=ProcessInfo.processInfo.systemUptime
                            if now-live.lastSnapshot>1 {
                                live.lastSnapshot=now
                                self.stageDraft(key,live:live,problem:"")
                            }
                        }
                        try Task.checkCancellation()
                        guard live.token==token else {return}
                        let raw=live.partial
                        let display=Compendium.display(raw,world:key.world)
                        let pieces=await Task.detached(priority:.userInitiated) {
                            RoleText.display(display,actor:draft.actor,cast:initialCast)
                        }.value
                        try Task.checkCancellation()
                        guard live.token==token else {return}
                        guard !pieces.isEmpty else {throw ModelProblem("回复没有可显示的正文，请检查显示规则。")}
                        RequestLog.shared.rendered(trace)
                        let saved=self.commitCandidate(key,live:live,draft:draft,pieces:pieces,raw:raw,app:app,remember:true)
                        if let next=draft.next {
                            var another=draft
                            another.actor=next
                            another.followUp=true
                            another.next=nil
                            another.turnCount=saved.turns.count
                            another.pieceCount=saved.pieces.count
                            another.pendingID=UUID().uuidString
                            another.text=""
                            another.failure=""
                            live.clear()
                            live.retry=saved
                            live.plan=another
                            live.actor=next
                            live.lastSnapshot=0
                            self.stageDraft(key,live:live,problem:"")
                        } else {
                            self.end(key,live:live)
                            await PluginFlow.finish(app:app,key:key,event:"success",content:raw)
                            return
                        }
                    }
                } else {
                    try await Task.sleep(nanoseconds:280_000_000)
                    if stream {
                        for c in offlineLine {
                            try Task.checkCancellation()
                            guard live.token==token else {return}
                            live.feed(String(c),cast:initialCast)
                            try await Task.sleep(nanoseconds:53_000_000)
                        }
                    } else {live.feed(offlineLine,cast:initialCast)}
                    try Task.checkCancellation()
                    guard live.token==token else {return}
                    let guest=journey?.randomNPC ?? app.guestWorlds.contains(key.world)
                    let take=history.takes
                    let stage:String
                    if guest && (take==1 || take%3==0) {
                        let visitor=journey?.encounter(take:take) ?? "一位挑灯的小贩"
                        stage=visitor+"，正向你走来。"
                    } else {stage=sceneBeats[i][(order+1)%2]}
                    let lines=[DialoguePiece(-1,stage),DialoguePiece(lead,offlineLine)]
                    _=self.commitCandidate(key,live:live,draft:candidate,pieces:lines,raw:offlineLine,app:app,remember:false)
                    self.end(key,live:live)
                }
            } catch {
                guard live.token==token,!Task.isCancelled else {return}
                let raw=live.partial
                let prefix=live.plan?.followUp==true ? "前一位回复已保存。":""
                self.interrupt(key,live:live,problem:prefix+error.localizedDescription)
                if online {await PluginFlow.finish(app:app,key:key,event:"error",content:raw)}
            }
        }
    }
    private func updateSubmitted(_ key:ChatKey,live:ChatLive,text:String,cast:[Person],isRetry:Bool) {
        guard var plan=live.plan,var base=live.retry,let n=base.turns.indices.last else {return}
        let old=base.turns[n]["content"]
        plan.submitted=text
        if old != text {
            base.turns[n]["original"]=plan.source
            base.turns[n]["content"]=text
            if let first=base.pieces.firstIndex(where:{$0.turnID==plan.userID}) {
                var updated=RoleText.player(text,cast:cast)
                for j in updated.indices {updated[j].turnID=plan.userID}
                base.pieces.removeAll{$0.turnID==plan.userID}
                base.pieces.insert(contentsOf:updated,at:first)
                plan.pieceCount=base.pieces.count
            }
        }
        live.retry=base
        live.plan=plan
        if !isRetry && old != text {
            base.pending=plan
            replace(key,with:base)
        }
    }
    private func stageDraft(_ key:ChatKey,live:ChatLive,problem:String) {
        guard var draft=live.plan,var stored=threads[key] else {return}
        if !live.partial.isEmpty {draft.text=live.partial}
        draft.failure=problem
        stored.pending=draft
        replace(key,with:stored)
    }
    private func commitCandidate(_ key:ChatKey,live:ChatLive,draft:RequestDraft,pieces:[DialoguePiece],raw:String,app:Studio,remember:Bool)->ThreadTape {
        guard var tape=live.retry else {return threads[key] ?? ThreadTape(pieces:[])}
        if let existing=threads[key],existing.turns.count>tape.turns.count {
            Compendium.rewind(room:key.room,history:tape.turns)
        }
        var visibleParts=pieces
        for i in visibleParts.indices {visibleParts[i].turnID=draft.pendingID}
        tape.pieces.append(contentsOf:visibleParts)
        tape.turns.append(["id":draft.pendingID,"role":"assistant","actor":String(draft.actor),"multi":draft.multi ? "1":"0","content":raw])
        tape.pending=nil
        tape.updated=Date()
        replace(key,with:tape)
        if remember {Compendium.remember(tape.turns,room:key.room,world:app.worlds[key.world].name)}
        if key != visible {index.unread.insert(key);changed()}
        return tape
    }
    private func end(_ key:ChatKey,live:ChatLive) {
        live.token=UUID()
        live.writing=nil
        live.running=false
        live.clear()
        busy.remove(key)
    }
    private func interrupt(_ key:ChatKey,live:ChatLive,problem:String) {
        stageDraft(key,live:live,problem:problem)
        live.error=problem
        live.interrupted=live.partial.isEmpty ? (live.plan?.text ?? "") : live.partial
        end(key,live:live)
    }
    func stop(_ key:ChatKey,app:Studio) {
        guard let live=sessions[key],live.running else {return}
        live.writing?.cancel()
        let raw=live.partial
        interrupt(key,live:live,problem:raw.isEmpty ? "已停止生成。":"已停止，未完成稿未加入对话。")
        if live.usesNetwork {
            Task {await PluginFlow.finish(app:app,key:key,event:"cancelled",content:raw)}
        }
    }
    func acceptPartial(_ key:ChatKey,app:Studio) {
        guard let live=sessions[key],!live.running,let draft=live.plan,!live.interrupted.isEmpty else {return}
        let text=live.interrupted
        let pieces=RoleText.display(Compendium.display(text,world:key.world),actor:draft.actor,cast:app.cast)
        guard !pieces.isEmpty else {live.error="没有可显示的正文，请复制所需内容后丢弃未完成稿。";return}
        if !draft.followUp {updateSubmitted(key,live:live,text:draft.submitted,cast:app.cast,isRetry:true)}
        _=commitCandidate(key,live:live,draft:draft,pieces:pieces,raw:text,app:app,remember:false)
        live.error=""
        live.interrupted=""
    }
    func discardPartial(_ key:ChatKey) {
        guard let live=sessions[key],!live.running,var tape=threads[key] else {return}
        tape.pending=nil
        replace(key,with:tape)
        live.interrupted=""
        live.error=""
    }
    #if PREVIEW_CAPTURE
    func drain() async { await withCheckedContinuation { c in files.queue.async { c.resume() } } }
    #endif
}
