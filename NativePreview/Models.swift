import Foundation
import Security
import Combine

struct ModelProblem: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

struct ModelLink: Codable, Identifiable {
    var id = UUID()
    var label = ""
    var address = ""
    var model = ""
    var keyed = false

    func endpoint(models: Bool = false) throws -> URL {
        let raw = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard var c = URLComponents(string: raw), c.scheme?.lowercased() == "https",
              let host = c.host, !host.isEmpty, c.port != 0,
              c.user == nil, c.password == nil, c.query == nil, c.fragment == nil else {
            throw ModelProblem("请输入 HTTPS 接口地址，密钥请单独填写。")
        }
        var path = c.percentEncodedPath
        while path.hasSuffix("/") { path.removeLast() }
        let full = path.hasSuffix("/chat/completions")
        if full { path.removeLast("/chat/completions".count) }
        if path.isEmpty && !full { path = "/v1" }
        c.percentEncodedPath = path + (models ? "/models" : "/chat/completions")
        guard let url = c.url else { throw ModelProblem("请检查接口地址。") }
        return url
    }

    func baseRequest(models: Bool = false, secret: String) throws -> URLRequest {
        var r = URLRequest(url: try endpoint(models: models), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: models ? 30 : 150)
        r.httpMethod = models ? "GET" : "POST"
        if !secret.isEmpty {
            guard !secret.contains(where: { $0.isWhitespace || $0.isNewline }) else {
                throw ModelProblem("密钥中不能有空格或换行。")
            }
            r.setValue("Bearer " + secret, forHTTPHeaderField: "Authorization")
        }
        return r
    }
}

private enum ModelCredentials {
    static func query(_ id: UUID) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: (Bundle.main.bundleIdentifier ?? "chunting") + ".model",
         kSecAttrAccount as String: id.uuidString]
    }
    static func write(_ value: String, to id: UUID) throws {
        let q = query(id)
        if value.isEmpty {
            let status = SecItemDelete(q as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw ModelProblem("无法移除钥匙串中的密钥。") }
            return
        }
        let data: [String: Any] = [
            kSecValueData as String: Data(value.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        var status = SecItemUpdate(q as CFDictionary, data as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(q.merging(data, uniquingKeysWith: { _, new in new }) as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw ModelProblem("无法保存密钥，请检查设备解锁状态与应用签名。") }
    }
    static func read(_ id: UUID) throws -> String {
        var q = query(id)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess,
              let bytes = result as? Data, let value = String(data: bytes, encoding: .utf8), !value.isEmpty else {
            throw ModelProblem("无法读取密钥，请解锁设备或重新填写。")
        }
        return value
    }
}

@MainActor
final class ModelHub: ObservableObject {
    static let shared = ModelHub()
    private static let storage = "spring.connections.v1"
    struct Settings: Codable {
        var enabled = false
        var multi = false
        var links: [ModelLink] = []
        var primary: UUID?
        var roles: [Int: UUID] = [:]
    }
    @Published var settings: Settings {
        didSet {
            if let encoded = try? JSONEncoder().encode(settings) {
                UserDefaults.standard.set(encoded, forKey: Self.storage)
            }
        }
    }
    private init() {
        settings = UserDefaults.standard.data(forKey: Self.storage)
            .flatMap { try? JSONDecoder().decode(Settings.self, from: $0) } ?? Settings()
    }
    var enabled: Bool { settings.enabled }
    var multi: Bool {
        get { settings.multi }
        set { if newValue != settings.multi { settings.multi = newValue } }
    }
    func link(for actor: Int, multi: Bool? = nil) -> ModelLink? {
        let id = ((multi ?? self.multi) ? settings.roles[actor] : nil) ?? settings.primary
        return settings.links.first { $0.id == id }
    }
    func secret(_ link: ModelLink, typed: String, forget: Bool) throws -> String {
        let key = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard key.isEmpty, !forget, let previous = settings.links.first(where: { $0.id == link.id }), previous.keyed else {
            return key
        }
        guard try previous.endpoint() == link.endpoint() else {
            throw ModelProblem("修改地址后请重新填写密钥，或选择移除原密钥。")
        }
        return try ModelCredentials.read(link.id)
    }
    func save(_ draft: ModelLink, typed: String, forget: Bool) throws {
        var item = draft
        item.label = item.label.trimmingCharacters(in: .whitespacesAndNewlines)
        item.address = item.address.trimmingCharacters(in: .whitespacesAndNewlines)
        item.model = item.model.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !item.label.isEmpty, !item.model.isEmpty else { throw ModelProblem("请填写接口名称和模型 ID。") }
        let secret = try self.secret(item, typed: typed, forget: forget)
        _ = try item.baseRequest(secret: secret)
        var state = settings
        if !secret.isEmpty || item.keyed { try ModelCredentials.write(secret, to: item.id) }
        item.keyed = !secret.isEmpty
        if let index = state.links.firstIndex(where: { $0.id == item.id }) {
            state.links[index] = item
        } else { state.links.append(item) }
        if state.primary == nil { state.primary = item.id }
        settings = state
    }
    func remove(_ link: ModelLink) throws {
        if link.keyed { try ModelCredentials.write("", to: link.id) }
        var state = settings
        state.links.removeAll { $0.id == link.id }
        let used = state.primary == link.id || state.roles.values.contains(link.id)
        state.roles = state.roles.filter { $0.value != link.id }
        if state.primary == link.id { state.primary = state.links.first?.id }
        if used || state.links.isEmpty { state.enabled = false }
        settings = state
    }
    func body(actor: Int, messages: [[String: String]], streaming: Bool, pretty: Bool = false, multi: Bool? = nil) throws -> Data {
        guard let choice = link(for: actor, multi: multi) else { throw ModelProblem("请先选择模型接口。") }
        var json: [String: Any] = ["model": choice.model, "stream": streaming, "messages": messages]
        for (key, value) in Compendium.parameters { json[key] = value }
        return try JSONSerialization.data(withJSONObject: json, options: pretty ? [.prettyPrinted, .sortedKeys] : [])
    }
    func request(actor: Int, messages: [[String: String]], streaming: Bool, multi: Bool? = nil) throws -> URLRequest? {
        guard enabled else { return nil }
        guard let choice = link(for: actor, multi: multi) else { throw ModelProblem("请在「我的」里配置模型接口。") }
        let token = choice.keyed ? try ModelCredentials.read(choice.id) : ""
        var r = try choice.baseRequest(secret: token)
        r.httpBody = try body(actor: actor, messages: messages, streaming: streaming, multi: multi)
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.setValue(streaming ? "text/event-stream" : "application/json", forHTTPHeaderField: "Accept")
        return r
    }
}

// The user authorizes one endpoint. Never forward its bearer token or private messages to a redirect.
private final class ModelSessionDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

enum RoleTransport {
    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        return URLSession(configuration: config, delegate: ModelSessionDelegate(), delegateQueue: nil)
    }()

    private static func check(_ response: URLResponse) throws {
        guard let http = response as? HTTPURLResponse else { throw ModelProblem("没有收到有效的 HTTP 响应。") }
        switch http.statusCode {
        case 200...299: return
        case 300...399: throw ModelProblem("接口发生重定向，请填写最终 HTTPS 地址。")
        case 401,403: throw ModelProblem("接口拒绝访问，请检查密钥和模型权限。")
        case 404: throw ModelProblem("接口地址或模型未找到，请检查路径与模型 ID。")
        case 429: throw ModelProblem("请求过于频繁或额度不足，请稍后再试。")
        default: throw ModelProblem("模型请求失败（HTTP \(http.statusCode)），请检查接口及参数。")
        }
    }

    static func models(_ request: URLRequest) async throws -> [String] {
        let (data, response) = try await session.data(for: request)
        try Task.checkCancellation()
        try check(response)
        let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        let list = root?["data"] as? [[String: Any]] ?? []
        let names = Set(list.compactMap { $0["id"] as? String }.filter { !$0.isEmpty }).sorted()
        guard !names.isEmpty else { throw ModelProblem("未读取到模型列表，可直接填写模型 ID。") }
        return names
    }

    struct Chunk {
        var text = ""
        var finished = false
        var reason = ""
        var usage: Int?
        var charge: Double?
    }
    static func parse(_ raw: String) throws -> Chunk {
        if raw.trimmingCharacters(in: .whitespacesAndNewlines) == "[DONE]" { return Chunk(finished: true, reason:"done") }
        guard let payload = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any] else {
            throw ModelProblem("接口没有返回有效的聊天数据。")
        }
        if payload["error"] != nil && !(payload["error"] is NSNull) {
            throw ModelProblem("接口返回错误，请检查模型、密钥与参数。")
        }
        let counters = payload["usage"] as? [String:Any]
        let usage = counters?["total_tokens"] as? Int
        let charge = counters?["cost"] as? Double
        guard let choice = (payload["choices"] as? [[String: Any]])?.first else { return Chunk(usage:usage,charge:charge) }
        let data = (choice["delta"] ?? choice["message"]) as? [String: Any]
        let content = data?["content"] ?? choice["text"]
        let pieces = content as? [[String: Any]]
        let text = (content as? String) ?? pieces?.compactMap { $0["text"] as? String }.joined() ?? ""
        let reason = choice["finish_reason"] as? String ?? ""
        return Chunk(text:text, finished:!reason.isEmpty, reason:reason, usage:usage,charge:charge)
    }

    // Parse wire bytes directly. Some line sequences collapse the empty line
    // that separates events, and a single UTF-8 character can span packets.
    struct EventReader {
        init() {}
        var eventStream = false
        private var line = Data()
        private var fields = [String]()
        private var whole = Data()
        private var afterCR = false
        private var seen = 0
        private var first = true
        mutating func consume(_ byte:UInt8) throws -> Chunk? {
            seen += 1
            guard seen <= 32 * 1024 * 1024 else {throw ModelProblem("单次回复超过 32 MB。")}
            if afterCR && byte==10 {afterCR=false;return nil}
            afterCR = byte==13
            if byte==10 || byte==13 {return try completeLine()}
            line.append(byte)
            return nil
        }
        private mutating func completeLine() throws -> Chunk? {
            guard var string=String(data:line,encoding:.utf8) else {throw ModelProblem("接口返回的内容不是有效的 UTF-8。")}
            line.removeAll(keepingCapacity:true)
            if first {
                first=false
                if string.first=="\u{feff}" {string.removeFirst()}
            }
            if string.isEmpty {return try dispatch()}
            if string.hasPrefix(":") || string.hasPrefix("event:") || string.hasPrefix("retry:") || string.hasPrefix("id:") {
                eventStream=true
                return nil
            }
            if string.hasPrefix("data:") || string=="data" {
                eventStream=true
                var value=string.dropFirst(5)
                if value.first==" " {value=value.dropFirst()}
                // Also accept legacy gateways without a blank separator when
                // the preceding line is already a complete JSON object.
                var pending:Chunk?
                if !fields.isEmpty && (value.first=="{" || value=="[DONE]"),
                   let prior=try? RoleTransport.parse(fields.joined(separator:"\n")) {
                    pending=prior
                    fields.removeAll(keepingCapacity:true)
                }
                fields.append(String(value))
                return pending
            }
            if !eventStream {whole.append(contentsOf:string.utf8);whole.append(10)}
            return nil
        }
        private mutating func dispatch() throws -> Chunk? {
            guard !fields.isEmpty else {return nil}
            let raw=fields.joined(separator:"\n")
            fields.removeAll(keepingCapacity:true)
            if raw.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {return nil}
            return try RoleTransport.parse(raw)
        }
        mutating func finish() throws -> [Chunk] {
            var out=[Chunk]()
            if !line.isEmpty,let item=try completeLine() {out.append(item)}
            if let item=try dispatch(){out.append(item)}
            if !eventStream && !whole.isEmpty {out.append(try RoleTransport.parse(String(decoding:whole,as:UTF8.self)))}
            return out
        }
    }

    struct Timing {
        var bytes=0
        var firstByte:Int?
        var firstContent:Int?
        var end:Int?
        var mime=""
        var mode=""
        var reason=""
        var usage:Int?
        var charge:Double?
        var events=0
    }
    static func send(_ request: URLRequest, streaming: Bool, onText: @escaping @MainActor (String) -> Void) async throws {
        try await receive(request,streaming:streaming,timing:{_ in},onText:onText)
    }
    static func receive(_ request:URLRequest,streaming:Bool,timing:@escaping @MainActor (Timing)->Void,
                        onText:@escaping @MainActor (String)->Void) async throws {
        let start=ProcessInfo.processInfo.systemUptime
        func elapsed()->Int {Int((ProcessInfo.processInfo.systemUptime-start)*1000)}
        var reader=EventReader()
        var stats=Timing()
        var buffer=""
        var last=0
        var sent=false
        var ended=false
        func emit() async {
            guard !buffer.isEmpty else {return}
            let part=buffer
            buffer=""
            sent=true
            last=elapsed()
            await onText(part)
        }
        func accept(_ piece:Chunk) async {
            if let usage=piece.usage {stats.usage=usage}
            if let charge=piece.charge {stats.charge=charge}
            if ended {return}
            if !piece.text.isEmpty {
                stats.events+=1
                if stats.firstContent==nil {stats.firstContent=elapsed()}
                buffer+=piece.text
                if streaming && (!sent || elapsed()-last>=28) {await emit()}
            }
            if piece.finished {ended=true;stats.reason=piece.reason}
        }
        do {
            let (bytes,response)=try await session.bytes(for:request)
            defer {bytes.task.cancel()}
            try check(response)
            stats.mime=response.mimeType ?? ""
            for try await byte in bytes {
                if stats.firstByte==nil {stats.firstByte=elapsed()}
                if stats.bytes % 4096==0 {try Task.checkCancellation()}
                stats.bytes+=1
                if let piece=try reader.consume(byte) {
                    try Task.checkCancellation()
                    await accept(piece)
                    if piece.reason=="done" {break}
                    if ended {await emit()}
                }
            }
            try Task.checkCancellation()
            if !ended || reader.eventStream {
                for item in try reader.finish() {
                    await accept(item)
                    if item.reason=="done" {break}
                }
            }
            await emit()
            if reader.eventStream && !ended {
                stats.reason="EOF"
                throw ModelProblem("连接结束但没有完成标记，已保留收到的内容。")
            }
            if !reader.eventStream && !ended {stats.reason="JSON"}
            switch stats.reason {
            case "length","max_tokens","max_output_tokens":throw ModelProblem("已到输出长度上限，可保留部分稿或调整参数重试。")
            case "content_filter":throw ModelProblem("模型服务提前结束了输出。")
            case "stop","done","JSON","end_turn","completed","stop_sequence":break
            default:throw ModelProblem("回复未正常完成，已保留部分稿。")
            }
            guard sent else {throw ModelProblem("模型没有返回对白或正文，请检查接口与请求格式。")}
        } catch {
            if !Task.isCancelled {await emit()}
            stats.mode=reader.eventStream ? "SSE":(stats.firstByte==nil ? "无正文":"JSON")
            stats.end=elapsed()
            if stats.reason.isEmpty {stats.reason=Task.isCancelled ? "取消":"出错"}
            await timing(stats)
            throw error
        }
        stats.mode=reader.eventStream ? "SSE":"JSON"
        stats.end=elapsed()
        await timing(stats)
    }
}
