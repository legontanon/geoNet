#!/usr/bin/env python3
"""Playable triangle torus with even tile sizes. Run from the repo root: python3 torus_mesh.py --tiles 140"""
import argparse, json, math
from pathlib import Path
from mesh_check import check

def torus(tiles=140, major=2.0, minor=0.85):
    half = tiles // 2                      # triangles = 2 * number of vertices
    M = max(4, 2 * round(math.sqrt(tiles * minor / (2 * major)) / 2))  # rings, even: true inner + outer
    M = min(M, half // 6)
    radius = [major + minor * math.cos(2 * math.pi * i / M) for i in range(M)]
    ideal = [half * x / sum(radius) for x in radius]   # segments follow circumference
    n = [max(6, int(x)) for x in ideal]
    while sum(n) < half:
        n[max(range(M), key=lambda i: ideal[i] - n[i])] += 1
    while sum(n) > half:
        n[max((i for i in range(M) if n[i] > 6), key=lambda i: n[i] - ideal[i])] -= 1
    V, rings = [], []
    for i in range(M):
        v = 2 * math.pi * i / M
        ring = []
        for k in range(n[i]):
            t = (k + 0.5 * (i % 2)) / n[i]             # stagger alternate rings
            u = 2 * math.pi * t
            ring.append((t, len(V)))
            V.append([round(radius[i] * math.cos(u), 5), round(minor * math.sin(v), 5),
                      round(radius[i] * math.sin(u), 5)])
        rings.append(ring)
    F = []
    for i in range(M):
        a, b = rings[i], rings[(i + 1) % M]
        at = lambda r, k: (r[k % len(r)][0] + k // len(r), r[k % len(r)][1])
        p = q = 0
        while p < len(a) or q < len(b):                # zipper the two rings by angle
            if q >= len(b) or (p < len(a) and at(a, p + 1)[0] <= at(b, q + 1)[0]):
                F.append([at(a, p)[1], at(b, q)[1], at(a, p + 1)[1]])
                p += 1
            else:
                F.append([at(a, p)[1], at(b, q)[1], at(b, q + 1)[1]])
                q += 1
    if check({"vertices": V, "faces": F})["insideOut"]:
        F = [f[::-1] for f in F]
    return V, F, n

def quality(V, F):
    angles, edges = [], []
    for f in F:
        for k in range(3):
            o, a, b = V[f[k]], V[f[(k + 1) % 3]], V[f[(k + 2) % 3]]
            u, w = [x - y for x, y in zip(a, o)], [x - y for x, y in zip(b, o)]
            cos = sum(x * y for x, y in zip(u, w)) / math.dist(a, o) / math.dist(b, o)
            angles.append(math.degrees(math.acos(max(-1, min(1, cos)))))
            edges.append(math.dist(a, b))
    return f"min angle {min(angles):.0f} deg, longest/shortest edge {max(edges) / min(edges):.1f}"

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--tiles", type=int, default=140, help="80..200, even")
    ap.add_argument("--major", type=float, default=2.0)
    ap.add_argument("--minor", type=float, default=0.85)
    ap.add_argument("--id")
    a = ap.parse_args()
    if not (80 <= a.tiles <= 200 and a.tiles % 2 == 0 and 0 < a.minor < a.major):
        raise SystemExit("need an even --tiles from 80 to 200 and 0 < --minor < --major")
    V, F, n = torus(a.tiles, a.major, a.minor)
    mid = a.id or f"torus_{len(F)}"
    out = Path("static/levels/meshes") / f"{mid}.json"
    if out.exists():
        raise SystemExit(f"{out} exists; pick another --id")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"id": mid, "title": f"Torus ({len(F)})", "format": "polygons",
                               "vertices": V, "faces": F}), encoding="utf-8")
    r = check({"vertices": V, "faces": F})
    print(out, "ok" if r["ok"] else r, "| ring segments", n, "|", quality(V, F))
