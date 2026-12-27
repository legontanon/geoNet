#!/usr/bin/env python3
"""Local dev server and JSONL telemetry collector for Geodesic Net."""

import argparse
import json
import mimetypes
import threading
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT_DIR = Path(__file__).resolve().parent
STATIC_DIR = ROOT_DIR / "static"
WRITE_LOCK = threading.Lock()
MAX_PAYLOAD_BYTES = 5 * 1024 * 1024


class GeodesicHandler(SimpleHTTPRequestHandler):
    """Serves static/ assets and handles /api/telemetry endpoints."""

    data_file: Path = ROOT_DIR / "data" / "geodesic_net_telemetry.jsonl"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def guess_type(self, path):
        if str(path).endswith(".js"):
            return "application/javascript; charset=utf-8"
        return super().guess_type(path)

    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/health":
            self._send_json(HTTPStatus.OK, {"ok": True, "file": str(self.data_file)})
            return

        if path == "/api/telemetry/summary":
            solved = 0
            abandoned = 0
            total = 0
            if self.data_file.exists():
                with WRITE_LOCK, self.data_file.open("r", encoding="utf-8") as f:
                    for line in f:
                        line = line.strip()
                        if not line:
                            continue
                        total += 1
                        try:
                            outcome = json.loads(line).get("outcome")
                            if outcome == "solved":
                                solved += 1
                            elif outcome == "abandoned":
                                abandoned += 1
                        except json.JSONDecodeError:
                            pass
            self._send_json(
                HTTPStatus.OK,
                {"total": total, "solved": solved, "abandoned": abandoned},
            )
            return

        if path == "/api/telemetry/runs":
            runs = []
            if self.data_file.exists():
                with WRITE_LOCK, self.data_file.open("r", encoding="utf-8") as f:
                    for idx, line in enumerate(f):
                        line = line.strip()
                        if not line:
                            continue
                        try:
                            rec = json.loads(line)
                            rec.pop("events", None)
                            rec.pop("unlock_events", None)
                            rec["_idx"] = idx
                            runs.append(rec)
                        except json.JSONDecodeError:
                            pass
            self._send_json(HTTPStatus.OK, {"runs": runs})
            return

        if path == "/api/telemetry/run":
            qs = parse_qs(parsed.query)
            target_id = (qs.get("id") or [None])[0]
            if not target_id:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "missing_id"})
                return
            found = None
            if self.data_file.exists():
                with WRITE_LOCK, self.data_file.open("r", encoding="utf-8") as f:
                    for line in f:
                        line = line.strip()
                        if not line:
                            continue
                        try:
                            rec = json.loads(line)
                            if rec.get("attempt_id") == target_id:
                                found = rec
                                break
                        except json.JSONDecodeError:
                            pass
            if found is None:
                self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not_found"})
            else:
                self._send_json(HTTPStatus.OK, found)
            return

        if path == "/api/telemetry/download":
            if not self.data_file.exists():
                body = b""
            else:
                with WRITE_LOCK:
                    body = self.data_file.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
            self.send_header("Content-Disposition", f'attachment; filename="{self.data_file.name}"')
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        super().do_GET()

    def do_POST(self):
        if self.path != "/api/telemetry":
            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not_found"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_PAYLOAD_BYTES:
                self._send_json(
                    HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid_length"}
                )
                return

            raw = self.rfile.read(length)
            record = json.loads(raw.decode("utf-8"))
            if not isinstance(record, dict):
                raise ValueError("Payload must be a JSON object")

            record.setdefault("received_at", datetime.now(timezone.utc).isoformat())
            line = json.dumps(record, separators=(",", ":")) + "\n"

            self.data_file.parent.mkdir(parents=True, exist_ok=True)
            with WRITE_LOCK, self.data_file.open("a", encoding="utf-8") as f:
                f.write(line)

            self._send_json(HTTPStatus.OK, {"ok": True, "bytes": len(line)})
        except Exception as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})


def main():
    parser = argparse.ArgumentParser(
        description="Geodesic Net local server and JSONL telemetry collector"
    )
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument(
        "--data",
        default=str(ROOT_DIR / "data" / "geodesic_net_telemetry.jsonl"),
    )
    args = parser.parse_args()

    mimetypes.add_type("application/javascript", ".js")
    STATIC_DIR.mkdir(parents=True, exist_ok=True)
    GeodesicHandler.data_file = Path(args.data)
    GeodesicHandler.data_file.parent.mkdir(parents=True, exist_ok=True)

    server = ThreadingHTTPServer((args.host, args.port), GeodesicHandler)
    print(f"Geodesic Net running at http://{args.host}:{args.port}")
    print(f"Telemetry JSONL -> {GeodesicHandler.data_file}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
        server.server_close()


if __name__ == "__main__":
    main()
