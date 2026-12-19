import SwiftUI

struct JourneySearch: View {
    @State private var term = ""
    @EnvironmentObject var app: Studio
    private let tools:[(String,String,Route)] = [
        ("世界书","book",.book),("预设","text.alignleft",.presets),("插件","puzzlepiece.extension",.plugins),
        ("正则脚本","chevron.left.forwardslash.chevron.right",.regex),("API 连接","antenna.radiowaves.left.and.right",.connections),
        ("我的存档","bookmark",.saves),("用户设定","person",.persona),("外观与阅读","textformat.size",.appearance),
        ("导入文件","square.and.arrow.down",.imports),("长期记忆","brain",.memory)
    ]
    var body:some View {
        let key = term.trimmingCharacters(in:.whitespacesAndNewlines)
        let people = app.cast.indices.filter{key.isEmpty || (app.cast[$0].name+app.cast[$0].title).localizedCaseInsensitiveContains(key)}
        let worlds = app.worlds.indices.filter{key.isEmpty || (app.worlds[$0].name+app.worlds[$0].category+app.worlds[$0].place).localizedCaseInsensitiveContains(key)}
        let options = tools.indices.filter{key.isEmpty || tools[$0].0.localizedCaseInsensitiveContains(key)}
        return List {
            if !worlds.isEmpty {
                Section("世界"){
                    ForEach(worlds,id:\.self){i in
                        let world = app.worlds[i]
                        NavigationLink(value:Route.world(i)){
                            HStack(spacing:12){
                                art(world.art).resizable().scaledToFill().frame(width:60,height:44).clipShape(RoundedRectangle(cornerRadius:10))
                                Text(world.name).font(.body.weight(.medium))
                                Spacer()
                                Text(world.category).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            if !people.isEmpty {
                Section("角色"){
                    ForEach(people,id:\.self){ i in
                        NavigationLink(value:Route.person(i)){
                            HStack(spacing:12){
                                Portrait(index:i,size:42)
                                Text(app.cast[i].name)
                                Spacer()
                                Text(app.cast[i].title).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            if !options.isEmpty {
                Section("功能"){
                    ForEach(options,id:\.self){i in
                        NavigationLink(value:tools[i].2){Label(tools[i].0,systemImage:tools[i].1)}
                    }
                }
            }
        }
        .scrollContentBackground(.hidden).background(Color.paper)
        .overlay {if worlds.isEmpty && people.isEmpty && options.isEmpty{ContentUnavailableView.search(text:key)}}
        .searchable(text:$term,placement:.navigationBarDrawer(displayMode:.always),prompt:"搜索角色、世界或功能")
        .navigationTitle("搜索").navigationBarTitleDisplayMode(.inline)
    }
}

struct NewJourney:View {
    @EnvironmentObject var app:Studio
    @Environment(\.dismiss) var dismiss
    @State private var id = 0
    @State private var path = [Int]()
    @State private var member = 0
    @State private var cover = 0
    @State private var nickname = ""
    @State private var place = ""
    @State private var text = ""
    @State private var expand = true
    @State private var style = "山海志异"
    @State private var randomNPC = false
    @State private var detent = PresentationDetent.height(361)
    private let kinds = ["开启旅途","创造世界","新建角色","导入文件"]
    private let symbols = ["paperplane.fill","mountain.2.fill","person.fill.badge.plus","square.and.arrow.down.fill"]
    private let captions = ["选择世界、同行角色和身份","写下设定，预览世界观扩写","为故事添一位新面孔","角色卡、世界书、预设与插件"]
    private let colors:[Color] = [.cinnabar, .teal, .indigo, .orange]
    var body:some View {
        NavigationStack(path:$path){
            VStack(spacing:0) {
                ForEach(kinds.indices,id:\.self){ n in
                    Button {
                        if n == 3 {finish { app.open(.imports) };return}
                        detent = .large
                        path.append(n)
                    }label:{
                        HStack(spacing:14){
                            Image(systemName:symbols[n]).font(.system(size:21,weight:.medium))
                                .foregroundStyle(colors[n]).frame(width:46,height:46).background(colors[n].opacity(0.105),in:Circle())
                            VStack(alignment:.leading,spacing:3){
                                Text(kinds[n]).font(.system(size:17,weight:.semibold))
                                Text(captions[n]).font(.system(size:13)).foregroundStyle(.secondary).lineLimit(1)
                            }
                            Spacer()
                            Image(systemName:"chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
                        }.contentShape(Rectangle()).frame(height:67)
                    }.buttonStyle(.plain)
                }
                Spacer(minLength:0)
            }.padding(.horizontal,23).padding(.top,8)
                .background(Color.paper.ignoresSafeArea())
                .navigationTitle("新建").navigationBarTitleDisplayMode(.inline)
                .toolbar{ToolbarItem(placement:.cancellationAction){Button("取消"){dismiss()}}}
                .navigationDestination(for:Int.self){n in
                    Form {
                        if n == 0 { launchControls }
                        else { editor(n) }
                    }.scrollContentBackground(.hidden).background(Color.paper)
                        .navigationTitle(kinds[n]).navigationBarTitleDisplayMode(.inline)
                        .safeAreaInset(edge:.bottom){
                            Button {commit(n)}label:{
                                Text(n == 0 ? "开始穿越" : "保存到典藏")
                                    .font(.body.weight(.semibold)).frame(maxWidth:.infinity).frame(height:40)
                            }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).tint(Color.cinnabar)
                                .disabled(n != 0 && nickname.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
                                .padding(.horizontal,20).padding(.vertical,8).background(.bar)
                        }
                }
        }
        .presentationDragIndicator(.visible)
        .presentationDetents([.height(361),.large],selection:$detent)
        .onAppear{ id=app.featured;member=app.worlds[id].members.first ?? 0 }
        #if PREVIEW_CAPTURE
        .onChange(of:app.creation){ _,n in
            if n > 0 { detent = .large;path=[n-1] }
        }
        #endif
        .onChange(of:path){ _,v in if v.isEmpty{detent = .height(361)} }
    }
    @ViewBuilder private var launchControls:some View {
        Section{
            art(app.worlds[id].art).resizable().scaledToFill().frame(height:148).frame(maxWidth:.infinity).clipped().listRowInsets(EdgeInsets())
            Picker("故事世界",selection:$id){
                ForEach(app.worlds.indices,id:\.self){ Text(app.worlds[$0].name).tag($0) }
            }.onChange(of:id){ _,x in member=app.worlds[x].members.first ?? 0 }
            Text(app.worlds[id].blurb).font(.subheadline).lineSpacing(4).foregroundStyle(.secondary)
        }
        Section("主对话角色"){
            ForEach(app.cast.indices,id:\.self){ i in
                Button {member = i}label:{
                    HStack(spacing:12){
                        Portrait(index:i,size:40)
                        Text(app.cast[i].name).foregroundStyle(.primary)
                        Text(app.cast[i].title).foregroundStyle(.secondary).font(.caption)
                        Spacer()
                        if member == i { Image(systemName:"checkmark.circle.fill").foregroundStyle(Color.cinnabar) }
                    }.contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
        }
        Section("本次旅途"){
            TextField("你的名字",text:$app.name)
            Toggle("多模型分配",isOn:$app.multi)
            Toggle("随机路人",isOn:$randomNPC)
            if randomNPC {
                Text("下一次发言时，有机会遇见一位过路人。").font(.footnote).foregroundStyle(.secondary)
            }
            LabeledContent("当前预设",value:app.currentPreset)
        }
    }
    @ViewBuilder private func editor(_ n:Int)->some View {
        Section(n == 1 ? "选择封面" : "选择肖像"){
            HStack(spacing:10){
                ForEach(0..<4,id:\.self){i in
                    Button {cover=i} label:{
                        GeometryReader{g in
                            art((n==1 ? "scene" : "cast")+String(i)).resizable().scaledToFill().frame(width:g.size.width,height:g.size.height)
                                .clipShape(RoundedRectangle(cornerRadius:13))
                                .overlay(RoundedRectangle(cornerRadius:13).stroke(cover == i ? Color.cinnabar : .clear,lineWidth:3))
                        }.frame(height:72)
                    }.buttonStyle(.plain)
                }
            }.padding(.vertical,3)
        }
        Section{
            TextField(n==1 ? "世界名称" : "角色姓名",text:$nickname)
            TextField(n==1 ? "初始地点" : "身份或称谓",text:$place)
            TextField(n==1 ? "写下关于这个世界的第一句话…" : "写下外貌、性格和经历…",text:$text,axis:.vertical).lineLimit(5...12)
        }
        if n==1 {
            Section {
                Toggle("自动扩写世界观",isOn:$expand)
                if expand {
                    Picker("扩写预设",selection:$style){
                        ForEach(["山海志异","烟雨江湖","星河纪事"],id:\.self){Text($0)}
                    }
                }
            }
            if expand && !text.isEmpty {
                Section("扩写预览 · 本地示例"){
                    Text(expanded).font(.system(size:16,design:.serif)).lineSpacing(6)
                }
            }
        }
    }
    private var expanded:String {
        let current = place.isEmpty ? "城中" : place
        let more:String
        switch style {
        case "烟雨江湖": more = "入夜，\(current)的客栈挂起一面旧酒旗。三年前失踪的镖队，今夜竟按时来投了宿。"
        case "星河纪事": more = "\(current)收到了十七年前发出的返航信号。值夜员反复核对编号，却发现那艘船还停在港口。"
        default: more = "每逢朔月，\(current)便会升起一场白雾。雾里有座无人看守的旧桥，过桥的人要留下一个名字。"
        }
        return text + "\n\n" + more
    }
    func finish(_ action:@escaping ()->Void){
        dismiss()
        DispatchQueue.main.asyncAfter(deadline:.now()+0.43,execute:action)
    }
    func commit(_ n:Int) {
        let trimmed = nickname.trimmingCharacters(in:.whitespacesAndNewlines)
        if n==0 {
            if app.name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {app.name="旅人"}
            if randomNPC {app.guestWorlds.insert(id)} else {app.guestWorlds.remove(id)}
            finish{app.talk(world:id,person:member)}
        } else if n==1 {
            let index=app.worlds.count
            app.worlds.append(.init(name:trimmed,category:style,place:place.isEmpty ? "初遇之地" : place,blurb:expand ? expanded : text,art:"scene\(cover)",members:[0],scene:1))
            finish{ app.open(.world(index)) }
        } else {
            let index=app.cast.count
            app.cast.append(.init(name:trimmed,title:place.isEmpty ? "旅人" : place,bio:text,art:"cast\(cover)"))
            finish{ app.open(.person(index)) }
        }
    }
}
