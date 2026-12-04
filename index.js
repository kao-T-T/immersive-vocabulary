import * as tavern from '/script.js';
import {is_group_generating} from '/scripts/group-chats.js';
import {accountsEnabled,currentUser,getCurrentUserHandle} from '/scripts/user.js';
import {openStore,get,put} from './src/store.js';
import {readKey,saveKey,migrateSessionKeys} from './src/credentials.js';
import {installPacks,examLabels} from './src/dictionary.js';
import {defaults} from './src/match.js';
import {Auxiliary} from './src/api.js';
import {connect,latestAiId} from './src/runtime.js';
import {connectQuickReplies,suspendQuickReplies} from './src/quick-replies.js';
import {mountSettings} from './src/settings-ui.js';

const context=()=>SillyTavern.getContext();
let activeApp, startup, managerDisabled=false, resumeEnabled;
async function start(legacy) {
    if(accountsEnabled && !currentUser)throw new Error('无法确定当前酒馆账户');
    const profile=getCurrentUserHandle(),db=await openStore(profile);
    const s={...defaults,...(await get(db,'meta','settings'))?.value};
    delete s.history;delete s.aiOnly;
    const keyFor=endpoint=>readKey(db,endpoint);
    const app={db,s,keyFor,setKey:(endpoint,value)=>saveKey(db,endpoint,value),api:new Auxiliary(keyFor),logs:[],hostGenerating:()=>tavern.isGenerating?.() ?? (tavern.is_send_press || is_group_generating),cancel:()=>{}};
    app.log=message=>{
        const safe=String(message).slice(0,200);app.logs.unshift(new Date().toLocaleTimeString()+' '+safe);app.logs.length=Math.min(app.logs.length,30);
        console.info('[Immersive Vocabulary]',safe);app.logsChanged?.();
    };
    try {await migrateSessionKeys(db,profile);} catch {app.log('旧标签页的密钥未能迁移，请在辅助模型页重新填写');}
    const extras=new Set((await get(db,'meta','extraExams'))?.value || []);
    app.examOptions=()=>({...examLabels,...Object.fromEntries([...extras].map(k=>[k,k]))});
    app.revision=(await get(db,'meta','revision'))?.value || 0;
    app.dictionaryChanged=async tags=>{
        tags.forEach(k=>{if(!Object.hasOwn(examLabels,k))extras.add(k);});
        await put(db,'meta',{id:'extraExams',value:[...extras]});
        app.revision=(await get(db,'meta','revision'))?.value || 0;app.renderExams();app.reset?.();
    };
    function style() {
        document.documentElement.style.setProperty('--iv-accent',s.color);
        document.documentElement.style.setProperty('--iv-decoration',s.underline?'underline dotted':'none');
        document.documentElement.style.setProperty('--iv-chinese-color',s.underline?'inherit':s.color);
    }
    app.setting=async(k,v)=>{
        if(managerDisabled)return;
        s[k]=v;
        if(k==='enabled')app.updatePanelEntry?.();
        if(['color','underline','accent'].includes(k))style();else app.reset?.();
        const save=put(db,'meta',{id:'settings',value:{...s}});
        await Promise.all([save,k==='enabled' && app.syncQuickReplies?.()]);
    };
    activeApp=app;style();mountSettings(app);
    if(managerDisabled)pausePanel();
    const install=()=>installPacks(db,(i,total)=>app.status('正在建立本地词库索引 '+i+' / '+total));
    // Only the newest assistant reply can be pending during the initial index build.
    const host=context();
    let waiting;
    const remember=id=>{
        const messages=context().chat;
        if(Number(id)===latestAiId(messages) && messages[id])waiting={id:Number(id),message:messages[id],raw:messages[id].mes};
    };
    const events=['MESSAGE_RECEIVED','CHARACTER_MESSAGE_RENDERED','MESSAGE_UPDATED','MESSAGE_SWIPED'];
    events.forEach(k=>host.eventSource.on(host.eventTypes[k],remember));
    let manifest;
    try {manifest=await (navigator.locks ? navigator.locks.request('iv-packs-'+profile,install) : install());}
    finally {events.forEach(k=>host.eventSource.removeListener(host.eventTypes[k],remember));}
    app.packVersion=manifest.version;
    connect(app,context);
    connectQuickReplies(app,host,legacy);
    if(waiting && context().chat[waiting.id]===waiting.message && waiting.raw===waiting.message.mes)app.processRow(waiting.id);
    app.status('本地词库就绪 · '+manifest.pages.reduce((a,p)=>a+p.count,0).toLocaleString()+' 词');
    app.log('本地词库和消息监听已就绪');
    window.speechSynthesis?.getVoices();
}
function boot(legacy=false) {
    if(startup || managerDisabled)return;
    startup=start(legacy).catch(err=>{
        activeApp?.status?.('启动失败：'+err.message+'。刷新可重试，已建立的词库索引会保留。');
        console.error('[Immersive Vocabulary]',err);window.toastr?.error(err.message,'沉浸式英语学习');
    });
}
// Script-only hosts emit APP_READY after loading enabled extension scripts. A lifecycle-only
// import (e.g. disable/delete) has no matching script tag and must not start the extension.
if([...document.scripts].some(script=>script.src===import.meta.url)) {
    const host=context();
    host.eventSource.once(host.eventTypes.APP_READY,()=>{if(!startup && !managerDisabled)boot(true);});
}
export function activate() {
    boot();
}
function pausePanel() {
    resumeEnabled=activeApp.s.enabled;
    activeApp.s.enabled=false;
    activeApp.reset?.();
    activeApp.setPanelAvailable(false);
}
export async function enable() {
    managerDisabled=false;
    // When checked in the manager, the host can import only JS until its scheduled reload.
    const css=new URL('./style.css',import.meta.url).href;
    if(![...document.querySelectorAll('link[rel=stylesheet]')].some(link=>link.href===css)) {
        const link=document.createElement('link');link.rel='stylesheet';link.href=css;document.head.append(link);
    }
    if(activeApp && resumeEnabled!==undefined) {
        activeApp.s.enabled=resumeEnabled;resumeEnabled=undefined;
        activeApp.setPanelAvailable(true);
        activeApp.reset?.();await activeApp.syncQuickReplies?.();
    }
    boot();
}
export async function disable() {
    if(managerDisabled)return;
    managerDisabled=true;
    if(activeApp) {
        pausePanel();
        if(activeApp.syncQuickReplies){await activeApp.syncQuickReplies();return;}
    }
    suspendQuickReplies(context());
}
