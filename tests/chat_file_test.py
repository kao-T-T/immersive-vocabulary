"""Compare a real chat JSONL before and after display/QR actions on a disposable local server."""
import argparse
import hashlib
import json
import tempfile
from urllib.parse import urlsplit
from pathlib import Path
from playwright.sync_api import sync_playwright

args=argparse.ArgumentParser()
args.add_argument('--scratch-server',required=True)
args.add_argument('--data-root',required=True,type=Path)
args.add_argument('--chrome',required=True)
options=args.parse_args()
data_root=options.data_root
origin=options.scratch_server.rstrip('/')
assert urlsplit(origin).hostname in ('127.0.0.1','localhost','::1')
raw='他在门前犹豫了片刻，试图掩饰内心的不安。'
with tempfile.TemporaryDirectory(prefix='iv-disk-') as profile, sync_playwright() as pw:
    ctx=pw.chromium.launch_persistent_context(profile, executable_path=options.chrome,headless=True,args=['--disable-background-networking'])
    ctx.route('**/*', lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    page=ctx.pages[0]
    writes=[]
    page.on('request',lambda req:writes.append(req.url) if '/api/chats/save' in req.url else None)
    page.goto(origin,wait_until='domcontentloaded')
    for _ in range(150):
        if page.locator('dialog[open] .onboarding').count():
            page.locator('dialog[open] .popup-button-ok').first.click()
        if page.evaluate("""()=>window.SillyTavern?.getContext().characters.length && document.querySelector('.iv-settings')?.textContent.includes('本地词库就绪')"""):break
        page.wait_for_timeout(500)
    else:raise AssertionError('Host did not become ready')
    page.evaluate("()=>{window.c=()=>SillyTavern.getContext()}")
    def setting(k,v):
        if k=='reading':
            page.locator(f'input[name=iv-reading][value="{v}"]').evaluate("b=>b.click()")
            page.wait_for_timeout(180)
            return
        page.evaluate("""([k,v])=>{const x=document.querySelector('[data-iv-setting="'+k+'"]');if(x.type==='checkbox')x.checked=v;else x.value=v;x.dispatchEvent(new Event('change'));}""",[k,v])
        page.wait_for_timeout(180)
    setting('enabled',False);setting('mode','local');setting('reading','replace')
    chat_id=page.evaluate("""async raw=>{const c=window.c();await c.selectCharacterById(0,{switchMenu:false});await c.openCharacterChat('iv-disk-check-'+Date.now());await c.saveReply({type:'normal',getMessage:raw});await c.saveChat();return c.getCurrentChatId();}""",raw)
    page.wait_for_timeout(1800)
    files=list((data_root/'default-user'/'chats').rglob(chat_id+'.jsonl'))
    assert len(files)==1,files
    file=files[0]
    # Serialize the settled host state while vocabulary is still disabled. Some
    # host configurations initialize world-info metadata after opening a chat.
    before_control=json.loads(file.read_bytes().splitlines()[-1])
    await_save = "async()=>await c().saveChat()"
    page.evaluate(await_save)
    baseline=file.read_bytes()
    assert json.loads(baseline.splitlines()[-1])==before_control
    page.evaluate(await_save)
    assert file.read_bytes()==baseline,'Two control saves with vocabulary disabled differed'
    assert json.loads(baseline.splitlines()[-1])['mes']==raw
    def runtime_state():
        return page.evaluate("()=>JSON.stringify([c().chat,c().chatMetadata])")
    original=runtime_state()
    def check(stage):
        current=file.read_bytes()
        assert current==baseline,stage
        assert runtime_state()==original,stage+' memory changed'
        print(stage,len(current),hashlib.sha256(current).hexdigest(),flush=True)
    check('baseline')
    count=len(writes)
    setting('enabled',True)
    page.get_by_role('button',name='打开词汇侧边栏').click()
    drawer=page.locator('.iv-settings')
    drawer.get_by_role('tab',name='词库管理').click()
    drawer.get_by_role('tab',name='阅读设置').click()
    drawer.get_by_role('button',name='分析最近一条 AI 回复').click()
    drawer.get_by_role('button',name='关闭侧边栏').click()
    english=page.locator('#chat .iv-english button').filter(has_text='hesitate').first
    english.wait_for(state='attached')
    page.wait_for_timeout(1200)
    check('visible-English')
    assert len(writes)==count,(count,len(writes))
    saved_message=page.evaluate('async()=>{await c().saveChat();return c().chat.at(-1).mes}')
    assert saved_message==raw and len(writes)==count+1,(saved_message,count,len(writes))
    check('native-save-while-English-visible')
    count=len(writes)
    english.evaluate('b=>b.click()')
    card=page.locator('.iv-card')
    card.wait_for()
    page.locator('#chat .iv-word button').filter(has_text='犹豫').first.evaluate('b=>b.click()')
    english.wait_for(state='visible')
    check('toggled-back-to-English')
    english.evaluate('b=>b.click()')
    card.get_by_role('button',name='收藏生词',pressed=False).click()
    card.get_by_role('button',name='收藏生词',pressed=True).wait_for()
    check('favorite-saved')
    card.get_by_text('恢复中文',exact=True).click()
    assert not page.locator('#chat .iv-english button').filter(has_text='hesitate').count()
    check('restore-Chinese')
    setting('enabled',False)
    page.wait_for_timeout(1500)
    assert not page.locator('#chat .iv-word').count() and len(writes)==count
    check('disabled')
    print('Extra chat-save requests from vocabulary actions: 0. Explicit host save: 1.',flush=True)
    ctx.close()
