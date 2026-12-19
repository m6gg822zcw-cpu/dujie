import SwiftUI
import UIKit

// The native library is independent from the original app container.
enum ArchiveKind: String, CaseIterable, Identifiable {
    case lore = "世界书", preset = "预设", regex = "正则脚本", memory = "长期记忆"
    var id: String { rawValue }
    var icon: String {
        switch self {
        case .lore: return "book.closed.fill"
        case .preset: return "slider.horizontal.3"
        case .regex: return "chevron.left.forwardslash.chevron.right"
        case .memory: return "brain.head.profile"
        }
    }
    var tint: Color {
        switch self {
        case .lore: return Color(red: 0.73, green: 0.26, blue: 0.21)
        case .preset: return Color(red: 0.24, green: 0.47, blue: 0.45)
        case .regex: return Color(red: 0.29, green: 0.41, blue: 0.59)
        case .memory: return Color(red: 0.55, green: 0.38, blue: 0.52)
        }
    }
    var unit: String {
        switch self {
        case .lore: return "条目"
        case .preset: return "提示词"
        case .regex: return "脚本"
        case .memory: return "记忆"
        }
    }
}

struct ArchiveItem: Identifiable, Codable {
    var id = UUID()
    var title: String = ""
    var body: String = ""
    var active = true
    var group = "未分组"
    var keys = ""
    var trigger = "关键词"
    var position = "角色设定前"
    var depth = 1
    var priority = 100
    var role = "系统"
    var phase = "显示时"
    var replacement = ""
    var world = -1
    var person: Int?
    var automaticKey: String?
    var importID: String?
    var sourceDigest: String?
    var importedBytes: Data?
    var sourceName: String?
    var presetID: String?
    var presetTitle: String?
    var presetSlot: Int?
    var presetIdentifier: String?
    var presetPlan: PresetPlan?
    var loreRules: PresetLore?
    var scopes: [Int]?
    var matchAll: Bool?
    var journeyID: String?
    var memoryTurn: Int?
    var memoryAnchor: String?
}

final class ArchiveStore: ObservableObject {
    static let shared = ArchiveStore()
    @Published var lore: [ArchiveItem] = [
        ArchiveItem(title: "月下渡口", body: "月圆子时，渡口浮出水面。摆渡人只收旧铜钱。", group: "青丘地志", keys: "渡口，月圆，乌篷船"),
        ArchiveItem(title: "逆流河", body: "青丘与人间隔着一条倒流的河。潮头向里时，渡船方能靠岸。", group: "青丘地志", keys: "潮水，河面"),
        ArchiveItem(title: "点名之禁", body: "船家点名时，若有旁人先应，登船的就会变成那个人。", group: "渡船禁忌", trigger: "常驻", position: "角色设定后"),
        ArchiveItem(title: "失影之人", body: "七年前的上元夜，一名佩剑少年在此失去了影子。", active: false, group: "人物旧事", keys: "裴朔，影子", trigger: "向量检索")
    ] { didSet { persist() } }
    @Published var prompts: [ArchiveItem] = [
        ArchiveItem(title: "世界基调", body: "从青丘渡口的声音和光影写起，让细节交代异事。"),
        ArchiveItem(title: "角色视角", body: "角色依照各自所见、所知行动，保留彼此间的信息差。"),
        ArchiveItem(title: "叙事节奏", body: "一轮只推进一个关键变化，给旅人留下选择。", role: "助手"),
        ArchiveItem(title: "对白格式", body: "用引号标出台词，动作和环境另起一段。")
    ] { didSet { persist() } }
    @Published var scripts: [ArchiveItem] = [
        ArchiveItem(title: "隐藏推演", body: #"<推演>([\s\S]*?)</推演>"#),
        ArchiveItem(title: "清理统计尾注", body: #"<字数楼层>.*?</字数楼层>"#),
        ArchiveItem(title: "统一称呼", body: "渡客", active: false, phase: "发送时", replacement: "旅人")
    ] { didSet { persist() } }
    @Published var memories: [ArchiveItem] = [
        ArchiveItem(title: "渡口的铜钱", body: "云昭将一枚缺角的旧铜钱交给了我，嘱咐我留到回程再用。", group: "青丘夜渡"),
        ArchiveItem(title: "褪色的红绳", body: "裴朔一直在找七年前失踪的孩子。剑柄上的红绳是唯一的线索。", group: "青丘夜渡")
    ] { didSet { persist() } }
    @Published var temperature = 0.85 { didSet { persist() } }
    @Published var topP = 0.95 { didSet { persist() } }
    @Published var context = 8192 { didSet { persist() } }
    @Published var autoMemo = false { didSet { persist() } }
    @Published var interval = 20 { didSet { persist() } }
    @Published private(set) var saveFailed = false
    @Published var deleted = [DiscardedSet]() {didSet {persist()}}
    private var loaded = false
    private var pending: DispatchWorkItem?
    private static let writes = DispatchQueue(label:"app.dujie.compendium",qos:.utility)
    private static var file: URL {
        URL.applicationSupportDirectory.appendingPathComponent("compendium-v1.json")
    }
    private struct Snapshot: Codable {
        var lore, prompts, scripts, memories: [ArchiveItem]
        var temperature, topP: Double
        var context, interval: Int
        var autoMemo: Bool
        var deleted:[DiscardedSet]?
    }
    private init() {
        if FileManager.default.fileExists(atPath: Self.file.path) {
            do {
                let state = try JSONDecoder().decode(Snapshot.self, from: Data(contentsOf:Self.file))
                lore = state.lore
                prompts = state.prompts
                scripts = state.scripts
                memories = state.memories
                temperature = state.temperature
                topP = state.topP
                context = state.context
                deleted = state.deleted ?? []
                autoMemo = state.autoMemo
                interval = max(5,state.interval)
            } catch {
                saveFailed = true
                lore = []; prompts = []; scripts = []; memories = []
                return
            }
        } else {
            for i in lore.indices { lore[i].world = 0 }
            for i in prompts.indices { prompts[i].world = 0 }
            for i in memories.indices { memories[i].world = 0 }
        }
        loaded = true
    }
    func commitArchive() throws {
        guard loaded else {throw ModelProblem("典藏读取失败，原有文件已保留。")}
        pending?.cancel()
        pending=nil
        let state=Snapshot(lore:lore,prompts:prompts,scripts:scripts,memories:memories,temperature:temperature,topP:topP,context:context,interval:interval,autoMemo:autoMemo,deleted:deleted)
        try Self.writes.sync {
            try FileManager.default.createDirectory(at:Self.file.deletingLastPathComponent(),withIntermediateDirectories:true)
            try JSONEncoder().encode(state).write(to:Self.file,options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication])
        }
        saveFailed=false
    }
    private func persist() {
        guard loaded else { return }
        let state = Snapshot(lore:lore, prompts:prompts, scripts:scripts, memories:memories, temperature:temperature, topP:topP, context:context, interval:interval, autoMemo:autoMemo, deleted:deleted)
        pending?.cancel()
        let job = DispatchWorkItem {
            do {
                try FileManager.default.createDirectory(at: Self.file.deletingLastPathComponent(),withIntermediateDirectories:true)
                try JSONEncoder().encode(state).write(to: Self.file, options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication])
                DispatchQueue.main.async { if ArchiveStore.shared.saveFailed { ArchiveStore.shared.saveFailed = false } }
            } catch {
                DispatchQueue.main.async { ArchiveStore.shared.saveFailed = true }
            }
        }
        pending = job
        Self.writes.asyncAfter(deadline:.now()+0.15,execute:job)
    }
    func items(_ kind: ArchiveKind) -> [ArchiveItem] {
        switch kind {
        case .lore: return lore
        case .preset: return prompts
        case .regex: return scripts
        case .memory: return memories
        }
    }
    func replace(_ kind: ArchiveKind, _ values: [ArchiveItem]) {
        switch kind {
        case .lore: lore = values
        case .preset:
            var revised = values
            // Move the plan if an individual prompt, not the whole import, was deleted.
            for row in prompts where row.presetPlan != nil {
                guard let key = row.presetID, let i = revised.firstIndex(where: { $0.presetID == key && $0.world == row.world }),
                      !revised.contains(where: { $0.presetID == key && $0.world == row.world && $0.presetPlan != nil }) else { continue }
                revised[i].presetPlan = row.presetPlan
            }
            prompts = revised
        case .regex: scripts = values
        case .memory: memories = values
        }
    }
    func upsert(_ kind: ArchiveKind, _ item: ArchiveItem) {
        var values = items(kind)
        if let i = values.firstIndex(where: { $0.id == item.id }) { values[i] = item }
        else { values.append(item) }
        replace(kind, values)
    }
}

struct CollectionView: View {
    @EnvironmentObject var app: Studio
    private var tab:Int {app.libraryTab}
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("典藏").font(.system(size: 30, weight: .bold, design: .serif))
                Spacer()
                Button { app.open(.search) } label: { Image(systemName: "magnifyingglass").frame(width: 40, height: 44) }
                    .accessibilityLabel("搜索")
                Menu {
                    Button("新建", systemImage: "plus") { app.make() }
                    Button("管理资料与最近删除", systemImage:"folder") {app.open(.materials)}
                    Button("从文件导入", systemImage: "square.and.arrow.down") { app.open(.imports) }
                } label: { Image(systemName: "plus.circle.fill").font(.title2).foregroundStyle(Color.cinnabar).frame(width: 36, height: 44) }
                .accessibilityLabel("新建或导入")
            }
            .foregroundStyle(Color.ink)
            .padding(.horizontal, 20).padding(.top, 8)
            Picker("典藏分类", selection: $app.libraryTab) {
                Text("角色").tag(0)
                Text("世界").tag(1)
                Text("设定").tag(2)
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 4)
            if tab == 2 { ArchiveIndex() }
            else { ArtGallery(people: tab == 0).id(tab) }
        }
        .background(Color.paper)
        .toolbar(.hidden, for: .navigationBar)
    }
}

struct CollectionDetail: View {
    let route: Route
    @EnvironmentObject var app: Studio
    var body: some View {
        Group {
            switch route {
            case .person(let i):
                if app.cast.indices.contains(i) { ArchiveProfile(person: true, index: i) }
            case .world(let i):
                if app.worlds.indices.contains(i) { ArchiveProfile(person: false, index: i) }
            case .gallery: ArtGallery(people: false).navigationTitle("我的世界")
            case .people: ArtGallery(people: true).navigationTitle("我的角色")
            case .book: ArchiveEditor(kind: .lore)
            case .presets: ArchiveEditor(kind: .preset)
            case .regex: ArchiveEditor(kind: .regex)
            case .memory: ArchiveEditor(kind: .memory)
            default: EmptyView()
            }
        }
        .background(Color.paper)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
    }
}

private struct ArchiveIndex: View {
    @EnvironmentObject var app: Studio
    @ObservedObject private var shelf = ArchiveStore.shared
    private func caption(_ kind: ArchiveKind) -> String {
        let count = shelf.items(kind).count
        switch kind {
        case .lore: return "\(Set(shelf.lore.map(\.group)).count) 个分组 · \(count) 条记录"
        case .preset: return "\(count) 条提示词"
        case .regex: return "\(shelf.scripts.filter { $0.active }.count) 个脚本已启用"
        case .memory: return "\(count) 条记忆"
        }
    }
    private func route(_ kind: ArchiveKind) -> Route {
        switch kind {
        case .lore: return .book
        case .preset: return .presets
        case .regex: return .regex
        case .memory: return .memory
        }
    }
    var body: some View {
        List {
            Section {
                ForEach(ArchiveKind.allCases) { kind in
                    Button { app.open(route(kind)) } label: {
                        HStack(spacing: 16) {
                            Image(systemName: kind.icon).font(.title3).foregroundStyle(kind.tint).frame(width: 26)
                            VStack(alignment: .leading, spacing: 4) {
                                Text(kind.rawValue).font(.headline)
                                Text(caption(kind)).font(.subheadline).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
                        }.padding(.vertical, 7).contentShape(Rectangle())
                    }.buttonStyle(.plain)
                }
            }
            Section {
                NavigationLink(value: Route.persona) { Label("我的身份", systemImage: "person.crop.circle") }
                NavigationLink(value: Route.plugins) { Label("插件管理", systemImage: "puzzlepiece.extension") }
                NavigationLink(value:Route.materials) {Label("资料管理与最近删除",systemImage:"folder")}
                NavigationLink(value:Route.archiveOptions) {Label("注入与检索",systemImage:"slider.horizontal.3")}
                NavigationLink(value: Route.imports) { Label("导入资料", systemImage: "square.and.arrow.down") }
            }
        }
        .scrollContentBackground(.hidden).background(Color.paper)
    }
}

private struct ArtGallery: View {
    let people: Bool
    @EnvironmentObject var app: Studio
    @State private var liked = false
    private var cards: [Int] {
        let all = people ? app.personIDs : app.worldIDs
        return liked ? all.filter { people ? app.selected.contains($0) : app.favorites.contains($0) } : all
    }
    var body: some View {
        ScrollView {
            HStack {
                Text(people ? "\(cards.count) 位角色" : "\(cards.count) 个世界").font(.subheadline).foregroundStyle(.secondary)
                Spacer()
                Button { withAnimation(.snappy) { liked.toggle() } } label: {
                    Label("只看收藏", systemImage: liked ? "heart.fill" : "heart")
                        .font(.subheadline).foregroundStyle(liked ? Color.cinnabar : Color.secondary)
                        .frame(minHeight: 42)
                }
            }
            if cards.isEmpty {
                ContentUnavailableView("还没有收藏", systemImage: "heart", description: Text("轻点封面上的爱心，收藏喜欢的\(people ? "角色" : "世界")。"))
                    .padding(.vertical, 48)
            }
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible())], spacing: 16) {
                ForEach(cards, id: \.self) { index in
                    ArchiveCover(person: people, index: index)
                }
            }
        }
        .safeAreaPadding(.horizontal, 20)
        .contentMargins(.bottom, 22, for: .scrollContent)
        .background(Color.paper)
    }
}

private struct ArchiveHeart: View {
    let person: Bool
    let index: Int
    @EnvironmentObject var app: Studio
    var favorite: Bool { person ? app.selected.contains(index) : app.favorites.contains(index) }
    var body: some View {
        Button {
            withAnimation(.snappy) { () -> Void in
                if person {
                    if favorite { app.selected.remove(index) } else { app.selected.insert(index) }
                } else {
                    if favorite { app.favorites.remove(index) } else { app.favorites.insert(index) }
                }
            }
        } label: {
            Image(systemName: favorite ? "heart.fill" : "heart")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(favorite ? Color.cinnabar : Color.white)
                .frame(width: 30, height: 30)
                .background(favorite ? Color.white.opacity(0.95) : Color.black.opacity(0.29), in: Circle())
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(favorite ? "取消收藏" : "收藏")
        .sensoryFeedback(.selection, trigger: favorite)
    }
}

private struct ArchiveCover: View {
    let person: Bool
    let index: Int
    @EnvironmentObject var app: Studio
    var body: some View {
        let key = person ? app.cast[index].art : app.worlds[index].art
        let name = person ? app.cast[index].name : app.worlds[index].name
        let detail = person ? app.cast[index].title : app.worlds[index].category
        Button { app.open(person ? .person(index) : .world(index)) } label: {
            Rectangle().fill(Color.secondary.opacity(0.08)).aspectRatio(person ? 0.78 : 0.89, contentMode: .fit)
                .overlay { art(key).resizable().scaledToFill() }
                .clipped()
                .overlay {
                    LinearGradient(colors: [.clear, .black.opacity(0.75)], startPoint: UnitPoint(x: 0.5, y: 0.48), endPoint: .bottom)
                }
                .overlay(alignment: .bottomLeading) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(name).font(.system(size: 21, weight: .semibold, design: .serif))
                        Text(detail).font(.caption).opacity(0.88)
                    }
                    .foregroundStyle(.white).lineLimit(1).padding(13)
                }
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(.plain)
        .overlay(alignment: .topTrailing) { ArchiveHeart(person: person, index: index).padding(2) }
    }
}

private struct ArchiveProfile: View {
    let person: Bool
    let index: Int
    @EnvironmentObject var app: Studio
    @State private var editing = false
    @State private var actor: Int?
    @State private var chosenWorld:Int?
    private var name: String { person ? app.cast[index].name : app.worlds[index].name }
    private var world: Int {
        person ? (chosenWorld ?? app.worldIDs.first { app.worlds[$0].members.contains(index) } ?? app.featured) : index
    }
    private var members: [Int] {
        app.worlds[world].members.filter { app.cast.indices.contains($0) && app.cast[$0].removed != true }
    }
    private var selected: Int { person ? index : (actor.flatMap{members.contains($0) ? $0:nil} ?? members.first ?? 0) }
    var body: some View {
        ScrollView {
            Rectangle().fill(Color.clear).frame(height: person ? 338 : 238)
                .overlay { art(person ? app.cast[index].art : app.worlds[index].art).resizable().scaledToFill() }
                .clipped()
                .overlay(alignment: .topTrailing) { ArchiveHeart(person: person, index: index).padding(9) }
                .overlay(alignment: .bottom) {
                    LinearGradient(colors: [Color.paper.opacity(0), Color.paper], startPoint: .top, endPoint: .bottom).frame(height: 58)
                }
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(name).font(.system(size: 30, weight: .bold, design: .serif))
                    Text(person ? app.cast[index].title : app.worlds[index].category + " · " + app.worlds[index].place)
                        .font(.subheadline).foregroundStyle(Color.cinnabar)
                }
                Text(person ? app.cast[index].bio : app.worlds[index].blurb).lineSpacing(6).foregroundStyle(Color.ink.opacity(0.84))
                Divider()
                if person {
                    Picker("对话世界",selection:Binding(get:{world},set:{chosenWorld=$0})) {
                        ForEach(app.worldIDs,id:\.self){i in Text(app.worlds[i].name).tag(i)}
                    }.pickerStyle(.menu)
                    Button { app.open(.world(world)) } label: {
                        HStack(spacing: 12) {
                            art(app.worlds[world].art).resizable().scaledToFill().frame(width: 72, height: 48)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                            Text(app.worlds[world].name).font(.headline)
                            Spacer()
                            Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
                        }
                    }.buttonStyle(.plain)
                } else {
                    if !members.isEmpty {
                        Text("同行角色").font(.headline)
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 18) {
                                ForEach(members, id: \.self) { i in
                                    Button { actor = i } label: {
                                        VStack(spacing: 6) {
                                            Portrait(index: i, size: 52)
                                                .padding(3)
                                                .overlay(Circle().stroke(i == selected ? Color.cinnabar : .clear, lineWidth: 2))
                                            Text(app.cast[i].name).font(.footnote)
                                        }.padding(1)
                                    }.buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    NavigationLink { ArchiveEditor(kind:.lore, world:world) } label: {
                        HStack { Label("世界书", systemImage: "book.closed"); Spacer(); Image(systemName: "chevron.right").font(.footnote) }
                    }
                }
            }
            .padding(.horizontal, 23).padding(.bottom, 24)
        }
        .background(Color.paper)
        .toolbar {
            if index>=4 {ToolbarItem(placement:.topBarTrailing){RemoveCardButton(person:person,index:index)}}
            ToolbarItem(placement: .topBarTrailing) { Button("编辑") { editing = true } }
        }
        .safeAreaInset(edge: .bottom) {
            Button { if !person && members.isEmpty {editing=true} else {app.talk(world: world, person: selected)} } label: {
                Text(person ? "与\(name)对话" : (members.isEmpty ? "选择同行角色" : "开始穿越"))
                    .font(.headline).lineLimit(1).frame(maxWidth: .infinity).padding(.vertical, 15)
                    .foregroundStyle(.white).background(Color.cinnabar, in: Capsule())
            }
            .padding(.horizontal, 22).padding(.vertical, 10).background(.ultraThinMaterial)
        }
        .sheet(isPresented: $editing) {
            if person { ArchiveEditProfile(cast: app.cast[index], world: nil, index: index) }
            else { ArchiveEditProfile(cast: nil, world: app.worlds[index], index: index) }
        }
    }
}

private struct ArchiveEditProfile: View {
    @EnvironmentObject var app: Studio
    @Environment(\.dismiss) private var dismiss
    let index: Int
    let isPerson: Bool
    @State private var name: String
    @State private var title: String
    @State private var detail: String
    @State private var place: String
    @State private var linked:[Int]
    init(cast: Person?, world: World?, index: Int) {
        isPerson = cast != nil
        self.index = index
        _name = State(initialValue: cast?.name ?? world?.name ?? "")
        _title = State(initialValue: cast?.title ?? world?.category ?? "")
        _detail = State(initialValue: cast?.bio ?? world?.blurb ?? "")
        _place = State(initialValue: world?.place ?? "")
        _linked = State(initialValue: world?.members ?? [])
    }
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("名称", text: $name)
                    TextField(isPerson ? "身份" : "类型", text: $title)
                    if !isPerson { TextField("地点", text: $place) }
                }
                if !isPerson {
                    Section("同行角色") {
                        ForEach(app.personIDs,id:\.self){ i in
                            Toggle(app.cast[i].name,isOn:Binding(get:{linked.contains(i)},set:{ v in
                                if v {if !linked.contains(i){linked.append(i)}} else {linked.removeAll{$0==i}}
                            }))
                        }
                    }
                }
                Section(isPerson ? "角色设定" : "世界观") {
                    TextField("描述", text: $detail, axis: .vertical).lineLimit(6...14)
                }
            }
            .scrollContentBackground(.hidden).background(Color.paper)
            .navigationTitle(isPerson ? "编辑角色" : "编辑世界")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") {
                        if isPerson {
                            app.cast[index].name = name
                            app.cast[index].title = title
                            app.cast[index].bio = detail
                        } else {
                            app.worlds[index].name = name
                            app.worlds[index].category = title
                            app.worlds[index].blurb = detail
                            app.worlds[index].place = place
                            app.worlds[index].members = linked
                        }
                        dismiss()
                    }.disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}

private struct ArchiveEditor: View {
    let kind: ArchiveKind
    var world: Int? = nil
    @EnvironmentObject var app: Studio
    @ObservedObject private var shelf = ArchiveStore.shared
    @State private var draft: ArchiveItem?
    @State private var settings = false
    @State private var search = ""
    @State private var searching = false
    private var records: [ArchiveItem] {
        shelf.items(kind).filter { item in
            if let world, item.world != -1, item.world != world { return false }
            return search.isEmpty || (item.title + item.body + item.group + item.keys).localizedCaseInsensitiveContains(search)
        }
    }
    private var groups: [String] {
        var seen=Set<String>()
        return records.compactMap {seen.insert($0.group).inserted ? $0.group : nil}
    }
    var body: some View {
        List {
            NavigationLink(value:Route.materials){Label("管理文件与最近删除",systemImage:"folder")}
            if kind != .memory {NavigationLink(value:Route.archiveOptions){Label("预设、注入与检索",systemImage:"slider.horizontal.3")}}
            if shelf.saveFailed { Text("典藏无法存储，请先检查设备空间。").foregroundStyle(Color.cinnabar) }
            if searching {
                TextField("搜索标题、关键词或正文", text: $search)
                    .submitLabel(.search)
            }
            if kind == .preset {
                Section {
                    LabeledContent("本世界默认",value:Compendium.currentPreset(room:StoryRoom(world:app.featured,person:-1))?["name"] ?? "本地条目")
                    Button { settings = true } label: {
                        HStack {
                            Label("生成参数", systemImage: "slider.horizontal.3")
                            Spacer()
                            Text(shelf.temperature, format: .number.precision(.fractionLength(2))).foregroundStyle(.secondary)
                            Image(systemName: "chevron.right").font(.footnote)
                        }
                    }
                }
            }
            if kind == .memory {
                Section {
                    Toggle("自动摘录会话", isOn: $shelf.autoMemo).onChange(of:shelf.autoMemo){_,value in if app.plugins.indices.contains(2) {app.plugins[2]=value}}
                    if shelf.autoMemo {
                        Stepper("每 \(shelf.interval) 层整理一次", value: $shelf.interval, in: 5...100, step: 5)
                    }
                } footer: {
                    Text("联网对话时，在本机提取整段会话中的关键句。自动摘录仅在原会话使用。")
                }
            }
            if kind == .lore || kind == .memory {
                let sections=Dictionary(grouping:records,by:\.group)
                ForEach(groups, id: \.self) { group in
                    Section(group) {
                        ForEach(sections[group] ?? []) { item in
                            itemRow(item)
                        }
                    }
                }
            } else {
                Section(kind == .preset ? "注入顺序" : "执行顺序") {
                    ForEach(records) { item in itemRow(item) }
                        .onMove { from, to in
                            var all = shelf.items(kind)
                            var visible=records
                            let ids=Set(visible.map(\.id))
                            visible.move(fromOffsets:from,toOffset:to)
                            var iterator=visible.makeIterator()
                            for i in all.indices where ids.contains(all[i].id) { if let item=iterator.next(){all[i]=item} }
                            shelf.replace(kind, all)
                        }
                }
            }
            if records.isEmpty {
                ContentUnavailableView("没有\(kind.unit)", systemImage: kind.icon)
                    .listRowBackground(Color.clear)
            }
        }
        .scrollContentBackground(.hidden).background(Color.paper)
        .navigationTitle(kind.rawValue)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if kind == .preset || kind == .regex {
                    EditButton()
                } else {
                    Button {
                        searching.toggle()
                        if !searching { search = "" }
                    } label: {
                        Image(systemName: searching ? "xmark.circle" : "magnifyingglass")
                    }.accessibilityLabel(searching ? "关闭搜索" : "搜索")
                }
                Button {
                    let scope = kind == .lore || kind == .memory ? (world ?? app.featured) : -1
                    draft = ArchiveItem(world:scope)
                } label: { Image(systemName: "plus") }.accessibilityLabel("添加\(kind.unit)")
            }
        }
        .sheet(item: $draft) { item in
            ArchiveDraft(kind: kind, item: item, groups: groups)
        }
        .sheet(isPresented: $settings) { ArchiveParameters() }
    }
    private func summary(_ item: ArchiveItem) -> String {
        let name = app.worlds.indices.contains(item.world) ? app.worlds[item.world].name + " · " : ""
        return name + subtitle(item)
    }
    private func subtitle(_ item: ArchiveItem) -> String {
        switch kind {
        case .lore: return item.trigger + " · " + (item.trigger == "关键词" && !item.keys.isEmpty ? item.keys : item.position)
        case .memory: return item.body
        case .regex: return item.phase
        case .preset: return item.role + " · " + item.body
        }
    }
    private func itemRow(_ item: ArchiveItem) -> some View {
        HStack {
            Button { draft = item } label: {
                VStack(alignment: .leading, spacing: 5) {
                    Text(item.title).font(.body.weight(.medium))
                    Text(summary(item)).font(.footnote).foregroundStyle(.secondary)
                        .lineLimit(kind == .memory ? 3 : 1)
                }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 4).contentShape(Rectangle())
            }.buttonStyle(.plain)
            Toggle("启用\(item.title)", isOn: Binding(get: { item.active }, set: { value in
                var updated = item
                updated.active = value
                shelf.upsert(kind, updated)
            })).labelsHidden().fixedSize()
        }
        .swipeActions(allowsFullSwipe:false) {
            Button("删除", role: .destructive) {
                do {try shelf.discard(kind,ids:[item.id],name:item.title);app.notice("已移至最近删除")} catch {app.notice(error.localizedDescription)}
            }
        }
    }
}

private struct ArchiveDraft: View {
    let kind: ArchiveKind
    @State var item: ArchiveItem
    @EnvironmentObject private var app: Studio
    let groups: [String]
    @ObservedObject private var shelf = ArchiveStore.shared
    @Environment(\.dismiss) private var dismiss
    init(kind: ArchiveKind, item: ArchiveItem, groups: [String]) {
        self.kind = kind
        _item = State(initialValue: item)
        self.groups = groups
    }
    private var regexValid: Bool {
        guard kind == .regex else { return true }
        return !item.body.isEmpty && item.body.utf16.count <= 512 && (try? NSRegularExpression(pattern:item.body)) != nil
    }
    private var contentName: String {
        switch kind {
        case .memory: return "记忆内容"
        case .preset: return "提示词"
        case .regex: return "匹配表达式"
        case .lore: return "条目正文"
        }
    }
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("\(kind.unit)名称", text: $item.title)
                    Toggle("启用", isOn: $item.active)
                    if let person = item.person, app.cast.indices.contains(person), app.worlds.indices.contains(item.world) {
                        LabeledContent("仅此会话",value:app.worlds[item.world].name + " · " + app.cast[person].name)
                    } else {
                        Picker("适用世界",selection:$item.world) {
                            Text("全部世界").tag(-1)
                            ForEach(app.worldIDs,id:\.self) { i in Text(app.worlds[i].name).tag(i) }
                        }
                    }
                    if kind == .lore || kind == .memory {
                        HStack {
                            Text("分组")
                            TextField("新分组名", text: $item.group).multilineTextAlignment(.trailing)
                            if !groups.isEmpty {
                                Menu {
                                    let sections=Dictionary(grouping:records,by:\.group)
                ForEach(groups, id: \.self) { group in Button(group) { item.group = group } }
                                } label: { Image(systemName: "chevron.down.circle") }.accessibilityLabel("选择分组")
                            }
                        }
                    }
                }
                if kind == .lore { loreFields }
                if kind == .preset {
                    Picker("消息角色", selection: $item.role) {
                        ForEach(["系统","用户","助手"], id: \.self) { Text($0) }
                    }
                }
                if kind == .regex {
                    Picker("执行时机", selection: $item.phase) {
                        ForEach(["发送时","显示时"], id: \.self) { Text($0) }
                    }
                }
                Section(contentName) {
                    TextField("输入\(contentName)", text: $item.body, axis: .vertical)
                        .lineLimit(4...15).autocorrectionDisabled()
                }
                if kind == .regex {
                    if !regexValid { Text("请检查表达式，长度不能超过 512。").foregroundStyle(Color.cinnabar) }
                    Section("替换内容") {
                        TextField("留空则移除匹配内容", text: $item.replacement, axis: .vertical).lineLimit(3...10)
                    }
                }
            }
            .scrollContentBackground(.hidden).background(Color.paper)
            .navigationTitle(kind.unit).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") {
                        if item.group.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { item.group = "未分组" }
                        shelf.upsert(kind, item)
                        dismiss()
                    }.disabled(!regexValid || item.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || item.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
    @ViewBuilder private var loreFields: some View {
        Section("触发条件") {
            Picker("触发方式", selection: $item.trigger) {
                ForEach(["关键词","向量检索","常驻"], id: \.self) { Text($0) }
            }.pickerStyle(.segmented)
            if item.trigger != "常驻" { TextField("关键词，用逗号分隔", text: $item.keys) }
            if item.trigger == "向量检索" {
                Text("本机使用字词向量对照最近的消息，无需外部接口。").font(.footnote).foregroundStyle(.secondary)
            }
        }
        Section("注入") {
            Picker("注入位置", selection: $item.position) {
                ForEach(["角色设定前","角色设定后","指定深度"], id: \.self) { Text($0) }
            }
            if item.position == "指定深度" { Stepper("深度 \(item.depth)", value: $item.depth, in: 0...999) }
            Stepper("优先级 \(item.priority)", value: $item.priority, in: 0...999)
        }
    }
}

private struct ArchiveParameters: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var shelf = ArchiveStore.shared
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("温度", value: shelf.temperature, format: .number.precision(.fractionLength(2)))
                    Slider(value: $shelf.temperature, in: 0...2, step: 0.05)
                    LabeledContent("Top P", value: shelf.topP, format: .number.precision(.fractionLength(2)))
                    Slider(value: $shelf.topP, in: 0...1, step: 0.05)
                    Stepper("最大输出 \(shelf.context)", value: $shelf.context, in: 1024...65536, step: 1024)
                }
                Button("还原默认参数") {
                    shelf.temperature = 0.85
                    shelf.topP = 0.95
                    shelf.context = 8192
                }
            }.scrollContentBackground(.hidden).background(Color.paper)
            .navigationTitle("生成参数").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}
