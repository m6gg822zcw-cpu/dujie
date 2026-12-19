import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// A deliberate file copy makes the preview independent of the provider's
/// document lifetime. The preview belongs to the page, never to the picker.
struct SpringDocumentPicker: UIViewControllerRepresentable {
    var completion:(URL?)->Void
    func makeCoordinator() -> Receiver { Receiver(completion) }
    func makeUIViewController(context:Context) -> UIDocumentPickerViewController {
        let pluginType=UTType("app.dujie.tavo.plugin") ?? UTType(filenameExtension:"tpg") ?? .data
        let picker=UIDocumentPickerViewController(forOpeningContentTypes:[pluginType,.json,.plainText,.utf8PlainText,.zip,.data],asCopy:true)
        picker.delegate=context.coordinator
        picker.allowsMultipleSelection=false
        picker.shouldShowFileExtensions=true
        return picker
    }
    func updateUIViewController(_ controller:UIDocumentPickerViewController,context:Context) {}
    @MainActor final class Receiver:NSObject,UIDocumentPickerDelegate {
        var completed=false
        let completion:(URL?)->Void
        init(_ callback:@escaping (URL?)->Void) { completion=callback;super.init() }
        func documentPicker(_ controller:UIDocumentPickerViewController,didPickDocumentsAt urls:[URL]) {
            guard !completed else {return}
            completed=true
            completion(urls.first)
        }
        func documentPickerWasCancelled(_ controller:UIDocumentPickerViewController) {
            guard !completed else {return}
            completed=true
            completion(nil)
        }
    }
}

@MainActor final class ImportDesk: ObservableObject {
    static let shared=ImportDesk()
    @Published var requestNavigation=false
    @Published private(set) var loading=false
    @Published private(set) var file=""
    @Published private(set) var error=""
    @Published private(set) var batches=[DocumentImport.Batch]()
    @Published private(set) var saved=""
    @Published private(set) var installedID:String?
    @Published var selected=0
    @Published var target = -1
    @Published var enabled=false
    @Published var localFiles=[URL]()
    @Published var folderError=""
    private var generation=UUID()
    private var reader:Task<[DocumentImport.Batch],Error>?
    var current:DocumentImport.Batch? {
        batches.indices.contains(selected) ? batches[selected] : nil
    }
    func reset() {
        generation=UUID()
        reader?.cancel()
        reader=nil
        selected=0
        batches=[]
        error=""
        file=""
        saved=""
        installedID=nil
        loading=false
        enabled=false
    }
    func external(_ url:URL,app:Studio) {
        guard url.isFileURL else {return}
        receive(url,app:app)
        requestNavigation=true
    }
    func navigate(_ app:Studio) {
        guard requestNavigation else {return}
        requestNavigation=false
        app.creator=false
        app.room=nil
        app.tab=3
        if app.paths[3].last != .imports { app.paths[3]=[.imports] }
    }
    func receive(_ url:URL,app:Studio) {
        guard url.isFileURL else {return}
        let access=url.startAccessingSecurityScopedResource()
        let label=url.lastPathComponent
        start(label,app:app) {
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            return try DocumentImport.read(url)
        }
    }
    func paste(_ text:String,app:Studio) {
        start("粘贴的资料",app:app) {try DocumentImport.fromText(text)}
    }
    private func start(_ name:String,app:Studio,work:@escaping @Sendable () throws -> [DocumentImport.Batch]) {
        reset()
        let id=generation
        file=name
        loading=true
        let job=Task.detached(priority:.userInitiated) { try work() }
        reader=job
        Task { @MainActor in
            let result=await job.result
            guard id==generation else {return}
            reader=nil
            loading=false
            switch result {
            case .success(let result):
                target=app.worlds.indices.contains(app.featured) ? app.featured : -1
                batches=result
                enabled=current?.kind=="预设"
                if result.isEmpty {error="没有可用内容，请重新选择。"}
            case .failure(let problem):
                error=(problem as? ModelProblem)?.message ?? "读取失败。请先在「文件」中下载到本机，再重试。\n"+problem.localizedDescription
            }
        }
    }
    func refreshFolder() async {
        let result=await Task.detached(priority:.utility) { () -> [URL]? in
            let base=URL.documentsDirectory
            let fm=FileManager.default
            guard let files=try? fm.contentsOfDirectory(at:base,includingPropertiesForKeys:[.isRegularFileKey,.isSymbolicLinkKey],options:[.skipsHiddenFiles]) else {return nil}
            return files.filter { file in
                guard ["json","txt","zip","tpg"].contains(file.pathExtension.lowercased()),
                      let meta=try? file.resourceValues(forKeys:[.isRegularFileKey,.isSymbolicLinkKey]) else { return false }
                return meta.isRegularFile == true && meta.isSymbolicLink != true
            }.sorted{$0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending}
        }.value
        localFiles=result ?? []
        folderError=result==nil ? "暂时无法读取「春庭」文件夹，请下拉刷新。" : ""
    }
    func install(_ app:Studio) async {
        guard let plugin=current?.plugin,!loading else {return}
        let job=generation
        loading=true
        error=""
        do {
            try await PluginVault.shared.install(plugin)
            guard job==generation else {return}
            reset()
            installedID=plugin.id
            saved="已安装 \(plugin.name) · \(plugin.version)\n请按需授权并启用插件。"
            app.notice("插件已安装")
        } catch {
            guard job==generation else {return}
            loading=false
            self.error=error.localizedDescription
        }
    }
    func append(_ app:Studio) {
        guard let batch=current,let item=batch.items.first,!loading else {return}
        switch batch.kind {
        case "角色卡":
            app.cast.append(Person(name:item.title,title:batch.category.isEmpty ? "同行者":batch.category,bio:item.body,art:"cast\(app.cast.count % 4)"))
            app.flushLibrary()
        case "世界":
            app.worlds.append(World(name:item.title,category:batch.category.isEmpty ? "自建世界":batch.category,
                                    place:batch.location.isEmpty ? "初始地点":batch.location,blurb:item.body,
                                    art:"scene\(app.worlds.count % 4)",members:[app.cast.indices.contains(app.avatar) ? app.avatar:0],scene:1))
            app.flushLibrary()
        default:
            guard let kind=ArchiveKind(rawValue:batch.kind) else {error="不支持的资料类别";return}
            let store=ArchiveStore.shared
            guard !store.saveFailed else {error="典藏暂时无法保存，请检查本机空间。";return}
            var rows=batch.items
            for i in rows.indices {
                rows[i].world=target
                rows[i].active=enabled && rows[i].active && kind != .regex
            }
            store.replace(kind,store.items(kind)+rows)
        }
        let message="已加入典藏 · \(batch.kind) \(batch.items.count) 项"
        let title=batch.source.isEmpty ? file:batch.source
        var remaining=batches
        remaining.remove(at:selected)
        let parent=file
        reset()
        if !remaining.isEmpty {
            file=parent
            batches=remaining
            enabled=current?.kind=="预设"
        }
        saved=message+"\n"+title
        app.notice(message)
    }
}

