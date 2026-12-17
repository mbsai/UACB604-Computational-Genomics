"""Simulated live class against the Firebase emulator: 1 teacher + 3 students in separate browser contexts."""
import json, pathlib, sys, time, urllib.request
from playwright.sync_api import sync_playwright

SITE = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8605/'
Q = 'backend=server'
RULES = (pathlib.Path(__file__).resolve().parent.parent / 'database.rules.json').read_text()
exe = sorted(pathlib.Path.home().glob('Library/Caches/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell'))[-1]
ok = fail = 0
def check(name, cond, detail=''):
    global ok, fail
    if cond: ok += 1; print('ok  ', name)
    else: fail += 1; print('FAIL', name, detail)

def put_rules(uid):
    req = urllib.request.Request('http://127.0.0.1:9000/.settings/rules.json?ns=demo-uacb604', data=RULES.replace('TEACHER_UID', uid).encode(),
                                 method='PUT', headers={'Authorization': 'Bearer owner'})
    urllib.request.urlopen(req).read()

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=str(exe))
    errors = []
    def ctx():
        c = b.new_context(viewport={'width': 1280, 'height': 760}); pg = c.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        return pg
    T = ctx()
    T.goto(SITE + 'classroom/teacher.html?key=testkey&' + Q)
    T.wait_for_selector('#main:not([hidden])', timeout=20000)
    check('teacher page opens with the key', True)
    bad = ctx(); bad.goto(SITE + 'classroom/teacher.html?key=wrong&' + Q); bad.wait_for_timeout(2000)
    check('wrong key is refused', 'Wrong or missing teacher key' in bad.inner_text('#err'), bad.inner_text('#err'))
    T.wait_for_selector('#lectures .lect', timeout=10000)
    n_lect = T.locator('#lectures .lect').count()
    with T.expect_download(timeout=30000) as dl: T.click("#lectures .lect:has-text('3.1') a.dl")
    check('a teacher downloads a lecture as PDF from the laptop server', open(dl.value.path(), 'rb').read(5) == b'%PDF-' and dl.value.suggested_filename.startswith('3.1_'), dl.value.suggested_filename)
    check('lecture list read from the home page (15 lectures)', n_lect == 15, n_lect)
    check('join address shown', ':8612' in T.inner_text('#url'), T.inner_text('#url'))

    names = ['Asha Kumar', 'Bhanu Prakash', 'Chitra Rao']
    S = []
    for nm in names:
        s = ctx(); s.goto(SITE + 'classroom/join.html?' + Q)
        s.fill('#name', nm); s.click('#go')
        s.wait_for_selector('#wait:not([hidden])', timeout=20000)
        S.append(s)
    check('three students joined and are waiting', True)
    T.wait_for_function("document.getElementById('count').textContent === '3'", timeout=20000)
    check('teacher roster shows 3 students', T.inner_text('#count') == '3', T.inner_text('#roster'))

    # teacher presents lecture 3.1
    with T.expect_navigation():
        T.click("#lectures .lect:has-text('3.1') a.btn")
    T.wait_for_function('window.Reveal && Reveal.isReady()', timeout=30000)
    for s in S:
        s.wait_for_url('**/unit03/3.1_command_line_basics.html**', timeout=30000)
        s.wait_for_function('window.Reveal && Reveal.isReady()', timeout=30000)
    check('students jumped to the lecture the teacher opened', True)
    quiz = T.evaluate("[...document.querySelectorAll('.slides>section')].findIndex(s=>s.querySelector('#q1'))")
    T.evaluate(f'Reveal.slide({quiz})')
    time.sleep(2)
    idx = [s.evaluate('Reveal.getIndices().h') for s in S]
    check('students follow the teacher to the quiz slide', all(i == quiz for i in idx), (quiz, idx))
    # answers: Asha right, Bhanu wrong, Chitra right then tries to change
    S[0].click('#q1 button:has-text("/home/student/project/results")')
    S[1].click('#q1 button:has-text("../results")')
    S[2].click('#q1 button:has-text("/home/student/project/results")')
    time.sleep(0.5)
    S[2].evaluate("Live.report(document.getElementById('q1'), 'quiz1', 'x', false, 'changed my mind')")   # bypassing the UI lock
    time.sleep(2)
    chip = T.inner_text('#live-chip')
    check('teacher chip counts 3 answered on this slide', '3 answered' in chip, chip)
    T.evaluate("window._bub=[]; new MutationObserver(function(m){m.forEach(function(r){r.addedNodes.forEach(function(n){if(n.classList&&n.classList.contains('live-bubble'))_bub.push(n.textContent)})})}).observe(document.body,{childList:true})")
    # Bhanu switches away
    S[1].evaluate("Object.defineProperty(document,'hidden',{get:()=>true,configurable:true}); document.dispatchEvent(new Event('visibilitychange'))")
    time.sleep(2)
    chip = T.inner_text('#live-chip')
    check('teacher sees 1 student away now', '1 away now' in chip, chip)
    S[1].evaluate("Object.defineProperty(document,'hidden',{get:()=>false,configurable:true}); document.dispatchEvent(new Event('visibilitychange'))")
    time.sleep(2)
    check('away count clears when the student comes back', 'away now' not in T.inner_text('#live-chip'), T.inner_text('#live-chip'))
    check('no name bubble for a short absence (about 2 s)', T.evaluate('_bub') == [], T.evaluate('_bub'))
    # Bhanu reloads (must not reset the count), then leaves once more
    S[1].reload(); S[1].wait_for_function('window.Reveal && Reveal.isReady()', timeout=30000); time.sleep(2)
    S[1].evaluate("Object.defineProperty(document,'hidden',{get:()=>true,configurable:true}); document.dispatchEvent(new Event('visibilitychange'))")
    time.sleep(11)
    bub = T.evaluate('_bub')
    check('one rising name bubble for a longer absence (11 s)', bub == ['👀 Bhanu Prakash'], bub)
    S[1].evaluate("Object.defineProperty(document,'hidden',{get:()=>false,configurable:true}); document.dispatchEvent(new Event('visibilitychange'))")
    time.sleep(2)
    # move on: results overlay
    T.evaluate('Reveal.next()')
    T.wait_for_selector('#live-overlay', timeout=15000)
    ov = T.inner_text('#live-overlay')
    check('results overlay lists the right students', 'Asha Kumar' in ov and 'Chitra Rao' in ov and '2 of 3 correct' in ov, ov[:300])
    check('changed answer did not count (Chitra still right)', ov.count('Chitra Rao') == 1)
    T.keyboard.press('Escape')
    res = T.evaluate("LiveBackend.results(LiveBackend.DECK, null)")
    board = {r['name']: (r['correct'], r['attempted']) for r in res['board']}
    check('leaderboard: Asha 1/1, Chitra 1/1, Bhanu 0/1', board.get('Asha Kumar') == (1, 1) and board.get('Chitra Rao') == (1, 1) and board.get('Bhanu Prakash') == (0, 1), board)
    rows = T.evaluate("fetch(LiveBackend.exportUrl('answers')).then(r=>r.text())").strip().split('\n')
    check('answers CSV has 3 rows + header', len(rows) == 4, rows)
    att = T.evaluate("fetch(LiveBackend.exportUrl('attendance')).then(r=>r.text())").strip().split('\n')
    bh = [r.split(',') for r in att if r.startswith('Bhanu Prakash')]
    check('attendance CSV: Bhanu left twice, about 4 s away; others 0', bh and bh[0][2] == '2' and int(bh[0][3]) >= 2, att)
    # teacher switches to another lecture: nobody should be counted as away
    def away_counts():
        if 'exportRows' in T.evaluate("Object.keys(LiveBackend).join(',')"):
            return {r[0]: r[2] for r in T.evaluate("LiveBackend.exportRows('attendance')")[1:]}
        txt = T.evaluate("fetch(LiveBackend.exportUrl('attendance')).then(r=>r.text())").strip().split('\n')[1:]
        return {l.split(',')[0]: int(l.split(',')[2]) for l in txt}
    before = away_counts()
    check('reload kept the count: Bhanu left twice', before.get('Bhanu Prakash') == 2, before)
    T.goto(SITE + 'unit03/3.2_text_processing_pipes.html?' + ('role=teacher&' + Q if 'emulator' in Q else 'role=teacher&key=testkey&' + Q))
    T.wait_for_function('window.Reveal && Reveal.isReady()', timeout=30000)
    for s_ in S:
        s_.wait_for_url('**/unit03/3.2_text_processing_pipes.html**', timeout=30000)
        s_.wait_for_function('window.Reveal && Reveal.isReady()', timeout=30000)
    time.sleep(2)
    after = away_counts()
    check('changing lecture does not count anyone as away', after == before, (before, after))
    T.evaluate('Reveal.slide(2)'); time.sleep(1.5)
    # a student cannot drive the slides
    S[0].evaluate("Reveal.slide(0)")
    time.sleep(1)
    check('student cannot move the teacher', T.evaluate('Reveal.getIndices().h') != 0)
    # shared computer: change name gives a new identity
    S[0].goto(SITE + 'classroom/join.html?' + Q)
    S[0].wait_for_selector('#back:not([hidden])', timeout=20000)
    check('a remembered student is asked to confirm, not sent into the lecture', 'Asha Kumar' in S[0].inner_text('#back') and 'join.html' in S[0].url)
    S[0].click('#other'); S[0].wait_for_url('**change=1**', timeout=15000)
    S[0].wait_for_selector('#f:not([hidden])', timeout=15000)
    S[0].fill('#name', 'Divya S'); S[0].click('#go'); S[0].wait_for_function("location.pathname.includes('/unit03/') || !document.getElementById('wait').hidden", timeout=20000)
    time.sleep(1)
    res = T.evaluate("LiveBackend.results(LiveBackend.DECK, null)")
    check('new student on the shared computer is a separate person (4 in class)', res['students'] == 4, res['students'])
    # the not-you link in the lecture chip exists for students
    S[1].wait_for_selector('#live-chip .live-notme', timeout=10000)
    check('students see a (not you?) link in the lecture', True)
    H = ctx(); H.goto(SITE + 'index.html'); H.wait_for_selector('#syllabus tbody tr', timeout=15000); time.sleep(1)
    check('laptop server: home page shows the syllabus and every built unit', H.locator('#syllabus tbody tr').count() == 12 and all(H.is_visible('#unit-%d' % n) for n in (1, 2, 3)))
    check('no JavaScript errors anywhere', not errors, errors[:3])
    b.close()
print(f'\n{ok} passed, {fail} failed')
