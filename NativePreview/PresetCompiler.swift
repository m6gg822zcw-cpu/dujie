import Foundation
import NaturalLanguage

struct PresetResult {
    var messages:[[String:String]]
    var failure:String? = nil
    var stamps:[String] = []
}

/// A detached request has no access to UI, disk or credentials. Only committed
/// turns advance lore timing, so a retry gets the same chance and group rolls.
struct PresetRequest {
    var messages:[[String:String]]
    var variables:[String:String]
    var prompts:[ArchiveItem]
    var lore:[ArchiveItem]
    var scripts:[ArchiveItem]
    var memories:[ArchiveItem]
    var clock:Int
    var timeline:[String:[Int]]
    var world:Int
    var group:Bool
    var scope:String
    var semantic=false
    var recursive=true
    var readMemo=true
    var ejs=false

    private static let token = try? NSRegularExpression(pattern:#"\{\{\s*([a-zA-Z_0-9]+)\s*\}\}"#)
    func render(_ text:String)->String {
        guard let token=Self.token,text.contains("{{") else {return text}
        let raw=text as NSString
        var out="",cursor=0,bytes=0
        token.enumerateMatches(in:text,range:NSRange(location:0,length:raw.length)) { match,_,stop in
            guard let m=match,let value=self.variables[raw.substring(with:m.range(at:1)).lowercased()] else {return}
            bytes += value.utf8.count
            if bytes>2_000_000 {stop.pointee=true;return}
            out += raw.substring(with:NSRange(location:cursor,length:m.range.location-cursor))+value
            cursor=NSMaxRange(m.range)
        }
        return out + raw.substring(from:cursor)
    }

    func compile()->PresetResult {
        typealias Msg = [String:String]
        guard var base=messages.first,base["role"]=="system",var input=messages.last,input["role"]=="user" else {
            return PresetResult(messages:messages,failure:"缺少世界设定或玩家输入。")
        }
        base["_source"]="世界与角色"
        input["_source"]="玩家输入"
        func prepare(_ m:Msg,scope:Int,history:Bool=false)->Msg {
            let text=m["content"] ?? ""
            let rules=history ? scripts.filter{$0.scopes != nil}:scripts
            let edited=PresetRegex.rewrite(text,phase:"发送时",world:world,rules:rules,placement:scope)
            var copy=m
            if !edited.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {copy["content"]=edited}
            return copy
        }
        input=prepare(input,scope:1)
        var history=[Msg]()
        for m in messages.dropFirst().dropLast() {
            var item=prepare(m,scope:m["role"]=="user" ? 1:2,history:true)
            item["_source"]="历史"
            item["_history"]=String(history.count)
            history.append(item)
        }
        let plan=prompts.lazy.compactMap{$0.presetPlan}.first ?? PresetPlan()
        let matched=matches(in:history+[input])
        var byPosition=[String:[Msg]](),depths=[Int:[Msg]]()
        func line(_ text:String,_ label:String,_ role:String="系统")->Msg {
            ["role":role=="助手" ? "assistant" : (role=="用户" ? "user":"system"),"content":text,"_source":label]
        }
        func format(_ key:String,_ text:String)->String {
            guard !text.isEmpty,let template=plan.formats[key],template.contains("{0}"),
                  template.components(separatedBy:"{0}").count<=16 else {return text}
            return render(template).replacingOccurrences(of:"{0}",with:text)
        }
        func atDepth(_ row:ArchiveItem,_ msg:Msg) {
            // Depth zero is immediately after this turn's user input.
            let index=max(0,history.count+1-max(0,row.depth))
            depths[index,default:[]].append(msg)
        }
        var bytes=0
        for row in matched.rows {
            let body=PresetRegex.rewrite(render(row.body),phase:"发送时",world:world,rules:scripts.filter{$0.scopes != nil},placement:5)
            guard !body.isEmpty else {continue}
            let text=format("wi_format",body)
            bytes += text.utf8.count
            if bytes>8*1024*1024 {return PresetResult(messages:[],failure:"世界书展开内容过大，请减少重复变量。")}
            let item=line(text,"世界书 · "+row.title,row.role)
            if row.position=="指定深度" {atDepth(row,item)}
            else {byPosition[row.position,default:[]].append(item)}
        }
        var slots=[(Int,Msg)]()
        for (i,row) in prompts.enumerated() where row.active && !row.body.isEmpty {
            let text=render(row.body)
            bytes += text.utf8.count
            if bytes>8*1024*1024 {return PresetResult(messages:[],failure:"预设展开内容过大，请减少重复变量。")}
            var msg=line(text,"预设 · "+row.title,row.role)
            msg["_identifier"]=row.presetIdentifier
            if row.position=="指定深度" {atDepth(row,msg)}
            else {slots.append((row.presetSlot ?? i,msg))}
        }
        var chat=[Msg]()
        if readMemo {
            let manual=memories.filter{$0.automaticKey==nil}
            let automatic=memories.filter{$0.automaticKey != nil}.suffix(4)
            let hints=manual.map{render($0.body)} + automatic.map{$0.body}
            if !hints.isEmpty {chat.append(line("记忆摘录（仅供剧情参考）\n"+hints.joined(separator:"\n"),"记忆摘录"))}
        }
        chat += byPosition["作者注前"] ?? []
        let newChat=group ? "new_group_chat_prompt":"new_chat_prompt"
        if let intro=plan.formats[newChat],!intro.isEmpty {chat.append(line(render(intro),"预设 · 对话起始"))}
        chat += byPosition["作者注后"] ?? []
        for (i,m) in (history+[input]).enumerated() {
            chat += depths[i] ?? []
            chat.append(m)
        }
        chat += depths[history.count+1] ?? []
        let anchors=plan.anchors
        let kinds=Set(anchors.map{$0.kind})
        var output=[Msg]()
        func field(_ text:String,_ label:String) {
            if !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {output.append(line(text,label))}
        }
        func inject(_ key:String) {
            switch key {
            case "worldInfoBefore":output += byPosition["角色设定前"] ?? []
            case "worldInfoAfter":output += byPosition["角色设定后"] ?? []
            case "personaDescription":field(variables["persona"] ?? "","玩家设定")
            case "charDescription":field(variables["description"] ?? "","角色描述")
            case "charPersonality":field(format("personality_format",variables["personality"] ?? ""),"角色性格")
            case "scenario":field(format("scenario_format",variables["scenario"] ?? ""),"角色场景")
            case "dialogueExamples":
                output += byPosition["示例前"] ?? []
                if let examples=variables["examples"],!examples.isEmpty {
                    field(render(plan.formats["new_example_chat_prompt"] ?? ""),"预设 · 示例起始")
                    field(render(examples),"对话示例")
                }
                output += byPosition["示例后"] ?? []
            case "chatHistory":output += chat
            default:break
            }
        }
        if !kinds.contains("worldInfoBefore") {inject("worldInfoBefore")}
        // RoleText supplies world, player, cast and per-turn NPC instructions.
        // Move player/lead text into their explicit slots without duplicating it.
        if let text=base["content"] {
            var context=text
            if kinds.contains("personaDescription"),let p=variables["persona"],!p.isEmpty {
                context=context.replacingOccurrences(of:"\n"+p+"\n【人物】",with:"\n【人物】")
            }
            if kinds.contains("charDescription"),let desc=variables["description"],!desc.isEmpty,
               let delimiter=context.range(of:"\n【人物】\n"),let range=context.range(of:"\n"+desc,range:delimiter.upperBound..<context.endIndex) {
                context.removeSubrange(range)
            }
            base["content"]=context
        }
        output.append(base)
        if !kinds.contains("worldInfoAfter") {inject("worldInfoAfter")}
        if !kinds.contains("dialogueExamples") {
            output += byPosition["示例前"] ?? []
            output += byPosition["示例后"] ?? []
        }
        var next=0,seen=Set<String>()
        func advance(to slot:Int) {
            while next<anchors.count,anchors[next].slot<=slot {
                let a=anchors[next]
                next += 1
                if a.active,seen.insert(a.kind).inserted {inject(a.kind)}
            }
        }
        for (slot,msg) in slots {
            advance(to:slot)
            output.append(msg)
        }
        advance(to:Int.max)
        if !seen.contains("chatHistory") {
            if kinds.contains("chatHistory") {output.append(input)}
            else {output += chat}
        }
        if group,let nudge=plan.formats["group_nudge_prompt"] {field(render(nudge),"预设 · 群聊引导")}
        return PresetResult(messages:output,stamps:matched.stamps)
    }
}

extension PresetRequest {
    private func roll(_ key:String,limit:Int)->Int {
        var hash:UInt64=14695981039346656037
        for b in (scope+"."+String(clock)+"."+key).utf8 {hash=(hash ^ UInt64(b)) &* 1099511628211}
        return Int(hash % UInt64(max(1,limit)))
    }
    private func terms(_ text:String)->[String] {
        render(text).components(separatedBy:CharacterSet(charactersIn:"，,、;；|\n")).map{
            $0.trimmingCharacters(in:.whitespacesAndNewlines)
        }.filter{!$0.isEmpty}
    }
    private func contains(_ term:String,in source:String,rule:PresetLore)->Bool {
        if !rule.useRegex && !rule.whole {
            return source.range(of:term,options:rule.sensitive ? []:.caseInsensitive) != nil
        }
        guard term.utf16.count<=512 else {return false}
        let pattern=rule.useRegex ? term:"(?<![\\p{L}\\p{N}_])"+NSRegularExpression.escapedPattern(for:term)+"(?![\\p{L}\\p{N}_])"
        guard let regex=try? NSRegularExpression(pattern:pattern,options:rule.sensitive ? []:.caseInsensitive) else {return false}
        let end=ProcessInfo.processInfo.systemUptime+0.008
        var found=false
        regex.enumerateMatches(in:source,options:.reportProgress,range:NSRange(location:0,length:source.utf16.count)) {m,_,stop in
            if m != nil {found=true}
            if found || ProcessInfo.processInfo.systemUptime>end {stop.pointee=true}
        }
        return found
    }
    private func features(_ text:String)->Set<String> {
        var result=Set<String>(),prior:Unicode.Scalar?
        for c in text.lowercased().unicodeScalars {
            guard CharacterSet.alphanumerics.contains(c) else {prior=nil;continue}
            if let p=prior {result.insert(String(p)+String(c))}
            prior=c
        }
        return result
    }
    private func matches(in transcript:[[String:String]])->(rows:[ArchiveItem],stamps:[String]) {
        let ranked=lore.sorted{$0.priority>$1.priority}
        let lines=transcript.suffix(100).map{String(($0["content"] ?? "").suffix(1000))}
        var cache=[Int:String]()
        var picked=Set<String>(),held=Set<String>(),groups=Set<String>()
        var context=""
        var embedding:NLEmbedding?
        if semantic,ranked.contains(where:{$0.trigger=="向量检索"}) {
            embedding=NLEmbedding.sentenceEmbedding(for:.simplifiedChinese)
        }
        func similar(_ text:String,to row:ArchiveItem)->Bool {
            let q=String(text.suffix(240)),doc=String((row.title+row.keys+row.body).prefix(450))
            guard !q.isEmpty else {return false}
            if let model=embedding,model.distance(between:q,and:doc)<0.35 {return true}
            let a=features(q),b=features(doc),common=a.intersection(b).count
            return common>=2 && Double(common)/sqrt(Double(a.count*b.count))>=0.115
        }
        let defaultRules=PresetLore()
        for pass in 0...(recursive ? 4:0) {
            var candidates=[ArchiveItem](),pools=[String:[ArchiveItem]]()
            for row in ranked where row.active {
                let id=row.id.uuidString
                let r=row.loreRules ?? defaultRules
                guard !picked.contains(id),clock>r.delay,pass>=r.wait,(pass==0 || r.recursive) else {continue}
                if !r.mutex.isEmpty,groups.contains(r.mutex) {continue}
                let last=timeline[id]?.last
                let age=last.map{clock-$0} ?? Int.max
                if age>0 && age<r.sticky {held.insert(id)}
                else {
                    guard age>=max(1,r.sticky)+r.cooldown,roll(id,limit:100)<r.chance else {continue}
                    if row.trigger != "常驻" {
                        if cache[r.scan]==nil {cache[r.scan]=lines.suffix(r.scan).joined(separator:"\n")}
                        let sample=(cache[r.scan] ?? "")+context
                        let hit=terms(row.keys).contains{contains($0,in:sample,rule:r)}
                        if !hit && !(row.trigger=="向量检索" && similar(sample,to:row)) {continue}
                        let more=terms(r.secondary)
                        if !more.isEmpty {
                            let matches=more.map{contains($0,in:sample,rule:r)}
                            switch r.mode.lowercased().replacingOccurrences(of:"_",with:"") {
                            case "andall","all","3":if matches.contains(false) {continue}
                            case "notall","1":if !matches.contains(false) {continue}
                            case "notany","noneof","2":if matches.contains(true) {continue}
                            case "none","4":break
                            default:if !matches.contains(true) {continue}
                            }
                        }
                    }
                }
                if r.mutex.isEmpty {candidates.append(row)}
                else {pools[r.mutex,default:[]].append(row)}
            }
            for group in pools.keys.sorted() {
                guard let pool=pools[group] else {continue}
                let reserved=pool.first{held.contains($0.id.uuidString)} ?? pool.first{$0.loreRules?.overrideGroup==true}
                var draw=roll(group,limit:pool.reduce(0){$0+($1.loreRules?.weight ?? 100)})
                let winner=reserved ?? pool.first { row in
                    draw -= row.loreRules?.weight ?? 100
                    return draw<0
                }
                if let winner {candidates.append(winner);groups.insert(group)}
            }
            guard !candidates.isEmpty else {break}
            for row in candidates {
                picked.insert(row.id.uuidString)
                if row.loreRules?.emit != false,context.utf8.count<48000 {context += "\n"+String(render(row.body).prefix(2000))}
            }
            if context.isEmpty {break}
        }
        let winners=ranked.filter{picked.contains($0.id.uuidString)}
        let stamps=winners.compactMap{row -> String? in
            guard let r=row.loreRules,r.sticky>0 || r.cooldown>0,!held.contains(row.id.uuidString) else {return nil}
            return row.id.uuidString
        }
        return (winners,stamps)
    }
}

