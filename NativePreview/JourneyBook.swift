import SwiftUI

// A plan is a snapshot of the cast and the player at the start of a journey.
// Editing a draft never changes global model settings or another journey.
struct JourneyGuest: Codable, Identifiable {
    var id = UUID()
    var name: String
    var occupation: String
    var knowledge: String
    var relationship: String = "初识，尚未建立信任"
    var present = true
    var promoted: Int? = nil

    var description: String {
        [name,occupation,knowledge,relationship].filter{!$0.isEmpty}.joined(separator:"，")
    }
    static func make(world: World, excluding: Set<String>) -> JourneyGuest {
        let names=["林","程","宋","阮","许","容","温","沈","岑","余","叶","夏","萧","周"].flatMap {
            family in ["晚棠","景明","青石","望舒","如意","念安","书野","长风","行舟","笙","知秋"].map { family+$0 }
        }
        let genre=world.category+String(world.blurb.prefix(150))
        let future=["星际","星河","太空","赛博","机甲"].contains { genre.contains($0) }
        let modern=["现代","都市","校园","公司","地铁"].contains { genre.contains($0) }
        let jobs = future ? ["航道测绘员","维修技师","补给站值班员","信号员"] :
            (modern ? ["实习记者","外卖员","社区医生","书店店员"] : ["行脚医者","货郎","雕版匠","茶商","渔人","行商","信使"])
        let clues = ["曾在这里遗失了一件信物","熟悉附近的道路，对远方的传闻半信半疑","正等一位迟迟未到的旧友","见过昨夜这里的动静，不知其缘由","刚从邻城来，不了解本地的秘闻"]
        let name=names.filter{!excluding.contains($0)}.randomElement() ?? "过客\(excluding.count+1)"
        return JourneyGuest(name:name,occupation:jobs.randomElement() ?? "旅人",knowledge:"在\(world.place)，\(clues.randomElement() ?? "正在赶路")")
    }
}

struct JourneyPlan: Codable {
    var title = ""
    var name = ""
    var persona = ""
    var members: [Int] = []
    var randomNPC = false
    var multi = false
    var second: Int? = nil
    var presetID: String? = nil
    var guests = [JourneyGuest]()

    var referencedActors:Set<Int> {
        var result=Set(members)
        if let second {result.insert(second)}
        result.formUnion(guests.compactMap(\.promoted))
        return result
    }

    // A deleted preset must not make an otherwise valid save unreadable.
    @MainActor
    mutating func useAvailablePreset(for key:ChatKey) -> Bool {
        guard let selection=presetID,!selection.isEmpty,
              !Compendium.presets(room:key.room).contains(where:{$0["id"]==selection}) else {return true}
        presetID=nil
        return false
    }

    func encounter(take:Int) -> String? {
        let present=guests.filter{$0.present && $0.promoted==nil}
        guard randomNPC,!present.isEmpty,take>0 else {return nil}
        return present[(take/3)%present.count].description
    }
    func guestPrompt(take:Int) -> String {
        guard let record=encounter(take:take) else {return "聚焦已出场的人物，不新增临时路人。"}
        return """
        本段可自然遇见的路人档案：\(record)。
        只有在情境合适时才出场，不可凭空得知其他人的经历。重逢时沿用姓名、身份和前文关系。由旁白简述其言行，不替玩家决定行动。
        """
    }
    @MainActor
    static func defaults(_ key:ChatKey,app:Studio) -> JourneyPlan {
        var result=JourneyPlan()
        let world=app.worlds[key.world]
        result.title=world.name+" · "+app.cast[key.person].name
        result.name=app.name
        result.persona=app.persona
        result.multi=app.multi
        result.members=world.members.filter{app.cast.indices.contains($0) && app.cast[$0].removed != true}
        if !result.members.contains(key.person) {result.members.append(key.person)}
        result.randomNPC=app.guestWorlds.contains(key.world)
        if result.randomNPC {result.addGuest(world:world,cast:app.cast)}
        return result
    }
    mutating func addGuest(world:World,cast:[Person]) {
        let names=Set(cast.map(\.name)+guests.map(\.name))
        guests.append(.make(world:world,excluding:names))
    }
    @MainActor
    func validated(_ key:ChatKey,app:Studio) throws -> JourneyPlan {
        guard app.worlds.indices.contains(key.world),app.cast.indices.contains(key.person),
              app.worlds[key.world].removed != true,app.cast[key.person].removed != true else {
            throw ModelProblem("当前世界或角色已移除，请重新选择。")
        }
        var plan=self
        plan.name=name.trimmingCharacters(in:.whitespacesAndNewlines)
        if plan.name.isEmpty {plan.name="旅人"}
        plan.title=String(title.trimmingCharacters(in:.whitespacesAndNewlines).prefix(90))
        if plan.title.isEmpty {plan.title=app.worlds[key.world].name+" · "+app.cast[key.person].name}
        plan.members=members.filter {app.cast.indices.contains($0) && app.cast[$0].removed != true}
        if !plan.members.contains(key.person) {plan.members.insert(key.person,at:0)}
        if !multi || second==key.person || !plan.members.contains(second ?? -1) {plan.second=nil}
        if plan.randomNPC && plan.guests.isEmpty {plan.addGuest(world:app.worlds[key.world],cast:app.cast)}
        for guest in plan.guests where guest.name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {
            throw ModelProblem("请填写路人姓名或移除空白档案。")
        }
        return plan
    }
}

@MainActor final class JourneyBook: ObservableObject {
    static let shared=JourneyBook()
    @Published private(set) var plans: [String:JourneyPlan]=[:]
    private let file:URL
    private var failed=false
    init(folder:URL?=nil) {
        file=(folder ?? URL.applicationSupportDirectory).appendingPathComponent("JourneyBook-v1.json")
        if FileManager.default.fileExists(atPath:file.path) {
            do { plans=try JSONDecoder().decode([String:JourneyPlan].self,from:Data(contentsOf:file)) }
            catch { failed=true }
        }
    }
    func plan(_ key:ChatKey) -> JourneyPlan? {plans[key.id]}
    private func write(_ next:[String:JourneyPlan]) throws {
        guard !failed else {throw ModelProblem("旅途档案读取失败，已保留原文件。请解锁设备后重启。")}
        try FileManager.default.createDirectory(at:file.deletingLastPathComponent(),withIntermediateDirectories:true)
        let data=try JSONEncoder().encode(next)
        try data.write(to:file,options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication])
        plans=next
    }
    func save(_ plan:JourneyPlan,for key:ChatKey) throws {
        var next=plans
        next[key.id]=plan
        try write(next)
    }
    func remove(_ key:ChatKey) throws {
        guard plans[key.id] != nil else {return}
        var next=plans
        next.removeValue(forKey:key.id)
        try write(next)
    }
    func copy(from key:ChatKey,to other:ChatKey) throws {
        if var entry=plans[key.id] {
            entry.title+=" · 副本"
            try save(entry,for:other)
        }
    }
    func apply(_ plan:JourneyPlan,for key:ChatKey,app:Studio) throws {
        let value=try plan.validated(key,app:app)
        let previous=plans[key.id]
        try save(value,for:key)
        do {
            try Compendium.selectPreset(value.presetID ?? "",room:key.room)
        } catch {
            if let previous {try? save(previous,for:key)} else {try? remove(key)}
            throw error
        }
    }
    func create(world:Int,person:Int,app:Studio) throws -> ChatKey {
        guard app.worlds.indices.contains(world),app.cast.indices.contains(person) else {
            throw ModelProblem("请选择有效的世界和角色。")
        }
        let key=ChatKey(world:world,person:person,journey:UUID().uuidString)
        var draft=JourneyPlan.defaults(key,app:app)
        draft.title+=" · "+Date.now.formatted(date:.omitted,time:.shortened)
        try apply(draft,for:key,app:app)
        return key
    }
}

#if PREVIEW_CAPTURE
@MainActor enum JourneyChecks {
    static func run() throws {
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        defer {try? FileManager.default.removeItem(at:root)}
        let app=Studio()
        let original=app.name
        let book=JourneyBook(folder:root)
        let a=ChatKey(world:0,person:0,journey:UUID().uuidString)
        let b=ChatKey(world:0,person:0,journey:UUID().uuidString)
        var draft=JourneyPlan.defaults(a,app:app)
        draft.randomNPC=true
        draft.multi=true
        draft.second=1
        draft.name="　澄江　"
        draft=try draft.validated(a,app:app)
        guard draft.name=="澄江",draft.second==1,draft.guests.count==1,
              draft.guestPrompt(take:1).contains(draft.guests[0].name),app.name==original,
              book.plan(a)==nil else {throw ModelProblem("旅途草稿隔离失败。")}
        try book.save(draft,for:a)
        try book.copy(from:a,to:b)
        draft.name="江雪"
        draft.guests[0].present=false
        draft.members=[0]
        draft=try draft.validated(b,app:app)
        try book.save(draft,for:b)
        let restored=JourneyBook(folder:root)
        guard a.id != b.id,restored.plan(a)?.name=="澄江",restored.plan(b)?.name=="江雪",
              restored.plan(a)?.encounter(take:1) != nil,restored.plan(b)?.encounter(take:1)==nil,
              restored.plan(b)?.second==nil else {throw ModelProblem("旅途独立存储或成员校验失败。")}
        try restored.remove(a)
        guard restored.plan(a)==nil,restored.plan(b) != nil else {throw ModelProblem("旅途删除隔离失败。")}
        let url=root.appendingPathComponent("设定.json")
        let sample = #"{"prompts":[{"identifier":"a","content":"地点 {{place}}"},{"identifier":"b","content":"关闭的条目"}],"prompt_order":[{"order":[{"identifier":"b","enabled":false},{"identifier":"a"}]}]}"#
        try Data(sample.utf8).write(to:url)
        let template=try JourneyTemplate.read(url)
        let messages=template.rendered(name:"青丘",place:"渡口",text:"月圆",player:"旅人")
        guard messages.count==2,messages.first?["content"]=="地点 渡口",messages.last?["content"]?.contains("月圆")==true
        else {throw ModelProblem("扩写预设导入、开关或替换失败。")}
    }
}
#endif

