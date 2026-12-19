import SwiftUI
import UIKit

/// One full-screen cover owns the navigation. Replacing only the inner room
/// avoids a dismiss/present animation and leaves active requests alive.
@MainActor final class ChatDeck: ObservableObject {
    @Published private(set) var key: ChatKey
    @Published var opened=false
    @Published var creating=false
    @Published var search=""
    init(_ room:StoryRoom) {key=ChatKey(world:room.world,person:room.person,journey:room.journey)}
    func select(_ item:ChatKey,app:Studio) {
        guard app.worlds.indices.contains(item.world),app.cast.indices.contains(item.person) else {return}
        if key != item {
            ChatArchive.shared.visit(item)
            if app.worlds[item.world].removed != true {app.featured=item.world}
            key=item
        }
        close()
    }
    func close() { opened=false;search="" }
}

struct ChatView: View {
    @EnvironmentObject private var app:Studio
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @StateObject private var deck:ChatDeck
    @ObservedObject private var archive=ChatArchive.shared
    @GestureState private var offset:CGFloat=0
    init(room:StoryRoom) { _deck=StateObject(wrappedValue:ChatDeck(room)) }

    private var spring:Animation? { reduceMotion ? nil : .snappy(duration:0.25,extraBounce:0.03) }
    private func keyboardOut() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder),to:nil,from:nil,for:nil)
    }
    private func show() { keyboardOut();withAnimation(spring){deck.opened=true} }
    private func close() { keyboardOut();withAnimation(spring){deck.close()} }
    private func select(_ k:ChatKey) {
        keyboardOut()
        withAnimation(spring) { deck.select(k,app:app) }
    }
    var body:some View {
        GeometryReader { geo in
            let width=min(370,max(250,geo.size.width-55))
            let shift=min(width,max(0,(deck.opened ? width : 0)+offset))
            ZStack(alignment:.leading) {
                Group {
                    let selected=deck.key
                    if archive.needsLoad(selected) {
                        ProgressView("正在打开会话…")
                            .task(id:selected) { await archive.fetch(selected) }
                    } else {
                        RoomView(room:selected.room,live:archive.session(selected),onSidebar:show)
                            .id(selected)
                    }
                }
                    .accessibilityHidden(deck.opened)
                    .allowsHitTesting(!deck.opened)
                    .frame(maxWidth:.infinity,maxHeight:.infinity)
                if !deck.opened {
                    // This hit area stays off the message text and quick replies.
                    Color.clear.frame(width:19).contentShape(Rectangle())
                        .padding(.top,55).padding(.bottom,108)
                        .gesture(edge(width:width,opening:true)).accessibilityHidden(true)
                }
                if shift>0 || deck.opened {
                    Color.black.opacity(0.53*Double(shift/width))
                        .ignoresSafeArea().contentShape(Rectangle())
                        .onTapGesture{close()}.gesture(edge(width:width,opening:false))
                        .accessibilityLabel("收起会话栏").accessibilityAddTraits(.isButton)
                        .transition(.identity)
                    QuickChats(deck:deck,select:select,close:close,all:{
                        keyboardOut()
                        app.tab=1
                        app.paths[1]=[]
                        dismiss()
                    })
                    .frame(width:width)
                    .frame(maxHeight:.infinity,alignment:.top)
                    .background {
                        Color.paper.overlay(alignment:.topTrailing) {
                            art("spring").resizable().scaledToFill()
                                .frame(width:width,height:204,alignment:.trailing)
                                .clipped().opacity(0.15)
                                .mask(LinearGradient(colors:[.black,.clear],startPoint:.top,endPoint:.bottom))
                        }.ignoresSafeArea(.container,edges:.vertical)
                    }
                    .shadow(color:.black.opacity(0.17),radius:16,x:6)
                    .offset(x:shift-width)
                    .transition(.move(edge:.leading))
                    .simultaneousGesture(edge(width:width,opening:false))
                    .accessibilityAddTraits(.isModal)
                    .accessibilityAction(.escape,close)
                }
            }
            .animation(spring,value:deck.opened)
        }
        .sensoryFeedback(.selection,trigger:deck.key)
        .onAppear {
            archive.deck=deck
            archive.visit(deck.key)
        }
        .onDisappear {
            if archive.deck===deck { archive.deck=nil;archive.leave(deck.key) }
        }
        .sheet(isPresented:$deck.creating){
            ChatPicker { item in
                deck.creating=false
                if let item {select(item)}
            }.environmentObject(app).tint(Color.cinnabar)
        }
    }

    private func edge(width:CGFloat,opening:Bool) -> some Gesture {
        DragGesture(minimumDistance:12,coordinateSpace:.global)
            .updating($offset){ value,delta,tx in
                guard opening != deck.opened else {return}
                let t=value.translation
                guard abs(t.width)>abs(t.height)*1.25 else {return}
                tx.animation=nil
                delta=opening ? max(t.width,0) : min(t.width,0)
            }
            .onEnded { value in
                guard opening != deck.opened else {return}
                let t=value.translation
                let distance=max(abs(t.width),abs(value.predictedEndTranslation.width)*0.56)
                guard abs(t.width)>abs(t.height)*1.25,distance>width*0.24 else {return}
                if opening && t.width>0 {show()}
                if !opening && t.width<0 {close()}
            }
    }
}

private struct QuickChats:View {
    @EnvironmentObject var app:Studio
    @ObservedObject var deck:ChatDeck
    @ObservedObject private var journeys=JourneyBook.shared
    @ObservedObject private var archive=ChatArchive.shared
    var select:(ChatKey)->Void
    var close:()->Void
    var all:()->Void
    @FocusState private var searching:Bool
    var body:some View {
        let list=archive.list(app,query:deck.search)
        VStack(alignment:.leading,spacing:0){
            HStack(spacing:2) {
                Text("会话").font(.system(size:29,weight:.bold,design:.serif)).tracking(1.5)
                Spacer()
                Button { searching=false;deck.creating=true } label:{
                    Image(systemName:"square.and.pencil").frame(width:44,height:44).foregroundStyle(Color.cinnabar)
                }.accessibilityLabel("新建会话")
                Button(action:close) {
                    Image(systemName:"xmark").font(.system(size:13,weight:.semibold))
                        .frame(width:29,height:29).background(.secondary.opacity(0.11),in:Circle()).frame(width:42,height:44)
                }.accessibilityLabel("收起会话栏")
            }.font(.system(size:20,weight:.medium)).padding(.leading,22).padding(.trailing,10).padding(.vertical,10)
            HStack(spacing:8){
                Image(systemName:"magnifyingglass").foregroundStyle(.secondary)
                TextField("搜索角色、世界或消息",text:$deck.search)
                    .focused($searching).submitLabel(.search).onSubmit {searching=false}
                if !deck.search.isEmpty {
                    Button {deck.search=""} label:{ Image(systemName:"xmark.circle.fill").foregroundStyle(.secondary) }.accessibilityLabel("清空搜索")
                }
            }
            .font(.subheadline).padding(.horizontal,13).frame(height:40)
            .background(.secondary.opacity(0.11),in:RoundedRectangle(cornerRadius:14)).padding(.horizontal,17)
            .padding(.bottom,6)
            if list.isEmpty {
                Spacer()
                ContentUnavailableView("没有匹配的会话",systemImage:"magnifyingglass",description:Text("试试角色名或世界名"))
                Spacer()
            } else {
                ScrollView {
                    LazyVStack(alignment:.leading,spacing:3) {
                        group("置顶",items:list.filter{archive.pinned.contains($0)})
                        group("最近会话",items:list.filter{!archive.pinned.contains($0)})
                    }.padding(.horizontal,10).padding(.bottom,16)
                }.scrollDismissesKeyboard(.interactively).scrollIndicators(.hidden)
            }
            Divider().padding(.horizontal,20)
            Button(action:all) {
                HStack(spacing:11) {
                    Image(systemName:"bubble.left.and.bubble.right")
                    Text("全部会话").font(.body.weight(.medium))
                    Spacer()
                    Image(systemName:"chevron.forward").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                }.padding(.horizontal,23).frame(height:54).contentShape(Rectangle())
            }.padding(.bottom,3)
        }.buttonStyle(.plain).foregroundStyle(Color.primary).tint(.cinnabar)
    }
    @ViewBuilder private func group(_ title:String,items:[ChatKey]) -> some View {
        if !items.isEmpty {
            HStack(spacing:6) {
                if title=="置顶" {Image(systemName:"pin.fill").rotationEffect(.degrees(28))}
                Text(title)
            }.font(.caption.weight(.semibold)).foregroundStyle(.secondary).padding(.leading,13).padding(.top,16).padding(.bottom,4)
            ForEach(items) { item in cell(item) }
        }
    }
    private func cell(_ k:ChatKey) -> some View {
        let current=deck.key==k
        let pin=archive.pinned.contains(k)
        return Button {
            DialogueJump.shared.select(k,query:deck.search)
            select(k)
        } label:{
            HStack(spacing:12) {
                Portrait(index:k.person,size:48)
                    .overlay(Circle().stroke(Color.cinnabar.opacity(current ? 0.86 : 0),lineWidth:1.3).padding(-2))
                    .overlay(alignment:.topTrailing) {
                        if archive.unread.contains(k) {
                            Circle().fill(Color.cinnabar).frame(width:11,height:11)
                                .overlay(Circle().stroke(Color.paper,lineWidth:1.5))
                        }
                    }
                VStack(alignment:.leading,spacing:6) {
                    HStack(spacing:6){
                        Text(app.cast[k.person].name).font(.body.weight(.semibold)).layoutPriority(1)
                        Text(journeys.plan(k)?.title ?? app.worlds[k.world].name).font(.caption).foregroundStyle(.secondary)
                        Spacer(minLength:0)
                        if current { Image(systemName:"checkmark").font(.footnote.weight(.bold)).foregroundStyle(Color.cinnabar) }
                        else if let date=archive.updated(k) {
                            Text(date,format:.dateTime.hour().minute()).font(.caption2).foregroundStyle(.secondary)
                        }
                    }
                    HStack(spacing:4) {
                        if archive.busy.contains(k) { Image(systemName:"ellipsis.bubble").foregroundStyle(Color.cinnabar) }
                        Text(archive.preview(k,matching:deck.search)).foregroundStyle(archive.draft(k).isEmpty ? Color.secondary : Color.cinnabar)
                    }.font(.subheadline)
                }.lineLimit(1)
            }
            .padding(.horizontal,12).padding(.vertical,13)
            .frame(maxWidth:.infinity,alignment:.leading)
            .background(Color.cinnabar.opacity(current ? 0.105 : 0),in:RoundedRectangle(cornerRadius:17,style:.continuous))
            .contentShape(Rectangle())
        }
        .accessibilityAddTraits(current ? .isSelected : [])
        .contextMenu {
            Button {archive.favorite(k)} label:{Label(pin ? "取消置顶":"置顶",systemImage:pin ? "pin.slash":"pin")}
        }
    }
}

struct ChatPicker:View {
    @EnvironmentObject var app:Studio
    let pick:(ChatKey?)->Void
    @State private var failure=""
    private func create(world:Int,person:Int) {
        do { pick(try JourneyBook.shared.create(world:world,person:person,app:app)) }
        catch { failure=error.localizedDescription }
    }
    var body:some View {
        NavigationStack {
            List {
                ForEach(app.worlds.indices.filter {app.worlds[$0].removed != true},id:\.self) { i in
                    Section(app.worlds[i].name) {
                        ForEach(app.cast.indices.filter {app.cast[$0].removed != true},id:\.self) { j in
                            Button { create(world:i,person:j) } label: {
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
            .alert("无法新建会话",isPresented:Binding(get:{!failure.isEmpty},set:{if !$0 {failure=""}})) {
                Button("好",role:.cancel){}
            } message: { Text(failure) }
            .navigationTitle("新建会话").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement:.cancellationAction) { Button("取消") { pick(nil) } } }
        }.presentationDetents([.medium,.large])
    }
}

