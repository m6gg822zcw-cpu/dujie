import Foundation
import CryptoKit

enum DocumentImport {
    typealias Row = [String:Any]
    struct Batch: Identifiable {
        let id = UUID()
        let kind: String
        var items: [ArchiveItem]
        var location = ""
        var category = ""
        var skipped = 0
        var markers = 0
        var source = ""
        var ignoredFiles = 0
        var plugin:PluginPackage? = nil
        var sourceData:Data? = nil
        var personality:String? = nil
        var scenario:String? = nil
        var examples:String? = nil
        var greeting:String? = nil
    }
    private static let limit = 8 * 1024 * 1024

    /// The caller begins security-scoped access in the document callback.
    /// Coordinate just the bounded read; parse and decompress outside the lock.
    static func read(_ url:URL) throws -> [Batch] {
        guard url.isFileURL else { throw ModelProblem("请从「文件」选择本地或 iCloud 资料。") }
        try Task.checkCancellation()
        let ext=url.pathExtension.lowercased()
        let maxBytes=["zip","tpg"].contains(ext) ? 32 * 1024 * 1024 : limit
        var coordination:NSError?
        var result:Result<Data,Error>?
        NSFileCoordinator().coordinate(readingItemAt:url,options:.withoutChanges,error:&coordination) { resolved in
            result=Result { try bytes(resolved,limit:maxBytes) }
        }
        if let error=coordination { throw error }
        guard let result else {throw ModelProblem("未能读取所选文件，请复制到本机的春庭文件夹后重试。")}
        let data=try result.get()
        try Task.checkCancellation()
        if ext=="tpg" {
            return [Batch(kind:"Tavo 插件",items:[],plugin:try PluginPackage.parse(data))]
        }
        if ext=="zip" || data.starts(with:[0x50,0x4b,0x03,0x04]) {
            if let plugin=try PluginPackage.detect(data) {
                return [Batch(kind:"Tavo 插件",items:[],plugin:plugin)]
            }
            let sources=try ImportZip.files(data)
            var all=[Batch]()
            var ignored=0
            var count=0
            for entry in sources {
                try Task.checkCancellation()
                do {
                    var extracted=try decode(entry.data,name:entry.name)
                    for i in extracted.indices { extracted[i].source=entry.name }
                    count += extracted.reduce(0){$0+$1.items.count}
                    all.append(contentsOf:extracted)
                } catch {
                    if sources.count==1 {throw error}
                    ignored+=1
                }
                guard count<=5000 else {throw ModelProblem("包内条目总量超过 5000 项，请拆分导入。")}
            }
            guard !all.isEmpty else { throw ModelProblem("ZIP 包中没有可识别的 JSON 或 TXT 资料。") }
            for i in all.indices {all[i].ignoredFiles=ignored}
            return all
        }
        return try decode(data,name:url.lastPathComponent)
    }
    private static func bytes(_ url:URL,limit:Int) throws -> Data {
        let info=try url.resourceValues(forKeys:[.isRegularFileKey,.fileSizeKey,.isSymbolicLinkKey])
        guard info.isRegularFile != false,info.isSymbolicLink != true else {throw ModelProblem("请选择资料文件，不能选择文件夹或链接。")}
        guard (info.fileSize ?? 0)<=limit else {throw ModelProblem("单个文件不能超过 \(limit/1024/1024) MB。")}
        let handle=try FileHandle(forReadingFrom:url)
        defer {try? handle.close()}
        var data=Data()
        while data.count<=limit {
            try Task.checkCancellation()
            guard let piece=try handle.read(upToCount:min(64*1024,limit+1-data.count)),!piece.isEmpty else {break}
            data.append(piece)
        }
        guard !data.isEmpty && data.count<=limit else {throw ModelProblem("文件为空或超过 \(limit/1024/1024) MB。")}
        return data
    }
    static func fromText(_ text:String) throws -> [Batch] {
        guard text.utf8.count<=limit else {throw ModelProblem("粘贴内容超过 8 MB。")}
        let cleaned=text.trimmingCharacters(in:CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn:"\u{FEFF}")))
        let json=cleaned.hasPrefix("{") || cleaned.hasPrefix("[")
        return try decode(Data(cleaned.utf8),name:json ? "粘贴的资料.json":"粘贴的世界.txt")
    }
    private static func decode(_ bytes:Data,name:String) throws -> [Batch] {
        let file=(name as NSString).lastPathComponent as NSString
        let title=file.deletingPathExtension
        let ext=file.pathExtension.lowercased()
        if ext=="txt" {
            guard let text=String(data:bytes,encoding:.utf8)?.trimmingCharacters(in:.whitespacesAndNewlines),!text.isEmpty else {
                throw ModelProblem("请使用含有正文的 UTF-8 文本。")
            }
            return [Batch(kind:"世界", items:[ArchiveItem(title:title,body:text)],sourceData:bytes)]
        }
        let prefix=String(decoding:bytes.prefix(64),as:UTF8.self).trimmingCharacters(in:.whitespacesAndNewlines)
        guard ext=="json" || prefix.hasPrefix("{") || prefix.hasPrefix("[") else {
            throw ModelProblem("支持 TPG 插件、JSON、TXT 或 ZIP。请使用完整的插件压缩包。")
        }
        do { return try parse(bytes,name:title) }
        catch let message as ModelProblem {throw message}
        catch {throw ModelProblem("无法解析 \(name)。请检查 JSON 是否完整，或先下载到本机再选择。")}
    }

    private static func string(_ row: Row, _ keys: String...) -> String {
        for k in keys {
            if let s = row[k] as? String, !s.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty { return s }
            if let a = row[k] as? [String], !a.isEmpty { return a.joined(separator:"，") }
        }
        return ""
    }
    private static func rows(_ value: Any?) -> [Row] {
        if let arr = value as? [Row] { return arr }
        if let dict = value as? Row {
            return dict.keys.sorted { $0.localizedStandardCompare($1) == .orderedAscending }.compactMap { dict[$0] as? Row }
        }
        return []
    }
    private static let markerIDs: Set<String> = [
        "worldInfoBefore", "personaDescription", "charDescription", "charPersonality",
        "scenario", "worldInfoAfter", "dialogueExamples", "chatHistory"
    ]
    private static func identifier(_ value: Any?) -> String {
        if let row = value as? Row { return identifier(row["identifier"] ?? row["id"]) }
        if let text = value as? String { return text.trimmingCharacters(in:.whitespacesAndNewlines) }
        return (value as? NSNumber)?.stringValue ?? ""
    }
    private static func flag(_ value: Any?, fallback: Bool = true) -> Bool {
        if let number = value as? NSNumber { return number.boolValue }
        guard let text = value as? String else { return fallback }
        let cleaned = text.trimmingCharacters(in:.whitespacesAndNewlines).lowercased()
        return !["false","no","off","0",""].contains(cleaned)
    }
    private static func isActive(_ row: Row, slot: Row = [:]) -> Bool {
        let allowed = flag(row["active"] ?? row["isActive"]) && flag(slot["active"] ?? slot["isActive"])
        let enabled = slot["enabled"] ?? slot["isEnabled"] ?? row["enabled"] ?? row["isEnabled"]
        let disabled = slot["disabled"] ?? slot["disable"] ?? row["disabled"] ?? row["disable"]
        return allowed && flag(enabled) && !flag(disabled, fallback:false)
    }
    private static func isMarker(_ row: Row) -> Bool {
        markerIDs.contains(identifier(row)) || string(row,"type").lowercased()=="marker"
            || flag(row["marker"] ?? row["isMarker"],fallback:false)
    }
    private static func looksLikeLore(_ row: Row) -> Bool {
        row["key"] != nil || row["keys"] != nil || row["keywords"] != nil || row["constant"] != nil
            || row["primaryKeys"] != nil || ["constant","keyword","vector","vectorized"].contains(string(row,"strategy"))
    }
    private static func arrange(_ prompts:[Row], sequence:Any?) throws -> [Row] {
        guard !prompts.isEmpty else { return [] }
        guard prompts.count <= 5000 else { throw ModelProblem("单次最多导入 5000 条，请拆分文件。") }
        guard let sequence, !(sequence is NSNull) else { return prompts }
        guard let refs = sequence as? [Any] else { throw ModelProblem("预设顺序表格式错误，请检查 prompt_order。") }
        let groups = refs.compactMap { $0 as? Row }.filter { $0["order"] is [Any] }
        let preferred = groups.first { identifier($0["character_id"] ?? $0["characterId"]) == "100001" } ?? groups.first
        let order = preferred?["order"] as? [Any] ?? refs
        if order.isEmpty { return prompts }
        guard order.count <= 10000 else { throw ModelProblem("预设排序表超过 10000 项，请检查文件。") }
        // Only store source indices. Repeated references must never multiply a prompt's text.
        var index = [String:Int]()
        for (i,row) in prompts.enumerated() {
            let id = identifier(row)
            if !id.isEmpty && index[id] == nil { index[id] = i }
        }
        var output = [Row]()
        var used = Set<Int>()
        for ref in order {
            guard let i = index[identifier(ref)], used.insert(i).inserted else { continue }
            var row = prompts[i]
            row["active"] = isActive(row,slot:ref as? Row ?? [:])
            // Final status reflects both the definition and this ordering group.
            row["enabled"] = true
            row["disabled"] = false
            output.append(row)
        }
        for i in prompts.indices where !used.contains(i) {
            var row = prompts[i]
            row["active"] = false
            output.append(row)
        }
        return output
    }

    private static func parse(_ data:Data,name:String) throws -> [Batch] {
        let raw = try JSONSerialization.jsonObject(with:data)
        let root = raw as? Row ?? [:]
        let nested = root["data"] as? Row
        let wrapper = root["preset"] as? Row ?? nested?["preset"] as? Row
        let d = wrapper?["data"] as? Row ?? wrapper ?? nested ?? root
        let key = string(d,"name","title","worldName","characterName")
        let title = String((key.isEmpty ? name : key).prefix(240))
        var results = [Batch]()
        let direct = raw as? [Row] ?? root["data"] as? [Row] ?? []
        let array = wrapper?["data"] as? [Row] ?? root["preset"] as? [Row] ?? direct
        let book = d["character_book"] as? Row ?? d["worldBook"] as? Row
        let ext = d["extensions"] as? Row ?? [:]
        let spec = string(d,"tavo_spec","spec","type").lowercased()
        let sequence = d["prompt_order"] ?? d["promptOrder"] ?? wrapper?["prompt_order"] ?? wrapper?["promptOrder"]
        var lore = rows(book?["entries"] ?? book?["lorebook"] ?? d["lorebook"])
        var prompts = rows(d["prompts"] ?? d["messages"] ?? d["promptEntries"])
        let scriptData = d["regex_scripts"] ?? d["regexScripts"] ?? d["scripts"]
        var regex = rows(scriptData ?? ext["regex_scripts"] ?? ext["regexScripts"])
        let entries = rows(d["entries"] ?? d["items"])
        if !entries.isEmpty {
            let isLore = spec.contains("lorebook") || entries.contains(where:looksLikeLore)
            if isLore { lore = entries }
            else if prompts.isEmpty { prompts = entries }
        }
        let bare = array.isEmpty ? [d] : array
        if let first = bare.first {
            if first["findRegex"] != nil || first["pattern"] != nil { regex = bare }
            else if looksLikeLore(first) && lore.isEmpty { lore = bare }
            else if prompts.isEmpty && (first["role"] != nil || first["prompt"] != nil || !array.isEmpty) { prompts = bare }
        }
        prompts = try arrange(prompts,sequence:sequence)

        // The description on an exported preset is metadata, not an extra character or world.
        if prompts.isEmpty && (book != nil || lore.isEmpty) {
            let fields = [string(d,"description","bio","char_persona"),string(d,"personality"),string(d,"scenario"),string(d,"first_mes","firstMessage","greeting")]
            let bio = fields.first(where:{!$0.isEmpty}) ?? ""
            let world = string(d,"world","worldview","worldView","blurb","setting","description","content","text")
            if !world.isEmpty && (fields[0].isEmpty || d["place"] != nil || d["worldName"] != nil) {
                results.append(Batch(kind:"世界",items:[ArchiveItem(title:title,body:world)],location:string(d,"place","location","startLocation"),category:string(d,"category","genre")))
            }
            if !bio.isEmpty {
                results.append(Batch(kind:"角色卡",items:[ArchiveItem(title:title,body:bio)],category:string(d,"title","occupation"),personality:fields[1],scenario:fields[2],examples:string(d,"mes_example","mesExample","examples","example_dialogue"),greeting:fields[3]))
            }
            if !world.isEmpty && !results.contains(where: { $0.kind == "世界" }) {
                results.append(Batch(kind:"世界",items:[ArchiveItem(title:title,body:world)],location:string(d,"place","location"),category:string(d,"category","genre")))
            }
        }
        let checksum = SHA256.hash(data:data).map {String(format:"%02x",$0)}.joined()
        for (kind,list) in [("世界书",lore),("预设",prompts),("正则脚本",regex)] where !list.isEmpty {
            guard list.count <= 5000 else { throw ModelProblem("单次最多导入 5000 条，请拆分文件。") }
            var items = [ArchiveItem]()
            var markers = 0
            var layout = PresetPlan()
            for (ordinal,row) in list.enumerated() {
                if kind == "预设", isMarker(row) {
                    layout.anchors.append(.init(slot:ordinal,kind:identifier(row),active:isActive(row)))
                    markers += 1
                    continue
                }
                var body = kind == "正则脚本" ? string(row,"findRegex","pattern","regex","body") : string(row,"content","body","prompt","text","value")
                if body.isEmpty { continue }
                let label = string(row,"comment","scriptName","name","title","identifier")
                var item = ArchiveItem(title:label.isEmpty ? "\(title) \(items.count+1)" : label,body:body)
                item.active = isActive(row)
                let group = string(row,"group","groupName","folder")
                item.group = group.isEmpty ? title : group
                if kind == "世界书" {
                    item.keys = string(row,"key","keys","keywords","primaryKeys")
                    let options = row["extensions"] as? Row ?? [:]
                    let source = book ?? d
                    let rules = PresetLore(row:row,book:source,options:options)
                    item.loreRules = rules
                    if flag(row["constant"] ?? row["alwaysActive"],fallback:false) || row["strategy"] as? String == "constant" { item.trigger = "常驻" }
                    else if flag(row["vectorized"] ?? options["vectorized"],fallback:false) || ["vector","vectorized"].contains(string(row,"strategy")) { item.trigger = "向量检索" }
                    let position = options["dujiePosition"] ?? row["injectionPosition"] ?? row["position"] ?? options["position"]
                    item.position = PresetLore.position(identifier(position))
                    item.depth = PresetLore.number(row["injectionDepth"] ?? row["depth"] ?? options["depth"],1)
                    item.priority = PresetLore.number(row["order"] ?? row["insertion_order"] ?? row["priority"],100,cap:1_000_000)
                    item.role = PresetLore.role(identifier(row["injectionRole"] ?? row["role"] ?? options["role"]))
                    item.active = item.active && flag(source["enabled"])
                    item.group = string(row,"folder","groupName").isEmpty ? title : string(row,"folder","groupName")
                } else if kind == "预设" {
                    item.presetID = checksum
                    item.presetTitle = title
                    item.presetSlot = ordinal
                    item.presetIdentifier = identifier(row)
                    let position = identifier(row["injection_position"] ?? row["injectionPosition"])
                    if ["1","atDepth","depth","absolute"].contains(position) {
                        item.position = "指定深度"
                        item.depth = PresetLore.number(row["injection_depth"] ?? row["injectionDepth"],1)
                    }
                    let role = string(row,"role").lowercased()
                    item.role = ["assistant","model","助手"].contains(role) ? "助手" : (["user","用户"].contains(role) ? "用户" : "系统")
                } else {
                    if body.hasPrefix("/"),let end = body.lastIndex(of:"/"),end > body.startIndex {
                        let suffix = body[body.index(after:end)...]
                        item.matchAll = suffix.contains("g")
                        let flags = suffix.filter { "ims".contains($0) }
                        let pattern = String(body[body.index(after:body.startIndex)..<end])
                        body = flags.isEmpty ? pattern : "(?\(flags))" + pattern
                    }
                    if body.isEmpty { continue }
                    item.body = body
                    item.replacement = row["replaceString"] as? String ?? row["replacement"] as? String ?? ""
                    item.scopes = row["placement"] as? [Int]
                    if flag(row["promptOnly"],fallback:false) || string(row,"phase") == "发送时" ||
                        (item.scopes?.contains(1) == true && !flag(row["markdownOnly"],fallback:false)) { item.phase = "发送时" }
                    item.active = false
                }
                items.append(item)
            }
            if !items.isEmpty {
                if kind == "预设" {
                    for k in PresetPlan.fields {
                        if let value = (d[k] ?? wrapper?[k] ?? root[k]) as? String {layout.formats[k]=value}
                    }
                    layout.source = data
                    items[0].presetPlan = layout
                }
                var batch = Batch(kind:kind,items:items,skipped:list.count-items.count-markers)
                batch.markers = markers
                results.append(batch)
            }
        }
        if results.isEmpty { throw ModelProblem("没有识别到可导入的正文、角色或条目。请检查 JSON 结构。") }
        for i in results.indices { results[i].sourceData = data }
        return results
    }

    #if PREVIEW_CAPTURE
    static func check() throws {
        let envelope = try parse(Data(#"{"preset":{"data":{"description":"不是角色","entries":[{"identifier":"a","content":"甲"},{"identifier":"b","content":"乙","isActive":false},{"identifier":"c","content":"丙"},{"identifier":"chatHistory","content":""},{"identifier":"f","content":""}],"promptOrder":[{"characterId":7,"order":[{"identifier":"b"}]},{"characterId":"100001","order":[{"identifier":"b","enabled":true},{"identifier":"b"},{"identifier":"a","isEnabled":true},{"identifier":"chatHistory"}]},{"characterId":8,"order":[{"identifier":"c"}]}]}}}"#.utf8),name:"嵌套")
        let items = try parse(Data(#"{"items":[{"type":"marker","content":" "},{"id":"a","role":"model","text":"回应","active":"false"}]}"#.utf8),name:"测试")
        guard envelope.count==1,let full=envelope.first,full.kind=="预设",
              full.items.map({$0.body})==["乙","甲","丙"],full.items.map({$0.active})==[false,true,false],
              full.markers==1,full.skipped==1,items.first?.markers==1,items.first?.items.first?.role=="助手",
              items.first?.items.first?.active==false else { throw ModelProblem("预设顺序与开关自测失败。") }
        var definitions = [Row]()
        var order = [Row]()
        for i in 0..<100 {
            let id = "item-\(i)"
            definitions.append(["identifier":id,"content":i<92 ? "正文\(i)" : "","marker":i>=92])
            order.append(["identifier":id,"enabled":i<90])
        }
        let group:Row = ["character_id":100001,"order":order]
        let sample:Row = ["prompts":definitions,"prompt_order":[group]]
        let batches = try parse(JSONSerialization.data(withJSONObject:sample),name:"100项")
        guard let batch = batches.first,batch.items.count==92,batch.items.filter({$0.active}).count==90,
              batch.markers==8,batch.skipped==0 else { throw ModelProblem("预设条目计数自测失败。") }
        let card = try parse(Data(#"{"data":{"name":"云昭","description":"渡口","character_book":{"entries":[{"keys":["船"],"content":"夜航"}]}}}"#.utf8),name:"卡")
        let prompts = try parse(Data(#"{"prompts":[{"identifier":"a","content":"甲"},{"identifier":"b","content":"乙"}],"prompt_order":[{"order":[{"identifier":"b","enabled":false},{"identifier":"a"}]}]}"#.utf8),name:"预设")
        let regex = try parse(Data(#"[{"findRegex":"/ABC/gi","replaceString":"河"}]"#.utf8),name:"脚本")
        guard card.first?.items.first?.title == "云昭",card.last?.items.first?.keys == "船",
              prompts.first?.items.first?.body == "乙",prompts.first?.items.first?.active == false,
              regex.first?.items.first?.body == "(?i)ABC",regex.first?.items.first?.active == false else { throw ModelProblem("导入自测失败。") }
    }
    #endif
}
