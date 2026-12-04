"""Run prepare and verify on the same disposable browser profile, restarting ST between them."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser()
parser.add_argument("phase", choices=["prepare", "verify"])
parser.add_argument("--scratch-server", required=True)
parser.add_argument("--chrome", required=True)
parser.add_argument("--profile", type=Path, required=True, help="Dedicated disposable browser profile")
args = parser.parse_args()
origin = args.scratch_server.rstrip("/")
assert urlsplit(origin).hostname in ("127.0.0.1", "localhost", "::1")
a, b, c = [origin + "/iv-key-test/" + suffix for suffix in "abc"]
# Fixtures only. The test intercepts every auxiliary request locally.
ka, kb, kc = ["test-only-key-" + suffix for suffix in "abc"]

with sync_playwright() as pw:
    ctx = pw.chromium.launch_persistent_context(args.profile, executable_path=args.chrome, headless=True,
                                                args=["--disable-background-networking"])
    ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
    def models(route):
        route.fulfill(json={"data": [{"id": "fixture"}]})
    ctx.route(origin + "/iv-key-test/**", models)
    page = ctx.pages[0]
    page.goto(origin, wait_until="domcontentloaded")
    drawer = page.locator(".iv-settings")
    def open_model():
        for _ in range(150):
            if page.locator("dialog[open] .onboarding").count():
                page.locator("dialog[open] .popup-button-ok").first.click()
            if page.get_by_role("button", name="打开词汇侧边栏").is_visible(): break
            page.wait_for_timeout(400)
        page.get_by_role("button", name="打开词汇侧边栏").click()
        drawer.get_by_role("tab", name="辅助模型").click()
    open_model()
    url = drawer.locator("[data-iv-setting=endpoint]")
    key = drawer.locator("input[type=password]")
    def endpoint(value):
        url.fill(value)
        url.press("Tab")
    def check_request(base, value):
        with page.expect_request(lambda req: req.url == base + "/models") as request:
            drawer.get_by_role("button", name="拉取模型列表").click()
        assert request.value.header_value("authorization") == ("Bearer " + value if value else None)
    def save(value):
        key.fill(value)
        expect(drawer.get_by_text("Key 已保存在此浏览器" if value else "已清除保存的 Key", exact=True)).to_be_visible()
    def seed_legacy(base, value, profile="default-user"):
        page.evaluate("([p,b,v])=>sessionStorage.setItem(JSON.stringify(['iv-key',p,b]),v)", [profile, base, value])
    if args.phase == "prepare":
        endpoint(a); save(ka); check_request(a, ka)
        endpoint(b); expect(key).to_have_value(""); save(kb); check_request(b, kb)
        seed_legacy(a, "outdated-fixture")
        seed_legacy(c, kc)
        seed_legacy(a, "other-account-fixture", "test-other")
        page.reload(wait_until="domcontentloaded"); open_model()
        assert page.evaluate("([a,c])=>sessionStorage.getItem(JSON.stringify(['iv-key','default-user',c]))===null && sessionStorage.getItem(JSON.stringify(['iv-key','test-other',a]))!==null",[a,c])
        endpoint(c); expect(key).to_have_value(kc); check_request(c, kc)
        endpoint(a); expect(key).to_have_value(ka)
    else:
        expect(url).to_have_value(a)
        expect(key).to_have_value(ka); check_request(a, ka)
        endpoint(c); expect(key).to_have_value(kc)
        endpoint(b); expect(key).to_have_value(kb)
        save(""); check_request(b, "")
        seed_legacy(b, "old-tab-fixture")
        page.reload(wait_until="domcontentloaded"); open_model()
        expect(key).to_have_value(""); check_request(b, "")
        endpoint(a); expect(key).to_have_value(ka); check_request(a, ka)
        isolated = page.evaluate("""async base=>{
            const root='/scripts/extensions/third-party/immersive-vocabulary/src/';
            const {openStore}=await import(root+'store.js');
            const {readKey}=await import(root+'credentials.js');
            const db=await openStore('test-other');
            try {return await readKey(db,base)==='';} finally {db.close();}
        }""", a)
        assert isolated
    ctx.close()
    print("PASS key persistence:", args.phase)
