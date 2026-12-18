import SwiftUI
import UIKit

struct CastMember: Identifiable, Equatable {
    var id: String
    var name: String
    var avatar: String
}
struct HomeData: Equatable {
    var world = "青丘夜渡"
    var blurb = "每逢月圆，青丘城外便会多出一座渡口。"
    var place = "青丘渡口"
    var player = "旅人"
    var mode = "本地试演"
    var cover = "spring"
    var cast: [CastMember] = []
    var resume = false
    var ready = false
    var error: String?
    init() {}
    init(data: [String:Any]) {
        world = data["world"] as? String ?? "未命名世界"
        blurb = data["blurb"] as? String ?? ""
        place = data["place"] as? String ?? "初入此境"
        player = data["player"] as? String ?? "旅人"
        mode = data["mode"] as? String ?? "本地试演"
        cover = data["cover"] as? String ?? "spring"
        cast = (data["cast"] as? [[String:String]] ?? []).map {
            CastMember(id: $0["id"] ?? "", name: $0["name"] ?? "旅伴", avatar: $0["avatar"] ?? "")
        }
        resume = data["resume"] as? Bool == true
        ready = true
    }
}
// The source WebPs are shared with the editor. Decode only the lobby's visible
// set, off the main actor, and retain small thumbnails for the portrait strip.
private actor HomeArtwork {
    static let shared = HomeArtwork()
    private let cache = NSCache<NSString, UIImage>()
    private init() {
        cache.totalCostLimit = 10 * 1024 * 1024
        cache.countLimit = 10
    }
    func images(_ keys: [String]) -> [String: UIImage] {
        var result: [String: UIImage] = [:]
        for key in keys {
            guard !Task.isCancelled else { break }
            guard !key.isEmpty, !key.contains("/"), result[key] == nil else { continue }
            if let hit = cache.object(forKey:key as NSString) {
                result[key] = hit
                continue
            }
            guard let url = Bundle.main.url(forResource:key,withExtension:"webp"),
                  let source = UIImage(contentsOfFile:url.path) else { continue }
            let image: UIImage
            if key.hasPrefix("cast") {
                image = source.preparingThumbnail(of:CGSize(width:168,height:168)) ?? source
            } else {
                image = source.preparingForDisplay() ?? source
            }
            let cost = image.cgImage.map { $0.bytesPerRow * $0.height } ?? 0
            cache.setObject(image,forKey:key as NSString,cost:cost)
            result[key] = image
        }
        return result
    }
}
private let ink = Color(red:0.22,green:0.14,blue:0.14)
private let cinnabar = Color(red:0.62,green:0.13,blue:0.14)
private let rice = Color(red:1,green:0.977,blue:0.94)
struct HomeView: View {
    let data: HomeData
    let go: (String,String) -> Void
    @State private var tools = false
    @State private var artwork: [String: UIImage] = [:]
    private var artworkKeys: [String] {
        data.ready ? [data.cover] + data.cast.prefix(4).map(\.avatar) : []
    }
    private func open(_ item: String, _ id: String = "") { go(item,id) }
    private func circle(_ icon: String, _ title: String, _ name: String) -> some View {
        Button { open(name) } label: {
            Image(systemName:icon).frame(width:40,height:40).background(.ultraThinMaterial,in:Circle())
        }.accessibilityLabel(title)
    }
    var body: some View {
        GeometryReader { g in
            let h = g.size.height
            let tall = h > 670
            let coverH = max(270,h * (tall ? 0.54 : 0.49))
            ZStack(alignment:.top) {
                rice.ignoresSafeArea()
                if let image = artwork[data.cover] {
                    let width = max(g.size.width, coverH * image.size.width/image.size.height)
                    Image(uiImage:image).resizable().scaledToFill()
                        .frame(width:width,height:coverH)
                        .offset(x:-(width - g.size.width) * (data.cover == "spring" ? 0.31 : 0))
                        .frame(width:g.size.width,height:coverH).clipped()
                        .overlay(LinearGradient(stops:[.init(color:rice.opacity(0.15),location:0),.init(color:.clear,location:0.56),.init(color:rice,location:1)],startPoint:.top,endPoint:.bottom))
                        .ignoresSafeArea(edges:.top)
                }
                VStack(spacing:0) {
                    HStack(spacing:8) {
                        Image(systemName:"seal").font(.title2).foregroundStyle(cinnabar)
                        Text("软饭馆").font(.system(size:25,weight:.semibold,design:.serif)).tracking(2)
                            .lineLimit(1).minimumScaleFactor(0.75).layoutPriority(1)
                        Spacer()
                        Button {open("userCards")} label:{
                            Label(data.player,systemImage:"person.crop.circle").lineLimit(1).font(.subheadline).padding(.horizontal,12).frame(height:40).background(.ultraThinMaterial,in:Capsule())
                        }
                        circle("puzzlepiece.extension","前端与插件","frontHub")
                        circle("gearshape","偏好设置","settings")
                    }.padding(.top,6)
                    Spacer(minLength:4)
                    VStack(alignment:.leading,spacing:tall ? 14 : 9) {
                        HStack {
                            Label(data.place,systemImage:"mappin.and.ellipse").font(.subheadline).foregroundStyle(cinnabar).lineLimit(1)
                            Spacer()
                            Button {open("worlds")} label:{Label("切换世界",systemImage:"arrow.left.arrow.right").font(.subheadline)}
                        }
                        Text(data.world).font(.system(size:tall ? 38:32,weight:.bold,design:.serif)).tracking(3).lineLimit(1).minimumScaleFactor(0.48)
                        Text(data.blurb).lineLimit(tall ? 3:2).lineSpacing(5).font(.system(size:16,design:.serif)).foregroundStyle(ink.opacity(0.82)).frame(maxWidth:.infinity,alignment:.leading)
                        HStack{
                            Text("登场角色").font(.headline)
                            Spacer()
                            Button {open("penNPC")} label:{Label("随机 NPC",systemImage:"sparkles").font(.subheadline).foregroundStyle(cinnabar)}
                        }.padding(.top,tall ? 5 : 0)
                        HStack(alignment:.top,spacing:12) {
                            ForEach(Array(data.cast.prefix(4))) { item in
                                Button {open("profile",item.id)} label:{
                                    VStack(spacing:5) {
                                        Group{
                                            if let image = artwork[item.avatar] {Image(uiImage:image).resizable().scaledToFill()}
                                            else {ZStack {Color.brown.opacity(0.14);Text(String(item.name.prefix(1))).font(.title2)}}
                                        }.frame(width:tall ? 51:44,height:tall ? 51:44).clipShape(Circle()).overlay(Circle().stroke(rice,lineWidth:2)).shadow(color:ink.opacity(0.15),radius:4,y:2)
                                        Text(item.name).lineLimit(1).font(.caption).minimumScaleFactor(0.7)
                                    }.frame(maxWidth:59)
                                }
                            }
                            Button {open("cast")} label:{
                                VStack(spacing:5) {
                                    Image(systemName:"plus").frame(width:tall ? 50:43,height:tall ? 50:43).overlay(Circle().stroke(ink.opacity(0.36),style:StrokeStyle(lineWidth:1,dash:[4,3])))
                                    Text("选择").font(.caption)
                                }
                            }
                        }.frame(maxWidth:.infinity,alignment:.leading)
                        HStack(spacing:12) {
                            Button {open("start")} label:{
                                HStack(spacing:12){Image(systemName:"sparkle");Text("开始穿越").font(.system(size:20,weight:.semibold,design:.serif)).tracking(4);Image(systemName:"arrow.right")}
                                .frame(maxWidth:.infinity,minHeight:tall ? 56:50)
                                .foregroundStyle(rice).background(LinearGradient(colors:[cinnabar,Color(red:0.76,green:0.22,blue:0.2)],startPoint:.leading,endPoint:.trailing),in:Capsule())
                                .overlay(Capsule().inset(by:4).stroke(.white.opacity(0.38),lineWidth:0.7))
                            }
                            if data.resume {Button {open("load","auto")} label:{VStack(spacing:3){Image(systemName:"clock.arrow.circlepath");Text("继续").font(.caption)}.frame(width:54,height:54).background(cinnabar.opacity(0.08),in:Circle()).foregroundStyle(cinnabar)}}
                        }.padding(.top,5)
                        HStack{
                            Button {open("api")} label:{Label(data.mode,systemImage:"network")}
                            Spacer()
                            Button {open("preview")} label:{Label("请求预览",systemImage:"chevron.left.forwardslash.chevron.right")}
                        }.font(.footnote).foregroundStyle(.secondary)
                    }.padding(18).background(rice.opacity(0.97),in:RoundedRectangle(cornerRadius:26))
                    .overlay(RoundedRectangle(cornerRadius:26).stroke(.white.opacity(0.8),lineWidth:1)).shadow(color:ink.opacity(0.07),radius:20,y:5)
                    HStack(spacing:0) {
                        tab("square.and.pencil","写世界","penNew")
                        tab("books.vertical","世界书","books")
                        tab("slider.horizontal.3","预设","presets")
                        tab("archivebox","存档","saves")
                        tab("square.grid.2x2","更多","more")
                    }.padding(.top,14).padding(.bottom,7)
                }.padding(.horizontal,16).frame(maxWidth:620).disabled(!data.ready)
                if !data.ready {
                    VStack(spacing:14) {
                        if let error = data.error {
                            Text(error).font(.subheadline)
                            Button("重新载入"){open("reload")}.foregroundStyle(cinnabar)
                        } else { ProgressView("载入软饭馆…") }
                    }.padding(26).background(.regularMaterial,in:RoundedRectangle(cornerRadius:18)).frame(maxWidth:.infinity,maxHeight:.infinity)
                }
            }
        }
        .foregroundStyle(ink).buttonStyle(.plain).preferredColorScheme(.light)
        .task(id:artworkKeys) {
            let loaded = await HomeArtwork.shared.images(artworkKeys)
            guard !Task.isCancelled else { return }
            artwork = loaded
        }
        .sheet(isPresented:$tools) {
            NavigationStack {
                List {
                    Section("角色与世界") {
                        action("世界图鉴","globe.asia.australia","worlds")
                        action("角色档案","person.2","cast")
                        action("用户设定","person.crop.circle","userCards")
                        action("导入文件","square.and.arrow.down","djImport")
                    }
                    Section("脚本与界面"){
                        action("插件管理","puzzlepiece.extension","plugPanel")
                        action("前端试验台","chevron.left.forwardslash.chevron.right","frontLab")
                        action("正则脚本","textformat.abc","regex")
                        action("聊天主题","paintbrush","themePanel")
                        action("EJS 模板","curlybraces","ejs")
                    }
                    Section("连接与存储"){
                        action("聊天 API","network","api")
                        action("原生服务与密钥","key","djServices")
                        action("向量检索","square.stack.3d.up","vector")
                        action("偏好设置","gearshape","settings")
                    }
                }.navigationTitle("软饭馆工具").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement:.confirmationAction){Button("完成"){tools=false}} }
            }.presentationDetents([.large]).presentationDragIndicator(.visible).tint(cinnabar)
        }
    }
    private func tab(_ icon:String,_ label:String,_ key:String) -> some View {
        Button { if key=="more" {tools=true} else {open(key)} } label:{
            VStack(spacing:5){Image(systemName:icon).font(.system(size:19));Text(label).font(.caption)}
                .frame(maxWidth:.infinity,minHeight:46)
        }
    }
    private func action(_ name:String,_ icon:String,_ key:String) -> some View {
        Button {tools=false;DispatchQueue.main.asyncAfter(deadline:.now()+0.28){open(key)}} label:{
            Label(name,systemImage:icon)
        }
    }
}
