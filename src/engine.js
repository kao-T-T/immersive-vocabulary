import {byAliases, byId} from './dictionary.js';
import {allowed, blockedWords, candidates, lines, localChoices, spans, validateAI} from './match.js';
import {patternRanges} from './display.js';
import {taskPrompt} from './api.js';

function windows(parts) {
    const groups=[]; let group=[],size=0;
    for (const p of parts) for (let at=0;at<p.text.length;at+=1400) {
        const text=p.text.slice(at,at+1400);
        if (size+text.length>1600 && group.length) {groups.push(group);group=[];size=0;}
        group.push({start:p.start+at,text});size+=text.length;
    }
    if (group.length) groups.push(group);
    return groups;
}
export async function analyze({db,parts,s,names,api,key,signal,log}) {
    const deny=[...names,...blockedWords(s.names),...blockedWords(s.chinese)];
    const protectedRanges=await patternRanges(lines(s.patterns),parts,signal);
    const segments=[];
    for (const p of parts) {
        let at=p.start, end=at+p.text.length;
        for (const [a,b] of protectedRanges.filter(([a,b])=>b>p.start && a<end).sort((x,y)=>x[0]-y[0])) {
            if (a>at) segments.push({start:at,text:p.text.slice(at-p.start,a-p.start)});
            at=Math.max(b,at);
        }
        if (at<end) segments.push({start:at,text:p.text.slice(at-p.start)});
    }
    const output=[];
    let offline=s.mode==='local' || !s.endpoint || !s.model;
    for (const fragments of windows(segments)) {
        signal.throwIfAborted();
        const occ=spans(fragments,deny);
        const terms=[...new Set(occ.map(x=>x.source))];
        if (!terms.length) continue;
        let pool=[];
        // Pure AI chooses words independently. Only its proposed IDs are read, then checked.
        if (s.mode!=='ai' || offline) pool=candidates(occ,await byAliases(db,terms),s);
        if (offline) { if(s.mode==='local' || s.fallback==='local') output.push(...localChoices(pool)); continue; }
        try {
            let instruction, data={fragments,exams:s.exams};
            if (s.mode==='hybrid') {
                if (!pool.length) continue;
                const shortlist=pool.sort((a,b)=>Number(b.trusted)-Number(a.trusted)).slice(0,120);
                const refs=[...new Set(shortlist.map(x=>x.id))];
                const definitions=await Promise.all(refs.map(id=>byId(db,id)));
                data.dictionary=definitions.filter(Boolean).map(e=>({id:e.id,pos:e.pos,zh:e.zh.slice(0,160)}));
                data.candidates=shortlist.map(({word,source,id,start,end})=>({word,source,id,start,end}));
                pool=shortlist;
                instruction=' 只从 candidates 选择，可全不选。';
            } else instruction=' 自主提取适合教学的中文词语，选择考试范围内的英文词典原形，词条 id 为 ec: 后接小写英文。';
            const answer=await api.chat(s,key,taskPrompt+instruction,data,signal);
            if (s.mode==='ai') {
                if (!Array.isArray(answer?.replacements)) throw new Error('辅助模型 JSON 格式错误');
                const ids=[...new Set(answer.replacements.slice(0,300).map(x=>x?.id).filter(id=>typeof id==='string' && id.length<=104))];
                const entries=await Promise.all(ids.map(id=>byId(db,id)));
                pool=candidates(occ,entries.filter(e=>allowed(e,s)),s);
            }
            output.push(...validateAI(answer,pool));
        } catch(err) {
            signal.throwIfAborted(); offline=true;
            log(err.message+'；该片段及后续片段'+(s.fallback==='local'?'改用本地词库':'保留原文'));
            if (s.fallback==='local') output.push(...localChoices(candidates(occ,await byAliases(db,terms),s)));
        }
    }
    return output;
}
