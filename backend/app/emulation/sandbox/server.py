"""Sandbox service: runs emulation code on request, one fresh limited interpreter per run.

Deployed as its own container (``sentrix_sandbox``): read-only file system, non-root user, no
capabilities, memory/pid limits, and only an internal network reachable by the backend and the
worker (no internet). Standard library only, so the image carries nothing else.

    POST /run   {"code": "...", "count": 60, "seed": 7, "surface": "web"}
    GET  /health
"""
import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
CHILD = os.path.join(HERE, "child.py")
MAX_BODY = 64_000
WALL_SECONDS = float(os.environ.get("SANDBOX_WALL_SECONDS", "10"))
SLOTS = threading.BoundedSemaphore(int(os.environ.get("SANDBOX_CONCURRENCY", "4")))


def run_child(body: bytes) -> dict:
    try:
        proc = subprocess.run([sys.executable, "-I", CHILD], input=body, capture_output=True,
                              timeout=WALL_SECONDS, env={"PYTHONHASHSEED": "0"}, cwd="/tmp" if os.path.isdir("/tmp") else HERE)
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": f"run exceeded {WALL_SECONDS:.0f} s", "kind": "Timeout"}
    out = proc.stdout.decode("utf-8", "replace").strip()
    if not out:
        reason = "killed (CPU or memory limit)" if proc.returncode and proc.returncode < 0 else "no output"
        return {"ok": False, "error": f"emulation {reason}", "kind": "ResourceLimit",
                "stderr": proc.stderr.decode("utf-8", "replace")[-400:]}
    try:
        return json.loads(out)
    except json.JSONDecodeError:
        return {"ok": False, "error": "emulation produced invalid output", "kind": "ProtocolError"}


class Handler(BaseHTTPRequestHandler):
    server_version = "sentrix-sandbox/1"

    def _send(self, status: int, payload: dict) -> None:
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):  # noqa: N802
        if self.path == "/health":
            self._send(200, {"status": "ok"})
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self):  # noqa: N802
        if self.path != "/run":
            self._send(404, {"error": "not found"})
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            self._send(413, {"ok": False, "error": "request too large", "kind": "BadRequest"})
            return
        body = self.rfile.read(length)
        if not SLOTS.acquire(timeout=WALL_SECONDS):
            self._send(503, {"ok": False, "error": "sandbox busy", "kind": "Busy"})
            return
        try:
            self._send(200, run_child(body))
        finally:
            SLOTS.release()

    def log_message(self, fmt, *args):  # keep container logs short
        sys.stderr.write("sandbox: " + (fmt % args) + "\n")


if __name__ == "__main__":
    port = int(os.environ.get("SANDBOX_PORT", "8090"))
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
