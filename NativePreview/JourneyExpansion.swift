import SwiftUI

struct JourneyTemplate: Codable, Identifiable {
    var id=UUID()
    var title:String
    var messages:[[String:String]]

    static func read(_ url:URL) throws -> JourneyTemplate {
        let access=url.startAccessingSecurityScopedResource()
        defer {if access {url.stopAccessingSecurityScopedResource()}}
        let ext=url.pathExtension.lowercased()
        guard ["txt","json","zip"].contains(ext) else {throw ModelProblem("扩写预设支持 TXT、预设 JSON 或包含一个预设的 ZIP。")}
        let batches=try DocumentImport.read(url)
        let usable=batches.filter{$0.kind=="预设" || (ext=="txt" && $0.kind=="世界")}
        guard usable.count==1,let first=usable.first else {throw ModelProblem("请导入一个独立的扩写预设，或使用纯文本说明。")}
        let messages=first.items.filter{$0.active && !$0.body.isEmpty}.map{ item -> [String:String] in
            let role=item.role=="用户" ? "user" : (item.role=="助手" ? "assistant":"system")
            return ["role":role,"content":item.body]
        }
        guard !messages.isEmpty else {throw ModelProblem("扩写预设中没有启用的内容。")}
        return JourneyTemplate(title:url.deletingPathExtension().lastPathComponent,messages:messages)
    }
    func rendered(name:String,place:String,text:String,player:String)->[[String:String]] {
        var result=messages.map { row -> [String:String] in
            var value=row["content"] ?? ""
            for (token,field) in [("{{world}}",name),("{{place}}",place),("{{user}}",player),("{{worldview}}",text),("{{input}}",text)] {
                value=value.replacingOccurrences(of:token,with:field)
            }
            return ["role":row["role"] ?? "system","content":value]
        }
        result.append(["role":"user","content":"世界名：\(name)\n起始地点：\(place)\n原设定：\n\(text)\n保留原设定。仅返回要追加的世界观，分段写，不复述原文。"])
        return result
    }
}

@MainActor final class JourneyWriter: ObservableObject {
    @Published var useExpansion=false
    @Published var chosen:UUID?
    @Published var selectedModel:UUID?
    @Published var preview=""
    @Published var adopted=false
    @Published var asLore=false
    @Published var problem=""
    @Published var loading=false
    @Published var importing=false
    @Published private(set) var templates=[JourneyTemplate]()
    private var work:Task<Void,Never>?
    private var token=UUID()
    private var readFailed=false
    private let file=URL.applicationSupportDirectory.appendingPathComponent("JourneyTemplates-v1.json")
    init(){
        if FileManager.default.fileExists(atPath:file.path) {
            do {templates=try JSONDecoder().decode([JourneyTemplate].self,from:Data(contentsOf:file))}
            catch {readFailed=true;problem="未能读取扩写预设，原文件已保留。"}
        }
    }
    func stop(clear:Bool=true) {
        token=UUID()
        work?.cancel()
        work=nil
        loading=false
        if clear {preview="";adopted=false;problem=""}
    }
    private func save(_ next:[JourneyTemplate]) throws {
        guard !readFailed else {throw ModelProblem("原预设无法读取，请解锁设备后重新打开。")}
        try FileManager.default.createDirectory(at:file.deletingLastPathComponent(),withIntermediateDirectories:true)
        try JSONEncoder().encode(next).write(to:file,options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication])
        templates=next
    }
    func load(_ url:URL) {
        stop()
        importing=true
        Task {
            defer { importing=false }
            do {
                let item=try await Task.detached(priority:.userInitiated) {try JourneyTemplate.read(url)}.value
                if let existing=templates.first(where:{$0.title==item.title && $0.messages==item.messages}) {
                    chosen=existing.id
                } else {
                    try save(templates+[item])
                    chosen=item.id
                }
            } catch {problem=error.localizedDescription}
        }
    }
    func remove() {
        guard let chosen else {return}
        do {
            stop()
            try save(templates.filter{$0.id != chosen})
            self.chosen=nil
        } catch {problem=error.localizedDescription}
    }

    func start(name:String,place:String,category:String,source:String,player:String) {
        guard useExpansion,!loading,!importing else {return}
        stop()
        let seed=source.trimmingCharacters(in:.whitespacesAndNewlines)
        guard !seed.isEmpty else {problem="请先写下一段原设定。";return}
        let hub=ModelHub.shared
        guard hub.enabled, let link=hub.settings.links.first(where:{$0.id==(selectedModel ?? hub.settings.primary)}) else {
            problem="请先在「我的 → 模型与接口」配置并开启在线模型，或关闭扩写直接保存。";return
        }
        let selected=templates.first(where:{$0.id==chosen})
        guard chosen==nil || selected != nil else {problem="所选扩写预设已移除。";return}
        let style="你是小说世界设定编辑。为\(category)世界补全地域、势力、规则和一处潜在冲突，给出可直接使用的正文。遵守用户给出的事实，不替主角决定行动。"
        let template=selected ?? JourneyTemplate(title:"内置",messages:[["role":"system","content":style]])
        let input=template.rendered(name:name,place:place,text:seed,player:player)
        do {
            let secret=try hub.secret(link,typed:"",forget:false)
            var request=try link.baseRequest(secret:secret)
            request.setValue("application/json",forHTTPHeaderField:"Content-Type")
            request.setValue("application/json",forHTTPHeaderField:"Accept")
            request.httpBody=try JSONSerialization.data(withJSONObject:["model":link.model,"stream":false,"messages":input] as [String:Any])
            let id=token
            loading=true
            work=Task { @MainActor [weak self] in
                do {
                    var response=""
                    try await RoleTransport.send(request,streaming:false) { response += $0 }
                    try Task.checkCancellation()
                    guard let self,self.token==id else {return}
                    let clean=response.trimmingCharacters(in:.whitespacesAndNewlines)
                    guard !clean.isEmpty else {throw ModelProblem("没有收到扩写正文。")}
                    self.preview=clean
                    self.loading=false
                    self.work=nil
                } catch {
                    guard let self,self.token==id else {return}
                    self.loading=false
                    self.work=nil
                    self.problem=error.localizedDescription
                }
            }
        } catch {problem=error.localizedDescription}
    }
}

struct JourneyExpansion: View {
    @ObservedObject var writer:JourneyWriter
    @ObservedObject private var hub=ModelHub.shared
    let begin:()->Void
    @State private var picker=false
    @State private var deleting=false
    init(writer:JourneyWriter,begin:@escaping ()->Void) {
        self.writer=writer
        self.begin=begin
    }
    var body: some View {
        Section {
            Toggle("自动扩写世界观",isOn:$writer.useExpansion)
            if writer.useExpansion {
                Picker("扩写接口",selection:$writer.selectedModel) {
                    Text("默认接口").tag(nil as UUID?)
                    ForEach(hub.settings.links){link in Text(link.label).tag(Optional(link.id))}
                }
                Picker("扩写预设",selection:$writer.chosen) {
                    Text("内置 · 世界构建").tag(nil as UUID?)
                    ForEach(writer.templates){item in Text(item.title).tag(Optional(item.id))}
                }
                Button{ picker=true }label:{
                    Label(writer.importing ? "正在读取…":"导入专属扩写预设",systemImage:"square.and.arrow.down")
                }.disabled(writer.loading || writer.importing)
                if let current=writer.templates.first(where:{$0.id==writer.chosen}) {
                    DisclosureGroup("查看预设 · \(current.messages.count) 条") {
                        ForEach(current.messages.indices,id:\.self) { n in
                            Text(current.messages[n]["content"] ?? "").font(.footnote).lineLimit(9)
                        }
                        Button("删除此扩写预设",role:.destructive){deleting=true}
                    }
                }
                if writer.loading {
                    HStack {
                        ProgressView().padding(.trailing,6)
                        Text("正在扩写…")
                        Spacer()
                        Button("停止"){writer.stop()}.buttonStyle(.borderless)
                    }
                } else {
                    Button(writer.preview.isEmpty ? "生成扩写预览":"重新扩写",action:begin)
                        .disabled(writer.importing || !hub.enabled)
                }
                if !writer.problem.isEmpty {Text(writer.problem).foregroundStyle(Color.cinnabar).font(.footnote)}
            }
        } footer: {
            if writer.useExpansion {
                Text(hub.enabled ? "原设定编辑完成后自动调用所选模型一次，可能产生费用。专属预设支持 TXT 或 JSON，变量可用 {{world}}、{{place}}、{{worldview}} 和 {{user}}。只在采纳后保存。":"请先在「我的 → 模型与接口」开启在线模型。关闭扩写可直接保存原文。")
            }
        }
        .sheet(isPresented:$picker) {
            SpringDocumentPicker { url in
                picker=false
                if let url {writer.load(url)}
            }
        }
        .alert("删除此扩写预设？",isPresented:$deleting) {
            Button("取消",role:.cancel){}
            Button("删除",role:.destructive){writer.remove()}
        } message: {Text("只删除春庭内的扩写预设，保留外部原文件。")}
        .onChange(of:writer.useExpansion){_,_ in writer.stop()}
        .onChange(of:writer.selectedModel){_,_ in writer.stop()}
        .onChange(of:writer.chosen){_,_ in writer.stop()}
        if writer.useExpansion && !writer.preview.isEmpty {
            Section {
                TextField("扩写结果",text:$writer.preview,axis:.vertical).lineLimit(5...14)
                Toggle("采纳这段扩写",isOn:$writer.adopted)
                if writer.adopted {Toggle("作为常驻世界书条目保存",isOn:$writer.asLore)}
            } header:{Text("追加内容 · 可修改")} footer:{
                Text(writer.adopted ? (writer.asLore ? "原设定不变，新增世界书仅在这个世界生效。":"原设定保留，扩写内容追加到文末。"):"尚未采纳，保存时仅保留原设定。")
            }
        }
    }
}

