import json, subprocess, time
from playwright.sync_api import sync_playwright
import os
ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
HERE=os.path.dirname(os.path.abspath(__file__))
CHROME=os.environ.get('CHROME_PATH')
import tempfile
OUT=tempfile.mkdtemp()
srv=subprocess.Popen(['node',os.path.join(HERE,'server.js'),ROOT,'8812','cloud']); time.sleep(0.8)
MOCK=open(os.path.join(HERE,'mock-supabase.js')).read()
SERVER={'rows':{},'imports':[],'user':{'id':'u-matt','email':'matt@example.com'},'calls':[]}
fails=[]
def check(c,m):
    print(('PASS ' if c else 'FAIL ')+m)
    if not c: fails.append(m)
def device(b,name,local=None):
    ctx=b.new_context(accept_downloads=True,service_workers='block')
    def save(js): SERVER.clear(); SERVER.update(json.loads(js))
    ctx.expose_function('__saveServer',save)
    ctx.add_init_script(script="window.__SERVER=JSON.parse(%s);"%json.dumps(json.dumps(SERVER)) if False else "")
    ctx.route('**/vendor/supabase.js',lambda r: r.fulfill(status=200,content_type='text/javascript',body='window.__SERVER=window.__SERVER_INIT;'+MOCK))
    page=ctx.new_page(); page.errs=[]
    page.on('pageerror',lambda e: page.errs.append(str(e)))
    def boot():
        page.add_init_script("") 
    if local is not None:
        page.goto('http://127.0.0.1:8812/manifest.json')
        page.evaluate("v=>localStorage.setItem('jimosen-question-review-v1',v)",json.dumps(local))
    return ctx,page
def load(page):
    # inject current server state before app scripts run
    page.context.add_init_script("window.__SERVER_INIT=null")
    page.goto('about:blank')
    page.context.add_init_script("window.__SERVER_INIT=%s"%json.dumps(SERVER))
    page.goto('http://127.0.0.1:8812/'); page.wait_for_timeout(700)
def login(page,code='123456'):
    page.click('.nav-button[data-view="dataView"]')
    page.fill('#cloudEmail','matt@example.com'); page.click('#cloudSendCode'); page.wait_for_selector('#cloudCodeStep:not(.hidden)')
    page.fill('#cloudCode',code); page.click('#cloudVerify'); page.wait_for_timeout(600)
ls=lambda page: page.evaluate("JSON.parse(localStorage.getItem('jimosen-question-review-v1'))")
try:
  with sync_playwright() as p:
    b=p.chromium.launch(**({'executable_path':CHROME} if CHROME else {}),args=['--no-sandbox'])
    phone_local={'reviews':{'M01':{'judgement':'適切','reason':'生徒の思考を引き出す','note':'スマホのメモ','revisedQuestion':'','timestamp':'2026-12-16T00:00:00.000Z'},
                            'E02':{'judgement':'修正','reason':'','note':'','revisedQuestion':'こう聞く','timestamp':'2026-12-16T01:00:00.000Z'},
                            'S03':{'judgement':'不適切','reason':'難しすぎる','note':'','revisedQuestion':'','timestamp':'2026-12-16T02:00:00.000Z'}},'order':[]}
    ctx1,phone=device(b,'phone',phone_local); load(phone)
    check('未ログイン' in phone.inner_text('#syncChip'),'phone: not signed in, still works locally')
    login(phone,'000000'); check(phone.is_visible('#cloudCodeStep') and not phone.evaluate("localStorage.getItem('mock-session')"),'wrong code rejected')
    phone.fill('#cloudCode','123456'); phone.click('#cloudVerify'); phone.wait_for_selector('#mergeModal:not(.hidden)')
    check(phone.inner_text('.merge-row >> nth=0').startswith('3件'),'phone: migration preview shows 3 new')
    phone.click('#mergeConfirm'); phone.wait_for_selector('#resultModal:not(.hidden)'); print(phone.inner_text('#resultText')); phone.click('#resultClose')
    check(len(SERVER['rows'])==3 and SERVER['imports'][0]['kind']=='local_migration' and SERVER['imports'][0]['result']['inserted']==3,'server: 3 rows + raw backup of local data')
    check(ls(phone)['reviews']['M01']['note']=='スマホのメモ','phone: original local data kept')
    check(phone.evaluate("Object.keys(localStorage).some(k=>k.startsWith('jimosen-question-review-v1-backup-'))"),'phone: full local backup copy kept')
    check(SERVER['rows']['M01']['note']=='スマホのメモ' and SERVER['rows']['E02']['revised_question']=='こう聞く','reason/note/revision synced')
    check('同期済み' in phone.inner_text('#syncChip'),'phone: chip says synced')
    phone.click('.nav-button[data-view="reviewView"]'); phone.click('.judge-btn[data-judgement="保留"]'); phone.wait_for_timeout(1300)
    check(len(SERVER['rows'])==4,'phone: new judgement auto-saved to cloud')
    # delete S03 on phone via history
    phone.evaluate("""()=>{const s=JSON.parse(localStorage.getItem('jimosen-question-review-v1'));}""")
    phone.click('.nav-button[data-view="historyView"]'); phone.fill('#historySearch','')
    items=phone.locator('.history-item'); n=items.count()
    for i in range(n):
        if '不適切' in items.nth(i).inner_text(): items.nth(i).locator('.history-edit').click(); break
    phone.click('#deleteReview'); phone.wait_for_timeout(1300)
    check(SERVER['rows']['S03']['deleted_at'] is not None,'phone: deletion synced as soft delete')

    # PC: fresh device
    ctx2,pc=device(b,'pc'); load(pc); login(pc); pc.wait_for_timeout(500)
    st=ls(pc)
    check(set(st['reviews'])=={'M01','E02',[k for k in SERVER['rows'] if k not in('M01','E02','S03')][0]},'pc: sees same 3 active reviews, deleted one excluded')
    check(not pc.is_visible('#mergeModal'),'pc: empty device links without migration prompt')
    # offline retry
    pc.evaluate("window.__FAIL_RPC=true"); pc.click('.nav-button[data-view="reviewView"]'); pc.click('.judge-btn[data-judgement="適切"]'); pc.wait_for_timeout(1200)
    check('未同期1件' in pc.inner_text('#syncChip'),'pc: failed send kept in outbox: '+pc.inner_text('#syncChip'))
    pc.evaluate("window.__FAIL_RPC=false"); pc.wait_for_timeout(3800)
    check(len([r for r in SERVER['rows'].values() if not r['deleted_at']])==4 and pc.evaluate("JSON.parse(localStorage.getItem('jimosen-cloud-outbox-v1')).length")==0,'pc: automatic retry delivered it')
    # pc edits a note on M01 -> phone pulls
    pc.click('.nav-button[data-view="historyView"]'); items=pc.locator('.history-item')
    for i in range(items.count()):
        if 'スマホ' in items.nth(i).inner_text(): items.nth(i).locator('.history-edit').click(); break
    pc.fill('#reasonNote','PCで追記'); pc.click('#saveDetails'); pc.wait_for_timeout(1300)
    phone.evaluate("s=>{for(const k of Object.keys(window.__SERVER))delete window.__SERVER[k];Object.assign(window.__SERVER,s)}",SERVER)  # mock: phone sees current server
    phone.click('.nav-button[data-view="dataView"]'); phone.click('#cloudSyncButton'); phone.wait_for_timeout(600)
    st=ls(phone); check(st['reviews']['M01']['note']=='PCで追記' and len(st['reviews'])==4,'phone: gets PC edit and PC judgement')
    # cloud JSON import on pc of phone's export: all duplicates, rerun safe
    phone.click('.nav-button[data-view="dataView"]')
    with phone.expect_download() as d: phone.click('#exportJson')
    path=d.value.path()
    pc.evaluate("s=>{for(const k of Object.keys(window.__SERVER))delete window.__SERVER[k];Object.assign(window.__SERVER,s)}",SERVER)
    pc.click('.nav-button[data-view="dataView"]'); pc.set_input_files('#importFile',path); pc.wait_for_selector('#mergeModal:not(.hidden)')
    check(pc.inner_text('.merge-row >> nth=1').startswith('4件') and pc.is_disabled('#mergeConfirm'),'pc: importing synced backup = all duplicates')
    pc.click('#mergeCancel')
    n_before=len(SERVER['rows'])
    check(n_before==5,'server has exactly one row per question (no duplicates)')
    # sign out keeps local data
    pc.click('#cloudSignOut'); pc.wait_for_timeout(300)
    check(len(ls(pc)['reviews'])==4 and '未ログイン' in pc.inner_text('#syncChip'),'sign-out keeps local data')
    check(not phone.errs and not pc.errs,'no page errors '+str(phone.errs+pc.errs)[:200])
    b.close()
finally: srv.terminate()
print('FAILS',len(fails))
