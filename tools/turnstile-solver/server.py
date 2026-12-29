#!/usr/bin/env python3
"""Tiny authenticated HTTP wrapper around ProofOfBot cf-solve."""
import hmac
import json
import os
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = os.environ["SOLVER_TOKEN"]
PORT = int(os.environ.get("SOLVER_PORT", "8787"))
BIN = os.environ.get("SOLVER_BIN", "/opt/turnstile-solver/cf-bin/cloudflare-challenge-solver/cf-solve")
CONCURRENCY = int(os.environ.get("SOLVER_CONCURRENCY", "2"))
WAIT_SECONDS = int(os.environ.get("SOLVER_WAIT", "35"))
TIMEOUT_SECONDS = int(os.environ.get("SOLVER_TIMEOUT", "55"))
SLOTS = threading.BoundedSemaphore(CONCURRENCY)

class Handler(BaseHTTPRequestHandler):
    server_version = "mdx-turnstile/1.0"

    def log_message(self, fmt, *args):
        print("%s %s" % (self.address_string(), fmt % args), flush=True)

    def send_json(self, status, payload):
        body = json.dumps(payload, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self.send_json(200, {"status": "ok", "service": "mdx-turnstile", "concurrency": CONCURRENCY})
        else:
            self.send_json(404, {"success": False, "error": "not_found"})

    def do_POST(self):
        if self.path not in ("/solve", "/turnstile"):
            self.send_json(404, {"success": False, "error": "not_found"})
            return
        auth = self.headers.get("Authorization", "")
        if not hmac.compare_digest(auth, "Bearer " + TOKEN):
            self.send_json(401, {"success": False, "error": "unauthorized"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 16384:
                raise ValueError("invalid body length")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError("body must be an object")
            url = data.get("url")
            sitekey = data.get("sitekey")
            action = data.get("action")
            cdata = data.get("cdata", "")
            if not isinstance(url, str) or not url.startswith(("https://", "http://")):
                raise ValueError("invalid url")
            if not isinstance(sitekey, str) or not sitekey:
                raise ValueError("invalid sitekey")
            if not isinstance(action, str) or not action:
                raise ValueError("invalid action")
            if not isinstance(cdata, str):
                raise ValueError("invalid cdata")
        except Exception as exc:
            self.send_json(400, {"success": False, "error": "bad_request", "detail": str(exc)})
            return
        if not SLOTS.acquire(timeout=4):
            self.send_json(429, {"success": False, "error": "busy"})
            return
        started = time.monotonic()
        try:
            args = [BIN, url, "--sitekey", sitekey, "--action", action, "--turnstile", "--wait", str(WAIT_SECONDS)]
            if cdata:
                args += ["--cdata", cdata]
            proc = subprocess.run(args, capture_output=True, text=True, timeout=TIMEOUT_SECONDS)
            stdout = proc.stdout.strip()
            lines = [line.strip() for line in stdout.splitlines() if line.strip()]
            token = lines[-1] if lines else ""
            elapsed = int((time.monotonic() - started) * 1000)
            if proc.returncode != 0 or len(token) < 20 or " " in token:
                self.send_json(422, {"success": False, "error": "solve_failed", "exit": proc.returncode, "elapsed_ms": elapsed, "stderr_tail": proc.stderr.strip()[-800:]})
                return
            print("solved in %d ms (token %d chars)" % (elapsed, len(token)), flush=True)
            self.send_json(200, {"success": True, "token": token, "elapsed_ms": elapsed, "solver": "proofofbot-local"})
        except subprocess.TimeoutExpired:
            self.send_json(504, {"success": False, "error": "solver_timeout", "elapsed_ms": int((time.monotonic() - started) * 1000)})
        except Exception as exc:
            self.send_json(500, {"success": False, "error": "server_error", "detail": str(exc)})
        finally:
            SLOTS.release()

if __name__ == "__main__":
    print("mdx-turnstile listening on 127.0.0.1:%d (concurrency=%d)" % (PORT, CONCURRENCY), flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
