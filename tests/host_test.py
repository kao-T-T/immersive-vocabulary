"""Integration test for a disposable ST instance. Requires installed Python Playwright and Chrome."""
import argparse
import json
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from stream_fixture import stream_server

parser = argparse.ArgumentParser()
parser.add_argument("--scratch-server", required=True, help="Disposable loopback SillyTavern URL; this test creates chats there")
parser.add_argument("--chrome", required=True, help="Existing Chromium/Chrome executable")
parser.add_argument("--littlewhitebox", action="store_true", help="Also test a co-installed LittleWhiteBox folder")
parser.add_argument("--screenshots",type=Path,help="Optional directory for screenshots of the real settings and word card")
args = parser.parse_args()
origin = args.scratch_server.rstrip("/")
assert urlsplit(origin).hostname in ("127.0.0.1", "localhost", "::1")
# All fixture traffic stays on this isolated loopback instance.
raw = "他**犹豫**了片刻，试图掩饰内心的不安。\n\n微风吹过走廊。标签甲。\n\n" + chr(96) + "犹豫" + chr(96) + " [走廊](https://example.invalid/door)"
calls, analysis_wire, errors, held = [], [], [], []
failure = False


def assistant(route):
    global failure
    if route.request.method == "GET":
        route.fulfill(json={"data": [{"id": "reading"}, {"id": "classroom"}]})
        return
    data = json.loads(route.request.post_data)
    payload = json.loads(data["messages"][-1]["content"])
    if failure:
        route.fulfill(status=503, body="unavailable")
        return
    if payload.get("test"):
        reply = {"ok": True}
    elif "fields" in payload:
        reply = {"examples": ["She hesitated at the door. — 她在门前犹豫了。"]}
    else:
        calls.append(payload)
        analysis_wire.append(data["messages"])
        candidates = payload.get("candidates")
        if candidates is None:
            candidates = []
            for f in payload["fragments"]:
                for term, word in [("犹豫", "hesitate"), ("掩饰", "conceal")]:
                    if term in f["text"]:
                        start = f["start"] + f["text"].index(term)
                        candidates.append(dict(start=start, end=start + len(term), source=term, word=word, id="ec:" + word))
        reply = {"replacements": [dict(x, meaning=x["source"]) for x in candidates if x["word"] in ["hesitate", "conceal", "corridor", "breeze"]]}
        reply["replacements"].append(dict(start=0, end=2, source="坏词", word="poison", id="ec:poison", meaning="无效"))
    body={"choices": [{"message": {"content": json.dumps(reply, ensure_ascii=False)}}]}
    if any("竞态验证" in f["text"] for f in payload.get("fragments", [])):
        held.append((route,body))
    else:
        route.fulfill(json=body)


with tempfile.TemporaryDirectory(prefix="iv-browser-") as userdir, sync_playwright() as pw:
    ctx = pw.chromium.launch_persistent_context(userdir, executable_path=args.chrome, headless=True,
        viewport={"width": 1100, "height": 850}, args=["--disable-background-networking", "--disable-gpu"])
    ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
    ctx.route(origin + "/iv-test/v1/**", assistant)
    page = ctx.pages[0]
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("console", lambda msg: print("IV", msg.text[:200], flush=True) if "[Immersive Vocabulary]" in msg.text else None)
    page.set_default_timeout(15000)
    page.goto(origin, wait_until="domcontentloaded")

    def ready():
        for _ in range(180):
            if page.locator("dialog[open] .onboarding").count():
                page.locator("dialog[open] .popup-button-ok").first.click()
            if (page.locator(".iv-settings").count() and "本地词库就绪" in page.locator(".iv-settings").text_content()
                    and page.evaluate("SillyTavern.getContext().characters.length>0")):
                break
            page.wait_for_timeout(500)
        else:
            raise AssertionError(("extension failed to initialize", errors, page.locator("dialog[open]").all_text_contents()))
        page.evaluate("""async () => {
            window.st = await import('/script.js');
            window.ivctx = () => SillyTavern.getContext();
            window.ivdb = await (await import('/scripts/extensions/third-party/immersive-vocabulary/src/store.js')).openStore('default-user');
        }""")

    def setting(key, value):
        if key=="reading":
            page.locator(f'input[name=iv-reading][value="{value}"]').evaluate("b=>b.click()")
            page.wait_for_timeout(150)
            return
        page.evaluate("""([k,v])=>{const x=document.querySelector('[data-iv-setting="'+k+'"]');
            if(x.type==='checkbox')x.checked=v;else x.value=v;x.dispatchEvent(new Event('change'));}""", [key,value])
        page.wait_for_timeout(150)

    def add(text, **extra):
        page.evaluate("(data)=>ivctx().saveReply(data)", dict(type="normal", getMessage=text, **extra))

    def wait_word(word):
        page.wait_for_function("""word=>[...document.querySelectorAll('#chat>.mes:last-child .iv-word')]
            .some(m=>m.shadowRoot?.textContent===word)""", arg=word)

    ready()
    print("PASS manifest, loading, IndexedDB paged install", flush=True)
    page.evaluate("async()=>{await st.selectCharacterById(0,{switchMenu:false}); await ivctx().openCharacterChat('iv-test-'+Date.now());}")
    setting("mode","local")
    setting("density",30)
    page.evaluate("""()=>{(ivctx().extensionSettings.regex ??= []).push({id:'iv-test-regex',scriptName:'iv-test',
        findRegex:'/标签甲/g',replaceString:'标签乙',trimStrings:[],placement:[2],disabled:false,markdownOnly:true,promptOnly:false,runOnEdit:true,substituteRegex:0});}""")
    assert page.locator("[data-iv-setting=reading]:checked").input_value()=="annotate"
    add(raw)
    wait_word("犹豫")
    assert page.evaluate("ivctx().chat.at(-1).mes") == raw
    root = page.locator("#chat>.mes").last.locator(".mes_text")
    assert root.locator("strong .iv-word").count() == 1
    assert root.locator("code .iv-word,a .iv-word").count() == 0
    assert "标签乙" in root.text_content() and "hesitate" not in root.text_content()
    if args.littlewhitebox:
        read = page.evaluate("""async()=>{const {createMessageSourceTracker}=await import('/scripts/extensions/third-party/LittleWhiteBox/modules/story-summary/data/message-sources.js');
          const tracker=createMessageSourceTracker();tracker.reset(ivctx());return tracker.capture(ivctx()).sources.at(-1).mes;}""")
        assert read == raw
    await_save = page.evaluate("async()=>{await ivctx().saveChat();return ivctx().getCurrentChatId();}")
    assert await_save
    print("PASS native saveReply, markdown, regex, raw context, LittleWhiteBox read" if args.littlewhitebox else "PASS native saveReply, markdown, regex, raw context",flush=True)
    mark = root.locator(".iv-word").first
    mark.locator("button").evaluate("b=>b.click()")
    card = page.locator(".iv-card")
    card.wait_for()
    if args.screenshots:
        args.screenshots.mkdir(exist_ok=True,parents=True)
        card.screenshot(path=str(args.screenshots/"word.png"))
    assert card.locator("header strong").inner_text()=="hesitate"
    assert mark.locator("button").inner_text()=="犹豫"
    card.get_by_role("button",name="收藏生词",pressed=False).click()
    assert card.get_by_role("button",name="收藏生词",pressed=True).inner_text()=="已收藏"
    card.get_by_role("button",name="收藏生词",pressed=True).click()
    card.get_by_role("button",name="收藏生词",pressed=False).click()
    assert not page.locator(".iv-settings").get_by_text("学习策略",exact=True).count()
    card.get_by_role("button",name="关闭",exact=True).click()
    drawer=page.locator(".iv-settings")
    edge=page.get_by_role("button",name="打开词汇侧边栏")
    edge.click()
    if args.screenshots:
        drawer.screenshot(path=str(args.screenshots/"desktop.png"),animations="disabled")
    # Swap the host's theme tokens, including a translucent light panel background.
    drawer.evaluate("""d=>{d.style.setProperty('--SmartThemeBlurTintColor','rgba(245,244,238,.7)');
        d.style.setProperty('--SmartThemeBodyColor','rgb(40,43,42)')}""")
    rgba=drawer.evaluate("""d=>{const c=document.createElement('canvas').getContext('2d');
        c.fillStyle=getComputedStyle(d).backgroundColor;c.fillRect(0,0,1,1);return [...c.getImageData(0,0,1,1).data]}""")
    assert rgba==[245,244,238,255],rgba
    if args.screenshots:
        drawer.screenshot(path=str(args.screenshots/"light.png"),animations="disabled")
    drawer.evaluate("""d=>{d.style.removeProperty('--SmartThemeBlurTintColor');d.style.removeProperty('--SmartThemeBodyColor')}""")
    for width,height in [(375,667),(320,568)]:
        page.set_viewport_size({"width":width,"height":height})
        for tab in ["我的收藏","辅助模型","词库管理","规则与外观","阅读设置"]:
            drawer.get_by_role("tab",name=tab).click()
            assert drawer.get_by_role("tabpanel",name=tab).is_visible()
            if tab=="我的收藏":
                drawer.get_by_role("tabpanel",name=tab).get_by_text("hesitate",exact=True).wait_for()
            assert drawer.locator(".iv-panel-main").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        bounds=drawer.bounding_box()
        assert bounds["x"]>=0 and bounds["y"]>=0 and bounds["x"]+bounds["width"]<=width+1 and bounds["y"]+bounds["height"]<=height+1
        if args.screenshots and width==375:
            drawer.screenshot(path=str(args.screenshots/"mobile.png"),animations="disabled")
    page.set_viewport_size({"width":1100,"height":850})
    drawer.get_by_role("tab",name="阅读设置").press("ArrowDown")
    favorites=drawer.get_by_role("tabpanel",name="我的收藏")
    assert favorites.is_visible() and not page.locator("dialog.iv-dialog[open]").count()
    drawer.get_by_role("button",name="关闭侧边栏").click()
    mark.locator("button").evaluate("b=>b.click()")
    card.get_by_role("button",name="收藏生词",pressed=True).click()
    card.get_by_role("button",name="关闭",exact=True).click()
    edge.click()
    favorites.get_by_text("还没有收藏。",exact=False).wait_for()
    drawer.get_by_role("button",name="关闭侧边栏").click()
    mark.locator("button").evaluate("b=>b.click()")
    card.get_by_role("button",name="收藏生词",pressed=False).click()
    card.get_by_role("button",name="关闭",exact=True).click()
    edge.click()
    favorites.get_by_role("button",name="取消收藏 hesitate").wait_for()
    drawer.get_by_role("tab",name="我的收藏").press("Home")
    drawer.get_by_role("radio",name="英文替换").check()
    page.keyboard.press("Escape")
    assert not drawer.is_visible() and edge.evaluate("e=>e===document.activeElement")
    edge.click();page.mouse.click(10,400)
    assert not drawer.is_visible()
    wait_word("hesitate")
    print("PASS Chinese-first annotation and switch to English replacement",flush=True)
    setting("enabled",False)
    assert root.locator(".iv-word").count()==0
    assert not page.locator(".iv-edge").is_visible()
    setting("enabled",True)
    wait_word("hesitate")
    setting("endpoint",origin+"/iv-test/v1")
    setting("model","previous-custom-model")
    if not page.locator("#rm_extensions_block").is_visible():
        page.locator("#extensions-settings-button > .drawer-toggle").click()
    page.locator(".iv-entry").click()
    drawer.get_by_role("tab",name="辅助模型").click()
    loader=drawer.get_by_text("拉取模型列表",exact=True)
    with page.expect_response(lambda r:r.url.endswith("/iv-test/v1/models") and r.status==200):
        loader.click()
    picker=page.locator(".iv-settings select").filter(has=page.locator("option[value='classroom']"))
    picker.wait_for(state="visible")
    assert picker.locator("option[value='reading']").count()==1
    assert page.locator("[data-iv-setting=model]").input_value()=="previous-custom-model"
    picker.click();picker.press("End");picker.press("Enter")
    assert page.locator("[data-iv-setting=model]").input_value()=="classroom"
    failure=True
    drawer.get_by_role("button",name="测试模型连接").click()
    page.wait_for_function("()=>document.querySelector('.iv-settings').textContent.includes('测试模型连接失败，辅助接口 HTTP 503（尝试 2 次）')")
    failure=False
    drawer.get_by_role("button",name="关闭侧边栏").click()
    if page.locator("#rm_extensions_block").is_visible():
        page.locator("#extensions-settings-button > .drawer-toggle").click()
    print("PASS fetched-model picker opens with an existing custom name and saves keyboard selection",flush=True)
    setting("mode","hybrid")
    wait_word("hesitate")
    before=len(calls)
    assert before>=1
    setting("reading","annotate");wait_word("犹豫")
    setting("reading","replace");wait_word("hesitate")
    assert len(calls)==before
    page.evaluate("async()=>{const c=ivctx();await c.eventSource.emit(c.eventTypes.CHARACTER_MESSAGE_RENDERED,c.chat.length-1);await c.eventSource.emit(c.eventTypes.MESSAGE_UPDATED,c.chat.length-1);}")
    page.wait_for_timeout(450)
    assert len(calls)==before
    assert all("example.invalid" not in json.dumps(p) for p in calls)
    history=page.evaluate("ivctx().getCurrentChatId()")
    page.reload(wait_until="domcontentloaded");ready()
    page.evaluate("async id=>{await st.selectCharacterById(0,{switchMenu:false});await ivctx().openCharacterChat(id);}",history)
    wait_word("hesitate")
    assert page.evaluate("ivctx().chat.at(-1).mes")==raw
    assert len(calls)==before
    edge.click()
    drawer.get_by_role("tab",name="我的收藏").click()
    favorites=drawer.get_by_role("tabpanel",name="我的收藏")
    row=favorites.locator(".iv-favorite-row")
    row.first.wait_for()
    assert row.count()==1 and row.locator("strong").inner_text()=="hesitate" and "犹豫" in row.inner_text()
    row.get_by_role("button",name="取消收藏 hesitate").click()
    favorites.get_by_text("还没有收藏。",exact=False).wait_for()
    drawer.get_by_role("button",name="关闭侧边栏").click()
    assert len(calls)==before and page.evaluate("ivctx().chat.at(-1).mes")==raw
    print("PASS favorites persist after reload, toggle once per word, list and remove locally",flush=True)
    print("PASS hybrid JSON, duplicate events, persisted original, refresh cache",flush=True)
    page.evaluate("""async()=>{const c=ivctx(), m=c.chat.at(-1),i=c.chat.length-1;
        m.swipes=[m.mes,'她犹豫了，又试图掩饰。'];m.swipe_info=[{send_date:m.send_date,extra:{}},{send_date:m.send_date,extra:{}}];m.swipe_id=0;
        const {SWIPE_DIRECTION,SWIPE_SOURCE}=await import('/scripts/constants.js');
        await st.swipe(null,SWIPE_DIRECTION.RIGHT,{forceMesId:i,forceSwipeId:1,source:SWIPE_SOURCE.SWIPE_PICKER,forceDuration:0});}""")
    wait_word("hesitate");assert page.evaluate("ivctx().chat.at(-1).swipe_id")==1
    page.evaluate("""async()=>{const {SWIPE_DIRECTION,SWIPE_SOURCE}=await import('/scripts/constants.js');
        await st.swipe(null,SWIPE_DIRECTION.LEFT,{forceSwipeId:0,source:SWIPE_SOURCE.SWIPE_PICKER,forceDuration:0});}""")
    wait_word("hesitate");assert page.evaluate("ivctx().chat.at(-1).mes")==raw
    before=len(calls)
    branch=page.evaluate("async()=> (await import('/scripts/bookmarks.js')).branchChat(ivctx().chat.length-1)")
    assert branch and branch!=history
    wait_word("hesitate"); assert len(calls)==before
    print("PASS native swipe both directions, branch cache",flush=True)
    # Native edit control and save lifecycle.
    page.locator("#chat>.mes").last.locator(".mes_edit").first.evaluate("b=>b.click()")
    editor=root.locator("textarea");editor.fill("她在门口犹豫了，然后走进走廊。")
    page.locator("#chat>.mes").last.locator(".mes_edit_done").first.evaluate("b=>b.click()")
    wait_word("hesitate");assert page.evaluate("ivctx().chat.at(-1).mes").startswith("她在门口")
    assert len(calls)>before
    setting("mode","ai");wait_word("hesitate");assert any("candidates" not in x for x in calls)
    failure=True
    add("他在窗前犹豫了片刻。")
    wait_word("hesitate")
    assert "辅助接口 HTTP 503（尝试 2 次）；该片段及后续片段改用本地词库" in drawer.text_content()
    failure=False
    print("PASS native edit, fresh analysis, independent AI, failure fallback",flush=True)
    # Intermediate streaming save uses the real host's fromStreaming flag. Deliver the final/stop events independently.
    page.evaluate("async()=>{const c=ivctx();await c.eventSource.emit(c.eventTypes.GENERATION_AFTER_COMMANDS,'normal',{},false);}")
    before=len(calls)
    add("他犹豫了。",fromStreaming=True)
    page.wait_for_timeout(350)
    assert root.locator(".iv-word").count()==0 and len(calls)==before
    page.evaluate("async()=>{const c=ivctx();await c.eventSource.emit(c.eventTypes.GENERATION_STOPPED);await c.eventSource.emit(c.eventTypes.CHARACTER_MESSAGE_RENDERED,c.chat.length-1);}")
    wait_word("hesitate")
    print("PASS intermediate streaming frames, stopped generation",flush=True)
    page.set_viewport_size({"width":375,"height":667})
    clicked=root.locator(".iv-word").first.locator("button")
    toggle_calls=len(calls)
    current=page.evaluate("async()=>{await ivctx().saveChat();return ivctx().getCurrentChatId()}")
    def reload_toggle(expected):
        page.reload(wait_until="domcontentloaded");ready()
        page.evaluate("async id=>{await st.selectCharacterById(0,{switchMenu:false});await ivctx().openCharacterChat(id)}",current)
        wait_word(expected)
    assert clicked.evaluate("b=>{b.click();return b.textContent}")=="犹豫"
    card.wait_for()
    box=card.bounding_box()
    assert box["x"]>=0 and box["y"]>=0 and box["x"]+box["width"]<=375.5 and box["y"]+box["height"]<=667.5
    assert root.locator(".iv-word").first.locator("button").inner_text()=="犹豫"
    reload_toggle("犹豫")
    clicked.click()
    wait_word("hesitate")
    assert not card.is_visible()
    reload_toggle("hesitate")
    clicked.click()
    card.wait_for()
    clicked.click()
    wait_word("hesitate")
    assert not card.is_visible()
    assert clicked.evaluate("b=>{b.click();b.click();return b.textContent}")=="hesitate"
    page.wait_for_timeout(150)
    assert not card.is_visible() and page.evaluate("ivctx().chat.at(-1).mes")=="他犹豫了。"
    assert len(calls)==toggle_calls
    clicked.click()
    card.get_by_text("恢复中文",exact=True).click()
    page.evaluate("async()=>{const c=ivctx();await c.eventSource.emit(c.eventTypes.MESSAGE_UPDATED,c.chat.length-1)}")
    page.wait_for_timeout(450)
    assert root.locator(".iv-word").count()==0
    current=page.evaluate("async()=>{await ivctx().saveChat();return ivctx().getCurrentChatId()}")
    page.reload(wait_until="domcontentloaded");ready()
    page.evaluate("async id=>{await st.selectCharacterById(0,{switchMenu:false});await ivctx().openCharacterChat(id)}",current)
    page.locator("#chat>.mes").last.locator(".iv-message-action").wait_for(state="attached")
    assert not page.locator("#chat .iv-english").count()
    assert root.text_content().strip()=="他犹豫了。" and root.locator(".iv-word").count()==0
    print("PASS mobile dictionary bounds, immediate Chinese on click and restoration after redraw and reload",flush=True)
    page.set_viewport_size({"width":1100,"height":850})
    # Actual ST main-provider request. The Node server consumes timed SSE on loopback.
    with stream_server() as (base_url, prompts):
        page.evaluate("""async base=>{
            const {oai_settings:o}=await import('/scripts/openai.js');
            o.chat_completion_source='custom';o.custom_url=base;o.custom_model='iv-stream';o.stream_openai=true;
            st.changeMainAPI('openai');st.setOnlineStatus('iv-stream');
            window.beginIVGen=()=>{st.setOnlineStatus('iv-stream');window.ivGeneration=st.Generate('normal',{automatic_trigger:true});};
            beginIVGen();
        }""",base_url)
        page.wait_for_function("()=>ivctx().streamingProcessor && document.querySelector('#chat>.mes:last-child .mes_text')?.textContent.includes('雨中犹豫')")
        assert root.locator(".iv-word").count()==0
        page.evaluate("()=>window.ivGeneration")
        wait_word("hesitate")
        assert prompts and prompts[0]["stream"]
        outbound=json.dumps(prompts[0]["messages"],ensure_ascii=False)
        assert "在门口犹豫" in outbound and "在门口hesitate" not in outbound and "iv-word" not in outbound
        assert page.evaluate("ivctx().chat.at(-1).mes")=="他在雨中犹豫了。随后向前一步，试图掩饰心事。"
        page.evaluate("()=>{beginIVGen();}")
        page.wait_for_function("()=>ivctx().streamingProcessor?.result?.includes('雨中犹豫')")
        page.evaluate("()=>st.stopGeneration()")
        page.evaluate("()=>window.ivGeneration")
        wait_word("hesitate")
        assert "试图掩饰心事" not in page.evaluate("ivctx().chat.at(-1).mes")
        count=page.evaluate("ivctx().chat.length")
        page.evaluate("async()=>{st.setOnlineStatus('iv-stream');await st.Generate('regenerate',{automatic_trigger:true});}")
        wait_word("hesitate")
        assert page.evaluate("ivctx().chat.length")==count
        assert page.evaluate("ivctx().chat.at(-1).mes").endswith("掩饰心事。")
    print("PASS real SSE completion, stop, regeneration and captured primary-model wire prompt",flush=True)
    # Delay a paid analysis until after switching owner. A stale payload must not decorate another chat.
    add("竞态验证，他犹豫了。")
    for _ in range(60):
        if held: break
        page.wait_for_timeout(100)
    assert held
    page.evaluate("async()=>{await ivctx().openCharacterChat('iv-race-'+Date.now());}")
    for route,body in held:
        try: route.fulfill(json=body)
        except Exception: pass  # browser may already have cancelled the intercepted request
    page.wait_for_timeout(250)
    assert "竞态验证" not in page.locator("#chat").text_content()
    assert not page.locator("#chat .iv-word").count()
    print("PASS in-flight cancellation across chat switch",flush=True)

    setting("mode","local")
    print("PASS",page.evaluate("async()=> (await import('/scripts/extensions/third-party/immersive-vocabulary/tests/browser-data.js')).run()"),flush=True)
    # Exercise the visible importer, worker field mapping and an independently enabled custom dictionary.
    def action(name):
        return page.locator(".iv-settings").get_by_text(name,exact=True)
    edge.click()
    drawer.get_by_role("tab",name="词库管理").click()
    with page.expect_file_chooser() as chooser:
        action("导入词库").click()
    chooser.value.set_files({"name":"example.csv","mimeType":"text/csv","buffer":"EN,ZH\nafterglow,余晖\n".encode()})
    imp=page.locator(".iv-dialog").last
    imp.locator("summary").click()
    imp.get_by_role("combobox",name="英文词",exact=True).select_option("EN")
    imp.get_by_role("combobox",name="中文释义",exact=True).select_option("ZH")
    imp.get_by_text("合并到词库",exact=True).click()
    imp.wait_for(state="detached")
    page.locator(".iv-checks label").filter(has_text="自定义").locator("input").click()
    drawer.get_by_role("button",name="关闭侧边栏").click()
    add("门外只剩下一抹余晖。")
    wait_word("afterglow")
    root.locator(".iv-word").first.locator("button").evaluate("b=>b.click()")
    card.wait_for()
    card.locator("summary").click()
    card.get_by_text("补充缺失释义与例句",exact=True).click()
    card.get_by_text("辅助模型补充",exact=True).wait_for()
    card.get_by_role("button",name="关闭",exact=True).click()
    imported_word=root.locator(".iv-word").first.locator("button")
    imported_word.click()
    wait_word("afterglow")
    imported_word.click()
    card.locator("summary").click()
    card.get_by_text("辅助模型补充",exact=True).wait_for()
    card.get_by_role("button",name="关闭",exact=True).click()
    # Manual undo persists through a host redraw. Reanalysis reuses the existing cache.
    page.locator("#chat>.mes").last.locator(".iv-message-action").evaluate("b=>b.click()")
    page.locator(".iv-dialog").last.get_by_text("查看酒馆原文",exact=True).click()
    assert "门外只剩下一抹余晖" in page.locator(".iv-dialog").last.inner_text()
    page.locator(".iv-dialog").last.get_by_text("关闭",exact=True).click()
    page.locator(".iv-dialog").last.get_by_text("撤销替换",exact=True).click()
    assert not root.locator(".iv-word").count()
    page.locator("#chat>.mes").last.locator(".iv-message-action").evaluate("b=>b.click()")
    page.locator(".iv-dialog").last.get_by_text("重新分析",exact=True).click()
    wait_word("afterglow")
    print("PASS visible CSV import, field mapping, custom dictionary, detail cache, undo, original and reanalysis",flush=True)
    # Upgrade from settings that previously allowed bulk history and user-message analysis.
    scope_chat=page.evaluate("""async()=>{const c=ivctx();await c.openCharacterChat('iv-scope-'+Date.now());
        for(const [mes,is_user,is_system] of [['琥珀上文，他犹豫了很久。',false,false],['银铃落定，他犹豫了片刻。',false,false],
            ['青玉提问，她犹豫了。',true,false],['朱砂提示，他犹豫了。',false,true]]){
            const m={name:is_user?c.name1:c.name2,mes,is_user,is_system,send_date:new Date().toISOString(),extra:{}};
            c.chat.push(m);c.addOneMessage(m);}
        const {get,put}=await import('/scripts/extensions/third-party/immersive-vocabulary/src/store.js');
        const rec=await get(ivdb,'meta','settings');Object.assign(rec.value,{history:true,aiOnly:false,mode:'hybrid'});await put(ivdb,'meta',rec);
        await c.saveChat();return c.getCurrentChatId();}""")
    before=len(calls)
    page.reload(wait_until="domcontentloaded");ready()
    page.evaluate("async id=>{await st.selectCharacterById(0,{switchMenu:false});await ivctx().openCharacterChat(id)}",scope_chat)
    page.evaluate("""async()=>{const c=ivctx();await c.eventSource.emit(c.eventTypes.MORE_MESSAGES_LOADED);
        await c.eventSource.emit(c.eventTypes.MESSAGE_UPDATED,c.chat.length-4);
        await c.eventSource.emit(c.eventTypes.USER_MESSAGE_RENDERED,c.chat.length-2);}""")
    page.wait_for_timeout(350)
    assert len(calls)==before and not page.locator("#chat .iv-word").count()
    action("分析最近一条 AI 回复").evaluate("b=>b.click()")
    page.locator("#chat .iv-word").first.wait_for(state="attached")
    assert len(calls)==before+1 and [f["text"] for f in calls[-1]["fragments"]]==["银铃落定，他犹豫了片刻。"]
    envelope=json.dumps(analysis_wire[-1],ensure_ascii=False)
    assert all(marker not in envelope for marker in ["琥珀上文","青玉提问","朱砂提示"])
    assert page.locator("#chat .mes:has(.iv-word)").count()==1 and not root.locator(".iv-word").count()
    marked_id=page.locator("#chat .mes:has(.iv-word)").get_attribute("mesid")
    assert f"AI 回复 #{marked_id} ·" in page.locator(".iv-analysis-result").text_content()
    assert not page.locator("[data-iv-setting=history],[data-iv-setting=aiOnly]").count()
    print("PASS settings button sends only the last assistant reply with trailing user and system turns; history load and stale events spend zero requests",flush=True)
    page.wait_for_function("()=>globalThis.quickReplyApi?.listGlobalSets().includes('Immersive Vocabulary')")
    assert page.evaluate("quickReplyApi.getSetByName('Immersive Vocabulary').qrList.length")==2
    if not page.locator("#qr--isEnabled").is_checked():
        page.locator("#qr--isEnabled").evaluate("b=>b.click()")
    qr=page.locator(".qr--button:visible")
    length=page.evaluate("ivctx().chat.length")
    qr.get_by_text("词汇开关",exact=True).click()
    page.wait_for_function("()=>!document.querySelector('[data-iv-setting=enabled]').checked")
    assert "Immersive Vocabulary" not in page.evaluate("quickReplyApi.listGlobalSets()"), "disabled extension left its QR toolbar active"
    assert not qr.get_by_text("词汇开关",exact=True).count()
    setting("enabled",True)
    page.evaluate("""()=>{const c=ivctx(),m={name:c.name2,mes:'窗外的细雨中，他犹豫了。',is_user:false,is_system:false,send_date:new Date().toISOString(),extra:{}};
        c.chat.push(m);c.addOneMessage(m);}""")
    before=len(calls)
    qr.get_by_text("分析回复",exact=True).click()
    wait_word("hesitate")
    assert len(calls)==before+1 and [f["text"] for f in calls[-1]["fragments"]]==["窗外的细雨中，他犹豫了。"]
    assert page.locator("#chat .mes:has(.iv-word)").count()==1
    assert not qr.get_by_text("生词本",exact=True).count()
    assert not qr.get_by_text("词汇复习",exact=True).count()
    assert page.evaluate("ivctx().chat.length")==length+1
    assert page.locator("[data-iv-setting=model]").input_value()=="classroom"
    print("PASS native QR actions and immediate unlink/relink via vocabulary switch",flush=True)
    # A virtualized/delayed latest row must not cause the button to pick an older visible row.
    page.evaluate("""()=>{const c=ivctx();c.chat.push({name:c.name2,mes:'雨后他犹豫了片刻。',is_user:false,is_system:false,
        send_date:new Date().toISOString(),extra:{}});}""")
    before=len(calls)
    action("分析最近一条 AI 回复").evaluate("b=>b.click()")
    assert "尚未显示" in page.locator(".iv-analysis-result").text_content()
    assert not page.locator("#chat .iv-word").count() and len(calls)==before
    page.evaluate("""async()=>{const c=ivctx(),i=c.chat.length-1;c.addOneMessage(c.chat[i]);
        await c.eventSource.emit(c.eventTypes.CHARACTER_MESSAGE_RENDERED,i);}""")
    wait_word("hesitate")
    assert len(calls)==before+1 and [f['text'] for f in calls[-1]['fragments']]==['雨后他犹豫了片刻。']
    english="She paused in the doorway, listening for footsteps."
    before=len(calls)
    add(english)
    page.wait_for_timeout(350)
    assert page.evaluate("ivctx().chat.at(-1).mes")==english
    assert root.text_content().strip()==english and not root.locator(".iv-word").count() and len(calls)==before
    analyze_button=drawer.get_by_role("button",name="分析最近一条 AI 回复",include_hidden=True)
    analyze_button.evaluate("b=>b.click()")
    page.wait_for_function("()=>document.querySelector('.iv-analysis-result')?.textContent.includes('没有中文')")
    assert len(calls)==before
    setting("mode","local")
    for wrapped in ["<content>他犹豫了片刻。</content>", "<div><p>他犹豫了片刻。</p></div>"]:
        add(wrapped)
        wait_word("hesitate")
        analyze_button.evaluate("b=>b.click()")
        page.wait_for_function("()=>document.querySelector('.iv-analysis-result')?.textContent.includes('已标注 1 个词')")
        assert page.evaluate("ivctx().chat.at(-1).mes")==wrapped
    print("PASS narrative wrappers, plain-English feedback and manual analysis result",flush=True)
    # Finalized message data already exists, but another renderer has delayed insertion of its row.
    page.evaluate("""async()=>{const c=ivctx(),m={name:c.name2,mes:'雨夜里他犹豫了三次。',is_user:false,is_system:false,send_date:new Date().toISOString(),extra:{}};
        c.chat.push(m);await c.eventSource.emit(c.eventTypes.CHARACTER_MESSAGE_RENDERED,c.chat.length-1);c.addOneMessage(m);}""")
    wait_word("hesitate")
    print("PASS automatic analysis when the new reply arrives before its DOM row",flush=True)
    add("嗯。")
    page.wait_for_function("()=>document.querySelector('.iv-analysis-result')?.textContent.includes('未选出')")
    assert root.locator(".iv-word").count()==0
    name="third-party/immersive-vocabulary"
    await_disable="async n=>(await import('/scripts/extensions.js')).disableExtension(n,false)"
    await_enable="async n=>(await import('/scripts/extensions.js')).enableExtension(n,false)"
    others=page.evaluate("quickReplyApi.listGlobalSets().filter(n=>n!=='Immersive Vocabulary')")
    edge.click()
    page.evaluate(await_disable,name)
    assert not drawer.is_visible() and not page.locator(".iv-edge").is_visible() and not page.locator(".iv-entry").is_visible()
    assert page.evaluate("quickReplyApi.listGlobalSets()")==others
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("()=>!!globalThis.quickReplyApi && (window.SillyTavern?.getContext().characters.length || 0)>0")
    assert not page.locator(".iv-settings").count()
    assert page.evaluate("quickReplyApi.listGlobalSets()")==others
    assert page.evaluate("quickReplyApi.getSetByName('Immersive Vocabulary').qrList.length")==2
    page.evaluate(await_enable,name)
    page.reload(wait_until="domcontentloaded");ready()
    page.wait_for_function("()=>quickReplyApi.listGlobalSets().includes('Immersive Vocabulary')")
    assert page.evaluate("quickReplyApi.listGlobalSets().filter(n=>n==='Immersive Vocabulary').length")==1
    print("PASS English source remains intact; manager disable persists across reload and re-enable restores one group",flush=True)
    assert not [e for e in errors if "immersive-vocabulary" in e], errors
    print("Browser",ctx.browser.version,"; assistant fixture requests",len(calls),flush=True)
    ctx.close()
