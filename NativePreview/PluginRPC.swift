import Foundation
import SwiftUI
import WebKit
import ImageIO

private final class PluginSessionDelegate:NSObject, URLSessionTaskDelegate {
    func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,newRequest request:URLRequest,completionHandler:@escaping (URLRequest?)->Void) {
        completionHandler(nil)
    }
}
private enum PluginTransport {
    private static let session:URLSession = {
        let config=URLSessionConfiguration.ephemeral
        config.urlCache=nil;config.httpCookieStorage=nil;config.urlCredentialStorage=nil
        config.httpShouldSetCookies=false
        return URLSession(configuration:config,delegate:PluginSessionDelegate(),delegateQueue:nil)
    }()
    static func load(_ request:URLRequest) async throws -> (Data,HTTPURLResponse) {
        let (stream,response)=try await session.bytes(for:request)
        defer {stream.task.cancel()}
        let cap=24*1024*1024
        guard let http=response as? HTTPURLResponse,http.expectedContentLength<=Int64(cap),
              !(300..<400).contains(http.statusCode) else {throw ModelProblem("响应过大或服务要求重定向")}
        var data=Data()
        for try await byte in stream {
            if data.count.isMultiple(of:16384) {try Task.checkCancellation()}
            guard data.count<cap else {throw ModelProblem("单次插件联网响应超过 24 MB")}
            data.append(byte)
        }
        return (data,http)
    }
    static func allowed(_ address:String,domains:String) -> URL? {
        guard let url=URL(string:address),url.scheme?.lowercased()=="https",
              url.user==nil,url.password==nil,url.fragment==nil,
              url.port==nil || url.port==443,let host=url.host?.lowercased(),host.contains("."),
              !host.hasSuffix(".local"),!host.hasSuffix(".localhost"),!host.contains(":"),
              !host.allSatisfy({$0.isNumber || $0=="."}) else {return nil}
        let hosts=domains.lowercased().components(separatedBy:CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn:",，、;；")))
        return hosts.contains(host) ? url:nil
    }
    static func store(_ text:String,at file:URL) async throws {
        try await Task.detached(priority:.utility) {
            guard text.count<=30*1024*1024,let data=Data(base64Encoded:text),data.count<=20*1024*1024,
                  let image=CGImageSourceCreateWithData(data as CFData,nil),
                  let properties=CGImageSourceCopyPropertiesAtIndex(image,0,nil) as? [CFString:Any],
                  let w=properties[kCGImagePropertyPixelWidth] as? Int,let h=properties[kCGImagePropertyPixelHeight] as? Int,
                  w>0,h>0,w<=16384,h<=16384,w*h<=40_000_000
            else {throw ModelProblem("图片数据无效或超过 20 MB")}
            try data.write(to:file,options:[.atomic,.completeFileProtection])
        }.value
    }
}

@MainActor final class PluginRPC:NSObject,WKScriptMessageHandlerWithReply {
    private let launch:PluginLaunch
    private let app:Studio
    private let revision:UUID?
    private let initialGrants:Set<String>
    private let vault=PluginVault.shared
    private var id:String {launch.package.id}
    private var tasks=[UUID:Task<Void,Never>]()
    var closed=false
    init(_ launch:PluginLaunch,_ app:Studio) {
        self.launch=launch;self.app=app
        revision=PluginVault.shared.revision(launch.package.id)
        initialGrants=PluginVault.shared.grants(launch.package.id)
        super.init()
    }
    func stop() {
        closed=true
        for job in tasks.values {job.cancel()}
        tasks.removeAll()
    }
    private func require(_ permission:String?=nil) throws {
        try Task.checkCancellation()
        guard !closed,revision != nil,vault.revision(id)==revision,vault.isEnabled(id),vault.grants(id)==initialGrants,
              !launch.worker || vault.control(id,"events")=="yes",launch.fragmentID==nil || vault.control(id,"inline")=="yes" else {throw ModelProblem("插件已关闭或更换")}
        if let permission,!vault.grants(id).contains(permission) {throw ModelProblem("需在插件详情授权 "+permission)}
    }
    func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage,
                               replyHandler:@escaping (Any?,String?)->Void) {
        guard message.frameInfo.isMainFrame,let body=message.body as? [String:Any],tasks.count<24 else {
            replyHandler(nil,"插件请求无效或任务过多");return
        }
        let token=UUID()
        tasks[token]=Task { @MainActor [self] in
            defer {tasks[token]=nil}
            do {
                try require()
                let result=try await call(body)
                try require()
                replyHandler(["value":result],nil)
            } catch {
                replyHandler(["problem":(error as? ModelProblem)?.message ?? "请求失败或已取消，请检查网络与服务配置。"],nil)
            }
        }
    }
    private func call(_ b:[String:Any]) async throws -> Any {
        let op=b["op"] as? String ?? ""
        if op=="patch" || op=="clear" {
            let key=op=="clear" ? "storage":b["key"] as? String ?? ""
            guard ["storage","settings","variables"].contains(key) else {throw ModelProblem("存储区域无效")}
            var data=vault.values(id,key:key)
            if op=="clear" {data=data.filter{$0.key.hasPrefix("__spring_file__:")}}
            else {
                guard let k=b["k"] as? String,!k.isEmpty,k.utf8.count<=4096 else {throw ModelProblem("存储键无效")}
                if key=="variables" {try require("variable")}
                if k.hasPrefix("__spring_file__:") {try require("file")}
                data[k]=(b["removing"] as? Bool == true) ? nil:b["field"]
            }
            try vault.set(id,key:key,value:data)
            return true
        }
        if op=="network" {
            try require("network")
            let domains=vault.control(id,"domains")
            guard let url=PluginTransport.allowed(b["url"] as? String ?? "",domains:domains)
            else {throw ModelProblem("请在插件详情的联网范围中添加该 HTTPS 域名")}
            var request=URLRequest(url:url,timeoutInterval:150)
            let method=(b["method"] as? String ?? "GET").uppercased()
            guard ["GET","POST","PUT","PATCH","DELETE","HEAD"].contains(method) else {throw ModelProblem("不支持此请求方法")}
            request.httpMethod=method
            for (k,v) in b["headers"] as? [String:String] ?? [:] {
                guard ["accept","authorization","content-type","x-api-key","x-goog-api-key","anthropic-version"].contains(k.lowercased()),
                      !v.contains("\n"),!v.contains("\r") else {continue}
                request.setValue(v,forHTTPHeaderField:k)
            }
            if let body=b["body"] as? String,method != "GET",method != "HEAD" {
                guard body.utf8.count<=24*1024*1024 else {throw ModelProblem("请求体太大")}
                request.httpBody=Data(body.utf8)
            }
            let (data,r)=try await PluginTransport.load(request)
            try require("network")
            guard vault.control(id,"domains")==domains else {throw ModelProblem("联网授权已变更")}
            return ["base64":data.base64EncodedString(),"status":r.statusCode,"headers":["content-type":r.mimeType ?? "application/octet-stream"]] as [String:Any]
        }
        if op=="generate" || op=="image" {
            try require("generate")
            let hub=ModelHub.shared
            let prompt=b["prompt"] as? String ?? ""
            guard !prompt.isEmpty,prompt.utf8.count<=512*1024 else {throw ModelProblem("生成提示词为空或过长")}
            if op=="generate" {
                let actor=launch.key.map{ChatArchive.shared.speaker($0)} ?? 0
                guard let r=try hub.request(actor:actor,messages:[["role":"user","content":prompt]],streaming:false) else {
                    throw ModelProblem("请在模型设置中启用接口")
                }
                var answer=""
                do {try await RoleTransport.send(r,streaming:false){answer+=$0}}
                catch {throw ModelProblem("文本模型请求未成功，请检查模型配置或余额。")}
                try require("generate")
                return answer
            }
            try require("file")
            guard let link=hub.settings.links.first(where:{$0.id.uuidString==vault.control(id,"image")}) else {
                throw ModelProblem("请在插件详情选择图片模型")
            }
            let secret=try hub.secret(link,typed:"",forget:false)
            var r=try link.baseRequest(secret:secret)
            let root=try link.endpoint().deletingLastPathComponent().deletingLastPathComponent()
            r.url=root.path.hasSuffix("/images/generations") ? root:root.appendingPathComponent("images/generations")
            var body:[String:Any]=["model":link.model,"prompt":prompt,"n":1,"response_format":"b64_json"]
            if let options=b["options"] as? [String:Any] {
                if let size=options["size"] as? String {body["size"]=size}
                else if let w=options["width"] as? Int,let h=options["height"] as? Int {body["size"]="\(w)x\(h)"}
            }
            r.httpBody=try JSONSerialization.data(withJSONObject:body)
            r.setValue("application/json",forHTTPHeaderField:"Content-Type")
            let (data,http)=try await PluginTransport.load(r)
            try require("generate");try require("file")
            guard vault.control(id,"image")==link.id.uuidString,(200..<300).contains(http.statusCode),
                  let json=try JSONSerialization.jsonObject(with:data) as? [String:Any],
                  let samples=json["data"] as? [[String:Any]],let encoded=samples.first?["b64_json"] as? String
            else {throw ModelProblem("图片接口未返回 b64_json 数据，请检查模型配置")}
            return try await media(encoded)
        }
        if op.hasPrefix("media") {
            try require("file")
            if op=="mediaSave",let text=b["data"] as? String {return try await media(text)}
            guard let path=b["path"] as? String,path.hasPrefix("files/global/") else {throw ModelProblem("无效的插件图片")}
            let file=try vault.media(id,path:path)
            if op=="mediaExists" {return FileManager.default.fileExists(atPath:file.path)}
            if op=="mediaRemove" {try FileManager.default.removeItem(at:file);return true}
            let raw=try await Task.detached(priority:.utility){try Data(contentsOf:file)}.value
            try require("file")
            let mime=raw.starts(with:[0xff,0xd8]) ? "jpeg":raw.starts(with:[0x52,0x49]) ? "webp":"png"
            let prefix=b["asURL"] as? Bool == true ? "data:image/\(mime);base64,":""
            return prefix+raw.base64EncodedString()
        }
        guard let key=launch.key else {throw ModelProblem("请从聊天中打开插件")}
        if op=="presetImport",let text=b["text"] as? String {
            try require("preset")
            return try Compendium.installPreset(text,room:key.room)
        }
        if op=="presetActivate",let pid=b["id"] as? String {
            try require("preset");try require("chat")
            try Compendium.selectPreset(pid,room:key.room)
            return true
        }
        if op=="messageUpdate" {
            try require("message")
            let archive=ChatArchive.shared
            guard vault.control(id,"write")=="yes" else {throw ModelProblem("请在插件详情开启修改角色消息")}
            guard !archive.busy.contains(key),let mid=b["id"] as? String, let value=b["content"] as? String,
                  value.utf8.count<=2_000_000,var tape=archive.threads[key],
                  let n=tape.turns.firstIndex(where:{$0["id"]==mid}),tape.turns[n]["role"]=="assistant",
                  let prior=tape.turns[n]["content"],prior==b["previous"] as? String,
                  launch.messageID==nil || launch.messageID==mid else {throw ModelProblem("消息已更新、已删除或正在生成，请重新打开插件")}
            if value==prior {return true}
            let actor=tape.turns[n]["actor"].flatMap(Int.init) ?? archive.speaker(key)
            var rendered=RoleText.display(Compendium.display(value,world:key.world),actor:actor,cast:app.cast)
            guard let first=tape.pieces.firstIndex(where:{$0.turnID==mid}),!rendered.isEmpty else {throw ModelProblem("不能用空内容覆盖原消息")}
            if tape.turns[n]["pluginOriginal"]==nil {tape.turns[n]["pluginOriginal"]=prior}
            tape.turns[n]["content"]=value
            for i in rendered.indices {rendered[i].turnID=mid}
            tape.pieces.removeAll{$0.turnID==mid}
            tape.pieces.insert(contentsOf:rendered,at:first)
            archive.replace(key,with:tape)
            return true
        }
        throw ModelProblem("插件操作未接入")
    }
    private func media(_ base64:String) async throws -> String {
        let path="files/global/"+UUID().uuidString+".png"
        let file=try vault.media(id,path:path)
        try await PluginTransport.store(base64,at:file)
        try require("file")
        return path
    }
}

#if PREVIEW_CAPTURE
enum PluginRPCChecks {
    static func check() throws {
        guard PluginTransport.allowed("https://example.org/path",domains:"example.org") != nil,
              PluginTransport.allowed("https://not.example.org",domains:"example.org")==nil,
              PluginTransport.allowed("http://example.org/",domains:"example.org")==nil,
              PluginTransport.allowed("https://127.0.0.1",domains:"127.0.0.1")==nil,
              PluginTransport.allowed("https://example.org:853",domains:"example.org")==nil else {throw ModelProblem("插件网络范围校验失败")}
    }
}
#endif
