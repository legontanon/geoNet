#!/usr/bin/env python3
"""Generate a watertight Pac-Man ghost. Run from the repo root: python3 ghost_mesh.py --tiles 180"""
import argparse, json, math
from pathlib import Path
from mesh_check import check

def ghost(tiles=180, eye=0.2):
    # tiles = S segments * (R quad bands + 2 triangle fans)
    S, R = min(((s, r) for s in range(12, 25, 3) for r in range(4, 16)),
               key=lambda p: (abs(p[0] * (p[1] + 2) - tiles), abs(p[0] - 18)))
    V, F = [[0, 1.6, 0]], []
    dome = R // 2
    for k in range(R + 1):
        for j in range(S):
            a = 2 * math.pi * j / S
            if k < dome:
                t = (k + 1) / (dome + 1) * math.pi / 2
                rad, y = math.sin(t), 0.6 + math.cos(t)
            else:
                rad, y = 1.0, 0.6 - 1.6 * (k - dome) / (R - dome)
            if k == R:
                y += 0.22 * math.cos(2 * math.pi * j / 3)  # scalloped hem
            if k in (dome - 1, dome) and j in (1, S - 1):
                rad *= 1 - eye                             # eye sockets, facing +z
            V.append([round(rad * math.sin(a), 5), round(y, 5), round(rad * math.cos(a), 5)])
    V.append([0, -0.55, 0])
    ring = lambda k, j: 1 + k * S + j % S
    for j in range(S):
        F.append([0, ring(0, j), ring(0, j + 1)])
        for k in range(R):
            F.append([ring(k, j), ring(k + 1, j), ring(k + 1, j + 1), ring(k, j + 1)])
        F.append([len(V) - 1, ring(R, j + 1), ring(R, j)])
    return V, F

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--tiles", type=int, default=180)
    ap.add_argument("--eye", type=float, default=0.2, help="eye socket depth, 0..0.5")
    ap.add_argument("--id", default="ghost")
    a = ap.parse_args()
    V, F = ghost(a.tiles, a.eye)
    mesh = {"id": a.id, "title": f"Ghost ({len(F)})", "format": "polygons", "vertices": V, "faces": F}
    out = Path("static/levels/meshes") / f"{a.id}.json"
    if out.exists():
        raise SystemExit(f"{out} exists; pick another --id")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(mesh), encoding="utf-8")
    print(out, check(mesh))
