"""Make the downloadable PDF of every lecture deck: downloads/<deck>.pdf

Run again after changing a deck (needs Playwright and its Chromium):
    python3 assets/build_pdfs.py            all decks
    python3 assets/build_pdfs.py 1.1 3.2    only these
Uses reveal.js print mode: one page per slide, all step-by-step parts shown, no speaker notes.
"""
import functools, pathlib, sys, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]


class Server(ThreadingHTTPServer):
    request_queue_size = 128
    daemon_threads = True


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


def browser(p):
    try: return p.chromium.launch()
    except Exception:   # Playwright updated without its browser: use the newest one already downloaded
        exe = sorted(pathlib.Path.home().glob('Library/Caches/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell'))[-1]
        return p.chromium.launch(executable_path=str(exe))


srv = Server(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
out = ROOT / 'downloads'; out.mkdir(exist_ok=True)
with sync_playwright() as p:
    b = browser(p)
    for deck in sorted(ROOT.glob('unit[0-9][0-9]/[0-9]*.html')):
        if deck.name.startswith('._') or (sys.argv[1:] and deck.name.split('_')[0] not in sys.argv[1:]): continue
        pg = b.new_page(viewport={'width': 1280, 'height': 760})
        pg.goto(f'http://127.0.0.1:{srv.server_port}/{deck.relative_to(ROOT)}?print-pdf&pdfSeparateFragments=false&pdfMaxPagesPerSlide=1')
        pg.wait_for_function('window.Reveal && Reveal.isReady()', timeout=30000)
        pg.wait_for_function("document.querySelectorAll('.pdf-page').length > 0", timeout=30000)
        pg.wait_for_timeout(2500)          # maths, fonts and charts
        pg.add_style_tag(content='#timer-chip, .controls, .progress { display: none !important; }')
        n = pg.locator('.pdf-page').count()
        pg.pdf(path=str(out / (deck.stem + '.pdf')), prefer_css_page_size=True, print_background=True)
        print(f'{deck.stem}.pdf  {n} slides  {(out / (deck.stem + ".pdf")).stat().st_size / 1e6:.1f} MB', flush=True)
        pg.close()
    b.close()
