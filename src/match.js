export const defaults = {
    enabled:true, mode:'hybrid', exams:['cet4','cet6','ielts'], density:7, maximum:6, minLevel:1,maxLevel:3,
    chinese:'',english:'',patterns:'',names:'',once:true,reading:'annotate',focus:true,
    endpoint:'',model:'',timeout:35,retries:1,concurrency:2,prompt:'',fallback:'local',accent:'en-US',
    color:'#70afa3',underline:true,
};
export const lines = str => String(str ?? '').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
export const blockedWords = str => String(str ?? '').split(/[\s,，、;；]+/).filter(Boolean);
const han = /^\p{Script=Han}+$/u;
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh',{granularity:'word'}) : null;

export function spans(parts, deny = []) {
    const found = [];
    for (const {start,text} of parts) {
        const forbidden = [];
        for (const name of deny) {
            if (!name) continue;
            for (let ix=text.indexOf(name); ix>=0; ix=text.indexOf(name,ix+name.length)) forbidden.push([ix,ix+name.length]);
        }
        for (const m of text.matchAll(/(?:名叫|名为|叫作|叫做|姓氏为|人称|自称|地名是)[「“『"]?([\p{Script=Han}]{2,6})/gu)) {
            const at=m.index+m[0].indexOf(m[1]); forbidden.push([at,at+m[1].length]);
        }
        const tokens = segmenter ? [...segmenter.segment(text)].map(x=>({i:x.index,s:x.segment})) :
            [...text.matchAll(/[\u3400-\u9fff]|[^\u3400-\u9fff]+/g)].map(x=>({i:x.index,s:x[0]}));
        for (let i=0; i<tokens.length; i++) {
            let term='';
            for (let j=i; j<tokens.length && term.length<16; j++) {
                if (!han.test(tokens[j].s)) break;
                term+=tokens[j].s;
                if (term.length<2 || term.length>16) continue;
                const at=tokens[i].i, end=at+term.length;
                if (forbidden.some(([a,b])=>at<b && end>a)) continue;
                if (/^(?:先生|女士|小姐|教授|博士|同学|市|县|镇|村|路|街道|山脉|公司|大学)/.test(text.slice(end))) continue;
                found.push({start:start+at,end:start+end,source:term,
                    before:text.slice(Math.max(0,at-12),at),after:text.slice(end,end+12),
                    around:text.slice(Math.max(0,at-12),Math.min(text.length,end+12))});
            }
        }
    }
    return found;
}

export function allowed(e,s) {
    return e && e.exams.some(x=>s.exams.includes(x)) && (e.difficulty ?? 2)>=s.minLevel && (e.difficulty ?? 2)<=s.maxLevel &&
        ![...blockedWords(s.english.toLowerCase()),...s.english.toLowerCase().split(/[,，;；\n]+/).map(x=>x.trim())]
            .some(x=>x===e.word.toLowerCase() || x===e.lemma?.toLowerCase());
}

function fitsGrammar(gram,o) {
    if (!gram) return true;
    const pos=gram.toLowerCase().split(/[\s./,;，；]+/);
    const verb=pos.some(x=>['v','vt','vi','verb','动词'].includes(x));
    const noun=pos.some(x=>['n','noun','名词'].includes(x));
    const adj=pos.some(x=>['a','adj','adjective','形容词'].includes(x));
    if (verb && !noun && !adj && /(?:一丝|一阵|一份|那份|这份|片刻的|他的|她的|我的)$/.test(o.before)) return false;
    if (noun && !verb && !adj && /(?:正在|开始尝试|正试图|试图|变得|显得)$/.test(o.before)) return false;
    return true;
}

export function candidates(occurrences, entries, settings) {
    const reverse = new Map();
    for (const e of entries.filter(e=>allowed(e,settings))) {
        for (const a of e.aliases) {
            if (!reverse.has(a)) reverse.set(a,[]);
            reverse.get(a).push(e);
        }
    }
    const list = [];
    for (const o of occurrences) {
        for (const e of reverse.get(o.source) || []) {
            const gram=e.senses?.[o.source] || e.pos;
            if (!fitsGrammar(gram,o)) continue;
            const cues = e.cues?.[o.source];
            const trusted = Array.isArray(cues) && (!cues.length || cues.some(s=>o.around.includes(s)));
            if (Array.isArray(cues) && !trusted) continue;
            const word=e.lemma && /^(?:了|着|过)/.test(o.after) ? e.lemma : e.word;
            // Uncurated glosses need both a single grammatical role and a contextual marker.
            const grammarMatch = /^(?:v|vi|vt)\.$/.test(gram) && (/(?:正在|试图|试着|开始|悄悄|缓缓)$/.test(o.before) || /^(?:了|着|过)/.test(o.after)) ||
                gram==='n.' && /(?:一阵|一丝|一缕|一束|一片|这份|那份|他的|她的)$/.test(o.before) ||
                /^(?:a|adj)\.$/.test(gram) && /(?:变得|显得|非常|十分|极其)$/.test(o.before);
            list.push({id:e.id,word,source:o.source,start:o.start,end:o.end,meaning:o.source,pos:gram,
                grammarMatch,trusted,focus:!!e.cues?.[o.source] && !e.exams.includes('custom')});
        }
    }
    return list;
}

// Local decisions require an authored sense and abstain on unresolved competing words.
export function localChoices(list) {
    const groups=new Map();
    for (const x of list) {
        const key=x.start+':'+x.end;
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(x);
    }
    const selected=[];
    for (const group of groups.values()) {
        const authored=group.filter(x=>x.trusted);
        if(authored.length===1)selected.push(authored[0]);
        else if(!authored.length && group.length===1 && group[0].grammarMatch)selected.push(group[0]);
    }
    return selected;
}

export function validateAI(reply, pool) {
    if (!Array.isArray(reply?.replacements)) throw new Error('辅助模型 JSON 缺少 replacements');
    const byKey = new Map(pool.map(x=>[[x.start,x.end,x.id].join('|'),x]));
    const seen = new Set(), result=[];
    for (const x of reply.replacements.slice(0,300)) {
        if (!x || !Number.isSafeInteger(x.start) || !Number.isSafeInteger(x.end)) continue;
        const key=[x.start,x.end,x.id].join('|'), ref=byKey.get(key);
        if (!ref || seen.has(key) || x.source!==ref.source || x.word!==ref.word ||
            typeof x.meaning!=='string' || !x.meaning.trim() || x.meaning.length>160) continue;
        if (result.some(y=>x.start<y.end && x.end>y.start)) continue;
        seen.add(key); result.push({...ref,meaning:x.meaning.trim()});
    }
    return result;
}

export function choose(list, settings, hanCount) {
    const limit = Math.min(settings.maximum,Math.ceil(hanCount * settings.density / 100));
    if (!limit) return [];
    const ranked = list.map(x=>{
        const score=(settings.focus && x.focus ? 5 : 0)+(x.trusted ? 2 : 0)+x.source.length/20;
        return {x,score};
    }).sort((a,b)=>b.score-a.score || a.x.start-b.x.start);
    const selected=[];
    for (const {x} of ranked) {
        if (selected.some(y=>(settings.once && x.id===y.id) || (x.start<y.end && x.end>y.start))) continue;
        selected.push(x);
        if (selected.length>=limit) break;
    }
    return selected.sort((a,b)=>a.start-b.start);
}
