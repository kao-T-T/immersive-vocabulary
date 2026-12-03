import { batches, get, readKeys, request, transact } from './store.js';

export const examLabels = {cet4:'CET-4', cet6:'CET-6', ielts:'IELTS', toefl:'TOEFL', ky:'考研', gre:'GRE', custom:'自定义'};
export const entryId = word => 'ec:' + word.trim().toLowerCase();
export const byId = async (db, id) => {
    const row = await get(db, 'edits', id) ?? await get(db, 'base', id);
    return row?.deleted ? undefined : row;
};

export async function installPacks(db, progress) {
    const read = async name => {
        const response = await fetch(new URL('../data/packs/' + name, import.meta.url));
        if (!response.ok) throw new Error('词库 '+name+' 读取失败（HTTP '+response.status+'）');
        return response.json();
    };
    const manifest = await read('index.json');
    const state = await get(db, 'meta', 'packs');
    if (state?.version === manifest.version && state.next === manifest.pages.length) return manifest;
    let start = state?.version === manifest.version ? state.next : 0;
    if (!start) await transact(db, ['base','meta'], 'readwrite', (s,m) => {
        s.clear(); m.put({id:'packs',version:manifest.version,next:0});
    });
    for (let i = start; i < manifest.pages.length; i++) {
        const rows = await read(manifest.pages[i].file);
        if (!Array.isArray(rows) || rows.length !== manifest.pages[i].count) throw new Error('词库分片不完整');
        await transact(db, ['base','meta'], 'readwrite', (s,m) => {
            rows.forEach(row => s.put(row));
            m.put({id:'packs',version:manifest.version,next:i+1});
        });
        progress(i+1, manifest.pages.length);
    }
    return manifest;
}

export async function byAliases(db, terms) {
    const tx = db.transaction(['base','edits']);
    const lookups = ['base','edits'].flatMap(name => {
        const idx = tx.objectStore(name).index('aliases');
        return terms.map(term => request(idx.getAllKeys(term)));
    });
    const ids = [...new Set((await Promise.all(lookups)).flat())];
    const [base, edits] = await Promise.all(['base','edits'].map(s => readKeys(db,s,ids)));
    return ids.map((_, i) => edits[i] ?? base[i]).filter(e => e && !e.deleted);
}

export async function* entries(db, query = '', exam = '', after = '') {
    // Merge two ordered cursor streams. Edits and tombstones shadow the bundled row.
    async function* flat(store) { for await (const list of batches(db,store,160,after)) yield* list; }
    const a = flat('base'), b = flat('edits');
    let left = await a.next(), right = await b.next();
    const needle = query.toLowerCase().trim();
    while (!left.done || !right.done) {
        const l = left.value, r = right.value;
        let item;
        if (r && (!l || r.id <= l.id)) {
            item = r; right = await b.next();
            if (l?.id === r.id) left = await a.next();
        } else { item = l; left = await a.next(); }
        if (!item.deleted && (!exam || item.exams.includes(exam)) &&
            (!needle || item.word.includes(needle) || item.zh.includes(needle) || item.aliases.some(x => x.includes(needle)))) yield item;
    }
}

export async function saveEntries(db, rows, merge = true) {
    // Entire user operation, including revision bump, commits or rolls back together.
    await transact(db,['base','edits','meta'],'readwrite',async (base,edits,meta) => {
        for (const row of rows) {
            if (!merge || row.deleted) { edits.put(row); continue; }
            const old = await request(edits.get(row.id)) ?? await request(base.get(row.id));
            const entry = {...old,...Object.fromEntries(Object.entries(row).filter(([,v]) => v !== '' && !(Array.isArray(v) && !v.length))),deleted:false};
            for (const field of ['aliases','exams','examples','collocations','synonyms','antonyms','derivatives']) {
                if (row[field] || old?.[field]) entry[field] = [...new Set([...(old?.[field] || []),...(row[field] || [])])];
            }
            if(old?.zh && !old.zh.split('\n').includes(row.zh) && old.zh!==row.zh) entry.zh=[...new Set((old.zh+'\n'+row.zh).split('\n'))].join('\n');
            entry.cues={...old?.cues,...row.cues};
            edits.put(entry);
        }
        const rev = await request(meta.get('revision'));
        meta.put({id:'revision',value:(rev?.value || 0)+1});
    });
}
