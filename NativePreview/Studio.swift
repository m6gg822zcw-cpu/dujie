import SwiftUI
import UIKit

extension Color {
    static let paper = Color(UIColor { tr in
        tr.userInterfaceStyle == .dark ? UIColor(red:0.099,green:0.094,blue:0.089,alpha:1) : UIColor(red:0.984,green:0.976,blue:0.957,alpha:1)
    })
    static let ink = Color.primary
    static let cinnabar = Color(UIColor { tr in
        tr.userInterfaceStyle == .dark ? UIColor(red:0.98,green:0.55,blue:0.47,alpha:1) : UIColor(red:0.725,green:0.245,blue:0.198,alpha:1)
    })
}

private let images = NSCache<NSString, UIImage>()
func art(_ key:String) -> Image {
    if let cached = images.object(forKey:key as NSString) {return Image(uiImage:cached)}
    guard let file=Bundle.main.url(forResource:key,withExtension:"webp"),
          let ui=UIImage(contentsOfFile:file.path) else {return Image(systemName:"photo")}
    images.setObject(ui, forKey:key as NSString)
    return Image(uiImage:ui)
}

struct Portrait: View {
    @EnvironmentObject var app: Studio
    let index:Int
    let size:CGFloat
    var body:some View {
        art(app.cast.indices.contains(index) ? app.cast[index].art : "cast0")
            .resizable().scaledToFill().frame(width:size,height:size).clipShape(Circle())
            .overlay(Circle().stroke(.black.opacity(0.07),lineWidth:0.55))
            .accessibilityHidden(true)
    }
}

struct World: Codable {
    var name:String
    var category:String
    var place:String
    var blurb:String
    var art:String
    var members:[Int]
    var scene:Int
    var stableID:String? = UUID().uuidString
    var sourceName:String?
    var importedBytes:Data?
    var removed:Bool?
    var purged:Bool?
}
struct Person: Codable {
    var name:String
    var title:String
    var bio:String
    var art:String
    var stableID:String? = UUID().uuidString
    var sourceName:String?
    var importedBytes:Data?
    var removed:Bool?
    var purged:Bool?
    var personality:String?
    var scenario:String?
    var examples:String?
    var greeting:String?
}
struct StoryRoom: Identifiable {
    let world:Int
    let person:Int
    var journey:String? = nil
    let id = UUID()
}
enum Route:Hashable {
    case materials,archiveOptions,backups,requests,world(Int),person(Int),gallery,people,book,presets,regex,memory,persona,connections,plugins,appearance,saves,imports,about,create,search
}
final class Studio: ObservableObject {
    @Published var paths = Array(repeating:[Route](),count:4)
    @Published var room:StoryRoom?
    @Published var tab = 0
    @Published var libraryTab = 0
    @Published var creator = false
    @Published var creation = 0
    @Published var featured = 0 { didSet { if featured != oldValue { scheduleSave() } } }
    @Published var message = ""
    @Published var name = "旅人" { didSet { scheduleSave() } }
    @Published var persona = "游历四方的画师，随身带着一幅尚未画完的青丘山水图。" { didSet { scheduleSave() } }
    @Published var avatar = 3 { didSet { scheduleSave() } }
    @Published var favorites:Set<Int> = [0,2] { didSet { scheduleSave() } }
    @Published var selected:Set<Int> = [0,1] { didSet { scheduleSave() } }
    @Published var saves = [0,1] { didSet { scheduleSave() } }
    @Published var guestWorlds = Set<Int>() { didSet { scheduleSave() } }
    @Published var multi = false
    @Published var streaming = true { didSet { scheduleSave() } }
    @Published var showChoices = true { didSet { scheduleSave() } }
    @Published var fontSize = 17.0 { didSet { scheduleSave() } }
    @Published var appearance = 0 { didSet { scheduleSave() } }
    @Published var plugins = [true,true,false] { didSet { scheduleSave() } }
    let pluginNames = ["软饭绘图","青丘随行笺","长忆"]
    @Published var currentPreset = "无间梦境" { didSet { scheduleSave() } }
    @Published var worlds:[World] = [
        .init(name:"青丘夜渡",category:"东方玄幻",place:"青丘渡口",blurb:"每逢月圆，青丘城外便会多出一座渡口。今夜，船上那位白狐女子，唤出了你的名字。",art:"scene0",members:[0,1,2],scene:3),
        .init(name:"长安烬雪",category:"古风权谋",place:"朱雀门",blurb:"宫门落锁前，有人将一封密诏塞进你手里。封蜡上，赫然印着你失踪多年的家徽。",art:"scene1",members:[1,2],scene:7),
        .init(name:"星阙遗梦",category:"仙侠奇缘",place:"九重天",blurb:"一夜之间，司命殿上所有人的命灯都灭了。只有你手里那盏，亮起了陌生的名字。",art:"scene2",members:[3,0],scene:1),
        .init(name:"竹隐山居",category:"江湖奇遇",place:"云溪竹海",blurb:"竹林深处的客栈，只在雨停后开门。柜台上摆着一把旧剑，剑穗还在滴水。",art:"scene3",members:[2,1,3],scene:1)
    ] { didSet { scheduleSave() } }
    @Published var cast:[Person] = [
        .init(name:"云昭",title:"青丘引渡人",bio:"白狐化形，守渡三百年。说话总带三分笑意，唯独点名时格外认真。她记得渡过河的每一个人，却不肯提起自己的来处。",art:"cast0"),
        .init(name:"裴朔",title:"镇夜司剑客",bio:"寡言的巡夜剑客，剑柄缠着一根褪色的红绳。七年来他走遍各处渡口，找寻一段遗失的往事。",art:"cast1"),
        .init(name:"阿萤",title:"上元灯灵",bio:"从一盏金鱼灯里化生的灯灵，爱热闹，耳朵很灵。提灯走过的地方，藏起来的影子也会现身。",art:"cast2"),
        .init(name:"望舒",title:"司命星官",bio:"守着万盏命灯的星官，不肯轻易许诺。她说话慢，像在听远方传来的回声。",art:"cast3")
    ] { didSet { scheduleSave() } }

    // Only durable fields schedule writes. Typing in a search bar, opening a
    // drawer or changing the navigation stack should never rewrite the library.
    private var savingEnabled = false
    private var dirty = false
    private var saveRevision = 0
    private var pendingWrite: DispatchWorkItem?

    @MainActor
    func restoreLibrary() async throws {
        guard !savingEnabled else { return }
        let snapshot = try await Task.detached(priority: .userInitiated) {
            try UpgradeSafeguard.preserve()
            return try StudioLibrary.load()
        }.value
        try Task.checkCancellation()
        #if PREVIEW_CAPTURE
        try StudioLibrary.verifyRoundTrip()
        #endif
        try await ChatArchive.shared.load()
        snapshot?.restore(self)
        multi = ModelHub.shared.multi
        savingEnabled = true
        var changed=false
        for i in worlds.indices where worlds[i].stableID==nil {worlds[i].stableID=UUID().uuidString;changed=true}
        for i in cast.indices where cast[i].stableID==nil {cast[i].stableID=UUID().uuidString;changed=true}
        if changed {flushLibrary()}
        if worlds[featured].removed == true { featured=worldIDs.first ?? 0 }
        if cast[avatar].removed == true { avatar=personIDs.first ?? 0 }
        if !UserDefaults.standard.bool(forKey:"b9.memo.synced"), plugins.indices.contains(2) {
            plugins[2]=ArchiveStore.shared.autoMemo
            UserDefaults.standard.set(true,forKey:"b9.memo.synced")
        }
    }

    private func scheduleSave() {
        guard savingEnabled else { return }
        dirty = true
        saveRevision += 1
        pendingWrite?.cancel()
        let pending = DispatchWorkItem { [weak self] in self?.flushLibrary() }
        pendingWrite = pending
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35, execute: pending)
    }

    func flushLibrary() {
        pendingWrite?.cancel()
        pendingWrite = nil
        guard dirty else { return }
        dirty = false
        let revision = saveRevision
        let snapshot = StudioLibrary(self)
        StudioLibrary.writer.async { [weak self] in
            do {
                try snapshot.store()
            } catch {
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.saveRevision == revision else { return }
                    self.dirty = true
                    self.notice("资料保存失败，请检查设备可用空间")
                }
            }
        }
    }

    var worldIDs:[Int] {worlds.indices.filter {worlds[$0].removed != true}}
    var personIDs:[Int] {cast.indices.filter {cast[$0].removed != true}}
    func confirmLibrary() throws {
        guard savingEnabled else {return}
        pendingWrite?.cancel();pendingWrite=nil
        let state=StudioLibrary(self)
        try StudioLibrary.writer.sync {try state.store()}
        dirty=false
    }
    func open(_ route:Route){ paths[tab].append(route) }
    func make(){creation = 0; creator = true}
    func talk(world:Int,person:Int,journey:String?=nil){
        guard worlds.indices.contains(world), cast.indices.contains(person) else {return}
        if worlds[world].purged == true || cast[person].purged == true {notice("此角色或世界已删除"); return}
        if worlds[world].removed != true { featured = world }
        room = StoryRoom(world:world,person:person,journey:journey)
    }
    private var version = 0
    func notice(_ text:String){
        version += 1
        let id = version
        withAnimation(.snappy){ message = text }
        DispatchQueue.main.asyncAfter(deadline:.now()+2.0){[weak self] in
            if self?.version == id {withAnimation(.snappy){self?.message = ""}}
        }
    }
}

@main
struct ChuntingApp:App {
    @StateObject private var app = Studio()
    var body: some Scene {
        WindowGroup {
            StudioEntry().environmentObject(app)
                .onOpenURL { url in ImportDesk.shared.external(url,app:app) }
        }
    }
}
struct ChuntingShell:View {
    @ObservedObject private var importer=ImportDesk.shared
    @EnvironmentObject var app:Studio
    @Environment(\.scenePhase) private var scenePhase
    var body: some View {
        TabView(selection:$app.tab){
            stack(0) { SpringHome() }.tabItem{Label("首页",systemImage:"house")}.tag(0)
            stack(1) { ConversationsView() }.tabItem{Label("会话",systemImage:"bubble.left.and.bubble.right")}.tag(1)
            stack(2) { CollectionView() }.tabItem{Label("典藏",systemImage:"books.vertical")}.tag(2)
            stack(3) { ProfileView() }.tabItem{Label("我的",systemImage:"person.crop.circle")}.tag(3)
        }
        .tint(Color.cinnabar)
        .sensoryFeedback(.selection,trigger:app.tab)
        .onChange(of:importer.requestNavigation,initial:true) { _,pending in
            if pending {importer.navigate(app)}
        }
        .onChange(of: app.multi) { _, enabled in
            if ModelHub.shared.multi != enabled { ModelHub.shared.settings.multi = enabled }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active {
                app.flushLibrary()
                ChatArchive.shared.flush()
            }
        }
        .overlay(alignment:.top){
            if !app.message.isEmpty {
                Text(app.message).font(.subheadline.weight(.medium)).padding(.vertical,12).padding(.horizontal,22)
                    .background(.ultraThickMaterial,in:Capsule()).shadow(color:.black.opacity(0.1),radius:10)
                    .padding(.top,5).transition(.move(edge:.top).combined(with:.opacity))
                    .allowsHitTesting(false)
            }
        }
        .fullScreenCover(item:$app.room){ room in ChatView(room:room).environmentObject(app) }
        .sheet(isPresented:$app.creator) {
            NewJourney().environmentObject(app).tint(Color.cinnabar)
        }
        .preferredColorScheme(app.appearance == 1 ? .light : (app.appearance == 2 ? .dark : nil))
    }
    private func stack<Content:View>(_ tab:Int,@ViewBuilder content:()->Content)->some View {
        NavigationStack(path:$app.paths[tab]){
            content().navigationDestination(for: Route.self){ destination($0).toolbar(.hidden,for:.tabBar) }
        }
    }
    @ViewBuilder private func destination(_ route:Route)->some View {
        switch route {
        case .materials: MaterialLibrary()
        case .backups: ChatStoragePanel()
        case .requests: RequestInspector()
        case .archiveOptions: PresetEngineSettings()
        case .search: JourneySearch()
        case .create: NewJourney()
        case .world(_),.person(_),.gallery,.people,.book,.presets,.regex,.memory: CollectionDetail(route:route)
        default: ProfileDetail(route:route)
        }
    }
}
