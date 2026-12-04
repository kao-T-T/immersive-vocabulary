import {collect,clearMarks,paint,restoreMark} from './display.js';
import {choose} from './match.js';
import {analyze} from './engine.js';
import {get,hash,put,request,transact} from './store.js';
import {closeCard,showCard} from './card.js';
import {button,dialog,el,notice} from './widgets.js';

export function latestAiId(messages) {
    for(let id=messages.length-1;id>=0;id--) {
        const msg=messages[id];
        if(msg && !msg.is_user && !msg.is_system)return id;
    }
    return -1;
}

export function connect(app,context) {
    const chat=document.querySelector('#chat');
    let target, targetRow, enrolledRaw, job, timer, pendingMode=0, deferredMode=0;
    let generation=false,generationSince=0;
    const rowAt=id=>Number.isInteger(Number(id))?chat.querySelector(':scope > .mes[mesid="'+Number(id)+'"]'):null;
    const rowId=row=>Number(row.getAttribute('mesid'));
    const rootOf=row=>row.querySelector('.mes_block .mes_text') ?? row.querySelector('.mes_text');
    function session(c) {
        return [c.groupId || '',c.characters?.[c.characterId]?.avatar || c.name2 || '',c.getCurrentChatId?.() ?? c.chatId ?? ''];
    }
    function identity(c,msg,id) {
        return JSON.stringify([...session(c),msg.send_date ?? id,msg.name || '',msg.swipe_id ?? 0]);
    }
    function stop() {job?.controller.abort();job=undefined;}
    function cancel() {
        closeCard();stop();clearTimeout(timer);timer=undefined;pendingMode=0;deferredMode=0;
    }
    function clearRow(row) {
        if(!row)return;
        const root=rootOf(row);
        if(root)clearMarks(root);
        row.querySelector('.iv-message-action')?.remove();
    }
    function selectTarget() {
        const messages=context().chat,id=latestAiId(messages),msg=messages[id],row=id<0?null:rowAt(id);
        if(msg===target && row===targetRow)return row;
        const previous=targetRow;
        const sameMessage=msg && msg===target;
        const mode=sameMessage?Math.max(pendingMode,deferredMode,job?.mode || 0):0;
        if(!sameMessage){enrolledRaw=undefined;app.analysisStatus('');}
        target=msg;targetRow=row;cancel();pendingMode=mode;
        if(previous?.isConnected)changeDOM(()=>clearRow(previous));
        return row;
    }
    function changeDOM(fn) {
        // Drain previously queued external mutations before ignoring our own synchronous DOM writes.
        const queued=observer.takeRecords();if(queued.length) changed(queued);
        const result=fn();observer.takeRecords();return result;
    }
    function queue(mode=0) {
        if(!app.s.enabled)return;
        const row=selectTarget();
        pendingMode=Math.max(pendingMode,mode);
        if(!row || timer)return;
        timer=setTimeout(()=>{
            timer=undefined;
            if(row!==selectTarget())return;
            const level=pendingMode;pendingMode=0;
            run(row,level).catch(err=>{
                if(err.name==='AbortError' || row!==targetRow)return;
                const text='分析失败：'+err.message;
                app.log(text);if(level===2)report(text);else app.analysisStatus(text);
            });
        },45);
    }
    function report(message) {app.analysisStatus(message);notice(message);}
    function toolbar(row) {
        const area=row.querySelector('.extraMesButtons') ?? row.querySelector('.mes_buttons');
        if(!area || area.querySelector('.iv-message-action'))return;
        const open=button('词汇',()=>{
            const c=context(),m=c.chat[rowId(row)];if(!m)return;
            const {d,body}=dialog('本条消息');
            const stillCurrent=()=>selectTarget()===row && target===m;
            body.append(button('重新分析',()=>{d.close();if(stillCurrent())queue(2);}),
                button('撤销替换',async()=>{
                    const msgId=identity(c,m,rowId(row)),raw=m.mes;
                    if(!stillCurrent()){d.close();return;}
                    cancel();enrolledRaw=undefined;
                    changeDOM(()=>clearMarks(rootOf(row)));closeCard();
                    await put(app.db,'meta',{id:'hide:'+await hash(msgId+raw),value:true});d.close();
                }),button('查看酒馆原文',()=>{const orig=dialog('酒馆消息原文');orig.body.append(el('pre',m.mes));}));
        });
        open.classList.add('iv-message-action','mes_button');open.title='沉浸式英语学习';area.append(open);
    }
    async function run(row,mode) {
        if(!app.s.enabled || !row.isConnected)return;
        const id=rowId(row),c=context(),msg=c.chat[id],root=rootOf(row);
        if(id!==latestAiId(c.chat) || msg!==target || typeof msg?.mes!=='string')return;
        if(!root || root.querySelector('textarea,[contenteditable=true]')) {
            if(mode===2)report('正文暂不可读，请等待显示或结束消息编辑后再分析');
            return;
        }
        toolbar(row);
        const outcome=(level,text)=>{
            const result='AI 回复 #'+id+' · '+text;
            if(level===2)report(result);
            else if(level || enrolledRaw===msg.mes)app.analysisStatus(result);
        };
        if(!app.s.maximum || !app.s.density || !app.s.exams.length) {
            outcome(mode,!app.s.exams.length?'请先在词库管理中勾选一个词库':'当前标注数量为 0，请调高密度和每条上限');
            return;
        }
        const stream=c.streamingProcessor;
        if(generation && !stream && !app.hostGenerating() && Date.now()-generationSince>1500)end();
        if((generation || (stream && !stream.isFinished && !stream.isStopped && !stream.abortController?.signal.aborted)) && id>=c.chat.length-1) {
            deferredMode=Math.max(deferredMode,1,mode);
            if(mode===2)app.analysisStatus('正在生成，完成后会分析这条回复');
            return;
        }
        const raw=msg.mes,ident=identity(c,msg,id);
        const prior=job;
        if(prior?.raw===raw && prior.ident===ident && prior.root===root){prior.mode=Math.max(prior.mode,mode);return;}
        stop();
        const controller=new AbortController(),{signal}=controller;
        const task={raw,ident,root,controller,mode};job=task;
        const valid=()=>{
            const live=context(),message=live.chat[rowId(row)];
            return !signal.aborted && app.s.enabled && row.isConnected && rootOf(row)===root && message===msg &&
                rowId(row)===latestAiId(live.chat) && msg.mes===raw && identity(live,msg,rowId(row))===ident && !root.querySelector('textarea,[contenteditable=true]');
        };
        try {
            const s={...app.s}, revision=app.revision;
            const msgKey=await hash(ident+raw);
            const hidden=await get(app.db,'meta','hide:'+msgKey);
            if(!valid() || (hidden?.value && task.mode!==2))return;
            if(task.mode===2 && hidden?.value)await put(app.db,'meta',{id:'hide:'+msgKey,value:false});
            if(!valid())return;
            changeDOM(()=>clearMarks(root));
            const parts=collect(root,raw);
            if(!parts.length) {
                outcome(task.mode,/\p{Script=Han}/u.test(raw)?'没有找到能与原文对齐的可标注正文，请检查消息格式或显示正则':'这条回复没有中文可标注');
                return;
            }
            const names=[...new Set([c.name1,c.name2,msg.name,...(c.groupId?(c.groups?.find(g=>g.id===c.groupId)?.members || []).map(a=>c.characters.find(ch=>ch.avatar===a)?.name):[])].filter(Boolean))].sort();
            const policy=[s.mode,s.exams.slice().sort(),s.minLevel,s.maxLevel,s.chinese,s.english,s.patterns,s.names,
                s.mode==='local'?'':[s.endpoint,s.model,s.prompt,s.fallback],names,revision,app.packVersion];
            const cacheId=await hash(JSON.stringify([4,raw,parts.map(p=>[p.start,p.text.length]),policy]));
            const cached=await get(app.db,'cache',cacheId);
            if(!valid())return;
            let choices=cached?.choices;
            if(!choices) {
                if(!task.mode && enrolledRaw!==raw)return;
                const compute=async()=>{
                    const existing=await get(app.db,'cache',cacheId);
                    if(existing)return existing.choices;
                    if(!valid())throw new DOMException('消息已切换','AbortError');
                    const result=await analyze({db:app.db,parts,s,names,api:app.api,signal,log:app.log});
                    signal.throwIfAborted();await put(app.db,'cache',{id:cacheId,choices:result});return result;
                };
                choices=await (navigator.locks ? navigator.locks.request(app.db.name+':analysis:'+cacheId,{signal},compute) : compute());
            }
            if(!valid())return;
            const wordKey='display:'+msgKey;
            const saved=await get(app.db,'meta',wordKey);
            if(!valid())return;
            const words=task.mode===2 ? {} : saved?.words || {};
            if(task.mode===2 && saved)await put(app.db,'meta',{id:wordKey,words});
            const selected=choose(choices,s,
                parts.reduce((sum,p)=>sum+(p.text.match(/\p{Script=Han}/gu)?.length || 0),0));
            if(!valid())return;
            enrolledRaw=raw;
            const latest=collect(root,raw);
            if(JSON.stringify(latest.map(p=>[p.start,p.text]))!==JSON.stringify(parts.map(p=>[p.start,p.text]))) {
                queue(task.mode);return;
            }
            function remember(key,value) {
                return transact(app.db,['meta'],'readwrite',async store=>{
                    const record=await request(store.get(wordKey)) ?? {id:wordKey,words:{}};
                    record.words[key]=value;store.put(record);
                });
            }
            changeDOM(()=>paint(latest,selected,(mark,m,key,state)=>{
                if(state)remember(key,state).catch(err=>app.log(err.message));
                if(state==='english')return closeCard();
                showCard(app,mark,m,()=>{
                    changeDOM(()=>restoreMark(mark));
                    return remember(key,'plain');
                }).catch(err=>notice(err.message));
            },s.reading,words));
            const count=root.querySelectorAll('.iv-word').length;
            outcome(task.mode,count ? '已标注 '+count+' 个词'+(s.reading==='annotate'?'，点正文里带标记的中文可看英文':'') :
                selected.length?'本条已恢复为原文':'按当前词库和规则未选出可标注的词');
        } finally {if(job===task)job=undefined;}
    }
    function changed(mutations) {
        if(!app.s.enabled)return;
        const previous=targetRow,row=selectTarget();
        if(!row)return;
        if(row!==previous){queue();return;}
        for(const m of mutations) {
            if(!row.contains(m.target))continue;
            const node=m.target.nodeType===3?m.target.parentElement:m.target;
            if((!generation && !job && node.closest('.mes_text')) ||
                [...m.addedNodes].some(n=>n.nodeType===1 && (n.matches('.mes_text') || n.querySelector('.mes_text')))) {
                queue();return;
            }
        }
    }
    const observer=new MutationObserver(changed);observer.observe(chat,{childList:true,subtree:true,characterData:true});
    const c=context(),on=(type,fn)=>{if(c.eventTypes[type])c.eventSource.on(c.eventTypes[type],fn);};
    function end(){generation=false;const mode=deferredMode;deferredMode=0;if(mode)queue(mode);}
    on('GENERATION_AFTER_COMMANDS',(type,_,dry)=>{if(!dry && !['quiet','impersonate'].includes(type)){generation=true;generationSince=Date.now();stop();}});
    // A formatter may attach or replace the row after the host delivers its message event.
    function enroll(id) {
        const messages=context().chat;
        if(!app.s.enabled || Number(id)!==latestAiId(messages) || !messages[id])return;
        selectTarget();enrolledRaw=target.mes;queue(1);
    }
    for(const event of ['MESSAGE_RECEIVED','CHARACTER_MESSAGE_RENDERED','MESSAGE_UPDATED','MESSAGE_SWIPED'])on(event,id=>{
        if(event==='CHARACTER_MESSAGE_RENDERED' && Number(id)===latestAiId(context().chat))end();
        enroll(id);
    });
    on('MESSAGE_EDITED',id=>{if(Number(id)===latestAiId(context().chat)){stop();closeCard();}});
    for(const ev of ['GENERATION_ENDED','GENERATION_STOPPED'])on(ev,()=>{
        if(!generation && !deferredMode)return;
        end();enroll(context().chat.length-1);
    });
    on('CHAT_CHANGED',()=>{cancel();enrolledRaw=undefined;generation=false;app.analysisStatus('');queue();});
    for(const ev of ['MESSAGE_DELETED','MESSAGE_SWIPE_DELETED'])on(ev,()=>queue());
    app.cancel=cancel;
    app.processRow=enroll;
    app.analyzeLatest=()=>{
        if(!app.s.enabled)return report('请先开启词汇标注');
        const row=selectTarget();
        if(!target)return report('当前聊天没有可分析的 AI 回复');
        if(!row)return report('最近一条 AI 回复尚未显示');
        app.analysisStatus('正在分析最近一条 AI 回复…');
        queue(2);
    };
    app.reset=()=>{
        cancel();app.analysisStatus('');
        changeDOM(()=>clearRow(targetRow));queue();
    };
    app.analysisReady();queue();
}
