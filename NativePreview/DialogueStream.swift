import Foundation

// Each instance belongs to one append-only model response. Only the unfinished
// paragraph needs another parse. HTML is held until its protected blocks close.
struct DialogueStream {
    private var stable = [DialoguePiece]()
    private var offset = 0
    private var currentActor: Int?
    private var previousCount = 0

    mutating func render(_ raw:String, actor:Int, cast:[Person]) -> [DialoguePiece] {
        let bytes=raw.utf8
        if currentActor != actor || bytes.count < previousCount {
            stable.removeAll(keepingCapacity:true)
            offset=0
            currentActor=actor
        }
        previousCount=bytes.count
        let i=bytes.index(bytes.startIndex,offsetBy:offset)
        let tail=String(decoding:bytes[i...],as:UTF8.self)
        let cut=RoleText.commitPoint(tail)
        if cut != tail.startIndex {
            let prefix=String(tail[..<cut])
            stable.append(contentsOf:RoleText.display(prefix,actor:actor,cast:cast))
            offset += prefix.utf8.count
        }
        let rest=String(tail[cut...])
        return rest.isEmpty ? stable : stable + RoleText.display(rest,actor:actor,cast:cast)
    }
}

