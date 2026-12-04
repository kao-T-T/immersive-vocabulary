import test from 'node:test';
import assert from 'node:assert/strict';
import {Auxiliary} from '../src/api.js';
import {defaults,spans,candidates,localChoices} from '../src/match.js';
import {rawBlocks} from '../src/display.js';
import {normalize} from '../src/import.js';

test('queued requests use the key belonging to the address captured for that request',async()=>{
    const previous=globalThis.fetch;
    const first='https://a.test/v1', second='https://b.test/v1';
    const settings={...defaults,endpoint:first,concurrency:1};
    const api=new Auxiliary(base=>base===first?'test-a':'test-b');
    const sent=[];
    globalThis.fetch=async(url,init)=>{
        sent.push([url,init.headers.Authorization]);
        return Response.json({data:[]});
    };
    try {
        const one=api.models(settings), two=api.models(settings);
        settings.endpoint=second;
        await Promise.all([one,two,api.models(settings)]);
        assert.deepEqual(sent,[[first+'/models','Bearer test-a'],[first+'/models','Bearer test-a'],[second+'/models','Bearer test-b']]);
    } finally {globalThis.fetch=previous;}
});

test('nominal and verbal clues, authored and uncurated senses',()=>{
    const e={word:'hesitate',lemma:'hesitate',id:'ec:hesitate',aliases:['犹豫'],pos:'vi.',senses:{犹豫:'vi.'},exams:['cet4'],difficulty:1,cues:{}};
    function local(text,entry=e){return localChoices(candidates(spans([{start:0,text}]),[entry],defaults));}
    assert.equal(local('他犹豫了片刻。').length,1);
    assert.equal(local('他的一丝犹豫。').length,0);
    const inflected={...e,id:'ec:hesitated',word:'hesitated'};
    assert.equal(local('他犹豫了。',inflected)[0].word,'hesitate');
    assert.equal(candidates(spans([{start:0,text:'他犹豫了。'}]),[inflected],{...defaults,english:'hesitate'}).length,0);
});
test('status content survives unknown wrapper stripping only as protected raw ranges',()=>{
    const raw='正文。<CustomStats>她犹豫了。</CustomStats>\n【状态栏】\n心情：犹豫\n\n他犹豫了。';
    const ranges=rawBlocks(raw),within=i=>ranges.some(([a,b])=>i>=a && i<b);
    assert.ok(within(raw.indexOf('犹豫')));assert.ok(within(raw.indexOf('心情')));assert.ok(!within(raw.lastIndexOf('犹豫')));
});
test('narrative wrappers allow prose and keep nested rich panels opaque',()=>{
    const raw='<content><div>他犹豫了。</div><section class="status"><section>隐藏一</section>隐藏二</section><article class="story">她叹息了。</article></content>';
    const ranges=rawBlocks(raw), blocked=word=>ranges.some(([a,b])=>a<=raw.indexOf(word) && raw.indexOf(word)<b);
    assert.equal(blocked('他犹豫'),false);assert.equal(blocked('她叹息'),false);
    assert.equal(blocked('隐藏一'),true);assert.equal(blocked('隐藏二'),true);
});
test('invalid imported lemmas and missing optional fields',()=>{
    assert.throws(()=>normalize({word:'do',zh:'行动',lemma:'<bad>'}));
    const e=normalize({word:'afterglow',zh:'雨停后，远处仍残存着的光。',aliases:[]});
    assert.equal(e.word,'afterglow');assert.deepEqual(e.aliases,[]);assert.ok(e.exams.includes('custom'));
});
test('invalid JSON, timeout and abort of queued requests free the slot',async()=>{
    const previous=globalThis.fetch,api=new Auxiliary(),s={...defaults,endpoint:'https://configured.test',model:'fixture',timeout:.03,retries:0,concurrency:1};
    let n=0;
    globalThis.fetch=async(url,init)=>{
        n++;
        if(n===1)return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(new DOMException('stopped','AbortError')),{once:true}));
        return Response.json({choices:[{message:{content:'no JSON'}}]});
    };
    try {
        const pending=api.chat(s,'x',{}),cancel=new AbortController(),queued=api.chat(s,'x',{},cancel.signal);
        cancel.abort();await assert.rejects(queued,{name:'AbortError'});await assert.rejects(pending,/超时（0\.03 秒）/);assert.equal(n,1);
        await assert.rejects(api.chat(s,'x',{}),/有效 JSON/);assert.equal(api.active,0);
    } finally{globalThis.fetch=previous;}
});

test('auxiliary diagnostics distinguish browser transport, HTTP and response format without exposing response data',async()=>{
    const previous=globalThis.fetch,api=new Auxiliary();
    const settings={...defaults,endpoint:'https://configured.test',model:'fixture',retries:1};
    const privateText='private-fixture-content';
    try {
        for(const [mock,reason,count] of [
            [()=>{throw new TypeError(privateText);},/未取得响应.*CORS/,2],
            [()=>new Response(privateText,{status:401}),/HTTP 401.*API Key/,1],
            [()=>new Response(privateText,{headers:{'Content-Type':'text/html; charset=utf-8'}}),/返回了 HTML.*Base URL/,2],
            [()=>new Response(privateText,{headers:{'Content-Type':'application/json'}}),/响应体不是有效 JSON/,2],
            [()=>new Response(privateText,{headers:{'Content-Type':'text/event-stream'}}),/流式响应/,2],
            [()=>new Response(new ReadableStream({start(c){c.error(new TypeError(privateText));}})),/响应体读取失败/,2],
        ]) {
            let calls=0;globalThis.fetch=async()=>{calls++;return mock();};
            await assert.rejects(api.chat(settings,'',{}),err=>reason.test(err.message)
                && err.message.includes('尝试 '+count+' 次') && !err.message.includes(privateText));
            assert.equal(calls,count);assert.equal(api.active,0);
        }
        globalThis.fetch=async()=>new Response('{"data":[{"id":"fixture"}]}',{headers:{'Content-Type':'text/plain'}});
        assert.deepEqual(await api.models(settings),['fixture']);
    } finally {globalThis.fetch=previous;}
});
