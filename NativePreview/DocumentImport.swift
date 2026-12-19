import Foundation

enum DocumentImport {
    typealias Row = [String:Any]
    struct Batch: Identifiable {
        let id = UUID()
        let kind: String
        var items: [ArchiveItem]
        var location = ""
        var category = ""
        var skipped = 0
    }
    private static let limit = 8 * 1024 * 1024
    static func read(_ url: URL) throws -> [Batch] {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let ext = url.pathExtension.lowercased()
        guard ["json","txt"].contains(ext) else { throw ModelProblem("本版暂时只读取 TXT 和 JSON。PNG 卡、TPG 插件和脚本包尚未接入。") }
        if let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > limit {
            throw ModelProblem("文件超过 8 MB，请拆分后再导入。")
        }
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        let data = try handle.read(upToCount: limit + 1) ?? Data()
        guard !data.isEmpty, data.count <= limit else { throw ModelProblem("文件为空或超过 8 MB。") }
        let name = url.deletingPathExtension().lastPathComponent
        if ext == "txt" {
            guard let text = String(data:data,encoding:.utf8)?.trimmingCharacters(in:.whitespacesAndNewlines), !text.isEmpty else {
                throw ModelProblem("请使用含有正文的 UTF-8 文本。")
            }
            return [Batch(kind:"世界", items:[ArchiveItem(title:name, body:text)])]
        }
        return try parse(data,name:name)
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
    private static func parse(_ data:Data,name:String) throws -> [Batch] {
        let raw = try JSONSerialization.jsonObject(with:data)
        let root = raw as? Row ?? [:]
        let d = root["data"] as? Row ?? root
        let key = string(d,"name","title","worldName","characterName")
        let title = key.isEmpty ? name : key
        var results = [Batch]()
        let fields = [string(d,"description","bio","char_persona"),string(d,"personality"),string(d,"scenario"),string(d,"first_mes","firstMessage","greeting")]
        let bio = fields.filter { !$0.isEmpty }.joined(separator:"\n\n")
        let world = string(d,"world","worldview","worldView","blurb","setting","description","content","text")
        if !world.isEmpty && (fields[0].isEmpty || d["place"] != nil || d["worldName"] != nil) {
            results.append(Batch(kind:"世界",items:[ArchiveItem(title:title,body:world)],location:string(d,"place","location","startLocation"),category:string(d,"category","genre")))
        }
        if !bio.isEmpty {
            results.append(Batch(kind:"角色卡",items:[ArchiveItem(title:title,body:bio)],category:string(d,"title","occupation")))
        }
        if !world.isEmpty && !results.contains(where: { $0.kind == "世界" }) {
            results.append(Batch(kind:"世界",items:[ArchiveItem(title:title,body:world)],location:string(d,"place","location"),category:string(d,"category","genre")))
        }

        let array = raw as? [Row] ?? root["data"] as? [Row] ?? []
        let book = d["character_book"] as? Row ?? d["worldBook"] as? Row ?? d
        let ext = d["extensions"] as? Row ?? [:]
        var lore = rows(book["entries"] ?? book["lorebook"])
        var prompts = rows(d["prompts"] ?? d["messages"] ?? d["promptEntries"])
        var regex = rows(d["regex_scripts"] ?? d["regexScripts"] ?? ext["regex_scripts"] ?? d["scripts"])
        let bare = array.isEmpty ? [d] : array
        if let first = bare.first {
            if first["findRegex"] != nil || first["pattern"] != nil { regex = bare }
            else if first["keys"] != nil || first["key"] != nil || first["constant"] != nil { lore = bare }
            else if first["role"] != nil || first["prompt"] != nil || !array.isEmpty { prompts = bare }
        }
        let orders = rows(d["prompt_order"] ?? d["promptOrder"])
        let order = orders.last?["order"] as? [Row] ?? orders
        var ordered = [Row]()
        if !order.isEmpty && !prompts.isEmpty {
            var index = [String:Row]()
            for p in prompts {
                let id = string(p,"identifier","id")
                if !id.isEmpty { index[id] = p }
            }
            for slot in order {
                if var p = index[string(slot,"identifier","id")] {
                    if let enabled = slot["enabled"] as? Bool { p["enabled"] = enabled }
                    ordered.append(p)
                }
            }
            if !ordered.isEmpty { prompts = ordered }
        }
        for (kind,list) in [("世界书",lore),("预设",prompts),("正则脚本",regex)] where !list.isEmpty {
            guard list.count <= 5000 else { throw ModelProblem("单次最多导入 5000 条，请拆分文件。") }
            var items = [ArchiveItem]()
            for row in list {
                var body = kind == "正则脚本" ? string(row,"findRegex","pattern","regex","body") : string(row,"content","body","prompt","text","value")
                if body.isEmpty { continue }
                let label = string(row,"comment","scriptName","name","title","identifier")
                var item = ArchiveItem(title:label.isEmpty ? "\(title) \(items.count+1)" : label,body:body)
                item.active = (row["enabled"] as? Bool ?? true) && !(row["disable"] as? Bool ?? false) && !(row["disabled"] as? Bool ?? false)
                let group = string(row,"group","groupName","folder")
                item.group = group.isEmpty ? title : group
                if kind == "世界书" {
                    item.keys = string(row,"key","keys","keywords","primaryKeys")
                    if row["constant"] as? Bool == true || row["alwaysActive"] as? Bool == true { item.trigger = "常驻" }
                    else if row["vectorized"] as? Bool == true { item.trigger = "向量检索" }
                    let options = row["extensions"] as? Row ?? [:]
                    let position = row["position"] as? Int ?? options["position"] as? Int ?? 0
                    let marker = string(row,"position")
                    if position == 4 || marker == "at_depth" || marker == "指定深度" { item.position = "指定深度" }
                    else if position == 1 || marker == "after_char" || marker == "角色设定后" { item.position = "角色设定后" }
                    item.depth = min(999,max(0,row["depth"] as? Int ?? options["depth"] as? Int ?? 1))
                    item.priority = row["order"] as? Int ?? row["insertion_order"] as? Int ?? 100
                } else if kind == "预设" {
                    let role = string(row,"role").lowercased()
                    item.role = role == "assistant" ? "助手" : (role == "user" ? "用户" : "系统")
                } else {
                    if body.hasPrefix("/"),let end = body.lastIndex(of:"/"),end > body.startIndex {
                        let flags = body[body.index(after:end)...].filter { "ims".contains($0) }
                        let pattern = String(body[body.index(after:body.startIndex)..<end])
                        body = flags.isEmpty ? pattern : "(?\(flags))" + pattern
                    }
                    if body.isEmpty { continue }
                    item.body = body
                    item.replacement = row["replaceString"] as? String ?? row["replacement"] as? String ?? ""
                    if (row["placement"] as? [Int])?.contains(1) == true || string(row,"phase") == "发送时" { item.phase = "发送时" }
                    item.active = false
                }
                items.append(item)
            }
            if !items.isEmpty { results.append(Batch(kind:kind,items:items,skipped:list.count-items.count)) }
        }
        if results.isEmpty { throw ModelProblem("没有识别到可导入的正文、角色或条目。请检查 JSON 结构。") }
        return results
    }

    #if PREVIEW_CAPTURE
    static func check() throws {
        let card = try parse(Data(#"{"data":{"name":"云昭","description":"渡口","character_book":{"entries":[{"keys":["船"],"content":"夜航"}]}}}"#.utf8),name:"卡")
        let prompts = try parse(Data(#"{"prompts":[{"identifier":"a","content":"甲"},{"identifier":"b","content":"乙"}],"prompt_order":[{"order":[{"identifier":"b","enabled":false},{"identifier":"a"}]}]}"#.utf8),name:"预设")
        let regex = try parse(Data(#"[{"findRegex":"/ABC/gi","replaceString":"河"}]"#.utf8),name:"脚本")
        guard card.first?.items.first?.title == "云昭",card.last?.items.first?.keys == "船",
              prompts.first?.items.first?.body == "乙",prompts.first?.items.first?.active == false,
              regex.first?.items.first?.body == "(?i)ABC",regex.first?.items.first?.active == false else { throw ModelProblem("导入自测失败。") }
    }
    #endif
}
