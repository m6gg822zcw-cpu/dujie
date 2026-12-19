import Foundation

/// A presentation pass over model text. The conversation keeps the original turn.
enum RoleText {
    @MainActor
    static func messages(app: Studio, room: StoryRoom, actor: Int,
                         previous: [[String:String]], input: String) -> [[String:String]] {
        guard app.worlds.indices.contains(room.world), app.cast.indices.contains(actor) else { return [] }
        let world = app.worlds[room.world]
        let lead = app.cast[actor]
        var visited: Set<Int> = [actor]
        var castLines = [ "本轮主要回应者 \(lead.name)（\(lead.title)）\n\(lead.bio)" ]
        for i in [room.person] + world.members {
            guard app.cast.indices.contains(i), visited.insert(i).inserted else { continue }
            let p = app.cast[i]
            castLines.append("同行角色 \(p.name)（\(p.title)）\n\(p.bio)")
        }
        let guest = app.guestWorlds.contains(room.world)
            ? "可据情境偶遇符合当地身份的路人。临时路人的言行由旁白转述。"
            : "聚焦既有角色，无需创造新的出场人物。"
        let system = """
        你正在进行沉浸式角色扮演，承接当前对话和已发生的事件。尊重每个角色的经历、感知和动机，不替玩家决定言行。
        【世界】\(world.name) · \(world.category)
        【起始地点】\(world.place)
        \(world.blurb)
        【玩家】\(app.name)
        \(app.persona)
        【人物】
        \(castLines.joined(separator:"\n"))
        \(guest)
        本轮主要由\(lead.name)回应，其他同行角色只在剧情需要时发言。只写故事正文。动作和环境单独成行，写作「旁白：动作或环境描写」。每句对白用人物本名和全角冒号引出，例如「\(lead.name)：“你来了。”」。不要输出外层书名括号、额外标题、分析记录或 HTML。
        """
        var result = [["role":"system","content":system]]
        for item in previous {
            guard let role = item["role"], role == "user" || role == "assistant",
                  let text = item["content"], !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
            result.append(["role":role,"content":text])
        }
        if result.last?["role"] != "user" || result.last?["content"] != input {
            result.append(["role":"user","content":input])
        }
        return result
    }

    private static func pattern(_ text: String) -> NSRegularExpression {
        // All expressions are compile-time constants. Never interpolate a character name.
        try! NSRegularExpression(pattern: text)
    }
    private static let hidden = pattern(#"(?is)<(think|thinking|analysis|reasoning|thought|script|style|head|推演|思考)(?=[\s>])[^>]*>.*?(?:</\1\s*>|\z)|<!--.*?(?:-->|\z)"#)
    private static let hiddenDetails = pattern(#"(?is)<details\b[^>]*>\s*<summary\b[^>]*>(?:(?!</summary>).){0,600}?(?:推演|思考|分析过程|thinking|reasoning).*?</details\s*>"#)
    private static let metadata = pattern(#"(?im)^[ \t]*字数\s*[：:][^\r\n]{0,32}楼层\s*[：:][^\r\n]{0,32}校验\s*[：:][^\r\n]{0,32}$"#)
    private static let narrativeTag = pattern(#"(?i)<(?:narration|narrator|action|旁白|动作)\b[^>]*>"#)
    private static let block = pattern(#"(?i)</?(?:p|br|div|section|article|li|tr|hr|h[1-6]|main|blockquote|正文|content|narration|dialogue)\b[^>]*>"#)
    private static let tags = pattern(#"(?i)</?[\p{L}_][\w:.-]*(?:\s+[^>]*?)?/?>|<!doctype[^>]*>"#)
    private static let fences = pattern("(?im)^[ \\t]*" + String(repeating: "\u{60}", count: 3) + "[\\w-]*[ \\t]*$")
    private static let leading = pattern(#"^\s*(?:#{1,6}\s+|>+\s*|[-•]\s+)"#)
    private static let prose = pattern(#"^(?:他|她|它|那人|对方|少女|少年|两人|四周|远处|岸边|脚下|忽然|一阵|眼前|此时|这时|话音|夜色|月光|风声|船身|水面|空气|屋里|窗外|门外|只见|说着|[轻缓默悄慢微]?[轻缓默悄慢微]?[抬垂转迈推拉点摇伸俯握望靠退走扶举摸拾坐站捏拢低]|笑了|看向|看着|侧过|深吸|闭上|张开|朝着)"#)
    private static let says = pattern(#"(?:说道|问道|答道|喊道|笑道|低声道|开口|说|道|问|答)[：:]\s*$"#)
    private static let labels = Set(["旁白","叙述","动作","场景","环境","描写","narration","narrator"])
    private static let speech = Set(["台词","对话","对白","角色","assistant","dialogue"])
    private static let pairs: [Character:Character] = [
        "“":"”", "「":"」", "『":"』", "‘":"’", "\"":"\"", "«":"»",
        "（":"）", "(" : ")", "*":"*"
    ]
    private static func replace(_ r: NSRegularExpression, in s: String, by value: String) -> String {
        r.stringByReplacingMatches(in:s, range:NSRange(s.startIndex..., in:s), withTemplate:value)
    }
    private static func matches(_ r: NSRegularExpression, _ s: String) -> Bool {
        r.firstMatch(in:s, range:NSRange(s.startIndex..., in:s)) != nil
    }
    private static func clean(_ raw: String) -> String {
        var text = raw
        if text.contains("<") {
            text = replace(hidden, in:text, by:"")
            text = replace(hiddenDetails, in:text, by:"")
            text = replace(narrativeTag, in:text, by:"\n旁白：")
            text = replace(block, in:text, by:"\n")
            text = replace(tags, in:text, by:"")
        }
        if text.contains("&") {
            for (entity,value) in [("&nbsp;"," "), ("&quot;","\""), ("&#34;","\""), ("&ldquo;","“"),
                                    ("&rdquo;","”"), ("&lt;","<"), ("&gt;",">"), ("&amp;","&")] {
                text = text.replacingOccurrences(of:entity, with:value)
            }
        }
        text = replace(fences, in:text, by:"")
        if text.contains("校验") { text = replace(metadata, in:text, by:"") }
        return text.replacingOccurrences(of:"**", with:"")
    }

    static func display(_ text: String, actor: Int, cast: [Person]) -> [DialoguePiece] {
        let base = cast.indices.contains(actor) ? actor : (cast.isEmpty ? -1 : 0)
        var ids: [String:Int] = [:]
        for (i,p) in cast.enumerated() {
            let key = p.name.trimmingCharacters(in:.whitespacesAndNewlines).lowercased()
            if !key.isEmpty, ids[key] == nil || i == base { ids[key] = i }
        }
        let names = ids.keys.sorted { $0.count > $1.count }
        var pieces = [DialoguePiece]()
        let whitespace = CharacterSet.whitespacesAndNewlines
        let brackets = CharacterSet(charactersIn: "【】[] ：:\t")
        func markedSpeaker(_ value: String) -> Int? {
            let key = value.trimmingCharacters(in:brackets).lowercased()
            if let person = ids[key] { return person }
            if labels.contains(key) { return -1 }
            if speech.contains(key) { return base }
            return nil
        }
        func emit(_ who: Int, _ body: String) {
            let value = body.trimmingCharacters(in:whitespace)
            guard !value.isEmpty, !["：",":","，",",","。","、","---","___"].contains(value) else { return }
            pieces.append(DialoguePiece(who,value))
        }
        let cleaned = clean(text)
        let mixedProse = cleaned.contains { "“「『‘\"«".contains($0) }
        for fragment in cleaned.split(whereSeparator: { $0.isNewline }) {
            let line = replace(leading, in:String(fragment), by:"").trimmingCharacters(in:whitespace)
            guard !line.isEmpty else { continue }
            var speaker = base
            var explicit: Int?
            var hasSpeech = false

            func plain(_ raw: String, beforeQuote: Bool = false) {
                var part = raw.trimmingCharacters(in:whitespace)
                guard !part.isEmpty else { return }
                // A role name is a label only with a delimiter or immediately before speech.
                if let cut = part.prefix(64).firstIndex(where: { "：:】]".contains($0) }),
                   let id = markedSpeaker(String(part[..<cut])) {
                    explicit = id
                    if id >= 0 { speaker = id }
                    part = String(part[part.index(after:cut)...]).trimmingCharacters(in:CharacterSet(charactersIn:"：: \t"))
                }
                guard !part.isEmpty else { return }
                if beforeQuote, let id = markedSpeaker(part) {
                    if id >= 0 { speaker = id }
                    explicit = id
                    return
                }
                let lowered = part.lowercased()
                let person = names.first { lowered.hasPrefix($0) }.flatMap { ids[$0] }
                if let id = person, beforeQuote || matches(says,part) { speaker = id }
                if beforeQuote || hasSpeech || explicit == -1 {
                    emit(-1,part)
                } else if let id = explicit {
                    emit(id,part)
                } else if let colon = part.firstIndex(where:{ $0 == "：" || $0 == ":" }),
                          matches(says, String(part[...colon])) {
                    emit(-1,String(part[..<colon]))
                    emit(speaker,String(part[part.index(after:colon)...]))
                } else {
                    let likelyQuestion = part.hasSuffix("？") || part.hasSuffix("?")
                    let narration = !likelyQuestion && (mixedProse || person != nil || matches(prose,part))
                    emit(narration ? -1 : speaker,part)
                }
            }

            var cursor = line.startIndex
            var start = cursor
            while cursor < line.endIndex {
                let opener = line[cursor]
                let next = line.index(after:cursor)
                guard let closer = pairs[opener] else { cursor = next; continue }
                let isAction = opener == "*" || opener == "(" || opener == "（"
                let end = line[next...].firstIndex(of:closer) ?? line.endIndex
                plain(String(line[start..<cursor]), beforeQuote: !isAction)
                emit(isAction ? -1 : speaker,String(line[next..<end]))
                if !isAction { hasSpeech = true }
                cursor = end == line.endIndex ? end : line.index(after:end)
                start = cursor
            }
            plain(String(line[start...]))
        }
        return pieces
    }

    #if PREVIEW_CAPTURE
    static func check() {
        let cast = ["云昭","裴朔"].map { Person(name:$0,title:"",bio:"",art:"") }
        func expect(_ text:String, _ who:[Int], _ values:[String]) {
            let pieces = display(text,actor:0,cast:cast)
            precondition(pieces.map { $0.speaker } == who && pieces.map { $0.text } == values)
        }
        expect("云昭：雨停了。\n裴朔：“上船。”", [0,1], ["雨停了。","上船。"])
        expect("<think>hidden</think><style>p{color:red}</style><p>她抬起手。“等一下。”她笑了。</p>",
               [-1,0,-1], ["她抬起手。","等一下。","她笑了。"])
        expect("【裴朔】*侧身* 请进。", [-1,1], ["侧身","请进。"])
        expect("旁白：月色正好。\n「知道了。」", [-1,0], ["月色正好。","知道了。"])
        expect("<think>unfinished", [], [])
        expect("裴朔：\"等等", [1], ["等等"])
        expect("<details><summary>梦境推演</summary>hidden</details><p>竹篙轻点水面。</p><p>“上船。”</p><div>字数：未知 | 楼层：1 | 校验：未校验</div>",
               [-1,0], ["竹篙轻点水面。","上船。"])
        expect("<narration>灯灭了。</narration>她是谁？", [-1,0], ["灯灭了。","她是谁？"])
    }
    #endif
}
