import {get, put, request, transact} from './store.js';

// The database is already scoped to the signed-in SillyTavern account.
const recordId = endpoint => ['api-key', endpoint.trim()];

export async function readKey(db, endpoint) {
    return (await get(db, 'meta', recordId(endpoint)))?.value ?? '';
}

export function saveKey(db, endpoint, value) {
    if (!endpoint.trim()) throw new Error('请先填写辅助模型地址');
    // An empty value also prevents an older tab from restoring a deleted key.
    return put(db, 'meta', {id: recordId(endpoint), value: value.trim()});
}

export async function migrateSessionKeys(db, profile) {
    const prefix = JSON.stringify(['iv-key', profile]).slice(0, -1) + ',';
    const legacy = [];
    for (let i = 0; i < sessionStorage.length; i++) {
        const name = sessionStorage.key(i);
        if (!name?.startsWith(prefix)) continue;
        let parts;
        try { parts = JSON.parse(name); } catch { continue; }
        if (parts.length !== 3 || typeof parts[2] !== 'string' || !parts[2].trim()) continue;
        legacy.push({name, id: recordId(parts[2]), value: sessionStorage.getItem(name)});
    }
    if (!legacy.length) return;
    await transact(db, ['meta'], 'readwrite', async store => {
        for (const {id, value} of legacy) {
            if (value && !(await request(store.get(id)))) store.put({id, value});
        }
    });
    for (const {name} of legacy) sessionStorage.removeItem(name);
}
