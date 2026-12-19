#if PREVIEW_CAPTURE
import Foundation

@MainActor enum PresetChecks {
    static func run() async throws {
        let text = #"""
        {"name":"测试","other":{"unknown":12},"new_chat_prompt":"开启",
         "prompts":[{"identifier":"main","content":"致{{user}}"},
                    {"identifier":"chatHistory","marker":true},
                    {"identifier":"end","content":"结束","role":"assistant"}]}
        """#
        let list=try DocumentImport.fromText(text)
        guard let prompts=list.first?.items,let plan=prompts.first?.presetPlan,
              plan.source==Data(text.utf8),plan.anchors.first?.kind=="chatHistory" else {
            throw ModelProblem("预设标记与原件保留自测失败。")
        }
        let base=[["role":"system","content":"设定"],["role":"assistant","content":"夜色"],["role":"user","content":"灯笼"]]
        var request=PresetRequest(messages:base,variables:["user":"旅人"],prompts:prompts,lore:[],scripts:[],memories:[],
                                  clock:2,timeline:[:],world:0,group:false,scope:"fixture")
        let messages=request.compile().messages
        guard messages.compactMap({$0["content"]})==["设定","致旅人","开启","夜色","灯笼","结束"],
              messages[1]["_identifier"]=="main",messages[3]["_history"]=="0",
              messages[4]["_source"]=="玩家输入",messages.last?["role"]=="assistant" else {
            throw ModelProblem("预设与历史顺序自测失败。")
        }
        let book = #"""
        {"recursive_scanning":true,"entries":[
         {"primaryKeys":["灯笼"],"secondaryKeys":["夜色"],"content":"星桥","sticky":2,"cooldown":1,"injectionPosition":"atDepth","injectionRole":"assistant","injectionDepth":1},
         {"keys":["星桥"],"content":"相逢"},{"constant":true,"probability":0,"content":"隐藏"}]}
        """#
        request.lore=try DocumentImport.fromText(book).first?.items ?? []
        let result=request.compile()
        guard let stamp=result.stamps.first,result.messages.contains(where:{$0["content"]=="相逢"}),
              !result.messages.contains(where:{$0["content"]=="隐藏"}),
              let i=result.messages.firstIndex(where:{$0["content"]=="星桥"}),
              result.messages[i]["role"]=="assistant",result.messages[i+1]["_source"]=="玩家输入" else {
            throw ModelProblem("世界书角色、深度和递归自测失败。")
        }
        request.timeline=[stamp:[2]]
        request.clock=3
        request.messages[2]["content"]="无"
        guard request.compile().messages.contains(where:{$0["content"]=="星桥"}) else {throw ModelProblem("持续时间自测失败。")}
        request.clock=4
        request.messages=base
        guard !request.compile().messages.contains(where:{$0["content"]=="星桥"}) else {throw ModelProblem("冷却时间自测失败。")}
        var rule=ArchiveItem(title:"A",body:"甲",replacement:"乙")
        rule.matchAll=false
        guard PresetRegex.rewrite("甲甲",phase:"显示时",world:0,rules:[rule],placement:2)=="乙甲" else {
            throw ModelProblem("正则单次替换自测失败。")
        }
        request.prompts[0].body="<% if(user){ %><%= user %><% } %>"
        let rendered=try await PresetTemplate.run(request)
        guard rendered.prompts[0].body=="旅人" else {throw ModelProblem("隔离模板自测失败。")}
    }
}
#endif
