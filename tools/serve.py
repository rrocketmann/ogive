#!/usr/bin/env python3
"""Static files plus a headless OpenRocket flight.

    python3 tools/serve.py

The page is served from the project root. POST /api/openrocket with the raw
.ork bytes runs the installed OpenRocket 24.12 jar. Cross-origin isolation
headers are set so the Gaussian splat viewer can use shared memory.
"""
import json
import os
import subprocess
import tempfile
from urllib.parse import parse_qs, urlparse

from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JAVA = "/Applications/OpenRocket.app/Contents/Resources/jre.bundle/Contents/Home/bin/java"
JAR = "/Applications/OpenRocket.app/Contents/Resources/app/jar/OpenRocket-24.12.jar"
CP = os.path.join(ROOT, "tools") + os.pathsep + JAR


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/openrocket":
            body = json.dumps({
                "ok": True,
                "engine": "openrocket",
                "version": "24.12",
                "java": os.path.exists(JAVA),
            }).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        return super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path != "/api/openrocket":
            self.send_error(404)
            return
        n = int(self.headers.get("Content-Length", "0") or "0")
        if n <= 0 or n > 80_000_000:
            self._json(400, {"error": "Expected an .ork body."})
            return
        data = self.rfile.read(n)
        q = parse_qs(parsed.query)
        def one(name, default="-"):
            vals = q.get(name)
            if not vals or vals[0] == "":
                return default
            return vals[0]
        sim = one("sim", "0")
        wind = one("wind")
        rod = one("rod")
        angle = one("angle")
        config = one("config")
        fd, path = tempfile.mkstemp(suffix=".ork")
        try:
            os.write(fd, data)
            os.close(fd)
            fd = None
            proc = subprocess.run(
                [JAVA, "-Djava.awt.headless=true", "-cp", CP, "OrkSim",
                 path, sim, wind, rod, angle, config],
                capture_output=True, text=True, timeout=180,
            )
        except subprocess.TimeoutExpired:
            self._json(504, {"error": "OpenRocket timed out."})
            return
        finally:
            if fd is not None:
                os.close(fd)
            try:
                os.remove(path)
            except OSError:
                pass
        text = (proc.stdout or "").strip().splitlines()
        line = text[-1] if text else ""
        if proc.returncode != 0 or not line.startswith("{"):
            err = line or (proc.stderr or "OpenRocket failed")[-500:]
            self._json(500, {"error": err})
            return
        try:
            payload = json.loads(line)
        except json.JSONDecodeError:
            self._json(500, {"error": "OpenRocket returned malformed JSON."})
            return
        if payload.get("error"):
            self._json(500, payload)
            return
        raw = line.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _json(self, code, obj):
        raw = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def main():
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print("Ogive http://127.0.0.1:%d" % port, flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
