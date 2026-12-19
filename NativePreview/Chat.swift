import SwiftUI
import UIKit

private let chatInk = Color(red:0.025,green:0.072,blue:0.127)
private let chatAmber = Color(red:1,green:0.86,blue:0.66)
private let sealColor = Color(red:0.68,green:0.205,blue:0.16)

private struct DialoguePiece: Identifiable, Codable {
    let id: UUID
    let speaker: Int
    let text: String
    init(_ speaker:Int, _ text:String) {
        id = UUID()
        self.speaker = speaker
        self.text = text
    }
}

// Presentation-only classifier for the offline preview. No editing of the draft.
private func chatInputPieces(_ input:String) -> [DialoguePiece] {
    var parts:[DialoguePiece] = []
    let pattern = "“[^”]+”|「[^」]+」|『[^』]+』|\"[^\"]+\"|（[^）]+）|\\([^\\)]+\\)|\\*[^*]+\\*"
    let regex = try? NSRegularExpression(pattern:pattern)
    let ranges = regex?.matches(in:input,range:NSRange(input.startIndex...,in:input)) ?? []
    var cursor = input.startIndex
    func add(_ who:Int,_ message:String) {
        let t = message.trimmingCharacters(in:.whitespacesAndNewlines)
        if !t.isEmpty { parts.append(DialoguePiece(who,t)) }
    }
    func unmarked(_ value:Substring) {
        let t = String(value).trimmingCharacters(in:.whitespacesAndNewlines)
        if t.isEmpty { return }
        let actions = #"^(?:我|他|她|你)?(?:缓缓|轻轻|悄悄|默默|低声|小心地?|忽然|慢慢地?)?(?:[走跑拉抬点摇推退转弯靠递伸握摸站坐蹲扶敲抱踮俯凑掀眨挥转牵停抽接道蹙笑瞥]|望[向着]|看[向着了]|闭上|张开|低[头声]|深吸|随[着她他]|朝|向|从|用手|将|把|捡|上船|登船|侧耳|心想|说[道着]|问道|听了听)"#
        let gesture = t.range(of:actions,options:.regularExpression) != nil
        let cue = t.range(of:#"(?:[轻低小]声|开口)?(?:问道|问她|问他|说道|说了声|喊道|回答道|答道|说|问)[，,：:\s]*"#,options:.regularExpression)
        if let cue, gesture || t.hasPrefix("我") {
            add(-1,String(t[..<cue.upperBound]).trimmingCharacters(in:CharacterSet(charactersIn:"，,：: ")))
            add(-2,String(t[cue.upperBound...]))
        } else if gesture, let boundary = t.range(of:#"[，。,；;]\s*(?=你|我想|我能|请|这是|谁|哪|什么|等一|为什么|别|怎么|能不能|好久|你好|谢谢)"#,options:.regularExpression) {
            add(-1,String(t[..<boundary.lowerBound]))
            add(-2,String(t[boundary.upperBound...]))
        } else {
            add(gesture ? -1 : -2,t)
        }
    }
    for match in ranges {
        guard let r = Range(match.range,in:input) else { continue }
        unmarked(input[cursor..<r.lowerBound])
        let full = input[r]
        let action = full.first.map { "（(*".contains($0) } ?? false
        add(action ? -1 : -2,String(full.dropFirst().dropLast()))
        cursor = r.upperBound
    }
    unmarked(input[cursor...])
    return parts
}

private struct ChatKey: Hashable, Identifiable {
    let world:Int
    let person:Int
    var id:String { "\(world).\(person)" }
}

private struct ThreadTape {
    var pieces:[DialoguePiece]
    var updated:Date?
    var takes:Int = 0
}

private final class ChatArchive: ObservableObject {
    static let shared = ChatArchive()
    var notes:[ChatKey:String] = [:]
    @Published var threads:[ChatKey:ThreadTape] = [:]
    @Published var bookmarks:[ChatKey:ThreadTape] = [:]
    @Published var pinned:Set<ChatKey> = [ChatKey(world:0,person:0)]
    @Published var removed:Set<ChatKey> = []
    func favorite(_ key:ChatKey) {
        if pinned.contains(key) { pinned.remove(key) }
        else { pinned.insert(key) }
    }
    func erase(_ key:ChatKey) {
        removed.insert(key)
        pinned.remove(key)
        bookmarks.removeValue(forKey:key)
        threads.removeValue(forKey:key)
    }
    func replace(_ key:ChatKey,with tape:ThreadTape) {
        removed.remove(key)
        threads[key] = tape
    }
}

private let openingLines = [
    "上船之前，先听一听水里的动静。",
    "城门要关了。那封信，还在你身上吗？",
    "这盏灯，怎么只在你手里才亮？",
    "雨停了。请进来喝杯茶吧。"
]
private let openingActions = [
    "乌篷船轻轻撞上石阶，船头的灯笼晃了一下。",
    "朱雀门缓缓合拢。薄雪落在密诏的封蜡上。",
    "长阶尽头，星光从半扇门里漏出来。",
    "竹帘轻响，窗外的雨渐渐收住。"
]
private let openingHints = [
    "潮刚起，这会儿上船正好。",
    "信纸拿近些，对着灯看。",
    "你看，灯芯里藏着一个名字。",
    "这把剑在这里等了你七年。"
]
private let quickReplies = [
    ["我俯身看向水里","你知道我的名字？","我伸手接过灯笼"],
    ["我展开密诏","你是谁？","我跟着他穿过城门"],
    ["我抬起那盏灯","那是谁的名字？","我伸手触碰灯芯"],
    ["我放下茶杯","谁留下的剑？","我走到窗前"]
]
private let storyLines = [
    ["别急着答。河底也有一个人，在等你开口。","借我一只手。踩稳了，船就要离岸了。","等雾散了，我带你去见那个和你同名的人。"],
    ["这道印记，你在家中见过，对不对？","别往后看。城楼上的人已经注意到我们了。","从那道门进去，今夜就能见到写信的人。"],
    ["每一颗星，都是一个还没有醒来的梦。","你把它放在耳边听一听。它记得你的声音。","趁这盏灯还亮着，我们一起去把那颗星找回来。"],
    ["先喝口热的。我给你讲讲那一场雨。","他走之前只说了五个字。故人会回来。","门外有马蹄声。你等的人到了。"]
]
private let sceneBeats = [
    ["竹篙轻点水面，一圈涟漪漫过月影。","岸边的灯火渐远，船底传来三声轻响。"],
    ["一盏宫灯从红墙下掠过。","远处钟声响起，石板上传来一阵脚步声。"],
    ["星辉落进掌心，微微发烫。","天边有一颗星，忽然亮了。"],
    ["檐下的雨珠落进茶盏。","风吹开了门，剑穗轻轻一晃。"]
]

struct ConversationsView: View {
    init() {}
    @EnvironmentObject var app:Studio
    @ObservedObject private var archive = ChatArchive.shared
    @State private var search = ""
    @State private var deletion:ChatKey?
    @State private var create = false

    private var keys:[ChatKey] {
        var list = Set(archive.threads.keys)
        for i in app.worlds.indices.prefix(4) {
            let first = app.worlds[i].members.first ?? i
            list.insert(ChatKey(world:i,person:first))
        }
        let filtered = list.filter { k in
            guard app.worlds.indices.contains(k.world), app.cast.indices.contains(k.person), !archive.removed.contains(k) else { return false }
            let s = app.worlds[k.world].name + app.cast[k.person].name + preview(k)
            return search.isEmpty || s.localizedCaseInsensitiveContains(search)
        }
        return filtered.sorted {
            let a = archive.threads[$0]?.updated ?? .distantPast
            let b = archive.threads[$1]?.updated ?? .distantPast
            return a == b ? $0.world < $1.world : a > b
        }
    }
    private func preview(_ k:ChatKey) -> String {
        if let last=archive.threads[k]?.pieces.last { return last.speaker == -3 ? "［场景图］" : last.text }
        return openingHints[k.world % 4]
    }
    private func date(_ k:ChatKey) -> String {
        if let date = archive.threads[k]?.updated { return date.formatted(date:.omitted,time:.shortened) }
        return ["刚刚","昨天","周三","周一"][k.world % 4]
    }

    var body: some View {
        let pinned = keys.filter { archive.pinned.contains($0) }
        let other = keys.filter { !archive.pinned.contains($0) }
        List {
            if !pinned.isEmpty {
                Section {
                    ForEach(pinned) { k in row(k) }
                } header: {
                    Label("置顶",systemImage:"pin.fill").font(.subheadline.weight(.medium))
                }
            }
            if !other.isEmpty {
                Section {
                    ForEach(other) { k in row(k) }
                } header: {
                    Text("最近会话").font(.subheadline.weight(.medium))
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden).background(Color.paper)
        .overlay {
            if keys.isEmpty {
                if !search.isEmpty { ContentUnavailableView.search(text:search) }
                else { ContentUnavailableView("还没有会话",systemImage:"bubble.left.and.bubble.right",description:Text("轻点右上角，选择你的同行者。")) }
            }
        }
        .navigationTitle("会话")
        .searchable(text:$search,placement:.navigationBarDrawer(displayMode:.always),prompt:"搜索角色、世界或最近消息")
        .toolbar {
            ToolbarItem(placement:.topBarTrailing) {
                Button { create = true } label: { Image(systemName:"square.and.pencil") }
                .accessibilityLabel("新建会话")
            }
        }
        .sheet(isPresented:$create) { chooseRoom }
        .alert("移除这段会话？", isPresented:Binding(get:{deletion != nil},set:{if !$0 { deletion=nil }}),presenting:deletion) { k in
            Button("移除",role:.destructive) { archive.erase(k) }
            Button("取消",role:.cancel){}
        } message: { _ in Text("这段试聊记录会清空，人物和世界仍会保留。") }
    }

    private func row(_ k:ChatKey) -> some View {
        let pinned = archive.pinned.contains(k)
        return Button { app.talk(world:k.world,person:k.person) } label: {
            HStack(spacing:14) {
                Portrait(index:k.person,size:57)
                VStack(alignment:.leading,spacing:7) {
                    HStack(alignment:.firstTextBaseline,spacing:8) {
                        Text(app.cast[k.person].name).font(.headline).foregroundStyle(.primary)
                        Text(app.worlds[k.world].name).font(.caption).foregroundStyle(.secondary)
                        Spacer(minLength:2)
                        Text(date(k)).font(.caption).foregroundStyle(.secondary)
                    }
                    .lineLimit(1)
                    Text(preview(k)).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            .padding(.vertical,7).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowBackground(Color.clear)
        .swipeActions(edge:.trailing,allowsFullSwipe:false) {
            Button(role:.destructive) { deletion=k } label: { Label("移除",systemImage:"trash") }
            Button { archive.favorite(k) } label: {
                Label(pinned ? "取消置顶":"置顶",systemImage:pinned ? "pin.slash":"pin")
            }.tint(.orange)
        }
    }

    private var chooseRoom:some View {
        NavigationStack {
            List {
                ForEach(app.worlds.indices,id:\.self) { i in
                    Section(app.worlds[i].name) {
                        ForEach(app.cast.indices,id:\.self) { j in
                            Button {
                                create=false
                                DispatchQueue.main.asyncAfter(deadline:.now()+0.4) { app.talk(world:i,person:j) }
                            } label: {
                                HStack(spacing:12) {
                                    Portrait(index:j,size:43)
                                    Text(app.cast[j].name).foregroundStyle(Color.ink)
                                    Spacer()
                                    Text(app.cast[j].title).foregroundStyle(.secondary).font(.caption)
                                }
                            }
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden).background(Color.paper)
            .navigationTitle("新建会话").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement:.cancellationAction) { Button("取消") { create=false } } }
        }.presentationDetents([.medium,.large])
    }
}

private enum ChatSheet:String,Identifiable {
    case style, art, cast, note
    var id:String {rawValue}
}

struct ChatView:View {
    let room:StoryRoom
    init(room:StoryRoom) { self.room=room }
    @EnvironmentObject var app:Studio
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var archive = ChatArchive.shared
    @State private var draft = ""
    @FocusState private var typing:Bool
    @State private var speaker = -1
    @State private var panel:ChatSheet?
    @State private var writing:Task<Void,Never>?
    @State private var toast = ""
    @State private var partial = ""
    @State private var artIndex = 0
    @State private var dim = 0.38
    @State private var showClues = false
    @State private var openClues = false
    @State private var alternate = 0
    @State private var redo:ThreadTape?
    @State private var note = ""

    private var key:ChatKey { ChatKey(world:room.world,person:room.person) }
    private var index:Int { room.world % 4 }
    private var active:Int { app.cast.indices.contains(speaker) ? speaker:room.person }
    private var tape:ThreadTape { archive.threads[key] ?? ThreadTape(pieces:[]) }
    private var running:Bool { writing != nil }

    var body:some View {
        Group {
            if app.worlds.indices.contains(room.world), app.cast.indices.contains(room.person) {
                scene
            } else {
                Button("返回") { dismiss() }
            }
        }
    }

    private var scene:some View {
        VStack(spacing:0) {
            header
            scroll
            inputArea
        }
        .background {
            GeometryReader { frame in
                art(app.worlds[room.world].art).resizable().scaledToFill()
                    .frame(width:frame.size.width,height:frame.size.height)
                    .clipped()
                    .overlay(chatInk.opacity(dim))
                    .overlay(LinearGradient(colors:[chatInk.opacity(0.83),chatInk.opacity(0.02),chatInk.opacity(0.5),chatInk.opacity(0.97)],startPoint:.top,endPoint:.bottom))
            }.ignoresSafeArea()
        }
        .foregroundStyle(Color.white)
        .environment(\.colorScheme,.dark)
        .onAppear { prepare() }
        .onDisappear { cancel() }
        .sheet(item:$panel) { p in panelContent(p) }
        .overlay(alignment:.top) {
            if !toast.isEmpty {
                Text(toast).font(.subheadline.weight(.medium)).padding(.horizontal,18).padding(.vertical,11)
                    .background(.ultraThinMaterial,in:Capsule()).padding(.top,65)
                    .allowsHitTesting(false)
                    .transition(.opacity)
            }
        }
        .task(id:toast) {
            if !toast.isEmpty {
                try? await Task.sleep(nanoseconds:1_550_000_000)
                if !Task.isCancelled { withAnimation { toast="" } }
            }
        }
    }

    private var header:some View {
        let world = app.worlds[room.world]
        return HStack(spacing:8) {
            Button { dismiss() } label: { topIcon("chevron.left") }.accessibilityLabel("返回")
            VStack(alignment:.leading,spacing:3) {
                Text(world.name).font(.system(size:21,weight:.bold,design:.serif)).tracking(1)
                Text("\(world.place) · 第 \(max(1,world.scene+tape.takes)) 幕")
                    .font(.caption).foregroundStyle(chatAmber)
            }
            .lineLimit(1).minimumScaleFactor(0.78)
            Spacer(minLength:0)
            Button { panel = .cast } label: { topIcon("person.2") }.accessibilityLabel("切换说话人")
            Menu {
                Button { save() } label: { Label("保存进度",systemImage:"bookmark") }.disabled(running)
                if let checkpoint = archive.bookmarks[key] {
                    Button {
                        archive.replace(key,with:checkpoint)
                        redo=nil; toast="已返回存档"
                    } label: { Label("返回上次存档",systemImage:"clock.arrow.circlepath") }.disabled(running)
                }
                Button { panel = .style } label: { Label("阅读设置",systemImage:"textformat.size") }
                if app.plugins.first == true {
                    Button { artIndex=index; panel = .art } label: { Label("为消息配图",systemImage:"photo") }
                }
                if app.plugins.indices.contains(1),app.plugins[1] {
                    Button { panel = .note } label: { Label("青丘随行笺",systemImage:"note.text") }
                }
                if redo != nil {
                    Button { retry() } label: { Label("重新生成",systemImage:"arrow.clockwise") }.disabled(running)
                }
            } label: { topIcon("ellipsis") }.accessibilityLabel("更多会话操作")
        }
        .padding(.horizontal,14).padding(.top,5).padding(.bottom,10)
        .buttonStyle(.plain)
    }

    private func topIcon(_ name:String) -> some View {
        Image(systemName:name).font(.system(size:17,weight:.medium))
            .frame(width:39,height:39).background(.thinMaterial,in:Circle())
            .overlay(Circle().stroke(.white.opacity(0.16),lineWidth:0.6))
    }

    private var scroll:some View {
        GeometryReader { frame in
            ScrollViewReader { reader in
                ScrollView {
                    LazyVStack(spacing:17) {
                        ForEach(tape.pieces.filter { showClues || $0.speaker != -4 }) { piece in
                            message(piece).contextMenu {
                                if piece.speaker != -3 {
                                    Button { UIPasteboard.general.string=piece.text; toast="已复制" } label: { Label("复制",systemImage:"doc.on.doc") }
                                }
                                if piece.speaker >= 0,app.plugins.first == true {
                                    Button { artIndex=index; panel = .art } label: { Label("为消息配图",systemImage:"photo") }
                                }
                            }
                        }
                        if running {
                            message(DialoguePiece(active,partial.isEmpty ? "…":partial))
                        }
                        Color.clear.frame(height:1).id("tail")
                    }
                    .padding(.horizontal,16)
                    .padding(.top,26)
                    .frame(minHeight:frame.size.height,alignment:.bottom)
                    .contentShape(Rectangle())
                    .onTapGesture { typing=false }
                }
                .scrollIndicators(.hidden)
                .scrollDismissesKeyboard(.interactively)
                .onChange(of:tape.pieces.last?.id) { _,_ in
                    withAnimation(.easeOut(duration:0.2)) { reader.scrollTo("tail",anchor:.bottom) }
                }
                .onChange(of:partial) { _,_ in reader.scrollTo("tail",anchor:.bottom) }
                .onChange(of:frame.size.height) { _,_ in
                    if typing { reader.scrollTo("tail",anchor:.bottom) }
                }
                .onAppear { reader.scrollTo("tail",anchor:.bottom) }
            }
        }
    }

    @ViewBuilder private func message(_ piece:DialoguePiece) -> some View {
        if piece.speaker == -3 {
            art(piece.text).resizable().scaledToFit()
                .clipShape(RoundedRectangle(cornerRadius:18,style:.continuous))
                .overlay(RoundedRectangle(cornerRadius:18).stroke(.white.opacity(0.18)))
        } else if piece.speaker == -4 {
            if showClues { clues }
        } else if piece.speaker == -1 {
            Text(piece.text)
                .font(.system(size:CGFloat(app.fontSize)-2,weight:.medium,design:.serif))
                .lineSpacing(6).multilineTextAlignment(.center).foregroundStyle(Color.white.opacity(0.96))
                .padding(.vertical,5).padding(.horizontal,25)
                .background(LinearGradient(colors:[.clear,chatInk.opacity(0.6),chatInk.opacity(0.6),.clear],startPoint:.leading,endPoint:.trailing))
                .shadow(color:.black.opacity(0.8),radius:3,y:1)
                .frame(maxWidth:.infinity)
        } else {
            let mine = piece.speaker == -2
            let actor = mine ? app.avatar : piece.speaker
            HStack(alignment:.top,spacing:10) {
                if mine { Spacer(minLength:36) }
                if !mine { avatar(actor) }
                VStack(alignment:mine ? .trailing:.leading,spacing:5) {
                    if !mine, app.cast.indices.contains(actor) {
                        Text(app.cast[actor].name).font(.subheadline.weight(.semibold))
                            .foregroundStyle(chatAmber).shadow(color:.black,radius:3).padding(.leading,3)
                    }
                    bubble(piece.text,mine:mine)
                }
                if mine { avatar(actor) } else { Spacer(minLength:36) }
            }
        }
    }

    private func bubble(_ value:String,mine:Bool) -> some View {
        let shape = UnevenRoundedRectangle(topLeadingRadius:mine ? 18:5,bottomLeadingRadius:18,bottomTrailingRadius:18,topTrailingRadius:mine ? 5:18)
        let fill = mine ? sealColor : Color(red:0.07,green:0.167,blue:0.24)
        return Text(value).font(.system(size:CGFloat(app.fontSize)))
            .lineSpacing(5).padding(.horizontal,15).padding(.vertical,11)
            .background(fill.opacity(0.96),in:shape)
            .overlay(shape.stroke(chatAmber.opacity(0.23),lineWidth:0.65))
            .shadow(color:.black.opacity(0.16),radius:5,y:3)
    }

    @ViewBuilder private func avatar(_ actor:Int) -> some View {
        if app.cast.indices.contains(actor) {
            Portrait(index:actor,size:41).overlay(Circle().stroke(chatAmber.opacity(0.65),lineWidth:1))
        } else {
            Circle().fill(sealColor).frame(width:41,height:41).overlay(Text(String(app.name.prefix(1))))
        }
    }

    private var clues:some View {
        VStack(alignment:.leading,spacing:8) {
            Button {
                withAnimation(.easeInOut(duration:0.23)) { openClues.toggle() }
            } label: {
                HStack {
                    Image(systemName:"moon.stars")
                    Text("梦境推演").font(.system(.subheadline,design:.serif,weight:.semibold))
                    Spacer()
                    Image(systemName:"chevron.down").font(.caption).rotationEffect(.degrees(openClues ? 180:0))
                }.foregroundStyle(chatAmber)
            }
            if openClues {
                Text(app.worlds[room.world].blurb).font(.subheadline).lineSpacing(4).multilineTextAlignment(.leading)
            }
        }.padding(14).background(chatInk.opacity(0.66),in:RoundedRectangle(cornerRadius:15))
    }

    private var empty:Bool { draft.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty }
    private var inputArea:some View {
        VStack(spacing:11) {
            if app.showChoices && !running && !typing && empty {
                ScrollView(.horizontal) {
                    HStack(spacing:8) {
                        ForEach(quickReplies[index],id:\.self) { option in
                            Button { send(option) } label: {
                                Text(option).font(.subheadline.weight(.medium)).foregroundStyle(chatAmber)
                                    .padding(.vertical,9).padding(.horizontal,14)
                                    .background(chatInk.opacity(0.46),in:Capsule())
                                    .overlay(Capsule().stroke(chatAmber.opacity(0.45),lineWidth:0.7))
                            }
                        }
                    }.padding(.horizontal,15)
                }.scrollIndicators(.hidden)
            }
            HStack(alignment:.bottom,spacing:10) {
                Button { panel = .style } label: {
                    topIcon("textformat.size")
                }.padding(.bottom,3).accessibilityLabel("阅读设置")
                TextField("说话或描述动作…",text:$draft,axis:.vertical)
                    .font(.body).lineLimit(1...4).focused($typing)
                    .foregroundStyle(.white).tint(chatAmber)
                    .padding(.horizontal,15).padding(.vertical,12)
                    .background(.ultraThinMaterial,in:RoundedRectangle(cornerRadius:22))
                    .overlay(RoundedRectangle(cornerRadius:22).stroke(.white.opacity(0.18),lineWidth:0.7))
                Button {
                    if running { cancel() }
                    else { send(draft) }
                } label: {
                    Image(systemName:running ? "stop.fill":"arrow.up")
                        .font(.system(size:running ? 15:21,weight:.semibold))
                        .frame(width:44,height:44)
                        .background(sealColor.opacity(running || !empty ? 1:0.72),in:Circle())
                        .overlay(Circle().stroke(chatAmber.opacity(0.25),lineWidth:0.6))
                }.disabled(!running && empty).accessibilityLabel(running ? "停止":"发送")
            }.buttonStyle(.plain).padding(.horizontal,14)
        }.padding(.bottom,8)
    }

    @ViewBuilder private func panelContent(_ p:ChatSheet) -> some View {
        NavigationStack {
            Group {
                switch p {
                case .style: readingControls
                case .cast: actors
                case .art: illustration
                case .note: notes
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement:.confirmationAction) {
                    Button("完成") { panel=nil }
                }
            }
        }
        .presentationDetents([.medium,.large])
        .presentationDragIndicator(.visible)
        .tint(Color.cinnabar)
    }

    private var actors:some View {
        List {
            Section {
                ForEach(app.cast.indices,id:\.self) { i in
                    Button {
                        speaker=i
                        panel=nil
                        toast="接下来由\(app.cast[i].name)回应"
                    } label: {
                        HStack(spacing:14) {
                            Portrait(index:i,size:48)
                            VStack(alignment:.leading,spacing:4) {
                                Text(app.cast[i].name).font(.headline).foregroundStyle(Color.primary)
                                Text(app.cast[i].title).font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            if i==active { Image(systemName:"checkmark").font(.headline) }
                        }.contentShape(Rectangle())
                    }.disabled(running)
                }
            } footer: {
                Text("选择回应你下一句话的人物。")
            }
        }
        .scrollContentBackground(.hidden).background(Color.paper)
        .navigationTitle("同行角色")
    }

    private var readingControls:some View {
        Form {
            Section {
                Stepper("文字大小  \(Int(app.fontSize))",value:$app.fontSize,in:14...23,step:1)
                HStack(spacing:14) {
                    Image(systemName:"sun.max")
                    Slider(value:$dim,in:0.08...0.76).accessibilityLabel("背景遮罩")
                    Image(systemName:"moon.fill")
                }
            }
            Section {
                Toggle("回复建议",isOn:$app.showChoices)
                Toggle("流式显示",isOn:$app.streaming)
                Toggle("显示剧情线索",isOn:$showClues)
            } footer: {
                Text("本次为本机试演，使用内置剧情片段。")
            }
        }
        .scrollContentBackground(.hidden).background(Color.paper)
        .navigationTitle("阅读设置")
    }
    private var illustration:some View {
        ScrollView {
            VStack(spacing:16) {
                art("scene\(artIndex)").resizable().scaledToFit()
                    .clipShape(RoundedRectangle(cornerRadius:20))
                HStack(spacing:10) {
                    ForEach(0..<4,id:\.self) { i in
                        Button { artIndex=i } label: {
                            art("scene\(i)").resizable().scaledToFit()
                                .clipShape(RoundedRectangle(cornerRadius:9))
                                .overlay(RoundedRectangle(cornerRadius:9).stroke(Color.cinnabar,lineWidth:artIndex==i ? 2:0))
                        }.accessibilityLabel("场景 \(i+1)")
                    }
                }
                Button {
                    var current = tape
                    current.pieces.append(DialoguePiece(-3,"scene\(artIndex)"))
                    current.updated=Date()
                    archive.replace(key,with:current)
                    redo=nil
                    panel=nil
                } label: {
                    Text("插入场景图").frame(maxWidth:.infinity)
                }.buttonStyle(.borderedProminent).controlSize(.large).disabled(running)
                Text("从内置画廊选一张图，为这段对话配图。").font(.footnote).foregroundStyle(.secondary)
            }.padding(18)
        }.background(Color.paper).navigationTitle("软饭绘图")
    }

    private var notes:some View {
        VStack(alignment:.leading,spacing:8) {
            Text(app.worlds[room.world].name).font(.subheadline).foregroundStyle(.secondary)
            TextField("在这里记下发现的线索…",text:$note,axis:.vertical)
                .font(.system(.body,design:.serif)).lineSpacing(5).lineLimit(5...12)
            Spacer()
        }
        .padding(22).background(Color.paper)
        .navigationTitle("青丘随行笺")
        .onChange(of:note) { _,newValue in archive.notes[key]=newValue }
    }

    private func prepare() {
        note=archive.notes[key] ?? ""
        if archive.threads[key] != nil { return }
        let k = index
        let first = room.person
        var pieces = [DialoguePiece]()
        if room.world<4 {
            pieces.append(DialoguePiece(-1,openingActions[k]))
            pieces.append(DialoguePiece(first,openingLines[k]))
            let user = ["什么动静？","你认得这道封蜡？","这是谁的命灯？","我想听听这把剑的故事。"][k]
            pieces.append(DialoguePiece(-2,user))
            pieces.append(DialoguePiece(-4,"本幕线索"))
            pieces.append(DialoguePiece(-1,sceneBeats[k][0]))
            if k==0 {
                pieces.append(DialoguePiece(first,"听见没？底下的水换向了。"))
                pieces.append(DialoguePiece(-1,"船身渐渐靠稳。水珠顺着篙尖滴回河里。"))
            }
            pieces.append(DialoguePiece(first,openingHints[k]))
        } else {
            let world = app.worlds[room.world]
            pieces.append(DialoguePiece(-1,world.blurb))
            pieces.append(DialoguePiece(first,"你也到了。我们先去哪里？"))
        }
        archive.replace(key,with:ThreadTape(pieces:pieces))
    }
    private func save() {
        archive.bookmarks[key]=tape
        app.saves.insert(room.world,at:0)
        toast="已存入旅途存档"
    }

    private func send(_ raw:String) {
        guard !running else {return}
        let input=raw.trimmingCharacters(in:.whitespacesAndNewlines)
        guard !input.isEmpty else {return}
        var current=tape
        current.pieces.append(contentsOf:chatInputPieces(input))
        current.updated=Date()
        current.takes += 1
        draft=""
        typing=false
        redo=current
        respond(current)
    }

    private func retry() {
        guard !running,let prior=redo else { return }
        alternate += 1
        respond(prior)
    }

    private func respond(_ history:ThreadTape) {
        var current=history
        let order=history.takes-1+alternate
        let line=storyLines[index][order % storyLines[index].count]
        let actor=active
        if app.guestWorlds.contains(room.world) && (history.takes == 1 || history.takes % 3 == 0) {
            let strangers = ["挑灯的小贩从你身边经过，递来一封没有署名的短笺。", "一位披着薄斗篷的旅人向你点点头，目光在你的行囊上停了一瞬。", "一名背着药篓的姑娘突然停下脚步，像是认出了你。"]
            current.pieces.append(DialoguePiece(-1,strangers.randomElement() ?? strangers[0]))
        } else {
            current.pieces.append(DialoguePiece(-1,sceneBeats[index][(order+1)%2]))
        }
        archive.replace(key,with:current)
        let streaming=app.streaming
        writing=Task { @MainActor in
            try? await Task.sleep(nanoseconds:280_000_000)
            if Task.isCancelled {return}
            if streaming {
                for character in line {
                    if Task.isCancelled {return}
                    partial.append(character)
                    try? await Task.sleep(nanoseconds:53_000_000)
                }
            }
            if Task.isCancelled {return}
            var finished=tape
            finished.pieces.append(DialoguePiece(actor,line))
            archive.replace(key,with:finished)
            partial=""
            writing=nil
        }
    }
    private func cancel() {
        writing?.cancel()
        writing=nil
        if !partial.isEmpty {
            var partialTape=tape
            partialTape.pieces.append(DialoguePiece(active,partial))
            archive.replace(key,with:partialTape)
            partial=""
        }
    }
}
