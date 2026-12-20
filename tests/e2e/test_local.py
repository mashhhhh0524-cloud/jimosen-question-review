import json, subprocess, time, sys
from playwright.sync_api import sync_playwright
import os
ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
HERE=os.path.dirname(os.path.abspath(__file__))
CHROME=os.environ.get('CHROME_PATH')
import tempfile
OUT=tempfile.mkdtemp()
srv=subprocess.Popen(['node',os.path.join(HERE,'server.js'),ROOT,'8811','local']); time.sleep(0.8)
fails=[]
def check(cond,msg):
    print(('PASS ' if cond else 'FAIL ')+msg)
    if not cond: fails.append(msg)
try:
  with sync_playwright() as p:
    b=p.chromium.launch(**({'executable_path':CHROME} if CHROME else {}),args=['--no-sandbox'])
    ctx=b.new_context(accept_downloads=True); page=ctx.new_page()
    errs=[]; page.on('pageerror',lambda e: errs.append(str(e)))
    page.on('console',lambda m: errs.append(m.text) if m.type=='error' and '404' not in m.text else None)
    page.goto('http://localhost:8811/'); page.wait_for_timeout(800)
    check(page.inner_text('#syncChip').endswith('ローカル保存'),'chip shows local mode without config')
    for j in ['適切','不適切','修正']:
        page.click(f'.judge-btn[data-judgement="{j}"]'); page.wait_for_timeout(150)
    st=page.evaluate("JSON.parse(localStorage.getItem('jimosen-question-review-v1'))")
    check(len(st['reviews'])==3 and all('updatedAt' in r for r in st['reviews'].values()),'3 judgements saved with updatedAt')
    page.click('#undoButton'); page.wait_for_timeout(150)
    st=page.evaluate("JSON.parse(localStorage.getItem('jimosen-question-review-v1'))")
    check(len(st['reviews'])==2 and len(st['tombstones'])==1,'undo removes review and records deletion')
    # detail edit
    page.click('.nav-button[data-view="historyView"]'); page.click('.history-edit >> nth=0')
    page.select_option('#reasonSelect','目的が明確'); page.fill('#reasonNote','メモ'); page.fill('#revisedQuestion','修正案'); page.click('#saveDetails')
    st=page.evaluate("JSON.parse(localStorage.getItem('jimosen-question-review-v1'))")
    edited=[r for r in st['reviews'].values() if r['note']=='メモ'][0]
    check(edited['updatedAt']>=edited['timestamp'] and edited['reason']=='目的が明確','detail edit saved and bumps updatedAt')
    # export
    page.click('.nav-button[data-view="dataView"]')
    with page.expect_download() as d: page.click('#exportJson')
    exp=json.load(open(d.value.path()))
    check(exp['schema_version']==2 and len(exp['reviews'])==2,'export JSON contains reviews')
    open(os.path.join(OUT,'export1.json'),'w').write(json.dumps(exp,ensure_ascii=False))
    # re-import same file -> identical only
    page.set_input_files('#importFile',os.path.join(OUT,'export1.json')); page.wait_for_selector('#mergeModal:not(.hidden)')
    txt=page.inner_text('#mergeCounts')
    check('2件\n重複' in txt and page.is_disabled('#mergeConfirm'),'re-importing same JSON: 2 duplicates, nothing to apply')
    page.click('#mergeCancel')
    # old format (schema 1, no updatedAt): one new, one existing older+different, plus an AI question
    ids=list(exp['reviews'].keys()); existing=ids[0]
    newid=[q['id'] for q in exp['questions'] if q['id'] not in exp['reviews']][0]
    old={'reviews':{newid:{'judgement':'保留','reason':'','note':'old','revisedQuestion':'','timestamp':'2026-12-10T00:00:00.000Z'},
                    existing:{'judgement':'保留','reason':'','note':'old','revisedQuestion':'','timestamp':'2026-12-01T00:00:00.000Z'},
                    'AI-abc':{'judgement':'適切','reason':'','note':'','revisedQuestion':'','timestamp':'2026-12-11T00:00:00.000Z'},
                    'ZZZ':{'judgement':'適切','timestamp':'2026-12-11T00:00:00.000Z'},
                    'BAD':{'judgement':'good'}},
         'questions':[{'id':'AI-abc','subject':'数学','topic':'AIテスト単元','difficulty':'標準','grade':'中学生','question':'AIの質問？','aiGenerated':True}]}
    json.dump(old,open(os.path.join(OUT,'old.json'),'w'),ensure_ascii=False)
    page.set_input_files('#importFile',os.path.join(OUT,'old.json')); page.wait_for_selector('#mergeModal:not(.hidden)')
    rows=page.eval_on_selector_all('.merge-row','els=>els.map(e=>e.querySelector("strong").textContent+":"+e.querySelector("span").textContent)')
    print(rows)
    check(rows[0]=='2件:新規追加' and '1件:内容が異なり、この端末が新しい' in rows and '1件:対象の質問が見つからない' in rows and '1件:形式が正しくない' in rows,'old-format preview counts correct')
    page.click('#mergeConfirm'); page.wait_for_selector('#resultModal:not(.hidden)')
    print(page.inner_text('#resultText')); page.click('#resultClose')
    st=page.evaluate("JSON.parse(localStorage.getItem('jimosen-question-review-v1'))")
    check(st['reviews'][existing]['note']!='old' and st['reviews'][newid]['note']=='old' and 'AI-abc' in st['reviews'],'existing newer kept, new + AI added')
    check(page.evaluate("window.QUESTION_BANK.some(q=>q.id==='AI-abc') && JSON.parse(localStorage.getItem('jimosen-approved-ai-questions-v1')).length===1"),'AI question definition imported with its review')
    page.set_input_files('#importFile',os.path.join(OUT,'old.json')); page.wait_for_selector('#mergeModal:not(.hidden)')
    check(page.is_disabled('#mergeConfirm'),'second import of same file adds nothing'); page.click('#mergeCancel')
    # newer conflicting -> requires checkbox
    newer={'reviews':{existing:{'judgement':'不適切','reason':'','note':'newer','revisedQuestion':'','timestamp':'2027-01-01T00:00:00.000Z','updatedAt':'2027-01-01T00:00:00.000Z'}}}
    json.dump(newer,open(os.path.join(OUT,'newer.json'),'w'),ensure_ascii=False)
    page.set_input_files('#importFile',os.path.join(OUT,'newer.json')); page.wait_for_selector('#mergeModal:not(.hidden)')
    check(not page.is_disabled('#mergeOverwrite') and not page.is_checked('#mergeOverwrite'),'overwrite checkbox shown, unchecked by default')
    check(page.is_disabled('#mergeConfirm'),'nothing applied unless overwrite chosen')
    page.check('#mergeOverwrite'); check(not page.is_disabled('#mergeConfirm'),'confirm enabled once overwrite is checked')
    page.click('#mergeConfirm'); page.wait_for_selector('#resultModal:not(.hidden)'); page.click('#resultClose')
    st=page.evaluate("JSON.parse(localStorage.getItem('jimosen-question-review-v1'))")
    check(st['reviews'][existing]['note']=='newer','newer record overwritten after explicit consent')
    check(not errs, 'no page errors: '+'; '.join(errs[:3]))
    b.close()
finally:
  srv.terminate()
print('FAILS',len(fails))
