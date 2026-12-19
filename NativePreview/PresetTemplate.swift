import Foundation
import WebKit

/// A fresh, non-persistent WebKit process hosts a short-lived worker. The
/// worker never sees the plugin bridge, the requesting model or its key.
@MainActor private final class PresetSandbox:NSObject,WKNavigationDelegate {
    private let page:WKWebView
    private var waiter:CheckedContinuation<[String],Error>?
    private var arguments=[String:Any]()
    override init() {
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        page=WKWebView(frame:.zero,configuration:config)
        super.init()
        page.navigationDelegate=self
    }
    func evaluate(_ blocks:[String],variables:[String:String],history:[[String:String]]) async throws -> [String] {
        arguments=["blocks":blocks,"values":variables,"turns":history]
        return try await withCheckedThrowingContinuation { continuation in
            self.waiter=continuation
            page.loadHTMLString(#"<meta http-equiv="Content-Security-Policy" content="default-src 'none'; worker-src blob:; child-src blob:; script-src 'unsafe-eval'; connect-src 'none'; base-uri 'none'; form-action 'none'">"#,baseURL:nil)
            DispatchQueue.main.asyncAfter(deadline:.now()+4) {
                self.finish(.failure(ModelProblem("EJS 模板执行超时，已终止。可在预设与检索中关闭。")))
            }
        }
    }
    private func finish(_ result:Result<[String],Error>) {
        guard let c=waiter else {return}
        waiter=nil
        page.navigationDelegate=nil
        page.stopLoading()
        page.loadHTMLString("",baseURL:nil)
        arguments.removeAll()
        c.resume(with:result)
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) {
        webView.callAsyncJavaScript(Self.worker,arguments:arguments,in:nil,in:.page) { [weak self] result in
            guard let self else {return}
            guard case .success(let raw)=result,let values=raw as? [String] else {
                self.finish(.failure(ModelProblem("EJS 模板错误或结果超长，未发送请求。请检查模板或关闭 EJS。")))
                return
            }
            self.finish(.success(values))
        }
    }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView) {
        finish(.failure(ModelProblem("模板执行已停止，请检查预设。")))
    }
    private static let worker = #"""
    const source = function(){
      onmessage = function(event) {
        const {blocks,values,turns} = event.data;
        const vars=Object.assign(Object.create(null),values);
        const env={...values, messages:turns, getvar:key=>vars[key]??'',
                   setvar:(key,value)=>{vars[key]=value;return ''}};
        const escape=(x)=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&#34;',"'":'&#39;'}[c]));
        let size=0;
        const results=blocks.map(text=>{
          let code='"use strict";let __s="";const print=(...s)=>{__s+=s.join("")};\n', cursor=0;
          for(const match of text.matchAll(/<%([=#-]?)([\s\S]*?)%>/g)){
            const [full,mode,script]=match;
            code+='__s+='+JSON.stringify(text.slice(cursor,match.index))+';\n';
            if(mode==='=') code+='__s+=__escape(('+script+'));\n';
            else if(mode==='-') code+='__s+=String(('+script+')??"");\n';
            else if(mode!=='#') code+=script+'\n';
            cursor=match.index+full.length;
          }
          code+='return __s+'+JSON.stringify(text.slice(cursor))+';';
          const out=String(new Function(...Object.keys(env),'__escape',code)(...Object.values(env),escape));
          size+=out.length;
          if(size>2000000) throw Error('limit');
          return out;
        });
        postMessage(results);
      };
    };
    const url=URL.createObjectURL(new Blob(['('+source.toString()+')()'],{type:'text/javascript'}));
    const worker=new Worker(url);
    try {
      return await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{worker.terminate();reject(Error('timeout'))},1800);
        worker.onmessage=e=>{clearTimeout(timer);resolve(e.data)};
        worker.onerror=e=>{clearTimeout(timer);reject(Error('template'))};
        worker.postMessage({blocks,values,turns});
      });
    } finally {worker.terminate();URL.revokeObjectURL(url)}
    """#
}

@MainActor enum PresetTemplate {
    static func run(_ request:PresetRequest) async throws -> PresetRequest {
        let indices=request.prompts.indices.filter{request.prompts[$0].active && request.prompts[$0].body.contains("<%")}
        let index=request.prompts.firstIndex{$0.presetPlan != nil}
        let formats=index.flatMap{request.prompts[$0].presetPlan?.formats} ?? [:]
        let keys=formats.keys.sorted().filter{formats[$0]?.contains("<%")==true}
        let blocks=indices.map{request.prompts[$0].body}+keys.map{formats[$0] ?? ""}
        guard !blocks.isEmpty else {return request}
        try Task.checkCancellation()
        let history=request.messages.dropFirst().suffix(64).map{["role":$0["role"] ?? "","content":String(($0["content"] ?? "").suffix(12000))]}
        let sandbox=PresetSandbox()
        let output=try await sandbox.evaluate(blocks,variables:request.variables,history:history)
        guard output.count==blocks.count else {throw ModelProblem("EJS 结果与预设未对应。")}
        var copy=request
        for (i,text) in zip(indices,output) {copy.prompts[i].body=text}
        if let index {
            for (key,text) in zip(keys,output.dropFirst(indices.count)) {copy.prompts[index].presetPlan?.formats[key]=text}
        }
        return copy
    }
}
