import SwiftUI
import Foundation

// Drafts contain only local text and references to a previous confirmed turn.
// URLRequest, endpoints and credentials are never serialized into a transcript.
struct RequestDraft: Codable {
    var actor:Int
    var next:Int?
    var followUp:Bool
    var turnCount:Int
    var pieceCount:Int
    var text:String
    var failure:String
    var source:String
    var submitted:String
    var multi:Bool
    var pendingID:String
    var userID:String
    func base(from tape:ThreadTape)->ThreadTape? {
        guard turnCount>0,turnCount<=tape.turns.count,pieceCount>=0 else {return nil}
        // A retry may use a plugin that changes the number of displayed lines.
        // Anchor to the old answer on disk, not the temporary candidate's size.
        var cutoff=pieceCount
        if turnCount<tape.turns.count,let id=tape.turns[turnCount]["id"],
           let first=tape.pieces.firstIndex(where:{$0.turnID==id}) {cutoff=first}
        guard cutoff<=tape.pieces.count else {return nil}
        var copy=tape
        copy.pending=nil
        copy.turns=Array(tape.turns.prefix(turnCount))
        copy.pieces=Array(tape.pieces.prefix(cutoff))
        if !userID.isEmpty && !copy.turns.contains(where:{$0["id"]==userID}) {return nil}
        return copy
    }
}

struct RequestParts {
    var messages:[[String:String]]
    var sources:[String]
    var estimate:Int
    var omitted:Int
    static func sharedHistory(_ tape:ThreadTape,for actor:Int,cast:[Person])->[[String:String]] {
        var turns=tape.turns
        // Only give another actor the public parts of a prior assistant reply.
        // Its unrendered tags, scripts and internal monologue stay in its own transcript.
        var scoped=Set<String>()
        for row in turns where row["role"]=="assistant" && row["actor"] != nil && row["actor"] != String(actor) {
            if let id=row["id"] {scoped.insert(id)}
        }
        if scoped.isEmpty {return turns}
        var visible=[String:[String]]()
        for piece in tape.pieces where piece.speaker >= -2 {
            guard let id=piece.turnID,scoped.contains(id) else {continue}
            let label=cast.indices.contains(piece.speaker) ? cast[piece.speaker].name : (piece.speaker == -2 ? "玩家":"旁白")
            visible[id,default:[]].append(label+"："+piece.text)
        }
        for i in turns.indices {
            guard let id=turns[i]["id"],scoped.contains(id) else {continue}
            turns[i]["content"]=(visible[id] ?? []).joined(separator:"\n")
        }
        return turns
    }
    nonisolated static func cost(_ text:String)->Int {
        var ascii=0,other=0
        for byte in text.utf8 {
            if byte<128 {ascii+=1} else {other+=1}
        }
        return (ascii+2)/3+(other+1)/2+6
    }
    nonisolated static func assemble(_ original:[[String:String]],extras:[[String:String]],window:Int,output:Int)throws->RequestParts {
        var rows=original
        func historical(_ row:[String:String])->Bool {
            row["_history"] != nil || row["_source"]=="历史"
        }
        let slots=rows.indices.filter{historical(rows[$0]) || rows[$0]["_source"]=="玩家输入"}
        var inserts=[Int:[[String:String]]]()
        for item in extras {
            guard let content=item["content"],!content.isEmpty else {continue}
            let position=item["position"] ?? "afterMainPrompt"
            let n:Int
            switch position {
            case "beforeMainPrompt":n=0
            case "beforeChatHistory":guard let first=slots.first else {continue};n=first
            case "afterChatHistory":guard let last=slots.last else {continue};n=last+1
            case "atDepth":
                guard let last=slots.last else {continue}
                let depth=max(0,Int(item["depth"] ?? "1") ?? 1)
                n=depth==0 ? last+1 : slots[max(0,slots.count-depth)]
            default:
                if let main=rows.firstIndex(where:{$0["_identifier"]=="main"}) {n=main+1}
                else {n=slots.first ?? min(1,rows.count)}
            }
            let role=item["role"] ?? "user"
            inserts[n,default:[]].append(["role":["system","user","assistant"].contains(role) ? role:"user","content":content,"_source":"插件 · "+position])
        }
        if !inserts.isEmpty {
            var merged=[[String:String]]()
            for n in 0...rows.count {
                merged.append(contentsOf:inserts[n] ?? [])
                if n<rows.count {merged.append(rows[n])}
            }
            rows=merged
        }
        let weights=rows.map{cost($0["content"] ?? "")}
        var total=weights.reduce(3,+)
        let budget=window>0 ? window-output : Int.max
        var remove=Set<Int>()
        // Trim complete user-led groups of old messages, never preset blocks,
        // the actual input or instructions following the history marker.
        var groups=[[Int]]()
        for i in rows.indices where historical(rows[i]) && rows[i]["_source"] != "玩家输入" {
            if groups.isEmpty || rows[i]["role"]=="user" {groups.append([])}
            groups[groups.count-1].append(i)
        }
        for group in groups where total>budget {
            for index in group {total-=weights[index];remove.insert(index)}
        }
        guard total<=budget else {
            throw ModelProblem("必要提示和本轮输入约 \(total) Token，另预留 \(output) 输出，超过设置的 \(window) 上限。可在请求对照调整或精简预设。")
        }
        var messages=[[String:String]](),source=[String]()
        for i in rows.indices where !remove.contains(i) {
            let row=rows[i]
            source.append(row["_source"] ?? (historical(row) ? "历史":"设定"))
            messages.append(["role":row["role"] ?? "system","content":row["content"] ?? ""])
        }
        guard !messages.isEmpty else {throw ModelProblem("当前预设没有可发送的消息。")}
        return RequestParts(messages:messages,sources:source,estimate:total,omitted:remove.count)
    }
}

struct RequestSample:Identifiable {
    var id=UUID()
    var key:ChatKey
    var label:String
    var date=Date()
    var body:Data
    var parts:RequestParts
    var stream:Bool
    var timing=RoleTransport.Timing()
    var began=ProcessInfo.processInfo.systemUptime
    var visible:Int?
    var bodyString:String {String(decoding:body,as:UTF8.self)}
    func compare(_ sample:String)->String {
        guard let source=(try? JSONSerialization.jsonObject(with:body)) as? [String:Any],
              let reference=(try? JSONSerialization.jsonObject(with:Data(sample.utf8))) as? [String:Any],
              let rows=reference["messages"] as? [[String:Any]] else {return "请输入只含模型请求正文的 JSON 对象。"}
        var notes=[String]()
        if rows.count != parts.messages.count {notes.append("消息数　参考 \(rows.count) · 实际 \(parts.messages.count)")}
        for n in 0..<min(rows.count,parts.messages.count) {
            let row=parts.messages[n]
            let diff=["role","content"].filter {row[$0] != (rows[n][$0] as? String)}
            if !diff.isEmpty {notes.append("第 \(n+1) 条 · \(parts.sources[n]) · "+diff.joined(separator:" / "))}
        }
        let keys=Set(source.keys).union(reference.keys).subtracting(["messages"]).sorted()
        for name in keys {
            if let value=source[name] as? NSObject,value.isEqual(reference[name]) {continue}
            notes.append("参数差异 · "+name)
        }
        if notes.isEmpty {return "消息顺序、角色、正文和顶层参数一致。"}
        return notes.prefix(32).joined(separator:"\n")+(notes.count>32 ? "\n另有 \(notes.count-32) 处差异":"")
    }
}

@MainActor final class RequestLog:ObservableObject {
    static let shared=RequestLog()
    static let preference="spring.contextWindow.v9"
    @Published var samples=[RequestSample]()
    var window:Int {UserDefaults.standard.integer(forKey:Self.preference)}
    func begin(_ request:URLRequest,key:ChatKey,label:String,parts:RequestParts,stream:Bool)->UUID {
        let record=RequestSample(key:key,label:label,body:request.httpBody ?? Data(),parts:parts,stream:stream)
        samples.insert(record,at:0)
        while samples.count>1 && (samples.count>10 || samples.reduce(0,{$0+$1.body.count})>6*1024*1024){samples.removeLast()}
        return record.id
    }
    func complete(_ id:UUID,_ timing:RoleTransport.Timing) {
        if let n=samples.firstIndex(where:{$0.id==id}) {samples[n].timing=timing}
    }
    func rendered(_ id:UUID?) {
        guard let id,let n=samples.firstIndex(where:{$0.id==id}),samples[n].visible==nil else {return}
        let elapsed=ProcessInfo.processInfo.systemUptime-samples[n].began
        samples[n].visible=Int(elapsed*1000)
    }
}

struct RequestInspector:View {
    let key:ChatKey?
    init(key:ChatKey? = nil){self.key=key}
    @ObservedObject private var log=RequestLog.shared
    @AppStorage("spring.contextWindow.v9") private var window=0
    private var rows:[RequestSample] {log.samples.filter{key==nil || key==$0.key}}
    var body:some View {
        Form {
            Section {
                Picker("上下文上限",selection:$window) {
                    Text("跟随服务").tag(0)
                    ForEach([8192,16384,32768,65536,131072,200000,262144,524288,1048576],id:\.self) { n in Text("\(n)").tag(n) }
                }
            } footer:{
                Text("本机按字符估算 Token。设置上限后先预留最大输出，再按轮裁剪最旧历史。跟随服务时不按估算量裁剪。")
            }
            Section {
                if rows.isEmpty {Text("下一次在线对话会在此记录实际请求。").foregroundStyle(.secondary)}
                ForEach(rows) { entry in
                    NavigationLink {
                        RequestDetail(sample:entry)
                    } label:{
                        VStack(alignment:.leading,spacing:5) {
                            Text(entry.label).font(.headline)
                            HStack {
                                Text(entry.date,style:.time)
                                Text(entry.timing.mode.isEmpty ? "等待响应":entry.timing.mode)
                                Text("\(entry.parts.messages.count) 条消息")
                            }.font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                if !rows.isEmpty {
                    Button("清除对照记录",role:.destructive){log.samples.removeAll{key==nil || key==$0.key}}
                }
            } header:{Text("实际发送记录")} footer:{
                Text("仅在本次运行中保留最近的请求正文，不含请求头。消息中可能含有私人信息，请勿直接分享。")
            }
        }.navigationTitle("请求对照").navigationBarTitleDisplayMode(.inline)
            .scrollContentBackground(.hidden).background(Color.paper)
    }
}

private struct RequestDetail:View {
    let sample:RequestSample
    init(sample:RequestSample){self.sample=sample}
    @ObservedObject private var log=RequestLog.shared
    @State private var ref=""
    @State private var comparison=""
    private func ms(_ i:Int?)->String {i.map{"\($0) ms"} ?? "—"}
    private var record:RequestSample {log.samples.first(where:{$0.id==sample.id}) ?? sample}
    var body:some View {
        let r=record
        let stats=r.timing
        return List {
            Section("本轮") {
                LabeledContent("模型",value:r.label)
                LabeledContent("预估输入",value:"\(r.parts.estimate) Token")
                LabeledContent("裁剪历史",value:"\(r.parts.omitted) 条")
                if let usage=stats.usage {LabeledContent("服务返回用量",value:"\(usage) Token")}
                if let charge=stats.charge {LabeledContent("服务返回费用",value:String(charge)+"（接口原单位）")}
                LabeledContent("响应",value:stats.mode+" "+stats.mime)
                LabeledContent("首字节",value:ms(stats.firstByte))
                LabeledContent("首段正文",value:ms(stats.firstContent))
                LabeledContent("首次可显示",value:ms(r.visible))
                LabeledContent("结束",value:ms(stats.end)+" · "+stats.reason)
                LabeledContent("正文分段",value:String(stats.events))
                if r.stream && stats.mode=="JSON" {Text("已请求流式，但接口返回了整包 JSON。").foregroundStyle(Color.cinnabar)}
            }
            Section("对照参考请求") {
                TextField("粘贴不含密钥的请求体 JSON",text:$ref,axis:.vertical)
                    .lineLimit(2...5).autocorrectionDisabled().textInputAutocapitalization(.never)
                Button("逐项对照"){comparison=r.compare(ref)}
                if !comparison.isEmpty {Text(comparison).font(.footnote).textSelection(.enabled)}
            }
            Section {
                NavigationLink("查看原始请求体") {
                    ScrollView{Text(r.bodyString).font(.footnote.monospaced()).textSelection(.enabled).padding()}.navigationTitle("仅本机查看")
                }
            }
            Section("消息来源与顺序") {
                ForEach(r.parts.messages.indices,id:\.self) { i in
                    let row=r.parts.messages[i]
                    DisclosureGroup("\(i+1) · \(r.parts.sources[i]) · \(row["role"] ?? "")") {
                        Text(row["content"] ?? "").font(.footnote).textSelection(.enabled)
                    }
                }
            }
        }.navigationTitle("请求详情").navigationBarTitleDisplayMode(.inline)
            .scrollContentBackground(.hidden).background(Color.paper)
    }
}
