import SwiftUI
import UIKit

private let chatInk = Color(red:0.025,green:0.072,blue:0.127)
private let chatAmber = Color(red:1,green:0.86,blue:0.66)
private let sealColor = Color(red:0.68,green:0.205,blue:0.16)

struct DialoguePiece: Identifiable, Codable {
    let id: UUID
    let speaker: Int
    let text: String
    var turnID:String?
    var messageID:String? {
        get {turnID}
        set {turnID=newValue}
    }
    init(_ speaker:Int,_ text:String,id:UUID=UUID(),turnID:String?=nil) {
        self.id=id
        self.speaker=speaker
        self.text=text
        self.turnID=turnID
    }
}

private struct StoryLine:Identifiable {
    let piece:DialoguePiece
    let last:Bool
    var id:UUID {piece.id}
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
let openingHints = [
    "潮刚起，这会儿上船正好。",
    "信纸拿近些，对着灯看。",
    "你看，灯芯里藏着一个名字。",
    "这把剑在这里等了你七年。"
]
let quickReplies = [
    ["我俯身看向水里","你知道我的名字？","我伸手接过灯笼"],
    ["我展开密诏","你是谁？","我跟着他穿过城门"],
    ["我抬起那盏灯","那是谁的名字？","我伸手触碰灯芯"],
    ["我放下茶杯","谁留下的剑？","我走到窗前"]
]
let storyLines = [
    ["别急着答。河底也有一个人，在等你开口。","借我一只手。踩稳了，船就要离岸了。","等雾散了，我带你去见那个和你同名的人。"],
    ["这道印记，你在家中见过，对不对？","别往后看。城楼上的人已经注意到我们了。","从那道门进去，今夜就能见到写信的人。"],
    ["每一颗星，都是一个还没有醒来的梦。","你把它放在耳边听一听。它记得你的声音。","趁这盏灯还亮着，我们一起去把那颗星找回来。"],
    ["先喝口热的。我给你讲讲那一场雨。","他走之前只说了五个字。故人会回来。","门外有马蹄声。你等的人到了。"]
]
let sceneBeats = [
    ["竹篙轻点水面，一圈涟漪漫过月影。","岸边的灯火渐远，船底传来三声轻响。"],
    ["一盏宫灯从红墙下掠过。","远处钟声响起，石板上传来一阵脚步声。"],
    ["星辉落进掌心，微微发烫。","天边有一颗星，忽然亮了。"],
    ["檐下的雨珠落进茶盏。","风吹开了门，剑穗轻轻一晃。"]
]

/// Capture the exact result before dismissing a search field clears its text.
@MainActor final class DialogueJump:ObservableObject {
    static let shared=DialogueJump()
    struct Target {
        let token=UUID()
        let key:ChatKey
        let id:UUID
    }
    @Published var target:Target?
    func select(_ key:ChatKey,query:String) {
        guard !query.isEmpty,let id=ChatArchive.shared.searchHit(key) else {target=nil;return}
        target=Target(key:key,id:id)
    }
}

struct ConversationsView: View {
    init() {}
    @EnvironmentObject var app:Studio
    @ObservedObject private var archive = ChatArchive.shared
    @ObservedObject private var journeys = JourneyBook.shared
    @State private var search = ""
    @State private var deletion:ChatKey?
    @State private var create = false

    private var keys:[ChatKey] { archive.list(app,query:search) }
    private func date(_ k:ChatKey) -> String {
        if let date = archive.updated(k) { return date.formatted(date:.omitted,time:.shortened) }
        return ""
    }

    var body: some View {
        let items = keys
        let pinned = items.filter { archive.pinned.contains($0) }
        let other = items.filter { !archive.pinned.contains($0) }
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
            if items.isEmpty {
                if !search.isEmpty { ContentUnavailableView.search(text:search) }
                else { ContentUnavailableView("还没有会话",systemImage:"bubble.left.and.bubble.right",description:Text("轻点右上角，选择你的同行者。")) }
            }
        }
        .navigationTitle("会话")
        .searchable(text:$search,placement:.navigationBarDrawer(displayMode:.always),prompt:"搜索角色、世界或消息")
        .toolbar {
            ToolbarItem(placement:.topBarTrailing) {
                Button { create = true } label: { Image(systemName:"square.and.pencil") }
                .accessibilityLabel("新建会话")
            }
        }
        .sheet(isPresented:$create) { chooseRoom }
        .alert("移除这段会话？", isPresented:Binding(get:{deletion != nil},set:{if !$0 { deletion=nil }}),presenting:deletion) { k in
            Button("移除",role:.destructive) { archive.erase(k,app:app) }
            Button("取消",role:.cancel){}
        } message: { _ in Text("会话、草稿、随行笺和该会话的存档将被清除。角色和世界仍会保留。") }
    }

    private func row(_ k:ChatKey) -> some View {
        let pinned = archive.pinned.contains(k)
        return Button {
            DialogueJump.shared.select(k,query:search)
            app.talk(world:k.world,person:k.person,journey:k.journey)
        } label: {
            HStack(spacing:14) {
                Portrait(index:k.person,size:57)
                VStack(alignment:.leading,spacing:7) {
                    HStack(alignment:.firstTextBaseline,spacing:8) {
                        Text(app.cast[k.person].name).font(.headline).foregroundStyle(.primary)
                        Text(journeys.plan(k)?.title ?? app.worlds[k.world].name).font(.caption).foregroundStyle(.secondary)
                        Spacer(minLength:2)
                        if archive.unread.contains(k) { Circle().fill(Color.cinnabar).frame(width:8,height:8) }
                        Text(date(k)).font(.caption).foregroundStyle(.secondary)
                    }
                    .lineLimit(1)
                    Text(archive.preview(k,matching:search)).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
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
        ChatPicker { item in
            create=false
            if let item {
                DispatchQueue.main.asyncAfter(deadline:.now()+0.4) { app.talk(world:item.world,person:item.person,journey:item.journey) }
            }
        }
    }
}

private enum ChatSheet:String,Identifiable {
    case style, art, cast, note, settings, requests, interrupted
    var id:String {rawValue}
}

struct RoomView:View {
    let room:StoryRoom
    @ObservedObject var live:ChatLive
    let onSidebar:()->Void
    init(room:StoryRoom,live:ChatLive,onSidebar:@escaping ()->Void) {
        self.room=room
        self.live=live
        self.onSidebar=onSidebar
    }
    @EnvironmentObject var app:Studio
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var archive = ChatArchive.shared
    @ObservedObject private var journeys = JourneyBook.shared
    @State private var draft = ""
    @FocusState private var typing:Bool
    @State private var panel:ChatSheet?
    @State private var toast = ""
    @State private var artIndex = 0
    @State private var artTarget:UUID?
    @State private var visibleLimit=100
    @ObservedObject private var jump=DialogueJump.shared
    @State private var pageEnd:Int?
    @State private var highlight:UUID?
    @State private var lastFollow=Date.distantPast
    @State private var pendingText:String?
    @AppStorage("spring.chat.dim") private var dim = 0.38
    @AppStorage("spring.chat.clues") private var showClues = false
    @State private var openClues = false
    @State private var note = ""
    @State private var following=true
    @State private var loadCheckpoint=false

    private var key:ChatKey { ChatKey(world:room.world,person:room.person,journey:room.journey) }
    private var index:Int { room.world % 4 }
    private var active:Int {
        let id=archive.speaker(key)
        return app.cast.indices.contains(id) && app.cast[id].removed != true ? id:room.person
    }
    private var canDraw:Bool {
        app.plugins.first == true && BuiltinRights.allowed(0,0) && BuiltinRights.allowed(0,1) && BuiltinRights.allowed(0,2)
    }
    private var canNote:Bool {
        app.plugins.indices.contains(1) && app.plugins[1] && BuiltinRights.allowed(1,1)
    }
    private var playerName:String { journeys.plan(key)?.name ?? app.name }
    private var visibleEnd:Int { min(tape.pieces.count,pageEnd ?? tape.pieces.count) }
    private var shown:[StoryLine] {
        let pieces=tape.pieces
        return pieces.indices.prefix(visibleEnd).suffix(visibleLimit).compactMap { i in
            let item=pieces[i]
            guard showClues || item.speaker != -4 else {return nil}
            let ends=i+1==pieces.count || pieces[i+1].turnID != item.turnID
            return StoryLine(piece:item,last:item.turnID != nil && ends)
        }
    }
    private var tape:ThreadTape { archive.threads[key] ?? ThreadTape(pieces:[]) }
    private var running:Bool { live.running }

    var body:some View {
        Group {
            if app.worlds.indices.contains(room.world), app.cast.indices.contains(room.person) {
                if archive.damaged.contains(key) {
                    ContentUnavailableView {
                        Label("会话无法读取",systemImage:"exclamationmark.bubble")
                    } description: { Text("已保留原文件。请重新启动后重试。") }
                    actions: {
                        Button("其他会话",action:onSidebar)
                        Button("返回"){dismiss()}
                    }
                } else { scene }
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
        .onAppear {
            prepare()
            if let saved=archive.requestedCheckpoint {
                archive.requestedCheckpoint=nil
                if key==saved,!running,let record=archive.bookmarks[key],record.pieces.last?.id != tape.pieces.last?.id {
                    loadCheckpoint=true
                }
            }
        }
        .confirmationDialog("要回到保存时的剧情吗？",isPresented:$loadCheckpoint,titleVisibility:.visible) {
            Button("回到存档并替换当前进度",role:.destructive) {
                if !running,archive.restoreCheckpoint(key,app:app) {
                    draft=archive.draft(key)
                    if canNote {note=archive.note(key)}
                    returnToLatest()
                    toast="已返回存档"
                }
            }
            Button("保留最新进度",role:.cancel){}
        }

        .onChange(of:archive.storageFailure) { _,failed in if failed {toast="无法保存到本机，请检查可用空间"} }
        .alert("丢弃未完成稿并发送新消息？",isPresented:Binding(get:{pendingText != nil},set:{if !$0 {pendingText=nil}}),presenting:pendingText) { text in
            Button("丢弃并发送",role:.destructive) {
                archive.discardPartial(key)
                sendNow(text)
            }
            Button("取消",role:.cancel){}
        }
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
            HStack(spacing:0) {
                Button { dismiss() } label: {
                    Image(systemName:"chevron.left").frame(width:37,height:43).contentShape(Rectangle())
                }.accessibilityLabel("返回")
                Divider().overlay(.white.opacity(0.25)).frame(height:16)
                Button {typing=false;onSidebar()} label:{
                    Image(systemName:"sidebar.left").frame(width:43,height:43).contentShape(Rectangle())
                }.accessibilityLabel("切换会话").accessibilityHint("也可以从屏幕左边缘向右滑动")
            }
            .font(.system(size:17,weight:.medium)).background(.thinMaterial,in:Capsule())
            .overlay(Capsule().stroke(.white.opacity(0.16),lineWidth:0.6))
            VStack(alignment:.leading,spacing:3) {
                Text(journeys.plan(key)?.title ?? world.name).font(.system(size:21,weight:.bold,design:.serif)).tracking(1)
                Text("\(app.cast[active].name) · 第 \(max(1,world.scene+tape.takes)) 幕")
                    .font(.caption).foregroundStyle(chatAmber)
            }
            .lineLimit(1).minimumScaleFactor(0.78)
            Spacer(minLength:0)
            ChatPluginButton(key:key)
            Button { panel = .cast } label: { topIcon("person.2") }.accessibilityLabel("切换说话人")
            Menu {
                Button { save() } label: { Label("保存进度",systemImage:"bookmark") }.disabled(running)
                if archive.bookmarks[key] != nil {
                    Button {
                        loadCheckpoint=true
                    } label: { Label("返回上次存档",systemImage:"clock.arrow.circlepath") }.disabled(running)
                }
                Button { panel = .style } label: { Label("阅读设置",systemImage:"textformat.size") }
                Button { panel = .settings } label: { Label("旅途设置",systemImage:"slider.horizontal.3") }.disabled(running)
                Button { panel = .requests } label: { Label("请求对照",systemImage:"list.bullet.rectangle") }
                if canDraw {
                    Button { artTarget=nil; artIndex=index; panel = .art } label: { Label("插入场景图",systemImage:"photo") }
                }
                if canNote {
                    Button { panel = .note } label: { Label("青丘随行笺",systemImage:"note.text") }
                }
                if live.retry != nil {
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
                        history
                        if running {
                            let streamed=live.rendered
                            if streamed.isEmpty { message(DialoguePiece(live.actor,"…")) }
                            else {
                                ForEach(streamed.indices,id:\.self) { n in message(streamed[n]) }
                            }
                        }
                        if !running && !live.interrupted.isEmpty {
                            Button { panel = .interrupted } label:{
                                Label("查看未完成稿",systemImage:"doc.text")
                                    .font(.subheadline.weight(.medium))
                                    .padding(.horizontal,14).padding(.vertical,9)
                                    .background(chatInk.opacity(0.85),in:Capsule())
                            }.foregroundStyle(chatAmber)
                        }
                        if !live.error.isEmpty {
                            VStack(spacing:8) {
                                Text(live.error).font(.footnote).multilineTextAlignment(.center)
                                if live.retry != nil {
                                    Button("重新生成"){retry()}.font(.subheadline.weight(.semibold)).foregroundStyle(chatAmber)
                                }
                            }.padding(12).background(chatInk.opacity(0.85),in:RoundedRectangle(cornerRadius:14))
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
                .simultaneousGesture(DragGesture(minimumDistance:16).onChanged { gesture in
                    if gesture.translation.height>16 && following { following=false }
                })
                .overlay(alignment:.bottomTrailing) {
                    if !following {
                        Button {
                            returnToLatest()
                            withAnimation(.easeOut(duration:0.2)){ reader.scrollTo("tail",anchor:.bottom) }
                        } label: {
                            Image(systemName:"arrow.down").font(.body.weight(.medium))
                                .frame(width:42,height:42).background(.regularMaterial,in:Circle())
                        }.accessibilityLabel("回到最新消息").padding(12)
                    }
                }
                .onChange(of:tape.pieces.last?.id) { _,_ in
                    guard following else {return}
                    withAnimation(.easeOut(duration:0.2)) { reader.scrollTo("tail",anchor:.bottom) }
                }
                .onChange(of:live.revision) { _,_ in
                    guard following,Date().timeIntervalSince(lastFollow)>0.09 else {return}
                    lastFollow=Date()
                    reader.scrollTo("tail",anchor:.bottom)
                }
                .onChange(of:running) { _,active in
                    if !active && following {reader.scrollTo("tail",anchor:.bottom)}
                }
                .onChange(of:frame.size.height) { _,_ in
                    if typing { reader.scrollTo("tail",anchor:.bottom) }
                }
                .onAppear { reader.scrollTo("tail",anchor:.bottom) }
                .onChange(of:jump.target?.token,initial:true) { _,_ in openSearch(reader) }
                .onChange(of:pageEnd) { _,end in
                    if end==nil && following {reader.scrollTo("tail",anchor:.bottom)}
                }
            }
        }
    }

    private func returnToLatest() {
        highlight=nil
        pageEnd=nil
        following=true
        visibleLimit=100
    }

    private func openSearch(_ reader:ScrollViewProxy) {
        guard let target=jump.target,target.key==key else {return}
        jump.target=nil
        guard let i=tape.pieces.firstIndex(where:{$0.id==target.id}) else {return}
        following=false
        highlight=target.id
        visibleLimit=100
        pageEnd=min(tape.pieces.count,i+50)
        DispatchQueue.main.async {reader.scrollTo(target.id,anchor:.center)}
    }

    @ViewBuilder private var history:some View {
        if visibleEnd>visibleLimit {
            Button("查看更早消息") {
                following=false
                visibleLimit += 100
            }.font(.subheadline).foregroundStyle(chatAmber).padding(8)
        }
        ForEach(shown) { line in
            VStack(spacing:7) {
                message(line.piece)
                    .background(chatAmber.opacity(highlight==line.id ? 0.22:0),in:RoundedRectangle(cornerRadius:14))
                    .contextMenu { context(line.piece) }
                if line.last {PluginMessageRow(key:key,piece:line.piece)}
            }.id(line.id)
        }
        if visibleEnd<tape.pieces.count {
            Button("继续向后读") {
                let next=min(tape.pieces.count,visibleEnd+100)
                visibleLimit+=next-visibleEnd
                pageEnd=next==tape.pieces.count ? nil:next
            }.font(.subheadline).foregroundStyle(chatAmber).padding(8)
        }
    }

    @ViewBuilder private func context(_ piece:DialoguePiece) -> some View {
        if piece.speaker >= -2 {
            Button {UIPasteboard.general.string=piece.text;toast="已复制"} label:{Label("复制",systemImage:"doc.on.doc")}
            if let id=piece.turnID {
                Button {
                    if let turn=tape.turns.first(where:{$0["id"]==id}),let raw=turn["original"] ?? turn["content"] {
                        UIPasteboard.general.string=raw
                        toast="已复制本轮原文"
                    }
                } label:{Label("复制本轮原文",systemImage:"doc.text")}
            }
            Menu {
                Button("旁白"){correct(piece,-1)}
                Button("我 · "+playerName){correct(piece,-2)}
                ForEach(app.cast.indices.filter {app.cast[$0].removed != true},id:\.self) { i in
                    Button(app.cast[i].name){correct(piece,i)}
                }
            } label:{Label("调整显示",systemImage:"text.bubble")}.disabled(running)
            if canDraw {
                Button {artTarget=piece.id;artIndex=index;panel = .art} label:{Label("插入场景图",systemImage:"photo")}
            }
        }
    }

    private func correct(_ piece:DialoguePiece,_ speaker:Int) {
        guard !running,piece.speaker != speaker else {return}
        var current=tape
        guard let i=current.pieces.firstIndex(where:{$0.id==piece.id}) else {return}
        let revised=DialoguePiece(speaker,piece.text,id:piece.id,turnID:piece.turnID)
        current.pieces[i]=revised
        archive.replace(key,with:current)
        if var prior=live.retry,let j=prior.pieces.firstIndex(where:{$0.id==piece.id}) {
            prior.pieces[j]=revised
            live.retry=prior
        }
        toast="已调整显示，原文保持不变"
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
            Circle().fill(sealColor).frame(width:41,height:41).overlay(Text(String(playerName.prefix(1))))
        }
    }

    private var clues:some View {
        VStack(alignment:.leading,spacing:8) {
            Button {
                withAnimation(.easeInOut(duration:0.23)) { openClues.toggle() }
            } label: {
                HStack {
                    Image(systemName:"moon.stars")
                    Text("世界设定").font(.system(.subheadline,design:.serif,weight:.semibold))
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
            if app.showChoices && room.world<4 && !running && !typing && empty {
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
                TextField("说话或描述动作…",text:Binding(get:{draft},set:{ draft=$0;archive.draft(key,$0) }),axis:.vertical)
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
                case .settings: JourneySettings(key:key)
                case .requests: RequestInspector(key:key)
                case .interrupted: unfinished
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if p != .settings {
                    ToolbarItem(placement:.confirmationAction) {Button("完成") { panel=nil }}
                }
            }
        }
        .presentationDetents(p == .settings || p == .requests ? [.large]:[.medium,.large])
        .presentationDragIndicator(.visible)
        .tint(Color.cinnabar)
    }

    private var unfinished:some View {
        Form {
            Section {
                Text(live.interrupted).textSelection(.enabled).lineSpacing(4)
            } footer:{
                Text("保留后，这段回复会加入对话并发送给后续模型。")
            }
            Section {
                if ModelHub.shared.enabled && !live.interrupted.isEmpty {
                    Button("从断点续写"){
                        returnToLatest()
                        panel=nil
                        archive.resumePartial(key,app:app)
                    }
                }
                Button("保留此稿"){
                    archive.acceptPartial(key,app:app)
                    panel=nil
                    returnToLatest()
                }
                Button("丢弃此稿",role:.destructive) {
                    archive.discardPartial(key)
                    panel=nil
                }
            }.disabled(running)
        }.navigationTitle("未完成稿")
    }

    private var actors:some View {
        List {
            Section {
                ForEach(app.cast.indices.filter {app.cast[$0].removed != true},id:\.self) { i in
                    Button {
                        archive.speaker(key,i)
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
                Stepper("文字大小  \(Int(app.fontSize))",value:$app.fontSize,in:14...24,step:1)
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
                Text(ModelHub.shared.enabled ? "当前使用已配置的模型接口。":"当前使用离线剧情。在「我的」中打开「模型与接口」可连接真实模型。")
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
                    guard canDraw else {return}
                    let picture=DialoguePiece(-3,"scene\(artIndex)")
                    if let id=artTarget,let n=current.pieces.firstIndex(where:{$0.id==id}) {
                        let turn=current.pieces[n].turnID
                        var slot=n+1
                        while turn != nil && slot<current.pieces.count && current.pieces[slot].turnID==turn {slot+=1}
                        current.pieces.insert(picture,at:slot)
                    } else {current.pieces.append(picture)}
                    artTarget=nil
                    current.updated=Date()
                    archive.replace(key,with:current)
                    live.retry=nil
                    panel=nil
                } label: {
                    Text("插入场景图").frame(maxWidth:.infinity)
                }.buttonStyle(.borderedProminent).controlSize(.large).disabled(running)
                Text("从内置画廊选一张图，为这段对话配图。").font(.footnote).foregroundStyle(.secondary)
            }.padding(18)
        }.background(Color.paper).navigationTitle("插入场景图")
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
        .onChange(of:note) { _,newValue in if canNote {archive.note(key,newValue)} }
    }

    private func prepare() {
        if canNote {note=archive.note(key)}
        draft=archive.draft(key)
        if archive.threads[key] != nil { return }
        let k=index
        let first=room.person
        let person=app.cast[first]
        let world=app.worlds[room.world]
        let id=UUID().uuidString
        let source:String
        var pieces:[DialoguePiece]
        let greeting=person.greeting?.trimmingCharacters(in:.whitespacesAndNewlines) ?? ""
        if !greeting.isEmpty {
            source=greeting.replacingOccurrences(of:"{{user}}",with:playerName,options:.caseInsensitive)
                .replacingOccurrences(of:"{{char}}",with:person.name,options:.caseInsensitive)
            pieces=RoleText.display(source,actor:first,cast:app.cast)
        } else if room.world<4 && world.members.first==first {
            pieces=[DialoguePiece(-1,openingActions[k]),DialoguePiece(first,openingLines[k])]
            source="旁白："+openingActions[k]+"\n"+person.name+"："+openingLines[k]
        } else {
            source=world.blurb
            pieces=source.isEmpty ? [] : [DialoguePiece(-1,source)]
        }
        for i in pieces.indices {pieces[i].turnID=id}
        pieces.append(DialoguePiece(-4,"世界设定"))
        var initial=ThreadTape(pieces:pieces)
        if !source.isEmpty {
            initial.turns.append(["id":id,"role":"assistant","actor":String(first),"content":source])
        }
        archive.replace(key,with:initial)
    }
    private func save() {
        archive.save(key,app:app) { ok in
            toast=ok ? "已存入旅途存档":"未能保存，请检查空间"
        }
    }

    private func send(_ raw:String) {
        guard !running else {return}
        if !live.interrupted.isEmpty {pendingText=raw;return}
        sendNow(raw)
    }

    private func sendNow(_ raw:String) {
        guard !running else {return}
        guard !archive.isSaving(key) else {toast="正在写入存档，请稍后再试。";return}
        let input=raw.trimmingCharacters(in:.whitespacesAndNewlines)
        guard !input.isEmpty else {return}
        var current=tape
        let id=UUID().uuidString
        var parts=RoleText.player(input,cast:app.cast)
        for i in parts.indices {parts[i].turnID=id}
        current.pieces.append(contentsOf:parts)
        current.updated=Date()
        current.takes += 1
        draft=""
        typing=false
        returnToLatest()
        archive.draft(key,"")
        current.turns.append(["id":id,"role":"user","content":input])
        live.alternate=0
        archive.start(key,actor:active,history:current,app:app)
    }
    private func retry() {
        guard !running,let prior=live.retry else {return}
        live.alternate += 1
        returnToLatest()
        archive.start(key,actor:active,history:prior,app:app,retry:true)
    }
    private func cancel() { archive.stop(key,app:app) }
}
