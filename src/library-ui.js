import {el,button,dialog,input,line,select,picker,download,notice} from './widgets.js';
import {entries,saveEntries} from './dictionary.js';
import {fields,normalize} from './import.js';
import {showFavorites} from './favorites.js';

function importer(app,file) {
    const {d,body}=dialog('词库导入预览');
    const worker=new Worker(new URL('./import-worker.js',import.meta.url),{type:'module'});
    d.addEventListener('close',()=>worker.terminate());
    const mapping={},mapBox=el('details'),controls=el('div',null,'iv-body'),summary=el('p'),sample=el('pre');
    mapBox.append(el('summary','字段映射'),controls);
    const submit=el('button','合并到词库','menu_button iv-btn');submit.type='button';
    submit.onclick=()=>{submit.disabled=true;worker.postMessage({accept:true});};
    submit.disabled=true;body.append(mapBox,summary,sample,submit);
    let mapped=false;
    worker.onerror=()=>{summary.textContent='导入工作线程未能启动';submit.disabled=true;};
    worker.onmessage=async({data})=>{
        if(data.error) {summary.textContent=data.error;submit.disabled=true;return;}
        if(data.entries) {
            try {await saveEntries(app.db,data.entries);await app.dictionaryChanged(data.entries.flatMap(e=>e.exams));notice('已合并 '+data.entries.length+' 个词条');d.close();}
            catch(err){summary.textContent=err.message;submit.disabled=false;}return;
        }
        if(!mapped) {
            const names={word:'英文词',lemma:'原形',zh:'中文释义',aliases:'可替换中文',pos:'词性',exams:'考试分类',phonetic:'通用音标',
                uk:'英式音标',us:'美式音标',en:'英文释义',frequency:'词频排名',difficulty:'难度',collocations:'搭配',examples:'例句',synonyms:'同义词',
                antonyms:'反义词',forms:'词形',roots:'词根词缀',derivatives:'派生词'};
            for (const f of fields) {
                const opts=Object.fromEntries(data.keys.map(k=>[k,k]));
                const s=line(controls,names[f],select({'':'忽略',...opts},data.keys.includes(f)?f:''));
                s.onchange=()=>{mapping[f]=s.value;submit.disabled=true;worker.postMessage({mapping});};
            }mapped=true;
        }
        summary.textContent='输入 '+data.total+' 条 · 去重后 '+data.count+' 条 · 错误 '+data.errorCount+' 条';
        sample.textContent=[...data.sample.map(e=>e.word+'  '+e.zh),...data.errors].join('\n');
        submit.disabled=!!data.errorCount || !data.count;
    };
    worker.postMessage({file});
}

export function libraryUI(app,body) {
    const actions=el('div',null,'iv-actions');body.append(actions);
    actions.append(button('我的收藏',()=>showFavorites(app.db)));
    actions.append(button('导入词库',()=>picker('.json,.csv,.txt',file=>importer(app,file))),button('浏览与编辑',()=>{
        const {body:view}=dialog('词库管理');
        const q=line(view,'搜索英文或中文',input('search','')),category=line(view,'考试分类',select({'':'全部',...app.examOptions()},''));
        const list=el('div'),nav=el('div',null,'iv-actions');view.append(list,nav);
        let history=[''],page=0,token=0;
        const edit=(row)=>{
            const {d,body:editor}=dialog(row?'编辑词条':'新增词条');
            const area=el('textarea',null,'text_pole iv-json');
            const data=row ? Object.fromEntries(fields.filter(k=>row[k]!=null).map(k=>[k,row[k]])) : {word:'',zh:'',aliases:[],pos:'',exams:['custom']};
            area.value=JSON.stringify(data,null,2);editor.append(area,button('保存词条',async()=>{
                const entry=normalize(JSON.parse(area.value));
                if(row && row.id!==entry.id) throw new Error('修改英文词请另建词条');
                if(row) entry.cues=Object.fromEntries(entry.aliases.filter(a=>Object.hasOwn(row.cues || {},a) || !row.aliases.includes(a)).map(a=>[a,row.cues?.[a] ?? []]));
                await saveEntries(app.db,[entry],false);await app.dictionaryChanged(entry.exams);d.close();await render();
            }));
        };
        async function render(reset=false) {
            if(reset){page=0;history=[''];}const seq=++token,results=[];
            for await(const e of entries(app.db,q.value,category.value,history[page])) {results.push(e);if(results.length===26)break;}
            if(seq!==token)return;
            list.replaceChildren();nav.replaceChildren();
            for(const e of results.slice(0,25)){
                const r=el('div',null,'iv-record');
                r.append(el('strong',e.word),el('span',e.zh.split('\n')[0]),button('编辑',()=>edit(e)),button('删除',async()=>{
                    if(!confirm('从当前词库移除 '+e.word+'？'))return;
                    await saveEntries(app.db,[{id:e.id,deleted:true,aliases:[]}],false);
                    await app.dictionaryChanged([]);await render();
                }));list.append(r);
            }
            if(!results.length)list.append(el('p','没有匹配词条'));
            if(page)nav.append(button('上一页',async()=>{page--;await render();}));
            if(results.length>25)nav.append(button('下一页',async()=>{history[++page]=results[24].id;await render();}));
        }
        let timer;q.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>render(true).catch(e=>notice(e.message)),180);};
        category.onchange=()=>render(true);view.prepend(button('新增词条',()=>edit(null)));return render();
    }),button('导出词库 JSON',async()=>{
        const chunks=['[\n'];let first=true;
        for await(const e of entries(app.db)){
            chunks.push((first?'':',\n')+JSON.stringify(e));first=false;
        }
        chunks.push('\n]');download('vocabulary.json',chunks,'application/json');
    }));
}
