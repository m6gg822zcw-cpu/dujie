import Foundation
import CryptoKit

@MainActor enum Compendium {
    private static var store: ArchiveStore { ArchiveStore.shared }
    static var parameters: [String:Any] {
        ["temperature":store.temperature,"top_p":store.topP,"max_tokens":store.context]
    }
    private static var pending = [String:[String]]()
    private static func timeline(_ id:String)->[String:[Int]] {
        UserDefaults.standard.dictionary(forKey:"spring.lore."+id) as? [String:[Int]] ?? [:]
    }

    private static func snapshot(_ messages:[[String:String]],app:Studio,room:StoryRoom,actor:Int) -> PresetRequest {
        let key=ChatKey(world:room.world,person:room.person,journey:room.journey)
        let profile=JourneyBook.shared.plan(key)
        let user=profile?.name ?? app.name
        let persona=profile?.persona ?? app.persona
        let person=app.cast[actor]
        let world=app.worlds[room.world]
        let members=(profile?.members ?? world.members).filter{app.cast.indices.contains($0) && app.cast[$0].removed != true}
        let names=members.map{app.cast[$0].name}.joined(separator:"、")
        let history=messages.dropFirst().dropLast()
        let n=history.reduce(0){$0+($1["role"]=="assistant" ? 1:0)}
        let chosen=currentPreset(room:room)?["id"]
        func valid(_ row:ArchiveItem)->Bool {
            row.active && (row.world == -1 || row.world == room.world) &&
            (row.person == nil || row.person == room.person) && !row.body.isEmpty
        }
        var prompts=store.prompts.filter{ ($0.world == -1 || $0.world == room.world) && $0.presetID == chosen }
        if chosen != nil, prompts.contains(where:{$0.world == room.world}) {
            prompts.removeAll{$0.world == -1}
        }
        let local=UserDefaults.standard
        let readAuto=BuiltinRights.allowed(2,0)
        let memories=store.memories.filter{ valid($0) && ($0.automaticKey == nil || (readAuto && $0.journeyID == room.journey && ($0.memoryTurn ?? 0) <= n)) }
        let vars=["user":user,"char":person.name,"world":world.name,"persona":persona,"description":person.bio,
                  "personality":person.personality ?? "","scenario":person.scenario ?? "","examples":person.examples ?? "",
                  "input":messages.last?["content"] ?? "","group":names,"name":person.name,"bot":person.name]
        var source=PresetRequest(messages:messages,variables:vars,prompts:prompts,lore:store.lore.filter(valid),
                                 scripts:store.scripts.filter(valid),memories:memories,clock:n+1,timeline:timeline(key.id),
                                 world:room.world,group:members.count>1,scope:key.id)
        source.semantic=local.bool(forKey:"spring.engine.semantic")
        source.recursive=local.object(forKey:"spring.engine.recursive") as? Bool ?? true
        source.readMemo=local.object(forKey:"spring.engine.readMemo") as? Bool ?? true
        source.ejs=chosen.map{local.bool(forKey:"spring.engine.trust."+$0)} ?? false
        return source
    }

    static func prepare(_ messages:[[String:String]],app:Studio,room:StoryRoom,actor:Int) async throws -> [[String:String]] {
        guard app.worlds.indices.contains(room.world),app.cast.indices.contains(actor) else {throw ModelProblem("角色或世界无法读取。")}
        var value=snapshot(messages,app:app,room:room,actor:actor)
        if value.ejs {value=try await PresetTemplate.run(value)}
        try Task.checkCancellation()
        let frozen=value
        let result=await Task.detached(priority:.userInitiated) {frozen.compile()}.value
        try Task.checkCancellation()
        if let problem=result.failure {throw ModelProblem(problem)}
        pending[frozen.scope]=result.stamps
        return result.messages
    }
    static func enrich(_ messages:[[String:String]],app:Studio,room:StoryRoom,actor:Int) -> [[String:String]] {
        guard app.worlds.indices.contains(room.world),app.cast.indices.contains(actor) else {return messages}
        let value=snapshot(messages,app:app,room:room,actor:actor)
        return value.compile().messages.map{$0.filter{!$0.key.hasPrefix("_")}}
    }

    static func remember(_ history:[[String:String]],room:StoryRoom,world:String) {
        let scope=roomID(room)
        let n=history.filter{$0["role"]=="assistant"}.count
        if let stamps=pending.removeValue(forKey:scope),!stamps.isEmpty {
            var clock=timeline(scope)
            for item in stamps {
                var events=clock[item] ?? []
                if events.last != n {events.append(n)}
                clock[item]=Array(events.suffix(128))
            }
            UserDefaults.standard.set(clock,forKey:"spring.lore."+scope)
        }
        let interval=max(1,store.interval)
        guard store.autoMemo,BuiltinRights.allowed(2,1),n>=interval,n.isMultiple(of:interval) else {return}
        let key=scope+".\(n)"
        let old=store.memories.firstIndex{$0.automaticKey==key}
        if let old,!store.memories[old].active {return}
        var samples=[String]()
        let window=history.suffix(interval*2)
        for msg in window {
            guard let text=msg["content"],let role=msg["role"],role=="user" || role=="assistant" else {continue}
            let cleaned=String(text.prefix(12000)).replacingOccurrences(of:#"(?is)<(think|analysis|script|style|推演|details)\b[^>]*>.*?(?:</\1\s*>|\z)|<[^>]*>"#,with:"",options:.regularExpression)
            guard let line=cleaned.split(whereSeparator:{"。！？\n!?".contains($0)}).map({$0.trimmingCharacters(in:.whitespaces)}).first(where:{!$0.isEmpty}) else {continue}
            samples.append((role=="user" ? "玩家":"剧情")+" · "+String(line.prefix(80)))
        }
        guard !samples.isEmpty else {return}
        let body=stride(from:0,to:samples.count,by:max(1,samples.count/12)).map{samples[$0]}.joined(separator:"\n")
        var row=ArchiveItem(title:"第 \(n-interval+1) 至 \(n) 轮",body:body,group:world,world:room.world,person:room.person,automaticKey:key)
        row.memoryTurn=n
        row.journeyID=room.journey
        row.memoryAnchor=anchor(history.last?["content"] ?? "")
        if let old {row.id=store.memories[old].id;store.memories[old]=row}
        else {store.memories.append(row)}
    }
    private static func anchor(_ value:String)->String {
        Data(SHA256.hash(data:Data(value.utf8))).base64EncodedString()
    }
    static func rewind(room:StoryRoom,history:[[String:String]]) {
        let scope=roomID(room)
        let responses=history.filter{$0["role"]=="assistant"}
        let n=responses.count
        let time=timeline(scope).mapValues{$0.filter{$0<=n}}
        UserDefaults.standard.set(time,forKey:"spring.lore."+scope)
        store.memories.removeAll{row in
            guard let key=row.automaticKey,row.world==room.world,row.person==room.person,row.journeyID==room.journey else {return false}
            let turn=row.memoryTurn ?? Int(key.split(separator:".").last.map(String.init) ?? "") ?? 0
            guard turn>0,turn<=n else {return true}
            if let hash=row.memoryAnchor { return hash != anchor(responses[turn-1]["content"] ?? "") }
            return false
        }
    }
    static func rollback(_ key:ChatKey,history:[[String:String]]) {rewind(room:key.room,history:history)}
    static func eraseAutomatic(room:StoryRoom) {
        let id=roomID(room)
        pending[id]=nil
        UserDefaults.standard.removeObject(forKey:"spring.lore."+id)
        UserDefaults.standard.removeObject(forKey:"spring.preset.chat."+id)
        store.memories.removeAll{$0.automaticKey != nil && $0.world==room.world && $0.person==room.person && $0.journeyID==room.journey}
    }
    static func eraseAutomatic(world:Int,person:Int){eraseAutomatic(room:StoryRoom(world:world,person:person))}
    static func display(_ text:String,world:Int = -1)->String {
        PresetRegex.rewrite(text,phase:"显示时",world:world,rules:store.scripts,placement:2)
    }

    #if PREVIEW_CAPTURE
    static func check(_ app:Studio) {
        let request = [["role":"system","content":"世界设定"],["role":"user","content":"月圆之夜，我到渡口。"]]
        let first = enrich(request,app:app,room:StoryRoom(world:0,person:0),actor:0)
        precondition(first.first?["content"]?.contains("月圆子时") == true)
        precondition(first.last == request.last)
        precondition(first.contains(where:{ $0["content"]?.contains("船家点名") == true }))
        let other = enrich(request,app:app,room:StoryRoom(world:1,person:1),actor:1)
        precondition(other == request)
        precondition(display("来<字数楼层>23</字数楼层>吧") == "来吧")
        precondition((parameters["max_tokens"] as? Int) == 8192)
    }
    #endif

}

enum PresetRegex {
    // Bound matching time and replacement growth so a bad script can be skipped.
    static func rewrite(_ text:String, phase:String, world:Int, rules:[ArchiveItem], placement:Int) -> String {
        #if PREVIEW_CAPTURE
        let end = ProcessInfo.processInfo.systemUptime + 1
        #else
        let end = ProcessInfo.processInfo.systemUptime + 0.014
        #endif
        var output = text
        for rule in rules where rule.active && rule.phase == phase && (rule.world == -1 || rule.world == world) {
            if let places=rule.scopes,!places.isEmpty,!places.contains(placement) { continue }
            guard ProcessInfo.processInfo.systemUptime < end, output.utf16.count <= 100_000 else { break }
            guard !rule.body.isEmpty, rule.body.utf16.count <= 512, rule.replacement.utf16.count <= 2048,
                  let regex = try? NSRegularExpression(pattern:rule.body) else { continue }
            let source = output
            let raw = source as NSString
            let limit = raw.length
            var rebuilt = "", head = 0, count = 0, size = 0
            var abort = false
            regex.enumerateMatches(in:source,options:.reportProgress,range:NSRange(location:0,length:limit)) { match,_,stop in
                if count >= 512 || ProcessInfo.processInfo.systemUptime >= end {
                    abort = true; stop.pointee = true; return
                }
                guard let match else { return }
                let replacement = regex.replacementString(for:match,in:source,offset:0,template:rule.replacement)
                size += replacement.utf16.count
                if size > 100_000 { abort = true; stop.pointee = true; return }
                rebuilt += raw.substring(with:NSRange(location:head,length:match.range.location-head)) + replacement
                head = NSMaxRange(match.range)
                count += 1
                if rule.matchAll == false {stop.pointee=true}
            }
            if !abort && count > 0 { output = rebuilt + raw.substring(from:head) }
        }
        return output
    }
}
