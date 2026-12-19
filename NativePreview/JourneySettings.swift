import SwiftUI

struct JourneyPlanFields: View {
    @EnvironmentObject private var app:Studio
    @ObservedObject private var hub=ModelHub.shared
    let key:ChatKey
    @Binding var draft:JourneyPlan
    @Binding var promotions:Set<UUID>

    init(key:ChatKey,draft:Binding<JourneyPlan>,promotions:Binding<Set<UUID>>) {
        self.key=key
        self._draft=draft
        self._promotions=promotions
    }

    private var available:[Int] {
        app.personIDs
    }
    private var routing:Binding<Int> {
        Binding(get:{draft.multi ? (draft.second==nil ? 1:2) : 0},set:{ mode in
            draft.multi=mode != 0
            draft.second=mode==2 ? extras.first : nil
        })
    }
    private var extras:[Int] {
        let valid=Set(available)
        return draft.members.filter{$0 != key.person && valid.contains($0)}
    }
    private var companions:some View {
        let valid=Set(available)
        return NavigationLink {
            List {
                ForEach(available,id:\.self) { i in
                    Button {
                        if i==key.person {return}
                        if draft.members.contains(i) {
                            draft.members.removeAll{$0==i}
                            if draft.second==i {draft.second=nil}
                        } else {draft.members.append(i)}
                    } label:{
                        HStack(spacing:12) {
                            Portrait(index:i,size:40)
                            Text(app.cast[i].name).foregroundStyle(.primary)
                            Text(i==key.person ? "主角色":app.cast[i].title).font(.caption).foregroundStyle(.secondary)
                            Spacer()
                            if draft.members.contains(i){Image(systemName:"checkmark.circle.fill").foregroundStyle(Color.cinnabar)}
                        }.contentShape(Rectangle())
                    }.buttonStyle(.plain)
                }
            }.navigationTitle("选择同行角色")
        } label:{
            LabeledContent("同行角色",value:draft.members.filter{valid.contains($0)}.map{app.cast[$0].name}.joined(separator:"、")).lineLimit(2)
        }
    }

    private var performance:some View {
        Section {
            Picker("扮演方式",selection:routing) {
                Text("单接口 · 多角色").tag(0)
                Text("按发言角色分配").tag(1)
                if !extras.isEmpty {Text("两位角色依次回应").tag(2)}
            }
            if let second=draft.second, draft.multi {
                Picker("第二位角色",selection:Binding(get:{draft.second ?? second},set:{draft.second=$0})) {
                    ForEach(extras,id:\.self){i in Text(app.cast[i].name).tag(i)}
                }
            }
            if hub.enabled {
                let actors=[key.person]+[draft.second].compactMap{$0}
                ForEach(actors.filter{available.contains($0)},id:\.self) { i in
                    LabeledContent(app.cast[i].name,value:hub.link(for:i,multi:draft.multi)?.label ?? "未绑定")
                        .font(.subheadline)
                }
            } else {
                Label("当前为离线剧情",systemImage:"network.slash").foregroundStyle(.secondary).font(.subheadline)
            }
        } footer:{
            if draft.second != nil {
                Text("在线时每轮最多发起两次角色请求。第二位能看到第一位公开的回复，可能增加费用。接口在「我的 → 模型与接口」分配。")
            } else {
                Text(extras.isEmpty ? "选入另一位同行角色后，可以让两人依次回应。":"单接口由同一模型扮演全员。按角色分配时，每轮只请求当前发言人的接口。")
            }
        }
    }
    private var encounters:some View {
        Section {
            Toggle("随机路人",isOn:$draft.randomNPC)
                .onChange(of:draft.randomNPC) {_,on in
                    if on && draft.guests.isEmpty {draft.addGuest(world:app.worlds[key.world],cast:app.cast)}
                }
            if draft.randomNPC {
                ForEach($draft.guests){ $guest in
                    DisclosureGroup {
                        TextField("路人姓名",text:$guest.name)
                        TextField("身份",text:$guest.occupation)
                        TextField("经历与所知",text:$guest.knowledge,axis:.vertical).lineLimit(2...6)
                        TextField("与我的关系",text:$guest.relationship,axis:.vertical)
                        if guest.promoted==nil {
                            Toggle("允许出场",isOn:$guest.present)
                            Toggle("保存时加入角色典藏",isOn:Binding(get:{promotions.contains(guest.id)},set:{value in
                                if value {promotions.insert(guest.id)} else {promotions.remove(guest.id)}
                            }))
                        } else {Text("已加入角色典藏，后续请在角色页编辑。").font(.footnote)}
                    } label:{
                        HStack {
                            Text(guest.name).foregroundStyle(.primary)
                            Spacer()
                            Text(guest.occupation).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }.onDelete { offsets in
                    for n in offsets {promotions.remove(draft.guests[n].id)}
                    draft.guests.remove(atOffsets:offsets)
                    if draft.guests.isEmpty {draft.randomNPC=false}
                }
                Button {
                    draft.addGuest(world:app.worlds[key.world],cast:app.cast)
                } label:{Label("随机生成一位路人",systemImage:"person.badge.plus")}
            }
        } footer:{
            Text("路人档案跟随这次旅途保存，可编辑关系或退场。加入典藏后成为世界成员。关闭随机路人不会移除已转为角色的人物。")
        }
    }

    var body: some View {
        Section {
            TextField("旅途名称",text:$draft.title)
            TextField("你的名字",text:$draft.name)
            TextField("你的身份、经历与目标",text:$draft.persona,axis:.vertical).lineLimit(2...6)
            companions
            let options=Compendium.presets(room:key.room)
            Picker("本次预设",selection:$draft.presetID) {
                Text("沿用世界设置").tag(nil as String?)
                ForEach(options.indices,id:\.self){ n in
                    Text(options[n]["name"] ?? "未命名").tag(options[n]["id"])
                }
                if let old=draft.presetID,!options.contains(where:{$0["id"]==old}) {
                    Text("预设已移除，请重选").tag(Optional(old))
                }
            }
        } header:{Text("旅途与身份")}
          footer:{Text("只用于当前这段旅途，其他会话保留原设置。")}
        performance
        encounters
    }
}

extension JourneyBook {
    func commit(_ draft:JourneyPlan, key:ChatKey, promotions:Set<UUID>, app:Studio) throws {
        var result=try draft.validated(key,app:app)
        var actors=[Person]()
        for i in result.guests.indices where result.randomNPC && result.guests[i].promoted==nil && promotions.contains(result.guests[i].id) {
            let guest=result.guests[i]
            let newID=app.cast.count+actors.count
            result.guests[i].promoted=newID
            actors.append(Person(name:guest.name,title:guest.occupation,bio:guest.description,art:"cast\(newID % 4)"))
            result.members.append(newID)
        }
        if actors.isEmpty {try apply(result,for:key,app:app);return}
        let previous=app.worlds[key.world].members
        let start=app.cast.count
        app.cast.append(contentsOf:actors)
        app.worlds[key.world].members.append(contentsOf:start..<app.cast.count)
        do {
            try app.confirmLibrary()
            try apply(result,for:key,app:app)
        }
        catch {
            app.worlds[key.world].members=previous
            app.cast.removeLast(actors.count)
            try app.confirmLibrary()
            throw error
        }
    }
}

struct JourneySettings: View {
    let key:ChatKey
    @EnvironmentObject private var app:Studio
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var archive=ChatArchive.shared
    @State private var draft=JourneyPlan()
    @State private var ready=false
    @State private var promotions=Set<UUID>()
    @State private var problem=""

    init(key:ChatKey) {self.key=key}

    var body:some View {
        Form {
            if ready {JourneyPlanFields(key:key,draft:$draft,promotions:$promotions)}
            if archive.busy.contains(key){Text("等待本轮生成完成后再保存。").foregroundStyle(.secondary)}
        }
        .navigationTitle("本次旅途").navigationBarTitleDisplayMode(.inline)
        .scrollContentBackground(.hidden).background(Color.paper)
        .toolbar {
            ToolbarItem(placement:.cancellationAction) {Button("取消"){dismiss()}}
            ToolbarItem(placement:.confirmationAction) {
                Button("保存"){
                    do {
                        try JourneyBook.shared.commit(draft,key:key,promotions:promotions,app:app)
                        dismiss()
                    } catch {problem=error.localizedDescription}
                }.disabled(!ready || archive.busy.contains(key))
            }
        }
        .onAppear {
            guard !ready,app.worlds.indices.contains(key.world),app.cast.indices.contains(key.person) else {return}
            draft=JourneyBook.shared.plan(key) ?? JourneyPlan.defaults(key,app:app)
            let override=UserDefaults.standard.string(forKey:"spring.preset.chat."+key.id) ?? ""
            draft.presetID=override.isEmpty ? nil:override
            ready=true
        }
        .alert("无法保存旅途",isPresented:Binding(get:{!problem.isEmpty},set:{if !$0 {problem=""}})){
            Button("知道了",role:.cancel){}
        } message:{Text(problem)}
    }
}

