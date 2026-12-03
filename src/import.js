import { entryId } from './dictionary.js';

export const fields = ['word','lemma','zh','aliases','pos','exams','phonetic','uk','us','en','frequency','difficulty','collocations','examples','synonyms','antonyms','forms','roots','derivatives'];
const lists = ['aliases','exams','collocations','examples','synonyms','antonyms','derivatives'];
const split = v => Array.isArray(v) ? v : String(v ?? '').split(/[|；;]/);
const clean = v => {
    if (typeof v === 'string' || typeof v === 'number') return String(v).trim();
    if (v && typeof v.en === 'string' && typeof v.zh === 'string') return v.en + ' — ' + v.zh;
    throw new Error('字段须为文字或双语例句对象');
};

export function normalize(input, mapping = {}) {
    const out = {};
    for (const field of fields) {
        const key = mapping[field] ?? field;
        const v = input[key];
        if (v == null || v === '') continue;
        if (lists.includes(field)) out[field] = [...new Set(split(v).map(clean).filter(Boolean))];
        else if (field === 'frequency' || field === 'difficulty') {
            const n = Number(v);
            if (!Number.isInteger(n) || n < (field === 'difficulty' ? 1 : 0) || (field === 'difficulty' && n > 3)) throw new Error('词频或难度无效');
            out[field] = n;
        } else out[field] = clean(v);
    }
    if (!/^[a-z]+(?:[ '-][a-z]+)*$/i.test(out.word || '') || out.word.length > 100 || !out.zh) throw new Error('需要英文词和中文释义');
    out.word = out.word.toLowerCase();
    out.lemma = (out.lemma || out.word).toLowerCase();
    if (!/^[a-z]+(?:[ '-][a-z]+)*$/.test(out.lemma)) throw new Error('英文原形格式有误');
    out.id = entryId(out.word);
    out.pos ||= '';
    out.difficulty ??= 2;
    out.aliases ??= out.zh.replace(/(?:^|\s)[a-z]+\.\s*/gi,'').split(/[,，;；、\n]/).map(s=>s.trim()).filter(s=>/^[\p{Script=Han}]{2,16}$/u.test(s));
    if (out.aliases.some(s=>!/^[\p{Script=Han}]{2,16}$/u.test(s))) throw new Error('匹配词须为 2–16 个汉字');
    out.exams = [...new Set([...(out.exams || []).map(s=>s.toLowerCase()),'custom'])];
    // Explicit Chinese aliases authorize local matching for this custom sense.
    out.cues = Object.fromEntries(out.aliases.map(s => [s,[]]));
    if (input.cues && typeof input.cues==='object' && !Array.isArray(input.cues)) {
        out.cues=Object.fromEntries(Object.entries(input.cues).filter(([a,v])=>out.aliases.includes(a) && Array.isArray(v) && v.every(x=>typeof x==='string' && x.length<=40)));
    }
    if(input.senses && typeof input.senses==='object' && !Array.isArray(input.senses)) {
        out.senses=Object.fromEntries(Object.entries(input.senses).filter(([a,v])=>out.aliases.includes(a) && typeof v==='string' && v.length<=80));
    }
    return out;
}

export function csvRows(text, delimiter = ',') {
    const rows = [];
    let row = [], cell = '', quoted = false, closed = false;
    for (let i=0; i<text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c === '"' && text[i+1] === '"') { cell += '"'; i++; }
            else if (c === '"') { quoted = false; closed = true; }
            else cell += c;
        } else if (c === delimiter) { row.push(cell); cell=''; closed=false; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && text[i+1] === '\n') i++;
            row.push(cell); if (row.some(x=>x.trim())) rows.push(row);
            row=[]; cell=''; closed=false;
        } else if (c === '"' && !cell && !closed) quoted = true;
        else if (closed || c === '"') throw new Error('CSV 引号位置无效');
        else cell += c;
    }
    if (quoted) throw new Error('CSV 引号未闭合');
    row.push(cell); if (row.some(x=>x.trim())) rows.push(row);
    return rows;
}

export function parseFile(text, name) {
    text = text.replace(/^\uFEFF/,'');
    let rows;
    if (/\.json$/i.test(name)) {
        const data = JSON.parse(text);
        rows = Array.isArray(data) ? data : data.entries;
    } else if (/\.csv$/i.test(name)) {
        const [headers,...data] = csvRows(text);
        if (!headers || new Set(headers).size !== headers.length) throw new Error('CSV 需要唯一列名');
        rows = data.map((r,i) => {
            if (r.length !== headers.length) throw new Error('第 '+(i+2)+' 行列数有误');
            return Object.fromEntries(headers.map((key,j)=>[key.trim(),r[j]]));
        });
    } else if (/\.txt$/i.test(name)) {
        rows = csvRows(text,'\t').map(r => ({word:r[0],zh:r[1],pos:r[2],aliases:r[3]}));
    } else throw new Error('请选择 JSON、CSV 或 TXT');
    if (!Array.isArray(rows) || !rows.length || rows.some(r=>!r || Array.isArray(r) || typeof r !== 'object')) throw new Error('词条列表为空或格式有误');
    return rows;
}

export function preview(rows, mapping) {
    const result = new Map(), errors = [];
    rows.forEach((r,i) => {
        try {
            const e = normalize(r,mapping), old = result.get(e.id);
            if (old) {
                for (const field of lists) if(old[field] || e[field]) e[field]=[...new Set([...(old[field] || []),...(e[field] || [])])];
                for (const field of ['zh','en']) if(old[field] && e[field]!==old[field]) e[field]=[old[field],e[field]].filter(Boolean).join('\n');
                e.cues={...old.cues,...e.cues};
            }
            result.set(e.id,e);
        } catch (err) { errors.push('第 '+(i+1)+' 条 · '+err.message); }
    });
    return {entries:[...result.values()],errors};
}
