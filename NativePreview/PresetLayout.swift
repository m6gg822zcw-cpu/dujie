import Foundation
import SwiftUI

struct PresetPlan:Codable {
    struct Anchor: Codable { var slot:Int; var kind:String; var active:Bool; var role:String? }
    static let fields=["impersonation_prompt","new_chat_prompt","new_group_chat_prompt","new_example_chat_prompt","continue_nudge_prompt","scenario_format","personality_format","group_nudge_prompt","wi_format"]
    var formats = [String:String]()
    var anchors = [Anchor]()
    var source:Data?
}

struct PresetLore:Codable {
    var secondary:String
    var mode:String
    var sensitive:Bool
    var whole:Bool
    var scan:Int
    var recursive:Bool
    var emit:Bool
    var wait:Int
    var sticky:Int
    var cooldown:Int
    var delay:Int
    var chance:Int
    var mutex:String
    var weight:Int
    var overrideGroup:Bool
    var useRegex:Bool

    static func number(_ input:Any?, _ fallback:Int, cap:Int=999)->Int {
        let value=(input as? NSNumber)?.intValue ?? Int(input as? String ?? "") ?? fallback
        return min(cap,max(0,value))
    }
    static func position(_ key:String)->String {
        switch key {
        case "1","after","lorebookAfter","worldInfoAfter","after_char","角色设定后":return "角色设定后"
        case "4","at_depth","atDepth","depth","absolute","指定深度":return "指定深度"
        case "2","noteBefore","ANTop","作者注前":return "作者注前"
        case "3","noteAfter","ANBottom","作者注后":return "作者注后"
        case "5","exampleBefore","topOfExampleMessages","EMTop","示例前":return "示例前"
        case "6","exampleAfter","bottomOfExampleMessages","EMBottom","示例后":return "示例后"
        default:return "角色设定前"
        }
    }
    static func role(_ key:String)->String {
        switch key.lowercased() {
        case "1","user","用户":return "用户"
        case "2","assistant","model","助手":return "助手"
        default:return "系统"
        }
    }
    init(row:[String:Any]=[:],book:[String:Any]=[:],options:[String:Any]=[:]) {
        func flag(_ x:Any?)->Bool {
            if let n=x as? NSNumber {return n.boolValue}
            return ["true","1","yes"].contains((x as? String ?? "").lowercased())
        }
        func list(_ x:Any?)->String {(x as? [String])?.joined(separator:"，") ?? (x as? String ?? "")}
        func option(_ key:String,_ alias:String)->Any? {
            row[key] ?? row[alias] ?? options[key] ?? options[alias]
        }
        secondary=list(row["secondaryKeywords"] ?? row["keysecondary"] ?? row["secondaryKeys"] ?? row["secondary_keys"])
        let v=row["secondaryKeywordStrategy"] ?? option("selectiveLogic","selective_logic") ?? row["logic"]
        mode=(v as? String) ?? ["andAny","notAll","notAny","andAll","none"][Self.number(v,0,cap:4)]
        if let s=row["selective"],!flag(s){mode="none"}
        sensitive=flag(option("caseSensitive","case_sensitive"))
        whole=flag(row["matchWholeWord"] ?? row["wholeWords"] ?? option("matchWholeWords","match_whole_words"))
        scan=Self.number(option("scanDepth","scan_depth") ?? book["scan_depth"] ?? book["scanDepth"],6,cap:100)
        recursive=flag(book["recursive_scanning"] ?? book["recursive"]) && !flag(option("excludeRecursion","exclude_recursion"))
        emit = !flag(option("preventRecursion","prevent_recursion"))
        wait=Self.number(option("delayUntilRecursion","delay_until_recursion"),0)
        sticky=Self.number(row["sticky"] ?? options["sticky"],0)
        cooldown=Self.number(row["cooldown"] ?? options["cooldown"],0)
        delay=Self.number(row["delay"] ?? options["delay"],0)
        let probability=option("useProbability","use_probability")
        chance=probability != nil && !flag(probability) ? 100 : Self.number(row["probability"] ?? options["probability"],100,cap:100)
        mutex=list(row["group"] ?? options["group"])
        weight=Self.number(option("groupWeight","group_weight"),100,cap:10000)
        overrideGroup=flag(option("groupOverride","group_override"))
        useRegex=flag(option("useRegex","use_regex"))
    }
}

extension Compendium {
    static func roomID(_ r:StoryRoom)->String {ChatKey(world:r.world,person:r.person,journey:r.journey).id}
    static func presets(room:StoryRoom)->[[String:String]] {
        var seen=Set<String>()
        return ArchiveStore.shared.prompts.compactMap { row -> [String:String]? in
            guard let id=row.presetID, row.world == -1 || row.world==room.world, seen.insert(id).inserted else {return nil}
            return ["id":id,"name":row.presetTitle ?? row.group]
        }
    }
    static func worldSelection(_ world:Int)->String {
        UserDefaults.standard.string(forKey:"spring.preset.world.\(world)") ?? ""
    }
    static func selectWorldPreset(_ id:String,world:Int) {
        UserDefaults.standard.set(id,forKey:"spring.preset.world.\(world)")
    }
    static func selectPreset(_ id:String,room:StoryRoom)throws {
        guard id.isEmpty || presets(room:room).contains(where:{$0["id"]==id}) else {throw ModelProblem("该旅途未导入所选预设。")}
        UserDefaults.standard.set(id,forKey:"spring.preset.chat."+roomID(room))
    }
    static func currentPreset(room:StoryRoom)->[String:String]? {
        let c=UserDefaults.standard.string(forKey:"spring.preset.chat."+roomID(room)) ?? ""
        let options=presets(room:room)
        for id in [c,worldSelection(room.world),worldSelection(-1)] where !id.isEmpty {
            if id=="local" {return nil}
            if let found=options.first(where:{$0["id"]==id}) {return found}
        }
        return nil
    }
    static func installPreset(_ text:String,room:StoryRoom)throws -> [String:String] {
        let shelf=ArchiveStore.shared
        guard !shelf.saveFailed,let batch=try DocumentImport.fromText(text).first(where:{$0.kind=="预设"}),
              let item=batch.items.first,let id=item.presetID else {throw ModelProblem("无法安装该预设，请检查格式和本机空间。")}
        if !presets(room:room).contains(where:{$0["id"]==id}) {
            var rows=batch.items
            let origin=UUID().uuidString
            for i in rows.indices {
                rows[i].world=room.world
                rows[i].sourceName=item.presetTitle ?? "插件导入"
                rows[i].importID=origin
            }
            shelf.prompts += rows
        }
        return ["id":id,"name":item.presetTitle ?? item.group]
    }
}

struct PresetEngineSettings:View {
    @EnvironmentObject private var app:Studio
    @ObservedObject private var store=ArchiveStore.shared
    @State private var world = -1
    @State private var selection=""
    @AppStorage("spring.engine.semantic") private var semantic=false
    @AppStorage("spring.engine.readMemo") private var readMemo=true
    @AppStorage("spring.engine.recursive") private var recursive=true
    @State private var trusted=false
    private var options:[[String:String]] { Compendium.presets(room:StoryRoom(world:world,person:0)) }
    private func reload() {
        selection=Compendium.worldSelection(world)
        if selection != "local", !options.contains(where:{$0["id"]==selection}) { selection="" }
        trusted = !selection.isEmpty && UserDefaults.standard.bool(forKey:"spring.engine.trust."+selection)
    }
    var body:some View {
        Form {
            Section {
                Picker("适用范围",selection:$world) {
                    Text("所有世界").tag(-1)
                    ForEach(app.worlds.indices,id:\.self){i in Text(app.worlds[i].name).tag(i)}
                }
                Picker("使用预设",selection:$selection) {
                    Text(world == -1 ? "默认典藏":"跟随所有世界").tag("")
                    if world != -1 {Text("仅本地手写及旧版条目").tag("local")}
                    ForEach(options.indices,id:\.self){i in
                        let item=options[i]
                        let id=item["id"] ?? ""
                        Text((item["name"] ?? "")+" · "+String(id.prefix(6))).tag(id)
                    }
                }
                if !selection.isEmpty,selection != "local" {
                    if let plan=store.prompts.first(where:{$0.presetID==selection && $0.presetPlan != nil})?.presetPlan {
                        LabeledContent("保留的位置标记",value:"\(plan.anchors.count) 个")
                        LabeledContent("模板字段",value:"\(plan.formats.count) 个")
                    }
                    Toggle("允许此版本执行 EJS 模板",isOn:Binding(get:{trusted},set:{ value in
                        trusted=value
                        UserDefaults.standard.set(value,forKey:"spring.engine.trust."+selection)
                    }))
                }
            } header:{Text("请求编排")} footer:{
                Text("独立旅途的预设优先。导入的预设按版本单独选择。EJS 仅对信任的预设生效，禁用时不会执行其脚本。")
            }
            Section {
                Toggle("世界书递归扫描",isOn:$recursive)
                Toggle("本机语义向量",isOn:$semantic)
                Toggle("读取记忆摘录",isOn:$readMemo)
                Toggle("自动生成新摘录",isOn:$store.autoMemo)
            } footer:{
                Text("递归最多四次，仅限允许递归的世界书。语义检索使用设备自带中文模型，不可用时沿用本机字词匹配。关闭读取后，已有记忆仍保留。")
            }
        }
        .navigationTitle("预设与检索").navigationBarTitleDisplayMode(.inline)
        .scrollContentBackground(.hidden).background(Color.paper)
        .onAppear { world=app.featured; reload() }
        .onChange(of:world){_,_ in reload()}
        .onChange(of:selection){_,id in
            Compendium.selectWorldPreset(id,world:world)
            trusted = !id.isEmpty && UserDefaults.standard.bool(forKey:"spring.engine.trust."+id)
            if let name=options.first(where:{$0["id"]==id})?["name"] {app.currentPreset=name}
        }
    }
}
