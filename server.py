#!/usr/bin/env python3
"""Local dev server, JSONL telemetry collector, and Net3 Level Object Store + AI API."""

import argparse
import copy
import json
import mimetypes
import queue
import re
import threading
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import urllib.error
import urllib.request
from urllib.parse import parse_qs, urlparse
from mesh_introspect import introspect_mesh

ROOT_DIR = Path(__file__).resolve().parent
STATIC_DIR = ROOT_DIR / "static"
LEVELS_DIR = STATIC_DIR / "levels"
WRITE_LOCK = threading.Lock()
MAX_PAYLOAD_BYTES = 5 * 1024 * 1024

OBJECT_KINDS = {
    "levels": "level",
    "boards": "board",
    "shakeups": "shakeup",
    "themes": "theme",
    "dive_anims": "diveAnim",
    "end_anims": "endAnim",
    "loggers": "logger",
    "meshes": "mesh",
    "level_factories": "levelFactory",
    "materials": "material",
    "palettes": "palette",
    "things": "thing",
}

LEVEL_SLOTS = {
    "board": "boards",
    "shakeup": "shakeups",
    "theme": "themes",
    "diveAnim": "dive_anims",
    "endAnim": "end_anims",
    "logger": "loggers",
}

VALID_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,80}$")

# Thread-safe SSE subscriber registry for live AI preview
SSE_LOCK = threading.Lock()
SSE_CLIENTS: set[queue.Queue] = set()


def broadcast_sse(event_payload: dict) -> int:
    msg = f"data: {json.dumps(event_payload, separators=(',', ':'))}\n\n".encode("utf-8")
    with SSE_LOCK:
        dead = []
        for q in SSE_CLIENTS:
            try:
                q.put_nowait(msg)
            except queue.Full:
                dead.append(q)
        for q in dead:
            SSE_CLIENTS.discard(q)
        return len(SSE_CLIENTS)


def deep_merge(base: dict, patch: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in patch.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


def object_path(kind_plural: str, obj_id: str) -> Path:
    return LEVELS_DIR / kind_plural / f"{obj_id}.json"


def read_object(kind_plural: str, obj_id: str) -> dict | None:
    p = object_path(kind_plural, obj_id)
    if not p.exists():
        return None
    with WRITE_LOCK:
        return json.loads(p.read_text(encoding="utf-8"))



def find_mesh_references(mesh_id: str) -> list[str]:
    """Return all boards, levels, or derived meshes that reference mesh_id."""
    refs: list[str] = []

    # 1. Boards referencing meshId
    boards_dir = LEVELS_DIR / "boards"
    if boards_dir.exists():
        for f in sorted(boards_dir.glob("*.json")):
            try:
                data = json.loads(f.read_text(encoding="utf-8"))
                if data.get("meshId") == mesh_id:
                    refs.append(f"boards/{data.get('id', f.stem)}")
            except Exception:
                pass

    # 2. Levels referencing meshId inline (board.meshId or board.source.baseMesh)
    levels_dir = LEVELS_DIR / "levels"
    if levels_dir.exists():
        for f in sorted(levels_dir.glob("*.json")):
            try:
                data = json.loads(f.read_text(encoding="utf-8"))
                board = data.get("board")
                if isinstance(board, dict):
                    src = board.get("source") if isinstance(board.get("source"), dict) else {}
                    if board.get("meshId") == mesh_id or src.get("baseMesh") == mesh_id:
                        refs.append(f"levels/{data.get('id', f.stem)}")
            except Exception:
                pass

    # 3. Other mesh_edit meshes referencing baseMesh
    meshes_dir = LEVELS_DIR / "meshes"
    if meshes_dir.exists():
        for f in sorted(meshes_dir.glob("*.json")):
            try:
                data = json.loads(f.read_text(encoding="utf-8"))
                other_id = data.get("id", f.stem)
                if other_id != mesh_id and data.get("baseMesh") == mesh_id:
                    refs.append(f"meshes/{other_id}")
            except Exception:
                pass
    # 4. Things referencing meshId
    things_dir = LEVELS_DIR / "things"
    if things_dir.exists():
        for f in sorted(things_dir.glob("*.json")):
            try:
                data = json.loads(f.read_text(encoding="utf-8"))
                if data.get("meshId") == mesh_id:
                    refs.append(f"things/{data.get('id', f.stem)}")
            except Exception:
                pass
    # 5. Level factories: the board mesh or a custom StartPoint marker mesh
    factories_dir = LEVELS_DIR / "level_factories"
    if factories_dir.exists():
        for f in sorted(factories_dir.glob("*.json")):
            try:
                data = json.loads(f.read_text(encoding="utf-8"))
                sp = data.get("startPoint") if isinstance(data.get("startPoint"), dict) else {}
                if mesh_id in (data.get("meshId"), sp.get("markerMeshId")):
                    refs.append(f"level_factories/{data.get('id', f.stem)}")
            except Exception:
                pass
    return refs


def list_meshes_with_usage() -> list[dict]:
    """List all stored custom meshes with format metadata and reference counts."""
    folder = LEVELS_DIR / "meshes"
    out: list[dict] = []
    if not folder.exists():
        return out
    for f in sorted(folder.glob("*.json")):
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
            mid = data.get("id", f.stem)
            used_by = find_mesh_references(mid)
            out.append({
                "id": mid,
                "title": data.get("title", mid),
                "format": data.get("format", "unknown"),
                "style": data.get("style"),
                "baseMesh": data.get("baseMesh"),
                "usedBy": used_by,
                "inUse": len(used_by) > 0,
                "canDelete": len(used_by) == 0,
                "updatedAt": datetime.fromtimestamp(f.stat().st_mtime, tz=timezone.utc).isoformat(),
            })
        except Exception:
            pass
    return out


def write_object(kind_plural: str, obj_id: str, data: dict) -> dict:
    payload = copy.deepcopy(data)
    payload["id"] = obj_id
    payload["kind"] = OBJECT_KINDS[kind_plural]
    p = object_path(kind_plural, obj_id)
    p.parent.mkdir(parents=True, exist_ok=True)
    with WRITE_LOCK:
        p.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return payload


def resolve_slot(kind_plural: str, value, depth: int = 0) -> dict | None:
    if value is None or depth > 6:
        return None
    if isinstance(value, str):
        obj = read_object(kind_plural, value)
        if obj is None:
            raise KeyError(f"Referenced {kind_plural}/{value} not found")
        if isinstance(obj.get("extends"), str):
            base = resolve_slot(kind_plural, obj["extends"], depth + 1)
            merged = deep_merge(base or {}, obj)
            merged.pop("extends", None)
            return merged
        return obj
    if isinstance(value, dict):
        if isinstance(value.get("extends"), str):
            base = resolve_slot(kind_plural, value["extends"], depth + 1)
            merged = deep_merge(base or {}, value)
            merged.pop("extends", None)
            return merged
        return copy.deepcopy(value)
    raise ValueError(f"Invalid slot value for {kind_plural}")


def resolve_level_spec(level_obj: dict) -> dict:
    resolved = {
        "id": level_obj.get("id", "inline_level"),
        "kind": "level",
        "format": "net3_level_v2",
        "title": level_obj.get("title", level_obj.get("id", "Untitled Level")),
    }
    for slot_name, kind_plural in LEVEL_SLOTS.items():
        if slot_name in level_obj and level_obj[slot_name] is not None:
            resolved[slot_name] = resolve_slot(kind_plural, level_obj[slot_name])
    board = resolved.get("board")
    if isinstance(board, dict):
        mid = board.get("meshId")
        if isinstance(mid, str) and not board.get("customMesh"):
            custom_mesh = read_object("meshes", mid)
            if custom_mesh is not None:
                board["customMesh"] = custom_mesh
    if "startPoint" in level_obj and level_obj["startPoint"] is not None:
        resolved["startPoint"] = copy.deepcopy(level_obj["startPoint"])
    if "factoryId" in level_obj and level_obj["factoryId"] is not None:
        resolved["factoryId"] = level_obj["factoryId"]
    return resolved


def build_ai_schema() -> dict:
    return {
        "api_version": "net3_ai_v1",
        "description": "Local AI interface for creating and modifying Net3 levels and their 6 modular objects.",
        "object_kinds": list(OBJECT_KINDS.keys()),
        "mesh_presets": [
            "dodec_12", "ico_20", "pentakis_60", "disdyakis_120",
            "cube_54", "cube_96", "bevel_56", "bevel_98", "bevel_152",
            "geo_80", "geo_180", "geo_320", "torus_144",
            "tet_i_sq", "tet_o_sq", "tet_t_sq", "tet_l_sq", "tet_s_sq", "tet_y_sq",
            "tet_i_bv", "tet_o_bv", "tet_t_bv", "tet_l_bv", "tet_s_bv", "tet_y_bv",
        ],
        "endpoints": {
            "schema": "GET /api/ai/schema",
            "inspect_mesh": "GET /api/ai/mesh/{meshId}?compact=1",
            "list_meshes": "GET /api/meshes",
            "get_mesh": "GET /api/meshes/{id}",
            "create_mesh": "POST /api/meshes",
            "store_mesh": "PUT /api/meshes/{id}",
            "delete_unused_mesh": "DELETE /api/meshes/{id} (409 if referenced)",
            "list_objects": "GET /api/objects/{kind}",
            "get_object": "GET /api/objects/{kind}/{id}",
            "put_object": "PUT /api/objects/{kind}/{id}",
            "patch_object": "PATCH /api/objects/{kind}/{id}",
            "delete_object": "DELETE /api/objects/{kind}/{id}",
            "resolve_level": "GET /api/levels/{id}/resolved",
            "live_preview": "POST /api/ai/preview  (body: {\"levelId\": \"...\"} or {\"spec\": {...}})",
            "sse_stream": "GET /api/events",
        },
        "schemas": {
            "mesh": {
                "formats": ["mesh_edit", "voxels", "polygons", "obj"],
                "mesh_edit_fields": {"baseMesh": "geo_180|...", "edits": [{"op": "displace|flipNormals", "select": {"cap": "pentagon", "nearestTo": [0,0,1], "radius": 1}, "along": "radial|normal|axis", "amount": -0.34, "falloff": "bowl|smooth|linear|flat"}]},
                "voxels_fields": {"voxels": "[x,y,z][]", "style": "beveled|square", "sub": "1..3"},
                "polygons_fields": {"vertices": "[x,y,z][]", "faces": "int[][]"},
                "obj_fields": {"obj": "Wavefront .obj text"},
                "note": "Save to /api/objects/meshes/{id} then reference id as board.meshId!",
            },
            "board": {
                "fields": ["id", "meshId", "source"],
                "source_types": {
                    "seed": {"seed": "hex or string", "targetTier": "Any|Easy|Medium|Hard|Brutal"},
                    "masks": {"solvedMasks": "int[]", "rootFace": "int"},
                    "edges": {"edges": "[u, v][]", "rootFace": "int"},
                },
            },
            "shakeup": {
                "strategies": ["random_away", "bfs_ring", "exact_masks", "none"],
                "fields": ["seed", "scrambleProb", "minRing", "keepRootSolved", "preLockedFaces", "initMasks"],
            },
            "theme": {
                "fields": ["colors", "materials"],
                "color_keys": [
                    "bg", "innerCore", "tileUnpowered", "tilePowered", "tileLocked", "tileHoverTint",
                    "pipeUnpowered", "pipePowered", "pipeLoop", "coreUnpowered", "corePowered",
                    "coreLoop", "lockDot", "serverCore", "serverEmissive", "hexBtnIdle", "hexBtnHover",
                ],
                "material_keys": ["tileRoughness", "pipeRoughness"],
            },
            "diveAnim": {
                "types": ["zoom_spin", "unscramble_reveal", "instant"],
                "fields": ["durationMs", "startZoom", "endZoom", "spinRad", "previewSolvedMs"],
            },
            "endAnim": {
                "types": ["power_wave", "celebrate_orbit", "none"],
                "fields": ["durationMs", "waveSpeedMsPerRing", "orbitSpeed", "zoomOutDelta", "crystalPulseScale", "overlayDelayMs"],
            },
            "logger": {
                "profiles": ["full", "summary_only", "silent"],
                "fields": ["enabled", "endpoint", "profile", "captureEvents", "tags"],
            },
            "material": {
                "fields": ["title", "color", "emissive", "emissiveIntensity", "roughness", "metalness", "opacity", "doubleSided"],
                "note": "General collection. Palettes and thing assignments point to material IDs.",
            },
            "palette": {
                "fields": ["title", "slots", "default"],
                "note": "slots maps slotName -> materialId. default is a slot name.",
            },
            "thing": {
                "fields": ["title", "meshId", "paletteId", "assignments", "placement"],
                "assignments": "namedSet -> materialId. Resolution: explicit -> palette slot (homonym) -> global homonym material -> palette default.",
                "placement": {"offset": "[x,y,z] tile-relative", "spinDeg": "about base normal", "scale": "multiplier", "fitFactor": "base->tile auto-fit", "scaleMode": "tile|absolute"},
                "base": "Mesh namedSet 'base' must be coplanar; it defines the tile-contact frame. Fallback: origin + warning. Only 'base' requires coplanarity.",
                "note": "Reference via level.startPoint.thingId. Editor: /thing_editor.html",
            },
            "level": {
                "slots": ["board", "shakeup", "theme", "diveAnim", "endAnim", "logger"],
                "note": "Each slot accepts a string object ID, an inline object, or {\"extends\": \"<id>\", ...overrides}.",
            },
        },
    }


class GeodesicHandler(SimpleHTTPRequestHandler):
    """Serves static/ assets, telemetry API, and Net3 Level Object Store + SSE API."""

    data_file: Path = ROOT_DIR / "data" / "geodesic_net_telemetry.jsonl"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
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

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > MAX_PAYLOAD_BYTES:
            raise ValueError("invalid_length")
        raw = self.rfile.read(length)
        data = json.loads(raw.decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("Payload must be a JSON object")
        return data

    def _parse_object_route(self, path: str):
        parts = [p for p in path.split("/") if p]
        # /api/objects/<kind> or /api/objects/<kind>/<id>
        if len(parts) in (3, 4) and parts[0] == "api" and parts[1] == "objects":
            kind = parts[2]
            if kind not in OBJECT_KINDS:
                return None, None, "unknown_kind"
            obj_id = parts[3] if len(parts) == 4 else None
            if obj_id is not None and not VALID_ID_RE.match(obj_id):
                return None, None, "invalid_id"
            return kind, obj_id, None
        return None, None, None

    def do_OPTIONS(self):
        self.send_response(HTTPStatus.NO_CONTENT)
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/health":
            self._send_json(HTTPStatus.OK, {"ok": True, "file": str(self.data_file), "levels_dir": str(LEVELS_DIR)})
            return

        # Meshes CRUD: GET /api/meshes and GET /api/meshes/<id>
        if path == "/api/meshes":
            self._send_json(HTTPStatus.OK, {"ok": True, "meshes": list_meshes_with_usage()})
            return

        m_get_mesh = re.match(r"^/api/meshes/([a-zA-Z0-9_-]{1,80})$", path)
        if m_get_mesh:
            mesh_id = m_get_mesh.group(1)
            obj = read_object("meshes", mesh_id)
            if obj is None:
                self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "mesh_not_found"})
                return
            used_by = find_mesh_references(mesh_id)
            payload = dict(obj)
            payload["_meta"] = {
                "usedBy": used_by,
                "inUse": len(used_by) > 0,
                "canDelete": len(used_by) == 0,
            }
            self._send_json(HTTPStatus.OK, payload)
            return

        if path == "/api/ai/schema":
            self._send_json(HTTPStatus.OK, build_ai_schema())
            return

        # Mesh Introspection endpoint: GET /api/ai/mesh/<meshId>[?compact=1]
        m_mesh = re.match(r"^/api/ai/mesh/([a-zA-Z0-9_-]+)$", path)
        if m_mesh:
            mesh_id = m_mesh.group(1)
            qs = parse_qs(parsed.query)
            compact = (qs.get("compact") or ["0"])[0] in ("1", "true", "yes")
            info = introspect_mesh(mesh_id, LEVELS_DIR, compact=compact)
            if info is None:
                self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": f"mesh_not_found: {mesh_id}"})
            else:
                self._send_json(HTTPStatus.OK, info)
            return


        if path == "/api/events":
            self._handle_sse()
            return

        # Resolved level endpoint: GET /api/levels/<id>/resolved
        m_res = re.match(r"^/api/levels/([a-zA-Z0-9_-]+)/resolved$", path)
        if m_res:
            level_id = m_res.group(1)
            obj = read_object("levels", level_id)
            if obj is None:
                self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "level_not_found"})
                return
            try:
                resolved = resolve_level_spec(obj)
                self._send_json(HTTPStatus.OK, resolved)
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            return

        # Object store GET
        kind, obj_id, err = self._parse_object_route(path)
        if err:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": err})
            return
        if kind:
            if obj_id is None:
                folder = LEVELS_DIR / kind
                items = []
                if folder.exists():
                    for f in sorted(folder.glob("*.json")):
                        try:
                            data = json.loads(f.read_text(encoding="utf-8"))
                            items.append({
                                "id": data.get("id", f.stem),
                                "kind": data.get("kind", OBJECT_KINDS[kind]),
                                "title": data.get("title") or data.get("meshId") or data.get("strategy") or data.get("type") or data.get("profile") or f.stem,
                            })
                        except Exception:
                            pass
                self._send_json(HTTPStatus.OK, {"kind": kind, "items": items})
                return
            obj = read_object(kind, obj_id)
            if obj is None:
                self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not_found"})
            else:
                self._send_json(HTTPStatus.OK, obj)
            return

        # Telemetry GET endpoints
        if path == "/api/telemetry/summary":
            solved = abandoned = total = 0
            if self.data_file.exists():
                with WRITE_LOCK, self.data_file.open("r", encoding="utf-8") as f:
                    for line in f:
                        line = line.strip()
                        if not line:
                            continue
                        total += 1
                        try:
                            out = json.loads(line).get("outcome")
                            if out == "solved":
                                solved += 1
                            elif out == "abandoned":
                                abandoned += 1
                        except json.JSONDecodeError:
                            pass
            self._send_json(HTTPStatus.OK, {"total": total, "solved": solved, "abandoned": abandoned})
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
            body = b""
            if self.data_file.exists():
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

    def _handle_sse(self):
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Connection", "keep-alive")
        self.end_headers()

        q: queue.Queue = queue.Queue(maxsize=32)
        with SSE_LOCK:
            SSE_CLIENTS.add(q)
        try:
            self.wfile.write(b": connected\n\n")
            self.wfile.flush()
            while True:
                try:
                    msg = q.get(timeout=20.0)
                    self.wfile.write(msg)
                    self.wfile.flush()
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            with SSE_LOCK:
                SSE_CLIENTS.discard(q)

    def do_POST(self):
        path = urlparse(self.path).path

        if path == "/api/ai/proxy":
            try:
                body = self._read_json_body()
                target_url = str(body.get("url", "")).strip()
                if not (target_url.startswith("http://") or target_url.startswith("https://")):
                    raise ValueError("Model URL must start with http:// or https://")
                payload_obj = body.get("payload", {})
                payload_bytes = json.dumps(payload_obj).encode("utf-8")
                msgs = payload_obj.get("messages") if isinstance(payload_obj, dict) else None
                print(
                    f"[ai/proxy] -> POST {target_url} model={payload_obj.get('model') if isinstance(payload_obj, dict) else '?'} "
                    f"msgs={len(msgs) if isinstance(msgs, list) else '?'} bytes={len(payload_bytes)}",
                    flush=True,
                )
                headers = {"Content-Type": "application/json"}
                api_key = str(body.get("apiKey", "")).strip()
                if api_key:
                    headers["Authorization"] = f"Bearer {api_key}"
                req = urllib.request.Request(target_url, data=payload_bytes, headers=headers, method="POST")
                # timeout = max silence between bytes, not total generation time
                with urllib.request.urlopen(req, timeout=600) as resp:
                    if payload_obj.get("stream"):
                        print(f"[ai/proxy] <- HTTP {resp.status} streaming", flush=True)
                        self.send_response(resp.status)
                        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                        self.send_header("Connection", "close")
                        self.end_headers()
                        self.close_connection = True
                        try:
                            while chunk := resp.read1(4096):
                                self.wfile.write(chunk)
                                self.wfile.flush()
                        except OSError as exc:  # Stop pressed, or upstream stalled
                            print(f"[ai/proxy] stream ended: {exc}", flush=True)
                        return
                    resp_bytes = resp.read()
                    print(
                        f"[ai/proxy] <- HTTP {resp.status} bytes={len(resp_bytes)} "
                        f"preview={resp_bytes[:200].decode('utf-8', errors='replace')!r}",
                        flush=True,
                    )
                    self.send_response(resp.status)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Content-Length", str(len(resp_bytes)))
                    self.end_headers()
                    self.wfile.write(resp_bytes)
            except urllib.error.HTTPError as exc:
                err_body = exc.read().decode("utf-8", errors="replace")
                print(f"[ai/proxy] !! HTTPError {exc.code}: {err_body[:400]}", flush=True)
                self._send_json(exc.code, {"ok": False, "error": f"HTTP {exc.code}: {err_body[:400]}"})
            except Exception as exc:
                print(f"[ai/proxy] !! Exception: {type(exc).__name__}: {exc}", flush=True)
                self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": f"{type(exc).__name__}: {exc}"})
            return

        if path == "/api/meshes":
            try:
                body = self._read_json_body()
                mesh_id = str(body.get("id", "")).strip()
                if not VALID_ID_RE.match(mesh_id):
                    self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid_mesh_id"})
                    return
                overwrite = bool(body.pop("overwrite", False))
                if not overwrite and object_path("meshes", mesh_id).exists():
                    self._send_json(HTTPStatus.CONFLICT, {"ok": False, "error": "mesh_already_exists", "id": mesh_id})
                    return
                saved = write_object("meshes", mesh_id, body)
                self._send_json(HTTPStatus.CREATED, {"ok": True, "mesh": saved})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            return

        if path == "/api/ai/preview":
            try:
                body = self._read_json_body()
                if "levelId" in body:
                    level_id = str(body["levelId"])
                    obj = read_object("levels", level_id)
                    if obj is None:
                        self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "level_not_found"})
                        return
                    resolved = resolve_level_spec(obj)
                elif isinstance(body.get("spec"), dict):
                    resolved = resolve_level_spec(body["spec"])
                else:
                    raise ValueError("Provide levelId or spec")
                clients = broadcast_sse({"type": "preview", "spec": resolved})
                self._send_json(HTTPStatus.OK, {"ok": True, "clients": clients, "levelId": resolved.get("id")})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            return

        if path == "/api/telemetry":
            try:
                record = self._read_json_body()
                record.setdefault("received_at", datetime.now(timezone.utc).isoformat())
                line = json.dumps(record, separators=(",", ":")) + "\n"
                self.data_file.parent.mkdir(parents=True, exist_ok=True)
                with WRITE_LOCK, self.data_file.open("a", encoding="utf-8") as f:
                    f.write(line)
                self._send_json(HTTPStatus.OK, {"ok": True, "bytes": len(line)})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not_found"})

    def do_PUT(self):
        path = urlparse(self.path).path
        m_put_mesh = re.match(r"^/api/meshes/([a-zA-Z0-9_-]{1,80})$", path)
        if m_put_mesh:
            mesh_id = m_put_mesh.group(1)
            try:
                body = self._read_json_body()
                saved = write_object("meshes", mesh_id, body)
                self._send_json(HTTPStatus.OK, {"ok": True, "mesh": saved})
            except Exception as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            return

        kind, obj_id, err = self._parse_object_route(path)
        if err or not kind or not obj_id:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": err or "invalid_route"})
            return
        try:
            body = self._read_json_body()
            saved = write_object(kind, obj_id, body)
            self._send_json(HTTPStatus.OK, {"ok": True, "object": saved})
        except Exception as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})

    def do_PATCH(self):
        path = urlparse(self.path).path
        kind, obj_id, err = self._parse_object_route(path)
        if err or not kind or not obj_id:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": err or "invalid_route"})
            return
        existing = read_object(kind, obj_id)
        if existing is None:
            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not_found"})
            return
        try:
            patch = self._read_json_body()
            merged = deep_merge(existing, patch)
            saved = write_object(kind, obj_id, merged)
            self._send_json(HTTPStatus.OK, {"ok": True, "object": saved})
        except Exception as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})

    def do_DELETE(self):
        path = urlparse(self.path).path
        m_del_mesh = re.match(r"^/api/meshes/([a-zA-Z0-9_-]{1,80})$", path)
        if m_del_mesh:
            mesh_id = m_del_mesh.group(1)
            p = object_path("meshes", mesh_id)
            if not p.exists():
                self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "mesh_not_found"})
                return
            refs = find_mesh_references(mesh_id)
            if refs:
                self._send_json(HTTPStatus.CONFLICT, {"ok": False, "error": "mesh_in_use", "usedBy": refs})
                return
            with WRITE_LOCK:
                p.unlink()
            self._send_json(HTTPStatus.OK, {"ok": True, "deleted": mesh_id})
            return

        kind, obj_id, err = self._parse_object_route(path)
        if err or not kind or not obj_id:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": err or "invalid_route"})
            return
        p = object_path(kind, obj_id)
        if not p.exists():
            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not_found"})
            return
        if kind == "meshes":
            refs = find_mesh_references(obj_id)
            if refs:
                self._send_json(HTTPStatus.CONFLICT, {"ok": False, "error": "mesh_in_use", "usedBy": refs})
                return
        with WRITE_LOCK:
            p.unlink()
        self._send_json(HTTPStatus.OK, {"ok": True, "deleted": f"{kind}/{obj_id}"})


_write_object = write_object


def write_object(kind, obj_id, body):
    if kind == "meshes":
        body = {k: v for k, v in body.items() if k != "check"}
    saved = _write_object(kind, obj_id, body)
    if kind == "meshes" and body.get("format") == "polygons":
        try:
            from mesh_check import check
            report = check(body)
            print(f"[mesh_check] {obj_id}: {report}", flush=True)
            return {**saved, "check": report}
        except Exception as exc:
            print(f"[mesh_check] {obj_id} failed: {exc}", flush=True)
    return saved


_do_get, _log_message = GeodesicHandler.do_GET, GeodesicHandler.log_message


def _get_with_revision(self):
    if self.path.split("?")[0] != "/api/revision":
        return _do_get(self)
    stamp = []
    for p in sorted(LEVELS_DIR.rglob("*.json")):
        try:
            s = p.stat()
            stamp.append((str(p), s.st_mtime_ns, s.st_size))
        except OSError:
            pass
    body = ('{"rev": "%x"}' % (hash(tuple(stamp)) & 0xffffffffffff)).encode()
    self.send_response(200)
    self.send_header("Content-Type", "application/json")
    self.send_header("Content-Length", str(len(body)))
    self.end_headers()
    self.wfile.write(body)


def _quiet_log(self, fmt, *args):
    if "/api/revision" not in str(args[:1]):
        _log_message(self, fmt, *args)


GeodesicHandler.do_GET, GeodesicHandler.log_message = _get_with_revision, _quiet_log


def main():
    parser = argparse.ArgumentParser(description="Net3 server, telemetry collector, and AI level API")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--data", default=str(ROOT_DIR / "data" / "geodesic_net_telemetry.jsonl"))
    args = parser.parse_args()

    mimetypes.add_type("application/javascript", ".js")
    STATIC_DIR.mkdir(parents=True, exist_ok=True)
    LEVELS_DIR.mkdir(parents=True, exist_ok=True)
    GeodesicHandler.data_file = Path(args.data)
    GeodesicHandler.data_file.parent.mkdir(parents=True, exist_ok=True)

    server = ThreadingHTTPServer((args.host, args.port), GeodesicHandler)
    server.daemon_threads = True
    print(f"Net3 running at http://{args.host}:{args.port}")
    print(f"AI Schema -> http://{args.host}:{args.port}/api/ai/schema")
    print(f"Telemetry -> {GeodesicHandler.data_file}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
        server.server_close()


if __name__ == "__main__":
    main()
