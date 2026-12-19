import Foundation
import Compression

/// Bounded, in-memory ZIP reader. Member names never become filesystem paths.
enum ImportZip {
    private static let limit = 8 * 1024 * 1024
    private static let malformed = ModelProblem("ZIP 目录或文件内容损坏，请重新导出。")
    private static let unsafe = ModelProblem("ZIP 中有不安全的路径、重复文件名或特殊文件，请重新打包。")
    private static let sizeError = ModelProblem("ZIP 与解压后的文件总量均须在 8 MB 以内。")
    private static let partsError = ModelProblem("暂不支持分卷或 ZIP64，请使用普通 ZIP。")
    private static let crcTable: [UInt32] = (0..<256).map { n in
        var x = UInt32(n)
        for _ in 0..<8 {
            x = (x & 1 == 1) ? (x >> 1) ^ 0xedb88320 : (x >> 1)
        }
        return x
    }

    private static func crc(_ data: Data) -> UInt32 {
        var sum = UInt32.max
        for byte in data {
            let slot = Int((sum ^ UInt32(byte)) & 255)
            sum = crcTable[slot] ^ (sum >> 8)
        }
        return ~sum
    }

    private static func inflate(_ bytes: Data, expected: Int) throws -> Data {
        guard !bytes.isEmpty else { throw malformed }
        // One byte beyond the declared count detects overflow even at the exact limit.
        let capacity = expected + 1
        var output = Data(count: capacity)
        try bytes.withUnsafeBytes { (source: UnsafeRawBufferPointer) in
            try output.withUnsafeMutableBytes { (target: UnsafeMutableRawBufferPointer) in
                guard let src = source.bindMemory(to: UInt8.self).baseAddress,
                      let dst = target.bindMemory(to: UInt8.self).baseAddress else { throw malformed }
                let stream = UnsafeMutablePointer<compression_stream>.allocate(capacity: 1)
                defer { stream.deallocate() }
                guard compression_stream_init(stream, COMPRESSION_STREAM_DECODE, COMPRESSION_ZLIB) == COMPRESSION_STATUS_OK else {
                    throw ModelProblem("无法初始化 ZIP 解压器。")
                }
                defer { compression_stream_destroy(stream) }
                stream.pointee.src_ptr = src
                stream.pointee.src_size = source.count
                stream.pointee.dst_ptr = dst
                stream.pointee.dst_size = capacity
                while true {
                    let oldIn = stream.pointee.src_size
                    let oldOut = stream.pointee.dst_size
                    let status = compression_stream_process(stream, Int32(COMPRESSION_STREAM_FINALIZE.rawValue))
                    if status == COMPRESSION_STATUS_END { break }
                    guard status == COMPRESSION_STATUS_OK, stream.pointee.dst_size > 0,
                          oldIn != stream.pointee.src_size || oldOut != stream.pointee.dst_size else { throw malformed }
                }
                guard stream.pointee.src_size == 0, stream.pointee.dst_size == 1 else { throw malformed }
            }
        }
        output.removeLast()
        return output
    }

    static func files(_ data: Data) throws -> [(name:String, data:Data)] {
        let result = try unpack(data, plugin: false)
        guard !result.isEmpty else { throw ModelProblem("ZIP 内没有可读取的 JSON 或 TXT 资料。") }
        return result
    }

    /// No manifest means that the caller must use the ordinary, smaller import limits.
    static func pluginFiles(_ data: Data) throws -> [String:Data]? {
        let result = try unpack(data, plugin: true)
        guard !result.isEmpty else { return nil }
        var files = [String:Data]()
        for (name, bytes) in result {
            guard files.updateValue(bytes, forKey: name) == nil else { throw unsafe }
        }
        return files
    }

    private struct Member {
        let name: String
        let range: Range<Int>
        let method: Int
        let size: Int
        let checksum: UInt32
    }

    private static func unpack(_ data: Data, plugin: Bool) throws -> [(name:String, data:Data)] {
        let maximum = plugin ? 64 * 1024 * 1024 : limit
        let tooLarge = plugin ? ModelProblem("插件包最大 32 MB，解压总量最大 64 MB。") : sizeError
        guard data.count <= (plugin ? 32 * 1024 * 1024 : limit) else { throw tooLarge }
        guard data.count >= 22 else { throw malformed }
        let raw = Array(data)
        // Each call is confined to a previously checked fixed-size header.
        func word(_ i:Int) -> Int { Int(raw[i]) | (Int(raw[i+1]) << 8) }
        func dword(_ i:Int) -> Int { word(i) | (word(i+2) << 16) }

        var end = raw.count - 22
        let lower = max(0, end - 65535)
        while end >= lower {
            if dword(end) == 0x06054b50 && end + 22 + word(end+20) == raw.count { break }
            end -= 1
        }
        guard end >= lower else { throw malformed }
        let count = word(end+10)
        guard word(end+4) == 0, word(end+6) == 0, word(end+8) == count, count != 65535 else { throw partsError }
        guard count <= (plugin ? 1024 : 128) else {
            throw ModelProblem(plugin ? "插件包最多支持 1024 个文件和目录。" : "ZIP 最多支持 128 个文件和目录，请分批导入。")
        }
        let directory = dword(end+16)
        guard directory + dword(end+12) == end else { throw malformed }
        var cursor = directory
        var total = 0
        var used = [Range<Int>]()
        var names = [String:Bool]()
        var members = [Member]()
        for _ in 0..<count {
            try Task.checkCancellation()
            let c = cursor
            guard c + 46 <= end, dword(c) == 0x02014b50 else { throw malformed }
            let flags = word(c+8)
            let method = word(c+10)
            let packed = dword(c+20), expanded = dword(c+24)
            let nameSize = word(c+28)
            let header = dword(c+42)
            cursor = c + 46 + nameSize + word(c+30) + word(c+32)
            guard cursor <= end, nameSize > 0, nameSize <= 1024 else { throw malformed }
            guard word(c+34) == 0, packed != 0xffffffff, expanded != 0xffffffff, header != 0xffffffff else { throw partsError }
            guard flags & 0x2041 == 0 else { throw ModelProblem("不支持加密 ZIP，请选择未加密的资料包。") }
            guard flags & ~0x080e == 0 else { throw ModelProblem("此 ZIP 格式暂不支持，请使用普通压缩。") }
            guard expanded <= maximum-total else { throw tooLarge }
            total += expanded
            let unixType = word(c+40) & 0xf000
            guard unixType == 0 || unixType == 0x4000 || unixType == 0x8000 else { throw unsafe }
            let nameBytes = raw[(c+46)..<(c+46+nameSize)]
            guard let path = String(bytes:nameBytes, encoding:.utf8) else {
                throw ModelProblem("ZIP 文件名无法识别，请使用 UTF-8 文件名重新压缩。")
            }
            let isDirectory = path.hasSuffix("/")
            let name = isDirectory ? String(path.dropLast()) : path
            let pieces = name.split(separator:"/", omittingEmptySubsequences:false)
            guard !name.isEmpty, !name.contains("\\"), !name.contains(":"),
                  name.rangeOfCharacter(from:.controlCharacters) == nil,
                  pieces.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }),
                  names.updateValue(isDirectory, forKey: name.lowercased()) == nil else { throw unsafe }

            guard header + 30 <= directory, dword(header) == 0x04034b50,
                  word(header+6) == flags, word(header+8) == method, word(header+26) == nameSize else { throw malformed }
            let start = header + 30 + nameSize + word(header+28)
            let stop = start + packed
            guard stop <= directory, raw[(header+30)..<(header+30+nameSize)].elementsEqual(nameBytes) else { throw malformed }
            var recordEnd = stop
            if flags & 8 == 0 {
                guard dword(header+14) == dword(c+16), dword(header+18) == packed, dword(header+22) == expanded else { throw malformed }
            } else if plugin {
                // Streaming ZIP writers put CRC and sizes in a trailing data descriptor.
                func matches(_ index: Int) -> Bool {
                    index + 12 <= directory && dword(index) == dword(c+16) &&
                        dword(index+4) == packed && dword(index+8) == expanded
                }
                if stop + 16 <= directory, dword(stop) == 0x08074b50, matches(stop+4) { recordEnd += 16 }
                else if matches(stop) { recordEnd += 12 }
                else { throw malformed }
                for (local, central) in [(14,16), (18,20), (22,24)] {
                    guard dword(header+local) == 0 || dword(header+local) == dword(c+central) else { throw malformed }
                }
            }
            used.append(header..<recordEnd)
            if plugin {
                guard unixType == 0 || unixType == (isDirectory ? 0x4000 : 0x8000),
                      !isDirectory || (expanded == 0 && dword(c+16) == 0),
                      method != 0 || packed == expanded else { throw malformed }
                if pieces.contains(where: { $0 == "__MACOSX" || $0 == ".DS_Store" || $0.hasPrefix("._") }) { continue }
            } else {
                let ext = (name as NSString).pathExtension.lowercased()
                guard ext == "json" || ext == "txt",
                      !pieces.contains(where: { $0.hasPrefix(".") || $0 == "__MACOSX" }) else { continue }
            }
            if !isDirectory {
                members.append(Member(name: name, range: start..<stop, method: method, size: expanded, checksum: UInt32(dword(c+16))))
            }
        }
        guard cursor == end else { throw malformed }
        used.sort { $0.lowerBound < $1.lowerBound }
        for (before, after) in zip(used, used.dropFirst()) where before.overlaps(after) { throw malformed }

        // Do not inflate arbitrary ZIP attachments during plugin detection.
        var prefix = ""
        if plugin {
            let manifests = members.filter { $0.name.split(separator: "/").last?.lowercased() == "manifest.json" }
            guard let manifest = manifests.first else { return [] }
            guard manifests.count == 1 else { throw ModelProblem("发现多份 manifest.json，请一次导入一个插件。") }
            prefix = String(manifest.name.dropLast("manifest.json".count))
            // Resources will also be addressed by URL. Reject ambiguous paths and file/dir aliases.
            for path in names.keys {
                let pieces = path.components(separatedBy: "/")
                guard pieces.count <= 64,
                      path.range(of: #"[?#]|%[a-f0-9]{2}"#, options: .regularExpression) == nil,
                      pieces.allSatisfy({ $0.trimmingCharacters(in: .whitespacesAndNewlines) == $0 &&
                          !["__proto__", "prototype", "constructor"].contains($0) }) else { throw unsafe }
                var parent = ""
                for piece in pieces.dropLast() {
                    parent += (parent.isEmpty ? "" : "/") + piece
                    if names[parent] == false { throw unsafe }
                }
            }
        }
        var result = [(name:String, data:Data)]()
        for member in members where member.name.hasPrefix(prefix) {
            try Task.checkCancellation()
            let name = String(member.name.dropFirst(prefix.count))
            let input = Data(raw[member.range])
            let decoded: Data
            switch member.method {
            case 0:
                guard input.count == member.size else { throw malformed }
                decoded = input
            case 8:
                decoded = try inflate(input, expected:member.size)
            default:
                throw ModelProblem("仅支持普通 ZIP 的存储或 Deflate 压缩方式。")
            }
            guard decoded.count == member.size, crc(decoded) == member.checksum else {
                throw ModelProblem("ZIP 文件校验失败，请重新下载资料包。")
            }
            if plugin || !decoded.isEmpty { result.append((name,decoded)) }
        }
        return result
    }

    #if PREVIEW_CAPTURE
    /// Build small, stored-only test archives without bundling third-party plugins.
    static func fixture(_ files: [(String, String)]) -> Data {
        func bytes(_ parts: [Int], width: Int) -> Data {
            var data = Data()
            for n in parts {
                for i in 0..<width { data.append(UInt8(truncatingIfNeeded: n >> (8*i))) }
            }
            return data
        }
        var archive = Data(), index = Data()
        for (key, value) in files {
            let name = Data(key.utf8), payload = Data(value.utf8)
            var fields = bytes([20, 0x800, 0, 0, 0], width: 2)
            fields.append(bytes([Int(crc(payload)), payload.count, payload.count], width: 4))
            fields.append(bytes([name.count, 0], width: 2))
            index.append(bytes([0x02014b50], width: 4))
            index.append(bytes([20], width: 2))
            index.append(fields)
            index.append(bytes([0, 0, 0], width: 2))
            index.append(bytes([0, archive.count], width: 4))
            index.append(name)
            archive.append(bytes([0x04034b50], width: 4))
            archive.append(fields)
            archive.append(name)
            archive.append(payload)
        }
        let start = archive.count
        archive.append(index)
        archive.append(bytes([0x06054b50], width: 4))
        archive.append(bytes([0, 0, files.count, files.count], width: 2))
        archive.append(bytes([index.count, start], width: 4))
        archive.append(bytes([0], width: 2))
        return archive
    }

    static func check() throws {
        let compact = Data(base64Encoded:"UEsDBBQAAAgIAAAAIQA2eoRUGgAAABcAAAASAAAA6LWE5paZL+a4oeWPoy5qc29uq1bKS8xNVbJSejl30pMdM57tWPi0f7FSLQBQSwECFAMUAAAICAAAACEANnqEVBoAAAAXAAAAEgAAAAAAAAAAAAAAgAEAAAAA6LWE5paZL+a4oeWPoy5qc29uUEsFBgAAAAABAAEAQAAAAEoAAAAAAA==")!
        let stored = Data(base64Encoded:"UEsDBBQAAAAAAAAAIQA2eoRUFwAAABcAAAAIAAAAbm90ZS50eHR7Im5hbWUiOiLpnZLkuJjmuKHlj6MifVBLAQIUAxQAAAAAAAAAIQA2eoRUFwAAABcAAAAIAAAAAAAAAAAAAACAAQAAAABub3RlLnR4dFBLBQYAAAAAAQABADYAAAA9AAAAAAA=")!
        let invalid = Data(base64Encoded:"UEsDBBQAAAAIAAAAIQA2eoRUGgAAABcAAAALAAAALi4vb3V0Lmpzb26rVspLzE1VslJ6OXfSkx0znu1Y+LR/sVItAFBLAQIUAxQAAAAIAAAAIQA2eoRUGgAAABcAAAALAAAAAAAAAAAAAACAAQAAAAAuLi9vdXQuanNvblBLBQYAAAAAAQABADkAAABDAAAAAAA=")!
        let a = try files(compact)
        let b = try files(stored)
        let expected = Data(#"{"name":"青丘渡口"}"#.utf8)
        guard a.count == 1, a.first?.name == "资料/渡口.json", a.first?.data == expected,
              b.first?.data == expected else { throw ModelProblem("ZIP 读取自测失败。") }
        var corrupt = stored
        corrupt[39] ^= 1
        var excessive = compact
        excessive[74+27] = 1
        for bad in [invalid, corrupt, excessive, Data(stored.dropLast())] {
            if (try? files(bad)) != nil { throw ModelProblem("ZIP 校验自测失败。") }
        }
    }
    #endif
}
