// Net3 Thing Runtime — Things = mesh + palette + per-NamedSet material assignments + tile placement.
import * as THREE from './three.js';
// Shared by the game engine (StartPoint markers), Things Studio, and future above-tile props.
// NamedSets are general-purpose; ONLY the "base" set must be coplanar (tile-contact frame).
import { buildTopologyByPreset, registerCustomMesh, MESH_PRESETS } from './topology.js';

export const DEFAULT_MATERIAL = {
  id: 'n3_default', title: 'Fallback Alloy', color: '#7f8ea3', emissive: '#000000',
  emissiveIntensity: 0, roughness: 0.6, metalness: 0.35, opacity: 1, doubleSided: false
};
export const DEFAULT_PLACEMENT = { offset: [0, 0, 0.1], spinDeg: 0, scale: 1, fitFactor: 0.62, scaleMode: 'tile' };
const BASE_PLANE_TOL = 1e-3;

const caches = { things: new Map(), meshes: new Map(), palettes: new Map(), materials: new Map() };
let materialIds = null;

export function invalidateThingCaches(kind = null, id = null) {
  if (!kind) { for (const m of Object.values(caches)) m.clear(); materialIds = null; return; }
  if (caches[kind]) { if (id) caches[kind].delete(id); else caches[kind].clear(); }
  if (kind === 'materials') materialIds = null;
}
window.addEventListener('net3:thing-updated', e => invalidateThingCaches('things', e.detail && e.detail.id));
window.addEventListener('net3:material-updated', () => invalidateThingCaches('materials'));
window.addEventListener('net3:palette-updated', () => invalidateThingCaches('palettes'));
window.addEventListener('net3:mesh-updated', e => invalidateThingCaches('meshes', e.detail && e.detail.id));

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ' -> HTTP ' + r.status);
  return r.json();
}
async function tryJson(url) { try { return await getJson(url); } catch (_) { return null; } }
function deepMerge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k]))
      ? deepMerge(out[k], v) : JSON.parse(JSON.stringify(v));
  }
  return out;
}

export function normalizeThing(t) {
  const p = { ...DEFAULT_PLACEMENT, ...(t.placement || {}) };
  p.offset = Array.isArray(p.offset) && p.offset.length === 3 ? p.offset.map(Number) : [...DEFAULT_PLACEMENT.offset];
  return {
    id: t.id || 'untitled_thing', title: t.title || t.id || 'Untitled Thing',
    meshId: t.meshId || 'ico_20', paletteId: t.paletteId || '',
    assignments: { ...(t.assignments || {}) }, placement: p
  };
}

async function fetchThing(idOrObj) {
  if (typeof idOrObj === 'object' && idOrObj) {
    if (typeof idOrObj.extends === 'string') {
      const base = await fetchThing(idOrObj.extends);
      return normalizeThing(deepMerge(base, idOrObj));
    }
    return normalizeThing(idOrObj);
  }
  const id = String(idOrObj);
  if (!caches.things.has(id)) caches.things.set(id, normalizeThing(await getJson('/api/objects/things/' + encodeURIComponent(id))));
  return caches.things.get(id);
}
async function fetchMeshSpec(meshId) {
  if (!caches.meshes.has(meshId)) {
    const spec = await tryJson('/api/meshes/' + encodeURIComponent(meshId));
    if (spec && spec.format) { registerCustomMesh(spec); caches.meshes.set(meshId, spec); }
    else if (MESH_PRESETS[meshId]) caches.meshes.set(meshId, { id: meshId, format: 'preset', title: MESH_PRESETS[meshId].label });
    else throw new Error('mesh not found: ' + meshId);
  }
  return caches.meshes.get(meshId);
}
async function fetchPalette(pid) {
  if (!pid) return null;
  if (typeof pid === 'object') return pid;
  if (!caches.palettes.has(pid)) caches.palettes.set(pid, await tryJson('/api/objects/palettes/' + encodeURIComponent(pid)));
  return caches.palettes.get(pid);
}
async function fetchMaterial(id) {
  if (!caches.materials.has(id)) caches.materials.set(id, await tryJson('/api/objects/materials/' + encodeURIComponent(id)));
  return caches.materials.get(id);
}
async function getMaterialIndex() {
  if (!materialIds) {
    const d = await tryJson('/api/objects/materials');
    materialIds = new Set(((d && d.items) || []).map(i => i.id));
  }
  return materialIds;
}

export async function resolveThing(idOrObj) {
  const thing = await fetchThing(idOrObj);
  const meshSpec = await fetchMeshSpec(thing.meshId);
  const palette = await fetchPalette(thing.paletteId);
  const ids = new Set([
    ...Object.values(thing.assignments), ...Object.values((palette && palette.slots) || {})
  ].filter(v => typeof v === 'string' && v));
  const idx = await getMaterialIndex();
  for (const ns of Object.keys(meshSpec.namedSets || {})) if (idx.has(ns)) ids.add(ns);
  const materials = {};
  for (const id of ids) { const m = await fetchMaterial(id); if (m) materials[id] = m; }
  return assembleThing({ thing, meshSpec, palette, materials });
}

/** Pure assembly — used by both the fetch resolver and the live Things Studio. */
export function assembleThing({ thing, meshSpec, palette, materials }) {
  const warnings = [];
  const t = normalizeThing(thing);
  const mat = { ...materials };
  const getMat = id => (id === DEFAULT_MATERIAL.id ? DEFAULT_MATERIAL : (mat[id] || null));

  let vertices, faces, setsUsable = true;
  if (meshSpec.format === 'polygons' && Array.isArray(meshSpec.vertices)) {
    // Consume raw spec directly — no re-weld, so NamedSet indices stay canonical.
    vertices = meshSpec.vertices.map(v => new THREE.Vector3(+v[0] || 0, +v[1] || 0, +v[2] || 0));
    faces = (meshSpec.faces || []).map(f => f.slice()).filter(f => f.length >= 3);
  } else {
    const topo = buildTopologyByPreset(meshSpec.id);
    vertices = topo.vertices.map(v => v.clone());
    faces = topo.faces.map(f => f.slice());
    if (meshSpec.format !== 'mesh_edit') setsUsable = false;
  }
  const namedSets = { all: vertices.map((_, i) => i), none: [] };
  if (meshSpec.namedSets && typeof meshSpec.namedSets === 'object') {
    if (setsUsable) {
      for (const [k, arr] of Object.entries(meshSpec.namedSets)) {
        if (k === 'all' || k === 'none' || !Array.isArray(arr)) continue;
        namedSets[k] = arr.filter(i => Number.isInteger(i) && i >= 0 && i < vertices.length);
      }
    } else if (Object.keys(meshSpec.namedSets).some(k => k !== 'all' && k !== 'none')) {
      warnings.push('NamedSets need "polygons" format — ignored for "' + meshSpec.format + '"');
    }
  }

  const pal = palette && typeof palette === 'object'
    ? { id: palette.id || t.paletteId, title: palette.title || palette.id || '', slots: { ...(palette.slots || {}) }, default: palette.default || null }
    : { id: '', title: '', slots: {}, default: null };
  if (t.paletteId && !palette) warnings.push('palette "' + t.paletteId + '" not found — using fallbacks');

  // Resolution chain: explicit assignment -> palette slot (homonym) -> global homonym material -> palette default.
  const resolvedAssignments = {};
  for (const ns of Object.keys(namedSets)) {
    if (ns === 'none') continue;
    const a = t.assignments[ns];
    if (typeof a === 'string' && a) {
      if (getMat(a)) { resolvedAssignments[ns] = { materialId: a, source: 'explicit' }; continue; }
      warnings.push('assignment "' + ns + '" points to missing material "' + a + '"');
    }
    const slot = pal.slots[ns];
    if (typeof slot === 'string' && getMat(slot)) { resolvedAssignments[ns] = { materialId: slot, source: 'palette' }; continue; }
    if (getMat(ns)) { resolvedAssignments[ns] = { materialId: ns, source: 'homonym' }; continue; }
    const d = pal.default && pal.slots[pal.default];
    if (typeof d === 'string' && getMat(d)) { resolvedAssignments[ns] = { materialId: d, source: 'default' }; continue; }
    resolvedAssignments[ns] = { materialId: DEFAULT_MATERIAL.id, source: 'fallback' };
  }

  const setSets = {};
  for (const [k, arr] of Object.entries(namedSets)) setSets[k] = new Set(arr);
  const faceSets = [];
  const faceSetCounts = {};
  for (const k of Object.keys(namedSets)) faceSetCounts[k] = 0;
  for (const fv of faces) {
    const matching = [];
    for (const [k, s] of Object.entries(setSets)) {
      if (k === 'none' || fv.length === 0) continue;
      if (fv.every(vi => s.has(vi))) { matching.push(k); faceSetCounts[k]++; }
    }
    faceSets.push(matching);
  }

  const baseFrame = computeBaseFrame(vertices, namedSets, warnings);
  return { thing: t, meshSpec, palette: pal, materials: mat, vertices, faces, namedSets, resolvedAssignments, faceSets, faceSetCounts, baseFrame, warnings };
}

/** Coplanarity + frame for the "base" NamedSet ONLY. Fallback: origin, +Z up, warning. */
export function computeBaseFrame(vertices, namedSets, warnings = []) {
  const fallback = () => {
    let r = 1e-6;
    for (const v of vertices) r = Math.max(r, v.length());
    return {
      ok: false, centroid: new THREE.Vector3(), normal: new THREE.Vector3(0, 0, 1),
      tangentX: new THREE.Vector3(1, 0, 0), tangentY: new THREE.Vector3(0, 1, 0),
      matrix: new THREE.Matrix4(), radius: r, nodeCount: 0, maxDev: 0
    };
  };
  const list = (namedSets.base || []).filter(i => Number.isInteger(i) && i >= 0 && i < vertices.length);
  if (list.length < 3) { warnings.push('no "base" NamedSet (3+ nodes) — using origin as base'); return fallback(); }
  const pts = list.map(i => vertices[i]);
  const C = new THREE.Vector3();
  for (const p of pts) C.add(p);
  C.divideScalar(pts.length);
  let N = null;
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), cr = new THREE.Vector3();
  for (let i = 0; i < pts.length && !N; i++)
    for (let j = i + 1; j < pts.length && !N; j++) {
      e1.subVectors(pts[j], pts[i]);
      if (e1.lengthSq() < 1e-10) continue;
      for (let k = j + 1; k < pts.length; k++) {
        e2.subVectors(pts[k], pts[i]);
        cr.crossVectors(e1, e2);
        if (cr.lengthSq() > 1e-10) { N = cr.clone().normalize(); break; }
      }
    }
  if (!N) { warnings.push('"base" nodes are collinear — using origin as base'); return fallback(); }
  const d = new THREE.Vector3();
  let maxDev = 0;
  for (const p of pts) { d.subVectors(p, C); maxDev = Math.max(maxDev, Math.abs(d.dot(N))); }
  if (maxDev > BASE_PLANE_TOL) {
    warnings.push('"base" is not coplanar (max dev ' + maxDev.toFixed(4) + ') — using origin as base');
    return fallback();
  }
  // Orient normal so the mesh body sits on the positive side (base = bottom).
  const bodyC = new THREE.Vector3();
  for (const v of vertices) bodyC.add(v);
  bodyC.divideScalar(Math.max(1, vertices.length));
  const sign = bodyC.clone().sub(C).dot(N);
  if (sign < -1e-9 || (Math.abs(sign) < 1e-9 && C.dot(N) < 0)) N.negate();
  const minId = Math.min(...list);
  const X = vertices[minId].clone().sub(C);
  X.addScaledVector(N, -X.dot(N));
  if (X.lengthSq() < 1e-10) {
    X.set(1, 0, 0).addScaledVector(N, -N.x);
    if (X.lengthSq() < 1e-10) X.set(0, 1, 0).addScaledVector(N, -N.y);
  }
  X.normalize();
  const Y = new THREE.Vector3().crossVectors(N, X).normalize();
  const m = new THREE.Matrix4().makeBasis(X, Y, N).transpose();
  m.multiply(new THREE.Matrix4().makeTranslation(-C.x, -C.y, -C.z));
  let radius = 1e-6;
  for (const p of pts) radius = Math.max(radius, p.distanceTo(C));
  return { ok: true, centroid: C, normal: N, tangentX: X, tangentY: Y, matrix: m, radius, nodeCount: list.length, maxDev };
}

/** Candidate coplanar NamedSets for the explicit "write as base" action. */
export function findCoplanarSets(vertices, namedSets) {
  const out = [];
  for (const [name, arr] of Object.entries(namedSets || {})) {
    if (name === 'none' || name === 'base' || !Array.isArray(arr) || arr.length < 3) continue;
    const probe = { base: arr };
    const w = [];
    const f = computeBaseFrame(vertices, probe, w);
    if (f.ok) out.push({ name, count: arr.length, maxDev: f.maxDev, nodes: arr.slice() });
  }
  return out.sort((a, b) => a.count - b.count || a.name.localeCompare(b.name));
}

export function makeThingMaterial(def) {
  const d = def || DEFAULT_MATERIAL;
  const opacity = typeof d.opacity === 'number' ? d.opacity : 1;
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(d.color || DEFAULT_MATERIAL.color),
    emissive: new THREE.Color(d.emissive || '#000000'),
    emissiveIntensity: typeof d.emissiveIntensity === 'number' ? d.emissiveIntensity : 0,
    roughness: typeof d.roughness === 'number' ? d.roughness : 0.6,
    metalness: typeof d.metalness === 'number' ? d.metalness : 0.3,
    transparent: opacity < 1, opacity,
    side: d.doubleSided ? THREE.DoubleSide : THREE.FrontSide
  });
}

function triangulateFace(cv, fv) {
  if (fv.length === 3) return [[fv[0], fv[1], fv[2]]];
  // Newell normal + 2D ear clip (concave-safe); fan fallback on degeneracy.
  const n = new THREE.Vector3();
  for (let i = 0; i < fv.length; i++) {
    const a = cv[fv[i]], b = cv[fv[(i + 1) % fv.length]];
    n.x += (a.y - b.y) * (a.z + b.z);
    n.y += (a.z - b.z) * (a.x + b.x);
    n.z += (a.x - b.x) * (a.y + b.y);
  }
  const fan = () => { const t = []; for (let k = 1; k < fv.length - 1; k++) t.push([fv[0], fv[k], fv[k + 1]]); return t; };
  if (n.lengthSq() < 1e-12) return fan();
  n.normalize();
  const c = new THREE.Vector3();
  for (const vi of fv) c.add(cv[vi]);
  c.divideScalar(fv.length);
  const ref = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const tx = new THREE.Vector3().crossVectors(ref, n).normalize();
  const ty = new THREE.Vector3().crossVectors(n, tx).normalize();
  const P = fv.map(vi => { const d = cv[vi].clone().sub(c); return [d.dot(tx), d.dot(ty)]; });
  const cross = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  let area = 0;
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; area += a[0] * b[1] - b[0] * a[1]; }
  const orient = area >= 0 ? 1 : -1;
  const inTri = (p, a, b, q) => cross(a, b, p) >= -1e-7 && cross(b, q, p) >= -1e-7 && cross(q, a, p) >= -1e-7;
  const rem = fv.map((vi, i) => ({ vi, p: P[i] }));
  const tris = [];
  let guard = 0;
  while (rem.length > 3 && guard++ < fv.length * fv.length + 16) {
    let cut = false;
    for (let i = 0; i < rem.length; i++) {
      const m = rem.length;
      const prev = rem[(i + m - 1) % m], cur = rem[i], next = rem[(i + 1) % m];
      if (orient * cross(prev.p, cur.p, next.p) <= 1e-7) continue;
      let blocked = false;
      for (let j = 0; j < m; j++) {
        if (j === i || j === (i + m - 1) % m || j === (i + 1) % m) continue;
        const ok = orient > 0 ? inTri(rem[j].p, prev.p, cur.p, next.p) : inTri(rem[j].p, prev.p, next.p, cur.p);
        if (ok) { blocked = true; break; }
      }
      if (blocked) continue;
      tris.push([prev.vi, cur.vi, next.vi]);
      rem.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) return fan();
  }
  if (rem.length === 3) tris.push([rem[0].vi, rem[1].vi, rem[2].vi]);
  return tris;
}

/**
 * Build canonical-space prototype: merged geometry with material groups (engine marker)
 * plus per-material split geometries (instanced multi-tile previews).
 * Face -> NamedSet: all-vertices-in-set; smallest fully-containing set wins, ties alphabetical.
 */
export function buildThingPrototype(resolved) {
  const B = resolved.baseFrame.matrix;
  const cv = resolved.vertices.map(v => v.clone().applyMatrix4(B));
  const sizes = {};
  for (const [k, arr] of Object.entries(resolved.namedSets)) sizes[k] = arr.length;
  const buckets = new Map();
  let triangleCount = 0;
  for (let f = 0; f < resolved.faces.length; f++) {
    const matching = resolved.faceSets[f].slice().sort((a, b) => (sizes[a] - sizes[b]) || a.localeCompare(b));
    const set = matching[0] || 'all';
    const materialId = (resolved.resolvedAssignments[set] || resolved.resolvedAssignments.all || { materialId: DEFAULT_MATERIAL.id }).materialId;
    if (!buckets.has(materialId)) buckets.set(materialId, { pos: [], triFaces: [] });
    const bk = buckets.get(materialId);
    for (const [a, b, c] of triangulateFace(cv, resolved.faces[f])) {
      const va = cv[a], vb = cv[b], vc = cv[c];
      bk.pos.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z);
      bk.triFaces.push(f);
      triangleCount++;
    }
  }
  if (buckets.size === 0) buckets.set(DEFAULT_MATERIAL.id, { pos: [], triFaces: [] });
  const slots = [];
  const materials = [];
  const merged = [];
  const geometry = new THREE.BufferGeometry();
  let start = 0;
  for (const [materialId, bk] of buckets) {
    const arr = new Float32Array(bk.pos);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    g.computeVertexNormals();
    g.userData.triFaces = bk.triFaces;
    const material = makeThingMaterial(resolved.materials[materialId] || (materialId === DEFAULT_MATERIAL.id ? DEFAULT_MATERIAL : null));
    slots.push({ materialId, geometry: g, material, triFaces: bk.triFaces });
    materials.push(material);
    for (let i = 0; i < arr.length; i++) merged.push(arr[i]);
    geometry.addGroup(start, arr.length / 3, materials.length - 1);
    start += arr.length / 3;
  }
  const mergedArr = new Float32Array(merged);
  geometry.setAttribute('position', new THREE.BufferAttribute(mergedArr, 3));
  geometry.computeVertexNormals();
  return { geometry, materials, slots, triangleCount, slotCount: slots.length };
}

const _basis = new THREE.Matrix4();
const _spin = new THREE.Quaternion();
const _Z = new THREE.Vector3(0, 0, 1);

/** Tile-relative placement with base->tile auto-fit. Spin about base normal only (v1). */
export function computeThingPlacement(tile, placement, baseFrame) {
  const p = { ...DEFAULT_PLACEMENT, ...(placement || {}) };
  const off = Array.isArray(p.offset) ? p.offset : DEFAULT_PLACEMENT.offset;
  const tileR = Math.max(1e-6, tile.radius || 1);
  const unit = p.scaleMode === 'absolute' ? 1 : tileR;
  const fit = p.scaleMode === 'absolute' ? 1 : (tileR * (p.fitFactor ?? 0.62)) / Math.max(1e-6, baseFrame.radius);
  const S = Math.max(1e-6, fit * (p.scale ?? 1));
  _basis.makeBasis(tile.tangentX, tile.tangentY, tile.normal);
  const q = new THREE.Quaternion().setFromRotationMatrix(_basis);
  _spin.setFromAxisAngle(_Z, THREE.MathUtils.degToRad(p.spinDeg || 0));
  q.multiply(_spin);
  const pos = tile.centroid.clone()
    .addScaledVector(tile.tangentX, (off[0] || 0) * unit)
    .addScaledVector(tile.tangentY, (off[1] || 0) * unit)
    .addScaledVector(tile.normal, (off[2] || 0) * unit);
  return { position: pos, quaternion: q, scale: S, unit, tileR };
}

export function thingTileFromTileData(t) {
  let r = 0;
  for (const v of t.verts) r += v.distanceTo(t.centroid);
  r /= Math.max(1, t.verts.length);
  return { centroid: t.centroid, normal: t.normal, tangentX: t.tangentX, tangentY: t.tangentY, radius: r };
}
