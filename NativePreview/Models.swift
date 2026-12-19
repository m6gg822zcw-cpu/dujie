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
    func link(for actor: Int) -> ModelLink? {
        let id = (multi ? settings.roles[actor] : nil) ?? settings.primary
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
    func body(actor: Int, messages: [[String: String]], streaming: Bool, pretty: Bool = false) throws -> Data {
        guard let choice = link(for: actor) else { throw ModelProblem("请先选择模型接口。") }
        var json: [String: Any] = ["model": choice.model, "stream": streaming, "messages": messages]
        for (key, value) in Compendium.parameters { json[key] = value }
        return try JSONSerialization.data(withJSONObject: json, options: pretty ? [.prettyPrinted, .sortedKeys] : [])
    }
    func request(actor: Int, messages: [[String: String]], streaming: Bool) throws -> URLRequest? {
        guard enabled else { return nil }
        guard let choice = link(for: actor) else { throw ModelProblem("请在「我的」里配置模型接口。") }
        let token = choice.keyed ? try ModelCredentials.read(choice.id) : ""
        var r = try choice.baseRequest(secret: token)
        r.httpBody = try body(actor: actor, messages: messages, streaming: streaming)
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
    }
    static func parse(_ raw: String) throws -> Chunk {
        if raw.trimmingCharacters(in: .whitespacesAndNewlines) == "[DONE]" { return Chunk(finished: true) }
        guard let payload = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any] else {
            throw ModelProblem("接口没有返回有效的聊天数据。")
        }
        if payload["error"] != nil && !(payload["error"] is NSNull) {
            throw ModelProblem("接口返回错误，请检查模型、密钥与参数。")
        }
        guard let choice = (payload["choices"] as? [[String: Any]])?.first else { return Chunk() }
        let data = (choice["delta"] ?? choice["message"]) as? [String: Any]
        let content = data?["content"] ?? choice["text"]
        let pieces = content as? [[String: Any]]
        let text = (content as? String) ?? pieces?.compactMap { $0["text"] as? String }.joined() ?? ""
        return Chunk(text: text, finished: choice["finish_reason"] as? String != nil)
    }

    static func send(_ request: URLRequest, streaming: Bool, onText: @escaping @MainActor (String) -> Void) async throws {
        let (bytes, response) = try await session.bytes(for: request)
        defer { bytes.task.cancel() }
        try check(response)
        var sawSSE = false
        var sent = false
        var buffer = ""
        var length = 0
        var pending = ""
        var last = ContinuousClock.now
        for try await line in bytes.lines {
            try Task.checkCancellation()
            length += line.utf8.count
            guard length <= 32 * 1024 * 1024 else { throw ModelProblem("单次回复过长，请缩短输出。") }
            if line.isEmpty || line.hasPrefix(":") || line.hasPrefix("event:") || line.hasPrefix("id:") || line.hasPrefix("retry:") { continue }
            guard line.hasPrefix("data:") else {
                if !sawSSE { buffer += line }
                continue
            }
            sawSSE = true
            let value = String(line.dropFirst(5)).trimmingCharacters(in: .whitespaces)
            if value.isEmpty { continue }
            let item = try parse(value)
            pending += item.text
            if streaming, !pending.isEmpty, !sent || last.duration(to: .now) >= .milliseconds(32) {
                try Task.checkCancellation()
                await onText(pending)
                pending = ""
                sent = true
                last = .now
            }
            if item.finished { break }
        }
        try Task.checkCancellation()
        if !sawSSE, !buffer.isEmpty { pending = try parse(buffer).text }
        if !pending.isEmpty { await onText(pending); sent = true }
        if !sent { throw ModelProblem("模型没有返回对白或正文，请检查模型和请求格式。") }
    }
}
