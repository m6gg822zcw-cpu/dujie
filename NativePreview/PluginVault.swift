import Foundation
import Combine
import CryptoKit

// An install gets a new random directory. Only the small, atomically replaced
// receipt points at it. A manifest ID is never used as a path component.
private struct PluginSummary: Codable {
    var name:String, version:String, author:String, summary:String, spec:Int, permissions:[String]
    init(_ p:PluginPackage) {
        name=p.name;version=p.version;author=p.author;summary=p.summary;spec=p.spec;permissions=p.permissions
    }
    func placeholder(_ id:String) -> PluginPackage {
        PluginPackage(id:id,name:name,version:version,author:author,summary:summary,spec:spec,permissions:permissions,actions:[],fragments:[],schema:[],defaults:[:],manifest:[:],translations:[:],entries:[],files:[:],raw:Data())
    }
}
private struct VaultReceipt: Codable {
    let id: String
    let generation: UUID
    let digest: Data
    var enabled = false
    var permissions = Set<String>()
    var summary: PluginSummary?
    var controls: [String:String]?
    func expand(in root:URL) throws -> PluginPackage {
        let file = directory(in:root).appendingPathComponent("plugin.tpg")
        let bytes = try Data(contentsOf:file,options:.mappedIfSafe)
        guard bytes.count<=32*1024*1024,Data(SHA256.hash(data:bytes))==digest else {throw ModelProblem("插件内容已变化")}
        let result=try PluginPackage.parse(bytes)
        guard result.id==id else {throw ModelProblem("插件标识不一致")}
        return result
    }

    func index(in root: URL) -> URL {
        let key = SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined()
        return root.appendingPathComponent(key + ".receipt")
    }
    func directory(in root: URL) -> URL {
        root.appendingPathComponent(generation.uuidString, isDirectory: true)
    }
    func save(in root: URL) throws {
        try PropertyListEncoder().encode(self).write(to:index(in:root), options:[.atomic,.completeFileProtection])
    }
    static let limits = ["settings": 512 * 1024, "storage": 4 * 1024 * 1024, "variables": 2 * 1024 * 1024]
}

private struct VaultSnapshot {
    var packages = [PluginPackage]()
    var receipts = [String:VaultReceipt]()
    var values = [String:[String:[String:Any]]]()
    var warnings = 0

    static func read(_ root: URL) throws -> VaultSnapshot {
        let fm = FileManager.default
        try fm.createDirectory(at:root,withIntermediateDirectories:true)
        let indexes = try fm.contentsOfDirectory(at:root,includingPropertiesForKeys:nil,options:.skipsHiddenFiles)
        var snapshot = VaultSnapshot()
        for file in indexes where file.pathExtension == "receipt" {
            do {
                let raw = try Data(contentsOf:file)
                var receipt = try PropertyListDecoder().decode(VaultReceipt.self,from:raw)
                let path = receipt.directory(in:root)
                let archive = path.appendingPathComponent("plugin.tpg")
                guard receipt.index(in:root).lastPathComponent == file.lastPathComponent,
                      !snapshot.receipts.values.contains(where: { $0.generation == receipt.generation }),
                      let length = try archive.resourceValues(forKeys:[.fileSizeKey]).fileSize,
                      length <= 32 * 1024 * 1024 else { throw ModelProblem("插件记录异常") }
                let package: PluginPackage
                if let summary=receipt.summary,!receipt.enabled {
                    package=summary.placeholder(receipt.id)
                } else {
                    package=try receipt.expand(in:root)
                    if receipt.summary==nil {
                        receipt.summary=PluginSummary(package)
                        try? receipt.save(in:root)
                    }
                }
                receipt.permissions.formIntersection(package.permissions)
                var state = [String:[String:Any]]()
                for (key,limit) in VaultReceipt.limits {
                    let url = path.appendingPathComponent(key + ".json")
                    guard fm.fileExists(atPath:url.path) else { continue }
                    guard let bytes = try? Data(contentsOf:url), bytes.count <= limit,
                          let object = (try? JSONSerialization.jsonObject(with:bytes)) as? [String:Any] else {
                        throw ModelProblem("插件本地数据无法读取")
                    }
                    state[key] = object
                }
                snapshot.values[package.id] = state
                snapshot.receipts[package.id] = receipt
                snapshot.packages.append(package)
            } catch { snapshot.warnings += 1 }
        }
        snapshot.packages.sort { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        return snapshot
    }
}

@MainActor final class PluginVault: ObservableObject {
    static let shared = PluginVault()
    @Published private(set) var packages: [PluginPackage] = []
    @Published var error = ""
    @Published private var receipts = [String:VaultReceipt]()
    private var data = [String:[String:[String:Any]]]()
    private let root: URL
    private var pending = Set<String>()
    private var loaded = false
    private var loading: Task<VaultSnapshot,Error>?

    init(folder: URL? = nil) {
        root = folder ?? URL.applicationSupportDirectory.appendingPathComponent("PluginVault-v1",isDirectory:true)
    }

    func load() async {
        guard !loaded else { return }
        let folder = root
        let job = loading ?? Task.detached(priority:.utility) { try VaultSnapshot.read(folder) }
        loading = job
        do {
            let result = try await job.value
            guard !loaded else { return }
            loaded = true
            loading = nil
            data = result.values
            receipts = result.receipts
            packages = result.packages
            error = result.warnings == 0 ? "" : "有 \(result.warnings) 个插件无法读取，原文件已保留。可尝试重新安装。"
        } catch {
            loading = nil
            self.error = "无法读取插件目录，请解锁设备并检查可用空间。"
        }
    }

    func install(_ package: PluginPackage) async throws {
        await load()
        guard loaded else { throw ModelProblem(error) }
        let id = package.id
        guard pending.insert(id).inserted else { throw ModelProblem("正在安装该插件，请稍候。") }
        defer { pending.remove(id) }
        let folder = root
        let bytes = package.raw
        guard !bytes.isEmpty, bytes.count <= 32 * 1024 * 1024 else { throw ModelProblem("插件包为空或超过 32 MB。") }
        let old=receipts[id]
        let entry = try await Task.detached(priority:.userInitiated) {
            var receipt = VaultReceipt(id:id,generation:UUID(),digest:Data(SHA256.hash(data:bytes)))
            receipt.summary=PluginSummary(package)
            let path = receipt.directory(in:folder)
            try FileManager.default.createDirectory(at:path,withIntermediateDirectories:false)
            do {
                try bytes.write(to:path.appendingPathComponent("plugin.tpg"),options:[.atomic,.completeFileProtection])
                if let old {
                    let fm=FileManager.default
                    let source=old.directory(in:folder)
                    for name in VaultReceipt.limits.keys.map({$0+".json"})+["media"] {
                        let url=source.appendingPathComponent(name)
                        if fm.fileExists(atPath:url.path) {try fm.copyItem(at:url,to:path.appendingPathComponent(name))}
                    }
                }
                return receipt
            } catch {
                try? FileManager.default.removeItem(at:path)
                throw ModelProblem("无法写入插件包，请检查设备空间。")
            }
        }.value
        do {
            try Task.checkCancellation()
            try entry.save(in:root)
        } catch {
            try? FileManager.default.removeItem(at:entry.directory(in:root))
            throw ModelProblem("未能保存安装记录，原插件未改动。")
        }
        let previous = receipts[id]
        if previous==nil {data[id] = [:]}
        receipts[id] = entry
        var list = packages.filter { $0.id != id }
        list.append(package)
        packages = list.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        if let previous { discard(previous) }
    }

    func hydrate(_ id:String) async throws {
        guard packages.first(where:{$0.id==id})?.raw.isEmpty == true else {return}
        let entry=try editable(id)
        let base=root
        let full=try await Task.detached(priority:.userInitiated){ try entry.expand(in:base) }.value
        guard revision(id)==entry.generation,let i=packages.firstIndex(where:{$0.id==id}) else {return}
        packages[i]=full
    }
    func control(_ id:String,_ key:String)->String {receipts[id]?.controls?[key] ?? ""}
    func control(_ id:String,_ key:String,_ value:String)throws {
        var entry=try editable(id)
        var controls=entry.controls ?? [:]
        controls[key]=String(value.prefix(2048))
        entry.controls=controls
        try entry.save(in:root)
        receipts[id]=entry
    }
    func media(_ id:String, path:String) throws ->URL {
        let entry=try editable(id)
        let base=entry.directory(in:root).appendingPathComponent("media",isDirectory:true)
        try FileManager.default.createDirectory(at:base,withIntermediateDirectories:true)
        let digest=SHA256.hash(data:Data(path.utf8)).map{String(format:"%02x",$0)}.joined()
        return base.appendingPathComponent(digest)
    }
    private func discard(_ receipt: VaultReceipt) {
        do { try FileManager.default.removeItem(at:receipt.directory(in:root)) }
        catch { self.error = "旧插件文件清理失败。该文件已与所有插件隔离。" }
    }
    private func editable(_ id: String) throws -> VaultReceipt {
        guard !pending.contains(id) else { throw ModelProblem("正在更新插件，请稍候。") }
        guard let entry = receipts[id] else { throw ModelProblem("插件尚未安装。") }
        return entry
    }
    func remove(_ id: String) throws {
        let entry = try editable(id)
        try FileManager.default.removeItem(at:entry.index(in:root))
        receipts[id] = nil
        data[id] = nil
        packages.removeAll { $0.id == id }
        discard(entry)
    }
    func revision(_ id: String) -> UUID? { receipts[id]?.generation }
    func isEnabled(_ id: String) -> Bool { receipts[id]?.enabled == true }
    func enable(_ id: String, _ on: Bool) throws {
        var entry = try editable(id)
        if on,packages.first(where:{$0.id==id})?.raw.isEmpty==true {
            throw ModelProblem("正在校验插件，请稍后重试。")
        }
        entry.enabled = on
        try entry.save(in:root)
        receipts[id] = entry
    }
    func grants(_ id: String) -> Set<String> { receipts[id]?.permissions ?? [] }
    func allow(_ id: String, permission: String, granted: Bool) throws {
        var entry = try editable(id)
        guard packages.first(where:{ $0.id == id })?.permissions.contains(permission) == true else {
            throw ModelProblem("插件没有声明这项权限。")
        }
        if granted { entry.permissions.insert(permission) }
        else { entry.permissions.remove(permission) }
        try entry.save(in:root)
        receipts[id] = entry
    }

    func values(_ id: String, key: String) -> [String:Any] {
        guard VaultReceipt.limits[key] != nil,receipts[id] != nil else { return [:] }
        let saved = data[id]?[key] ?? [:]
        if key == "settings", let plugin = packages.first(where: { $0.id == id }) {
            return plugin.defaults.merging(saved) { _,new in new }
        }
        return saved
    }

    func set(_ id: String, key: String, value: [String:Any]) throws {
        let receipt = try editable(id)
        guard let limit = VaultReceipt.limits[key],JSONSerialization.isValidJSONObject(value) else {
            throw ModelProblem("插件数据类型无效。")
        }
        let payload = try JSONSerialization.data(withJSONObject:value)
        guard payload.count <= limit else { throw ModelProblem("插件数据超过此项 \(limit/1024) KB 的存储上限。") }
        let file = receipt.directory(in:root).appendingPathComponent(key + ".json")
        try payload.write(to:file,options:[.atomic,.completeFileProtection])
        if key == "settings" { objectWillChange.send() }
        data[id,default:[:]][key] = value
    }
}
