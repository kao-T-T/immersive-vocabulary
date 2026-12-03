const setName='Immersive Vocabulary';
const installedKey='immersive-vocabulary.qr.v1';

// QR's addGlobalSet/removeGlobalSet also save chat_metadata via QuickReplySettings.save().
// Update only our link in the account configuration and refresh the native toolbar.
function setGlobalLink(host,api,visible) {
    const settings=api.settings,config=settings.config;
    const index=config.setList.findIndex(link=>link.set.name===setName);
    if(visible===null) {
        if(index<0)return;
        config.setList.splice(index,1);
    } else {
        if(index>=0)return;
        const [link]=config.constructor.from({setList:[{set:setName,isVisible:visible}]}).setList;
        if(!link)throw new Error('快捷回复预设不可用');
        config.hookQuickReplyLink(link);config.setList.push(link);
    }
    host.extensionSettings.quickReplyV2=settings.toJSON();
    host.saveSettingsDebounced();
    if(config.setListDom)config.updateSetListDom();
    settings.onSave?.();
}

// Only detach a global link that this extension installed. Keep the native preset and its edits.
export function suspendQuickReplies(host) {
    const state=host.accountStorage.getItem(installedKey);
    if(state!=='done')return;
    const api=globalThis.quickReplyApi;
    const config=api?.settings.config ?? host.extensionSettings.quickReplyV2?.config;
    const links=config?.setList;
    const link=links?.find(item=>(item.set?.name ?? item.set)===setName);
    if(!link)return;
    if(api)setGlobalLink(host,api,null);
    else {config.setList=links.filter(item=>item!==link);host.saveSettingsDebounced();}
    host.accountStorage.setItem(installedKey,link.isVisible===false?'paused-hidden':'paused-visible');
}

export function connectQuickReplies(app,host,legacy=false) {
    const actions=[
        ['iv-toggle','词汇开关','开启或暂停沉浸式词汇标注',app.toggleVocabulary],
        ['iv-analyze','分析回复','只分析当前聊天最近一条 AI 回复',app.analyzeLatest],
    ];
    for(const [name,,helpString,callback] of actions) {
        host.SlashCommandParser.addCommandObject(host.SlashCommand.fromProps({
            name,helpString,callback:async()=>{await callback();return '';},
        }));
    }

    // Without disable hooks a saved global link would survive an extension-manager disable.
    // Mount the native set into the current QR bar for this page only.
    let mounted;
    function drawLegacy() {
        const api=globalThis.quickReplyApi;
        const owned=host.accountStorage.getItem(installedKey)==='session';
        const linked=[api?.settings.config,api?.settings.chatConfig,api?.settings.charConfig]
            .some(config=>config?.setList.some(link=>link.set.name===setName));
        if(!app.s.enabled || !owned || linked) {mounted?.remove();mounted=null;return;}
        const bar=document.querySelector('#qr--bar, #qr--popout .qr--body');
        const set=api?.getSetByName(setName);
        if(!bar || !set || bar.contains(mounted))return;
        const holder=api.settings.isCombined ? bar.querySelector(':scope > .qr--buttons') : bar;
        if(holder){mounted=set.render();holder.append(mounted);}
    }
    if(legacy) {
        const observer=new MutationObserver(drawLegacy);
        observer.observe(document.body,{childList:true});
        const form=document.querySelector('#send_form');
        if(form)observer.observe(form,{childList:true});
    }
    async function install() {
        const api=globalThis.quickReplyApi;
        const state=host.accountStorage.getItem(installedKey);
        let set=api?.getSetByName(setName);
        if(set && state) {
            const obsolete=set.qrList.filter(q=>['/iv-book','/iv-review'].includes(q.message.trim()));
            for(const qr of obsolete)api.deleteQuickReply(setName,qr.id);
            if(obsolete.length)await set.save();
        }
        if(!app.s.enabled){suspendQuickReplies(host);if(legacy)drawLegacy();return;}
        if(!api)return;
        if(state==='session') {
            if(legacy){drawLegacy();return;}
            if(set)setGlobalLink(host,api,true);
            host.accountStorage.setItem(installedKey,'done');return;
        }
        if(state==='done') {
            if(legacy && api.settings.config.setList.some(link=>link.set.name===setName && link.isVisible)) {
                setGlobalLink(host,api,null);host.accountStorage.setItem(installedKey,'session');drawLegacy();
            }
            return;
        }
        if(state==='paused-visible' || state==='paused-hidden') {
            if(legacy){if(state==='paused-visible')host.accountStorage.setItem(installedKey,'session');drawLegacy();return;}
            if(set)setGlobalLink(host,api,state==='paused-visible');
            host.accountStorage.setItem(installedKey,'done');
            return;
        }
        if(set && host.accountStorage.getItem(installedKey)!=='pending')return;
        host.accountStorage.setItem(installedKey,'pending');
        set??=await api.createSet(setName,{injectInput:false,disableSend:false});
        for(const [name,label,title] of actions) {
            if(!api.getQrByLabel(setName,label))api.createQuickReply(setName,label,{message:'/'+name,title,showLabel:true});
        }
        await set.save();
        if(legacy){host.accountStorage.setItem(installedKey,'session');drawLegacy();return;}
        setGlobalLink(host,api,true);
        host.accountStorage.setItem(installedKey,'done');
    }
    // QR initializes asynchronously. If disabled, the slash commands remain usable.
    let pending=Promise.resolve();
    app.syncQuickReplies=()=>{
        pending=pending.then(install).catch(err=>app.log('同步 QR 快捷按钮失败 · '+err.message));
        return pending;
    };
    if(globalThis.quickReplyApi)app.syncQuickReplies();
    else host.eventSource.once(host.eventTypes.APP_READY,app.syncQuickReplies);
}
