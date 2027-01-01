"""Run server.py from a throwaway copy of the app so tests never write into static/levels.

CLI (used by Playwright's webServer):  python3 tests/support/server_copy.py --port 8799
Python tests import ServerCopy and use it as a context manager.
"""
import argparse
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
APP_FILES = ("server.py", "mesh_check.py", "mesh_introspect.py")


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class ServerCopy:
    def __init__(self, port: int | None = None):
        self.port = port or free_port()
        self.base = f"http://127.0.0.1:{self.port}"
        self.dir = None
        self.proc = None

    def __enter__(self):
        self.dir = Path(tempfile.mkdtemp(prefix="net3_test_"))
        for name in APP_FILES:
            shutil.copy2(REPO / name, self.dir / name)
        shutil.copytree(REPO / "static", self.dir / "static")
        self.telemetry_file = self.dir / "telemetry.jsonl"
        self.proc = subprocess.Popen(
            [sys.executable, str(self.dir / "server.py"), "--host", "127.0.0.1",
             "--port", str(self.port), "--data", str(self.telemetry_file)],
            cwd=self.dir, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
        )
        deadline = time.time() + 15
        while time.time() < deadline:
            if self.proc.poll() is not None:
                raise RuntimeError("server exited: " + self.proc.stderr.read().decode(errors="replace"))
            try:
                urllib.request.urlopen(self.base + "/api/health", timeout=1).read()
                return self
            except OSError:
                time.sleep(0.1)
        self.__exit__(None, None, None)
        raise RuntimeError("server did not become healthy")

    def __exit__(self, *exc):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        if self.proc and self.proc.stderr:
            self.proc.stderr.close()
        if self.dir:
            shutil.rmtree(self.dir, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8799)
    args = ap.parse_args()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    with ServerCopy(args.port) as srv:
        print(f"serving copy {srv.dir} on {srv.base}", flush=True)
        try:
            srv.proc.wait()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
