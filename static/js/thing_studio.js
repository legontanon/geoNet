// Net3 Things Studio — standalone editor for Things (mesh + palette + assignments + placement).
import * as THREE from './three.js';
import { LEGACY_LIGHT_SCALE as LS, applyLegacyOutput } from './three.js';
// Left: mesh & NamedSets & base frame. Right: palette, assignments, material lab.
// Center: live tile-fan stage. Bottom: permanently visible placement & stage controls.
import { MESH_PRESETS, registerCustomMesh } from './topology.js';
import {
  DEFAULT_MATERIAL, DEFAULT_PLACEMENT, normalizeThing, assembleThing,
  buildThingPrototype, computeThingPlacement, findCoplanarSets, invalidateThingCaches
} from './thing_runtime.js';
import { mountAiChat } from './ai_chat.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clone = o => JSON.parse(JSON.stringify(o));
const sanitizeId = s => String(s || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}
async function api(url, method = 'GET', body = null) {
  const r = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) throw new Error(d.error || ('HTTP ' + r.status));
  return d;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const doc = {
  id: 'untitled_thing', title: 'Untitled Thing',
  meshId: 'beacon_crystal', paletteId: 'imperial_marker',
  assignments: {}, placement: clone(DEFAULT_PLACEMENT),
  isSavedOnServer: false, dirty: true
};
const stage = { sides: 3, bendDeg: 18, key: 1.0, repeat: false, indicator: true, gizmo: true, grid: true, wire: false, fx: true, orbit: true };
const lib = { materials: new Map(), palettes: new Map(), meshes: new Map(), meshList: [], thingList: [] };
let resolved = null;
let proto = null;
let editingMatId = null;
let palDirty = false;
let armedDelete = null;
const undoStack = [];
let aiChat = null;

function docToThing() {
  return { id: doc.id, kind: 'thing', title: doc.title, meshId: doc.meshId, paletteId: doc.paletteId, assignments: clone(doc.assignments), placement: clone(doc.placement) };
}
function pushUndo() {
  undoStack.push(clone(docToThing()));
  if (undoStack.length > 40) undoStack.shift();
  $('btn-undo').disabled = false;
}
function undo() {
  const snap = undoStack.pop();
  if (!snap) return;
  Object.assign(doc, snap, { isSavedOnServer: doc.isSavedOnServer, dirty: true });
  $('btn-undo').disabled = undoStack.length === 0;
  rebuildAll();
  toast('Undid last thing edit');
}
function markDirty() { doc.dirty = true; syncHeader(); }
function syncHeader() {
  $('doc-chip').innerHTML = esc(doc.id) + '<span id="dirty-dot" class="' + (doc.dirty ? '' : 'hidden') + '"></span>';
  if ($('doc-id').value !== doc.id) $('doc-id').value = doc.id;
  if ($('doc-title').value !== doc.title) $('doc-title').value = doc.title;
  $('thing-meta').textContent = resolved ? (resolved.baseFrame.ok ? 'base ✓' : 'base ⚠') : '—';
}

// ---------------------------------------------------------------------------
// Library loading
// ---------------------------------------------------------------------------
async function refreshLists() {
  const [mats, pals, things, meshes] = await Promise.all([
    api('/api/objects/materials').catch(() => ({ items: [] })),
    api('/api/objects/palettes').catch(() => ({ items: [] })),
    api('/api/objects/things').catch(() => ({ items: [] })),
    api('/api/meshes').catch(() => ({ meshes: [] }))
  ]);
  lib.meshList = meshes.meshes || [];
  lib.thingList = things.items || [];
  await Promise.all((mats.items || []).map(async it => {
    if (!lib.materials.has(it.id)) lib.materials.set(it.id, await api('/api/objects/materials/' + it.id).catch(() => null));
  }));
  await Promise.all((pals.items || []).map(async it => {
    if (!lib.palettes.has(it.id)) lib.palettes.set(it.id, await api('/api/objects/palettes/' + it.id).catch(() => null));
  }));
  for (const [k, v] of lib.materials) if (!v) lib.materials.delete(k);
  for (const [k, v] of lib.palettes) if (!v) lib.palettes.delete(k);
}
async function ensureMeshSpec(meshId) {
  if (lib.meshes.has(meshId)) return lib.meshes.get(meshId);
  try {
    const spec = await api('/api/meshes/' + encodeURIComponent(meshId));
    if (spec && spec.format) { registerCustomMesh(spec); lib.meshes.set(meshId, spec); return spec; }
  } catch (_) {}
  const stub = { id: meshId, format: 'preset', title: (MESH_PRESETS[meshId] || {}).label || meshId };
  lib.meshes.set(meshId, stub);
  return stub;
}
function materialOptions(selected, includeAuto = false) {
  let html = includeAuto ? '<option value="">(auto)</option>' : '';
  const pal = lib.palettes.get(doc.paletteId);
  if (pal && pal.slots && Object.keys(pal.slots).length) {
    html += '<optgroup label="Palette · ' + esc(pal.id || '') + '">' +
      Object.entries(pal.slots).map(([slot, mid]) =>
        '<option value="' + esc(mid) + '"' + (mid === selected ? ' selected' : '') + '>' + esc(slot) + ' → ' + esc(mid) + '</option>').join('') + '</optgroup>';
  }
  html += '<optgroup label="All materials">' +
    [...lib.materials.keys()].sort().map(id =>
      '<option value="' + esc(id) + '"' + (id === selected ? ' selected' : '') + '>' + esc(id) + '</option>').join('') + '</optgroup>';
  return html;
}
function swatchColor(mid) {
  const m = lib.materials.get(mid) || (mid === DEFAULT_MATERIAL.id ? DEFAULT_MATERIAL : null);
  return m ? m.color : '#3a4658';
}

// ---------------------------------------------------------------------------
// Three.js stage
// ---------------------------------------------------------------------------
const container = $('canvas-container');
let scene, camera, renderer, stageGroup, tilesGroup, thingGroup, gizmoGroup, gridGroup, fxGroup;
let keyLight, ringMesh, indicatorMesh = null, baseRing = null, baseArrow = null, highlightMesh = null;
let tileFrames = [];
let slotInst = [];
let wireLines = [];
let targetQ = new THREE.Quaternion(), curQ = new THREE.Quaternion();
let targetZoom = 7.2, curZoom = 9.5;
let dragging = false, dragMoved = false, downPos = { x: 0, y: 0 }, prevPos = { x: 0, y: 0 };
let pinchDist = 0;
const pointers = new Map();
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const _m4 = new THREE.Matrix4(), _v3 = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();

function initThree() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0d13);
  scene.fog = new THREE.Fog(0x0a0d13, 9, 24);
  const w = container.clientWidth || 800, h = container.clientHeight || 600;
  camera = new THREE.PerspectiveCamera(40, w / h, 0.05, 100);
  camera.position.set(0, 0, curZoom);
  renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'default' });
  applyLegacyOutput(renderer);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(w, h);
  container.appendChild(renderer.domElement);

  scene.add(new THREE.HemisphereLight(0x3b4a6b, 0x0c0e12, 0.55 * LS));
  scene.add(new THREE.AmbientLight(0x8899bb, 0.35 * LS));
  keyLight = new THREE.DirectionalLight(0xfff2e0, stage.key * LS);
  keyLight.position.set(4, 6, 5);
  scene.add(keyLight);
  const rim = new THREE.DirectionalLight(0x38bdf8, 0.9 * LS);
  rim.position.set(-6, -3, -4);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0xe879f9, 0.28 * LS);
  fill.position.set(-3, 4, -6);
  scene.add(fill);

  stageGroup = new THREE.Group();
  stageGroup.rotation.x = -0.42;
  targetQ.copy(stageGroup.quaternion);
  curQ.copy(stageGroup.quaternion);
  scene.add(stageGroup);
  gridGroup = new THREE.Group();
  tilesGroup = new THREE.Group();
  thingGroup = new THREE.Group();
  gizmoGroup = new THREE.Group();
  stageGroup.add(gridGroup, tilesGroup, thingGroup, gizmoGroup);

  const grid = new THREE.GridHelper(16, 32, 0x1d2c44, 0x121a29);
  grid.rotation.x = Math.PI / 2;
  grid.position.z = -0.17;
  gridGroup.add(grid);
  ringMesh = new THREE.Mesh(
    new THREE.RingGeometry(1.5, 1.62, 72),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.22, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  ringMesh.position.z = -0.165;
  gridGroup.add(ringMesh);

  // Drifting particles (scene-space, independent of orbit)
  fxGroup = new THREE.Group();
  scene.add(fxGroup);
  const mkPts = (n, size, color, op) => {
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 14;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 10;
      pos[i * 3 + 2] = Math.random() * 6 - 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return new THREE.Points(g, new THREE.PointsMaterial({ size, color, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false }));
  };
  fxGroup.add(mkPts(220, 0.035, 0x67e8f9, 0.5));
  fxGroup.add(mkPts(80, 0.055, 0xfbbf24, 0.35));

  // Base gizmo primitives (unit ring scaled live)
  baseRing = new THREE.Mesh(
    new THREE.RingGeometry(0.94, 1.0, 64),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false })
  );
  baseRing.position.z = 0.006;
  baseArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 0.01), 0.55, 0xfbbf24, 0.12, 0.07);
  gizmoGroup.add(baseRing, baseArrow);

  buildTiles();
  bindViewport();
  new ResizeObserver(() => {
    const w2 = container.clientWidth || 1, h2 = container.clientHeight || 1;
    camera.aspect = w2 / h2;
    camera.updateProjectionMatrix();
    renderer.setSize(w2, h2);
  }).observe(container);
  requestAnimationFrame(loop);
}

function tileSlabGeometry(sides, R) {
  const verts = [];
  for (let k = 0; k < sides; k++) {
    const a = (k / sides) * Math.PI * 2;
    verts.push(new THREE.Vector3(Math.cos(a) * R, Math.sin(a) * R, 0));
  }
  const T = 0.14, pos = [];
  const push = (a, b, c) => pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  for (let k = 1; k < sides - 1; k++) {
    push(verts[0], verts[k], verts[k + 1]);
    push(new THREE.Vector3(verts[0].x, verts[0].y, -T), new THREE.Vector3(verts[k + 1].x, verts[k + 1].y, -T), new THREE.Vector3(verts[k].x, verts[k].y, -T));
  }
  for (let k = 0; k < sides; k++) {
    const a = verts[k], b = verts[(k + 1) % sides];
    const a2 = new THREE.Vector3(a.x, a.y, -T), b2 = new THREE.Vector3(b.x, b.y, -T);
    push(a, b, b2); push(a, b2, a2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  g.userData.verts = verts;
  return g;
}

function buildTiles() {
  for (const child of [...tilesGroup.children]) {
    tilesGroup.remove(child);
    if (child.geometry) child.geometry.dispose();
    if (child.material && !child.userData.sharedMat) child.material.dispose();
  }
  indicatorMesh = null;
  const n = stage.sides, R = 0.985;
  const geo = tileSlabGeometry(n, R);
  const mat = new THREE.MeshStandardMaterial({ color: 0x1a2230, roughness: 0.85, metalness: 0.18 });
  const edgeMat = new THREE.LineBasicMaterial({ color: 0x2e425f, transparent: true, opacity: 0.9 });
  const verts = geo.userData.verts;
  tileFrames = [{ centroid: new THREE.Vector3(), normal: new THREE.Vector3(0, 0, 1), tangentX: new THREE.Vector3(1, 0, 0), tangentY: new THREE.Vector3(0, 1, 0), radius: R }];
  const center = new THREE.Mesh(geo, mat);
  center.userData.sharedMat = true;
  tilesGroup.add(center);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat);
  edges.userData.sharedMat = true;
  tilesGroup.add(edges);
  const bend = THREE.MathUtils.degToRad(stage.bendDeg);
  for (let k = 0; k < n; k++) {
    const a = verts[k], b = verts[(k + 1) % n];
    const M = a.clone().add(b).multiplyScalar(0.5);
    const E = b.clone().sub(a).normalize();
    let q = new THREE.Quaternion().setFromAxisAngle(E, bend);
    if (M.clone().applyQuaternion(q).z > 0) q = new THREE.Quaternion().setFromAxisAngle(E, -bend);
    const posN = M.clone().add(M.clone().applyQuaternion(q));
    const nb = new THREE.Mesh(geo, mat);
    nb.userData.sharedMat = true;
    nb.position.copy(posN);
    nb.quaternion.copy(q);
    tilesGroup.add(nb);
    const ne = new THREE.LineSegments(edges.geometry, edgeMat);
    ne.userData.sharedMat = true;
    ne.position.copy(posN);
    ne.quaternion.copy(q);
    tilesGroup.add(ne);
    tileFrames.push({
      centroid: posN,
      normal: new THREE.Vector3(0, 0, 1).applyQuaternion(q),
      tangentX: new THREE.Vector3(1, 0, 0).applyQuaternion(q),
      tangentY: new THREE.Vector3(0, 1, 0).applyQuaternion(q),
      radius: R
    });
  }
  // Start-tile indicator ring (polygon band)
  const ip = [];
  for (let k = 0; k < n; k++) {
    const a = verts[k], b = verts[(k + 1) % n];
    const ao = a.clone().multiplyScalar(0.9), bo = b.clone().multiplyScalar(0.9);
    const ai = a.clone().multiplyScalar(0.76), bi = b.clone().multiplyScalar(0.76);
    const z = 0.004;
    ip.push(ao.x, ao.y, z, bo.x, bo.y, z, bi.x, bi.y, z, ao.x, ao.y, z, bi.x, bi.y, z, ai.x, ai.y, z);
  }
  const ig = new THREE.BufferGeometry();
  ig.setAttribute('position', new THREE.Float32BufferAttribute(ip, 3));
  indicatorMesh = new THREE.Mesh(ig, new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
  indicatorMesh.visible = stage.indicator;
  tilesGroup.add(indicatorMesh);
  updateThingTransforms();
}

function disposeThingVisuals() {
  for (const im of slotInst) {
    thingGroup.remove(im);
    im.geometry.dispose();
    im.material.dispose();
  }
  slotInst = [];
  for (const wl of wireLines) {
    thingGroup.remove(wl);
    wl.geometry.dispose();
    wl.material.dispose();
  }
  wireLines = [];
  clearHighlight();
}

function rebuildThing() {
  disposeThingVisuals();
  const meshSpec = lib.meshes.get(doc.meshId) || { id: doc.meshId, format: 'preset' };
  const palette = lib.palettes.get(doc.paletteId) || null;
  resolved = assembleThing({ thing: docToThing(), meshSpec, palette, materials: Object.fromEntries(lib.materials) });
  proto = buildThingPrototype(resolved);
  const maxCount = 1 + stage.sides;
  for (const slot of proto.slots) {
    const im = new THREE.InstancedMesh(slot.geometry, slot.material, maxCount);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.userData.triFaces = slot.triFaces;
    thingGroup.add(im);
    slotInst.push(im);
    const wg = new THREE.WireframeGeometry(slot.geometry);
    const wl = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.5 }));
    wl.visible = stage.wire;
    thingGroup.add(wl);
    wireLines.push(wl);
  }
  updateThingTransforms();
  updateWarnings();
}

function updateThingTransforms() {
  if (!resolved || !proto || !tileFrames.length) return;
  const frames = stage.repeat ? tileFrames : [tileFrames[0]];
  for (let s = 0; s < slotInst.length; s++) {
    const im = slotInst[s];
    for (let i = 0; i < frames.length; i++) {
      const pl = computeThingPlacement(frames[i], doc.placement, resolved.baseFrame);
      _s.setScalar(pl.scale);
      _m4.compose(pl.position, pl.quaternion, _s);
      im.setMatrixAt(i, _m4);
    }
    im.count = frames.length;
    im.instanceMatrix.needsUpdate = true;
  }
  // Wire overlay follows center placement
  const pl0 = computeThingPlacement(tileFrames[0], doc.placement, resolved.baseFrame);
  for (const wl of wireLines) {
    wl.position.copy(pl0.position);
    wl.quaternion.copy(pl0.quaternion);
    wl.scale.setScalar(pl0.scale);
    wl.visible = stage.wire;
  }
  // Base gizmo
  const r = pl0.scale * resolved.baseFrame.radius;
  baseRing.scale.setScalar(Math.max(0.02, r));
  baseRing.material.color.setHex(resolved.baseFrame.ok ? 0x38bdf8 : 0xfbbf24);
  baseRing.position.copy(tileFrames[0].centroid).addScaledVector(tileFrames[0].normal, 0.006);
  baseArrow.position.copy(tileFrames[0].centroid).addScaledVector(tileFrames[0].normal, 0.01);
  baseArrow.setDirection(tileFrames[0].normal);
  gizmoGroup.visible = stage.gizmo;
  if (highlightMesh) positionHighlight(pl0);
}

function positionHighlight(pl) {
  highlightMesh.position.copy(pl.position);
  highlightMesh.quaternion.copy(pl.quaternion);
  highlightMesh.scale.setScalar(pl.scale * 1.004);
}
function clearHighlight() {
  if (highlightMesh) {
    thingGroup.remove(highlightMesh);
    highlightMesh.geometry.dispose();
    highlightMesh.material.dispose();
    highlightMesh = null;
  }
}
function highlightNamedSet(name) {
  clearHighlight();
  if (!resolved || !proto || name === 'none') return;
  const set = new Set(resolved.namedSets[name] || []);
  if (!set.size) return;
  const B = resolved.baseFrame.matrix;
  const cv = resolved.vertices.map(v => v.clone().applyMatrix4(B));
  const pos = [];
  for (let f = 0; f < resolved.faces.length; f++) {
    const fv = resolved.faces[f];
    if (!fv.every(vi => set.has(vi))) continue;
    for (let k = 1; k < fv.length - 1; k++) {
      const a = cv[fv[0]], b = cv[fv[k]], c = cv[fv[k + 1]];
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    }
  }
  if (!pos.length) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  highlightMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.45, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
  positionHighlight(computeThingPlacement(tileFrames[0], doc.placement, resolved.baseFrame));
  thingGroup.add(highlightMesh);
}

function updateWarnings() {
  const el = $('warn-banner');
  const w = resolved ? resolved.warnings : [];
  if (!w.length) { el.classList.add('hidden'); return; }
  el.innerHTML = '⚠ ' + w.map(esc).join('<br>⚠ ');
  el.classList.remove('hidden');
}

function loop(now) {
  requestAnimationFrame(loop);
  const t = now * 0.001;
  if (stage.orbit && !dragging) {
    const dq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.0011);
    targetQ.premultiply(dq);
  }
  curQ.slerp(targetQ, 0.16);
  stageGroup.quaternion.copy(curQ);
  curZoom += (targetZoom - curZoom) * 0.14;
  camera.position.z = curZoom;
  keyLight.intensity = stage.key * LS;
  fxGroup.visible = stage.fx;
  if (stage.fx) {
    fxGroup.rotation.z = t * 0.02;
    fxGroup.position.y = Math.sin(t * 0.4) * 0.15;
    const p = 1 + Math.sin(t * 1.6) * 0.045;
    ringMesh.scale.setScalar(p);
    ringMesh.material.opacity = 0.16 + 0.08 * (0.5 + 0.5 * Math.sin(t * 1.6));
    if (indicatorMesh) indicatorMesh.material.opacity = 0.6 + 0.25 * Math.sin(t * 2.2);
  }
  gridGroup.visible = stage.grid;
  renderer.render(scene, camera);
}

function bindViewport() {
  const dom = renderer.domElement;
  dom.addEventListener('contextmenu', e => e.preventDefault());
  dom.addEventListener('pointerdown', e => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      return;
    }
    dragging = true;
    dragMoved = false;
    downPos = { x: e.clientX, y: e.clientY };
    prevPos = { x: e.clientX, y: e.clientY };
    dom.setPointerCapture(e.pointerId);
  });
  dom.addEventListener('pointermove', e => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      targetZoom = clamp(targetZoom - (d - pinchDist) * 0.02, 2.4, 16);
      pinchDist = d;
      return;
    }
    if (!dragging) { hoverPick(e.clientX, e.clientY); return; }
    const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
    if (dist > 5) dragMoved = true;
    if (dragMoved) {
      const dx = e.clientX - prevPos.x, dy = e.clientY - prevPos.y;
      const ang = Math.hypot(dx, dy) * 0.006;
      if (ang > 1e-5) {
        const axis = new THREE.Vector3(dy, dx, 0).normalize();
        targetQ.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, ang)).normalize();
      }
      $('hover-readout').textContent = '';
    }
    prevPos = { x: e.clientX, y: e.clientY };
  });
  const up = e => {
    pointers.delete(e.pointerId);
    if (!dragging) return;
    dragging = false;
    try { dom.releasePointerCapture(e.pointerId); } catch (_) {}
  };
  dom.addEventListener('pointerup', up);
  dom.addEventListener('pointercancel', up);
  dom.addEventListener('wheel', e => {
    e.preventDefault();
    targetZoom = clamp(targetZoom + e.deltaY * 0.0045, 2.4, 16);
  }, { passive: false });
  dom.addEventListener('dblclick', resetCamera);
}
function resetCamera() {
  targetQ.setFromEuler(new THREE.Euler(-0.42, 0, 0));
  targetZoom = 7.2;
}
function hoverPick(cx, cy) {
  if (!proto || !slotInst.length) return;
  const rect = renderer.domElement.getBoundingClientRect();
  ndc.x = ((cx - rect.left) / rect.width) * 2 - 1;
  ndc.y = -((cy - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(slotInst, false);
  const el = $('hover-readout');
  if (!hits.length || hits[0].faceIndex === undefined) { el.textContent = ''; return; }
  const hit = hits[0];
  const triFaces = hit.object.userData.triFaces || [];
  const f = triFaces[Math.floor(hit.faceIndex)];
  if (f === undefined) { el.textContent = ''; return; }
  const sets = resolved.faceSets[f] || [];
  const sizes = resolved.namedSets;
  const winner = sets.slice().sort((a, b) => (sizes[a].length - sizes[b].length) || a.localeCompare(b))[0] || 'all';
  const ra = resolved.resolvedAssignments[winner] || {};
  el.textContent = 'face ' + f + ' · ' + winner + ' → ' + (ra.materialId || '?') + '  [' + (ra.source || '') + ']';
}

// ---------------------------------------------------------------------------
// Panel rendering
// ---------------------------------------------------------------------------
function renderMeshPanel() {
  const sel = $('mesh-select');
  const customs = lib.meshList.map(m => '<option value="' + esc(m.id) + '">' + esc(m.title || m.id) + ' (' + esc(m.id) + ')</option>').join('');
  const presets = Object.values(MESH_PRESETS).filter(p => p.type !== 'custom')
    .map(p => '<option value="' + esc(p.id) + '">' + esc(p.label) + '</option>').join('');
  sel.innerHTML = '<optgroup label="Custom meshes">' + customs + '</optgroup><optgroup label="Presets">' + presets + '</optgroup>';
  if (![...sel.options].some(o => o.value === doc.meshId)) {
    const o = document.createElement('option'); o.value = doc.meshId; o.textContent = doc.meshId; sel.appendChild(o);
  }
  sel.value = doc.meshId;
  $('mesh-studio-link').href = './mesh_editor.html?mesh=' + encodeURIComponent(doc.meshId);
  const ms = resolved ? resolved.meshSpec : {};
  const nsCount = resolved ? Object.keys(resolved.namedSets).filter(k => k !== 'all' && k !== 'none').length : 0;
  $('mesh-stats').innerHTML =
    '<div>Nodes: <span style="color:var(--ink)">' + (resolved ? resolved.vertices.length : '—') + '</span></div>' +
    '<div>Faces: <span style="color:var(--ink)">' + (resolved ? resolved.faces.length : '—') + '</span></div>' +
    '<div>Format: <span style="color:var(--cyan)">' + esc(ms.format || '?') + '</span></div>' +
    '<div>Sets: <span style="color:var(--mag)">' + nsCount + '</span></div>';

  const list = $('ns-list');
  list.innerHTML = '';
  if (resolved) {
    for (const [name, arr] of Object.entries(resolved.namedSets)) {
      if (name === 'none') continue;
      const row = document.createElement('div');
      row.className = 'ns-row';
      const isBase = name === 'base';
      const badge = isBase
        ? '<span class="badge ' + (resolved.baseFrame.ok ? 'b-ok' : 'b-warn') + '">base ' + (resolved.baseFrame.ok ? '✓' : '⚠') + '</span>'
        : '';
      row.innerHTML = '<span class="nm">' + esc(name) + '</span><span class="cnt">' + arr.length + 'n · ' + (resolved.faceSetCounts[name] || 0) + 'f</span>' + badge;
      row.addEventListener('mouseenter', () => highlightNamedSet(name));
      row.addEventListener('mouseleave', clearHighlight);
      list.appendChild(row);
    }
  }
  renderBaseCard();
}
function renderBaseCard() {
  const st = $('base-status');
  const bf = resolved && resolved.baseFrame;
  if (bf && bf.ok) {
    st.innerHTML = '<span class="badge b-ok">base ✓ planar</span> <span class="mono">' + bf.nodeCount + ' nodes · r=' + bf.radius.toFixed(3) + ' · dev ' + bf.maxDev.toFixed(4) + '</span>';
  } else {
    st.innerHTML = '<span class="badge b-warn">⚠ fallback</span> origin (0,0,0), +Z up — placement still works, auto-fit uses mesh radius.';
  }
  const sel = $('base-write-select');
  const cands = resolved ? findCoplanarSets(resolved.vertices, resolved.namedSets) : [];
  sel.innerHTML = cands.length
    ? cands.map(c => '<option value="' + esc(c.name) + '">' + esc(c.name) + ' (' + c.count + 'n ✓)</option>').join('')
    : '<option value="">no coplanar candidates</option>';
  const isPreset = !resolved || resolved.meshSpec.format === 'preset';
  $('btn-write-base').disabled = !cands.length || isPreset;
  $('base-note').innerHTML = isPreset
    ? 'Preset meshes are read-only — save a copy in Mesh Studio to write a <span class="mono">base</span> set.'
    : 'Explicit write-back: copies the chosen coplanar set into the mesh\'s <span class="mono">base</span> NamedSet (PATCH).';
}
function renderPalettePanel() {
  const sel = $('pal-select');
  sel.innerHTML = '<option value="">(no palette)</option>' + [...lib.palettes.keys()].sort()
    .map(id => '<option value="' + esc(id) + '">' + esc(id) + '</option>').join('');
  if (doc.paletteId && !lib.palettes.has(doc.paletteId)) {
    const o = document.createElement('option'); o.value = doc.paletteId; o.textContent = doc.paletteId + ' (missing)'; sel.appendChild(o);
  }
  sel.value = doc.paletteId || '';
  const pal = lib.palettes.get(doc.paletteId);
  $('pal-title').value = pal ? (pal.title || '') : '';
  $('pal-dirty').style.display = palDirty ? '' : 'none';
  const body = $('slots-body');
  body.innerHTML = '';
  $('slot-mat-in').innerHTML = materialOptions('');
  const defSel = $('pal-default');
  if (pal) {
    for (const [slot, mid] of Object.entries(pal.slots || {})) {
      const row = document.createElement('div');
      row.className = 'slot-row';
      row.innerHTML = '<span class="swatch" style="background:' + esc(swatchColor(mid)) + '"></span>' +
        '<span class="nm mono" style="flex:1;font-size:11px">' + esc(slot) + '</span>' +
        '<select class="ts-in" style="width:130px;padding:3px 5px">' + materialOptions(mid) + '</select>' +
        '<button class="icon-btn" title="Edit material">✎</button>' +
        '<button class="icon-btn del" title="Remove slot">✕</button>';
      const ms = row.querySelector('select');
      ms.addEventListener('change', () => { pal.slots[slot] = ms.value; palDirty = true; rebuildAll(); });
      row.querySelectorAll('.icon-btn')[0].addEventListener('click', () => openMaterialEditor(mid));
      row.querySelectorAll('.icon-btn')[1].addEventListener('click', () => {
        delete pal.slots[slot];
        if (pal.default === slot) pal.default = Object.keys(pal.slots)[0] || null;
        palDirty = true; rebuildAll();
      });
      body.appendChild(row);
    }
    defSel.innerHTML = '<option value="">(none)</option>' + Object.keys(pal.slots || {})
      .map(s => '<option value="' + esc(s) + '"' + (pal.default === s ? ' selected' : '') + '>' + esc(s) + '</option>').join('');
  } else {
    body.innerHTML = '<div class="hint">No palette selected — homonym materials & fallback still apply.</div>';
    defSel.innerHTML = '<option value="">(none)</option>';
  }
  renderAssignments();
}
function renderAssignments() {
  const body = $('assign-body');
  body.innerHTML = '';
  if (!resolved) return;
  const srcBadge = { explicit: ['b-exp', 'EXPL'], palette: ['b-pal', 'PAL'], homonym: ['b-hom', 'HOM'], default: ['b-def', 'DEF'], fallback: ['b-warn', 'FB'] };
  for (const name of Object.keys(resolved.namedSets)) {
    if (name === 'none') continue;
    const ra = resolved.resolvedAssignments[name] || {};
    const [cls, lbl] = srcBadge[ra.source] || ['b-def', '?'];
    const row = document.createElement('div');
    row.className = 'as-row';
    row.innerHTML =
      '<span class="swatch" style="background:' + esc(swatchColor(ra.materialId)) + '"></span>' +
      '<span class="nm">' + esc(name) + '<span class="cnt"> · ' + (resolved.faceSetCounts[name] || 0) + 'f</span></span>' +
      '<span class="badge ' + cls + '">' + lbl + '</span>' +
      '<select class="ts-in" style="width:118px;padding:3px 5px">' + materialOptions(doc.assignments[name] || '', true) + '</select>' +
      '<button class="icon-btn" title="Edit assigned material">✎</button>';
    const sel = row.querySelector('select');
    sel.addEventListener('change', () => {
      pushUndo();
      if (sel.value) doc.assignments[name] = sel.value;
      else delete doc.assignments[name];
      markDirty();
      rebuildAll();
    });
    row.querySelector('.icon-btn').addEventListener('click', () => openMaterialEditor(ra.materialId));
    row.addEventListener('mouseenter', () => highlightNamedSet(name));
    row.addEventListener('mouseleave', clearHighlight);
    body.appendChild(row);
  }
}
function renderThingSelect() {
  $('thing-select').innerHTML = '<option value="">— open saved thing (' + lib.thingList.length + ') —</option>' +
    lib.thingList.map(t => '<option value="' + esc(t.id) + '">' + esc(t.title || t.id) + ' (' + esc(t.id) + ')</option>').join('');
}
function syncStrip() {
  const p = doc.placement;
  $('off-x').value = p.offset[0]; $('off-y').value = p.offset[1]; $('off-z').value = p.offset[2];
  $('spin').value = p.spinDeg; $('spin-val').textContent = Math.round(p.spinDeg) + '°';
  $('scale').value = p.scale; $('scale-val').textContent = p.scale.toFixed(2) + '×';
  $('fit').value = p.fitFactor; $('fit-val').textContent = p.fitFactor.toFixed(2);
  $('mode').value = p.scaleMode;
  $('fit').disabled = p.scaleMode === 'absolute';
}
function rebuildAll() {
  rebuildThing();
  renderMeshPanel();
  renderPalettePanel();
  syncStrip();
  syncHeader();
  if (aiChat) aiChat.setLevelId('thing:' + doc.id);
}

// ---------------------------------------------------------------------------
// Material lab
// ---------------------------------------------------------------------------
function openMaterialEditor(id) {
  if (!id || id === DEFAULT_MATERIAL.id) { toast('Fallback material is built-in'); return; }
  const m = lib.materials.get(id);
  if (!m) { toast('Material "' + id + '" not in library'); return; }
  editingMatId = id;
  $('mat-select').value = id;
  $('mat-editor').style.display = 'flex';
  $('mat-id').value = m.id; $('mat-title').value = m.title || '';
  $('mat-color').value = m.color || '#7f8ea3';
  $('mat-emissive').value = m.emissive || '#000000';
  $('mat-ei').value = m.emissiveIntensity ?? 0; $('mat-ei-val').textContent = (+$('mat-ei').value).toFixed(2);
  $('mat-rough').value = m.roughness ?? 0.6; $('mat-rough-val').textContent = (+$('mat-rough').value).toFixed(2);
  $('mat-metal').value = m.metalness ?? 0.3; $('mat-metal-val').textContent = (+$('mat-metal').value).toFixed(2);
  $('mat-opacity').value = m.opacity ?? 1; $('mat-opacity-val').textContent = (+$('mat-opacity').value).toFixed(2);
  $('mat-double').checked = Boolean(m.doubleSided);
}
function matLiveEdit() {
  const m = lib.materials.get(editingMatId);
  if (!m) return;
  m.title = $('mat-title').value;
  m.color = $('mat-color').value;
  m.emissive = $('mat-emissive').value;
  m.emissiveIntensity = +$('mat-ei').value; $('mat-ei-val').textContent = m.emissiveIntensity.toFixed(2);
  m.roughness = +$('mat-rough').value; $('mat-rough-val').textContent = m.roughness.toFixed(2);
  m.metalness = +$('mat-metal').value; $('mat-metal-val').textContent = m.metalness.toFixed(2);
  m.opacity = +$('mat-opacity').value; $('mat-opacity-val').textContent = m.opacity.toFixed(2);
  m.doubleSided = $('mat-double').checked;
  rebuildThing(); renderPalettePanel();
}
async function saveMaterial() {
  const m = lib.materials.get(editingMatId);
  if (!m) return;
  const newId = sanitizeId($('mat-id').value) || editingMatId;
  if (newId !== editingMatId) {
    lib.materials.delete(editingMatId);
    m.id = newId;
    lib.materials.set(newId, m);
    for (const t of [doc.assignments]) for (const k of Object.keys(t)) if (t[k] === editingMatId) t[k] = newId;
    const pal = lib.palettes.get(doc.paletteId);
    if (pal) for (const k of Object.keys(pal.slots)) if (pal.slots[k] === editingMatId) { pal.slots[k] = newId; palDirty = true; }
    editingMatId = newId;
  }
  await api('/api/objects/materials/' + encodeURIComponent(newId), 'PUT', { ...m, id: newId, kind: 'material' });
  invalidateThingCaches('materials');
  window.dispatchEvent(new CustomEvent('net3:material-updated', { detail: { id: newId } }));
  await refreshLists();
  rebuildAll();
  openMaterialEditor(newId);
  toast('Saved material "' + newId + '"');
}

// ---------------------------------------------------------------------------
// Thing lifecycle
// ---------------------------------------------------------------------------
async function openThing(id) {
  const t = normalizeThing(await api('/api/objects/things/' + encodeURIComponent(id)));
  Object.assign(doc, t, { isSavedOnServer: true, dirty: false });
  undoStack.length = 0;
  $('btn-undo').disabled = true;
  await ensureMeshSpec(doc.meshId);
  if (doc.paletteId && !lib.palettes.has(doc.paletteId)) {
    const p = await api('/api/objects/palettes/' + encodeURIComponent(doc.paletteId)).catch(() => null);
    if (p) lib.palettes.set(doc.paletteId, p);
  }
  palDirty = false;
  localStorage.setItem('net3_thing_studio_last', doc.id);
  rebuildAll();
  toast('Opened thing "' + doc.id + '"');
}
async function saveThing(asId = null) {
  const id = sanitizeId(asId || $('doc-id').value || doc.id);
  if (!id) { toast('Enter a valid thing ID'); return false; }
  doc.id = id;
  doc.title = $('doc-title').value.trim() || id;
  await api('/api/objects/things/' + encodeURIComponent(id), 'PUT', docToThing());
  doc.isSavedOnServer = true;
  doc.dirty = false;
  invalidateThingCaches('things', id);
  window.dispatchEvent(new CustomEvent('net3:thing-updated', { detail: { id } }));
  localStorage.setItem('net3_thing_studio_last', id);
  await refreshLists();
  renderThingSelect();
  syncHeader();
  toast('Saved thing "' + id + '"');
  return true;
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
function wire() {
  $('doc-id').addEventListener('input', () => { doc.id = sanitizeId($('doc-id').value) || doc.id; markDirty(); });
  $('doc-title').addEventListener('input', () => { doc.title = $('doc-title').value; markDirty(); });
  $('btn-new').addEventListener('click', () => {
    pushUndo();
    const id = 'thing_' + Math.floor(Math.random() * 900 + 100);
    Object.assign(doc, { id, title: 'New Thing', assignments: {}, placement: clone(DEFAULT_PLACEMENT), isSavedOnServer: false, dirty: true });
    rebuildAll();
    toast('Created ' + id);
  });
  $('thing-select').addEventListener('change', async () => {
    const id = $('thing-select').value;
    if (id) await openThing(id).catch(e => toast('Open failed: ' + e.message));
  });
  $('btn-save').addEventListener('click', () => saveThing().catch(e => toast('Save failed: ' + e.message)));
  $('btn-dup').addEventListener('click', () => saveThing(doc.id + '_copy').catch(e => toast('Duplicate failed: ' + e.message)));
  $('btn-undo').addEventListener('click', undo);
  $('btn-del').addEventListener('click', async () => {
    if (!doc.isSavedOnServer) { toast('Nothing saved to delete'); return; }
    const btn = $('btn-del');
    if (armedDelete !== doc.id) {
      armedDelete = doc.id;
      btn.classList.add('armed'); btn.textContent = 'Confirm?';
      setTimeout(() => { armedDelete = null; btn.classList.remove('armed'); btn.textContent = 'Delete'; }, 2600);
      return;
    }
    armedDelete = null; btn.classList.remove('armed'); btn.textContent = 'Delete';
    await api('/api/objects/things/' + encodeURIComponent(doc.id), 'DELETE').catch(e => toast('Delete failed: ' + e.message));
    invalidateThingCaches('things', doc.id);
    window.dispatchEvent(new CustomEvent('net3:thing-updated', { detail: { id: doc.id } }));
    await refreshLists();
    renderThingSelect();
    if (lib.thingList.length) await openThing(lib.thingList[0].id);
    else $('btn-new').click();
    toast('Deleted thing');
  });

  $('mesh-select').addEventListener('change', async () => {
    pushUndo();
    doc.meshId = $('mesh-select').value;
    await ensureMeshSpec(doc.meshId);
    markDirty();
    rebuildAll();
  });
  $('btn-write-base').addEventListener('click', async () => {
    const name = $('base-write-select').value;
    if (!name || !resolved) return;
    const nodes = resolved.namedSets[name];
    if (!Array.isArray(nodes)) return;
    const btn = $('btn-write-base');
    if (btn.dataset.armed !== '1') {
      btn.dataset.armed = '1'; btn.textContent = 'Sure?';
      setTimeout(() => { btn.dataset.armed = ''; btn.textContent = 'Write ⤴'; }, 2600);
      return;
    }
    btn.dataset.armed = ''; btn.textContent = 'Write ⤴';
    await api('/api/meshes/' + encodeURIComponent(doc.meshId), 'PATCH', { namedSets: { base: nodes } });
    const spec = lib.meshes.get(doc.meshId);
    spec.namedSets = { ...(spec.namedSets || {}), base: nodes.slice() };
    registerCustomMesh(spec);
    invalidateThingCaches('meshes', doc.meshId);
    window.dispatchEvent(new CustomEvent('net3:mesh-updated', { detail: { id: doc.meshId } }));
    rebuildAll();
    toast('Wrote "base" ← "' + name + '" (' + nodes.length + ' nodes) into ' + doc.meshId);
  });

  $('pal-select').addEventListener('change', () => {
    pushUndo();
    doc.paletteId = $('pal-select').value;
    palDirty = false;
    markDirty();
    rebuildAll();
  });
  $('pal-title').addEventListener('input', () => {
    const p = lib.palettes.get(doc.paletteId);
    if (p) { p.title = $('pal-title').value; palDirty = true; $('pal-dirty').style.display = ''; }
  });
  $('btn-pal-new').addEventListener('click', () => {
    const id = 'palette_' + Math.floor(Math.random() * 900 + 100);
    lib.palettes.set(id, { id, kind: 'palette', title: 'New Palette', slots: {}, default: null });
    pushUndo();
    doc.paletteId = id;
    palDirty = true;
    markDirty();
    rebuildAll();
    toast('Created palette "' + id + '" — Save to persist');
  });
  $('btn-pal-save').addEventListener('click', async () => {
    const p = lib.palettes.get(doc.paletteId);
    if (!p) { toast('No palette to save'); return; }
    await api('/api/objects/palettes/' + encodeURIComponent(p.id), 'PUT', { ...p, kind: 'palette' }).catch(e => toast('Save failed: ' + e.message));
    palDirty = false;
    invalidateThingCaches('palettes');
    window.dispatchEvent(new CustomEvent('net3:palette-updated', { detail: { id: p.id } }));
    await refreshLists();
    rebuildAll();
    toast('Saved palette "' + p.id + '"');
  });
  $('btn-pal-del').addEventListener('click', async () => {
    const p = lib.palettes.get(doc.paletteId);
    if (!p) return;
    const btn = $('btn-pal-del');
    if (!btn.classList.contains('armed')) {
      btn.classList.add('armed'); btn.textContent = '?!';
      setTimeout(() => { btn.classList.remove('armed'); btn.textContent = '✕'; }, 2600);
      return;
    }
    btn.classList.remove('armed'); btn.textContent = '✕';
    await api('/api/objects/palettes/' + encodeURIComponent(p.id), 'DELETE').catch(() => {});
    lib.palettes.delete(p.id);
    doc.paletteId = '';
    palDirty = false;
    invalidateThingCaches('palettes');
    window.dispatchEvent(new CustomEvent('net3:palette-updated', {}));
    await refreshLists();
    rebuildAll();
    toast('Deleted palette');
  });
  $('btn-slot-add').addEventListener('click', () => {
    const p = lib.palettes.get(doc.paletteId);
    if (!p) { toast('Create or select a palette first'); return; }
    const name = $('slot-name-in').value.trim();
    const mid = $('slot-mat-in').value;
    if (!name || !mid) { toast('Slot needs a name and a material'); return; }
    p.slots[name] = mid;
    if (!p.default) p.default = name;
    $('slot-name-in').value = '';
    palDirty = true;
    rebuildAll();
  });
  $('pal-default').addEventListener('change', () => {
    const p = lib.palettes.get(doc.paletteId);
    if (p) { p.default = $('pal-default').value || null; palDirty = true; rebuildAll(); }
  });

  $('mat-select').addEventListener('change', () => openMaterialEditor($('mat-select').value));
  $('btn-mat-new').addEventListener('click', () => {
    const id = 'mat_' + Math.floor(Math.random() * 900 + 100);
    lib.materials.set(id, { id, kind: 'material', title: 'New Material', color: '#8b98a8', emissive: '#000000', emissiveIntensity: 0, roughness: 0.5, metalness: 0.4, opacity: 1, doubleSided: false });
    renderMatSelect();
    openMaterialEditor(id);
    toast('Unsaved material "' + id + '" — Save to persist');
  });
  for (const id of ['mat-title', 'mat-color', 'mat-emissive', 'mat-ei', 'mat-rough', 'mat-metal', 'mat-opacity', 'mat-double'])
    $(id).addEventListener('input', matLiveEdit);
  $('btn-mat-save').addEventListener('click', () => saveMaterial().catch(e => toast('Save failed: ' + e.message)));
  $('btn-mat-dup').addEventListener('click', () => {
    const m = lib.materials.get(editingMatId);
    if (!m) return;
    const id = editingMatId + '_copy';
    lib.materials.set(id, { ...clone(m), id, title: (m.title || m.id) + ' (copy)' });
    renderMatSelect();
    openMaterialEditor(id);
  });
  $('btn-mat-del').addEventListener('click', async () => {
    const btn = $('btn-mat-del');
    if (!btn.classList.contains('armed')) {
      btn.classList.add('armed'); btn.textContent = '?!';
      setTimeout(() => { btn.classList.remove('armed'); btn.textContent = '✕'; }, 2600);
      return;
    }
    btn.classList.remove('armed'); btn.textContent = '✕';
    await api('/api/objects/materials/' + encodeURIComponent(editingMatId), 'DELETE').catch(() => {});
    lib.materials.delete(editingMatId);
    editingMatId = null;
    $('mat-editor').style.display = 'none';
    invalidateThingCaches('materials');
    window.dispatchEvent(new CustomEvent('net3:material-updated', {}));
    renderMatSelect();
    rebuildAll();
    toast('Deleted material — affected faces fall back');
  });

  // Placement strip — live on input
  const place = () => { markDirty(); updateThingTransforms(); syncStrip(); };
  for (const [id, idx] of [['off-x', 0], ['off-y', 1], ['off-z', 2]])
    $(id).addEventListener('input', () => { doc.placement.offset[idx] = parseFloat($(id).value) || 0; place(); });
  $('spin').addEventListener('input', () => { doc.placement.spinDeg = +$('spin').value; place(); });
  $('scale').addEventListener('input', () => { doc.placement.scale = +$('scale').value; place(); });
  $('fit').addEventListener('input', () => { doc.placement.fitFactor = +$('fit').value; place(); });
  $('mode').addEventListener('change', () => { doc.placement.scaleMode = $('mode').value; place(); });
  for (const el of ['spin', 'scale', 'fit', 'off-x', 'off-y', 'off-z', 'mode'])
    $(el).addEventListener('pointerdown', () => pushUndo(), { once: false });

  // Stage strip
  $('sides').addEventListener('change', () => { stage.sides = +$('sides').value; buildTiles(); updateThingTransforms(); });
  $('bend').addEventListener('input', () => { stage.bendDeg = +$('bend').value; $('bend-val').textContent = stage.bendDeg + '°'; buildTiles(); });
  $('key').addEventListener('input', () => { stage.key = +$('key').value; $('key-val').textContent = stage.key.toFixed(2); });
  const tog = (id, key, after) => $(id).addEventListener('change', () => { stage[key] = $(id).checked; if (after) after(); });
  tog('t-repeat', 'repeat', updateThingTransforms);
  tog('t-ind', 'indicator', () => { if (indicatorMesh) indicatorMesh.visible = stage.indicator; });
  tog('t-gizmo', 'gizmo', updateThingTransforms);
  tog('t-grid', 'grid');
  tog('t-wire', 'wire', updateThingTransforms);
  tog('t-fx', 'fx');
  tog('t-orbit', 'orbit');

  $('btn-reset-place').addEventListener('click', () => { pushUndo(); doc.placement = clone(DEFAULT_PLACEMENT); markDirty(); updateThingTransforms(); syncStrip(); toast('Placement reset'); });
  $('btn-random').addEventListener('click', () => {
    pushUndo();
    doc.placement = {
      ...doc.placement,
      offset: [+(Math.random() * 0.3 - 0.15).toFixed(2), +(Math.random() * 0.3 - 0.15).toFixed(2), +(Math.random() * 0.25).toFixed(2)],
      spinDeg: Math.floor(Math.random() * 360),
      scale: +(0.7 + Math.random() * 0.9).toFixed(2),
      fitFactor: +(0.4 + Math.random() * 0.5).toFixed(2)
    };
    markDirty(); updateThingTransforms(); syncStrip();
  });
  $('btn-export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(docToThing(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = doc.id + '.thing.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Exported ' + doc.id + '.thing.json');
  });
  $('btn-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(docToThing(), null, 2)); toast('Thing JSON copied'); }
    catch (_) { toast('Clipboard unavailable'); }
  });
  $('btn-cam').addEventListener('click', resetCamera);

  // Mobile drawers
  const closeDrawers = () => {
    $('panel-mesh').classList.remove('open');
    $('panel-pal').classList.remove('open');
    $('backdrop').classList.remove('show');
  };
  $('tab-mesh').addEventListener('click', () => {
    const open = $('panel-mesh').classList.toggle('open');
    $('panel-pal').classList.remove('open');
    $('backdrop').classList.toggle('show', open);
  });
  $('tab-pal').addEventListener('click', () => {
    const open = $('panel-pal').classList.toggle('open');
    $('panel-mesh').classList.remove('open');
    $('backdrop').classList.toggle('show', open);
  });
  $('backdrop').addEventListener('click', closeDrawers);

  window.addEventListener('keydown', e => {
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveThing().catch(err => toast(err.message)); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    else if (e.key === 'Escape') closeDrawers();
  });
  window.addEventListener('net3:mesh-updated', async e => {
    const id = e.detail && e.detail.id;
    if (id && id === doc.meshId) {
      lib.meshes.delete(id);
      await ensureMeshSpec(id);
      rebuildAll();
    }
  });
}
function renderMatSelect() {
  $('mat-select').innerHTML = '<option value="">— edit a material —</option>' + [...lib.materials.keys()].sort()
    .map(id => '<option value="' + esc(id) + '">' + esc(id) + '</option>').join('');
  if (editingMatId) $('mat-select').value = editingMatId;
}

// ---------------------------------------------------------------------------
// AI Architect
// ---------------------------------------------------------------------------
function buildAiContext() {
  return 'Live Things Studio Context:\n' + JSON.stringify({
    mode: 'Net3 Things Studio',
    thing: docToThing(),
    savedOnServer: doc.isSavedOnServer, unsavedChanges: doc.dirty,
    mesh: resolved ? { id: doc.meshId, format: resolved.meshSpec.format, nodes: resolved.vertices.length, faces: resolved.faces.length } : null,
    namedSets: resolved ? Object.fromEntries(Object.entries(resolved.namedSets).map(([k, v]) => [k, { nodes: v.length, faces: resolved.faceSetCounts[k] }])) : {},
    baseFrame: resolved ? { ok: resolved.baseFrame.ok, radius: +resolved.baseFrame.radius.toFixed(4), nodes: resolved.baseFrame.nodeCount } : null,
    resolvedAssignments: resolved ? resolved.resolvedAssignments : {},
    palette: resolved ? resolved.palette : null,
    materials: [...lib.materials.keys()],
    palettes: [...lib.palettes.keys()],
    warnings: resolved ? resolved.warnings : [],
    resolutionChain: 'explicit assignment -> palette slot (same name) -> global homonym material -> palette default -> fallback',
    thingStudioActions: [
      '{"op":"set_mesh","meshId":"beacon_crystal"}',
      '{"op":"set_palette","paletteId":"imperial_marker"}',
      '{"op":"assign_material","namedSet":"spire","materialId":"glow_green"}  (materialId:"" = auto)',
      '{"op":"set_placement","offset":[0,0,0.1],"spinDeg":45,"scale":1.2,"fitFactor":0.6,"scaleMode":"tile"}',
      '{"op":"set_stage","sides":4,"bendDeg":20,"repeat":true,"wire":false}',
      '{"op":"write_base","fromNamedSet":"bottom_ring"}',
      '{"op":"save_thing","id":"optional_new_id"}',
      '{"op":"open_thing","id":"crystal_beacon"}',
      'Standard CRUD also works: put_object/patch_object with kind "materials" | "palettes" | "things".'
    ]
  }, null, 2);
}
async function handleThingAiAction(a) {
  const op = a.op;
  if (op === 'set_mesh') {
    pushUndo(); doc.meshId = a.meshId; await ensureMeshSpec(doc.meshId); markDirty(); rebuildAll();
    return { ok: true, meshId: doc.meshId };
  }
  if (op === 'set_palette') {
    pushUndo(); doc.paletteId = a.paletteId || ''; markDirty(); rebuildAll();
    return { ok: true, paletteId: doc.paletteId };
  }
  if (op === 'assign_material') {
    pushUndo();
    if (a.materialId) doc.assignments[a.namedSet] = a.materialId;
    else delete doc.assignments[a.namedSet];
    markDirty(); rebuildAll();
    return { ok: true, namedSet: a.namedSet, resolved: resolved.resolvedAssignments[a.namedSet] };
  }
  if (op === 'set_placement') {
    pushUndo();
    doc.placement = { ...doc.placement, ...a, offset: Array.isArray(a.offset) ? a.offset : doc.placement.offset };
    delete doc.placement.op;
    markDirty(); updateThingTransforms(); syncStrip();
    return { ok: true, placement: doc.placement };
  }
  if (op === 'set_stage') {
    for (const k of ['sides', 'bendDeg', 'key', 'repeat', 'indicator', 'gizmo', 'grid', 'wire', 'fx', 'orbit'])
      if (a[k] !== undefined) stage[k] = a[k];
    $('sides').value = stage.sides; $('bend').value = stage.bendDeg; $('bend-val').textContent = stage.bendDeg + '°';
    for (const [id, k] of [['t-repeat', 'repeat'], ['t-ind', 'indicator'], ['t-gizmo', 'gizmo'], ['t-grid', 'grid'], ['t-wire', 'wire'], ['t-fx', 'fx'], ['t-orbit', 'orbit']]) $(id).checked = stage[k];
    buildTiles(); updateThingTransforms();
    return { ok: true, stage };
  }
  if (op === 'write_base') {
    const nodes = resolved && resolved.namedSets[a.fromNamedSet];
    if (!Array.isArray(nodes)) return { ok: false, error: 'namedSet not found: ' + a.fromNamedSet };
    await api('/api/meshes/' + encodeURIComponent(doc.meshId), 'PATCH', { namedSets: { base: nodes } });
    const spec = lib.meshes.get(doc.meshId);
    spec.namedSets = { ...(spec.namedSets || {}), base: nodes.slice() };
    invalidateThingCaches('meshes', doc.meshId);
    rebuildAll();
    return { ok: true, baseNodes: nodes.length };
  }
  if (op === 'save_thing') { const ok = await saveThing(a.id || null); return { ok, id: doc.id }; }
  if (op === 'open_thing') { await openThing(a.id); return { ok: true, id: doc.id }; }
  if (['put_object', 'patch_object', 'delete_object'].includes(op) && ['materials', 'palettes', 'things'].includes(a.kind)) {
    const method = op === 'put_object' ? 'PUT' : op === 'patch_object' ? 'PATCH' : 'DELETE';
    const out = await api('/api/objects/' + a.kind + '/' + encodeURIComponent(a.id), method, method === 'DELETE' ? null : (a.data || {}));
    invalidateThingCaches(a.kind);
    lib.materials.clear(); lib.palettes.clear();
    await refreshLists();
    renderThingSelect(); renderMatSelect(); rebuildAll();
    window.dispatchEvent(new CustomEvent('net3:' + (a.kind === 'materials' ? 'material' : a.kind === 'palettes' ? 'palette' : 'thing') + '-updated', { detail: { id: a.id } }));
    return out;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
async function boot() {
  initThree();
  wire();
  await refreshLists().catch(() => toast('Server unreachable — editing offline with fallbacks'));
  renderThingSelect();
  renderMatSelect();
  const params = new URLSearchParams(location.search);
  const wanted = params.get('thing') || localStorage.getItem('net3_thing_studio_last') || (lib.thingList[0] && lib.thingList[0].id);
  if (wanted && lib.thingList.some(t => t.id === wanted)) {
    await openThing(wanted).catch(() => {});
  } else {
    await ensureMeshSpec(doc.meshId);
    if (!lib.meshes.get(doc.meshId) || lib.meshes.get(doc.meshId).format === 'preset') {
      const first = lib.meshList.find(m => m.format === 'polygons') || lib.meshList[0];
      if (first) { doc.meshId = first.id; await ensureMeshSpec(first.id); }
    }
    if (!lib.palettes.has(doc.paletteId)) doc.paletteId = [...lib.palettes.keys()][0] || '';
    rebuildAll();
  }
  aiChat = mountAiChat({
    startMinimized: true,
    getLevelId: () => 'thing:' + doc.id,
    getContext: buildAiContext,
    executeCustomAction: handleThingAiAction
  });
}
if (document.readyState !== 'loading') boot();
else document.addEventListener('DOMContentLoaded', boot, { once: true });
