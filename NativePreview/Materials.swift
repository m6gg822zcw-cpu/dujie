import SwiftUI
import Foundation

enum UpgradeSafeguard {
    static func preserve() throws {
        let fm=FileManager.default,root=URL.applicationSupportDirectory
        let backup=root.appendingPathComponent("BeforeBuild9",isDirectory:true)
        guard !fm.fileExists(atPath:backup.path) else {return}
        let tmp=root.appendingPathComponent(".migration-"+UUID().uuidString,isDirectory:true)
        try fm.createDirectory(at:tmp,withIntermediateDirectories:true,attributes:[.protectionKey:FileProtectionType.completeUntilFirstUserAuthentication])
        defer {try? fm.removeItem(at:tmp)}
        for file in ["studio-v1.json","compendium-v1.json"] {
            let src=root.appendingPathComponent(file)
            if fm.fileExists(atPath:src.path){try fm.copyItem(at:src,to:tmp.appendingPathComponent(file))}
        }
        try fm.moveItem(at:tmp,to:backup)
    }
}

enum LocalImports {
    static let bin=URL.applicationSupportDirectory.appendingPathComponent("SpringDeleted",isDirectory:true)
    private static let fm=FileManager.default
    private static func file(_ url:URL,under base:URL)->Bool {
        guard url.isFileURL,["json","txt","zip","tpg"].contains(url.pathExtension.lowercased()),
              let values=try? url.resourceValues(forKeys:[.isRegularFileKey,.isSymbolicLinkKey]),
              values.isRegularFile==true,values.isSymbolicLink != true else {return false}
        return url.resolvingSymlinksInPath().deletingLastPathComponent().standardizedFileURL.path == base.resolvingSymlinksInPath().standardizedFileURL.path
    }
    static func discard(_ url:URL)throws {
        guard file(url,under:.documentsDirectory) else {throw ModelProblem("文件已移动或不在春庭文件夹内。")}
        let dest=bin.appendingPathComponent(UUID().uuidString,isDirectory:true)
        try fm.createDirectory(at:dest,withIntermediateDirectories:true)
        do {try fm.moveItem(at:url,to:dest.appendingPathComponent(url.lastPathComponent))}
        catch {try? fm.removeItem(at:dest);throw error}
    }
    private static func valid(_ url:URL)->Bool {
        let folder=url.deletingLastPathComponent()
        guard UUID(uuidString:folder.lastPathComponent) != nil,folder.resolvingSymlinksInPath().deletingLastPathComponent().path == bin.resolvingSymlinksInPath().path,
              (try? folder.resourceValues(forKeys:[.isSymbolicLinkKey]).isSymbolicLink) == false else {return false}
        return file(url,under:folder)
    }
    static func files()->[URL] {
        let folders=(try? fm.contentsOfDirectory(at:bin,includingPropertiesForKeys:nil)) ?? []
        var result=[URL]()
        for folder in folders where UUID(uuidString:folder.lastPathComponent) != nil {
            result += ((try? fm.contentsOfDirectory(at:folder,includingPropertiesForKeys:nil)) ?? []).filter(valid)
        }
        return result.sorted{$0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending}
    }
    static func finish(_ url:URL,purge:Bool)throws {
        guard valid(url) else {throw ModelProblem("无法定位最近删除的文件。")}
        if purge {try fm.removeItem(at:url)}
        else {
            let dest=URL.documentsDirectory.appendingPathComponent(url.lastPathComponent)
            guard !fm.fileExists(atPath:dest.path) else {throw ModelProblem("春庭中已有同名文件。请先改名，再恢复。")}
            try fm.moveItem(at:url,to:dest)
        }
        let directory=url.deletingLastPathComponent()
        if (try? fm.contentsOfDirectory(atPath:directory.path).isEmpty)==true {try? fm.removeItem(at:directory)}
    }
}

struct DiscardedSet:Codable,Identifiable {
    var id=UUID()
    var name:String
    var kind:String
    var items:[ArchiveItem]
    var positions:[Int]
}
extension ArchiveStore {
    func discard(_ kind:ArchiveKind,ids:Set<UUID>,name:String,replacing:[ArchiveItem]=[]) throws {
        let source=items(kind),old=deleted
        let indexes=source.indices.filter{ids.contains(source[$0].id)}
        guard !indexes.isEmpty,indexes.count==ids.count else {throw ModelProblem("资料有变动，请刷新后再删除。")}
        deleted.insert(DiscardedSet(name:name,kind:kind.rawValue,items:indexes.map{source[$0]},positions:indexes),at:0)
        replace(kind,source.filter{!ids.contains($0.id)}+replacing)
        do {try commitArchive()} catch {deleted=old;replace(kind,source);throw error}
    }
    func finishRemoval(_ id:UUID,purge:Bool)throws {
        guard let entry=deleted.first(where:{$0.id==id}),let kind=ArchiveKind(rawValue:entry.kind) else {throw ModelProblem("这份资料已经处理。")}
        let source=items(kind),old=deleted
        if !purge {
            var restored=source
            let known=Set(source.map(\.id))
            let conflicts=entry.items.contains { row in
                if known.contains(row.id) {return true}
                guard let origin=row.importID else {return false}
                return source.contains(where:{other in
                    if other.world != row.world || other.importID==origin {return false}
                    if let preset=row.presetID,other.presetID==preset {return true}
                    return row.sourceDigest != nil && row.sourceDigest==other.sourceDigest
                })
            }
            guard !conflicts else {throw ModelProblem("同一份资料已重新导入。请先移除重复项，避免覆盖改动。")}
            for (pos,var row) in zip(entry.positions,entry.items) {
                if row.presetPlan != nil, restored.contains(where:{$0.world==row.world && $0.presetID==row.presetID && $0.presetPlan != nil}) {row.presetPlan=nil}
                restored.insert(row,at:min(max(0,pos),restored.count))
            }
            replace(kind,restored)
        }
        deleted.removeAll{$0.id==id}
        do {try commitArchive()} catch {deleted=old;replace(kind,source);throw error}
    }
}

@MainActor extension Studio {
    func updateCard(person:Bool,index:Int,remove:Bool,purge:Bool=false)throws {
        guard index>=4, (person ? cast.indices.contains(index) : worlds.indices.contains(index)) else {throw ModelProblem("系统资料不可删除。")}
        let db=ChatArchive.shared
        if purge {
            guard (person ? cast[index].removed : worlds[index].removed)==true else {throw ModelProblem("请先移入最近删除。")}
            guard !(person ? db.references(person:index):db.references(world:index)) else {throw ModelProblem("已有聊天使用这份资料。为保留记录，请将它留在最近删除中。")}
            let shelf=ArchiveStore.shared
            guard !ArchiveKind.allCases.contains(where:{k in shelf.items(k).contains{ person ? $0.person==index : $0.world==index }}),
                  !shelf.deleted.contains(where:{batch in batch.items.contains{person ? $0.person==index : $0.world==index}}) else {throw ModelProblem("典藏仍有关联条目，请先调整适用范围，或保留在最近删除中。")}
        }
        let old=StudioLibrary(self)
        if person {
            if remove && avatar==index {avatar=3}
            cast[index].removed=remove
            if purge {
                cast[index]=Person(name:"已删除角色",title:"",bio:"",art:"cast0",removed:true,purged:true)
                selected.remove(index)
                for i in worlds.indices where worlds[i].members.contains(index){worlds[i].members.removeAll{$0==index}}
            }
        } else {
            if remove && featured==index {featured=0}
            worlds[index].removed=remove
            if purge {
                worlds[index]=World(name:"已删除世界",category:"",place:"",blurb:"",art:"scene0",members:[],scene:1,removed:true,purged:true)
                saves.removeAll{$0==index};favorites.remove(index);guestWorlds.remove(index)
            }
        }
        do {try confirmLibrary()} catch {old.restore(self);throw error}
    }
}

struct RemoveCardButton:View {
    @EnvironmentObject var app:Studio
    @Environment(\.dismiss) private var dismiss
    let person:Bool
    let index:Int
    @State private var confirm=false
    var body:some View {
        Button("删除",systemImage:"trash",role:.destructive){confirm=true}
            .confirmationDialog("移至最近删除？",isPresented:$confirm,titleVisibility:.visible) {
                Button("移至最近删除",role:.destructive) {
                    do {try app.updateCard(person:person,index:index,remove:true);dismiss();app.notice("已移至最近删除")}
                    catch {app.notice(error.localizedDescription)}
                }
            } message:{Text("已保存的聊天和外部原文件会保留。可在「我的」中恢复。")}
    }
}

private struct Material:Identifiable {
    enum Origin {case group(ArchiveKind),deleted(UUID),card(Bool,Int),file(URL)}
    let id:String
    let name:String
    let label:String
    let icon:String
    let origin:Origin
    var rows:[ArchiveItem]=[]
    var old=false
    var explanation:String {
        switch origin {
        case .file:return "仅操作春庭文件夹中的原文件。已安装的插件和典藏内容单独管理。"
        case .card:return "已保存的聊天和外部原文件会保留。"
        default:return (old ? "早期版本没有记录文件来源，此组可能包含手动创建的内容。\n":"")+"共 \(rows.count) 项。不会删除聊天、其他分组或外部原文件。"
        }
    }
}
struct MaterialLibrary:View {
    @EnvironmentObject private var app:Studio
    @ObservedObject private var shelf=ArchiveStore.shared
    @State private var trash=false
    @State private var query=""
    @State private var target:Material?
    @State private var files:[URL]=[]
    @State private var problem=""
    private func list()->[Material] {
        var output=[Material]()
        if trash {
            for bin in shelf.deleted {
                output.append(Material(id:bin.id.uuidString,name:bin.name,label:"\(bin.kind) · \(bin.items.count) 项",icon:"doc.on.doc",origin:.deleted(bin.id),rows:bin.items))
            }
            for f in files {output.append(Material(id:f.path,name:f.lastPathComponent,label:"春庭文件夹 · 原文件",icon:"doc",origin:.file(f)))}
        }
        for isPerson in [true,false] {
            let count=isPerson ? app.cast.count:app.worlds.count
            for i in 4..<max(4,count) {
                let removed=isPerson ? app.cast[i].removed:app.worlds[i].removed
                let purged=isPerson ? app.cast[i].purged:app.worlds[i].purged
                guard purged != true,(removed==true)==trash else {continue}
                let name=isPerson ? app.cast[i].name:app.worlds[i].name
                let src=isPerson ? app.cast[i].sourceName:app.worlds[i].sourceName
                output.append(Material(id:"card-\(isPerson)-\(i)",name:name,label:(isPerson ? "角色卡":"世界")+" · "+(src ?? "自建或旧版"),icon:isPerson ? "person.crop.circle":"globe",origin:.card(isPerson,i)))
            }
        }
        if !trash {
            for kind in ArchiveKind.allCases {
                var keys=[String](),groups=[String:[ArchiveItem]]()
                for row in shelf.items(kind) {
                    let id=kind.rawValue+(row.importID ?? "old-\(row.world)-"+row.group)
                    if groups[id]==nil {keys.append(id)}
                    groups[id,default:[]].append(row)
                }
                for id in keys.reversed() {
                    guard let rows=groups[id],let first=rows.first else {continue}
                    let world=app.worlds.indices.contains(first.world) ? app.worlds[first.world].name:"全部世界"
                    let name=first.sourceName ?? first.group
                    let label="\(kind.rawValue) · \(rows.count) 项 · "+(rows.allSatisfy{$0.world==first.world} ? world:"多个世界")
                    output.append(Material(id:id,name:name,label:label,icon:kind.icon,origin:.group(kind),rows:rows,old:first.importID==nil))
                }
            }
        }
        return output.filter{m in query.isEmpty || (m.name+m.label).localizedCaseInsensitiveContains(query) || m.rows.contains{$0.title.localizedCaseInsensitiveContains(query)}}
    }
    private func apply(_ item:Material,purge:Bool=false) {
        do {
            switch item.origin {
            case .group(let kind):try shelf.discard(kind,ids:Set(item.rows.map(\.id)),name:item.name)
            case .card(let p,let i):try app.updateCard(person:p,index:i,remove:!trash || purge,purge:purge)
            case .deleted(let id):try shelf.finishRemoval(id,purge:purge)
            case .file(let url):
                try LocalImports.finish(url,purge:purge);files=LocalImports.files()
                Task{await ImportDesk.shared.refreshFolder()}
            }
            app.notice(purge ? "已永久删除":(trash ? "已恢复":"已移至最近删除"))
        } catch {problem=error.localizedDescription}
    }
    @ViewBuilder private func actions(_ item:Material)->some View {
        if trash {Button("恢复",systemImage:"arrow.uturn.backward"){apply(item)}.tint(.teal)}
        Button(trash ? "永久删除":"删除",systemImage:"trash",role:.destructive){target=item}
    }
    private func row(_ item:Material)->some View {
        HStack(spacing:12) {
            Image(systemName:item.icon).foregroundStyle(Color.cinnabar).frame(width:24)
            VStack(alignment:.leading,spacing:4) {
                Text(item.name).font(.headline).lineLimit(2).truncationMode(.middle)
                Text(item.label).font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength:0)
            if trash {Button("恢复"){apply(item)}.font(.subheadline).buttonStyle(.borderless)}
            Button("删除",systemImage:"trash",role:.destructive){target=item}.labelStyle(.iconOnly).buttonStyle(.borderless).frame(width:32,height:42)
        }.padding(.vertical,4)
    }
    private func section(_ entries:[Material],_ title:String)->some View {
        Section(title) {
            ForEach(entries) { item in
                Group {
                    if item.rows.isEmpty { row(item) }
                    else {
                        DisclosureGroup {
                            ForEach(item.rows) { r in Text(r.title).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                        } label:{row(item)}
                    }
                }.swipeActions(allowsFullSwipe:false){actions(item)}
            }
        }
    }
    var body:some View {
        let all=list()
        List {
            Picker("分类",selection:$trash){Text("我的资料").tag(false);Text("最近删除").tag(true)}
                .pickerStyle(.segmented).listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            if !trash {
                Section {
                    NavigationLink(value:Route.imports){Label("导入资料与本机文件",systemImage:"square.and.arrow.down")}
                    NavigationLink(value:Route.plugins){Label("管理已安装插件",systemImage:"puzzlepiece.extension")}
                } footer:{Text("展开文件查看条目。移入最近删除后仍可恢复，外部文件不会改动。")}
            }
            if all.isEmpty {ContentUnavailableView(query.isEmpty ? "这里还没有资料":"没有找到资料",systemImage:"tray")}
            if all.contains(where:{!$0.old}) {section(all.filter{!$0.old},trash ? "可恢复的资料":"导入与创建")}
            if all.contains(where:{$0.old}) {section(all.filter{$0.old},"旧版及手动条目 · 按分组管理")}
        }
        .scrollContentBackground(.hidden).background(Color.paper)
        .navigationTitle("资料管理").navigationBarTitleDisplayMode(.inline)
        .searchable(text:$query,prompt:"搜索文件、分组或条目")
        .task {files=LocalImports.files()}
        .confirmationDialog(trash ? "永久删除后无法恢复":"移至最近删除？",isPresented:Binding(get:{target != nil},set:{if !$0 {target=nil}}),titleVisibility:.visible,presenting:target) { item in
            Button(trash ? "永久删除":"移至最近删除",role:.destructive){apply(item,purge:trash)}
            Button("取消",role:.cancel){}
        } message:{item in Text(item.name+"\n"+item.explanation)}
        .alert("未能完成操作",isPresented:Binding(get:{!problem.isEmpty},set:{if !$0{problem=""}})){Button("知道了"){problem=""}} message:{Text(problem)}
    }
}
