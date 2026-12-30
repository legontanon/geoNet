"""Pure-Python stdlib mesh introspection for Net3's GET /api/ai/mesh/{meshId} API.
Mirrors topology.js presets and custom meshes so local AI agents can inspect
faces, polygon types, centroids, normals, neighbors, and degree-5 pentagon caps.
"""

import json
import math
from pathlib import Path


def _v_add(a, b): return (a[0] + b[0], a[1] + b[1], a[2] + b[2])
def _v_sub(a, b): return (a[0] - b[0], a[1] - b[1], a[2] - b[2])
def _v_scale(a, s): return (a[0] * s, a[1] * s, a[2] * s)
def _v_dot(a, b): return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
def _v_cross(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )
def _v_len(a): return math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])
def _v_norm(a):
    l = _v_len(a)
    return (a[0] / l, a[1] / l, a[2] / l) if l > 1e-12 else (0.0, 0.0, 1.0)


def _ico_base():
    phi = (1.0 + math.sqrt(5.0)) / 2.0
    raw = [
        (-1, phi, 0), (1, phi, 0), (-1, -phi, 0), (1, -phi, 0),
        (0, -1, phi), (0, 1, phi), (0, -1, -phi), (0, 1, -phi),
        (phi, 0, -1), (phi, 0, 1), (-phi, 0, -1), (-phi, 0, 1),
    ]
    verts = [_v_norm(v) for v in raw]
    faces = [
        (0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11),
        (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8),
        (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9),
        (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1),
    ]
    return verts, faces


def _build_geodesic_polys(n: int):
    raw_verts, ico_faces = _ico_base()
    polys = []
    for a, b, c in ico_faces:
        va, vb, vc = raw_verts[a], raw_verts[b], raw_verts[c]
        grid = []
        for i in range(n + 1):
            row = []
            for j in range(n - i + 1):
                k = n - i - j
                p = _v_add(_v_add(_v_scale(va, k / n), _v_scale(vb, i / n)), _v_scale(vc, j / n))
                row.append(_v_norm(p))
            grid.append(row)
        for i in range(n):
            for j in range(n - i):
                polys.append([grid[i][j], grid[i + 1][j], grid[i][j + 1]])
                if i + j < n - 1:
                    polys.append([grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]])
    return polys


def _build_dodecahedron_pentagons():
    ico_verts, ico_faces = _ico_base()
    dodec_verts = [_v_norm(_v_add(_v_add(ico_verts[a], ico_verts[b]), ico_verts[c])) for a, b, c in ico_faces]
    pentagons = []
    for iv in range(12):
        axis = ico_verts[iv]
        ref = (0.0, 1.0, 0.0) if abs(axis[1]) < 0.9 else (1.0, 0.0, 0.0)
        tx = _v_norm(_v_cross(ref, axis))
        ty = _v_norm(_v_cross(axis, tx))
        ring = []
        for f_idx, tri in enumerate(ico_faces):
            if iv in tri:
                p = dodec_verts[f_idx]
                ang = math.atan2(_v_dot(p, ty), _v_dot(p, tx))
                ring.append((ang, p))
        ring.sort(key=lambda x: x[0])
        pentagons.append((axis, [p for _, p in ring]))
    return pentagons


def _build_disdyakis_120_polys():
    phi = (1.0 + math.sqrt(5.0)) / 2.0
    r5 = (3.0 * phi + 1.0) / (phi * phi * math.sqrt(phi + 2.0))
    r3 = (2.0 * phi + 1.0) / (phi * math.sqrt(3.0))
    r2 = (2.0 * phi + 1.0) / (phi * phi)
    max_r = max(r5, r3, r2)
    k5, k3, k2 = r5 / max_r, r3 / max_r, r2 / max_r
    ico_verts, ico_faces = _ico_base()
    polys = []
    for a, b, c in ico_faces:
        va = _v_scale(ico_verts[a], k5)
        vb = _v_scale(ico_verts[b], k5)
        vc = _v_scale(ico_verts[c], k5)
        vcen = _v_scale(_v_norm(_v_add(_v_add(ico_verts[a], ico_verts[b]), ico_verts[c])), k3)
        mab = _v_scale(_v_norm(_v_add(ico_verts[a], ico_verts[b])), k2)
        mbc = _v_scale(_v_norm(_v_add(ico_verts[b], ico_verts[c])), k2)
        mca = _v_scale(_v_norm(_v_add(ico_verts[c], ico_verts[a])), k2)
        polys.extend([
            [va, mab, vcen], [mab, vb, vcen], [vb, mbc, vcen],
            [mbc, vc, vcen], [vc, mca, vcen], [mca, va, vcen],
        ])
    return polys


def _build_quad_cube_polys(segs: int):
    bases = [
        ((0, 0, 1), (1, 0, 0), (0, 1, 0)),
        ((0, 0, -1), (-1, 0, 0), (0, 1, 0)),
        ((1, 0, 0), (0, 0, -1), (0, 1, 0)),
        ((-1, 0, 0), (0, 0, 1), (0, 1, 0)),
        ((0, 1, 0), (1, 0, 0), (0, 0, -1)),
        ((0, -1, 0), (1, 0, 0), (0, 0, 1)),
    ]
    a = segs / 2.0
    polys = []
    for nv, uv, vv in bases:
        def pt(i, j):
            return _v_add(_v_add(_v_scale(nv, a), _v_scale(uv, -a + i)), _v_scale(vv, -a + j))
        for i in range(segs):
            for j in range(segs):
                polys.append([pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)])
    return polys


def _poly_type_name(sides: int) -> str:
    return {3: "triangle", 4: "quad", 5: "pentagon", 6: "hexagon"}.get(sides, f"{sides}-gon")


def _build_topo_summary(mesh_id: str, raw_polys, force_outward: bool = True, weld: float = 1e4):
    # Normalize to unit bounding radius
    xs = [p[0] for poly in raw_polys for p in poly]
    ys = [p[1] for poly in raw_polys for p in poly]
    zs = [p[2] for poly in raw_polys for p in poly]
    cx = (min(xs) + max(xs)) * 0.5
    cy = (min(ys) + max(ys)) * 0.5
    cz = (min(zs) + max(zs)) * 0.5
    center = (cx, cy, cz)
    max_r = max(1e-6, max(_v_len(_v_sub(p, center)) for poly in raw_polys for p in poly))

    verts = []
    vmap = {}

    def get_v(p):
        u = _v_scale(_v_sub(p, center), 1.0 / max_r)
        key = (round(u[0] * weld), round(u[1] * weld), round(u[2] * weld))
        idx = vmap.get(key)
        if idx is None:
            idx = len(verts)
            verts.append(u)
            vmap[key] = idx
        return idx

    faces = []
    for poly in raw_polys:
        idxs = []
        for p in poly:
            vi = get_v(p)
            if not idxs or idxs[-1] != vi:
                idxs.append(vi)
        if len(idxs) > 1 and idxs[-1] == idxs[0]:
            idxs.pop()
        if len(idxs) >= 3:
            if force_outward:
                c = (
                    sum(verts[i][0] for i in idxs) / len(idxs),
                    sum(verts[i][1] for i in idxs) / len(idxs),
                    sum(verts[i][2] for i in idxs) / len(idxs),
                )
                n = _v_cross(_v_sub(verts[idxs[1]], verts[idxs[0]]), _v_sub(verts[idxs[2]], verts[idxs[0]]))
                if _v_dot(n, c) < 0:
                    idxs.reverse()
            faces.append(idxs)

    # Edge adjacency
    edge_map = {}
    neighbors = [[] for _ in range(len(faces))]
    vert_faces = [[] for _ in range(len(verts))]
    for f_id, fv in enumerate(faces):
        k = len(fv)
        for i in range(k):
            u, v = fv[i], fv[(i + 1) % k]
            vert_faces[u].append(f_id)
            ek = (u, v) if u < v else (v, u)
            other = edge_map.get(ek)
            if other is None:
                edge_map[ek] = f_id
            else:
                neighbors[f_id].append(other)
                neighbors[other].append(f_id)

    poly_types = {}
    face_records = []
    for f_id, fv in enumerate(faces):
        k = len(fv)
        tname = _poly_type_name(k)
        poly_types[tname] = poly_types.get(tname, 0) + 1
        c = (
            sum(verts[i][0] for i in fv) / k,
            sum(verts[i][1] for i in fv) / k,
            sum(verts[i][2] for i in fv) / k,
        )
        n = _v_norm(_v_cross(_v_sub(verts[fv[1]], verts[fv[0]]), _v_sub(verts[fv[2]], verts[fv[0]])))
        face_records.append({
            "id": f_id,
            "type": tname,
            "sides": k,
            "centroid": [round(c[0], 4), round(c[1], 4), round(c[2], 4)],
            "normal": [round(n[0], 4), round(n[1], 4), round(n[2], 4)],
            "orientation": "out",
            "neighbors": neighbors[f_id],
        })

    pentagon_caps = []
    hex_caps = 0
    for v_id, inc in enumerate(vert_faces):
        if len(inc) == 5:
            p = verts[v_id]
            pentagon_caps.append({
                "vertexId": v_id,
                "pos": [round(p[0], 4), round(p[1], 4), round(p[2], 4)],
                "faces": inc,
            })
        elif len(inc) == 6:
            hex_caps += 1

    return {
        "meshId": mesh_id,
        "faceCount": len(faces),
        "vertexCount": len(verts),
        "edgeCount": len(edge_map),
        "polygonTypes": poly_types,
        "pentagonCaps": pentagon_caps,
        "hexCapCount": hex_caps,
        "faces": face_records,
    }


def introspect_mesh(mesh_id: str, levels_dir: Path, compact: bool = False) -> dict | None:
    preset_builders = {
        "ico_20": lambda: (_build_geodesic_polys(1), True, 1e5),
        "geo_80": lambda: (_build_geodesic_polys(2), True, 1e5),
        "geo_180": lambda: (_build_geodesic_polys(3), True, 1e5),
        "geo_320": lambda: (_build_geodesic_polys(4), True, 1e5),
        "dodec_12": lambda: ([v for _, v in _build_dodecahedron_pentagons()], True, 1e4),
        "pentakis_60": lambda: (
            [[apex, v[k], v[(k + 1) % 5]] for apex, v in _build_dodecahedron_pentagons() for k in range(5)],
            True,
            1e4,
        ),
        "disdyakis_120": lambda: (_build_disdyakis_120_polys(), True, 1e4),
        "cube_54": lambda: (_build_quad_cube_polys(3), True, 1e4),
        "cube_96": lambda: (_build_quad_cube_polys(4), True, 1e4),
    }

    if mesh_id in preset_builders:
        polys, outward, weld = preset_builders[mesh_id]()
        res = _build_topo_summary(mesh_id, polys, outward, weld)
        if compact:
            res["faces"] = res["faces"][:12]
            res["note"] = "compact=1 returned first 12 faces; omit compact=1 for all faces."
        return res

    # Check custom mesh file in static/levels/meshes/{mesh_id}.json
    mesh_file = levels_dir / "meshes" / f"{mesh_id}.json"
    if mesh_file.exists():
        spec = json.loads(mesh_file.read_text(encoding="utf-8"))
        fmt = spec.get("format")
        if fmt == "mesh_edit" and spec.get("baseMesh"):
            base = introspect_mesh(spec["baseMesh"], levels_dir, compact=compact)
            if base:
                base["meshId"] = mesh_id
                base["baseMesh"] = spec["baseMesh"]
                base["edits"] = spec.get("edits", [])
                return base
        if fmt == "polygons":
            verts = [tuple(v) for v in spec.get("vertices", [])]
            polys = [[verts[i] for i in f] for f in spec.get("faces", []) if len(f) >= 3]
            if polys:
                res = _build_topo_summary(mesh_id, polys, False, 1e4)
                if compact:
                    res["faces"] = res["faces"][:12]
                return res
        return {
            "meshId": mesh_id,
            "format": fmt,
            "title": spec.get("title", mesh_id),
            "spec": spec,
            "note": "Use browser inspect_mesh action for full voxel/OBJ tessellation introspection.",
        }

    return None
