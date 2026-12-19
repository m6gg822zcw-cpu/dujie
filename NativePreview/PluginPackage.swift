import Foundation
import CoreFoundation

struct PluginAction: Identifiable {
    let id: String
    let label: String
    let kind: String
}

struct PluginFragment: Identifiable {
    let id: String
    let src: String
    let mount: String
}

/// Parsing an import never executes a script or loads a web view.
struct PluginPackage {
    let id: String
    let name: String
    let version: String
    let author: String
    let summary: String
    let spec: Int
    let permissions: [String]
    let actions: [PluginAction]
    let fragments: [PluginFragment]
    let schema: [[String:Any]]
    let defaults: [String:Any]
    let manifest: [String:Any]
    let translations: [String:String]
    let entries: [String]
    let files: [String:Data]
    let raw: Data

    static func parse(_ data: Data) throws -> PluginPackage {
        guard let files = try ImportZip.pluginFiles(data) else {
            throw ModelProblem("未找到 manifest.json，请选择完整的 .tpg 或插件 ZIP。")
        }
        return try identify(readManifest(in: files), files: files, raw: data)
    }

    static func detect(_ data: Data) throws -> PluginPackage? {
        guard let files = try ImportZip.pluginFiles(data) else { return nil }
        let object = try readManifest(in: files)
        // Generic data archives may have an unrelated manifest.json.
        let markers = ["specVersion", "entry", "scripts", "contributes", "permissions"]
        guard markers.contains(where: { object[$0] != nil }) ||
                (object["id"] != nil && object["name"] != nil && object["version"] != nil && object["settings"] != nil)
        else { return nil }
        return try identify(object, files: files, raw: data)
    }

    private typealias Object = [String:Any]

    private static func readManifest(in files: [String:Data]) throws -> Object {
        guard let key = files.keys.first(where: { $0.lowercased() == "manifest.json" }),
              let bytes = files[key] else { throw ModelProblem("未找到插件清单 manifest.json。") }
        return try json(bytes, name: key)
    }

    private static func clean(_ value: Any?) -> String {
        (value as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func safe(_ key: String) -> Bool {
        !key.isEmpty && !["__proto__", "prototype", "constructor"].contains(key) &&
            key.rangeOfCharacter(from: .controlCharacters) == nil
    }

    private static func json(_ bytes: Data, name: String) throws -> Object {
        guard bytes.count <= 2 * 1024 * 1024 else { throw ModelProblem("\(name) 超过 2 MB。") }
        guard let value = try? JSONSerialization.jsonObject(with: bytes), let object = value as? Object else {
            throw ModelProblem("\(name) 应是 JSON 对象，请重新导出插件。")
        }
        var visits = 0
        func validate(_ node: Any, depth: Int) throws {
            visits += 1
            guard visits <= 100000, depth <= 48 else { throw ModelProblem("\(name) 的数据结构过于复杂。") }
            if let map = node as? Object {
                for (key, child) in map {
                    guard safe(key) else { throw ModelProblem("\(name) 含不安全的字段名。") }
                    try validate(child, depth: depth+1)
                }
            } else if let list = node as? [Any] {
                for child in list { try validate(child, depth: depth+1) }
            } else if let n = node as? NSNumber, !n.doubleValue.isFinite {
                throw ModelProblem("\(name) 含无效数字。")
            }
        }
        try validate(object, depth: 0)
        return object
    }

    private static func readTranslations(_ manifest: Object, files: [String:Data]) throws -> [String:String] {
        let info = manifest["localization"] as? Object
        let primary = clean(info?["defaultLocale"]).lowercased()
        func valid(_ tag: String) -> Bool {
            tag.utf8.count <= 128 && tag.range(of: #"^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$"#, options: .regularExpression) != nil
        }
        guard primary.isEmpty || valid(primary) else { throw ModelProblem("插件 localization.defaultLocale 无效。") }
        guard let resources = info?["resources"] else { return [:] }
        guard let paths = resources as? [String:String], paths.count <= 128 else {
            throw ModelProblem("插件 localization.resources 需要语言与文件路径的对应表，最多 128 项。")
        }
        var locales = [String:Data]()
        var total = 0
        for (key, path) in paths {
            let tag = key.lowercased()
            guard valid(key), locales[tag] == nil else { throw ModelProblem("插件语言标识无效或重复。") }
            guard let bytes = files[path] else { throw ModelProblem("缺少插件语言文件 \(path.prefix(100))。") }
            total += bytes.count
            guard total <= 8 * 1024 * 1024 else { throw ModelProblem("插件语言文件总量超过 8 MB。") }
            locales[tag] = bytes
        }
        let tags = locales.keys.sorted()
        func variants(_ tag: String) -> [String] {
            guard let first = tag.split(separator: "-").first else { return [] }
            let base = String(first)
            return [tag, base] + tags.filter { $0.hasPrefix(base + "-") }
        }
        let priority = ["zh-cn", "zh-hans", "zh-hans-cn"] + variants("zh") + variants("en") + variants(primary)
        var result = [String:String]()
        for tag in priority {
            guard let bytes = locales.removeValue(forKey: tag) else { continue }
            let table = try json(bytes, name: "\(tag) 语言文件")
            for (key, value) in table where result[key] == nil {
                if let text = value as? String, !clean(text).isEmpty { result[key] = text }
            }
        }
        return result
    }

    private static func validVersion(_ version: String) -> Bool {
        let pattern = #"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$"#
        guard version.utf8.count <= 128, version.range(of: pattern, options: .regularExpression) != nil else { return false }
        let core = version.prefix { $0 != "+" }
        if let hyphen = core.firstIndex(of: "-") {
            for part in core[hyphen...].dropFirst().split(separator: ".") {
                if part.count > 1 && part.first == "0" && part.allSatisfy({ $0.isNumber }) { return false }
            }
        }
        return true
    }

    private static func identify(_ manifest: Object, files: [String:Data], raw: Data) throws -> PluginPackage {
        let spec: Int
        if let value = manifest["specVersion"] {
            guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
                  n.doubleValue == 1 || n.doubleValue == 2 else { throw ModelProblem("仅支持 Tavo v1 或 v2 插件。") }
            spec = n.intValue
        } else { spec = 1 }
        let id = clean(manifest["id"]).lowercased()
        guard safe(id), id != ".", id != "..",
              id.range(of: #"^[a-z0-9_.-]{1,200}$"#, options: .regularExpression) != nil else {
            throw ModelProblem("插件 id 缺失或包含不支持的字符。")
        }
        let version = clean(manifest["version"])
        guard !version.isEmpty, version.count <= 128, spec != 2 || validVersion(version) else {
            throw ModelProblem("插件版本无效，v2 需要完整的版本号。")
        }
        if spec == 2, let minimum = manifest["minAppVersion"], !(minimum is NSNull), !validVersion(clean(minimum)) {
            throw ModelProblem("插件 minAppVersion 不是有效的版本号。")
        }

        let locale = try readTranslations(manifest, files: files)
        var remaining = 4 * 1024 * 1024
        func localized(_ value: Any) throws -> Any {
            if let map = value as? Object {
                if map.count == 1, let key = map["$t"] as? String {
                    let text = locale[key] ?? key
                    remaining -= text.utf8.count
                    guard remaining >= 0 else { throw ModelProblem("插件翻译后的文本过长。") }
                    return text
                }
                return try map.mapValues { try localized($0) }
            }
            if let array = value as? [Any] { return try array.map { try localized($0) } }
            return value
        }
        func text(_ value: Any?) throws -> String {
            guard let value = value else { return "" }
            return clean(try localized(value))
        }
        let name = try text(manifest["name"])
        let author = try text(manifest["author"])
        let summary = try text(manifest["description"])
        guard !name.isEmpty, name.count <= 350, name.rangeOfCharacter(from: .controlCharacters) == nil else {
            throw ModelProblem("插件名称缺失或不合法。")
        }
        guard spec != 2 || (!author.isEmpty && !summary.isEmpty) else { throw ModelProblem("v2 插件必须包含作者和简介。") }
        var permissions = [String]()
        var seen = Set<String>()
        if let list = manifest["permissions"], !(list is NSNull) {
            guard let strings = list as? [String] else { throw ModelProblem("插件权限应是字符串数组。") }
            for rawKey in strings {
                let key = clean(rawKey)
                guard safe(key), key.count <= 120 else { throw ModelProblem("插件权限名称无效。") }
                if seen.insert(key).inserted { permissions.append(key) }
            }
        }

        var sources = Set<String>()
        func source(_ value: Any?, kind: String) throws -> String {
            guard let key = value as? String, let data = files[key] else {
                throw ModelProblem("缺少\(kind)文件 \(clean(value).prefix(100))，请导入完整插件。")
            }
            if sources.insert(key).inserted {
                guard let source = String(data: data, encoding: .utf8),
                      !source.contains("\0"), source.contains(where: { !$0.isWhitespace && $0 != "\u{FEFF}" }) else {
                    throw ModelProblem("\(kind) \(key.prefix(100)) 应是非空的 UTF-8 文本。")
                }
            }
            return key
        }
        func scripts(_ value: Any?) throws -> [String] {
            guard let value = value, !(value is NSNull) else { return [] }
            let paths: [String]
            if let path = value as? String { paths = [path] }
            else if let list = value as? [String] { paths = list }
            else { throw ModelProblem("插件入口应是文件路径或有序的路径数组。") }
            guard !paths.isEmpty, paths.count <= 128, Set(paths).count == paths.count else {
                throw ModelProblem("插件入口脚本为空、重复或超过 128 项。")
            }
            return try paths.map { try source($0, kind: "插件入口脚本") }
        }
        let legacy = manifest["scripts"] as? Object
        let entries = try scripts(manifest["entry"] ?? legacy?["actions"])
        var adds = Object()
        if let value = manifest["contributes"], !(value is NSNull) {
            guard let object = value as? Object else { throw ModelProblem("插件 contributes 应为 JSON 对象。") }
            adds = object
        }
        var actions = [PluginAction]()
        var fragments = [PluginFragment]()
        var needsEntry = false
        var total = 0
        // The same action may occur in several menus. IDs are unique within a menu.
        for kind in ["sidebar", "inputActions", "lastMessageActions", "htmlFragments", "fileProcessors"] {
            guard let value = adds[kind], !(value is NSNull) else { continue }
            guard let items = value as? [Object], total + items.count <= 1000 else {
                throw ModelProblem("插件动作和页面应为数组，总数最多 1000 项。")
            }
            total += items.count
            var ids = Set<String>()
            for item in items {
                let key = clean(item["id"])
                guard safe(key), key.count <= 200, ids.insert(key).inserted else {
                    throw ModelProblem("插件 \(kind) 标识缺失、无效或重复。")
                }
                switch kind {
                case "htmlFragments":
                    let mount = clean(item["mount"])
                    guard !mount.isEmpty else { throw ModelProblem("插件 HTML 片段缺少挂载位置。") }
                    let src = try source(item["src"], kind: "插件前端页面")
                    fragments.append(PluginFragment(id: key, src: src, mount: mount))
                case "fileProcessors":
                    if try scripts(item["entry"]).isEmpty { needsEntry = true }
                default:
                    if kind == "lastMessageActions", let role = item["role"], !(role is NSNull),
                       !["character", "user", "any"].contains(clean(role)) {
                        throw ModelProblem("末条消息动作的角色无效。")
                    }
                    let label = try text(item["label"])
                    actions.append(PluginAction(id: key, label: label.isEmpty ? key : label, kind: kind))
                    needsEntry = true
                }
            }
        }
        guard !needsEntry || !entries.isEmpty else { throw ModelProblem("插件声明了动作，但缺少入口脚本 entry。") }

        let settings = adds["settings"] as? Object
        let original = manifest["settings"] as? Object
        let controls = settings?["schema"] ?? original?["schema"] ?? [Object]()
        guard let fields = controls as? [Object], fields.count <= 2000 else {
            throw ModelProblem("插件设置 schema 应为字段数组，最多 2000 项。")
        }
        var schema = [Object]()
        var defaults = Object()
        var keys = Set<String>()
        for field in fields {
            guard var item = try localized(field) as? Object else { throw ModelProblem("插件设置项无效。") }
            if let value = item["key"], !(value is NSNull) {
                let key = clean(value)
                guard safe(key), keys.insert(key).inserted else { throw ModelProblem("插件设置项名称无效或重复。") }
                item["key"] = key
                if let value = item["default"] { defaults[key] = value }
                else if clean(item["type"]) == "list" { defaults[key] = [Any]() }
            }
            schema.append(item)
        }
        return PluginPackage(id: id, name: name, version: version, author: author, summary: summary, spec: spec,
                             permissions: permissions, actions: actions, fragments: fragments,
                             schema: schema, defaults: defaults, manifest: manifest, translations: locale,
                             entries: entries, files: files, raw: raw)
    }

    #if PREVIEW_CAPTURE
    static func check() throws {
        let panel = try parse(PluginFixtures.panel)
        let action = try parse(PluginFixtures.action)
        guard panel.spec == 2, panel.entries == ["entry.js"], panel.files["panel.css"] != nil,
              panel.files["panel.js"] != nil, panel.fragments.first?.src == "panel.html", panel.actions.count == 2,
              action.spec == 1, action.actions.first?.id == "notes", action.files["entry.js"] != nil,
              (try? parse(PluginFixtures.malformed)) == nil else { throw ModelProblem("压缩插件样本自测失败。") }
        let v1 = #"{"id":"Test.Basic","name":"基础","version":"1","scripts":{"actions":["a.js","b.js"]},"settings":{"schema":[{"type":"list","key":"items"}]}}"#
        let basic = [("manifest.json", v1), ("a.js", "/* a */"), ("b.js", "/* b */")]
        let first = try parse(ImportZip.fixture(basic))
        guard first.spec == 1, first.id == "test.basic", first.entries == ["a.js","b.js"],
              (first.defaults["items"] as? [Any])?.isEmpty == true else { throw ModelProblem("旧版插件自测失败。") }
        let v2 = #"""
        {"specVersion":2,"id":"test.view","name":{"$t":"name"},"version":"1.0.0-rc.1",
         "description":{"$t":"desc"},"author":"test","permissions":["input","input"],"entry":"code.js",
         "localization":{"defaultLocale":"en","resources":{"en":"en.json","zh-CN":"zh.json"}},
         "contributes":{"sidebar":[{"id":"show","label":{"$t":"show"}}],"inputActions":[{"id":"show"}],
           "htmlFragments":[{"id":"screen","src":"ui/view.html","mount":"/chat/body/end"}],
           "settings":{"schema":[{"type":"switch","key":"active","default":true,"label":{"$t":"show"}}]}}}
        """#
        let files = [("bundle/manifest.json", v2), ("bundle/code.js", "/* test */"),
                     ("bundle/ui/view.html", "<main></main>"), ("bundle/ui/style.css", ""),
                     ("bundle/img.png", "\0png"), ("bundle/en.json", #"{"name":"Sample","desc":"Test"}"#),
                     ("bundle/zh.json", #"{"name":"示例","show":"打开"}"#)]
        let package = ImportZip.fixture(files)
        guard let second = try detect(package), second.spec == 2, second.name == "示例", second.summary == "Test",
              second.actions.count == 2, second.actions.first?.label == "打开", second.permissions == ["input"],
              second.fragments.first?.src == "ui/view.html", second.schema.first?["label"] as? String == "打开",
              second.defaults["active"] as? Bool == true, second.files["ui/style.css"]?.count == 0,
              second.files["img.png"] == Data("\0png".utf8), second.files.count == files.count, second.raw == package
        else { throw ModelProblem("插件资源或翻译自测失败。") }
        let plain = ImportZip.fixture([("book.json","{}")])
        guard try detect(plain) == nil, try ImportZip.files(plain).count == 1 else { throw ModelProblem("普通 ZIP 识别自测失败。") }
        for path in ["../x", "A.js", "tmp/%2e%2E/x", "a.js/other", "nested/manifest.json", "x?y", "a//b"] {
            if (try? parse(ImportZip.fixture(basic + [(path, "x")]))) != nil { throw ModelProblem("插件路径自测失败。") }
        }
        var corrupt = package
        corrupt[30 + files[0].0.utf8.count] ^= 1
        for invalid in [corrupt, ImportZip.fixture(Array(basic.dropLast())), ImportZip.fixture(Array(files.dropLast()))] {
            if (try? parse(invalid)) != nil { throw ModelProblem("插件完整性自测失败。") }
        }
    }
    #endif
}
