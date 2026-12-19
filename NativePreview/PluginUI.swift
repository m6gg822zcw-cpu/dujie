import SwiftUI

private let pluginGreen = Color(red: 0.19, green: 0.49, blue: 0.43)

private struct PluginHeading: View {
    let package: PluginPackage
    var body: some View {
        HStack(spacing: 13) {
            Image(systemName: "puzzlepiece.extension.fill")
                .font(.title3).foregroundStyle(pluginGreen)
                .frame(width: 42, height: 42)
                .background(pluginGreen.opacity(0.1), in: RoundedRectangle(cornerRadius: 12))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(package.name).font(.headline).lineLimit(2)
                Text([package.version, package.author].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.footnote).foregroundStyle(.secondary).lineLimit(2)
            }
        }.padding(.vertical, 5)
    }
}

struct PluginListSection: View {
    @EnvironmentObject private var app: Studio
    @ObservedObject private var vault = PluginVault.shared
    var body: some View {
        Section {
            Button { app.open(.imports) } label: {
                Label("导入 Tavo 插件", systemImage: "square.and.arrow.down")
            }
            if !vault.error.isEmpty {
                Text(vault.error).font(.footnote).foregroundStyle(Color.cinnabar)
            }
            ForEach(vault.packages, id: \.id) { package in
                NavigationLink {
                    PluginDetail(id: package.id)
                } label: {
                    PluginHeading(package: package)
                    Spacer(minLength: 6)
                    Text(vault.isEnabled(package.id) ? "已启用" : "已停用")
                        .font(.footnote).foregroundStyle(vault.isEnabled(package.id) ? pluginGreen : Color.secondary)
                        .fixedSize(horizontal: true, vertical: false)
                }
            }
        } header: {
            Text("本机插件")
        } footer: {
            Text("可选择 .tpg 或包含 manifest.json 的 ZIP。安装后，点插件名称设置权限并启用。")
        }
        .task { await vault.load() }
    }
}

private struct PluginPermission: View {
    let key: String
    static func available(_ key: String) -> Bool {
        ["message", "chat", "character", "variable", "file","network","generate","preset","input","lorebook","regex"].contains(key)
    }
    private var title: String {
        switch key {
        case "message": return "聊天消息"
        case "chat": return "会话信息"
        case "character": return "角色与用户资料"
        case "variable": return "插件变量"
        case "file": return "插件文件"
        case "network": return "访问网络"
        case "generate": return "调用模型"
        case "input": return "聊天输入框"
        case "lorebook": return "世界书"
        case "preset": return "模型预设"
        case "regex": return "正则脚本"
        case "tts": return "语音合成"
        default: return key
        }
    }
    private var detail: String {
        switch key {
        case "message": return "读取近期消息和选中的原文，写回须另行授权"
        case "generate": return "可调用已配置的文本接口，可能产生费用"
        case "network": return "只允许下方指定的 HTTPS 主机"
        case "input": return "读取并处理发出的内容"
        case "preset": return "允许读取、增加预设并切换当前聊天预设"
        case "lorebook": return "读取当前世界启用的条目"
        case "regex": return "读取当前世界启用的脚本"
        case "chat": return "读取当前会话信息"
        case "character": return "读取角色资料和你的身份设定"
        case "variable": return "读写此插件自己的变量"
        case "file": return "仅限此插件的虚拟文件"
        default: return "当前版本未接入 · \(key)"
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
            Text(detail).font(.footnote).foregroundStyle(.secondary)
        }.padding(.vertical, 3)
    }
}

private struct PluginResources: View {
    let package: PluginPackage
    var body: some View {
        Section("插件资源") {
            LabeledContent("标识", value: package.id).textSelection(.enabled)
            LabeledContent("清单格式", value: "Tavo v\(package.spec)")
            LabeledContent("入口脚本", value: "\(package.entries.count) 个")
            LabeledContent("前端片段", value: "\(package.fragments.count) 个")
            DisclosureGroup("包内文件 · \(package.files.count) 个") {
                ForEach(package.files.keys.sorted(), id: \.self) { path in
                    Text(path).font(.footnote.monospaced()).lineLimit(3).truncationMode(.middle)
                }
            }
        }
    }
}

struct PluginInstallReview: View {
    let package: PluginPackage
    @ObservedObject private var vault = PluginVault.shared
    var body: some View {
        Section {
            PluginHeading(package: package)
            if let old = vault.packages.first(where: { $0.id == package.id }) {
                Label("将替换「\(old.name)」\(old.version)，保留旧版设置和文件，新版需重新授权。请核对来源。",
                      systemImage: "exclamationmark.triangle.fill")
                    .font(.subheadline.weight(.medium)).foregroundStyle(Color.cinnabar)
            }
            if !package.summary.isEmpty { Text(package.summary).font(.subheadline).lineLimit(6) }
        } footer: {
            Text("安装后默认停用，所有权限默认关闭。请只运行来源可信的插件。")
        }.task { await vault.load() }
        Section("申请的权限") {
            if package.permissions.isEmpty { Text("未申请额外权限").foregroundStyle(.secondary) }
            ForEach(package.permissions, id: \.self) { key in PluginPermission(key: key) }
        }
        PluginResources(package: package)
    }
}

struct PluginDetail: View {
    let id: String
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var app: Studio
    @ObservedObject private var vault = PluginVault.shared
    @State private var launch: PluginLaunch?
    @State private var confirming = false
    @State private var problem = ""

    private func change(_ update: () throws -> Void) {
        do { try update() }
        catch { problem = error.localizedDescription }
    }

    private func actions(_ package: PluginPackage) -> [PluginAction] {
        let ordered = package.actions.filter { $0.kind == "sidebar" } + package.actions.filter { $0.kind != "sidebar" }
        var seen = Set<String>()
        return ordered.filter { seen.insert($0.id).inserted }
    }

    private func open(_ package: PluginPackage, action: PluginAction?) -> some View {
        Button {
            guard vault.isEnabled(id) else { return }
            launch = PluginLaunch(package: package, action: action, key: nil)
        } label: {
            Label(action?.label ?? "打开插件", systemImage: "arrow.up.forward.app").lineLimit(3)
        }.disabled(!vault.isEnabled(id))
    }

    private func controls(_ package: PluginPackage) -> some View {
        let entries = actions(package)
        return Section {
            PluginHeading(package: package)
            if !package.summary.isEmpty { Text(package.summary).font(.subheadline).lineLimit(6) }
            Toggle("启用插件", isOn: Binding(get: { vault.isEnabled(id) }, set: { on in
                change { try vault.enable(id, on) }
            }))
            if !package.schema.isEmpty {
                NavigationLink("插件配置") {
                    PluginSettings(package: package, revision: vault.revision(id))
                }
            }
            if entries.isEmpty { open(package, action: nil) }
            ForEach(entries) { entry in open(package, action: entry) }
        } footer: {
            Text(vault.isEnabled(id) ? "从这里打开时不关联聊天。需要读取会话的功能，请在聊天里打开。" : "启用后可打开插件。仅向你信任的插件授权。")
        }
    }

    private func permissions(_ package: PluginPackage) -> some View {
        Section {
            ForEach(package.permissions, id: \.self) { key in
                let available = PluginPermission.available(key)
                Toggle(isOn: Binding(get: { available && vault.grants(id).contains(key) }, set: { on in
                    change { try vault.allow(id, permission: key, granted: on) }
                })) { PluginPermission(key: key) }.disabled(!available)
            }
        } header: { Text("插件权限") }
          footer: { Text("授权保存在本机，可随时关闭。灰色权限暂不可用，依赖这些权限的功能可能无法使用。") }
    }

    var body: some View {
        Form {
            if let package = vault.packages.first(where: { $0.id == id }) {
                if package.raw.isEmpty {
                    ProgressView("校验插件…")
                } else {
                    controls(package)
                }
                if !package.permissions.isEmpty { permissions(package) }
                PluginCapabilities(id:id)
                if !package.raw.isEmpty {PluginResources(package: package)}
                Section {
                    Button("卸载插件", role: .destructive) { confirming = true }
                }
            } else {
                Text("未找到此插件").foregroundStyle(.secondary)
            }
        }
        .scrollContentBackground(.hidden).background(Color.paper)
        .navigationTitle("插件详情").navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar).toolbar(.hidden, for: .tabBar)
        .task(id:id) {
            await vault.load()
            do {try await vault.hydrate(id)} catch {problem=error.localizedDescription}
        }
        .fullScreenCover(item: $launch) { item in
            PluginWindow(launch: item).environmentObject(app)
        }
        .confirmationDialog("卸载将清除插件的配置、授权和全部本地数据。", isPresented: $confirming, titleVisibility: .visible) {
            Button("卸载并清除数据", role: .destructive) {
                change { try vault.remove(id); dismiss(); app.notice("插件已卸载") }
            }
        }
        .alert("未能完成操作", isPresented: Binding(get: { !problem.isEmpty }, set: { if !$0 { problem = "" } })) {
            Button("知道了", role: .cancel) {}
        } message: { Text(problem) }
    }
}

// Draft edits stay in memory until the user taps Save. Keep option values in
// their original JSON types, including numeric and boolean select options.
private struct PluginSettings: View {
    let package: PluginPackage
    let revision: UUID?
    @Environment(\.dismiss) private var dismiss
    @State private var draft = [String:Any]()
    @State private var typed = [String:String]()
    @State private var ready = false
    @State private var problem = ""

    private func save() {
        let vault = PluginVault.shared
        do {
            guard let revision, revision == vault.revision(package.id) else {
                throw ModelProblem("插件已更换，请返回详情重新配置。")
            }
            var result = draft
            for field in package.schema {
                guard let key = field["key"] as? String, let text = typed[key] else { continue }
                let label = field["label"] as? String ?? key
                if (field["type"] as? String)?.lowercased() == "list" {
                    guard let list = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [Any] else {
                        throw ModelProblem("「\(label)」需要填写 JSON 数组。")
                    }
                    result[key] = list
                } else {
                    guard let number = Double(text), number.isFinite else {
                        throw ModelProblem("请在「\(label)」填写有效数字。")
                    }
                    result[key] = number
                }
            }
            try vault.set(package.id, key: "settings", value: result)
            dismiss()
        } catch { problem = error.localizedDescription }
    }

    private func select(_ key: String, label: String, options: [[String:Any]]) -> some View {
        let selection = Binding<Int>(get: {
            guard let current = draft[key] as? NSObject else { return -1 }
            return options.firstIndex { current.isEqual($0["value"]) } ?? -1
        }, set: { index in
            if options.indices.contains(index) { draft[key] = options[index]["value"] }
        })
        return Picker(label, selection: selection) {
            if selection.wrappedValue < 0 { Text("请选择").tag(-1) }
            ForEach(options.indices, id: \.self) { i in
                Text(options[i]["label"] as? String ?? String(describing: options[i]["value"] ?? "")).tag(i)
            }
        }
    }

    private func initialText(_ key: String, list: Bool) -> String {
        if !list { return (draft[key] as? NSNumber)?.stringValue ?? "" }
        if let value = draft[key] as? [Any],
           let bytes = try? JSONSerialization.data(withJSONObject: value, options: [.prettyPrinted]) {
            return String(decoding: bytes, as: UTF8.self)
        }
        return "[]"
    }

    @ViewBuilder private func control(_ field: [String:Any], key: String, type: String) -> some View {
        let label = field["label"] as? String ?? key
        let hint = field["placeholder"] as? String ?? "输入内容"
        let text = Binding<String>(get: { draft[key] as? String ?? "" }, set: { draft[key] = $0 })
        switch type {
        case "switch", "boolean", "bool", "toggle":
            Toggle(label, isOn: Binding(get: { draft[key] as? Bool ?? false }, set: { draft[key] = $0 }))
        case "select", "picker":
            select(key, label: label, options: field["options"] as? [[String:Any]] ?? [])
        case "list", "number", "integer":
            Text(label)
            TextField(type == "list" ? "JSON 数组" : "输入数字", text: Binding(get: {
                typed[key] ?? initialText(key, list: type == "list")
            }, set: { typed[key] = $0 }), axis: .vertical)
                .lineLimit(1...8).autocorrectionDisabled().textInputAutocapitalization(.never)
        case "password", "secret":
            Text(label)
            SecureField(hint, text: text).textInputAutocapitalization(.never).autocorrectionDisabled()
        case "text", "string", "textarea", "url", "":
            Text(label)
            TextField(hint, text: text, axis: .vertical).lineLimit(1...8)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
        default:
            LabeledContent(label, value: "暂不支持此项")
        }
    }

    @ViewBuilder private func fieldView(_ field: [String:Any]) -> some View {
        let type = (field["type"] as? String ?? "").lowercased()
        if let key = field["key"] as? String {
            VStack(alignment: .leading, spacing: 6) {
                control(field, key: key, type: type)
                if let hint = field["description"] as? String, !hint.isEmpty {
                    Text(hint).font(.footnote).foregroundStyle(.secondary)
                }
            }.padding(.vertical, 4)
        } else if type == "header", let title = field["label"] as? String {
            Text(title).font(.headline).foregroundStyle(pluginGreen)
        } else if let info = field["text"] as? String {
            Text(info).font(.footnote).foregroundStyle(.secondary)
        }
    }

    var body: some View {
        Form {
            Section {
                ForEach(package.schema.indices, id: \.self) { index in
                    fieldView(package.schema[index])
                }
            } footer: { Text("配置会保存在本机，可由此插件读取。请勿填写个人密码或接口密钥。") }
        }.scrollContentBackground(.hidden).background(Color.paper)
        .navigationTitle("插件配置").navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .onAppear {
            guard !ready else { return }
            draft = PluginVault.shared.values(package.id, key: "settings")
            ready = true
        }
        .toolbar {
            ToolbarItem(placement: .confirmationAction) { Button("保存") { save() }.disabled(!ready) }
        }
        .alert("未能保存配置", isPresented: Binding(get: { !problem.isEmpty }, set: { if !$0 { problem = "" } })) {
            Button("知道了", role: .cancel) {}
        } message: { Text(problem) }
    }
}

private struct PluginCapabilities:View {
    let id:String
    @ObservedObject private var vault=PluginVault.shared
    @ObservedObject private var hub=ModelHub.shared
    @State private var domains=""
    @State private var problem=""
    private func save(_ key:String,_ value:String) {
        do {try vault.control(id,key,value);problem=""} catch {problem=error.localizedDescription}
    }
    private func flag(_ key:String)->Binding<Bool> {
        Binding(get:{vault.control(id,key)=="yes"},set:{save(key,$0 ? "yes":"")})
    }
    var body:some View {
        Section {
            Toggle("随会话运行入口脚本",isOn:flag("events"))
            if vault.grants(id).contains("message") {
                Toggle("消息下方显示插件内容",isOn:flag("inline"))
                Toggle("允许修改角色消息",isOn:flag("write"))
            }
            if vault.grants(id).contains("network") {
                TextField("允许的域名，如 api.example.org",text:$domains,axis:.vertical)
                    .autocorrectionDisabled().textInputAutocapitalization(.never)
                Button("保存联网范围"){save("domains",domains)}
            }
            if vault.grants(id).contains("generate") && vault.grants(id).contains("file") {
                Picker("图片生成接口",selection:Binding(get:{vault.control(id,"image")},set:{save("image",$0)})) {
                    Text("不允许").tag("")
                    ForEach(hub.settings.links){ link in Text(link.label).tag(link.id.uuidString) }
                }
                Text("使用已保存的图片模型和 /images/generations 路径，返回 base64 图片。调用可能产生费用。")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            if !problem.isEmpty {Text(problem).foregroundStyle(Color.cinnabar)}
        } header: {Text("运行与回写")} footer:{
            Text("自动运行会在发送及生成结束时执行插件。联网域名用逗号隔开，只匹配完全相同的 HTTPS 主机。请核对服务费用与数据范围。")
        }.onAppear {domains=vault.control(id,"domains")}
    }
}
