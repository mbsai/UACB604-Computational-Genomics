"""Simulated live class against the Firebase emulator: 1 teacher + 3 students in separate browser contexts."""
import json, pathlib, sys, time, urllib.request
from playwright.sync_api import sync_playwright

SITE = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8605/'
Q = 'backend=cloud&emulator=1'
RULES = (pathlib.Path(__file__).resolve().parent.parent / 'database.rules.json').read_text()
exe = sorted(pathlib.Path.home().glob('Library/Caches/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell'))[-1]
ok = fail = 0
def check(name, cond, detail=''):
    global ok, fail
    if cond: ok += 1; print('ok  ', name)
    else: fail += 1; print('FAIL', name, detail)

def put_rules(uid):
    body = '{"rules": {".read": false, ".write": false}}' if uid is None else RULES.replace('ADMIN_UID', uid)   # None = a new project's locked rules
    req = urllib.request.Request('http://127.0.0.1:9000/.settings/rules.json?ns=demo-uacb604', data=body.encode(),
                                 method='PUT', headers={'Authorization': 'Bearer owner'})
    urllib.request.urlopen(req).read()

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=str(exe))
    errors = []
    def ctx():
        c = b.new_context(viewport={'width': 1280, 'height': 760}); pg = c.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        return pg
    urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:9000/.json?ns=demo-uacb604', method='DELETE', headers={'Authorization': 'Bearer owner'})).read()
    put_rules(None)
    T = ctx()
    T.goto(SITE + 'classroom/teacher.html?' + Q)
    T.wait_for_selector('#google', state='visible', timeout=20000)
    check('teacher page asks for Google sign-in', T.is_visible('#google'))
    T.click('#google')
    T.wait_for_selector('#setup:not([hidden])', timeout=20000)
    uid = T.inner_text('#setup code')
    check('unauthorised account is told its UID and shown the setup step', len(uid) > 10, uid)
    put_rules(uid)                       # = teacher pastes the rules into the console
    T.reload(); T.wait_for_selector('#main:not([hidden])', timeout=20000)
    check('admin sees the Teachers panel', T.is_visible('#admin'))
    # --- the course home page: syllabus always, lectures only when switched on, one by one
    H = ctx()
    def home():
        H.goto(SITE + '?' + Q); H.wait_for_selector('#syllabus tbody tr', timeout=15000); time.sleep(1.5)
        units = {n: H.locator('#unit-%d .lect' % n).count() for n in range(1, 13)}
        return {n: k for n, k in units.items() if k}, H.locator('#syllabus tbody tr').count()
    units, rows = home()
    check('home page: 12-unit syllabus, no lectures before any is switched on', rows == 12 and units == {}, (units, rows))
    check('home page still has the join and textbook buttons', H.is_visible('#joinlive') and H.is_visible('a[href*="drive.google.com"]'))
    T.wait_for_selector('#visible [data-key]', state='attached', timeout=15000)
    n_sw = T.locator('#visible [data-key]').count()
    check('admin sees one switch per course lecture (15)', n_sw == 15, n_sw)
    T.check('#visible [data-key="1,2"]'); T.check('#visible [data-key="3,4"]'); time.sleep(1.5)
    units, rows = home()
    check('switching on 1.2 and 3.4 shows exactly those two lectures', units == {1: 1, 3: 1} and '1.2' in H.inner_text('#unit-1') and 'R for genomics' in H.inner_text('#unit-3'), units)
    T.uncheck('#visible [data-key="1,2"]'); T.uncheck('#visible [data-key="3,4"]'); time.sleep(1.5)
    units, rows = home()
    check('switching them off hides them again', units == {}, units)
    T.click('#newsession')
    T.wait_for_function("document.getElementById('classinfo').textContent.includes('Your class is running')", timeout=20000)
    check('signed-in teacher starts a class', True)
    T.wait_for_selector('#lectures .lect', timeout=10000)
    n_lect = T.locator('#lectures .lect').count()
    check('lecture list read from the home page (15 lectures)', n_lect == 15, n_lect)
    check('join address shown', 'classroom/join.html' in T.inner_text('#url'), T.inner_text('#url'))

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
    rows = T.evaluate("LiveBackend.exportRows('answers')")
    check('answers CSV has 3 rows + header', len(rows) == 4, rows)
    att = T.evaluate("LiveBackend.exportRows('attendance')")
    bh = [r for r in att if r[0] == 'Bhanu Prakash']
    check('attendance CSV: Bhanu left twice, about 4 s away; others 0', bh and bh[0][2] == 2 and bh[0][3] >= 2, att)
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
    # ---- a second teacher: request, approval, her own class
    M = ctx(); M.on('dialog', lambda d: d.accept())
    M.goto(SITE + 'classroom/teacher.html?as=meera&' + Q); M.wait_for_selector('#google', state='visible', timeout=20000)
    M.click('#google'); M.wait_for_selector('#pending:not([hidden])', timeout=20000)
    check('a new teacher sees "access requested"', 'Meera' in M.inner_text('#pending'))
    T.goto(SITE + 'classroom/teacher.html?' + Q); T.wait_for_selector('#requests button', timeout=20000)
    check('admin sees the request', 'meera@example.com' in T.inner_text('#requests'))
    T.click('#requests button:has-text("Approve")')
    T.wait_for_function("document.getElementById('teachers').textContent.includes('Meera')", timeout=20000)
    check('admin approves her', True)
    M.reload(); M.wait_for_selector('#main:not([hidden])', timeout=20000)
    check('approved teacher sees the class page, not the admin panel', M.is_hidden('#admin'))
    check('she is told the current class is the admin\'s', 'belongs to' in M.inner_text('#classinfo'), M.inner_text('#classinfo'))
    check('her Present buttons are off until she starts her class', M.locator('#lectures a.off').count() == 15)
    M.click('#newsession')
    M.wait_for_function("document.getElementById('classinfo').textContent.includes('Your class is running')", timeout=20000)
    check('she starts her own class', True)
    with M.expect_navigation():
        M.click("#lectures .lect:has-text('3.1') a.btn")
    M.wait_for_function('window.Reveal && Reveal.isReady()', timeout=30000)
    for s_ in S[1:]:
        s_.wait_for_url('**/unit03/3.1_command_line_basics.html**', timeout=30000)
        s_.wait_for_function('window.Reveal && Reveal.isReady()', timeout=30000)
    check('students moved to her lecture', True)
    quiz = M.evaluate("[...document.querySelectorAll('.slides>section')].findIndex(s=>s.querySelector('#q1'))")
    M.evaluate(f'Reveal.slide({quiz})'); time.sleep(3)
    S[1].click('#q2 button:has-text("39")'); time.sleep(2)
    res = M.evaluate("LiveBackend.results(LiveBackend.DECK, null)")
    check('students were re-joined automatically and answers count in her class', [b['name'] for b in res['board']] == ['Bhanu Prakash'], res)
    mine = M.evaluate("LiveBackend.classes(false).then(l => l.length)")
    check('she sees only her own class in her records', mine == 1, mine)
    # --- she ends her class: students stop following, can browse, and her record shows the end time
    M.goto(SITE + 'classroom/teacher.html?as=meera&' + Q); M.wait_for_selector('#endclass:not([hidden])', timeout=20000)
    M.click('#endclass')
    M.wait_for_function("document.getElementById('classinfo').textContent.includes('No class is running')", timeout=20000)
    check('teacher ends her class: no class is running', True)
    S[1].wait_for_function("document.getElementById('live-chip').textContent.includes('class ended')", timeout=15000)
    check('students see "class ended" and get slide controls back', S[1].evaluate('Reveal.getConfig().keyboard') is True, S[1].inner_text('#live-chip'))
    M.wait_for_selector('#classsel option', state='attached', timeout=15000)
    check('her record shows when the class ended', '–' in M.inner_text('#classsel'), M.inner_text('#classsel'))
    check('End class button is hidden when no class runs', not M.is_visible('#endclass'))
    M.click('#newsession'); M.wait_for_function("document.getElementById('classinfo').textContent.includes('Your class is running')", timeout=20000)
    S[1].wait_for_function("document.getElementById('live-chip').textContent.includes('live') && !document.getElementById('live-chip').textContent.includes('ended')", timeout=20000)
    check('a new class re-joins the students and locks the slides again', S[1].evaluate('Reveal.getConfig().keyboard') is False, S[1].inner_text('#live-chip'))
    # --- she uploads her PowerPoint (saved as PDF), shows it to students and presents it live
    import tempfile
    from matplotlib.backends.backend_pdf import PdfPages
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
    pdf = pathlib.Path(tempfile.mkdtemp()) / 'flye.pdf'
    with PdfPages(pdf) as out:
        for k in range(3):
            f = plt.figure(figsize=(10, 5.6)); f.text(0.5, 0.5, 'Assembly with Flye: slide %d' % (k + 1), ha='center', fontsize=28); out.savefig(f); plt.close(f)
    M.set_input_files('#pdf', str(pdf)); M.fill('#dtitle', 'Assembly with Flye'); M.select_option('#dunit', '6'); M.fill('#dnum', '6.2')
    M.click('#upload')
    M.wait_for_function("document.getElementById('uplmsg').textContent.includes('Uploaded')", timeout=60000)
    check('a teacher uploads a 3-page PDF as slides', True)
    M.wait_for_selector('#visible [data-key^="d-"]', state='attached', timeout=15000)
    check('she sees a switch only for her own slides', M.locator('#visible [data-key]').count() == 1, M.locator('#visible [data-key]').count())
    own = M.locator('#lectures details').first
    check('her slides are in her own folder, listed first and open', 'Meera' in own.inner_text() and 'Assembly with Flye' in own.inner_text() and own.get_attribute('open') is not None, own.inner_text())
    check('she can present, replace and delete her slides', own.locator('[data-rep]').count() == 1 and own.locator('[data-del]').count() == 1 and own.locator('a.btn').count() == 1)
    import fitz
    with M.expect_download(timeout=30000) as dl: own.locator('[data-pdf]').click()
    got = fitz.open(dl.value.path())
    check('she downloads her own slides as PDF before students can see them', len(got) == 3 and dl.value.suggested_filename == '6.2 Assembly with Flye.pdf', (len(got), dl.value.suggested_filename))
    if M.locator("#lectures details[data-folder='course']").get_attribute('open') is None: M.click("#lectures details[data-folder='course'] summary")
    links = M.locator("#lectures details[data-folder='course'] a.dl")
    with M.expect_download(timeout=30000) as dl: links.first.click()
    check('a teacher downloads a course lecture as PDF', links.count() == 15 and dl.value.suggested_filename.startswith('1.1_') and len(fitz.open(dl.value.path())) > 5, (links.count(), dl.value.suggested_filename))
    M.check('#visible [data-key^="d-"]'); time.sleep(1.5)
    units, rows = home()
    check('switched on, her slides show under unit 6 on the home page', units == {6: 1} and 'Assembly with Flye' in H.inner_text('#unit-6'), units)
    with H.expect_download(timeout=30000) as dl: H.click('#unit-6 [data-deck]')
    import fitz
    got = fitz.open(dl.value.path())
    check('students download her slides as a 3-page PDF', len(got) == 3 and dl.value.suggested_filename == '6.2 Assembly with Flye.pdf' and len(got[0].get_images()) == 1, (len(got), dl.value.suggested_filename))
    pdf2 = pdf.with_name('flye_v2.pdf')
    with PdfPages(pdf2) as out:
        for k in range(3):
            f = plt.figure(figsize=(10, 5.6)); f.patch.set_facecolor('#cc2222'); out.savefig(f, facecolor=f.get_facecolor()); plt.close(f)
    before = M.get_attribute('#lectures [data-rep]', 'data-rep')
    with M.expect_file_chooser() as fc: M.click('#lectures [data-rep]')
    fc.value.set_files(str(pdf2))
    M.wait_for_function("document.getElementById('folmsg').textContent.startsWith('Replaced')", timeout=60000); time.sleep(1)
    units, rows = home()
    with H.expect_download(timeout=30000) as dl: H.click('#unit-6 [data-deck]')
    px = fitz.open(dl.value.path())[0].get_pixmap().pixel(5, 5)
    left_old = M.evaluate("id => firebase.database().ref('deckSlides/' + id + '/0').get().then(s => s.exists())", before)
    check('replacing: still one visible lecture, new pages, old images gone', units == {6: 1} and px[0] > 180 and px[1] < 70 and not left_old and M.locator('#lectures [data-del]').count() == 1, (units, px, left_old))
    M.click("#lectures .lect:has-text('Assembly with Flye') a.btn")
    M.wait_for_function('window.Reveal && Reveal.isReady() && document.querySelectorAll(".img-slide img").length >= 1', timeout=30000)
    S[1].wait_for_function("location.pathname.includes('slides/view.html')", timeout=20000)
    S[1].wait_for_function('window.Reveal && Reveal.isReady() && document.querySelectorAll(".img-slide img").length >= 1', timeout=30000)
    check('students move to her uploaded slides and see the images', S[1].locator('.slides > section.img-slide').count() == 3, (S[1].locator('.slides > section.img-slide').count(), S[1].url))
    M.evaluate('Reveal.next()'); M.evaluate('Reveal.next()')
    S[1].wait_for_function('Reveal.getIndices().h === 2', timeout=15000)
    check('students follow her uploaded slides page by page', True)
    T.goto(SITE + 'classroom/teacher.html?' + Q); T.wait_for_selector("#lectures details:has-text('Meera')", state='attached', timeout=20000)
    check('the admin has switches only for the course lectures', T.locator('#visible [data-key]').count() == 15, T.locator('#visible [data-key]').count())
    her = T.locator("#lectures details:has(summary:has-text('Meera'))")
    her.locator('summary').click()
    with T.expect_download(timeout=30000) as dl: her.locator('[data-pdf]').click()
    check('another teacher (here the admin) downloads her slides', len(fitz.open(dl.value.path())) == 3, dl.value.suggested_filename)
    her.locator('summary').click()
    check('the admin sees her folder, closed; can delete but not replace', her.count() == 1 and her.get_attribute('open') is None and her.locator('[data-del]').count() == 1 and her.locator('[data-rep]').count() == 0)
    M.goto(SITE + 'classroom/teacher.html?as=meera&' + Q); M.wait_for_selector('#lectures [data-del]', timeout=20000)
    M.click('#lectures [data-del]'); M.wait_for_function("!document.querySelector('#lectures [data-del]')", timeout=20000)
    units, rows = home()
    check('she deletes her slides: gone from the home page', units == {}, units)
    H.context.close()
    T.goto(SITE + 'classroom/teacher.html?' + Q); T.wait_for_selector('#classsel option', state='attached', timeout=20000)
    T.wait_for_function("document.getElementById('classinfo').textContent.includes('belongs to')", timeout=20000)
    check('the admin may end another teacher\'s class', T.is_visible('#endclass') and 'Meera' in T.inner_text('#endclass'), T.inner_text('#endclass'))
    n_all = T.locator('#classsel option').count()
    check('admin sees every teacher\'s classes', n_all == 3, n_all)
    # admin deletes the selected (newest) class
    T.on('dialog', lambda d: d.accept())
    T.click('#delete'); T.wait_for_function("document.getElementById('datafile').textContent.includes('deleted')", timeout=20000)
    left = T.evaluate("LiveBackend.classes(true).then(l => l.length)")
    check('teacher data can be deleted after class', left == 2, left)
    # --- the admin forgets to end a class; another teacher ends it from her own page
    T.goto(SITE + 'classroom/teacher.html?' + Q); T.wait_for_selector('#lectures .lect', state='attached', timeout=20000); time.sleep(1)
    T.click('#newsession'); T.wait_for_function("document.getElementById('classinfo').textContent.includes('Your class is running')", timeout=20000)
    T.click("#lectures .lect:has-text('1.1') a.btn"); T.wait_for_function("(document.getElementById('live-chip')||{textContent:''}).textContent.includes('joined')", timeout=30000)
    M.wait_for_function("document.getElementById('classinfo').textContent.includes('belongs to Teacher')", timeout=20000)
    check('her open page shows the new class without reloading, with an End button', M.inner_text('#endclass') == "End Teacher's class", M.inner_text('#endclass'))
    M.click('#endclass'); M.wait_for_function("document.getElementById('classinfo').textContent.includes('No class is running')", timeout=20000)
    T.wait_for_function("document.getElementById('live-chip').textContent.includes('was ended')", timeout=20000); time.sleep(1)
    check('the presenter is told the class was ended', 'was ended' in T.inner_text('#live-chip'), T.inner_text('#live-chip'))
    T.goto(SITE + 'classroom/teacher.html?' + Q); T.wait_for_selector('#classsel option', state='attached', timeout=20000); time.sleep(1)
    check('the admin\'s record has an end time', '\u2013' in T.locator('#classsel option').first.inner_text(), T.locator('#classsel option').first.inner_text())
    hrefs = T.evaluate("fetch('../index.html').then(r=>r.text()).then(h=>[...h.matchAll(/'(unit\\d+\\/[^']+)\\.html'/g)].map(m=>m[1].split('/')[1]))")
    codes = [urllib.request.urlopen(SITE + 'downloads/' + h + '.pdf').status for h in hrefs]
    check('every course lecture has its PDF', len(codes) == 15 and set(codes) == {200}, codes)
    check('no JavaScript errors anywhere', not errors, errors[:3])
    b.close()
print(f'\n{ok} passed, {fail} failed')
