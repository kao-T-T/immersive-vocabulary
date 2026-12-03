import {el,icon,notice,tr} from './widgets.js';
import {showFavorites} from './favorites.js';

function action(label,cls,handler) {
    const b=el('button',null,cls);b.type='button';b.setAttribute('aria-label',tr(label));b.title=tr(label);
    b.addEventListener('click',handler);return b;
}

export function settingsCard(page,title) {
    const card=el('section',null,'iv-settings-card'),body=el('div',null,'iv-body');
    card.append(el('h3',tr(title)),body);page.append(card);return body;
}

export function createSettingsPanel(mount,app) {
    const shell=el('dialog',null,'iv-settings');
    shell.id='iv-reader-panel';shell.setAttribute('aria-labelledby','iv-reader-title');
    const entry=action('打开沉浸式英语学习','iv-entry',()=>open(entry));
    entry.append(icon('book-open'),el('b','Immersive Vocabulary · 沉浸式英语学习'),icon('chevron-right'));
    const edge=action('打开词汇侧边栏','iv-edge',()=>open(edge));
    edge.append(icon('book-open'),el('span',tr('词汇')));
    for(const b of [entry,edge]){b.setAttribute('aria-controls',shell.id);b.setAttribute('aria-haspopup','dialog');b.setAttribute('aria-expanded','false');}

    const header=el('header',null,'iv-panel-head'),brand=el('span',null,'iv-brand-mark');
    brand.append(icon('book-open'));
    const identity=el('div',null,'iv-identity'),title=el('h2',tr('沉浸式英语学习'));title.id='iv-reader-title';
    identity.append(title,el('span','Immersive Vocabulary'));
    const close=action('关闭侧边栏','iv-icon-btn',()=>shell.close());close.append(icon('xmark'));
    header.append(brand,identity,close);

    const layout=el('div',null,'iv-panel-layout'),nav=el('nav',null,'iv-rail'),main=el('div',null,'iv-panel-main');
    nav.setAttribute('aria-label',tr('词汇设置导航'));
    nav.setAttribute('role','tablist');nav.setAttribute('aria-orientation','vertical');
    const pages={},tabs=[];
    for(const [id,short,name,glyph] of [
        ['reading','阅读','阅读设置','book-open-reader'],['favorites','收藏','我的收藏','bookmark'],
        ['model','模型','辅助模型','sliders'],
        ['lexicon','词库','词库管理','layer-group'],['rules','规则','规则与外观','palette'],
    ]) {
        const tab=action(name,'iv-nav-item',()=>select(tab));
        tab.id='iv-nav-'+id;tab.setAttribute('role','tab');tab.setAttribute('aria-controls','iv-page-'+id);
        tab.append(icon(glyph),el('span',tr(short)));nav.append(tab);tabs.push(tab);
        const page=el('section',null,'iv-page');page.id='iv-page-'+id;page.setAttribute('role','tabpanel');
        page.setAttribute('aria-labelledby',tab.id);page.tabIndex=0;page.append(el('h2',tr(name)));
        pages[id]=page;main.append(page);
    }
    const favoriteBody=el('div',null,'iv-settings-card');
    pages.favorites.append(favoriteBody);
    function refreshFavorites() {
        if (!pages.favorites.hidden) {
            showFavorites(app.db,favoriteBody).catch(err=>notice(err.message));
        }
    }
    function select(active) {
        for(const tab of tabs) {
            const selected=tab===active;
            tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;
            document.getElementById(tab.getAttribute('aria-controls')).hidden=!selected;
        }
        main.scrollTop=0;
        refreshFavorites();
    }
    nav.addEventListener('keydown',ev=>{
        const at=tabs.indexOf(ev.target);if(at<0)return;
        const target={ArrowDown:(at+1)%tabs.length,ArrowUp:(at+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[ev.key];
        if(target===undefined)return;
        ev.preventDefault();select(tabs[target]);tabs[target].focus();
    });
    let opener,available=true;
    function open(trigger) {
        if(!available || shell.open)return;
        opener=trigger;shell.showModal();
        refreshFavorites();
        for(const b of [entry,edge])b.setAttribute('aria-expanded','true');
        nav.querySelector('[aria-selected=true]').focus({preventScroll:true});
    }
    shell.addEventListener('close',()=>{
        for(const b of [entry,edge])b.setAttribute('aria-expanded','false');
        if(available && opener?.isConnected && !opener.hidden)opener.focus({preventScroll:true});
    });
    function outside(ev) {
        const r=shell.getBoundingClientRect();
        return ev.target===shell && (ev.clientX<r.left || ev.clientX>r.right || ev.clientY<r.top || ev.clientY>r.bottom);
    }
    let backdropPress=false;
    shell.addEventListener('pointerdown',ev=>{backdropPress=outside(ev);});
    shell.addEventListener('click',ev=>{if(backdropPress && outside(ev))shell.close();backdropPress=false;});
    app.updatePanelEntry=()=>{edge.hidden=!available || !app.s.enabled;};
    app.setPanelAvailable=value=>{
        available=value;entry.hidden=!value;shell.hidden=!value;app.updatePanelEntry();
        if(!value && shell.open){
            for(const child of [...document.querySelectorAll('.iv-dialog[open]')].reverse())child.close();
            shell.close();
        }
    };
    layout.append(nav,main);shell.append(header,layout);mount.append(entry);document.body.append(edge,shell);
    select(tabs[0]);app.updatePanelEntry();
    return pages;
}
