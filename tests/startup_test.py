"""Startup and extension-manager regression on a disposable, loopback SillyTavern."""
import argparse
import os
import tempfile
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

args = argparse.ArgumentParser()
args.add_argument("--scratch-server", required=True)
args.add_argument("--chrome", required=True)
args.add_argument("--legacy", action="store_true")
options = args.parse_args()
url = options.scratch_server.rstrip("/")
assert urlsplit(url).hostname in ("127.0.0.1", "localhost", "::1")
name = "third-party/immersive-vocabulary"

with tempfile.TemporaryDirectory(dir=os.getenv("TEMP")) as profile, sync_playwright() as pw:
    ctx = pw.chromium.launch_persistent_context(profile, executable_path=options.chrome, headless=True)
    ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(url + "/") else r.abort())
    page = ctx.pages[0]
    page.on("pageerror", lambda e: print("Page error:", e, flush=True))
    page.goto(url, wait_until="domcontentloaded")
    def ready():
        for _ in range(120):
            if page.locator("dialog[open] .onboarding").count():
                page.locator("dialog[open] .popup-button-ok").first.click()
            if page.evaluate("()=>!!(window.SillyTavern?.getContext().characters.length && window.quickReplyApi)"):
                return
            page.wait_for_timeout(250)
        raise AssertionError("Host failed to initialize")
    ready()
    def toggle(enabled):
        method = "enableExtension" if enabled else "disableExtension"
        page.evaluate("async ([fn,n])=>(await import('/scripts/extensions.js'))[fn](n,false)", [method, name])
    def reload():
        page.reload(wait_until="domcontentloaded")
        ready()
    def has_settings():
        page.wait_for_function("()=>document.querySelectorAll('.iv-settings:not([hidden])').length === 1", timeout=10000)
    def has_buttons():
        page.wait_for_function("""()=>[...document.querySelectorAll('#qr--bar .qr--button-label')]
            .filter(b=>['词汇开关','分析回复'].includes(b.textContent.trim())).length===2""", timeout=45000)
    config=page.locator("#qr--isEnabled")
    if not config.is_checked():
        config.evaluate("b=>b.click()")
    print("Host loaded; testing enabled settings drawer and toolbar", flush=True)
    has_settings()
    has_buttons()
    toggle(False)
    reload()
    assert not page.locator(".iv-settings").count()
    assert not page.locator("#qr--bar").get_by_text("分析回复", exact=True).count()
    toggle(True)
    if options.legacy:
        reload()
    has_settings()
    has_buttons()
    if not options.legacy:
        toggle(False)
        toggle(True)
        has_settings()
        has_buttons()
    reload()
    has_settings()
    has_buttons()
    # Exercise the legacy generation-state fallback via the real assistant message path.
    page.evaluate("""async()=>{
        const c=SillyTavern.getContext();
        await c.selectCharacterById(0,{switchMenu:false});
        await c.openCharacterChat('iv-startup-'+Date.now());
        const mode=document.querySelector('[data-iv-setting=mode]');
        mode.value='local';mode.dispatchEvent(new Event('change'));
        await c.saveReply({type:'normal',getMessage:'他在门前犹豫了片刻。'});
    }""")
    page.locator("#chat .mes:last-child .iv-word").first.wait_for(state="attached")
    page.locator("#qr--bar").get_by_text("词汇开关",exact=True).click()
    page.wait_for_function("()=>!document.querySelector('[data-iv-setting=enabled]').checked")
    assert not page.locator("#qr--bar").get_by_text("分析回复",exact=True).count()
    print("PASS settings and both shortcuts on load, disable, enable and refresh", flush=True)
    resource="**/immersive-vocabulary/data/packs/index.json"
    page.route(resource,lambda route:route.fulfill(status=404,body="Missing"))
    reload()
    page.get_by_text("词库 index.json 读取失败",exact=False).first.wait_for(state="attached")
    assert "HTTP 404" in page.locator(".iv-settings").text_content()
    page.unroute(resource)
    reload()
    page.wait_for_function("()=>document.querySelector('.iv-settings')?.textContent.includes('本地词库就绪')")
    print("PASS dictionary load failure stays visible and reload recovers",flush=True)
    ctx.close()
