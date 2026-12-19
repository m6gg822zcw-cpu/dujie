import SwiftUI
import UniformTypeIdentifiers

struct ChatStoragePanel:View {
    @EnvironmentObject private var app:Studio
    @ObservedObject private var archive=ChatArchive.shared
    @State private var choosing=false
    @State private var waiting=false
    @State private var issue=""
    @State private var exported:URL?
    @State private var pending:ChatPackage?
    @State private var removing:SavedChat?
    @State private var search=""

    private func title(_ item:SavedChat)->String {
        let key=item.key
        if let title=JourneyBook.shared.plan(key)?.title,!title.isEmpty {return title}
        guard app.worlds.indices.contains(key.world),app.cast.indices.contains(key.person) else {return "待找回的旅途"}
        return app.worlds[key.world].name+" · "+app.cast[key.person].name
    }
    private var entries:[SavedChat] {
        if search.isEmpty {return archive.savedChats}
        return archive.savedChats.filter{title($0).localizedCaseInsensitiveContains(search) || $0.preview.localizedCaseInsensitiveContains(search)}
    }
    private func perform(_ action:@escaping @MainActor ()async throws->Void) {
        guard !waiting else {return}
        waiting=true
        Task { @MainActor in
            defer {waiting=false}
            do {try await action()}
            catch {issue=error.localizedDescription}
        }
    }
    private func removeExport() {
        if let exported {try? FileManager.default.removeItem(at:exported)}
        exported=nil
    }
    private func row(_ item:SavedChat)->some View {
        HStack(spacing:12) {
            Button {
                perform {pending=ChatPackage(current:[try await archive.files.saved(item.id)])}
            } label:{
                VStack(alignment:.leading,spacing:5) {
                    Text(title(item)).font(.headline).lineLimit(2)
                    Text(item.preview).lineLimit(2).font(.subheadline).foregroundStyle(.secondary)
                    HStack {
                        Text(item.beforeRestore ? "回档前":"第 \(item.takes+1) 幕").foregroundStyle(Color.cinnabar)
                        Text(item.date.formatted(date:.abbreviated,time:.shortened)).foregroundStyle(.secondary)
                    }.font(.caption)
                }.frame(maxWidth:.infinity,alignment:.leading).contentShape(Rectangle())
            }.buttonStyle(.plain)
            Menu {
                Button {
                    perform {pending=ChatPackage(current:[try await archive.files.saved(item.id)])}
                } label:{Label("另开一段旅途",systemImage:"square.on.square")}
                Button {
                    perform {removeExport();exported=try await archive.files.export(item.id)}
                } label:{Label("导出存档",systemImage:"square.and.arrow.up")}
                Button(role:.destructive){removing=item} label:{Label("删除存档",systemImage:"trash")}
            } label:{Image(systemName:"ellipsis.circle").font(.title3).frame(width:42,height:44)}
            .accessibilityLabel("管理存档")
        }.padding(.vertical,4)
    }
    var body:some View {
        List {
            Section {
                Button {perform {removeExport();exported=try await archive.exportAll()}} label:{
                    Label("导出全部可用会话与存档",systemImage:"square.and.arrow.up.on.square")
                }
                Button {choosing=true} label:{Label("从文件导入存档",systemImage:"square.and.arrow.down")}
                if let exported {
                    ShareLink(item:exported) {Label("分享或保存到「文件」",systemImage:"square.and.arrow.up")}
                }
                if waiting {ProgressView("正在处理存档…")}
            } footer:{
                Text("存档包含对话原文、笔记和旅途设置。请妥善保管，仅从可信来源导入。恢复时会沿用本机原有的世界和角色。")
            }
            Section {
                if entries.isEmpty {
                    Text(search.isEmpty ? "在聊天中存档后，可在这里找回旅途。":"没有找到相关存档。").foregroundStyle(.secondary)
                } else {
                    ForEach(entries) {item in row(item)}
                }
            } header:{Text("旅途存档 · \(entries.count)")}
            if archive.indexRecovered || !archive.damaged.isEmpty {
                Section("需要检查") {
                    if archive.indexRecovered {Text("部分索引无法读取，已保留可用会话。")}
                    ForEach(archive.damaged.sorted{$0.id<$1.id}) {key in Text("会话 \(key.id) 暂时无法读取。原始记录已保留。")}
                }
            }
        }
        .disabled(waiting)
        .scrollContentBackground(.hidden)
        .background(Color.paper)
        .navigationTitle("旅途存档")
        .searchable(text:$search,prompt:"搜索旅途或存档摘要")
        .onDisappear {removeExport()}
        .fileImporter(isPresented:$choosing,allowedContentTypes:[.data],allowsMultipleSelection:false) {result in
            switch result {
            case .success(let files):
                if let file=files.first {perform {pending=try await archive.files.loadExternal(file)}}
            case .failure(let error):issue=error.localizedDescription
            }
        }
        .alert("从这里继续旅途？",isPresented:Binding(get:{pending != nil},set:{if !$0 {pending=nil}}),presenting:pending) {copy in
            Button("另开旅途") {
                perform {
                    let key=try await archive.importSave(copy,app:app)
                    app.talk(world:key.world,person:key.person,journey:key.journey)
                }
            }
            Button("取消",role:.cancel){}
        } message:{copy in Text("将新建 \(copy.current.count) 段独立会话并恢复 \(copy.saves.count) 份存档，原有进度会保留。")}
        .alert("删除这份存档？",isPresented:Binding(get:{removing != nil},set:{if !$0 {removing=nil}}),presenting:removing) {item in
            Button("删除",role:.destructive){perform {try await archive.removeSave(item.id,app:app)}}
            Button("取消",role:.cancel){}
        } message:{_ in Text("当前会话和其他存档会保留。这份存档删除后无法撤销。")}
        .alert("存档操作未完成",isPresented:Binding(get:{!issue.isEmpty},set:{if !$0 {issue=""}})) {Button("知道了") {}}
            message:{Text(issue)}
    }
}
