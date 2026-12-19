import SwiftUI
import UIKit
import UniformTypeIdentifiers

private struct LocalExtension {
    var detail: String
    var symbol: String
    var rights: [String]
    var grants: [Int]
    var automatic = true
}

private final class ProfileSession: ObservableObject {
    static let shared = ProfileSession()
    @Published var extensions: [LocalExtension] = [
        .init(detail: "为当前对话插入内置场景图", symbol: "paintbrush.pointed.fill", rights: ["读取所选消息", "访问绘图服务", "写入图库"], grants: [1,0,0]),
        .init(detail: "在对话中记录旅途见闻", symbol: "book.closed.fill", rights: ["读取对话", "写入笔记"], grants: [1,1]),
        .init(detail: "整理旧对话，提取关键记忆", symbol: "brain.head.profile", rights: ["读取对话", "更新世界书"], grants: [0,0])
    ]
    @Published var loadedSamples: Set<String> = []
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
                row(.gallery, "我的世界", "globe.asia.australia", herb, "\(app.worlds.count) 个")
                row(.imports, "导入资料", "square.and.arrow.down", indigoLeaf)
            }
            Section {
                row(.connections, "模型与接口", "network", indigoLeaf, hub.enabled ? (app.multi ? "分角色" : "共用模型") : "离线剧情")
                row(.plugins, "插件与权限", "puzzlepiece.extension", herb, "\(app.plugins.filter { $0 }.count) 个已启用")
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
                            ForEach(app.cast.indices, id: \.self) { i in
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
    @State private var preview = false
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
                        ForEach(app.cast.indices, id: \.self) { n in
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
                if !links.isEmpty { Button("查看请求示例") { preview = true } }
            } footer: { Text("温度与生成长度等参数在「典藏 → 设定 → 预设」中调整。") }
        }
        .settingsPage("模型与接口")
        .onChange(of: app.multi) { _, value in hub.multi = value }
        .sheet(item: $editing) { link in
            NavigationStack { LinkEditor(draft: link) }.tint(Color.cinnabar)
        }
        .sheet(isPresented: $preview) {
            NavigationStack { RequestPreview() }.presentationDetents([.medium, .large])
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

private struct RequestPreview: View {
    @EnvironmentObject var app: Studio
    @Environment(\.dismiss) var dismiss
    @ObservedObject private var hub = ModelHub.shared
    @State private var actor = 0
    private var request: String {
        guard app.cast.indices.contains(actor) else { return "" }
        let messages = [["role":"system","content":"你是\(app.cast[actor].name)，预设为\(app.currentPreset)。"],["role":"user","content":"什么动静？"]]
        do {
            let bytes = try hub.body(actor: actor, messages: messages, streaming: app.streaming, pretty: true)
            return String(decoding: bytes, as: UTF8.self)
        } catch { return error.localizedDescription }
    }
    var body: some View {
        Form {
            Picker("角色", selection: $actor) {
                ForEach(app.cast.indices, id: \.self) { i in Text(app.cast[i].name).tag(i) }
            }
            Section {
                Text(request).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
            } footer: { Text("按当前设置生成示例消息，不会向接口发送请求。") }
        }.settingsPage("请求示例")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
    }
}

private struct ExtensionsPanel: View {
    @EnvironmentObject var app: Studio
    @ObservedObject private var data = ProfileSession.shared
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
            Toggle("启用\(app.pluginNames[i])", isOn: $app.plugins[i]).labelsHidden()
        }.padding(.vertical, 8)
    }
    var body: some View {
        Form {
            Section {
                ForEach(data.extensions.indices, id: \.self) { i in row(i) }
            } header: {
                Text("已安装")
            } footer: {
                Text("可预览内置工具的权限设置。此版暂未接入第三方插件。")
            }
            Section {
                Button {
                    app.open(.imports)
                } label: { Label("导入角色、世界与预设", systemImage: "square.and.arrow.down") }
            }
        }.settingsPage("插件与权限")
            .sheet(item: $editing) { selection in
                let i = selection.id
                NavigationStack {
                    PermissionPanel(name: app.pluginNames[i], enabled: $app.plugins[i], item: $data.extensions[i])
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
                Toggle("进入会话时自动挂载", isOn: $item.automatic).disabled(!enabled)
            }
            Section {
                ForEach(item.rights.indices, id: \.self) { n in
                    Picker(item.rights[n], selection: $item.grants[n]) {
                        Text("每次询问").tag(0)
                        Text("始终允许").tag(1)
                        Text("拒绝").tag(2)
                    }
                }
            } header: { Text("权限") } footer: { Text("选择「始终允许」后，此项权限不再询问。") }
            Section {
                Button("重置权限", role: .destructive) {
                    item.grants = Array(repeating: 0, count: item.rights.count)
                }.disabled(item.grants.allSatisfy { $0 == 0 })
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
                    ContentUnavailableView("暂无存档", systemImage: "bookmark", description: Text("在会话中点开更多菜单，保存旅途。"))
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
                    Text("春庭 · 原生体验版").font(.subheadline).foregroundStyle(.secondary)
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
    @EnvironmentObject var app: Studio
    @State private var pickFile = false
    @State private var loading = false
    @State private var error = ""
    @State private var file = ""
    @State private var batches: [DocumentImport.Batch] = []
    @State private var selected = 0
    @State private var target = -1
    @State private var enabled = false
    @State private var showing = false
    @State private var recent: [String] = []

    private func load(_ url: URL) {
        error = ""
        loading = true
        Task { @MainActor in
            defer { loading = false }
            do {
                let parsed = try await Task.detached(priority: .userInitiated) {
                    try DocumentImport.read(url)
                }.value
                file = url.lastPathComponent
                selected = 0
                target = app.worlds.indices.contains(app.featured) ? app.featured : -1
                enabled = false
                batches = parsed
                showing = true
            } catch { self.error = error.localizedDescription }
        }
    }

    private func append(_ batch: DocumentImport.Batch) {
        guard let item = batch.items.first else { return }
        switch batch.kind {
        case "角色卡":
            app.cast.append(Person(name:item.title,title:batch.category.isEmpty ? "同行者" : batch.category,bio:item.body,art:"cast\(app.cast.count % 4)"))
        case "世界":
            app.worlds.append(World(name:item.title,category:batch.category.isEmpty ? "自建世界" : batch.category,
                                    place:batch.location.isEmpty ? "初始地点" : batch.location,blurb:item.body,
                                    art:"scene\(app.worlds.count % 4)",members:[app.cast.indices.contains(app.avatar) ? app.avatar : 0],scene:1))
        default:
            guard let kind = ArchiveKind(rawValue:batch.kind) else { return }
            let store = ArchiveStore.shared
            if store.saveFailed {
                showing = false
                error = "典藏暂时无法存储，请检查本机空间后再试。"
                return
            }
            var rows = batch.items
            for i in rows.indices {
                rows[i].world = target
                rows[i].active = enabled && rows[i].active && kind != .regex
            }
            store.replace(kind, store.items(kind) + rows)
        }
        recent.insert("\(file) · \(batch.kind) \(batch.items.count)", at:0)
        showing = false
        app.notice("已将 \(batch.items.count) 项加入典藏")
    }

    private func review(_ batch: DocumentImport.Batch) -> some View {
        let archive = ArchiveKind(rawValue:batch.kind)
        return Form {
            Section {
                Text(file).font(.headline).lineLimit(2).truncationMode(.middle)
                Picker("导入类型", selection:$selected) {
                    ForEach(batches.indices,id:\.self) { n in Text(batches[n].kind).tag(n) }
                }
                if archive != nil {
                    Picker("适用世界", selection:$target) {
                        Text("全部世界").tag(-1)
                        ForEach(app.worlds.indices,id:\.self) { i in Text(app.worlds[i].name).tag(i) }
                    }
                    if archive != .regex { Toggle("沿用文件中的启用状态",isOn:$enabled) }
                }
            } footer: {
                if archive == .regex { Text("仅保存正则规则，默认关闭。请在典藏中检查后手动启用。") }
                else if archive != nil { Text("只追加文本条目，默认关闭。现有内容与模型参数保持不变。") }
                else { Text("新建独立资料，同名内容会保留。") }
            }
            Section {
                ForEach(batch.items.prefix(12)) { item in
                    VStack(alignment:.leading,spacing:6) {
                        Text(item.title).font(.headline).lineLimit(2)
                        Text(String(item.body.prefix(300))).lineLimit(6).font(.subheadline).foregroundStyle(.secondary)
                    }.padding(.vertical,4)
                }
            } header: { Text("共 \(batch.items.count) 项 · 预览前 \(min(12,batch.items.count)) 项") }
              footer: { if batch.skipped > 0 { Text("已跳过 \(batch.skipped) 项空内容或不支持的字段。") } }
        }
        .settingsPage("确认导入")
        .toolbar {
            ToolbarItem(placement:.cancellationAction) { Button("取消") { showing = false } }
            ToolbarItem(placement:.confirmationAction) { Button("追加导入") { append(batch) } }
        }
    }
    var body: some View {
        List {
            Section {
                Button { pickFile = true } label: {
                    HStack {
                        Label("从「文件」选择",systemImage:"folder").padding(.vertical,5)
                        Spacer()
                        if loading { ProgressView() }
                    }
                }.disabled(loading)
                if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(Color.cinnabar) }
            } footer: { Text("支持 8 MB 以内的 UTF-8 文本和 JSON。选择后先预览，再确认导入。") }
            Section("可导入的资料") {
                ProfileLabel(title:"角色卡 · JSON",symbol:"person.crop.circle",color:.cinnabar)
                ProfileLabel(title:"世界 · TXT / JSON",symbol:"mountain.2",color:herb)
                ProfileLabel(title:"世界书 · JSON",symbol:"book",color:indigoLeaf)
                ProfileLabel(title:"预设提示词 · JSON",symbol:"slider.horizontal.3",color:persimmon)
                ProfileLabel(title:"正则规则 · JSON",symbol:"chevron.left.forwardslash.chevron.right",color:herb)
            }
            if !recent.isEmpty {
                Section("本次导入") {
                    ForEach(recent.indices,id:\.self) { i in Label(recent[i],systemImage:"checkmark.circle").font(.subheadline) }
                }
            }
            Text("暂不支持 PNG 角色卡与 TPG 插件包。导入过程不会运行脚本。").font(.footnote).foregroundStyle(.secondary).listRowBackground(Color.clear)
        }.settingsPage("导入资料")
            .fileImporter(isPresented:$pickFile,allowedContentTypes:[.item]) { result in
                switch result {
                case .success(let url): load(url)
                case .failure(let problem): error = problem.localizedDescription
                }
            }
            .sheet(isPresented:$showing,onDismiss:{ batches = [] }) {
                NavigationStack {
                    if batches.indices.contains(selected) { review(batches[selected]) }
                }.tint(Color.cinnabar)
            }
    }
}
