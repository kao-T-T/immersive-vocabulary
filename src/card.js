import {byId,examLabels} from './dictionary.js';
import {get,hash,put} from './store.js';
import {el,button,icon,notice} from './widgets.js';
import {favoriteButton} from './favorites.js';

function formatForms(value) {
    if(!value || !/^(?:[pid3srt01]):/.test(value))return value;
    const names={p:'过去式',d:'过去分词',i:'现在分词','3':'第三人称单数',s:'复数',r:'比较级',t:'最高级','0':'原形'};
    return value.split('/').flatMap(item=>{
        const [key,form]=item.split(':');
        return names[key] && form ? [names[key]+' '+form] : [];
    }).join(' · ');
}
let closeCurrent=()=>{};
export const closeCard=()=>closeCurrent();
function speak(word,lang) {
    if (!window.speechSynthesis) throw new Error('此浏览器未提供语音合成');
    const voices=speechSynthesis.getVoices().filter(v=>v.localService && v.lang.toLowerCase().startsWith('en'));
    const v=voices.find(v=>v.lang.toLowerCase()===lang.toLowerCase()) ?? voices[0];
    if (!v) throw new Error('未找到本机英语语音，请在系统语音设置中安装英语声音');
    const utter=new SpeechSynthesisUtterance(word);utter.lang=v.lang;utter.voice=v;
    speechSynthesis.cancel();speechSynthesis.speak(utter);
}
export async function showCard(app,mark,m,onRestore) {
    closeCard();
    const c=el('aside',null,'iv-card'), events=new AbortController();
    const close=()=>{events.abort();c.remove();if(closeCurrent===close)closeCurrent=()=>{};};
    closeCurrent=close;
    const [e,favorite]=await Promise.all([byId(app.db,m.id),get(app.db,'favorites',m.id)]);
    if (!e || !mark.isConnected || events.signal.aborted) return close();
    c.setAttribute('role','dialog');c.setAttribute('aria-label',e.word+' 词典');
    const title=el('header'),dismiss=button('关闭',close);dismiss.setAttribute('aria-label','关闭');
    dismiss.className='iv-icon-btn';dismiss.replaceChildren(icon('xmark'));
    title.append(el('strong',e.lemma || e.word),dismiss);c.append(title);
    const tags=el('div',null,'iv-word-tags');
    if(e.pos)tags.append(el('em',e.pos));
    for(const exam of e.exams)tags.append(el('span',examLabels[exam] ?? exam));
    c.append(tags);
    const pron=el('div',null,'iv-actions');
    for (const [name,code,ipa] of [['英','en-GB',e.uk],['美','en-US',e.us]].sort((a,b)=>Number(b[1]===app.s.accent)-Number(a[1]===app.s.accent))) {
        const play=button(name+'音'+(ipa?' /'+ipa+'/':''),()=>speak(e.lemma||e.word,code));
        play.prepend(icon('volume-low'));pron.append(play);
    }
    if (e.phonetic) pron.append(el('small','/'+e.phonetic+'/'));
    c.append(pron,el('p',m.meaning===m.source?m.source:'「'+m.source+'」 · '+m.meaning,'iv-sense'));
    const details=el('details',null,'iv-definitions');
    details.append(el('summary','完整释义与例句'));c.append(details);
    details.addEventListener('toggle',position,{signal:events.signal});
    function section(label,value,parent=details) {
        if (!value?.length) return;
        const group=el('section');group.append(el('b',label),el('div',Array.isArray(value)?value.join('\n'):value));parent.append(group);
    }
    section('中文释义',e.zh);section('英文释义',e.en);
    const detailFields={en:'英文释义',collocations:'常用搭配',examples:'双语例句',synonyms:'同义词',antonyms:'反义词',forms:'词形变化',roots:'词根词缀',derivatives:'派生词'};
    for (const [k,label] of Object.entries(detailFields)) if(k!=='en')section(label,k==='forms'?formatForms(e[k]):e[k]);
    const more=el('div');details.append(more);
    const detailKey=await hash(JSON.stringify([e.id,e.zh,m.meaning,app.s.endpoint,app.s.model]));
    const cached=await get(app.db,'details',detailKey);
    const showExtra=data=>{
        more.replaceChildren(el('small','辅助模型补充'));
        for(const [k,label] of Object.entries(detailFields)) if (!e[k]?.length) section(label,data[k],more);
    };
    if(cached) showExtra(cached.data);
    else if(app.s.endpoint && app.s.model && Object.keys(detailFields).some(k=>!e[k]?.length)) {
        more.append(button('补充缺失释义与例句',async()=>{
            const data=await app.api.chat(app.s,app.key(),'仅为给定词义补充缺少的资料。只返回 JSON，每个请求字段为中文字串数组，examples 为英汉双语。没有把握可以省略。',{
                word:e.word,meaning:m.meaning,fields:Object.keys(detailFields).filter(k=>!e[k]?.length)},events.signal);
            const valid={};
            for (const k of Object.keys(detailFields)) if(Array.isArray(data?.[k])) {
                const vals=data[k].filter(x=>typeof x==='string' && x.trim() && x.length<=600).slice(0,6);
                if(vals.length) valid[k]=vals;
            }
            if(!Object.keys(valid).length) throw new Error('辅助模型没有提供可用资料');
            await put(app.db,'details',{id:detailKey,data:valid});showExtra(valid);position();
        }));
    }
    const actions=el('div',null,'iv-actions iv-card-footer');
    actions.append(favoriteButton(app.db,e,Boolean(favorite)),button('复制单词',async()=>{
        if(navigator.clipboard) await navigator.clipboard.writeText(e.word);
        else {const box=el('textarea');box.value=e.word;c.append(box);box.select();const ok=document.execCommand('copy');box.remove();if(!ok)throw new Error('浏览器未允许复制');}
        notice('已复制 '+e.word);
    }),button(app.s.reading==='replace'?'恢复中文':'移除标注',()=>{close();return onRestore();}));c.append(actions);
    function position() {
        if(!mark.isConnected) return close();
        const r=mark.getBoundingClientRect(),box=c.getBoundingClientRect();
        c.style.left=Math.max(8,Math.min(innerWidth-box.width-8,r.left))+'px';
        c.style.top=Math.max(8,Math.min(innerHeight-box.height-8, r.bottom+box.height+8<innerHeight?r.bottom+5:r.top-box.height-5))+'px';
    }
    if(events.signal.aborted || !mark.isConnected) return close();
    document.body.append(c);position();
    document.addEventListener('pointerdown',ev=>{if(!c.contains(ev.target) && !ev.composedPath().includes(mark)) close();},{capture:true,signal:events.signal});
    document.addEventListener('keydown',ev=>{if(ev.key==='Escape') close();},{signal:events.signal});
    window.addEventListener('resize',position,{signal:events.signal});
    window.addEventListener('scroll',position,{capture:true,signal:events.signal});
}
