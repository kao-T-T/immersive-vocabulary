import {el,button,line,select,input,icon,tr,notice} from './widgets.js';
import {createSettingsPanel,settingsCard} from './settings-panel.js';
import {libraryUI} from './library-ui.js';
import {clearStores} from './store.js';

export function mountSettings(app) {
    const mount=document.querySelector('#extensions_settings2') ?? document.querySelector('#extensions_settings');
    if(!mount)throw new Error('酒馆扩展设置容器尚未加载');
    const pages=createSettingsPanel(mount,app);
    function control(group,k,label,kind,options) {
        const value=app.s[k];
        const x=kind==='select'?select(options,value):kind==='area'?el('textarea',null,'text_pole'):input(kind,value);
        if(kind==='checkbox'){x.checked=value;x.className='';}
        if(kind==='area')x.value=value;
        if(kind==='number'){[x.min,x.max]=options;x.step=1;}
        line(group,label,x);x.dataset.ivSetting=k;
        x.onchange=async()=>{
            let v=kind==='checkbox'?x.checked:x.value;
            if(kind==='number'){
                v=Number(v);
                if(!Number.isInteger(v)||v<Number(x.min)||v>Number(x.max)){x.value=app.s[k];return notice('请输入 '+x.min+' 至 '+x.max+' 的整数');}
            }
            if((k==='minLevel' && v>app.s.maxLevel) || (k==='maxLevel' && v<app.s.minLevel)){ x.value=app.s[k];return notice('最低难度不能高于最高难度');}
            if(k==='patterns')try {for(const r of v.split('\n').filter(Boolean)) new RegExp(r,'gu');}catch{x.value=app.s[k];return notice('正则格式无效');}
            try {await app.setting(k,v);}catch(err){notice(err.message);}
        };return x;
    }
    const intro=el('div',null,'iv-page-intro');pages.reading.prepend(intro);intro.append(pages.reading.querySelector('h2'));
    const enabled=control(intro,'enabled','词汇标注','checkbox');enabled.parentElement.classList.add('iv-toggle');
    app.toggleVocabulary=async()=>{
        await app.setting('enabled',!app.s.enabled);enabled.checked=app.s.enabled;
        notice(app.s.enabled?'词汇标注已开启':'词汇标注已关闭');
    };
    const status=el('small',null,'iv-pack-status');intro.after(status);app.status=s=>status.textContent=s;
    const modes=settingsCard(pages.reading,'阅读方式');modes.classList.add('iv-mode-grid');modes.setAttribute('role','radiogroup');modes.setAttribute('aria-label',tr('阅读方式'));
    for(const [value,name,sample,detail] of [
        ['annotate','中文标注','犹豫','点中文查看英文'],['replace','英文替换','hesitate','点英文还原中文'],
    ]) {
        const label=el('label',null,'iv-mode'),radio=input('radio',value);
        radio.name='iv-reading';radio.dataset.ivSetting='reading';radio.checked=app.s.reading===value;radio.setAttribute('aria-label',tr(name));
        radio.onchange=()=>{if(radio.checked)app.setting('reading',value).catch(e=>notice(e.message));};
        const example=el('span',sample,'iv-mode-sample');example.setAttribute('aria-hidden','true');
        label.append(radio,example,el('b',tr(name)),el('small',tr(detail)));modes.append(label);
    }
    const base=settingsCard(pages.reading,'标注设置');base.classList.add('iv-columns');
    control(base,'mode','匹配方式','select',{hybrid:'混合 · 推荐',local:'本地词库',ai:'AI 分析'});
    control(base,'density','每百汉字目标词数','number',[0,50]);
    const actions=el('div',null,'iv-analyze-box');pages.reading.append(actions);
    const latest=button('分析最近一条 AI 回复',()=>app.analyzeLatest());
    latest.classList.add('iv-primary');latest.prepend(icon('wand-magic-sparkles'));
    latest.disabled=true;app.analysisReady=()=>{latest.disabled=false;};
    const result=el('small',null,'iv-analysis-result');result.setAttribute('role','status');
    app.analysisStatus=text=>{result.textContent=text;result.hidden=!text;};
    app.analysisStatus('');actions.append(latest,result);
    const api=settingsCard(pages.model,'模型连接');
    const endpoint=control(api,'endpoint','Base URL（含 /v1 等前缀）','url');
    const secret=line(api,'API Key',input('password',''));secret.autocomplete='off';
    const keyStatus=el('small',null,'iv-note');keyStatus.setAttribute('role','status');api.append(keyStatus);
    let keyRevision=0;
    async function loadKey() {
        const rev=++keyRevision, base=app.s.endpoint;
        secret.value='';keyStatus.textContent='';secret.disabled=!base.trim();
        if(secret.disabled)return;
        try {
            const value=await app.keyFor(base);
            if(rev!==keyRevision)return;
            secret.value=value;
            keyStatus.textContent=value?'Key 已保存在此浏览器':'';
        } catch {if(rev===keyRevision)keyStatus.textContent='读取 Key 失败，请检查浏览器站点存储';}
    }
    secret.oninput=async()=>{
        const rev=++keyRevision, value=secret.value.trim();
        keyStatus.textContent='正在保存…';
        try {
            await app.setKey(app.s.endpoint,value);
            if(rev===keyRevision)keyStatus.textContent=value?'Key 已保存在此浏览器':'已清除保存的 Key';
        } catch {if(rev===keyRevision)keyStatus.textContent='保存失败，请检查浏览器站点存储并重新输入';}
    };
    loadKey();
    let modelRequest=0;
    endpoint.addEventListener('change',()=>{loadKey();modelRequest++;resetChoices('请先拉取模型列表');});
    const model=control(api,'model','模型名称','text');
    const choices=line(api,'已获取模型',select({},''));
    function resetChoices(hint) {
        choices.replaceChildren(new Option(hint,''));
        choices.disabled=true;
    }
    function syncChoice() {
        choices.value=model.value;
        if(choices.selectedIndex<0)choices.selectedIndex=0;
    }
    resetChoices('请先拉取模型列表');
    model.addEventListener('input',syncChoice);
    choices.onchange=()=>{
        if(!choices.value)return;
        model.value=choices.value;
        model.dispatchEvent(new Event('change',{bubbles:true}));
    };
    const apiActions=el('div',null,'iv-actions');api.append(apiActions);
    apiActions.append(button('拉取模型列表',async()=>{
        const request=++modelRequest;
        const ids=[...new Set((await app.api.models(app.s)).filter(id=>id.trim()))];
        if(request!==modelRequest)return;
        resetChoices(ids.length?'请选择模型':'接口未返回模型，可手动填写');
        for(const id of ids)choices.add(new Option(id,id));
        choices.disabled=!ids.length;syncChoice();
        if(ids.length)choices.focus();
        notice('已读取 '+ids.length+' 个模型');
    }),button('测试模型连接',async()=>{
        try {
            const r=await app.api.chat(app.s,'仅回复 JSON 对象 {"ok":true}',{test:true});
            if(r?.ok!==true)throw new Error('已连接，模型未按要求返回测试 JSON');
            notice('模型连接和结构化响应正常');
        } catch(err) {
            app.log('测试模型连接失败，'+err.message);
            throw err;
        }
    }));
    api.append(el('small','辅助模型会收到当前回复的可读片段。Key 按酒馆账户和接口地址自动保存在此浏览器，清空输入框即可删除。','iv-note'));
    const requests=settingsCard(pages.model,'请求设置');requests.classList.add('iv-columns');
    control(requests,'timeout','单次超时（秒）','number',[2,180]);control(requests,'retries','失败重试次数','number',[0,3]);
    control(requests,'concurrency','最大并发请求','number',[1,6]);control(requests,'fallback','失败或未配置时','select',{local:'本地匹配',original:'保留原文'});
    control(requests,'prompt','附加系统提示词','area').parentElement.classList.add('iv-wide');
    const dict=settingsCard(pages.lexicon,'启用词库');
    const exams=el('div',null,'iv-checks');dict.append(exams);
    app.renderExams=()=>{
        exams.replaceChildren();
        for(const [k,name] of Object.entries(app.examOptions())){
            const box=input('checkbox','');box.checked=app.s.exams.includes(k);box.className='';
            line(exams,name,box);box.onchange=()=>app.setting('exams',box.checked?[...app.s.exams,k]:app.s.exams.filter(x=>x!==k));
        }
    };app.renderExams();libraryUI(app,settingsCard(pages.lexicon,'词条管理'));
    const look=settingsCard(pages.rules,'外观与发音');
    control(look,'color','词汇颜色','color');control(look,'underline','显示点状下划线','checkbox');
    control(look,'accent','首选发音','select',{'en-US':'美式','en-GB':'英式'});
    const rules=settingsCard(pages.rules,'替换规则');
    control(rules,'maximum','单条消息上限','number',[0,80]);
    control(rules,'minLevel','最低难度（1–3）','number',[1,3]);control(rules,'maxLevel','最高难度（1–3）','number',[1,3]);
    control(rules,'focus','优先情绪、动作及场景描写','checkbox');control(rules,'once','同词每条消息只标一次','checkbox');
    control(rules,'english','英文黑名单（空格或逗号分隔）','area');control(rules,'chinese','中文黑名单','area');
    control(rules,'names','专名保护（空格或逗号分隔）','area');control(rules,'patterns','正则黑名单（每行一个，无斜杠）','area');
    const data=settingsCard(pages.rules,'数据管理');
    const logs=el('pre');app.logsChanged=()=>logs.textContent=app.logs.join('\n');
    const logDetails=el('details');logDetails.append(el('summary','最近运行日志'),logs);
    data.append(button('清理分析与释义缓存',async()=>{
        if(!confirm('清除本账户的分析和辅助释义缓存？再次分析可能使用辅助模型额度。'))return;
        app.cancel();await clearStores(app.db,['cache','details']);notice('缓存已清理');
    }),logDetails);
}
