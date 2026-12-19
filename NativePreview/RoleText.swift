import Foundation

/// A presentation pass over model text. The conversation keeps the original turn.
enum RoleText {
    @MainActor
    static func messages(app: Studio, room: StoryRoom, actor: Int,
                         previous: [[String:String]], input: String) -> [[String:String]] {
        guard app.worlds.indices.contains(room.world), app.cast.indices.contains(actor) else { return [] }
        let world = app.worlds[room.world]
        let key=ChatKey(world:room.world,person:room.person,journey:room.journey)
        let plan=JourneyBook.shared.plan(key)
        let lead = app.cast[actor]
        var visited: Set<Int> = [actor]
        var castLines = [ "本轮主要回应者 \(lead.name)（\(lead.title)）\n\(lead.bio)" ]
        for i in [room.person] + (plan?.members ?? world.members) {
            guard app.cast.indices.contains(i), app.cast[i].removed != true, visited.insert(i).inserted else { continue }
            let p = app.cast[i]
            castLines.append("同行角色 \(p.name)（\(p.title)）\n\(p.bio)")
        }
        let fallback = app.guestWorlds.contains(room.world)
            ? "可据情境偶遇符合当地身份的路人。临时路人的言行由旁白转述。"
            : "聚焦既有角色，无需创造新的出场人物。"
        let turn=previous.filter { $0["role"]=="user" }.count+1
        let guest=plan?.guestPrompt(take:turn) ?? fallback
        let system = """
        你正在进行沉浸式角色扮演，承接当前对话和已发生的事件。尊重每个角色的经历、感知和动机，不替玩家决定言行。
        【世界】\(world.name) · \(world.category)
        【起始地点】\(world.place)
        \(world.blurb)
        【玩家】\(plan?.name ?? app.name)
        \(plan?.persona ?? app.persona)
        【人物】
        \(castLines.joined(separator:"\n"))
        \(guest)
        本轮主要由\(lead.name)回应，其他同行角色只在剧情需要时发言。如预设有输出要求，请遵照预设。否则只写正文。动作和环境单独成行，写作「旁白：动作或环境描写」。每句对白用人物本名和全角冒号引出，例如「\(lead.name)：“你来了。”」。
        """
        var result = [["role":"system","content":system]]
        for item in previous {
            guard let role = item["role"], role == "user" || role == "assistant",
                  let text = item["content"], !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
            result.append(["role":role,"content":text])
        }
        if result.last?["role"] != "user" || result.last?["content"] != input {
            result.append(["role":"user","content":input])
        }
        return result
    }

    #if PREVIEW_CAPTURE
    static func check() {
        let cast = ["云昭","裴朔"].map { Person(name:$0,title:"",bio:"",art:"") }
        func expect(_ text:String, _ who:[Int], _ values:[String]) {
            let pieces = display(text,actor:0,cast:cast)
            precondition(pieces.map { $0.speaker } == who && pieces.map { $0.text } == values)
        }
        for group in quickReplies {
            for (i,line) in group.enumerated() {
                let result=player(line,cast:cast)
                precondition(result.count==1 && result.first?.speaker == (i==1 ? -2:-1))
            }
        }
        let split=player("我放下茶杯，低声说：“先别走。”",cast:cast)
        precondition(split.map(\.speaker)==[-1,-2] && split.last?.text=="先别走。")
        expect("船底传来一声稚嫩的“到”。",[-1],["船底传来一声稚嫩的“到”。"])
        expect("等我。\n“马上来。”",[0,0],["等我。","马上来。"])
        expect("<dialogue speaker=\"裴朔\">船来了。</dialogue>",[1],["船来了。"])
        expect("云昭侧过身。“听见了吗？”<br>裴朔：“船来了。”",[-1,0,1],["云昭侧过身。","听见了吗？","船来了。"])
        expect("<speech>她知道了。</speech><action>伸手</action>",[0,-1],["她知道了。","伸手"])
        let example="等我。\n<思考>隐藏\n这段</思考>\n裴朔：“船来了。”\n她低下头。\n<details><summary>推演</summary>\n隐去这一段\n</details>“没事。”"
        let whole=display(example,actor:0,cast:cast)
        for sizes in [[1],[8,3,1,7,5,19],[32,22,4],[1000]] {
            var stream=DialogueStream()
            var raw=""
            var live=[DialoguePiece]()
            var remaining=example[...]
            var step=0
            var firstID:UUID?
            while !remaining.isEmpty {
                let part=remaining.prefix(sizes[step%sizes.count])
                raw+=String(part)
                remaining=remaining.dropFirst(part.count)
                live=stream.render(raw,actor:0,cast:cast)
                if let firstID {precondition(live.first?.id==firstID)}
                if raw.contains("\n") {firstID=live.first?.id}
                precondition(!live.contains(where:{$0.text.contains("隐去") || $0.text.contains("隐藏")}))
                step+=1
            }
            precondition(whole.map(\.text)==live.map(\.text) && whole.map(\.speaker)==live.map(\.speaker))
        }
        expect("云昭：雨停了。\n裴朔：“上船。”", [0,1], ["雨停了。","上船。"])
        expect("<think>hidden</think><style>p{color:red}</style><p>她抬起手。“等一下。”她笑了。</p>",
               [-1,0,-1], ["她抬起手。","等一下。","她笑了。"])
        expect("【裴朔】*侧身* 请进。", [-1,1], ["侧身","请进。"])
        expect("旁白：月色正好。\n「知道了。」", [-1,0], ["月色正好。","知道了。"])
        expect("<think>unfinished", [], [])
        expect("裴朔：\"等等", [1], ["等等"])
        expect("<details><summary>梦境推演</summary>hidden</details><p>竹篙轻点水面。</p><p>“上船。”</p><div>字数：未知 | 楼层：1 | 校验：未校验</div>",
               [-1,0], ["竹篙轻点水面。","上船。"])
        expect("<narration>灯灭了。</narration>她是谁？", [-1,0], ["灯灭了。","她是谁？"])
    }
    #endif
}
