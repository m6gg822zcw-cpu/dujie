def patch(app):
    patches = [
        ("const a=lib.api,cs=s.ids.map(char);","const a=djCatAPI(s),cs=s.ids.map(char);"),
        ("const a=lib.api,w=world(s.wid),preset=chosen();","const a=djCatAPI(s),w=djCatWorld(s),preset=djCatChosen(s);"),
        ("const w=world(s.wid);\n const last=role","const w=djCatWorld(s);\n const last=role"),
        ("presetId:lib.preset,user:s.name","presetId:djCatChosen(s).id,chatRegexes:s.chatRegexes,user:s.name"),
        ("function booksFor(s,cs){return bound(s.wid,cs.map(c=>c.id),s.identity||lib.identity)}","function booksFor(s,cs){return djCatBooks(s,cs)}"),
        ("function rxBound(g,c={}){","function rxBound(g,c={}){\n if(Array.isArray(c.chatRegexes))return c.chatRegexes.includes(g.id);"),
        ("const grouped=lib.regexGroups?.length","const grouped=Array.isArray(ctx.chatRegexes)||lib.regexGroups?.length"),
        ("if(!chosen().items.some(i=>i.identifier==='chatHistory'","if(!djCatChosen(s).items.some(i=>i.identifier==='chatHistory'"),
        ("configured(lib.api,s.ids);","configured(djCatAPI(s),s.ids);"),
        ("p.index!==(lib.api.multi?","p.index!==(djCatAPI(s).multi?"),
        ("const s=playing,w=world(s.wid),r=sceneTurn","const s=playing,w=djCatWorld(s),r=sceneTurn"),
        ("$('sky').style.backgroundImage=art(world(playing.wid));","djCatBackground(playing);"),
        ("esc(world(s.wid).name)}</h3>","esc(djCatWorld(s).name)}</h3>"),
        ("lib.auto={...data,id:'auto'};if(hand)", "lib.auto={...data,id:'auto'};if(playing.chatManaged){const ix=lib.slots.findIndex(t=>t.chatManaged&&t.uuid===playing.uuid);if(ix>=0)lib.slots[ix]={...data,id:lib.slots[ix].id}}if(hand)"),
    ]
    for src,dst in patches:
        if src not in app:
            print('Catalog optional binding missing:',src)
        else:
            app=app.replace(src,dst,1)
    return app
