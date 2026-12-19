#if PREVIEW_CAPTURE
import Foundation

@MainActor
enum RequestChecks {
    static func check() throws {
        func decode(_ wire:String)throws->[RoleTransport.Chunk] {
            var reader=RoleTransport.EventReader()
            var events=[RoleTransport.Chunk]()
            for byte in wire.utf8 {
                if let chunk=try reader.consume(byte) {events.append(chunk)}
            }
            events.append(contentsOf:try reader.finish())
            return events
        }
        let frames=[
            "\u{feff}: heartbeat","event: message","id: 1",
            #"data: {"choices":["#,
            #"data: {"delta":{"content":"你"}}]}"#,"",
            #"data: {"choices":[{"delta":{"content":[{"text":"好"}]}}]}"#,"",
            #"data: {"choices":[],"usage":{"total_tokens":21}}"#,"",
            "data: [DONE]"
        ]
        for end in ["\r\n","\n","\r"] {
            let chunks=try decode(frames.joined(separator:end))
            precondition(chunks.map{$0.text}.joined()=="你好")
            precondition(chunks.count==4 && chunks[2].usage==21 && chunks[3].finished)
        }
        let single=try decode("{\n  \"choices\": [{\"message\": {\"content\":\"整包\"}}]\n}")
        precondition(single.count==1 && single.first?.text=="整包")
        let short=try decode(#"data: {"choices":[{"delta":{"content":"部分"}}]}"#)
        precondition(short.first?.text=="部分" && short.first?.finished==false)
        let limit=try decode(#"data: {"choices":[{"finish_reason":"length"}]}"#)
        precondition(limit.first?.reason=="length" && limit.first?.finished==true)
        do {
            _=try decode("data: invalid JSON\n\n")
            preconditionFailure("Invalid event must be rejected")
        } catch is ModelProblem {}
        let prompt=[
            ["_source":"设定","role":"system","content":"设定"],
            ["_source":"历史","_history":"0","role":"user","content":"旧问题"],
            ["_source":"历史","_history":"1","role":"assistant","content":"旧回答"],
            ["_source":"玩家输入","role":"user","content":"问"],
            ["_source":"后置","role":"system","content":"尾"]
        ]
        let extras=[
            ["role":"system","content":"甲","position":"beforeMainPrompt"],
            ["role":"system","content":"乙","position":"atDepth","depth":"1"],
            ["role":"user","content":"丙","position":"afterChatHistory"]
        ]
        let full=try RequestParts.assemble(prompt,extras:extras,window:0,output:256)
        precondition(full.messages.allSatisfy{$0.count==2 && $0["role"] != nil && $0["content"] != nil})
        precondition(full.messages.compactMap{$0["content"]}==["甲","设定","旧问题","旧回答","乙","问","丙","尾"])
        let trimmed=try RequestParts.assemble(prompt,extras:extras,window:full.estimate+255,output:256)
        precondition(trimmed.omitted==2 && trimmed.messages.compactMap{$0["content"]}==["甲","设定","乙","问","丙","尾"])
        do {
            _=try RequestParts.assemble(prompt,extras:[],window:32,output:32)
            preconditionFailure("Required content must not be omitted")
        } catch is ModelProblem {}
        var tape=ThreadTape(pieces:[DialoguePiece(-2,"原问题"),DialoguePiece(0,"旧回答")])
        tape.turns=[["role":"user","content":"原问题","id":"u"],["role":"assistant","content":"旧回答","id":"a"]]
        tape.pending=RequestDraft(actor:0,next:nil,followUp:false,turnCount:1,pieceCount:1,text:"中断",failure:"网络",source:"原问题",submitted:"原问题",multi:false,pendingID:"b",userID:"u")
        let data=try PropertyListEncoder().encode(tape)
        let restored=try PropertyListDecoder().decode(ThreadTape.self,from:data)
        let live=ChatLive()
        live.recover(restored)
        precondition(live.interrupted=="中断" && live.retry?.pieces.last?.text=="原问题")
        precondition(restored.turns.last?["content"]=="旧回答" && !live.running)
    }
}
#endif

