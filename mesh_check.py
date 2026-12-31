#!/usr/bin/env python3
"""Validate a "polygons" mesh. CLI: python3 mesh_check.py mesh.json  (stdlib only)."""
import json, sys
from collections import Counter

def check(mesh):
    V, F = mesh.get("vertices") or [], mesh.get("faces") or []
    ids, weld = {}, []
    for v in V:  # weld like the app does (1e-4)
        weld.append(ids.setdefault(tuple(round(c * 1e4) for c in v[:3]), len(ids)))
    edges, directed, sides = {}, Counter(), Counter()
    bad = degenerate = 0
    volume = 0.0
    for fi, f in enumerate(F):
        if len(f) < 3 or any(not isinstance(i, int) or not 0 <= i < len(V) for i in f):
            bad += 1
            continue
        w = [weld[i] for i in f]
        if len(set(w)) < len(w):
            degenerate += 1
            continue
        sides[len(f)] += 1
        for a, b in zip(w, w[1:] + w[:1]):
            directed[a, b] += 1
            edges.setdefault(frozenset((a, b)), []).append(fi)
        p = V[f[0]]
        for i, j in zip(f[1:], f[2:]):
            q, r = V[i], V[j]
            volume += (p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0])
                       + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6
    parent = {}
    def find(x):
        while parent.setdefault(x, x) != x:
            parent[x] = x = parent[parent[x]]
        return x
    for fs in edges.values():
        for other in fs[1:]:
            parent[find(other)] = find(fs[0])
    rep = {
        "tiles": sum(sides.values()), "sides": dict(sides), "badFaces": bad, "degenerate": degenerate,
        "openEdges": sum(len(f) == 1 for f in edges.values()),
        "nonManifold": sum(len(f) > 2 for f in edges.values()),
        "windingConflicts": sum(n - 1 for n in directed.values() if n > 1),
        "components": len({find(x) for x in list(parent)}) if parent else min(len(F), 1),
    }
    closed = not (rep["openEdges"] or rep["nonManifold"] or rep["windingConflicts"])
    rep["insideOut"] = closed and volume < 0
    rep["ok"] = bool(rep["tiles"]) and closed and not (bad or degenerate or rep["insideOut"]) and rep["components"] == 1
    return rep

if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as fh:
        report = check(json.load(fh))
    print(json.dumps(report, indent=2))
    sys.exit(0 if report["ok"] else 1)
