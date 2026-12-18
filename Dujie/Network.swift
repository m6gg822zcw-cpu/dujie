import Foundation

/// Bridge for requests created by the main web engine. Plugin frames must not
/// receive a direct handle to this transport or to the host's request headers.
@MainActor
final class NativeNetwork {
    private let emit: ([String: Any]) -> Void
    private var streams: [String: DJHTTPStream] = [:]

    init(emit: @escaping ([String: Any]) -> Void) {
        self.emit = emit
    }

    func start(_ args: [String: Any]) throws {
        guard let id = args["id"] as? String, !id.isEmpty, id.utf8.count <= 256 else {
            throw DJHTTPFailure("请求编号无效。")
        }
        guard streams[id] == nil else { throw DJHTTPFailure("该请求已在进行中。") }
        guard streams.count < 16 else { throw DJHTTPFailure("同时进行的请求过多，请稍后再试。") }
        let request = try DJHTTPPolicy.request(args)
        let token = UUID()
        let stream = DJHTTPStream(token: token) { [weak self] event in
            DispatchQueue.main.async { [weak self] in
                guard let self = self, self.streams[id]?.token == token else { return }
                if event.terminal { self.streams.removeValue(forKey: id) }
                self.emit(event.payload(id: id))
            }
        }
        streams[id] = stream
        stream.start(request)
    }

    func cancel(_ id: String) {
        guard let stream = streams.removeValue(forKey: id) else { return }
        stream.cancel()
        emit(DJHTTPEvent.error("已取消请求。").payload(id: id))
    }

    func cancelAll() {
        let current = streams
        streams.removeAll()
        for (id, stream) in current {
            stream.cancel()
            emit(DJHTTPEvent.error("已取消请求。").payload(id: id))
        }
    }

    deinit {
        for stream in streams.values { stream.cancel() }
    }
}

private struct DJHTTPFailure: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

private enum DJHTTPPolicy {
    static let sizeLimit = 32 * 1024 * 1024
    static let loopback: Set<String> = ["localhost", "127.0.0.1", "::1", "[::1]"]
    static let blockedRequestHeaders: Set<String> = [
        "host", "cookie", "cookie2", "content-length", "connection", "keep-alive",
        "transfer-encoding", "upgrade", "te", "trailer", "proxy-authorization",
        "proxy-connection", "forwarded", "x-forwarded-host", "x-forwarded-for"
    ]
    static let privateResponseHeaders: Set<String> = [
        "set-cookie", "set-cookie2", "authorization", "proxy-authorization", "x-api-key",
        "x-goog-api-key", "www-authenticate", "proxy-authenticate"
    ]
    static let headerCharacters = CharacterSet(charactersIn:
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#$%&'*+-.^_`|~"
    )

    static func request(_ args: [String: Any]) throws -> URLRequest {
        guard let address = args["url"] as? String, address.utf8.count <= 16384,
              address.rangeOfCharacter(from: CharacterSet.whitespacesAndNewlines.union(.controlCharacters)) == nil,
              !address.contains("\\"),
              let components = URLComponents(string: address),
              let scheme = components.scheme?.lowercased(),
              let host = components.host?.lowercased(), !host.isEmpty,
              components.user == nil, components.password == nil, components.fragment == nil,
              components.percentEncodedHost?.contains("%") != true,
              components.port.map({ (1...65535).contains($0) }) ?? true,
              scheme == "https" || (scheme == "http" && loopback.contains(host)),
              let url = components.url, !url.isFileURL else {
            throw DJHTTPFailure("请使用有效的 HTTPS 地址。仅允许本机回环地址使用 HTTP。")
        }
        let method = (args["method"] as? String ?? "GET").uppercased()
        guard ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].contains(method) else {
            throw DJHTTPFailure("不支持此请求方法。")
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData,
                                 timeoutInterval: method == "GET" || method == "HEAD" ? 30 : 120)
        request.httpMethod = method
        request.httpShouldHandleCookies = false
        if let object = args["headers"], !(object is NSNull) {
            guard let fields = object as? [String: String], fields.count <= 128 else {
                throw DJHTTPFailure("请求头格式无效。")
            }
            var seen = Set<String>()
            var size = 0
            for (name, value) in fields {
                let key = name.lowercased()
                size += name.utf8.count + value.utf8.count
                guard !name.isEmpty, name.utf8.count <= 256, size <= 65536,
                      name.rangeOfCharacter(from: headerCharacters.inverted) == nil,
                      !blockedRequestHeaders.contains(key), seen.insert(key).inserted,
                      value.rangeOfCharacter(from: .controlCharacters) == nil else {
                    throw DJHTTPFailure("请求头无效、重复或属于系统保留字段。")
                }
                request.setValue(value, forHTTPHeaderField: name)
            }
        }
        if let body = args["body"], !(body is NSNull) {
            guard let text = body as? String, text.utf8.count <= sizeLimit else {
                throw DJHTTPFailure("请求内容必须为文本且不超过 32 MiB。")
            }
            if method == "GET" || method == "HEAD" {
                guard text.isEmpty else { throw DJHTTPFailure("此方法不支持请求体。") }
            } else {
                request.httpBody = Data(text.utf8)
            }
        }
        // Compression intermediaries can withhold small SSE events until an
        // entire block is ready. Negotiate uncompressed data only for streams.
        if request.value(forHTTPHeaderField: "Accept")?.lowercased() == "text/event-stream" {
            if request.value(forHTTPHeaderField: "Accept-Encoding") == nil {
                request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
            }
            if request.value(forHTTPHeaderField: "Cache-Control") == nil {
                request.setValue("no-cache, no-transform", forHTTPHeaderField: "Cache-Control")
            }
        }
        return request
    }

    // Native error descriptions can include a URL or provider credentials.
    static func message(_ error: Error) -> String {
        switch (error as? URLError)?.code {
        case .cancelled: return "已取消请求。"
        case .timedOut: return "请求超时，请稍后重试。"
        case .notConnectedToInternet, .networkConnectionLost: return "网络已断开，请检查连接。"
        case .cannotFindHost, .dnsLookupFailed, .cannotConnectToHost: return "无法连接到接口，请检查服务地址。"
        case .secureConnectionFailed, .serverCertificateHasBadDate, .serverCertificateUntrusted,
             .serverCertificateHasUnknownRoot, .serverCertificateNotYetValid:
            return "无法验证服务器的安全连接。"
        default: return "接口请求失败，请检查网络或服务配置。"
        }
    }
}

private enum DJHTTPEvent: Sendable {
    case headers(Int, [String: String])
    case data(String)
    case done
    case error(String)

    var terminal: Bool {
        switch self {
        case .done, .error: return true
        default: return false
        }
    }

    func payload(id: String) -> [String: Any] {
        switch self {
        case let .headers(status, fields):
            return ["id": id, "kind": "headers", "status": status, "headers": fields]
        case let .data(base64):
            return ["id": id, "kind": "data", "data": base64]
        case .done:
            return ["id": id, "kind": "done"]
        case let .error(message):
            return ["id": id, "kind": "error", "message": message]
        }
    }
}

/// All mutable state, including timer flushes and cancellation, lives on queue.
/// The delegate OperationQueue uses that same serial dispatch queue.
private final class DJHTTPStream: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    let token: UUID
    private let queue = DispatchQueue(label: "dujie.http.stream", qos: .userInitiated)
    private let send: @Sendable (DJHTTPEvent) -> Void
    private let blockSize = 96 * 1024
    private var session: URLSession?
    private var receivedHeaders = false
    private var eventStream = false
    private var ended = false
    private var flushPending = false
    private var count = 0
    private var buffer = Data()

    init(token: UUID, send: @escaping @Sendable (DJHTTPEvent) -> Void) {
        self.token = token
        self.send = send
        super.init()
    }

    func start(_ request: URLRequest) {
        queue.async { [self] in
            guard !ended else { return }
            let configuration = URLSessionConfiguration.ephemeral
            configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
            configuration.httpShouldSetCookies = false
            configuration.httpCookieStorage = nil
            configuration.urlCredentialStorage = nil
            configuration.urlCache = nil
            configuration.waitsForConnectivity = false
            configuration.timeoutIntervalForRequest = request.timeoutInterval
            configuration.timeoutIntervalForResource = request.timeoutInterval == 30 ? 90 : 600
            let delegates = OperationQueue()
            delegates.maxConcurrentOperationCount = 1
            delegates.underlyingQueue = queue
            let client = URLSession(configuration: configuration, delegate: self, delegateQueue: delegates)
            session = client
            client.dataTask(with: request).resume()
        }
    }

    func cancel() {
        queue.async { [self] in
            guard !ended else { return }
            ended = true
            buffer = Data()
            session?.invalidateAndCancel()
            session = nil
        }
    }

    private func fail(_ reason: String) {
        guard !ended else { return }
        ended = true
        buffer = Data()
        send(.error(reason))
        session?.invalidateAndCancel()
        session = nil
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
        fail("接口发生重定向，请直接填写最终服务地址。")
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void) {
        guard !ended, !receivedHeaders, let http = response as? HTTPURLResponse else {
            completionHandler(.cancel)
            fail("接口返回了无效的 HTTP 响应。")
            return
        }
        guard !(300...399).contains(http.statusCode) else {
            completionHandler(.cancel)
            fail("接口发生重定向，请直接填写最终服务地址。")
            return
        }
        guard http.expectedContentLength <= Int64(DJHTTPPolicy.sizeLimit) else {
            completionHandler(.cancel)
            fail("接口响应超过 32 MiB。")
            return
        }
        var fields: [String: String] = [:]
        for (key, value) in http.allHeaderFields {
            guard let name = key as? String, let text = value as? String,
                  !DJHTTPPolicy.privateResponseHeaders.contains(name.lowercased()) else { continue }
            fields[name] = text
        }
        eventStream = http.mimeType?.lowercased() == "text/event-stream" ||
            dataTask.originalRequest?.value(forHTTPHeaderField: "Accept")?.lowercased() == "text/event-stream"
        receivedHeaders = true
        send(.headers(http.statusCode, fields))
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard !ended, receivedHeaders, !data.isEmpty else { return }
        guard data.count <= DJHTTPPolicy.sizeLimit - count else {
            fail("接口响应超过 32 MiB。")
            return
        }
        count += data.count
        buffer.append(data)
        // Send the first bytes immediately. Coalesce follow-up fragments while
        // keeping the deadline fixed even if more packets arrive continuously.
        if buffer.count >= blockSize || (eventStream && count == data.count) { flush() }
        if !buffer.isEmpty && !flushPending {
            flushPending = true
            queue.asyncAfter(deadline: .now() + .milliseconds(eventStream ? 24 : 40)) { [weak self] in
                guard let self = self else { return }
                self.flushPending = false
                self.flush()
            }
        }
    }

    private func flush() {
        guard !ended, !buffer.isEmpty else { return }
        for start in stride(from: buffer.startIndex, to: buffer.endIndex, by: blockSize) {
            let end = min(start + blockSize, buffer.endIndex)
            send(.data(buffer[start..<end].base64EncodedString()))
        }
        buffer.removeAll(keepingCapacity: buffer.count <= blockSize * 2)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard !ended else { return }
        if let error = error {
            fail(DJHTTPPolicy.message(error))
            return
        }
        guard receivedHeaders else {
            fail("未收到 HTTP 响应。")
            return
        }
        flush()
        ended = true
        send(.done)
        session.finishTasksAndInvalidate()
        self.session = nil
    }
}
