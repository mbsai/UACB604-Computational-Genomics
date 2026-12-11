"""Static server for the cloud tests: serves the course folder like GitHub Pages does.

python -m http.server queues only 5 waiting connections, which refuses page loads when several
simulated students open a lecture at once (each lecture is ~25 files). This one queues 128.

    python3 serve_static.py 8611        (run from anywhere; serves the course folder)
"""
import functools, pathlib, sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = pathlib.Path(__file__).resolve().parents[3]   # the course folder (index.html, unit01/, ...)


class Server(ThreadingHTTPServer):
    request_queue_size = 128
    daemon_threads = True


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8611
    print(f'Serving {ROOT} on http://localhost:{port}', flush=True)
    Server(('0.0.0.0', port), functools.partial(Quiet, directory=str(ROOT))).serve_forever()
