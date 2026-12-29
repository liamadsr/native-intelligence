"""Tests for the static files that web's containers share with the proxy:
python3 -m unittest discover -s deploy/app/tests

While deploy.sh swaps web, two containers answer and each has only its own build's
files: a page from one that asked the other for its stylesheet got a 404 and stayed
without styling (2026-12-28). These check:

  - keep-static.mjs (needs node): what it adds, keeps and deletes;
  - proxy/Caddyfile through Caddy itself (its binary, or the stack's image under
    Docker), in front of a made-up web that has no such file;
  - that the pieces agree on the folders.

No root, and no network but this machine's.
"""
import http.server
import os
import re
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEEP = os.path.join(HERE, "keep-static.mjs")
DAY = 24 * 60 * 60


def read(*path):
    with open(os.path.join(HERE, *path)) as f:
        return f.read()


def write(folder, name, text, age_days=0):
    path = os.path.join(folder, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write(text)
    then = time.time() - age_days * DAY
    os.utime(path, (then, then))
    return path


def tree(folder):
    return sorted(os.path.relpath(os.path.join(at, f), folder) for at, _, names in os.walk(folder) for f in names)


@unittest.skipUnless(shutil.which("node"), "needs node")
class KeepStatic(unittest.TestCase):
    def setUp(self):
        self.build = tempfile.mkdtemp()
        self.shared = os.path.join(tempfile.mkdtemp(), "_next", "static")
        self.addCleanup(shutil.rmtree, self.build)
        self.addCleanup(shutil.rmtree, os.path.dirname(os.path.dirname(self.shared)))

    def keep(self):
        return subprocess.run(["node", KEEP, self.build, self.shared], capture_output=True, text=True)

    def test_a_new_build_is_added_beside_the_one_before(self):
        write(self.build, "chunks/old.css", "old")
        self.assertEqual(self.keep().returncode, 0)
        os.remove(os.path.join(self.build, "chunks/old.css"))
        write(self.build, "chunks/new.css", "new")
        done = self.keep()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(tree(self.shared), ["chunks/new.css", "chunks/old.css"])

    def test_a_file_already_there_counts_as_new_again_and_a_cut_off_one_is_replaced(self):
        write(self.build, "a.js", "whole")
        write(self.build, "b.js", "whole")
        kept = write(self.shared, "a.js", "whole", age_days=13)
        cut = write(self.shared, "b.js", "wh")
        self.assertEqual(self.keep().returncode, 0)
        self.assertLess(time.time() - os.stat(kept).st_mtime, 60)
        with open(cut) as f:
            self.assertEqual(f.read(), "whole")
        self.assertEqual(tree(self.shared), ["a.js", "b.js"])

    def test_files_no_container_has_brought_for_two_weeks_go(self):
        write(self.build, "now.js", "now")
        write(self.shared, "recent.js", "x", age_days=13)
        write(self.shared, "ancient.js", "x", age_days=15)
        self.assertEqual(self.keep().returncode, 0)
        self.assertEqual(tree(self.shared), ["now.js", "recent.js"])

    def test_a_missing_build_is_an_error(self):
        shutil.rmtree(self.build)
        self.assertNotEqual(self.keep().returncode, 0)
        os.mkdir(self.build)


def docker_runs():
    if not shutil.which("docker"):
        return False
    try:
        return subprocess.run(["docker", "info"], capture_output=True, timeout=20).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


CADDY_IMAGE = re.search(r"image: (caddy:\S+)", read("compose.yaml")).group(1)
HAS_CADDY = bool(shutil.which("caddy"))


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Web(http.server.BaseHTTPRequestHandler):
    """The container that was asked: it has its own build's file and no other."""

    def do_GET(self):
        mine = self.path == "/_next/static/mine.css"
        self.send_response(200 if mine else 404)
        self.send_header("Content-Type", "text/css" if mine else "text/plain")
        self.send_header("X-From-Web", "yes")
        body = b"mine" if mine else b"web's own 404"
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


@unittest.skipUnless(HAS_CADDY or docker_runs(), "needs caddy on the PATH or a running Docker")
class TheProxy(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.mkdtemp()
        os.chmod(cls.folder, 0o755)
        cls.web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Web)
        threading.Thread(target=cls.web.serve_forever, daemon=True).start()
        cls.port = free_port()
        kept = os.path.join(cls.folder, "kept")
        write(kept, "_next/static/earlier.css", "earlier")
        write(kept, "secret.txt", "outside the static files")
        # The file itself, with this machine's addresses in place of the stack's.
        caddyfile = read("proxy", "Caddyfile")
        for was, now in (
            ("dynamic a web 3000 {\n\t\t\trefresh 1s\n\t\t}", "to 127.0.0.1:%d" % cls.web.server_port),
            ("dynamic a {args[0]} 3000 {\n\t\t\trefresh 1s\n\t\t}", "to 127.0.0.1:%d" % cls.web.server_port),
            ("root * /srv/next-static", "root * " + kept),
            ("http://:8080", "http://127.0.0.1:%d" % cls.port),
            ("http://:8081", "http://127.0.0.1:%d" % free_port()),
        ):
            assert caddyfile.count(was) == 1, was
            caddyfile = caddyfile.replace(was, now)
        config = write(cls.folder, "Caddyfile", caddyfile)
        command = ["caddy", "run", "--config", config]
        cls.name = "ni-test-static-%d" % os.getpid()
        if not HAS_CADDY:
            command = ["docker", "run", "--rm", "--name", cls.name, "--network", "host",
                       "-v", "%s:%s:ro" % (cls.folder, cls.folder), CADDY_IMAGE] + command
        cls.log = open(os.path.join(cls.folder, "log"), "w")
        cls.caddy = subprocess.Popen(command, stdout=cls.log, stderr=cls.log, env=dict(os.environ, HOME=cls.folder))
        for _ in range(600):
            try:
                if cls.get("/healthz")[0] == 200:
                    return
            except OSError:
                time.sleep(0.1)
        cls.tearDownClass()
        raise AssertionError("Caddy did not start")

    @classmethod
    def tearDownClass(cls):
        if not HAS_CADDY:
            subprocess.run(["docker", "rm", "-f", cls.name], capture_output=True)
        cls.caddy.terminate()
        cls.caddy.wait(20)
        cls.log.close()
        cls.web.shutdown()
        cls.web.server_close()
        shutil.rmtree(cls.folder, ignore_errors=True)

    @classmethod
    def get(cls, path):
        try:
            with urllib.request.urlopen("http://127.0.0.1:%d%s" % (cls.port, path), timeout=10) as r:
                return r.status, r.headers, r.read().decode()
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read().decode()

    def test_a_file_web_has_is_webs_answer_unchanged(self):
        status, headers, body = self.get("/_next/static/mine.css")
        self.assertEqual((status, body, headers["X-From-Web"]), (200, "mine", "yes"))

    def test_a_file_only_another_build_has_comes_from_the_shared_folder(self):
        status, headers, body = self.get("/_next/static/earlier.css")
        self.assertEqual((status, body), (200, "earlier"))
        self.assertIn("text/css", headers["Content-Type"])
        self.assertIn("immutable", headers["Cache-Control"])
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")

    def test_a_file_nobody_has_is_a_404_that_is_not_kept(self):
        for path in ("/_next/static/none.css", "/_next/static/", "/_next/static/../../secret.txt", "/_next/static/%2e%2e/%2e%2e/secret.txt"):
            status, headers, body = self.get(path)
            self.assertEqual(status, 404, path)
            self.assertNotIn("outside", body)
        self.assertEqual(self.get("/_next/static/none.css")[1]["Cache-Control"], "no-store")

    def test_a_404_anywhere_else_is_webs_own(self):
        self.assertEqual(self.get("/secret.txt")[::2], (404, "web's own 404"))


class ThePiecesAgree(unittest.TestCase):
    def test_on_the_folders(self):
        to = re.search(r"to = '([^']+)'", read("keep-static.mjs")).group(1)
        self.assertEqual(to, "/app/next-static/_next/static")
        self.assertIn("install -d -o node -g node /app/next-static\n", read("Dockerfile"))
        self.assertIn("root * /srv/next-static\n", read("proxy", "Caddyfile"))
        for compose in (read("compose.yaml"), read("smoke", "compose.yaml")):
            self.assertIn("- next-static:/app/next-static\n", compose)
            self.assertIn("- next-static:/srv/next-static:ro\n", compose)

    def test_web_keeps_its_files_before_it_listens(self):
        entrypoint = read("entrypoint.sh")
        self.assertLess(entrypoint.index('node "$DEPLOY/keep-static.mjs"'), entrypoint.index("next start --hostname"))


if __name__ == "__main__":
    unittest.main()
