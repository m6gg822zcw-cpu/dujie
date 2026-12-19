#if PREVIEW_CAPTURE
import Foundation
import SwiftUI

@MainActor
enum ChatChecks {
    static func check(_ app:Studio) async throws {
        let delta = try RoleTransport.parse(#"{"choices":[{"delta":{"content":"你好"}}]}"#)
        let done = try RoleTransport.parse("[DONE]")
        let full = try RoleTransport.parse(#"{"choices":[{"message":{"content":"好"}}]}"#)
        let endpoint = try ModelLink(address:"https://example.com").endpoint()
        precondition(delta.text == "你好" && done.finished && full.text=="好" && endpoint.path=="/v1/chat/completions")
        let path=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:path) }
        let log=ChatArchive(folder:path)
        let a=ChatKey(world:0,person:0),b=ChatKey(world:1,person:0)
        precondition(!ModelHub.shared.enabled)
        log.visit(a)
        log.draft(a,"甲的草稿")
        log.favorite(b)
        log.note(b,"乙的笔记")
        log.speaker(b,2)
        func turn(_ text:String) -> ThreadTape {
            var t=ThreadTape(pieces:[DialoguePiece(-2,text)])
            t.turns=[["role":"user","content":text]]
            t.takes=1
            return t
        }
        log.start(a,actor:0,history:turn("甲"),app:app)
        log.visit(b)
        log.start(b,actor:2,history:turn("乙"),app:app)
        precondition(log.busy.count==2)
        log.draft(b,"乙的草稿")
        let jobA=log.session(a).writing
        let jobB=log.session(b).writing
        await jobB?.value
        await jobA?.value
        precondition(log.busy.isEmpty && log.unread==Set([a]))
        precondition(log.threads[a]?.pieces.last?.speaker==0 && log.threads[b]?.pieces.last?.speaker==2)
        precondition(log.threads[a]?.turns.last?["content"]==storyLines[0][0])
        precondition(log.threads[b]?.turns.last?["content"]==storyLines[1][0])
        log.visit(a)
        log.flush()
        await log.drain()
        let disk=ChatArchive(folder:path)
        try await disk.load()
        precondition(disk.draft(a)=="甲的草稿" && disk.draft(b)=="乙的草稿")
        precondition(disk.pinned.contains(b) && disk.note(b)=="乙的笔记" && disk.speaker(b)==2)
        precondition(disk.unread.isEmpty && disk.list(app,query:"乙的草稿")==[b])
        precondition(disk.threads[a]?.turns.first?["content"]=="甲" && disk.threads[b]?.turns.first?["content"]=="乙")
        disk.start(b,actor:2,history:turn("重试"),app:app)
        disk.stop(b,app:app)
        disk.start(b,actor:2,history:turn("移除"),app:app)
        disk.erase(b,app:app)
        await disk.drain()
        let final=ChatArchive(folder:path)
        try await final.load()
        precondition(final.threads[b]==nil && final.draft(b).isEmpty && final.threads[a]?.turns.count==2)
        let testApp=Studio()
        final.save(a,app:testApp)
        let other=ChatKey(world:0,person:1)
        final.visit(other)
        final.erase(a,app:testApp)
        precondition(!testApp.saves.contains(0))
        await final.drain()
        try DocumentImport.check()
        RoleText.check()
        Compendium.check(app)
    }
}
#endif
