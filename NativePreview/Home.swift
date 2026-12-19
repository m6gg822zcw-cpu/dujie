import SwiftUI
import UIKit

private let deepInk = Color(red:0.194,green:0.116,blue:0.111)
private let stamp = Color(red:0.68,green:0.186,blue:0.156)
private struct PlumMark: View {
    var body:some View {
        ZStack {
            ForEach(0..<5,id:\.self){ i in
                Ellipse().fill(stamp).frame(width:9.3,height:12).offset(y:-7).rotationEffect(.degrees(Double(i)*72))
                Capsule().fill(.white.opacity(0.95)).frame(width:1,height:5).offset(y:-3.2).rotationEffect(.degrees(Double(i)*72+1))
            }
            Circle().fill(Color.paper).frame(width:3.4,height:3.4)
        }.frame(width:26,height:26).rotationEffect(.degrees(-9))
    }
}

private struct InkPress: ButtonStyle {
    func makeBody(configuration:Configuration)->some View {
        configuration.label.scaleEffect(configuration.isPressed ? 0.96 : 1)
            .opacity(configuration.isPressed ? 0.82 : 1)
            .animation(.easeOut(duration:0.12),value:configuration.isPressed)
    }
}
private struct HomeHeading:View {
    let title:String
    let link:String
    let action:()->Void
    var body:some View {
        HStack(alignment:.center) {
            Text(title).font(.system(size:21,weight:.bold,design:.serif)).tracking(0.5)
            Spacer()
            Button(action:action){
                HStack(spacing:4){
                    Text(link).font(.system(size:13.5,weight:.regular))
                    Image(systemName:"chevron.forward").font(.system(size:11,weight:.semibold))
                }.foregroundStyle(.secondary).frame(minHeight:40)
            }.buttonStyle(.plain)
        }.padding(.horizontal,21)
    }
}

private struct CoverPage: View {
    @EnvironmentObject var app:Studio
    let index:Int
    let w:CGFloat
    let h:CGFloat
    let safe:CGFloat
    var world:World {app.worlds[index]}
    var light:Bool {index == 0}
    var tint:Color { light ? deepInk : .white }
    var body: some View {
        ZStack(alignment:.leading){
            backdrop
            VStack(alignment:.leading,spacing:0){
                HStack(spacing:7){
                    Rectangle().fill(light ? stamp : Color.white.opacity(0.8)).frame(width:21,height:1)
                    Text(world.category).tracking(2.5).font(.system(size:12,weight:.medium))
                }.foregroundStyle(light ? stamp : .white).padding(.leading,6).padding(.bottom,6)
                Button {app.open(.world(index))} label:{
                    HStack(spacing:4){
                        if light && world.name == "青丘夜渡" {
                            art("title").renderingMode(.template).resizable().scaledToFit()
                                .frame(width:min(193,w*0.49)).foregroundStyle(tint)
                        } else {
                            Text(world.name).font(.system(size:42,weight:.heavy,design:.serif)).lineLimit(1)
                                .minimumScaleFactor(0.55).frame(maxWidth:min(236,w*0.51),alignment:.leading).foregroundStyle(tint)
                        }
                    }.frame(height:67,alignment:.leading).contentShape(Rectangle())
                }.buttonStyle(InkPress()).accessibilityLabel(world.name+"，世界详情")
                HStack(spacing:8) {
                    Text(world.place)
                    Circle().fill(tint.opacity(0.55)).frame(width:3,height:3)
                    Text("第 \(world.scene) 幕")
                }.font(.system(size:14,weight:.medium,design:.serif)).foregroundStyle(tint.opacity(0.83)).padding(.leading,5).padding(.top,2)
                Button {
                    app.talk(world:index,person:world.members.first ?? 0)
                } label:{
                    HStack(spacing:13) {
                        Text(index == 0 || app.saves.contains(index) ? "继续穿越" : "开始穿越").font(.system(size:16,weight:.semibold)).tracking(0.5)
                        Image(systemName:"arrow.right").font(.system(size:14,weight:.semibold))
                    }.foregroundStyle(.white).padding(.horizontal,22).frame(height:46)
                        .background(LinearGradient(colors:[Color(red:0.82,green:0.305,blue:0.246),stamp],startPoint:.topLeading,endPoint:.bottomTrailing),in:Capsule())
                        .overlay(Capsule().stroke(.white.opacity(0.32),lineWidth:0.7))
                        .shadow(color:stamp.opacity(0.22),radius:9,y:5)
                }.buttonStyle(InkPress()).padding(.top,23).padding(.leading,4)
            }
            .padding(.leading,max(15,w*0.045)).padding(.top,safe + 29)
        }.frame(width:w,height:h).clipped()
    }

    var backdrop:some View {
        ZStack {
            art(light ? "spring" : world.art).resizable().scaledToFill()
                .frame(width:max(w,h*1.78),height:h).clipped()
                .offset(x:light ? -max(0,(h*1.78-w)*0.232) : 0)
                .frame(width:w,height:h).clipped()
            if light {
                LinearGradient(stops:[
                    .init(color:Color(red:1,green:0.97,blue:0.925).opacity(0.80),location:0),
                    .init(color:Color(red:1,green:0.97,blue:0.925).opacity(0.38),location:0.35),
                    .init(color:.clear,location:0.67)
                ],startPoint:.leading,endPoint:.trailing)
            } else {
                LinearGradient(colors:[.black.opacity(0.7),.black.opacity(0.04)],startPoint:.leading,endPoint:.trailing)
            }
            LinearGradient(stops:[.init(color:.clear,location:0.77),.init(color:Color.paper.opacity(0.36),location:0.88),.init(color:Color.paper,location:1)],startPoint:.top,endPoint:.bottom)
        }.frame(width:w,height:h).clipped()
    }
}
struct SpringHome: View {
    @EnvironmentObject var app:Studio
    @Environment(\.colorScheme) var scheme
    var body: some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            let safe = max(12,proxy.safeAreaInsets.top)
            let h = min(484,max(292,min(width * 0.86,proxy.size.height*0.45))+safe)
            ScrollView(.vertical) {
                VStack(spacing:0) {
                    cover(width,h,safe)
                    companions(width).padding(.top,2)
                    worlds(width).padding(.top,15)
                    recent.padding(.top,17)
                }.padding(.bottom,38)
            }.scrollIndicators(.hidden).ignoresSafeArea(edges:.top)
        }.background(Color.paper.ignoresSafeArea())
            .toolbar(.hidden,for:.navigationBar)
    }
    private func cover(_ width:CGFloat,_ height:CGFloat,_ safe:CGFloat)->some View {
        ZStack(alignment:.top){
            TabView(selection:$app.featured){
                ForEach(app.worlds.indices,id:\.self){ i in
                    CoverPage(index:i,w:width,h:height,safe:safe).tag(i)
                }
            }.tabViewStyle(.page(indexDisplayMode:.never))
                .frame(width:width,height:height)
            HStack(spacing:9){
                PlumMark()
                Text("软饭馆").font(.system(size:22,weight:.bold,design:.serif)).tracking(1.3)
                    .foregroundStyle(app.featured == 0 ? deepInk : .white)
                Spacer()
                smallAction("magnifyingglass","搜索"){app.open(.search)}
                smallAction("plus","新建或导入"){app.make()}
            }.padding(.horizontal,20).padding(.top,safe+6)
            HStack(spacing:5){
                ForEach(app.worlds.indices.prefix(8),id:\.self){ i in
                    Capsule().fill(app.featured == i ? Color.cinnabar : Color.ink.opacity(0.20))
                        .frame(width:i == app.featured ? 16 : 5,height:4.5)
                }
            }.padding(.bottom,8).frame(height:height,alignment:.bottom)
                .animation(.spring(duration:0.3),value:app.featured)
                .allowsHitTesting(false)
        }.frame(width:width,height:height)
    }
    private func smallAction(_ icon:String,_ label:String,action:@escaping ()->Void)->some View {
        Button(action:action){
            Image(systemName:icon).font(.system(size:18,weight:.medium)).foregroundStyle(deepInk)
                .frame(width:38,height:38).background(.white.opacity(0.81),in:Circle())
                .overlay(Circle().stroke(.white.opacity(0.72),lineWidth:0.75))
                .shadow(color:.black.opacity(0.07),radius:6,y:2)
        }.buttonStyle(InkPress()).accessibilityLabel(label)
    }
    private func companions(_ width:CGFloat)->some View {
        let size = min(70,max(50,(width-96)/4))
        return VStack(spacing:8){
            HomeHeading(title:"同行之人",link:"全部角色"){app.open(.people)}
            ScrollView(.horizontal) {
                HStack(spacing:16) {
                    ForEach(app.cast.indices,id:\.self){ i in
                        Button {app.open(.person(i))} label:{
                            VStack(spacing:8){
                                Portrait(index:i,size:size)
                                    .padding(2)
                                    .overlay(Circle().stroke(Color(red:0.64,green:0.43,blue:0.24).opacity(0.35),lineWidth:0.7))
                                    .shadow(color:Color.black.opacity(0.09),radius:5,y:3)
                                Text(app.cast[i].name).font(.system(size:15,weight:.medium,design:.serif))
                                    .lineLimit(1).foregroundStyle(Color.ink)
                            }.frame(width:max(size+4,(width-88)/4)).contentShape(Rectangle())
                        }.buttonStyle(InkPress())
                        .contextMenu { Button("开始对话",systemImage:"bubble.left"){app.talk(world:app.featured,person:i)} }
                    }
                }.padding(.horizontal,20).padding(.vertical,1)
            }.scrollIndicators(.hidden)
        }
    }
    private func worlds(_ width:CGFloat)->some View {
        let w = min(244,max(145,width*0.415))
        let h = w*0.82
        return VStack(spacing:9){
            HomeHeading(title:"世界图鉴",link:"查看全部"){app.open(.gallery)}
            ScrollView(.horizontal){
                LazyHStack(spacing:12){
                    ForEach(app.worlds.indices,id:\.self){ i in
                        Button {app.open(.world(i))} label:{
                            ZStack(alignment:.bottomLeading){
                                art(app.worlds[i].art).resizable().scaledToFill().frame(width:w,height:h)
                                LinearGradient(colors:[.clear,.black.opacity(0.05),.black.opacity(0.78)],startPoint:.top,endPoint:.bottom)
                                VStack(alignment:.leading,spacing:4){
                                    Text(app.worlds[i].name).font(.system(size:18,weight:.bold,design:.serif)).lineLimit(1)
                                    Text(app.worlds[i].category).font(.system(size:12)).foregroundStyle(.white.opacity(0.8))
                                }.foregroundStyle(.white).padding(13)
                            }.frame(width:w,height:h).clipShape(RoundedRectangle(cornerRadius:18,style:.continuous))
                        }.buttonStyle(InkPress()).contextMenu {
                            Button("设为首页",systemImage:"pin"){app.featured=i;app.notice("已设为首页封面")}
                            Button(app.favorites.contains(i) ? "取消收藏" : "收藏",systemImage:"heart"){if !app.favorites.insert(i).inserted {app.favorites.remove(i)}}
                        }
                    }
                }.scrollTargetLayout()
            }.contentMargins(.horizontal,20,for:.scrollContent).scrollTargetBehavior(.viewAligned).scrollIndicators(.hidden)
        }
    }
    var recent: some View {
        VStack(spacing:9){
            HomeHeading(title:"旅途存档",link:"管理"){app.open(.saves)}
            if let id = app.saves.first,app.worlds.indices.contains(id) {
                let x = app.worlds[id]
                Button{app.talk(world:id,person:x.members.first ?? 0)} label:{
                    HStack(spacing:14){
                        art(x.art).resizable().scaledToFill().frame(width:60,height:56).clipShape(RoundedRectangle(cornerRadius:13))
                        VStack(alignment:.leading,spacing:5){
                            Text(x.name).font(.headline)
                            Text("\(x.place) · 第 \(x.scene) 幕").font(.subheadline).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Image(systemName:"play.fill").font(.system(size:13)).foregroundStyle(Color.cinnabar)
                            .frame(width:36,height:36).background(Color.cinnabar.opacity(0.1),in:Circle())
                    }.contentShape(Rectangle())
                }.buttonStyle(InkPress()).padding(.horizontal,20)
            }else {
                Button("开始一段新旅途"){app.make()}.foregroundStyle(Color.cinnabar)
            }
        }
    }
}
