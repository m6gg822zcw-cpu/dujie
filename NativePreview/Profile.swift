import SwiftUI
import UIKit
import UniformTypeIdentifiers

// Ephemeral sample settings. This preview never accesses a keychain or makes requests.
private struct SampleConnection {
    var label: String
    var model: String
    var format: String
}

private struct LocalExtension {
    var detail: String
    var symbol: String
    var rights: [String]
    var grants: [Int]
    var automatic = true
}

private final class ProfileSession: ObservableObject {
    static let shared = ProfileSession()
    @Published var links: [SampleConnection] = [
        .init(label: "主模型", model: "DeepSeek Chat", format: "OpenAI"),
        .init(label: "副模型", model: "Gemini Flash", format: "Gemini"),
        .init(label: "备用模型", model: "Claude Sonnet", format: "Claude")
    ]
    @Published var roleLinks = [Int: Int]()
    @Published var narratorLink = 0
    @Published var extensions: [LocalExtension] = [
        .init(detail: "为当前回复绘制插画", symbol: "paintbrush.pointed.fill", rights: ["读取所选消息", "访问绘图服务", "写入图库"], grants: [1,0,0]),
        .init(detail: "在对话中记录旅途见闻", symbol: "book.closed.fill", rights: ["读取对话", "写入笔记"], grants: [1,1]),
        .init(detail: "整理旧对话，提取关键记忆", symbol: "brain.head.profile", rights: ["读取对话", "更新世界书"], grants: [0,0])
    ]
    @Published var temperature: Double = 0.8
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
                row(.connections, "模型与接口", "network", indigoLeaf, app.multi ? "分角色" : "共用模型")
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
              footer: { Text("这份设定会保留在本次预览中。") }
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
    @ObservedObject private var data = ProfileSession.shared
    @State private var selected: SelectionIndex?
    @State private var preview = false
    private func selector(_ name: String, _ binding: Binding<Int>) -> some View {
        Picker(name, selection: binding) {
            ForEach(data.links.indices, id: \.self) { n in
                Text(data.links[n].label).tag(n)
            }
        }
    }
    private func channel(_ i: Int) -> some View {
        let channelID = Binding<Int>(get: { data.roleLinks[i] ?? i % data.links.count }, set: { data.roleLinks[i] = $0 })
        return HStack(spacing: 10) {
            Portrait(index: i, size: 34)
            selector(app.cast[i].name, channelID)
        }
    }
    private func modelRow(_ i: Int) -> some View {
        let item = data.links[i]
        return Button {
            selected = SelectionIndex(id: i)
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "cpu").foregroundStyle(indigoLeaf)
                VStack(alignment: .leading, spacing: 3) {
                    Text(item.label)
                    Text(item.model).font(.subheadline).foregroundStyle(.secondary)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.footnote).foregroundStyle(.tertiary)
            }.padding(.vertical, 3).contentShape(Rectangle())
        }.buttonStyle(.plain)
    }
    var body: some View {
        Form {
            Section {
                Picker("分配方式", selection: $app.multi) {
                    Text("共用模型").tag(false)
                    Text("分角色").tag(true)
                }.pickerStyle(.segmented)
                if app.multi {
                    ForEach(app.cast.indices, id: \.self) { i in channel(i) }
                    selector("旁白", $data.narratorLink)
                } else {
                    selector("所有角色", $data.narratorLink)
                }
            } footer: {
                Text(app.multi ? "每位角色可以使用不同的接口。" : "同一个接口负责所有角色的对白和旁白。")
            }
            Section {
                ForEach(data.links.indices, id: \.self) { i in modelRow(i) }
                Button {
                    let n = data.links.count + 1
                    data.links.append(SampleConnection(label: "接口 \(n)", model: "DeepSeek Chat", format: "OpenAI"))
                    selected = SelectionIndex(id: n - 1)
                } label: { Label("添加演示接口", systemImage: "plus") }
            } header: { Text("接口") } footer: { Text("仅演示模型分配，不读取密钥或调用网络。") }
            Section {
                Toggle("流式输出", isOn: $app.streaming)
                LabeledContent("温度", value: String(format: "%.1f", data.temperature))
                Slider(value: $data.temperature, in: 0...2, step: 0.1)
                Button("查看请求预览") { preview = true }
            }
        }.settingsPage("模型与接口")
        .sheet(item: $selected) { selection in
            NavigationStack { LinkEditor(link: $data.links[selection.id]) }
                .presentationDetents([.medium,.large])
        }
        .sheet(isPresented: $preview) {
            NavigationStack { RequestPreview() }
                .presentationDetents([.medium,.large])
        }
    }
}

private struct LinkEditor: View {
    @Binding var link: SampleConnection
    @Environment(\.dismiss) var dismiss
    private let ids = ["DeepSeek Chat","Gemini Flash","Claude Sonnet","GPT-4o"]
    var body: some View {
        Form {
            TextField("接口名称", text: $link.label)
            Picker("请求格式", selection: $link.format) {
                ForEach(["OpenAI","Gemini","Claude"], id: \.self) { Text($0).tag($0) }
            }
            Picker("模型", selection: $link.model) {
                ForEach(ids, id: \.self) { Text($0).tag($0) }
            }
        }.settingsPage("编辑演示接口")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
    }
}

private struct RequestPreview: View {
    @EnvironmentObject var app: Studio
    @Environment(\.dismiss) var dismiss
    @ObservedObject private var data = ProfileSession.shared
    @State private var actor = 0
    private var request: String {
        guard app.cast.indices.contains(actor) else { return "" }
        let n = app.multi ? (data.roleLinks[actor] ?? actor % data.links.count) : data.narratorLink
        let p = data.links[n]
        let payload: [String: Any] = [
            "model": p.model, "stream": app.streaming, "temperature": data.temperature,
            "messages": [["role":"system","content":"你是\(app.cast[actor].name)，预设为\(app.currentPreset)。"],["role":"user","content":"什么动静？"]]
        ]
        guard let bytes = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys]) else { return "" }
        return String(decoding: bytes, as: UTF8.self)
    }
    var body: some View {
        Form {
            Picker("角色", selection: $actor) {
                ForEach(app.cast.indices, id: \.self) { i in Text(app.cast[i].name).tag(i) }
            }
            Section {
                Text(request).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
            } footer: { Text("演示消息使用统一格式，未向接口发送请求。") }
        }.settingsPage("请求预览")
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
                Text("点插件名称管理权限。演示插件只改变当前预览中的设置。")
            }
            Section {
                Button {
                    app.open(.imports)
                } label: { Label("导入 Tavo 插件", systemImage: "square.and.arrow.down") }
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
            app.talk(world: n, person: w.members.first ?? 0)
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
            .confirmationDialog("移除此份演示存档？", isPresented: $confirm, titleVisibility: .visible) {
                Button("移除", role: .destructive) {
                    if app.saves.indices.contains(removeIndex) { app.saves.remove(at: removeIndex) }
                }
            }
    }
}

private struct AboutPanel: View {
    var body: some View {
        List {
            Section {
                VStack(spacing: 12) {
                    art("spring").resizable().scaledToFill()
                        .frame(width: 110, height: 110)
                        .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
                        .shadow(color: Color.cinnabar.opacity(0.12), radius: 12, y: 5)
                    Text("软饭馆").font(.system(size: 28, weight: .bold, design: .serif))
                    Text("春庭 · 原生交互预览").font(.subheadline).foregroundStyle(.secondary)
                }.frame(maxWidth: .infinity).padding(.vertical, 16)
            }.listRowBackground(Color.clear)
            Section {
                LabeledContent("界面", value: "SwiftUI")
                LabeledContent("体验模式", value: "本地试演")
            } footer: {
                Text("本次预览使用独立的演示数据，不会修改正式版的角色、会话或存档。退出后演示进度可能重置。")
            }
        }.settingsPage("关于软饭馆")
    }
}

private struct ImportPanel: View {
    @EnvironmentObject var app: Studio
    @ObservedObject private var data = ProfileSession.shared
    @State private var pickFile = false
    @State private var fileName = ""
    @State private var kind = 0
    @State private var selectedName = ""
    @State private var showSheet = false
    @State private var error = ""
    private let kinds = ["角色卡", "世界", "世界书", "预设", "正则脚本", "Tavo 插件"]
    private let names = ["白芷", "江南烟雨", "山海拾遗", "灯下闲谈", "折叠注解", "听风铃"]
    private let icons = ["person.crop.circle", "mountain.2", "book", "slider.horizontal.3", "chevron.left.forwardslash.chevron.right", "puzzlepiece.extension"]
    private let exts = ["PNG", "JSON", "JSON", "JSON", "JSON", "TPG"]
    private let roleBio = "隐居竹林的药师，随身带着一卷没有落款的古老药方。"
    private let intro = "雨落长街，桥下泊着一艘旧船。船头的人递给你一封迟到了十年的信。"
    private func select(_ i: Int) {
        kind = i
        fileName = names[i] + "." + exts[i].lowercased()
        selectedName = names[i]
        showSheet = true
    }
    private func choose(_ url: URL) {
        let ext = url.pathExtension.lowercased()
        guard ["png","json","txt","zip","thm","tpg","tavo","js"].contains(ext) else {
            error = "请选择角色卡、世界书、预设或插件文件。"
            return
        }
        fileName = url.lastPathComponent
        selectedName = url.deletingPathExtension().lastPathComponent
        kind = ext == "tpg" ? 5 : ext == "js" ? 4 : ext == "txt" ? 1 : 0
        showSheet = true
    }
    private func importDemo() {
        let title = selectedName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return }
        switch kind {
        case 0:
            app.cast.append(Person(name: title, title: "竹林药师", bio: roleBio, art: "cast3"))
        case 1:
            app.worlds.append(World(name: title, category: "江湖奇遇", place: "临河长街", blurb: intro, art: "scene3", members: [0,1], scene: 1))
        case 3:
            app.currentPreset = title
        default: break
        }
        data.loadedSamples.insert(fileName)
        showSheet = false
        app.notice(kind == 0 || kind == 1 ? "示例已加入典藏" : kind == 3 ? "已切换演示预设" : "已加入预览清单")
    }
    @ViewBuilder private var thumbnail: some View {
        if kind == 0 {
            Portrait(index: 3, size: 60)
        } else if kind == 1 {
            art("scene3").resizable().scaledToFill().frame(width: 82, height: 60).clipShape(RoundedRectangle(cornerRadius: 10))
        } else {
            Image(systemName: icons[kind]).font(.title).foregroundStyle(Color.cinnabar).frame(width: 52)
        }
    }
    private var review: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 15) {
                        thumbnail
                        Text(fileName).font(.headline).lineLimit(2).truncationMode(.middle)
                    }.padding(.vertical, 5)
                    Picker("类型", selection: $kind) {
                        ForEach(kinds.indices, id: \.self) { n in Text(kinds[n]).tag(n) }
                    }
                    TextField("名称", text: $selectedName)
                    if kind <= 1 {
                        Text(kind == 0 ? roleBio : intro).font(.subheadline).foregroundStyle(.secondary)
                    }
                } footer: {
                    Text("只预览文件名与示例数据，不读取文件内容，不执行脚本。")
                }
                Button {
                    importDemo()
                } label: {
                    Text(kind <= 1 ? "加入示例到典藏" : (kind == 3 ? "设为演示预设" : "加入预览清单"))
                        .frame(maxWidth: .infinity).font(.headline)
                }.disabled(selectedName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }.settingsPage("导入预览")
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("取消") { showSheet = false } } }
        }.presentationDetents([.medium,.large]).presentationDragIndicator(.visible)
    }
    private func sampleRow(_ i: Int) -> some View {
        Button {
            select(i)
        } label: {
            HStack {
                ProfileLabel(title: kinds[i], symbol: icons[i], color: [Color.cinnabar,herb,indigoLeaf][i % 3])
                Spacer()
                Text(names[i]).foregroundStyle(.secondary).font(.subheadline)
                Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
            }.contentShape(Rectangle())
        }.buttonStyle(.plain)
    }
    var body: some View {
        List {
            Section {
                Button {
                    pickFile = true
                } label: {
                    Label("从「文件」选择", systemImage: "folder").padding(.vertical, 5)
                }
                if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(Color.cinnabar) }
            } footer: { Text("预览版只使用你选中的文件名。也可以点下方的示例体验导入流程。") }
            Section("示例资料") {
                ForEach(kinds.indices, id: \.self) { i in sampleRow(i) }
            }
            if !data.loadedSamples.isEmpty {
                Section("预览清单") {
                    ForEach(data.loadedSamples.sorted(), id: \.self) { name in
                        Label(name, systemImage: "checkmark.circle").foregroundStyle(herb)
                    }
                }
            }
        }.settingsPage("导入资料")
            .fileImporter(isPresented: $pickFile, allowedContentTypes: [.item]) { result in
                error = ""
                switch result {
                case let .success(url): choose(url)
                case .failure: error = "未能选取文件，可换用示例预览。"
                }
            }
            .sheet(isPresented: $showSheet) { review }
    }
}
