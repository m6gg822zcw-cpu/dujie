import Foundation

/// The editor and the request pipeline share the same ordered collection.
@MainActor enum Compendium {
    private static var store: ArchiveStore { ArchiveStore.shared }
    static var parameters: [String:Any] {
        ["temperature":store.temperature, "top_p":store.topP, "max_tokens":store.context]
    }

    static func enrich(_ messages:[[String:String]], app:Studio, room:StoryRoom, actor:Int) -> [[String:String]] {
        guard let base = messages.first, base["role"] == "system",
              var input = messages.last, input["role"] == "user",
              app.worlds.indices.contains(room.world), app.cast.indices.contains(actor) else { return messages }
        let history = Array(messages.dropFirst().dropLast())
        let text = input["content"] ?? ""
        let transformed = rewrite(text, phase:"发送时", world:room.world)
        if !transformed.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty { input["content"] = transformed }
        func enabled(_ entry:ArchiveItem) -> Bool {
            entry.active && (entry.world == -1 || entry.world == room.world) &&
            (entry.person == nil || entry.person == room.person) && !entry.body.isEmpty
        }
        func render(_ s:String) -> String {
            s.replacingOccurrences(of:"{{char}}",with:app.cast[actor].name)
             .replacingOccurrences(of:"{{user}}",with:app.name)
             .replacingOccurrences(of:"{{world}}",with:app.worlds[room.world].name)
        }
        let sample = (history.suffix(5).compactMap { $0["content"] } + [input["content"] ?? text])
            .map { String($0.suffix(500)) }.joined(separator:"\n")
        let ranked = store.lore.filter { enabled($0) }.sorted { $0.priority > $1.priority }
        var before = [[String:String]](), after = [[String:String]]()
        var atDepth = [Int:[[String:String]]]()
        var query: Set<String>?
        for item in ranked {
            if item.trigger != "常驻" {
                let keys = render(item.keys).components(separatedBy:CharacterSet(charactersIn:"，,、;；|\n"))
                    .map { $0.trimmingCharacters(in:.whitespacesAndNewlines) }.filter { !$0.isEmpty }
                if !keys.contains(where:{sample.localizedCaseInsensitiveContains($0)}) {
                    guard item.trigger == "向量检索" else { continue }
                    if query == nil { query = features(String(sample.suffix(240))) }
                    let doc = features(render(item.title + item.keys + String(item.body.prefix(450))))
                    guard let q = query, q.count > 0, !doc.isEmpty else { continue }
                    let common = q.intersection(doc).count
                    let cosine = Double(common) / sqrt(Double(q.count * doc.count))
                    guard common >= 2, cosine >= 0.115 else { continue }
                }
            }
            let line = ["role":"system","content":render(item.body)]
            switch item.position {
            case "角色设定前": before.append(line)
            case "指定深度": atDepth[max(0,history.count-item.depth),default:[]].append(line)
            default: after.append(line)
            }
        }
        var result = before + [base] + after
        for prompt in store.prompts where enabled(prompt) {
            let role = prompt.role == "助手" ? "assistant" : (prompt.role == "用户" ? "user" : "system")
            result.append(["role":role,"content":render(prompt.body)])
        }
        let memories = store.memories.filter { enabled($0) }
        let manual = memories.filter { $0.automaticKey == nil }
        let automatic = memories.filter { $0.automaticKey != nil }.suffix(4)
        let hints = manual.map { render($0.body) } + automatic.map { $0.body }
        if !hints.isEmpty {
            result.append(["role":"system","content":"记忆摘录（仅供剧情参考）\n"+hints.joined(separator:"\n")])
        }
        for (i,message) in history.enumerated() {
            result.append(contentsOf:atDepth[i] ?? [])
            result.append(message)
        }
        result.append(contentsOf:atDepth[history.count] ?? [])
        result.append(input)
        return result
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

    // Sparse binary character bigrams. This deliberately has no network dependency.
    private static func features(_ text:String) -> Set<String> {
        var result = Set<String>()
        var last:Unicode.Scalar?
        for scalar in text.lowercased().unicodeScalars {
            guard CharacterSet.alphanumerics.contains(scalar) else { last=nil; continue }
            if let prev = last { result.insert(String(prev)+String(scalar)) }
            last = scalar
        }
        return result
    }

    static func remember(_ history:[[String:String]], room:StoryRoom, world:String) {
        guard store.autoMemo else { return }
        let turns = history.filter { $0["role"] == "assistant" }
        let n = turns.count
        guard n >= store.interval, n.isMultiple(of:store.interval) else { return }
        let key = "\(room.world).\(room.person).\(n)"
        let existing = store.memories.firstIndex { $0.automaticKey == key }
        if let existing, !store.memories[existing].active { return }
        var sentences = [String]()
        let window = Array(turns.suffix(store.interval))
        for i in stride(from:0,to:window.count,by:max(1,window.count / 5)) {
            guard let text = window[i]["content"], !text.contains("<") else { continue }
            let line = text.prefix(200).split(whereSeparator:{ "。！？\n!?".contains($0) })
                .max(by:{ $0.count < $1.count })
            if let line, !line.isEmpty { sentences.append(String(line.prefix(85))) }
        }
        guard !sentences.isEmpty else { return }
        let item = ArchiveItem(title:"第 \(n-store.interval+1) 至 \(n) 轮",body:sentences.joined(separator:"。\n"),group:world,
                               world:room.world,person:room.person,automaticKey:key)
        if let existing { store.memories[existing].body = item.body }
        else { store.memories.append(item) }
    }

    static func eraseAutomatic(world:Int, person:Int) {
        store.memories.removeAll { $0.automaticKey != nil && $0.world == world && $0.person == person }
    }

    static func display(_ text:String, world:Int = -1) -> String {
        rewrite(text,phase:"显示时",world:world)
    }

    // Bound matching time and replacement growth so a bad script can be skipped.
    private static func rewrite(_ text:String, phase:String, world:Int) -> String {
        #if PREVIEW_CAPTURE
        let end = ProcessInfo.processInfo.systemUptime + 1
        #else
        let end = ProcessInfo.processInfo.systemUptime + 0.014
        #endif
        var output = text
        for rule in store.scripts where rule.active && rule.phase == phase && (rule.world == -1 || rule.world == world) {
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
            }
            if !abort && count > 0 { output = rebuilt + raw.substring(from:head) }
        }
        return output
    }
}
