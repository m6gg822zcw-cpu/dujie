import SwiftUI
import UIKit
import UniformTypeIdentifiers

private struct LocalExtension: Codable {
    var detail: String
    var symbol: String
    var rights: [String]
    var grants: [Int]
    var automatic = true
}

private final class ProfileSession: ObservableObject {
    static let shared = ProfileSession()
    private let key="b9.rights"
    private init() {
        if let bytes=UserDefaults.standard.data(forKey:key),
           let restored=try? JSONDecoder().decode([LocalExtension].self,from:bytes),restored.count==extensions.count {
            for i in extensions.indices where restored[i].rights==extensions[i].rights && restored[i].grants.count==extensions[i].rights.count {
                extensions[i].grants=restored[i].grants
            }
        }
    }
    @Published var extensions: [LocalExtension] = [
        .init(detail: "为当前对话插入内置场景图", symbol: "paintbrush.pointed.fill", rights: ["读取所选消息", "查看内置场景", "插入场景图"], grants: [1,1,1]),
        .init(detail: "在对话中记录旅途见闻", symbol: "book.closed.fill", rights: ["读取对话", "写入笔记"], grants: [1,1]),
        .init(detail: "整理旧对话，提取关键记忆", symbol: "brain.head.profile", rights: ["读取对话", "保存摘录"], grants: [1,1])
    ] {
        didSet {if let data=try? JSONEncoder().encode(extensions){ UserDefaults.standard.set(data,forKey:key) }}
    }
    @Published var loadedSamples: Set<String> = []
}

@MainActor enum BuiltinRights {
    static func allowed(_ tool:Int,_ right:Int)->Bool {
        let collection=ProfileSession.shared.extensions
        guard collection.indices.contains(tool),collection[tool].grants.indices.contains(right) else {return false}
        return collection[tool].grants[right]==1
    }
}

private struct ProfileLabel: View {
    let title: String
    let symbol: String
    let color: Color
    var body: some View {
        HStack(spacing: 13) {
            Image(systemName: symbol)
                .font(.system(size: 18, weight: .medium))
                .foregroundStyle(color)
                .frame(width: 23, height: 30)
                .accessibilityHidden(true)
            Text(title).font(.body).foregroundStyle(.primary)
        }.padding(.vertical, 3)
    }
}

private let herb = Color(red: 0.19, green: 0.49, blue: 0.43)
private let indigoLeaf = Color(red: 0.34, green: 0.41, blue: 0.63)
private let persimmon = Color(red: 0.67, green: 0.40, blue: 0.18)

private extension View {
    func settingsPage(_ title: String) -> some View {
        self.scrollContentBackground(.hidden)
            .background(Color.paper)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar(.visible, for: .navigationBar)
    }
}

struct ProfileView: View {
    @ObservedObject private var vault = PluginVault.shared
    @ObservedObject private var hub = ModelHub.shared
    @EnvironmentObject var app: Studio
    private func row(_ route: Route, _ title: String, _ sf: String, _ color: Color, _ value: String = "") -> some View {
        Button {
            app.open(route)
        } label: {
            HStack {
                ProfileLabel(title: title, symbol: sf, color: color)
                Spacer()
                Text(value).font(.subheadline).foregroundStyle(.secondary)
                Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(.tertiary)
            }
            .contentShape(Rectangle())
        }.buttonStyle(.plain)
    }

    private var identity: some View {
        Button {
            app.open(.persona)
        } label: {
            HStack(spacing: 16) {
                Portrait(index: app.avatar, size: 76)
                    .overlay(Circle().stroke(.white.opacity(0.85), lineWidth: 2.5))
                    .shadow(color: .black.opacity(0.1), radius: 6, y: 3)
                VStack(alignment: .leading, spacing: 7) {
                    Text(app.name).font(.system(size: 24, weight: .bold, design: .serif)).lineLimit(1)
                    HStack(spacing: 5) {
                        Text("编辑身份")
                        Image(systemName: "chevron.right").font(.caption2.bold())
                    }.font(.subheadline).foregroundStyle(.secondary)
                }
                Spacer()
            }.padding(.vertical, 18).padding(.horizontal, 4)
                .background(alignment: .trailing) {
                    art("scene3").resizable().scaledToFill().frame(width: 158,height: 110)
                        .clipped().opacity(0.46)
                        .mask(RadialGradient(colors: [.black, .clear], center: .center, startRadius: 7, endRadius: 78))
                        .allowsHitTesting(false)
                }
                .contentShape(Rectangle())
        }.buttonStyle(.plain)
    }

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Text("我的").font(.system(size: 30, weight: .bold, design: .serif))
                    identity
                }.listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            }
            Section {
                row(.saves, "旅途存档", "bookmark", .cinnabar, "\(app.saves.count) 份")
                row(.gallery, "我的世界", "globe.asia.australia", herb, "\(app.worldIDs.count) 个")
                row(.imports, "导入资料", "square.and.arrow.down", indigoLeaf)
                row(.materials, "已导入与最近删除", "folder", herb)
                row(.backups, "存档与备份", "externaldrive", indigoLeaf)
            }
            Section {
                row(.connections, "模型与接口", "network", indigoLeaf, hub.enabled ? (app.multi ? "分角色" : "共用模型") : "离线剧情")
                row(.plugins, "插件与权限", "puzzlepiece.extension", herb, "\(app.plugins.filter { $0 }.count + vault.packages.filter { vault.isEnabled($0.id) }.count) 个已启用")
                row(.appearance, "外观与阅读", "textformat.size", persimmon)
            }
            Section {
                row(.about, "关于软饭馆", "info.circle", .cinnabar, "春庭")
            }
        }.scrollContentBackground(.hidden).background(Color.paper)
            .contentMargins(.top, 14, for: .scrollContent)
            .listSectionSpacing(16)
            .toolbar(.hidden, for: .navigationBar)
    }
}

struct ProfileDetail: View {
    let route: Route
    @ViewBuilder var body: some View {
        switch route {
        case .persona: IdentityEditor()
        case .connections: ConnectionsPanel()
        case .plugins: ExtensionsPanel()
        case .appearance: ReadingPanel()
        case .saves: ArchivePanel()
        case .imports: ImportPanel()
        case .about: AboutPanel()
        default: EmptyView()
        }
    }
}

private struct IdentityEditor: View {
    @EnvironmentObject var app: Studio
    @Environment(\.dismiss) var dismiss
    @State private var avatar = 0
    @State private var name = ""
    @State private var persona = ""
    @State private var initialized = false
    var body: some View {
        Form {
            Section {
                VStack(spacing: 15) {
                    Portrait(index: avatar, size: 96)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 15) {
                            ForEach(app.personIDs, id: \.self) { i in
                                Button {
                                    avatar = i
                                } label: {
                                    Portrait(index: i, size: 44).padding(3)
                                        .overlay(Circle().stroke(avatar == i ? Color.cinnabar : .clear, lineWidth: 2))
                                }.buttonStyle(.plain).accessibilityLabel(app.cast[i].name)
                            }
                        }.padding(3)
                    }.scrollBounceBehavior(.basedOnSize).frame(height: 58)
                }.padding(.vertical, 8)
            }.listRowBackground(Color.clear)
            Section("称呼") { TextField("角色怎么称呼你", text: $name) }
            Section {
                TextField("写下你的来历、性格和秘密", text: $persona, axis: .vertical)
                    .lineLimit(5...13).lineSpacing(5)
            } header: { Text("用户设定") }
              footer: { Text("保存后会在本机保留。在线聊天会将这份身份设定发送给所选接口。") }
        }
        .settingsPage("我的身份")
        .onAppear {
            if !initialized {
                avatar = app.avatar
                name = app.name
                persona = app.persona
                initialized = true
            }
        }
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("完成") {
                    app.name = name.trimmingCharacters(in: .whitespacesAndNewlines)
                    app.persona = persona
                    app.avatar = avatar
                    dismiss()
                    app.notice("身份已更新")
                }.bold().disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
    }
}

private struct SelectionIndex: Identifiable { let id: Int }

private struct ConnectionsPanel: View {
    @EnvironmentObject var app: Studio
    @ObservedObject private var hub = ModelHub.shared
    @State private var editing: ModelLink?

    private var links: [ModelLink] { hub.settings.links }
    private func selector(_ name: String, actor: Int? = nil) -> some View {
        let binding = Binding<UUID?>(
            get: {
                if let actor { return hub.settings.roles[actor] }
                return hub.settings.primary
            }, set: { newValue in
                if let actor { hub.settings.roles[actor] = newValue }
                else { hub.settings.primary = newValue }
            })
        return Picker(name, selection: binding) {
            if actor != nil { Text("跟随默认").tag(nil as UUID?) }
            ForEach(links) { link in Text(link.label).tag(Optional(link.id)) }
        }
    }

    var body: some View {
        Form {
            Section {
                Toggle("使用在线模型", isOn: $hub.settings.enabled).disabled(links.isEmpty)
                if !links.isEmpty {
                    Picker("分配方式", selection: $app.multi) {
                        Text("共用模型").tag(false)
                        Text("分角色").tag(true)
                    }.pickerStyle(.segmented)
                    selector(app.multi ? "默认接口" : "所有角色")
                    if app.multi {
                        ForEach(app.personIDs, id: \.self) { n in
                            HStack(spacing: 10) {
                                Portrait(index: n, size: 34)
                                selector(app.cast[n].name, actor: n)
                            }
                        }
                    }
                }
            } footer: {
                Text(hub.enabled ? "发送时会将角色、世界、身份设定和会话上下文交给所选接口。请使用可信服务。" : "当前使用离线剧情。添加接口并开启在线模型后，新的回复将由所选模型生成。")
            }
            Section {
                ForEach(links) { item in
                    Button { editing = item } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "cpu").foregroundStyle(indigoLeaf)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(item.label)
                                Text(item.model).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                            }
                            Spacer()
                            if item.keyed { Image(systemName: "lock.fill").font(.caption).foregroundStyle(.secondary) }
                            Image(systemName: "chevron.right").font(.footnote).foregroundStyle(.tertiary)
                        }.padding(.vertical, 3).contentShape(Rectangle())
                    }.buttonStyle(.plain)
                }
                Button {
                    editing = ModelLink(label: links.isEmpty ? "主模型" : "接口 \(links.count + 1)")
                } label: { Label("添加接口", systemImage: "plus") }
            } header: { Text("模型接口") } footer: { Text("支持 OpenAI 兼容的 Chat Completions 接口。密钥保存在本机钥匙串中。") }
            Section {
                Toggle("流式输出", isOn: $app.streaming)
                NavigationLink(value:Route.requests) {Label("请求对照与诊断",systemImage:"waveform.path.ecg")}
            } footer: { Text("温度与生成长度等参数在「典藏 → 设定 → 预设」中调整。") }
        }
        .settingsPage("模型与接口")
        .onChange(of: app.multi) { _, value in hub.multi = value }
        .sheet(item: $editing) { link in
            NavigationStack { LinkEditor(draft: link) }.tint(Color.cinnabar)
        }

    }
}

private struct LinkEditor: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var hub = ModelHub.shared
    @State private var draft: ModelLink
    init(draft: ModelLink) { _draft = State(initialValue: draft) }
    @State private var secret = ""
    @State private var forget = false
    @State private var loading = false
    @State private var models = [String]()
    @State private var error = ""
    @State private var confirming = false
    @State private var job: Task<Void, Never>?
    private var exists: Bool { hub.settings.links.contains { $0.id == draft.id } }

    private func loadModels() {
        error = ""
        models = []
        do {
            let key = try hub.secret(draft, typed: secret, forget: forget)
            let request = try draft.baseRequest(models: true, secret: key)
            loading = true
            job = Task { @MainActor in
                defer { loading = false }
                do {
                    let ids = try await RoleTransport.models(request)
                    try Task.checkCancellation()
                    models = ids
                    if draft.model.isEmpty { draft.model = ids[0] }
                } catch {
                    if !Task.isCancelled { self.error = error.localizedDescription }
                }
            }
        } catch { self.error = error.localizedDescription }
    }

    private var credentials: some View {
        Section {
            TextField("接口名称", text: $draft.label)
            TextField("https://example.com/v1", text: $draft.address, axis: .vertical)
                .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                .onChange(of: draft.address) { _,_ in models = [] }
            SecureField(draft.keyed && !forget ? "已保存密钥，留空沿用" : "API 密钥（可选）", text: $secret)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .onChange(of: secret) { _,_ in models = [] }
            if draft.keyed && secret.isEmpty {
                Toggle("移除原密钥", isOn: $forget)
            }
        } header: { Text("连接") }
        footer: { Text("填写 HTTPS 基础地址或完整的 /chat/completions 地址。只填域名时自动添加 /v1。") }
        .disabled(loading)
    }

    var body: some View {
        Form {
            credentials
            Section {
                TextField("手动输入模型 ID", text: $draft.model)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                Button { loadModels() } label: {
                    HStack {
                        Label("获取模型列表", systemImage: "arrow.triangle.2.circlepath")
                        Spacer()
                        if loading { ProgressView() }
                    }
                }.disabled(loading || draft.address.isEmpty)
                if !models.isEmpty {
                    Picker("选择模型", selection: $draft.model) {
                        if !models.contains(draft.model) { Text(draft.model).tag(draft.model) }
                        ForEach(models, id: \.self) { id in Text(id).tag(id) }
                    }.pickerStyle(.navigationLink)
                }
            } header: { Text("模型") } footer: {
                Text("点按「获取模型列表」会向上方地址发送带密钥的 /models 请求。")
            }
            if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(Color.cinnabar) }
            if exists {
                Section {
                    Button("删除接口", role: .destructive) { confirming = true }
                        .disabled(loading)
                }
            }
        }
        .settingsPage(exists ? "编辑接口" : "添加接口")
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("保存") {
                    do { try hub.save(draft, typed: secret, forget: forget); dismiss() }
                    catch { self.error = error.localizedDescription }
                }.disabled(loading)
            }
        }
        .onDisappear { job?.cancel() }
        .confirmationDialog("删除接口及本机密钥？正在使用此接口时将切回离线剧情。", isPresented: $confirming, titleVisibility: .visible) {
            Button("删除", role: .destructive) {
                do { try hub.remove(draft); dismiss() }
                catch { self.error = error.localizedDescription }
            }
        }
    }
}

private struct ExtensionsPanel: View {
    @EnvironmentObject var app: Studio
    @ObservedObject private var data = ProfileSession.shared
    @ObservedObject private var shelf = ArchiveStore.shared
    @State private var editing: SelectionIndex?
    private func row(_ i: Int) -> some View {
        let ext = data.extensions[i]
        return HStack(spacing: 10) {
            Button {
                editing = SelectionIndex(id: i)
            } label: {
                HStack(spacing: 14) {
                    Image(systemName: ext.symbol)
                        .font(.system(size: 21, weight: .medium))
                        .foregroundStyle([Color.cinnabar, herb, indigoLeaf][i])
                        .frame(width: 30)
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Text(app.pluginNames[i])
                            Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(.tertiary)
                        }
                        Text(ext.detail).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                }.contentShape(Rectangle())
            }.buttonStyle(.plain)
            Toggle("启用\(app.pluginNames[i])", isOn: i == 2 ? $shelf.autoMemo : $app.plugins[i]).labelsHidden()
        }.padding(.vertical, 8)
    }
    var body: some View {
        Form {
            PluginListSection()
            Section {
                ForEach(data.extensions.indices, id: \.self) { i in row(i) }
            } header: {
                Text("内置工具")
            }
        }.settingsPage("插件与权限")
            .onChange(of:shelf.autoMemo,initial:true) {_,on in if app.plugins.indices.contains(2) && app.plugins[2] != on { app.plugins[2]=on }}
            .sheet(item: $editing) { selection in
                let i = selection.id
                NavigationStack {
                    PermissionPanel(name: app.pluginNames[i], enabled: i == 2 ? $shelf.autoMemo : $app.plugins[i], item: $data.extensions[i])
                }.presentationDetents([.medium, .large])
            }
    }
}

private struct PermissionPanel: View {
    let name: String
    @Binding var enabled: Bool
    @Binding var item: LocalExtension
    @Environment(\.dismiss) var dismiss
    var body: some View {
        Form {
            Section {
                Toggle("启用插件", isOn: $enabled)

            }
            Section {
                ForEach(item.rights.indices, id: \.self) { n in
                    Picker(item.rights[n], selection: $item.grants[n]) {

                        Text("始终允许").tag(1)
                        Text("拒绝").tag(2)
                    }
                }
            } header: { Text("权限") } footer: { Text("选择拒绝后，对应功能将暂停，随时可重新允许。") }
            Section {
                Button("重置权限", role: .destructive) {
                    item.grants = Array(repeating: 2, count: item.rights.count)
                }.disabled(item.grants.allSatisfy { $0 == 2 })
            }
        }.settingsPage(name)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
    }
}

private struct ReadingPanel: View {
    @EnvironmentObject var app: Studio
    private func style(_ n: Int, _ title: String) -> some View {
        Button {
            app.appearance = n
        } label: {
            VStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 10)
                    .fill(LinearGradient(colors: n == 0 ? [.white, .gray.opacity(0.95)] : (n == 1 ? [.white, .white] : [.black, .black]), startPoint: .topLeading, endPoint: .bottomTrailing))
                    .frame(width: 59, height: 78)
                    .overlay {
                        VStack(alignment: .leading, spacing: 5) {
                            Text("月").font(.system(size: 20, weight: .medium, design: .serif))
                            Capsule().frame(width: 34, height: 3).opacity(0.5)
                            Capsule().frame(width: 21, height: 3).opacity(0.4)
                        }.foregroundStyle(n == 2 ? Color.white : Color.black)
                    }
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.secondary.opacity(0.28), lineWidth: 0.5))
                Text(title).font(.footnote)
                Image(systemName: app.appearance == n ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(app.appearance == n ? Color.cinnabar : Color.secondary.opacity(0.5))
            }.frame(maxWidth: .infinity)
        }.buttonStyle(.plain)
    }

    var body: some View {
        Form {
            Section {
                HStack {
                    style(0, "跟随系统")
                    style(1, "浅色")
                    style(2, "深色")
                }.padding(.vertical, 8)
            }
            Section {
                HStack(spacing: 12) {
                    Portrait(index: 0, size: 44)
                    Text("上船之前，先听一听水里的动静。").font(.system(size: CGFloat(app.fontSize)))
                        .padding(.horizontal, 13).padding(.vertical, 10)
                        .background(Color.cinnabar.opacity(0.09), in: RoundedRectangle(cornerRadius: 16))
                }.padding(.vertical, 9)
                HStack {
                    Text("小").font(.footnote)
                    Slider(value: $app.fontSize, in: 14...24, step: 1)
                    Text("大").font(.title3)
                }
            } header: { Text("对话字号  \(Int(app.fontSize))") }
            Section {
                Toggle("显示剧情选项", isOn: $app.showChoices)
                Toggle("流式显示回复", isOn: $app.streaming)
            }
        }.settingsPage("外观与阅读")
    }
}

private struct ArchivePanel: View {
    @EnvironmentObject var app: Studio
    @State private var confirm = false
    @State private var removeIndex = 0
    private func archive(_ i: Int) -> some View {
        let n = app.saves[i]
        let w = app.worlds[n]
        return Button {
            ChatArchive.shared.resume(n, app: app)
        } label: {
            HStack(spacing: 14) {
                art(w.art).resizable().scaledToFill().frame(width: 96, height: 78)
                    .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                VStack(alignment: .leading, spacing: 7) {
                    Text(w.name).font(.system(size: 18, weight: .semibold, design: .serif))
                    Text("第 \(w.scene) 幕 · \(w.place)").font(.subheadline).foregroundStyle(.secondary)
                }
                Spacer()
                Image(systemName: "play.fill").font(.subheadline).foregroundStyle(Color.cinnabar)
            }.padding(.vertical, 6).contentShape(Rectangle())
        }.buttonStyle(.plain)
            .swipeActions {
                Button("移除", role: .destructive) { removeIndex = i; confirm = true }
            }
    }
    var body: some View {
        List {
            Section {
                NavigationLink(value:Route.backups) {Label("所有旅途存档与备份",systemImage:"externaldrive")}
            } footer:{Text("在这里按角色和旅途分别恢复进度。下方是世界快捷入口。")}
            if !app.saves.isEmpty {
                Section {
                    ForEach(app.saves.indices, id: \.self) { i in
                        if app.saves.indices.contains(i) && app.worlds.indices.contains(app.saves[i]) { archive(i) }
                    }
                } footer: { Text("点按一份存档继续旅途，左滑可将它移出列表。") }
            }
        }.settingsPage("旅途存档")
            .overlay {
                if app.saves.isEmpty {
                    EmptyView()
                }
            }
            .confirmationDialog("移除此份存档？", isPresented: $confirm, titleVisibility: .visible) {
                Button("移除", role: .destructive) {
                    if app.saves.indices.contains(removeIndex) { app.saves.remove(at: removeIndex) }
                }
            }
    }
}

private struct AboutPanel: View {
    @ObservedObject private var hub = ModelHub.shared
    var body: some View {
        List {
            Section {
                VStack(spacing: 12) {
                    art("spring").resizable().scaledToFill()
                        .frame(width: 110, height: 110)
                        .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
                        .shadow(color: Color.cinnabar.opacity(0.12), radius: 12, y: 5)
                    Text("软饭馆").font(.system(size: 28, weight: .bold, design: .serif))
                    Text("春庭 · 2.0.0 (9)").font(.subheadline).foregroundStyle(.secondary)
                }.frame(maxWidth: .infinity).padding(.vertical, 16)
            }.listRowBackground(Color.clear)
            Section {
                LabeledContent("界面", value: "SwiftUI")
                LabeledContent("当前模式", value: hub.enabled ? "在线模型" : "离线剧情")
            } footer: {
                Text("春庭使用独立的本地数据，不会修改旧版的角色、会话或存档。可在「模型与接口」配置在线模型。")
            }
        }.settingsPage("关于软饭馆")
    }
}

private struct ImportPanel: View {
    @EnvironmentObject var app:Studio
    @Environment(\.scenePhase) private var phase
    @ObservedObject private var desk=ImportDesk.shared
    @ObservedObject private var vault=PluginVault.shared
    @State private var picker=false
    @State private var confirmReplace=false
    @State private var localRemoval:URL?
    private var replacing:Bool {current?.plugin.map {vault.revision($0.id) != nil} ?? false}
    private var current:DocumentImport.Batch? { desk.current }

    var body:some View {
        List {
            if !desk.saved.isEmpty {
                Section {
                    Label(desk.saved,systemImage:"checkmark.circle.fill")
                        .font(.subheadline.weight(.medium)).foregroundStyle(herb)
                    if let id=desk.installedID,vault.revision(id) != nil {
                        NavigationLink {PluginDetail(id:id)} label:{
                            Label("管理插件与权限",systemImage:"puzzlepiece.extension")
                        }
                    }
                }
            }
            if desk.loading {
                Section {
                    HStack(spacing:12) {
                        ProgressView()
                        VStack(alignment:.leading,spacing:5) {
                            Text(current?.plugin == nil ? "正在读取资料":"正在安装插件").font(.headline)
                            Text(desk.file).lineLimit(2).font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if current?.plugin == nil {Button("取消"){desk.reset()}.buttonStyle(.borderless)}
                    }.padding(.vertical,5)
                }
            } else {
                if !desk.error.isEmpty {
                    Section {
                        Label(desk.file,systemImage:"exclamationmark.triangle").font(.headline).lineLimit(2)
                        Text(desk.error).foregroundStyle(Color.cinnabar).font(.subheadline)
                    }
                }
                if let plugin=current?.plugin {
                    PluginInstallReview(package:plugin)
                } else if let batch=current {
                    review(batch)
                } else {
                    sources
                }
            }
        }
        .settingsPage(current?.plugin != nil ? "确认安装" : (current == nil ? "导入资料":"确认导入"))
        .alert("替换已安装的插件？",isPresented:$confirmReplace) {
            Button("取消",role:.cancel) {}
            Button("替换安装",role:.destructive) {Task {await desk.install(app)}}
        } message: {
            Text("替换前请核对插件来源。新版本保留本机配置和私有数据，需重新授权并启用。")
        }
        .confirmationDialog("将春庭文件夹内的原文件移至最近删除？",isPresented:Binding(get:{localRemoval != nil},set:{if !$0 {localRemoval=nil}}),presenting:localRemoval) { url in
            Button("移至最近删除",role:.destructive) {
                do {try LocalImports.discard(url);desk.reset();app.notice("已移至最近删除");Task {await desk.refreshFolder()} }
                catch {app.notice(error.localizedDescription)}
            }
            Button("取消",role:.cancel) {}
        } message: { url in Text(url.lastPathComponent+"\n不会移除已经导入的典藏内容或已安装的插件。") }
        .onChange(of:current?.id) {_,_ in confirmReplace=false;desk.link = -1;desk.enabled = current?.kind=="预设"}
        .toolbar {
            if current != nil && !desk.loading {
                ToolbarItem(placement:.topBarTrailing) {
                    Button("重选") { desk.reset();picker=true }
                }
            }
        }
        .safeAreaInset(edge:.bottom) {
            if let batch=current,!desk.loading {
                HStack(spacing:16) {
                    Button("取消") {desk.reset()}.foregroundStyle(.secondary)
                    Button {
                        if batch.plugin == nil { desk.append(app) }
                        else if replacing { confirmReplace=true }
                        else { Task {await desk.install(app)} }
                    } label:{
                        Text(batch.plugin == nil ? (desk.legacyMatch ? "升级旧预设" : "导入 \(batch.items.count) 项") : (replacing ? "替换插件":"安装插件")).font(.headline)
                            .frame(maxWidth:.infinity,minHeight:35)
                    }.buttonStyle(.borderedProminent).tint(Color.cinnabar).buttonBorderShape(.capsule)
                }.padding(.horizontal,22).padding(.vertical,10).background(.bar)
            }
        }
        .sheet(isPresented:$picker) {
            SpringDocumentPicker { url in
                if let url {desk.receive(url,app:app)}
                picker=false
            }.ignoresSafeArea()
        }
        .task {await desk.refreshFolder()}
        .refreshable {await desk.refreshFolder()}
        .onChange(of:phase){_,v in if v == .active {Task {await desk.refreshFolder()}}}
        .onChange(of:desk.selected) {_,_ in desk.enabled=desk.current?.kind=="预设" }
        .onChange(of:desk.requestNavigation) {_,v in if v {picker=false} }
    }
    @ViewBuilder private var sources:some View {
        Section {
            NavigationLink(value:Route.materials) {Label("管理已导入资料与最近删除",systemImage:"folder")}
        }
        Section {
            Button { picker=true } label:{
                HStack(spacing:13) {
                    Image(systemName:"folder.fill").font(.title2).foregroundStyle(Color.cinnabar)
                    VStack(alignment:.leading,spacing:4) {
                        Text("从「文件」选择").font(.headline)
                        Text("TPG、ZIP、JSON 或 TXT").font(.footnote).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Image(systemName:"chevron.right").font(.footnote).foregroundStyle(.tertiary)
                }.padding(.vertical,7).contentShape(Rectangle())
            }.buttonStyle(.plain)
            HStack {
                Label("粘贴 JSON 或正文",systemImage:"doc.on.clipboard").font(.subheadline)
                Spacer()
                PasteButton(payloadType:String.self) { values in
                    if let value=values.first {desk.paste(value,app:app)}
                }.buttonBorderShape(.capsule).controlSize(.small).tint(Color.cinnabar)
            }
        } footer:{
            Text("插件请直接选择 .tpg 或含 manifest.json 的 ZIP，无需解压。插件包上限 32 MB，解压后 64 MB。普通资料上限 8 MB。")
        }
        Section {
            if desk.localFiles.isEmpty {
                HStack {
                    Label("春庭文件夹",systemImage:"folder.badge.person.crop")
                    Spacer()
                    Button("刷新") {Task{await desk.refreshFolder()}}.buttonStyle(.borderless)
                }
            } else {
                ForEach(desk.localFiles,id:\.self) { url in
                    Button {desk.receive(url,app:app)} label:{
                        HStack(spacing:10) {
                            Image(systemName:url.pathExtension.lowercased()=="tpg" ? "puzzlepiece.extension" : (url.pathExtension.lowercased()=="zip" ? "doc.zipper":"doc.text"))
                                .foregroundStyle(Color.cinnabar)
                            Text(url.lastPathComponent).lineLimit(2).truncationMode(.middle)
                            Spacer()
                            Image(systemName:"chevron.forward").font(.caption).foregroundStyle(.tertiary)
                        }.contentShape(Rectangle())
                    }.buttonStyle(.plain)
                    .swipeActions(edge:.trailing,allowsFullSwipe:false) {
                        Button("删除文件",role:.destructive){localRemoval=url}
                    }
                    .contextMenu {
                        Button("删除文件",systemImage:"trash",role:.destructive){localRemoval=url}
                    }
                }
            }
        } header:{Text("本机文件 · 左滑可删除原件")}
          footer:{
            Text(desk.folderError.isEmpty ? "也可以把资料复制到「我的 iPhone → 软饭馆·春庭」，回到本页直接点文件名。下拉可刷新。" : desk.folderError)
        }
        Section("支持的资料") {
            ProfileLabel(title:"Tavo 插件 · TPG / ZIP",symbol:"puzzlepiece.extension",color:.cinnabar)
            ProfileLabel(title:"角色卡 · JSON",symbol:"person.crop.circle",color:.cinnabar)
            ProfileLabel(title:"世界 · TXT / JSON",symbol:"mountain.2",color:herb)
            ProfileLabel(title:"世界书 · JSON",symbol:"book",color:indigoLeaf)
            ProfileLabel(title:"预设提示词 · JSON",symbol:"slider.horizontal.3",color:persimmon)
            ProfileLabel(title:"正则规则 · JSON",symbol:"chevron.left.forwardslash.chevron.right",color:herb)
        }
    }
    @ViewBuilder private func review(_ batch:DocumentImport.Batch) -> some View {
        let kind=ArchiveKind(rawValue:batch.kind)
        Section {
            Label(desk.file,systemImage:"doc.text").font(.headline).lineLimit(3).truncationMode(.middle)
            if desk.batches.count>1 {
                Picker("选择资料",selection:$desk.selected) {
                    ForEach(desk.batches.indices,id:\.self) { i in
                        let b=desk.batches[i]
                        Text(b.source.isEmpty ? b.kind : "\(b.source) · \(b.kind)").tag(i)
                    }
                }
            } else if !batch.source.isEmpty {
                Text(batch.source).font(.footnote)
            }
            LabeledContent("识别结果",value:"\(batch.kind) · \(batch.items.count) 项")
            if batch.kind=="角色卡" {
                Picker("加入世界",selection:$desk.link) {
                    Text("暂不关联").tag(-1)
                    ForEach(app.worldIDs,id:\.self){i in Text(app.worlds[i].name).tag(i)}
                }
            } else if batch.kind=="世界" {
                Picker("同行角色",selection:$desk.link) {
                    Text("稍后选择").tag(-1)
                    ForEach(app.personIDs,id:\.self){i in Text(app.cast[i].name).tag(i)}
                }
            }
            if kind != nil {
                Picker("适用世界",selection:$desk.target) {
                    Text("全部世界").tag(-1)
                    ForEach(app.worldIDs,id:\.self) { i in Text(app.worlds[i].name).tag(i) }
                }
                if kind != .regex {
                    Toggle("沿用文件中的启用状态",isOn:$desk.enabled)
                }
            }
        } footer: {
            VStack(alignment:.leading,spacing:5) {
                if kind == .regex {Text("正则默认关闭，可到典藏中检查后启用。")}
                else if kind != nil {
                    Text(desk.enabled ? "将启用 \(batch.items.filter{$0.active}.count) 项。启用的内容会随对应世界的对话发送给模型。" : "仅添加到典藏，导入的条目均为关闭状态。")
                } else { Text("新建独立资料，同名内容会保留。") }
                if desk.legacyMatch {Text("检测到旧版同内容的预设。导入后将把匹配的旧条目移到最近删除，避免重复注入。")}
                if batch.markers>0 {Text("\(batch.markers) 个占位标记将按预设顺序展开。")}
                if batch.skipped>0 {Text("已跳过 \(batch.skipped) 个空白或不支持的条目。")}
                if batch.ignoredFiles>0 {Text("包内有 \(batch.ignoredFiles) 个文件无法识别。")}
            }
        }
        Section("内容预览 · 前 \(min(12,batch.items.count)) 项") {
            ForEach(batch.items.prefix(12)) { item in
                VStack(alignment:.leading,spacing:6) {
                    Text(item.title).font(.headline).lineLimit(2)
                    Text(String(item.body.prefix(300))).lineLimit(5).font(.subheadline).foregroundStyle(.secondary)
                }.padding(.vertical,4)
            }
        }
    }
}
