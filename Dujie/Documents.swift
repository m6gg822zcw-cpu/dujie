import Foundation
import UIKit
import UniformTypeIdentifiers

/// One system sheet at a time. File-provider I/O never runs on the UI thread.
@MainActor
final class DocumentHub: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    typealias ImportReply = (Result<[[String: Any]], Error>) -> Void
    typealias ExportReply = (Result<Bool, Error>) -> Void

    private enum Request {
        case pick(ImportReply)
        case save(ExportReply)
    }

    private weak var owner: UIViewController?
    private weak var sheet: UIViewController?
    private var request: Request?
    private var staging: URL?
    private let worker = DispatchQueue(
        label: "dujie.documents", qos: .userInitiated, autoreleaseFrequency: .workItem
    )

    init(owner: UIViewController) {
        self.owner = owner
        super.init()
    }

    func pick(multiple: Bool, extensions: [String], completion: @escaping ImportReply) {
        guard request == nil, let presenter = presenter() else {
            completion(.failure(DocumentIO.busy))
            return
        }
        // Imported .tpg files can have a dynamic or unknown UTI. Let the relevant
        // importer check their actual content instead of disabling them in Files.
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
        picker.allowsMultipleSelection = multiple
        let hints = extensions.prefix(5).compactMap { entry -> String? in
            let part = entry.trimmingCharacters(in: CharacterSet(charactersIn: " *."))
            guard !part.isEmpty, part.count <= 12, part.allSatisfy({ $0.isLetter || $0.isNumber }) else { return nil }
            return part.uppercased()
        }
        picker.title = hints.isEmpty ? "选取文件" : "选取文件 · " + hints.joined(separator: " / ")
        request = .pick(completion)
        presentPicker(picker, from: presenter)
    }

    /// For file URLs received from Files / AirDrop / another application.
    func read(url: URL, completion: @escaping ImportReply) {
        load([url], completion: completion)
    }

    func export(name: String, data: Data, share: Bool, completion: @escaping ExportReply) {
        guard request == nil, presenter() != nil else {
            completion(.failure(DocumentIO.busy))
            return
        }
        request = .save(completion)
        worker.async {
            let result = Result { try DocumentIO.stage(name: name, data: data) }
            DispatchQueue.main.async {
                switch result {
                case .success(let url):
                    self.staging = url.deletingLastPathComponent()
                    guard let presenter = self.presenter() else {
                        self.finishExport(.failure(DocumentIO.busy))
                        return
                    }
                    if share {
                        self.presentShare(url, from: presenter)
                    } else {
                        let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
                        self.presentPicker(picker, from: presenter)
                    }
                case .failure(let error):
                    self.finishExport(.failure(error))
                }
            }
        }
    }

    private func presenter() -> UIViewController? {
        guard let owner = owner, owner.viewIfLoaded?.window != nil else { return nil }
        var current = owner
        while let next = current.presentedViewController {
            guard !next.isBeingDismissed, !next.isBeingPresented,
                  !(next is UIAlertController), !(next is UIDocumentPickerViewController),
                  !(next is UIActivityViewController) else { return nil }
            current = next
        }
        guard current.viewIfLoaded?.window != nil, !current.isBeingDismissed else { return nil }
        return current
    }

    private func presentPicker(_ picker: UIDocumentPickerViewController, from presenter: UIViewController) {
        sheet = picker
        picker.delegate = self
        picker.modalPresentationStyle = .formSheet
        presenter.present(picker, animated: true)
        picker.presentationController?.delegate = self
    }

    private func presentShare(_ url: URL, from presenter: UIViewController) {
        let controller = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let popover = controller.popoverPresentationController {
            let bounds = presenter.view.bounds
            popover.sourceView = presenter.view
            popover.sourceRect = CGRect(x: bounds.midX, y: bounds.midY, width: 1, height: 1)
            popover.permittedArrowDirections = []
        }
        sheet = controller
        controller.completionWithItemsHandler = { [weak self] _, completed, _, error in
            DispatchQueue.main.async {
                if let error = error {
                    self?.finishExport(.failure(error))
                } else {
                    self?.finishExport(.success(completed))
                }
            }
        }
        presenter.present(controller, animated: true)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard controller === sheet, let pending = request else { return }
        switch pending {
        case .pick(let reply):
            sheet = nil
            guard !urls.isEmpty else {
                request = nil
                reply(.failure(DocumentIO.cancelled))
                return
            }
            load(urls) { [weak self] result in
                self?.request = nil
                reply(result)
            }
        case .save:
            finishExport(.success(true))
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard controller === sheet, let pending = request else { return }
        switch pending {
        case .pick(let reply):
            sheet = nil
            request = nil
            reply(.failure(DocumentIO.cancelled))
        case .save:
            finishExport(.success(false))
        }
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        if let picker = presentationController.presentedViewController as? UIDocumentPickerViewController {
            documentPickerWasCancelled(picker)
        }
    }

    private func finishExport(_ result: Result<Bool, Error>) {
        guard case let .save(reply)? = request else { return }
        sheet = nil
        request = nil
        if let dir = staging {
            staging = nil
            worker.async { try? FileManager.default.removeItem(at: dir) }
        }
        reply(result)
    }

    private func load(_ urls: [URL], completion: @escaping ImportReply) {
        worker.async {
            let result = Result { try DocumentIO.read(urls) }
            DispatchQueue.main.async { completion(result) }
        }
    }
}

private enum DocumentIO {
    static let busy = NSError(domain: "Dujie.Documents", code: 1, userInfo: [
        NSLocalizedDescriptionKey: "请先关闭当前面板，再选取或导出文件。"
    ])
    static let cancelled = NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError, userInfo: [
        NSLocalizedDescriptionKey: "已取消选择文件"
    ])
    static let invalid = NSError(domain: "Dujie.Documents", code: 2, userInfo: [
        NSLocalizedDescriptionKey: "请选择可读取的普通文件。"
    ])
    // Base64 crosses WebKit's process boundary. Bound the total before allocating it.
    static let limit = 64 * 1024 * 1024
    static let tooLarge = NSError(domain: "Dujie.Documents", code: 3, userInfo: [
        NSLocalizedDescriptionKey: "本次选择的文件合计超过 64 MiB，请分批导入。"
    ])

    static func read(_ urls: [URL]) throws -> [[String: Any]] {
        var remaining = limit
        var output: [[String: Any]] = []
        for url in urls {
            let entry = try autoreleasepool { try coordinatedRead(url, remaining: remaining) }
            remaining -= entry.size
            output.append(entry.object)
        }
        return output
    }

    private typealias Entry = (object: [String: Any], size: Int)

    private static func coordinatedRead(_ source: URL, remaining: Int) throws -> Entry {
        guard source.isFileURL else { throw invalid }
        let accessed = source.startAccessingSecurityScopedResource()
        defer { if accessed { source.stopAccessingSecurityScopedResource() } }

        // A picker copy is usually local already. An external open can be an
        // iCloud placeholder or a coordinated URL from a third-party provider.
        if let values = try? source.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey]),
           values.ubiquitousItemDownloadingStatus == .notDownloaded {
            try FileManager.default.startDownloadingUbiquitousItem(at: source)
        }
        var coordinationError: NSError?
        var result: Result<Entry, Error>?
        NSFileCoordinator(filePresenter: nil).coordinate(
            readingItemAt: source, options: [], error: &coordinationError
        ) { local in
            result = Result { try readLocal(local, name: source.lastPathComponent, remaining: remaining) }
        }
        if let error = coordinationError { throw error }
        guard let result = result else { throw invalid }
        return try result.get()
    }

    private static func readLocal(_ url: URL, name: String, remaining: Int) throws -> Entry {
        let values = try url.resourceValues(forKeys: [
            .fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey, .contentTypeKey
        ])
        guard values.isRegularFile == true, values.isSymbolicLink != true else { throw invalid }
        let size = max(0, values.fileSize ?? 0)
        guard size <= remaining else { throw tooLarge }
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }

        // Preserve groups of three bytes across short reads so only the last
        // block has Base64 padding. Never retain a second file-sized Data buffer.
        var encoded = String()
        encoded.reserveCapacity(((size + 2) / 3) * 4)
        var count = 0
        var carry = Data()
        while let chunk = try file.read(upToCount: min(384 * 1024, remaining - count + 1)), !chunk.isEmpty {
            count += chunk.count
            guard count <= remaining else { throw tooLarge }
            carry.append(chunk)
            let residual = carry.count % 3
            encoded += carry.dropLast(residual).base64EncodedString()
            carry = Data(carry.suffix(residual))
        }
        if !carry.isEmpty { encoded += carry.base64EncodedString() }
        let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
            ?? values.contentType?.preferredMIMEType ?? "application/octet-stream"
        return (["name": name, "mime": mime, "data": encoded], count)
    }

    static func stage(name: String, data: Data) throws -> URL {
        let fm = FileManager.default
        let dir = fm.temporaryDirectory.appendingPathComponent("dujie-" + UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: false)
        do {
            let url = dir.appendingPathComponent(safeName(name), isDirectory: false)
            try data.write(to: url, options: [.atomic, .completeFileProtection])
            return url
        } catch {
            try? fm.removeItem(at: dir)
            throw error
        }
    }

    private static func safeName(_ input: String) -> String {
        let banned = CharacterSet(charactersIn: "/\\:").union(.controlCharacters)
            .union(CharacterSet(charactersIn: "\u{202A}\u{202B}\u{202C}\u{202D}\u{202E}\u{2066}\u{2067}\u{2068}\u{2069}"))
        let name = input.components(separatedBy: banned).joined(separator: "_")
            .trimmingCharacters(in: CharacterSet(charactersIn: " .").union(.whitespacesAndNewlines))
        guard !name.isEmpty else { return "软饭馆导出" }
        if name.utf8.count <= 240 { return name }
        let ext = (name as NSString).pathExtension
        let suffix = ext.isEmpty || ext.utf8.count > 24 ? "" : "." + ext
        var prefix = ""
        for character in name {
            if prefix.utf8.count + character.utf8.count + suffix.utf8.count > 240 { break }
            prefix.append(character)
        }
        return (prefix.isEmpty ? "软饭馆导出" : prefix) + suffix
    }
}
