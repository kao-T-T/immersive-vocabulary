// Only traverse native narrative markup. Custom UI, code, links and rich cards are opaque.
const safeTags=new Set('P SPAN EM STRONG B I U S DEL BLOCKQUOTE SMALL MARK Q H1 H2 H3 H4 H5 H6 UL OL LI BR'.split(' '));
const narrativeTags=new Set(['DIV','SECTION','ARTICLE','MAIN','STORY','NARRATIVE','CONTENT']);
const narrativeClasses=/^(?:story|narrative|content|prose|story-content|narrative-content)(?:\s+(?:story|narrative|content|prose|story-content|narrative-content))*$/i;
const unsafeClass=/(?:status|reasoning|thought|hidden|spoiler|code|state[_-]?bar|mes_bias|sr-only|visually-hidden)/i;
const special=/<(think(?:ing)?|analysis|reasoning|status(?:bar)?|state|details|script|style|pre|code|table|iframe)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|\x60{3}[\s\S]*?(?:\x60{3}|$)|~{3}[\s\S]*?(?:~{3}|$)|\x60[^\x60\n]*\x60|https?:\/\/[^\s<>"）]+|\{\{[\s\S]*?(?:\}\}|$)|<!--[\s\S]*?(?:-->|$)|\[(?:状态栏|状态|思维链|思考|status|think)\][\s\S]*?(?:\[\/[^\]]+\]|$)|【(?:状态栏|状态|思维链|思考)[^】]*】[^\n]*|<\/?[^>\n]+>/giu;

export function rawBlocks(raw) {
    const ranges=[...raw.matchAll(special)].map(m=>[m.index,m.index+m[0].length]);
    // Sanitizers can strip a custom tag while leaving its private text in an ordinary paragraph.
    const opaque=/<([a-z][\w:-]*)\b[^>]*>/gi;
    for (const m of raw.matchAll(opaque)) {
        const tag=m[1].toUpperCase();
        if(safeTags.has(tag) || narrativeTags.has(tag) || ['A','IMG','HR'].includes(tag) || m[0].endsWith('/>'))continue;
        const end=raw.toLowerCase().indexOf('</'+m[1].toLowerCase()+'>',m.index+m[0].length);
        ranges.push([m.index,end<0?raw.length:end+m[1].length+3]);
    }
    // Regex/sanitizing can remove a status panel's attributes before DOM traversal.
    const wrappers=new Map();
    for(const m of raw.matchAll(/<(\/?)(div|section|article|main|story|narrative|content)\b([^>]*)>/gi)) {
        const name=m[2].toUpperCase(), attrs=m[3].trim();
        if(!wrappers.has(name))wrappers.set(name,[]);
        const stack=wrappers.get(name);
        if(m[1]) {
            const start=stack.pop();
            if(start!=null)ranges.push([start,m.index+m[0].length]);
        } else if(!attrs.endsWith('/')) {
            const cls=/^class\s*=\s*(["'])([^"']*)\1$/i.exec(attrs);
            stack.push(!attrs || (cls && narrativeClasses.test(cls[2].trim())) ? null : m.index);
        }
    }
    for(const stack of wrappers.values())for(const start of stack)if(start!=null)ranges.push([start,raw.length]);
    const panels=/(?:^|\n)[ \t]*(?:【(?:状态栏|人物状态|状态|思考|思维链)】|(?:状态栏|思维链)[：:])[^\n]*(?:\n(?!\s*\n)[^\n]+)*/g;
    for(const m of raw.matchAll(panels))ranges.push([m.index,m.index+m[0].length]);
    return ranges.sort((a,b)=>a[0]-b[0]);
}
function eligible(node,root) {
    for (let el=node.parentElement;el && el!==root;el=el.parentElement) {
        if(narrativeTags.has(el.tagName)) {
            if(el.getAttributeNames().some(a=>a!=='class') || (el.className && !narrativeClasses.test(el.className.trim())))return false;
        } else if(!safeTags.has(el.tagName))return false;
        if (unsafeClass.test(el.className) || el.hidden || el.matches('[aria-hidden=true],[contenteditable],[style],[role=button],[data-status],.iv-word')) return false;
    }
    return true;
}
export function collect(root,raw) {
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    const blocks=rawBlocks(raw), parts=[];
    let cursor=0,node;
    while ((node=walker.nextNode())) {
        const text=node.data;
        if (!text.trim()) continue;
        const exact=raw.indexOf(text,cursor), safe=eligible(node,root);
        // A display-only regex may rewrite one clause. Anchor the other intact clauses independently.
        const pieces=exact>=0 ? [{index:0,0:text}] : text.matchAll(/[^。！？；，、\n]+[。！？；，、]?/gu);
        for(const piece of pieces) {
            const value=piece[0],at=exact>=0?exact:raw.indexOf(value,cursor);
            if(at<0 || (exact<0 && value.trim().length<2))continue;
            cursor=at+value.length;
            if (!safe || !/\p{Script=Han}/u.test(value)) continue;
            let begin=at;
            for (const [a,b] of blocks) {
                if (b<=begin || a>=cursor) continue;
                if (a>begin) parts.push({start:begin,text:raw.slice(begin,a),node,offset:piece.index+begin-at});
                begin=Math.max(begin,b);
            }
            if (begin<cursor) parts.push({start:begin,text:raw.slice(begin,cursor),node,offset:piece.index+begin-at});
        }
    }
    return parts;
}
export function clearMarks(root) {
    for (const mark of root.querySelectorAll('.iv-word')) if (mark.shadowRoot) restoreMark(mark);
}
export function restoreMark(mark) {
    const parent=mark.parentNode;
    if (!parent) return;
    mark.replaceWith(document.createTextNode(mark.textContent)); parent.normalize();
}
export function paint(parts,matches,onWordClick,reading='annotate',wordStates={}) {
    for (const m of [...matches].sort((a,b)=>b.start-a.start)) {
        const key=m.start+':'+m.end;
        if(wordStates[key]==='plain')continue;
        const p=parts.find(p=>p.start<=m.start && p.start+p.text.length>=m.end);
        if (!p?.node.isConnected) continue;
        const at=p.offset+m.start-p.start;
        if (p.node.data.slice(at,at+m.source.length)!==m.source) continue;
        const target=p.node.splitText(at); target.splitText(m.source.length);
        const mark=document.createElement('span');
        mark.className='iv-word'; mark.textContent=m.source;
        const shadow=mark.attachShadow({mode:'open'});
        const btn=document.createElement('button');
        btn.type='button'; btn.setAttribute('part','word');
        function displayWord(english) {
            mark.classList.toggle('iv-english',english);
            btn.textContent=english?m.word:m.source;
            const label=reading!=='replace' ? '查看 '+m.word+' 的释义' :
                english ? m.word+'，切换为中文并查看释义' : m.source+'，切换为英文 '+m.word;
            btn.setAttribute('aria-label',label);
        }
        displayWord(reading==='replace' && wordStates[key]!=='read');
        btn.addEventListener('click',ev=>{
            ev.stopPropagation();
            if(reading!=='replace')return onWordClick(mark,m,key);
            const english=!mark.classList.contains('iv-english');
            displayWord(english);
            onWordClick(mark,m,key,english?'english':'read');
        });
        shadow.append(btn); target.replaceWith(mark);
    }
}
export function patternRanges(patterns,parts,signal) {
    if (!patterns.length) return Promise.resolve([]);
    return new Promise((resolve,reject)=>{
        signal.throwIfAborted();
        const w=new Worker(new URL('./pattern-worker.js',import.meta.url));
        const finish=(fn,v)=>{clearTimeout(timer);w.terminate();signal.removeEventListener('abort',abort);fn(v);};
        const abort=()=>finish(reject,signal.reason);
        const timer=setTimeout(()=>finish(reject,new Error('黑名单正则运行超时，本条保留中文')),1000);
        signal.addEventListener('abort',abort,{once:true});
        w.onerror=()=>finish(reject,new Error('黑名单正则运行失败'));
        w.onmessage=({data})=>data.error?finish(reject,new Error(data.error)):finish(resolve,data.ranges);
        w.postMessage({patterns,parts:parts.map(({text,start})=>({text,start}))});
    });
}
