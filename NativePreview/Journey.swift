import SwiftUI

struct JourneySearch: View {
    @State private var term = ""
    @EnvironmentObject var app: Studio
    private let tools:[(String,String,Route)] = [
        ("世界书","book",.book),("预设","text.alignleft",.presets),("插件","puzzlepiece.extension",.plugins),
        ("正则脚本","chevron.left.forwardslash.chevron.right",.regex),("API 连接","antenna.radiowaves.left.and.right",.connections),
        ("我的存档","bookmark",.saves),("用户设定","person",.persona),("外观与阅读","textformat.size",.appearance),
        ("导入文件","square.and.arrow.down",.imports),("长期记忆","brain",.memory),("导入管理","folder",.materials),("备份与恢复","archivebox",.backups)
    ]
    var body:some View {
        let key = term.trimmingCharacters(in:.whitespacesAndNewlines)
        let people = app.personIDs.filter{key.isEmpty || (app.cast[$0].name+app.cast[$0].title).localizedCaseInsensitiveContains(key)}
        let worlds = app.worldIDs.filter{key.isEmpty || (app.worlds[$0].name+app.worlds[$0].category+app.worlds[$0].place).localizedCaseInsensitiveContains(key)}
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
    @State private var greeting = ""
    @State private var personality = ""
    @State private var scenario = ""
    @State private var examples = ""
    @State private var linked=Set<Int>()
    @State private var draft=JourneyPlan()
    @State private var promotions=Set<UUID>()
    @State private var freshID=UUID().uuidString
    @State private var continuing:ChatKey?
    @State private var history=[ChatKey]()
    @State private var problem=""
    @StateObject private var writer=JourneyWriter()
    @FocusState private var writing:Bool
    @State private var style = "山海志异"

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
                                Text(commitTitle(n))
                                    .font(.body.weight(.semibold)).frame(maxWidth:.infinity).frame(height:40)
                            }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).tint(Color.cinnabar)
                                .disabled(n == 0 ? !canLaunch : nickname.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || writer.loading || writer.importing)
                                .padding(.horizontal,20).padding(.vertical,8).background(.bar)
                        }
                }
        }
        .presentationDragIndicator(.visible)
        .presentationDetents([.height(361),.large],selection:$detent)
        .onAppear{ selectWorld(app.featured) }
        .onDisappear {writer.stop(clear:false)}
        .alert("无法完成操作",isPresented:Binding(get:{!problem.isEmpty},set:{if !$0{problem=""}})){
            Button("知道了",role:.cancel){}
        } message:{Text(problem)}
        #if PREVIEW_CAPTURE
        .onChange(of:app.creation){ _,n in
            if n > 0 { detent = .large;path=[n-1] }
        }
        #endif
        .onChange(of:path){ _,v in
            if v.isEmpty {
                detent = .height(361)
                writer.stop()
                writer.useExpansion=false
                nickname="";place="";text="";linked=[];greeting="";scenario="";examples="";personality=""
                cover=0;style="山海志异"
                selectWorld(app.featured)
            }
        }
    }

    private var canLaunch:Bool {
        app.worldIDs.contains(id) && app.personIDs.contains(member)
    }
    private var fresh:ChatKey {ChatKey(world:id,person:member,journey:freshID)}
    private func selectWorld(_ world:Int) {
        id=app.worldIDs.contains(world) ? world : (app.worldIDs.first ?? -1)
        guard app.worlds.indices.contains(id) else {return}
        let people=Set(app.personIDs)
        selectMember(app.worlds[id].members.first(where:{people.contains($0)}) ?? app.personIDs.first ?? -1)
    }
    private func selectMember(_ actor:Int) {
        member=actor
        guard canLaunch else {return}
        continuing=nil
        promotions=[]
        draft=JourneyPlan.defaults(fresh,app:app)
        draft.title+=" · "+Date.now.formatted(date:.omitted,time:.shortened)
        history=ChatArchive.shared.list(app,query:"").filter{$0.world==id && $0.person==member}
    }
    private func commitTitle(_ n:Int)->String {
        if n==0 {return continuing==nil ? "开始穿越":"继续旅途"}
        if n==1 && writer.useExpansion && writer.preview.isEmpty {return writer.loading ? "正在扩写…":"扩写并预览"}
        return "保存到典藏"
    }
    @ViewBuilder private var launchControls:some View {
        if canLaunch {
            Section {
                art(app.worlds[id].art).resizable().scaledToFill().frame(height:148).frame(maxWidth:.infinity).clipped().listRowInsets(EdgeInsets())
                Picker("故事世界",selection:Binding(get:{id},set:selectWorld)){
                    ForEach(app.worldIDs,id:\.self){ Text(app.worlds[$0].name).tag($0) }
                }
                Picker("主对话角色",selection:Binding(get:{member},set:selectMember)){
                    ForEach(app.personIDs,id:\.self){ Text(app.cast[$0].name).tag($0) }
                }
                Text(app.worlds[id].blurb).font(.subheadline).lineSpacing(4).foregroundStyle(.secondary).lineLimit(4)
            }
            Section {
                Picker("开启方式",selection:$continuing) {
                    Text("开启新旅途").tag(nil as ChatKey?)
                    ForEach(history) { key in
                        Text("继续 · "+(JourneyBook.shared.plan(key)?.title ?? "原会话")).tag(Optional(key))
                    }
                }
                if let key=continuing {
                    Text(ChatArchive.shared.preview(key)).lineLimit(3).font(.subheadline).foregroundStyle(.secondary)
                }
            } footer: {
                Text(continuing==nil ? "从新开场开始，原来的会话将独立保留。":"沿用现有进度、身份与角色配置。")
            }
            if continuing==nil {JourneyPlanFields(key:fresh,draft:$draft,promotions:$promotions)}
        } else {
            ContentUnavailableView("暂无可用世界或角色",systemImage:"person.2",description:Text("请先创建世界和角色，或从导入管理中恢复。"))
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
        Section {
            TextField(n==1 ? "世界名称" : "角色姓名",text:$nickname)
            TextField(n==1 ? "初始地点" : "身份或称谓",text:$place)
            if n==1 {TextField("世界类型",text:$style)}
            TextField(n==1 ? "写下关于这个世界的第一句话…" : "写下外貌、性格和经历…",text:$text,axis:.vertical)
                .lineLimit(5...12).focused($writing)
                .onChange(of:[nickname,place,style,text]) {_,_ in
                    if n==1 && (writer.loading || !writer.preview.isEmpty || !writer.problem.isEmpty) {writer.stop()}
                }
                .onChange(of:writing){old,new in
                    if n==1 && old && !new && path.last==1 && writer.useExpansion && writer.preview.isEmpty && !text.isEmpty {
                        expandNow()
                    }
                }
        }
        if n==1 {
            JourneyExpansion(writer:writer,begin:expandNow)
        } else {
            Section("角色设定") {
                TextField("开场白",text:$greeting,axis:.vertical).lineLimit(2...8)
                TextField("性格与处事方式",text:$personality,axis:.vertical)
                TextField("初遇场景",text:$scenario,axis:.vertical)
                TextField("示例对话",text:$examples,axis:.vertical)
            }
        }
        Section {
            DisclosureGroup(n==1 ? "世界成员 · \(linked.count)":"所属世界 · \(linked.count)") {
                ForEach(n==1 ? app.personIDs:app.worldIDs,id:\.self){ i in
                    Toggle(n==1 ? app.cast[i].name:app.worlds[i].name,isOn:Binding(
                        get:{linked.contains(i)},set:{if $0 {linked.insert(i)} else {linked.remove(i)}}
                    ))
                }
            }
        }
    }
    private func expandNow(){
        writer.start(name:nickname,place:place,category:style,source:text,player:app.name)
    }
    func finish(_ action:@escaping ()->Void){
        dismiss()
        DispatchQueue.main.asyncAfter(deadline:.now()+0.43,execute:action)
    }
    func commit(_ n:Int) {
        let trimmed=nickname.trimmingCharacters(in:.whitespacesAndNewlines)
        do {
            if n==0 {
                guard canLaunch else {return}
                let key=continuing ?? fresh
                if continuing==nil {try JourneyBook.shared.commit(draft,key:key,promotions:promotions,app:app)}
                finish{app.talk(world:key.world,person:key.person,journey:key.journey)}
            } else if n==1 {
                if writer.useExpansion && writer.preview.isEmpty {expandNow();return}
                let add=writer.useExpansion && writer.adopted
                if add && writer.asLore && ArchiveStore.shared.saveFailed {
                    throw ModelProblem("世界书无法写入，请改为将扩写追加到原设定。")
                }
                let index=app.worlds.count
                let blurb=add && !writer.asLore ? text+"\n\n"+writer.preview:text
                let members=app.personIDs.filter{linked.contains($0)}
                app.worlds.append(.init(name:trimmed,category:style,place:place.isEmpty ? "初遇之地" : place,blurb:blurb,art:"scene\(cover)",members:members,scene:1))
                do {try app.confirmLibrary()} catch {app.worlds.removeLast();throw error}
                if add && writer.asLore {
                    ArchiveStore.shared.lore.append(ArchiveItem(title:trimmed+" · 扩写",body:writer.preview,group:trimmed,trigger:"常驻",world:index))
                }
                finish{app.open(.world(index))}
            } else {
                let index=app.cast.count
                app.cast.append(.init(name:trimmed,title:place.isEmpty ? "旅人" : place,bio:text,art:"cast\(cover)",personality:personality,scenario:scenario,examples:examples,greeting:greeting))
                let worlds=app.worldIDs.filter{linked.contains($0)}
                for i in worlds {app.worlds[i].members.append(index)}
                do {try app.confirmLibrary()} catch {
                    for i in worlds {app.worlds[i].members.removeLast()}
                    app.cast.removeLast()
                    throw error
                }
                finish{app.open(.person(index))}
            }
        } catch {problem=error.localizedDescription}
    }
}

