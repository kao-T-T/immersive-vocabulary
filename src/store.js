export const request = req => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
});

export async function openStore(profile) {
    const req = indexedDB.open('immersive-vocabulary:' + profile, 2);
    req.onupgradeneeded = event => {
        const db = req.result;
        if (event.oldVersion === 0) {
            for (const name of ['base', 'edits', 'cache', 'details', 'meta']) {
                const store = db.createObjectStore(name, { keyPath: 'id' });
                if (name === 'base' || name === 'edits') store.createIndex('aliases', 'aliases', { multiEntry: true });
            }
        }
        const favorites = db.createObjectStore('favorites', { keyPath: 'id' });
        if (db.objectStoreNames.contains('learn')) {
            const scan = req.transaction.objectStore('learn').openCursor();
            scan.onsuccess = () => {
                const cursor = scan.result;
                if (!cursor) return;
                const {id, word, zh, favorite} = cursor.value;
                if (favorite === true && typeof word === 'string' && id === 'ec:' + word && typeof zh === 'string') {
                    favorites.put({id, word, zh});
                }
                cursor.continue();
            };
        }
    };
    const db = await request(req);
    db.onversionchange = () => db.close();
    return db;
}

export async function transact(db, names, mode, work) {
    const tx = db.transaction(names, mode);
    const done = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || new Error('事务已取消'));
    });
    try {
        const result = await work(...names.map(name => tx.objectStore(name)));
        await done;
        return result;
    } catch (err) {
        try { tx.abort(); } catch { /* already finished */ }
        await done.catch(() => {});
        throw err;
    }
}

export const get = (db, store, id) => request(db.transaction(store).objectStore(store).get(id));
export const put = (db, store, value) => transact(db, [store], 'readwrite', s => s.put(value));
export const readKeys = (db, store, keys) => {
    const s = db.transaction(store).objectStore(store);
    return Promise.all(keys.map(k => request(s.get(k))));
};
export const clearStores = (db, names) => transact(db, names, 'readwrite', (...stores) => stores.forEach(s => s.clear()));

export async function* batches(db, store, size = 200, after) {
    for (;;) {
        const range = after === undefined ? null : IDBKeyRange.lowerBound(after, true);
        const rows = await request(db.transaction(store).objectStore(store).getAll(range, size));
        if (!rows.length) break;
        yield rows;
        after = rows.at(-1).id;
        if (rows.length < size) break;
    }
}

export async function hash(value) {
    // crypto.subtle is unavailable on LAN HTTP, a common mobile ST configuration.
    const data = new TextEncoder().encode(value);
    if (!globalThis.crypto?.subtle) {
        let a = 2166136261, b = 5381;
        for (const n of data) { a = Math.imul(a ^ n, 16777619); b = Math.imul(b, 33) ^ n; }
        return [data.length, a >>> 0, b >>> 0].join('.');
    }
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
}
