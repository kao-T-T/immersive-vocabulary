import {openStore,get,put,transact,request} from '../src/store.js';
import {entries,saveEntries,byId,byAliases} from '../src/dictionary.js';
import {normalize} from '../src/import.js';
import {collect,paint,clearMarks,patternRanges} from '../src/display.js';
import {spans,candidates,choose,defaults} from '../src/match.js';

function check(value,message){if(!value)throw new Error(message);}
export async function run(){
    const db=await openStore('tests-'+Date.now());
    const e=normalize({word:'afterglow',zh:'余晖',aliases:['余晖'],pos:'n.'});
    const next=normalize({word:'afterglow',zh:'晚霞',aliases:['晚霞'],exams:['fiction']});
    await put(db,'base',e);await saveEntries(db,[next]);
    let record=await byId(db,e.id);
    check(record.zh.includes('余晖') && record.exams.includes('fiction') && record.aliases.length===2,'merge');
    check((await byAliases(db,['晚霞','余晖'])).length===1,'reverse index');
    const found=[];for await(const x of entries(db,'晚霞','fiction'))found.push(x);check(found.length===1,'search');
    await saveEntries(db,[{id:e.id,aliases:[],deleted:true}],false);check(!await byId(db,e.id),'delete');
    check(!(await byAliases(db,['余晖'])).length,'deleted index');
    await saveEntries(db,[e],false);
    check(!db.objectStoreNames.contains('learn') && !db.objectStoreNames.contains('seen'),'fresh install has no learning stores');
    // Upgrade real v1 schemas, including accounts that still have early learning records.
    for (const hasLearning of [true,false]) {
        const profile='tests-upgrade-'+hasLearning+'-'+Date.now();
        const initial=indexedDB.open('immersive-vocabulary:'+profile,1);
        initial.onupgradeneeded=()=>{
            const old=initial.result;
            old.createObjectStore('meta',{keyPath:'id'}).put({id:'settings',value:{enabled:false}});
            if(hasLearning){
                const learn=old.createObjectStore('learn',{keyPath:'id'});
                learn.put({...e,favorite:true,examples:['测试用剧情']});
                learn.put({...next,id:'ec:smile',word:'smile',favorite:false});
            }
        };
        (await request(initial)).close();
        const upgraded=await openStore(profile);
        check((await get(upgraded,'meta','settings')).value.enabled===false,'upgrade preserves preferences');
        const saved=await request(upgraded.transaction('favorites').objectStore('favorites').getAll());
        check(saved.length===Number(hasLearning),'migrates only explicitly starred entries');
        if(hasLearning){
            check(saved[0].id===e.id && saved[0].zh===e.zh && Object.keys(saved[0]).length===3,'favorite contains only word, definition and id');
            await transact(upgraded,['favorites'],'readwrite',s=>s.delete(e.id));
        }
        upgraded.close();
        const reopened=await openStore(profile);
        check(!await get(reopened,'favorites',e.id),'removed legacy favorite stays removed after reopening');
        reopened.close();await request(indexedDB.deleteDatabase(reopened.name));
    }
    const protectedText='余晖照在门口。';
    const hidden=await patternRanges(['余.'],[{start:20,text:protectedText}],new AbortController().signal);
    check(hidden.length===1 && hidden[0][0]===20 && hidden[0][1]===22,'regex worker');
    const raw='余晖。<StatusBlock>余晖</StatusBlock>余晖。';
    const host=document.createElement('div'),p=document.createElement('p');host.append(p);p.textContent='余晖。';document.body.append(host);
    const ranges=collect(host,raw);
    const m=choose(candidates(spans(ranges),[e],{...defaults,exams:['custom']}),defaults,20);
    paint(ranges,m,()=>{},'replace');check(host.textContent==='余晖。' && host.querySelector('.iv-word').shadowRoot.textContent==='afterglow','shadow isolation');
    clearMarks(host);check(host.textContent==='余晖。' && p.childNodes.length===1,'undo');
    const pair='余晖，余晖。';
    p.textContent=pair;
    const both=[m[0],{...m[0],start:3,end:5}];
    paint(collect(host,pair),both,()=>{},'replace',{'0:2':'read'});
    const [first,second]=[...p.querySelectorAll('.iv-word')].map(w=>w.shadowRoot.querySelector('button'));
    check(first.textContent==='余晖' && second.textContent==='afterglow','saved per-occurrence language');
    first.click();second.click();
    check(first.textContent==='afterglow' && second.textContent==='余晖' && host.textContent===pair,'independent toggles preserve original');
    clearMarks(host);
    paint(collect(host,pair),both,()=>{},'annotate');
    const annotation=p.querySelector('.iv-word').shadowRoot.querySelector('button');
    annotation.click();annotation.click();check(annotation.textContent==='余晖','annotation stays Chinese');
    clearMarks(host);
    p.textContent='余晖。余晖余晖。';check(collect(host,raw).every(p=>p.start<3 || p.start>=raw.lastIndexOf('余晖')),'tag protection');
    host.remove();
    // Prove a failed transaction rolls back the earlier mutation.
    try{await transact(db,['meta'],'readwrite',async t=>{await request(t.put({id:'bad'}));throw Error('abort');});}catch{}
    check(!await get(db,'meta','bad'),'rollback');
    db.close();await request(indexedDB.deleteDatabase(db.name));
    return 'transactional dictionary, search, delete, protected ranges, shadow isolation';
}
