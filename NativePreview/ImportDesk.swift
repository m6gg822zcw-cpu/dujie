import SwiftUI
import CryptoKit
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
    @Published var link = -1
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
        link = -1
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
    private var legacyRows:[ArchiveItem] {
        guard let batch=current,batch.kind=="预设",batch.items.first?.presetID != nil else {return []}
        let candidates=ArchiveStore.shared.prompts.filter{$0.world==target && $0.importID == nil && $0.presetID==nil}
        let grouped=Dictionary(grouping:candidates,by:\.group)
        let hit=grouped.values.filter { set in
            set.count==batch.items.count && zip(set,batch.items).allSatisfy{ pair in
                pair.0.body==pair.1.body && pair.0.role==pair.1.role && pair.0.title==pair.1.title
            }
        }
        return hit.count==1 ? (hit.first ?? []) : []
    }
    var legacyMatch:Bool {!legacyRows.isEmpty}
    func append(_ app:Studio) {
        guard let batch=current,let item=batch.items.first,!loading else {return}
        let title=batch.source.isEmpty ? file:batch.source
        var message="已加入典藏 · \(batch.kind) \(batch.items.count) 项"
        do {
            switch batch.kind {
            case "角色卡":
                let id=app.cast.count,bind=app.worldIDs.contains(link)
                app.cast.append(Person(name:item.title,title:batch.category.isEmpty ? "同行者":batch.category,bio:item.body,art:"cast\(id % 4)",sourceName:title,importedBytes:batch.sourceData,personality:batch.personality,scenario:batch.scenario,examples:batch.examples,greeting:batch.greeting))
                if bind {app.worlds[link].members.append(id)}
                do {try app.confirmLibrary()} catch {
                    if bind {app.worlds[link].members.removeAll{$0==id}}
                    app.cast.removeLast()
                    throw error
                }
            case "世界":
                let members=app.personIDs.contains(link) ? [link]:[]
                app.worlds.append(World(name:item.title,category:batch.category.isEmpty ? "自建世界":batch.category,
                                    place:batch.location.isEmpty ? "初始地点":batch.location,blurb:item.body,
                                    art:"scene\(app.worlds.count % 4)",members:members,scene:1,sourceName:title,importedBytes:batch.sourceData))
                do {try app.confirmLibrary()} catch {app.worlds.removeLast();throw error}
            default:
                guard let kind=ArchiveKind(rawValue:batch.kind) else {throw ModelProblem("不支持的资料类别")}
                let store=ArchiveStore.shared
                let before=store.items(kind)
                let digest=item.presetID ?? batch.sourceData.map{SHA256.hash(data:$0).map{String(format:"%02x",$0)}.joined()}
                let duplicate=before.contains { row in
                    row.world==target && ((digest != nil && row.sourceDigest==digest) || (item.presetID != nil && row.presetID==item.presetID))
                }
                if duplicate {message="已导入过这份\(batch.kind)，保留现有修改";break}
                let origin=UUID().uuidString
                var rows=batch.items
                for i in rows.indices {
                    rows[i].world=target
                    rows[i].importID=origin
                    rows[i].sourceDigest=digest
                    rows[i].sourceName=title
                    rows[i].active=enabled && rows[i].active && kind != .regex
                }
                if rows.first?.presetPlan?.source==nil {rows[0].importedBytes=batch.sourceData}
                let legacy=legacyRows
                if !legacy.isEmpty {
                    try store.discard(kind,ids:Set(legacy.map(\.id)),name:"升级前 · "+title,replacing:rows)
                } else {
                    store.replace(kind,before+rows)
                    do {try store.commitArchive()} catch {store.replace(kind,before);throw error}
                }
                if enabled,let id=item.presetID {
                    Compendium.selectWorldPreset(id,world:target)
                    app.currentPreset=item.presetTitle ?? title
                }
            }
        } catch {self.error="保存失败，未完成导入。\n"+error.localizedDescription;return}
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

