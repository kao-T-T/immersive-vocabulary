import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {parseFile,preview,normalize} from '../src/import.js';
import {defaults,spans,candidates,localChoices,validateAI,choose} from '../src/match.js';
import {rawBlocks} from '../src/display.js';
import {Auxiliary} from '../src/api.js';

const entry={id:'ec:hesitate',word:'hesitate',pos:'vi.',exams:['cet4'],difficulty:2,aliases:['犹豫'],cues:{犹豫:[]}};
const parts=[{start:4,text:'他犹豫了片刻，又犹豫了。'}],occ=spans(parts),pool=candidates(occ,[entry],defaults);
test('UTF-16 offsets, segment boundaries, names and exam filters',()=>{
    assert.deepEqual(pool.map(x=>[x.start,x.end]),[[5,7],[12,14]]);
    assert.equal(candidates(spans(parts,['犹豫']),[entry],defaults).length,0);
    assert.equal(candidates(occ,[entry],{...defaults,exams:['ky']}).length,0);
    assert.equal(spans([{start:0,text:'名叫犹豫的客人。犹豫先生。'}]).filter(x=>x.source==='犹豫').length,0);
});
test('local sense conflicts abstain, authored context required',()=>{
    const entries=[entry,{...entry,id:'ec:pause',word:'pause'}];
    assert.equal(localChoices(candidates(occ,entries,defaults)).length,0);
    assert.equal(candidates(occ,[{...entry,cues:{犹豫:['完全不存在']}}],defaults).length,0);
});
test('AI output must match exact word, offsets, ID and selected scope',()=>{
    const ok={...pool[0],meaning:'拿不定主意'};
    const invalid=[null,{...ok,id:'ec:injected'},{...ok,start:'5'},{...ok,source:'改写'},{...ok,word:'hesitated'},{...ok,end:12},{...ok,meaning:''}];
    assert.deepEqual(validateAI({replacements:[...invalid,ok,ok]},pool),[ok]);
    assert.throws(()=>validateAI({choices:[]},pool));
});
test('density, maximum and once per message',()=>{
    assert.equal(choose(pool,defaults,100).length,1);
    assert.equal(choose(pool,{...defaults,once:false},100).length,2);
    assert.equal(choose(pool,{...defaults,density:0},100).length,0);
    assert.equal(choose(pool,{...defaults,once:false,maximum:1},100).length,1);
});
test('JSON, mapped CSV including quoted newlines, TSV, deduplication and validation',()=>{
    const r=parseFile('EN,ZH\r\nhesitate,"犹豫,\n迟疑"\r\nhesitate,犹豫','data.csv');
    const p=preview(r,{word:'EN',zh:'ZH'});
    assert.equal(p.entries.length,1);assert.equal(p.errors.length,0);assert.deepEqual(p.entries[0].aliases,['犹豫','迟疑']);
    assert.equal(preview(parseFile('hesitate\t犹豫\tvi.','x.txt'),{}).entries[0].word,'hesitate');
    assert.equal(preview(parseFile('[{"word":"?","zh":"犹豫"}]','x.json'),{}).errors.length,1);
    assert.throws(()=>parseFile('a,b\n"no,close','x.csv'));
    assert.throws(()=>normalize({word:'calm',zh:'平静',difficulty:4}));
    assert.deepEqual(normalize({word:'calm',zh:'平静',examples:[{en:'Stay calm.',zh:'保持平静。'}]}).examples,['Stay calm. — 保持平静。']);
});
test('protected raw ranges include unclosed reasoning, code, URLs and status',()=>{
    const raw='正文 <think>内心</think> '+String.fromCharCode(96)+'代码'+String.fromCharCode(96)+' https://x.test/词语 【状态栏】焦虑\n后文 <status>未闭合';
    const blocks=rawBlocks(raw).map(([a,b])=>raw.slice(a,b));
    for(const word of ['内心','代码','词语','焦虑','未闭合'])assert.ok(blocks.some(x=>x.includes(word)));
    assert.ok(blocks.every(x=>!x.includes('后文')));
});
test('API honors endpoint, authorization, model, retry, JSON and request ceiling',async()=>{
    const previous=globalThis.fetch;let calls=0,busy=0,max=0;
    globalThis.fetch=async(url,init)=>{
        assert.equal(url,'https://configured.test/v1/chat/completions');assert.equal(init.redirect,'error');
        assert.equal(init.headers.Authorization,'Bearer example');assert.equal(JSON.parse(init.body).model,'teaching');
        calls++;busy++;max=Math.max(max,busy);await new Promise(r=>setTimeout(r,5));busy--;
        return calls===1?new Response(null,{status:429}):Response.json({choices:[{message:{content:'{"ok":true}'}}]});
    };
    try {
        const api=new Auxiliary(base=>{assert.equal(base,'https://configured.test/v1');return 'example';}),s={...defaults,endpoint:'https://configured.test/v1',model:'teaching',concurrency:1};
        const values=await Promise.all([1,2,3].map(()=>api.chat(s,'system',{},new AbortController().signal)));
        assert.equal(calls,4);assert.equal(max,1);assert.ok(values.every(r=>r.ok));
        await assert.rejects(api.models({...s,endpoint:'file:///tmp'}),/HTTP/);
    }finally{globalThis.fetch=previous;}
});
test('bundled pages match manifest hashes, counts, unique IDs and actual exam labels',async()=>{
    const url=new URL('../data/packs/',import.meta.url),index=JSON.parse(await readFile(new URL('index.json',url)));
    const seen=new Set(),counts={};
    for(const p of index.pages){
        const bytes=await readFile(new URL(p.file,url));assert.equal(createHash('sha256').update(bytes).digest('hex'),p.sha256);
        const r=JSON.parse(bytes);assert.equal(r.length,p.count);
        for(const e of r){assert.equal(seen.has(e.id),false);seen.add(e.id);e.exams.forEach(k=>counts[k]=(counts[k]||0)+1);}
    }
    assert.deepEqual(counts,index.counts);assert.ok(seen.has(entry.id));
});
