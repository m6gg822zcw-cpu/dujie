import Foundation

extension RoleText {
    private static func rx(_ pattern:String) -> NSRegularExpression {
        // Fixed program expressions. Imported names and text never become code.
        try! NSRegularExpression(pattern:pattern)
    }
    private static let concealed=rx(#"(?is)<(think|thinking|analysis|reasoning|thought|script|style|head|推演|思考|思维链|推理|cot)(?=[\s>])[^>]*>.*?(?:</\1\s*>|\z)|<!--.*?(?:-->|\z)"#)
    private static let concealedDetails=rx(#"(?is)<details\b[^>]*>\s*<summary\b[^>]*>(?:(?!</summary>).){0,600}?(?:推演|思考|分析过程|思维链|thinking|reasoning).*?(?:</details\s*>|\z)"#)
    private static let protectedTag=rx(#"(?i)</?(?:details|think|thinking|analysis|reasoning|thought|script|style|head|推演|思考|思维链|推理|cot)(?=[\s>])[^>]*>|<!--|-->"#)
    private static let metadata=rx(#"(?im)^[ \t]*字数\s*[：:][^\r\n]{0,32}楼层\s*[：:][^\r\n]{0,32}校验\s*[：:][^\r\n]{0,32}$"#)
    private static let narrativeTag=rx(#"(?i)<(?:narration|narrator|action|旁白|动作)(?:\s[^>]*?)?>"#)
    private static let speechTag=rx(#"(?i)<(?:dialogue|speech|对话|台词)(?:\s[^>]*?)?>"#)
    private static let characterTag=rx(#"(?i)<(?:dialogue|speech|对话|台词)\b[^>]*?(?:name|speaker|角色)\s*=\s*["']([^"'<>\r\n]{1,96})["'][^>]*>"#)
    private static let block=rx(#"(?i)</?(?:p|br|div|section|article|li|tr|hr|h[1-6]|main|blockquote|正文|content|narration|narrator|action|dialogue|speech|旁白|动作|对话|台词)\b[^>]*>"#)
    private static let tags=rx(#"(?i)</?[\p{L}_][\w:.-]*(?:\s+[^>]*?)?/?>|<!doctype[^>]*>"#)
    private static let fences=rx("(?im)^[ \\t]*"+String(repeating:"\u{60}",count:3)+"[\\w-]*[ \\t]*$")
    private static let leading=rx(#"^\s*(?:#{1,6}\s+|>+\s*|[-•]\s+)"#)
    private static let prose=rx(#"^(?:他|她|它|那人|对方|少女|少年|两人|四周|远处|岸边|脚下|忽然|一阵|眼前|此时|这时|话音|夜色|月光|风声|船身|船底|灯光|船头|船帮|水面|空气|屋里|窗外|门外|只见|说着|竹篙|乌篷船|码头|风吹|风从|一盏|一阵|灯笼|屋外|人群|一只|一声|雨声|雷声|车门|马蹄|笑了|看向|看着|侧过|深吸|闭上|张开|朝着)"#)
    private static let gesture=rx(#"^(?:我|他|她|你)?(?:缓缓|轻轻|悄悄|默默|低声|小心地?|忽然|慢慢地?|顺手|随手|微微|转身|低头|抬手|一边|静静地?|径直)?(?:[走跑拉抬点摇推退转弯靠递伸握摸站坐蹲扶敲抱踮俯凑掀眨挥牵停抽接蹙笑瞥扶揉捏拿拾垂迈提搂拽搀拔拍取拢举踢攥掩端奔吻爬翻躺扶抓搂躲扭踱踏躬摘披穿脱]|展开|放下|放开|起身|垂下|看了|四下|环顾|打量|凑近|回头|回身|攥紧|盯着|打了|打个|侧过|侧身|挽起|掀开|跟着|跟随|穿过|打开|掏出|取出|弯下|望[向着]|看[向着了]|闭上|张开|低[头声]|深吸|随[着她他]|朝|向|从|用手|将|把|捡|上船|登船|侧耳|心想|说[道着]|问道|听了听)"#)
    private static let proseVerb=rx(#"(?:他|她|那人|对方|一阵|随即|随后|只见|眼前|忽然|缓缓|轻轻|微微|隐约|传来|发出|响起|身后|手中|嘴角|脸上|指尖|视线|声音|眼神|落在|低头|抬起|转身|望向|笑了|沉默|没有说话|点了点头)"#)
    private static let speechCue=rx(#"(?:轻声|低声|小声|开口|随口|出声|转身|笑着|回头)?(?:问道|问她|问他|说道|说了声|喊道|回答道|答道|笑道|开口|补充道|道|说|问|答)[，,：: \t]+"#)
    private static let obviousSpeech=rx(#"[，。,；;]\s*(?=你|我想|我能|请|这是|谁|哪|什么|等一|为什么|别|怎么|能不能|好久|你好|谢谢)"#)
    private static let quotedNoun=rx(#"(?:传来|响起|轻响|听到|听见|听得|传出|发出)[^。！？\n]{0,24}(?:声|的|句|一阵|一串)$|(?:写着|写有|刻着|叫做|名叫|标着|题为|所谓|名字是|名为|这个词|读作|称作|称为|想起了)$"#)
    private static let particles=CharacterSet(charactersIn:"：:，, \t")
    private static let markerTrim=CharacterSet(charactersIn:"【】[] ：:\t")
    private static let labels=Set(["旁白","叙述","动作","场景","环境","描写","narration","narrator","action"])
    private static let speech=Set(["台词","对话","对白","角色","assistant","dialogue","speech"])
    private static let pairs:[Character:Character]=[
        "“":"”","「":"」","『":"』","‘":"’","\"":"\"","«":"»","（":"）","(":")","*":"*"
    ]
    private static func replace(_ r:NSRegularExpression,in s:String,by value:String)->String {
        r.stringByReplacingMatches(in:s,range:NSRange(s.startIndex...,in:s),withTemplate:value)
    }
    private static func matches(_ r:NSRegularExpression,_ s:String)->Bool {
        r.firstMatch(in:s,range:NSRange(s.startIndex...,in:s)) != nil
    }
    private static func first(_ r:NSRegularExpression,in s:String)->Range<String.Index>? {
        guard let m=r.firstMatch(in:s,range:NSRange(s.startIndex...,in:s)) else {return nil}
        return Range(m.range,in:s)
    }

    private static func clean(_ raw:String)->String {
        var text=raw
        if text.contains("<") {
            text=replace(concealed,in:text,by:"")
            text=replace(concealedDetails,in:text,by:"")
            // Never display half of a stream tag as dialogue.
            if let a=text.lastIndex(of:"<"),!text[a...].contains(">"),
               (text[a...].dropFirst().first.map({$0.isLetter || $0=="/" || $0=="!"}) ?? true) {
                text=String(text[..<a])
            }
            text=replace(characterTag,in:text,by:"\n$1：")
            text=replace(speechTag,in:text,by:"\n对白：")
            text=replace(narrativeTag,in:text,by:"\n旁白：")
            text=replace(block,in:text,by:"\n")
            text=replace(tags,in:text,by:"")
        }
        if text.contains("&") {
            for (a,b) in [("&nbsp;"," "),("&quot;","\""),("&#34;","\""),("&ldquo;","“"),("&rdquo;","”"),("&lt;","<"),("&gt;",">"),("&amp;","&")] {
                text=text.replacingOccurrences(of:a,with:b)
            }
        }
        if text.contains("\u{60}") {text=replace(fences,in:text,by:"")}
        if text.contains("校验") {text=replace(metadata,in:text,by:"")}
        return text.replacingOccurrences(of:"**",with:"")
    }
    static func commitPoint(_ raw:String)->String.Index {
        guard let split=raw.lastIndex(where:{$0.isNewline}) else {return raw.startIndex}
        let end=raw.index(after:split)
        if let first=raw[..<end].firstIndex(of:"<") {
            // Only a complete protected region can be committed. A newline
            // inside a thought or HTML comment must not expose the next line.
            let html=String(raw[first..<end])
            var pending=0
            for m in protectedTag.matches(in:html,range:NSRange(html.startIndex...,in:html)) {
                guard let r=Range(m.range,in:html) else {continue}
                let tag=html[r]
                if tag.hasPrefix("</") || tag=="-->" {pending=max(0,pending-1)}
                else {pending+=1}
            }
            if pending>0 || html.lastIndex(of:"<").map({!html[$0...].contains(">")}) == true {
                if let previous=raw[..<first].lastIndex(where:{$0.isNewline}) {return raw.index(after:previous)}
                return raw.startIndex
            }
        }
        return end
    }

    static func player(_ input:String,cast:[Person]=[])->[DialoguePiece] {
        let pieces=classify(input,base:-2,cast:cast)
        if !pieces.isEmpty || input.isEmpty {return pieces}
        return [DialoguePiece(-1,input)]
    }
    static func display(_ text:String,actor:Int,cast:[Person])->[DialoguePiece] {
        classify(text,base:cast.indices.contains(actor) ? actor : (cast.isEmpty ? -1:0),cast:cast)
    }
    private static func classify(_ raw:String,base:Int,cast:[Person])->[DialoguePiece] {
        var ids=[String:Int]()
        for (i,p) in cast.enumerated() where p.removed != true {
            let key=p.name.trimmingCharacters(in:.whitespacesAndNewlines).lowercased()
            if !key.isEmpty && (ids[key]==nil || i==base) {ids[key]=i}
        }
        let names=ids.keys.sorted { $0.count > $1.count }
        var pieces=[DialoguePiece]()
        func marker(_ value:String)->Int? {
            let key=value.trimmingCharacters(in:markerTrim).lowercased()
            if labels.contains(key) {return -1}
            if speech.contains(key) || (base == -2 && ["我","玩家","user"].contains(key)) {return base}
            return ids[key]
        }
        func emit(_ speaker:Int,_ value:String) {
            let t=value.trimmingCharacters(in:.whitespacesAndNewlines)
            guard !t.isEmpty,!["：",":","，",",","。","、","---","___"].contains(t) else {return}
            pieces.append(DialoguePiece(speaker,t))
        }
        // Quotation context is intentionally local. A quote in a later
        // paragraph cannot change an earlier paragraph's classification.
        for part in clean(raw).split(whereSeparator:{$0.isNewline}) {
            let line=replace(leading,in:String(part),by:"").trimmingCharacters(in:.whitespaces)
            guard !line.isEmpty else {continue}
            var speaker=base
            var explicit:Int?
            var spoken=false
            func plain(_ value:String,followedByQuote:Bool=false) {
                var t=value.trimmingCharacters(in:.whitespaces)
                if let cut=t.prefix(96).firstIndex(where:{"：:】]".contains($0)}),let id=marker(String(t[..<cut])) {
                    explicit=id
                    spoken=false
                    if id != -1 {speaker=id}
                    t=String(t[t.index(after:cut)...]).trimmingCharacters(in:particles)
                }
                guard !t.isEmpty else {return}
                if followedByQuote,let id=marker(t) {
                    explicit=id
                    if id != -1 {speaker=id}
                    return
                }
                let lower=t.lowercased()
                let person=names.first(where:{lower.hasPrefix($0)}).flatMap{ids[$0]}
                if let id=person,followedByQuote || matches(speechCue,t) {speaker=id}
                if followedByQuote || spoken || explicit == -1 {
                    emit(-1,t)
                } else if let id=explicit {
                    emit(id,t)
                } else {
                    let action=matches(gesture,t)
                    if let cue=first(speechCue,in:t),action || person != nil || t.hasPrefix("我") || t.hasPrefix("他") || t.hasPrefix("她") || t[cue].contains("：") || t[cue].contains(":") {
                        emit(-1,String(t[..<cue.upperBound]).trimmingCharacters(in:particles))
                        emit(speaker,String(t[cue.upperBound...]))
                    } else if action,let cut=first(obviousSpeech,in:t) {
                        emit(-1,String(t[..<cut.lowerBound]))
                        emit(speaker,String(t[cut.upperBound...]))
                    } else {
                        let question=t.hasSuffix("？") || t.hasSuffix("?")
                        let descriptive=t.count>=32 && matches(proseVerb,t)
                        let proseLine=person != nil || matches(prose,t) || matches(quotedNoun,t) || descriptive
                        emit((!question && (action || proseLine)) ? -1:speaker,t)
                    }
                }
            }
            var cursor=line.startIndex
            var start=cursor
            while cursor<line.endIndex {
                let open=line[cursor]
                let next=line.index(after:cursor)
                guard let close=pairs[open] else {cursor=next;continue}
                let action="（(*".contains(open)
                var end=line[next...].firstIndex(of:close) ?? line.endIndex
                if !action,open != close {
                    var depth=1
                    var pos=next
                    while pos<end {
                        if line[pos]==open {depth+=1}
                        pos=line.index(after:pos)
                    }
                    while depth>1 && end<line.endIndex {
                        let after=line.index(after:end)
                        end=line[after...].firstIndex(of:close) ?? line.endIndex
                        depth-=1
                    }
                }
                let prefix=String(line[start..<cursor])
                let suffix=end<line.endIndex ? line[line.index(after:end)...] : line[line.endIndex...]
                if !action && (matches(quotedNoun,prefix) || suffix.hasPrefix("字样") || suffix.hasPrefix("一词") || suffix.hasPrefix("二字")) {
                    cursor=end == line.endIndex ? end:line.index(after:end)
                    continue
                }
                plain(prefix,followedByQuote:!action)
                emit(action ? -1:speaker,String(line[next..<end]))
                if !action {spoken=true}
                cursor=end == line.endIndex ? end:line.index(after:end)
                start=cursor
            }
            plain(String(line[start...]))
        }
        return pieces
    }
}
