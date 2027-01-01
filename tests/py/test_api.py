"""HTTP API tests against server.py running from a temp copy of the app."""
import json
import sys
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "tests" / "support"))
sys.path.insert(0, str(REPO))

from server_copy import ServerCopy  # noqa: E402
from server import OBJECT_KINDS  # noqa: E402


def call(base, method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(base + path, data=data, method=method,
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw = resp.read()
            ctype = resp.headers.get("Content-Type", "")
            return resp.status, (json.loads(raw) if "json" in ctype else raw.decode())
    except urllib.error.HTTPError as exc:
        with exc:
            raw = exc.read()
        try:
            return exc.code, json.loads(raw or b"{}")
        except ValueError:
            return exc.code, raw.decode(errors="replace")


class FakeLLM(BaseHTTPRequestHandler):
    """OpenAI-style chat endpoint; echoes the last user message back."""
    seen = []

    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        FakeLLM.seen.append({"body": body, "auth": self.headers.get("Authorization")})
        text = "echo: " + body["messages"][-1]["content"]
        if body.get("stream"):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            for piece in (text[:5], text[5:]):
                ev = {"choices": [{"delta": {"content": piece}, "finish_reason": None}]}
                self.wfile.write(f"data: {json.dumps(ev)}\n\n".encode())
            self.wfile.write(b"data: [DONE]\n\n")
        else:
            out = json.dumps({"choices": [{"message": {"content": text}, "finish_reason": "stop"}]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = ServerCopy().__enter__()
        cls.base = cls.srv.base

    @classmethod
    def tearDownClass(cls):
        cls.srv.__exit__(None, None, None)

    def get(self, path):
        return call(self.base, "GET", path)

    def test_health(self):
        status, body = self.get("/api/health")
        self.assertEqual(status, 200)
        self.assertTrue(body["ok"])
        self.assertTrue(body["levels_dir"].startswith(str(self.srv.dir)), "tests must never serve the repo itself")

    def test_list_and_get_every_object(self):
        for kind in OBJECT_KINDS:
            status, listing = self.get(f"/api/objects/{kind}")
            self.assertEqual(status, 200, kind)
            self.assertTrue(listing["items"], f"{kind} is empty")
            for item in listing["items"]:
                with self.subTest(kind=kind, id=item["id"]):
                    status, obj = self.get(f"/api/objects/{kind}/{item['id']}")
                    self.assertEqual(status, 200)
                    self.assertEqual(obj["id"], item["id"])

    def test_every_level_resolves(self):
        _, listing = self.get("/api/objects/levels")
        for item in listing["items"]:
            with self.subTest(level=item["id"]):
                status, spec = self.get(f"/api/levels/{item['id']}/resolved")
                self.assertEqual(status, 200, spec)
                for slot in ("board", "shakeup", "theme", "diveAnim", "endAnim", "logger"):
                    self.assertIsInstance(spec.get(slot), dict, slot)

    def test_static_pages_served(self):
        pages = ["/"] + [f"/{p.name}" for p in sorted((REPO / "static").glob("*.html"))]
        for page in pages:
            with self.subTest(page=page):
                status, html = self.get(page)
                self.assertEqual(status, 200)
                self.assertIn("<html", html.lower())

    def test_object_crud_roundtrip(self):
        path = "/api/objects/themes/zz_test_theme"
        status, _ = call(self.base, "PUT", path, {"colors": {"bg": "#000"}, "materials": {}})
        self.assertEqual(status, 200)
        status, obj = self.get(path)
        self.assertEqual((obj["id"], obj["kind"]), ("zz_test_theme", "theme"))
        status, _ = call(self.base, "PATCH", path, {"colors": {"fg": "#fff"}})
        self.assertEqual(status, 200)
        self.assertEqual(self.get(path)[1]["colors"], {"bg": "#000", "fg": "#fff"})
        self.assertEqual(call(self.base, "DELETE", path)[0], 200)
        self.assertEqual(self.get(path)[0], 404)

    def test_bad_routes(self):
        self.assertEqual(self.get("/api/objects/nope")[0], 400)
        self.assertEqual(call(self.base, "PUT", "/api/objects/themes/bad.id", {})[0], 400)
        self.assertEqual(call(self.base, "PATCH", "/api/objects/themes/missing_x", {})[0], 404)

    def test_mesh_in_use_cannot_be_deleted(self):
        status, body = call(self.base, "DELETE", "/api/meshes/star_80")
        self.assertEqual(status, 409)
        self.assertIn("level_factories/Star__80_", body["usedBy"])
        self.assertEqual(self.get("/api/meshes/star_80")[0], 200)

    def test_mesh_create_reports_check(self):
        tet = {"id": "zz_tet", "format": "polygons",
               "vertices": [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
               "faces": [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]]}
        status, body = call(self.base, "POST", "/api/meshes", tet)
        self.assertEqual(status, 201, body)
        self.assertTrue(body["mesh"]["check"]["ok"], body["mesh"]["check"])
        self.assertEqual(call(self.base, "POST", "/api/meshes", tet)[0], 409)
        _, meta = self.get("/api/meshes/zz_tet")
        self.assertTrue(meta["_meta"]["canDelete"])
        self.assertEqual(call(self.base, "DELETE", "/api/meshes/zz_tet")[0], 200)

    def test_mesh_introspection(self):
        status, info = self.get("/api/ai/mesh/geo_180")
        self.assertEqual(status, 200)
        self.assertEqual((info["faceCount"], info["edgeCount"]), (180, 270))
        status, info = self.get("/api/ai/mesh/geo_180?compact=1")
        self.assertEqual(len(info["faces"]), 12)
        self.assertEqual(self.get("/api/ai/mesh/no_such_mesh")[0], 404)

    def test_telemetry(self):
        _, before = self.get("/api/telemetry/summary")
        rec = {"attempt_id": "zz-run-1", "outcome": "solved", "events": [{"t": 1}]}
        self.assertEqual(call(self.base, "POST", "/api/telemetry", rec)[0], 200)
        _, after = self.get("/api/telemetry/summary")
        self.assertEqual(after["total"], before["total"] + 1)
        self.assertEqual(after["solved"], before["solved"] + 1)
        _, runs = self.get("/api/telemetry/runs")
        self.assertNotIn("events", runs["runs"][-1])
        status, run = self.get("/api/telemetry/run?id=zz-run-1")
        self.assertEqual((status, run["events"]), (200, [{"t": 1}]))
        self.assertEqual(self.get("/api/telemetry/run?id=missing")[0], 404)

    def test_ai_proxy(self):
        fake = ThreadingHTTPServer(("127.0.0.1", 0), FakeLLM)
        threading.Thread(target=fake.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{fake.server_address[1]}/v1/chat/completions"
        try:
            msgs = [{"role": "user", "content": "hi there"}]
            status, body = call(self.base, "POST", "/api/ai/proxy",
                                {"url": url, "apiKey": "k1", "payload": {"messages": msgs}})
            self.assertEqual(status, 200)
            self.assertEqual(body["choices"][0]["message"]["content"], "echo: hi there")
            self.assertEqual(FakeLLM.seen[-1]["auth"], "Bearer k1")

            status, sse = call(self.base, "POST", "/api/ai/proxy",
                               {"url": url, "payload": {"messages": msgs, "stream": True}})
            self.assertEqual(status, 200)
            chunks = [json.loads(line[5:]) for line in sse.splitlines()
                      if line.startswith("data:") and "[DONE]" not in line]
            self.assertEqual("".join(c["choices"][0]["delta"]["content"] for c in chunks), "echo: hi there")
            self.assertIsNone(FakeLLM.seen[-1]["auth"])

            self.assertEqual(call(self.base, "POST", "/api/ai/proxy", {"url": "file:///etc/passwd"})[0], 502)
        finally:
            fake.shutdown()
            fake.server_close()


if __name__ == "__main__":
    unittest.main()
