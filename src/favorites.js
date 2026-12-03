import {put, request, transact} from './store.js';
import {button, dialog, el, icon, tr} from './widgets.js';

function removeFavorite(db, id) {
    return transact(db, ['favorites'], 'readwrite', store => store.delete(id));
}

export function favoriteButton(db, entry, saved) {
    const toggle = button('收藏生词', async () => {
        if (saved) {
            await removeFavorite(db, entry.id);
        } else {
            const {id, word, zh} = entry;
            await put(db, 'favorites', {id, word, zh});
        }
        saved = !saved;
        render();
    });
    function render() {
        toggle.replaceChildren(icon('bookmark'), document.createTextNode(tr(saved ? '已收藏' : '收藏生词')));
        toggle.setAttribute('aria-label', tr('收藏生词'));
        toggle.setAttribute('aria-pressed', String(saved));
        toggle.title = tr(saved ? '取消收藏' : '收藏生词');
    }
    render();
    return toggle;
}

export async function showFavorites(db) {
    const {body} = dialog('我的收藏');
    const list = el('div', null, 'iv-favorites');
    const more = button('显示更多', loadPage);
    more.hidden = true;
    body.append(list, more);
    let after;

    function showEmpty() {
        if (!list.childElementCount && more.hidden) list.append(el('p', tr('还没有收藏。点开剧情中的词，选择「收藏生词」。')));
    }
    async function loadPage() {
        const store = db.transaction('favorites').objectStore('favorites');
        const rows = await request(store.getAll(after ? IDBKeyRange.lowerBound(after, true) : null, 41));
        for (const {id, word, zh} of rows.slice(0, 40)) {
            const row = el('div', null, 'iv-favorite-row');
            const definition = el('div');
            definition.append(el('strong', word), el('span', zh));
            const remove = button('取消收藏', async () => {
                await removeFavorite(db, id);
                row.remove();
                showEmpty();
            });
            remove.setAttribute('aria-label', tr('取消收藏') + ' ' + word);
            row.append(definition, remove);
            list.append(row);
            after = id;
        }
        more.hidden = rows.length <= 40;
        showEmpty();
    }
    await loadPage();
}
