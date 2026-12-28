// Net3 Detached Mesh Studio
// Displays vertex Nodes (spheres), edge Links (pipes), and transparentish Polygons.
// Supports node & surface selection, Open/New/New-from-Existing/Save/SaveAs, and
// live Mesh + Selection context injection into the AI Architect chat.

import { GFX } from './config.js';
import {
  MESH_PRESETS,
  buildTopologyByPreset,
  buildPolygonTopology,
  registerCustomMesh
} from './topology.js';
import { mountAiChat } from './ai_chat.js';

const MESH_SCALE = 2.4;
const BUILTIN_ALL_SET = 'all';
const BUILTIN_NONE_SET = 'none';
function isBuiltinNamedSet(name) {
  return name === BUILTIN_ALL_SET || name === BUILTIN_NONE_SET;
}

const STUDIO_COLORS = {
  bg: 0x090c12,
  nodeIdle: new THREE.Color(0x94a3b8),
  nodeHover: new THREE.Color(0x38bdf8),
  nodeSelected: new THREE.Color(0xfbbf24),
  linkIdle: new THREE.Color(0x475569),
  linkHover: new THREE.Color(0x7dd3fc),
  linkPartial: new THREE.Color(0x38bdf8),
  linkSelected: new THREE.Color(0xf59e0b),
  polyIdle: new THREE.Color(0x1e293b),
  polyHover: new THREE.Color(0x0ea5e9),
  polyPartial: new THREE.Color(0x3b4d6b),
  polySelected: new THREE.Color(0xd97706)
};

// --- DOM Refs ---
const container = document.getElementById('canvas-container');
const elDocId = document.getElementById('doc-id');
const elDocDirty = document.getElementById('doc-dirty');
const elDocTitleHdr = document.getElementById('doc-title-hdr');
const elInpId = document.getElementById('inp-mesh-id');
const elInpTitle = document.getElementById('inp-mesh-title');
const elMeshStats = document.getElementById('mesh-stats');
const elSelBadge = document.getElementById('sel-badge');
const elSelSummary = document.getElementById('sel-summary');
const elHoverReadout = document.getElementById('hover-readout');
const elToast = document.getElementById('toast');
const elBtnUndo = document.getElementById('btn-ms-undo');
const elBtnAlignXY = document.getElementById('btn-align-xy');
const elBtnAlignXZ = document.getElementById('btn-align-xz');
const elBtnAlignZY = document.getElementById('btn-align-zy');
const elBtnAddBarycenter = document.getElementById('btn-add-barycenter');
const elPolyOpacity = document.getElementById('inp-poly-opacity');
const elPolyOpacityVal = document.getElementById('val-poly-opacity');
const elNodeScale = document.getElementById('inp-node-scale');
const elNodeScaleVal = document.getElementById('val-node-scale');
const elNsSelect = document.getElementById('ns-select');
const elNsStatus = document.getElementById('ns-status');
const elBtnNsUse = document.getElementById('btn-ns-use');
const elBtnNsDelete = document.getElementById('btn-ns-delete');
const elNsNameInput = document.getElementById('ns-name-input');
const elNsModalInfo = document.getElementById('ns-modal-info');

let toastTimer = null;
function showToast(msg) {
  elToast.textContent = msg;
  elToast.classList.remove('opacity-0');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elToast.classList.add('opacity-0'), 2400);
}

function sanitizeId(raw) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
}

// --- Studio Document State ---
const doc = {
  id: 'untitled_mesh',
  title: 'Untitled Mesh',
  isSavedOnServer: false,
  dirty: false,
  vertices: [], // Array<THREE.Vector3> (unscaled unit-ish coordinates)
  faces: [],    // Array<number[]> (vertex indices per polygon)
  edges: [],    // Array<[u, v]> unique undirected edges
  vertAdj: [],  // Array<Set<number>> vertex adjacency
  faceTriToFace: [],
  avgEdgeLen: 0.4,
  namedSets: {} // Record<string, number[]> named node lists
};

const selectedNodes = new Set(); // vertex indices
const undoStack = [];
let hoveredNode = -1;
let hoveredLink = -1;
let hoveredFace = -1;

// Display state
let showNodes = true;
let showLinks = true;
let showPolys = true;
let showOrigin = true;
let polyOpacity = 0.30;
let nodeScaleMult = 1.0;

// --- Three.js Scene ---
let scene, camera, renderer, meshGroup, raycaster, pointerNDC;
let nodeInstMesh = null;
let linkInstMesh = null;
let polyMesh = null;
let originAxes = null;

let renderScheduled = false;
let isPointerDown = false;
let pointerMoved = false;
let pointerDownPos = { x: 0, y: 0 };
let pointerPrevPos = { x: 0, y: 0 };
let targetZoom = 6.2;

const _mat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();
const _tmpCol = new THREE.Color();

function requestRender() {
  if (!renderScheduled) {
    renderScheduled = true;
    requestAnimationFrame(renderFrame);
  }
}

function initThree() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(STUDIO_COLORS.bg);

  const w = container.clientWidth || window.innerWidth;
  const h = container.clientHeight || window.innerHeight;
  camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 100);
  camera.position.set(0, 0, targetZoom);

  renderer = new THREE.WebGLRenderer({
    antialias: false,
    powerPreference: 'default'
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, GFX.renderer.maxDpr));
  renderer.setSize(w, h);
  container.appendChild(renderer.domElement);

  scene.add(new THREE.AmbientLight(0xdbeafe, 0.72));
  const key = new THREE.DirectionalLight(0xffffff, 0.85);
  key.position.set(5, 7, 8);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x38bdf8, 0.4);
  rim.position.set(-6, -4, -5);
  scene.add(rim);

  meshGroup = new THREE.Group();
  scene.add(meshGroup);

  // Origin gizmo: three little RGB axes (+X red, +Y green, +Z blue) in mesh space
  originAxes = new THREE.AxesHelper(1.25);
  originAxes.visible = showOrigin;
  originAxes.renderOrder = 2;
  meshGroup.add(originAxes);

  raycaster = new THREE.Raycaster();
  pointerNDC = new THREE.Vector2();

  bindViewportEvents();
}

function renderFrame() {
  renderScheduled = false;
  let needMore = false;
  const dz = targetZoom - camera.position.z;
  if (Math.abs(dz) > 0.001) {
    camera.position.z += dz * 0.2;
    needMore = true;
  } else {
    camera.position.z = targetZoom;
  }
  renderer.render(scene, camera);
  if (needMore) requestRender();
}

// --- Geometry & Visual Rebuilding ---
function syncAllNamedSet() {
  const V = doc.vertices.length;
  const all = new Array(V);
  for (let i = 0; i < V; i++) all[i] = i;
  doc.namedSets[BUILTIN_ALL_SET] = all;
  doc.namedSets[BUILTIN_NONE_SET] = [];
}

function recomputeEdgesAndStats() {
  const V = doc.vertices.length;
  syncAllNamedSet();
  const edgeMap = new Map();
  const edges = [];
  const vertAdj = Array.from({ length: V }, () => new Set());

  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    const k = fv.length;
    for (let i = 0; i < k; i++) {
      const u = fv[i];
      const v = fv[(i + 1) % k];
      if (u === v || u < 0 || v < 0 || u >= V || v >= V) continue;
      vertAdj[u].add(v);
      vertAdj[v].add(u);
      const key = u < v ? `${u}_${v}` : `${v}_${u}`;
      if (!edgeMap.has(key)) {
        edgeMap.set(key, 1);
        edges.push([u, v]);
      } else {
        edgeMap.set(key, edgeMap.get(key) + 1);
      }
    }
  }

  doc.edges = edges;
  doc.vertAdj = vertAdj;

  let sumLen = 0;
  for (let i = 0; i < edges.length; i++) {
    const [u, v] = edges[i];
    sumLen += doc.vertices[u].distanceTo(doc.vertices[v]);
  }
  doc.avgEdgeLen = edges.length > 0 ? (sumLen / edges.length) : 0.4;

  let openEdges = 0;
  for (const count of edgeMap.values()) {
    if (count === 1) openEdges++;
  }

  const sideHist = {};
  for (const fv of doc.faces) sideHist[fv.length] = (sideHist[fv.length] || 0) + 1;
  const polySummary = Object.entries(sideHist).map(([k, c]) => `${c}×${k}`).join(' ');

  elMeshStats.innerHTML = `
    <div>Nodes: <span class="text-slate-100">${V}</span></div>
    <div>Links: <span class="text-slate-100">${edges.length}</span></div>
    <div class="col-span-2">Polys: <span class="text-sky-300">${doc.faces.length} (${polySummary || 'none'})</span></div>
    <div class="col-span-2">Health: <span class="${openEdges === 0 ? 'text-emerald-400' : 'text-amber-300'}">${openEdges === 0 ? 'Watertight ✓' : `${openEdges} open edge(s)`}</span></div>
  `;
  renderNamedSetsUI();
}

function disposeVisuals() {
  for (const m of [nodeInstMesh, linkInstMesh, polyMesh]) {
    if (!m) continue;
    meshGroup.remove(m);
    if (m.geometry) m.geometry.dispose();
    if (m.material) m.material.dispose();
  }
  nodeInstMesh = linkInstMesh = polyMesh = null;
}

function rebuildVisuals() {
  disposeVisuals();
  recomputeEdgesAndStats();

  const V = doc.vertices.length;
  const E = doc.edges.length;
  const F = doc.faces.length;

  // 1) Nodes: Spheres at every vertex
  const nodeGeo = new THREE.SphereGeometry(1, 14, 10);
  const nodeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.35,
    metalness: 0.25
  });
  nodeInstMesh = new THREE.InstancedMesh(nodeGeo, nodeMat, Math.max(1, V));
  nodeInstMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  nodeInstMesh.visible = showNodes;
  meshGroup.add(nodeInstMesh);

  // 2) Links: Pipes along every edge
  const linkGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, false);
  const linkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.22
  });
  linkInstMesh = new THREE.InstancedMesh(linkGeo, linkMat, Math.max(1, E));
  linkInstMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  linkInstMesh.visible = showLinks;
  meshGroup.add(linkInstMesh);

  // 3) Polygons: Transparentish fan-triangulated faces
  let totalTris = 0;
  for (let f = 0; f < F; f++) {
    if (doc.faces[f].length >= 3) totalTris += doc.faces[f].length - 2;
  }
  const positions = new Float32Array(totalTris * 9);
  const colors = new Float32Array(totalTris * 9);
  doc.faceTriToFace = new Int32Array(totalTris);

  let tIdx = 0;
  for (let f = 0; f < F; f++) {
    const fv = doc.faces[f];
    if (fv.length < 3) continue;
    for (let k = 1; k < fv.length - 1; k++) {
      doc.faceTriToFace[tIdx++] = f;
    }
  }

  const polyGeo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  const colAttr = new THREE.BufferAttribute(colors, 3);
  colAttr.setUsage(THREE.DynamicDrawUsage);
  polyGeo.setAttribute('position', posAttr);
  polyGeo.setAttribute('color', colAttr);

  const polyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    transparent: true,
    opacity: polyOpacity,
    roughness: 0.55,
    metalness: 0.1,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  polyMesh = new THREE.Mesh(polyGeo, polyMat);
  polyMesh.visible = showPolys;
  polyMesh.renderOrder = 1;
  meshGroup.add(polyMesh);

  updateAllTransformsAndColors();
}

function updateAllTransformsAndColors() {
  const V = doc.vertices.length;
  const E = doc.edges.length;
  const F = doc.faces.length;
  const baseNodeR = Math.max(0.032, Math.min(0.11, doc.avgEdgeLen * MESH_SCALE * 0.13)) * nodeScaleMult;
  const baseLinkR = Math.max(0.014, Math.min(0.045, doc.avgEdgeLen * MESH_SCALE * 0.042));

  // Update node spheres
  if (nodeInstMesh) {
    for (let v = 0; v < V; v++) {
      const isSel = selectedNodes.has(v);
      const isHov = v === hoveredNode;
      const r = baseNodeR * (isSel ? 1.38 : (isHov ? 1.25 : 1.0));
      _pos.copy(doc.vertices[v]).multiplyScalar(MESH_SCALE);
      _quat.identity();
      _scale.setScalar(r);
      _mat.compose(_pos, _quat, _scale);
      nodeInstMesh.setMatrixAt(v, _mat);

      if (isHov && isSel) _tmpCol.setHex(0xfef08a);
      else if (isSel) _tmpCol.copy(STUDIO_COLORS.nodeSelected);
      else if (isHov) _tmpCol.copy(STUDIO_COLORS.nodeHover);
      else _tmpCol.copy(STUDIO_COLORS.nodeIdle);
      nodeInstMesh.setColorAt(v, _tmpCol);
    }
    nodeInstMesh.instanceMatrix.needsUpdate = true;
    if (nodeInstMesh.instanceColor) nodeInstMesh.instanceColor.needsUpdate = true;
  }

  // Update link pipes
  if (linkInstMesh) {
    for (let e = 0; e < E; e++) {
      const [u, v] = doc.edges[e];
      _pA.copy(doc.vertices[u]).multiplyScalar(MESH_SCALE);
      _pB.copy(doc.vertices[v]).multiplyScalar(MESH_SCALE);
      _dir.subVectors(_pB, _pA);
      const len = _dir.length();
      _pos.addVectors(_pA, _pB).multiplyScalar(0.5);
      if (len > 1e-6) {
        _dir.divideScalar(len);
        _quat.setFromUnitVectors(_up, _dir);
      } else {
        _quat.identity();
      }
      const uSel = selectedNodes.has(u);
      const vSel = selectedNodes.has(v);
      const isHovLink = e === hoveredLink;
      const r = baseLinkR * (isHovLink ? 1.55 : (uSel && vSel ? 1.35 : 1.0));
      _scale.set(r, Math.max(1e-5, len), r);
      _mat.compose(_pos, _quat, _scale);
      linkInstMesh.setMatrixAt(e, _mat);

      if (isHovLink) _tmpCol.copy(STUDIO_COLORS.linkHover);
      else if (uSel && vSel) _tmpCol.copy(STUDIO_COLORS.linkSelected);
      else if (uSel || vSel) _tmpCol.copy(STUDIO_COLORS.linkPartial);
      else _tmpCol.copy(STUDIO_COLORS.linkIdle);
      linkInstMesh.setColorAt(e, _tmpCol);
    }
    linkInstMesh.instanceMatrix.needsUpdate = true;
    if (linkInstMesh.instanceColor) linkInstMesh.instanceColor.needsUpdate = true;
  }

  // Update transparentish polygons
  if (polyMesh) {
    const posAttr = polyMesh.geometry.attributes.position;
    const colAttr = polyMesh.geometry.attributes.color;
    let tIdx = 0;
    for (let f = 0; f < F; f++) {
      const fv = doc.faces[f];
      if (fv.length < 3) continue;

      let selCount = 0;
      for (let i = 0; i < fv.length; i++) if (selectedNodes.has(fv[i])) selCount++;

      if (f === hoveredFace) _tmpCol.copy(STUDIO_COLORS.polyHover);
      else if (selCount === fv.length) _tmpCol.copy(STUDIO_COLORS.polySelected);
      else if (selCount > 0) _tmpCol.copy(STUDIO_COLORS.polyPartial);
      else _tmpCol.copy(STUDIO_COLORS.polyIdle);

      const v0 = doc.vertices[fv[0]];
      for (let k = 1; k < fv.length - 1; k++) {
        const v1 = doc.vertices[fv[k]];
        const v2 = doc.vertices[fv[k + 1]];
        const vi = tIdx * 3;
        posAttr.setXYZ(vi,     v0.x * MESH_SCALE, v0.y * MESH_SCALE, v0.z * MESH_SCALE);
        posAttr.setXYZ(vi + 1, v1.x * MESH_SCALE, v1.y * MESH_SCALE, v1.z * MESH_SCALE);
        posAttr.setXYZ(vi + 2, v2.x * MESH_SCALE, v2.y * MESH_SCALE, v2.z * MESH_SCALE);
        colAttr.setXYZ(vi,     _tmpCol.r, _tmpCol.g, _tmpCol.b);
        colAttr.setXYZ(vi + 1, _tmpCol.r, _tmpCol.g, _tmpCol.b);
        colAttr.setXYZ(vi + 2, _tmpCol.r, _tmpCol.g, _tmpCol.b);
        tIdx++;
      }
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    polyMesh.geometry.computeVertexNormals();
  }

  updateSelectionHUD();
  requestRender();
}

function getFullySelectedFaces() {
  const out = [];
  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    if (fv.length > 0 && fv.every(v => selectedNodes.has(v))) out.push(f);
  }
  return out;
}

function updateSelectionHUD() {
  const nSel = selectedNodes.size;
  const fullFaces = getFullySelectedFaces();
  elSelBadge.textContent = `${nSel} node${nSel === 1 ? '' : 's'}`;
  const noFullFace = fullFaces.length === 0;
  if (elBtnAlignXY) elBtnAlignXY.disabled = noFullFace;
  if (elBtnAlignXZ) elBtnAlignXZ.disabled = noFullFace;
  if (elBtnAlignZY) elBtnAlignZY.disabled = noFullFace;
  if (elBtnAddBarycenter) {
    elBtnAddBarycenter.disabled = !(nSel >= 3 && areNodesCoplanar(selectedNodes).coplanar);
  }
  if (nSel === 0) {
    elSelSummary.textContent = 'Click any node sphere or polygon surface to add/remove nodes.';
  } else {
    const preview = Array.from(selectedNodes).sort((a, b) => a - b).slice(0, 12).join(', ');
    elSelSummary.textContent =
      `Nodes: [${preview}${nSel > 12 ? ', …' : ''}]` +
      (fullFaces.length ? `\nFull polys: ${fullFaces.length}` : '');
  }
  updateNamedSetStatus();
}

// --- NamedSet API (AddNamedSet, DeleteNamedSet, UseNamedSetAsSelection, isSubsetOf) ---
function addNamedSet(name, nodes = selectedNodes) {
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    showToast('Enter a name for the NamedSet');
    return false;
  }
  if (isBuiltinNamedSet(cleanName)) {
    showToast(`"${cleanName}" is a built-in auto-updated NamedSet`);
    return false;
  }
  const V = doc.vertices.length;
  const list = Array.from(new Set(Array.from(nodes).filter(i => Number.isInteger(i) && i >= 0 && i < V)))
    .sort((a, b) => a - b);
  doc.namedSets[cleanName] = list;
  renderNamedSetsUI(cleanName);
  markDirty();
  showToast(`Saved NamedSet "${cleanName}" (${list.length} nodes)`);
  return true;
}

function deleteNamedSet(name) {
  const cleanName = String(name || '').trim();
  if (isBuiltinNamedSet(cleanName)) {
    showToast(`Cannot delete built-in "${cleanName}" NamedSet`);
    return false;
  }
  if (!cleanName || !Object.prototype.hasOwnProperty.call(doc.namedSets, cleanName)) {
    return false;
  }
  delete doc.namedSets[cleanName];
  renderNamedSetsUI();
  markDirty();
  showToast(`Deleted NamedSet "${cleanName}"`);
  return true;
}

function useNamedSetAsSelection(name) {
  const cleanName = String(name || '').trim();
  const list = doc.namedSets[cleanName];
  if (!Array.isArray(list)) {
    showToast(`NamedSet "${cleanName}" not found`);
    return false;
  }
  selectedNodes.clear();
  for (const vi of list) {
    if (vi >= 0 && vi < doc.vertices.length) selectedNodes.add(vi);
  }
  updateAllTransformsAndColors();
  showToast(`Selected NamedSet "${cleanName}" (${selectedNodes.size} nodes)`);
  return true;
}

function isSubsetOf(name, candidateNodes = selectedNodes) {
  const list = doc.namedSets[String(name || '').trim()];
  if (!Array.isArray(list)) return false;
  const set = new Set(list);
  for (const vi of candidateNodes) {
    if (!set.has(vi)) return false;
  }
  return true;
}

/**
 * Compute AND (2+), OR (2+), or XOR (exactly 2) across existing NamedSets.
 */
function computeNamedSetOp(operator, setNames) {
  const op = String(operator || '').trim().toUpperCase();
  if (op !== 'AND' && op !== 'OR' && op !== 'XOR') {
    return { ok: false, error: `Unsupported operator "${operator}" (use AND, OR, or XOR)` };
  }
  const names = Array.isArray(setNames)
    ? Array.from(new Set(setNames.map(s => String(s || '').trim()).filter(Boolean)))
    : [];

  if (op === 'XOR' && names.length !== 2) {
    return { ok: false, error: 'XOR requires exactly 2 NamedSets' };
  }
  if ((op === 'AND' || op === 'OR') && names.length < 2) {
    return { ok: false, error: `${op} requires at least 2 NamedSets` };
  }

  const sets = [];
  for (const n of names) {
    if (!Array.isArray(doc.namedSets[n])) {
      return { ok: false, error: `NamedSet "${n}" not found` };
    }
    sets.push(new Set(doc.namedSets[n]));
  }

  let result = [];
  if (op === 'OR') {
    const union = new Set();
    for (const s of sets) for (const vi of s) union.add(vi);
    result = Array.from(union);
  } else if (op === 'AND') {
    const [first, ...rest] = sets;
    for (const vi of first) {
      if (rest.every(s => s.has(vi))) result.push(vi);
    }
  } else if (op === 'XOR') {
    const [a, b] = sets;
    for (const vi of a) if (!b.has(vi)) result.push(vi);
    for (const vi of b) if (!a.has(vi)) result.push(vi);
  }

  const V = doc.vertices.length;
  result = result.filter(i => Number.isInteger(i) && i >= 0 && i < V).sort((a, b) => a - b);
  return { ok: true, op, sources: names, nodes: result };
}

function combineNamedSets(name, operator, setNames, { selectResult = false } = {}) {
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    showToast('Enter a name for the new NamedSet');
    return { ok: false, error: 'missing_name' };
  }
  if (isBuiltinNamedSet(cleanName)) {
    showToast(`"${cleanName}" is a built-in auto-updated NamedSet`);
    return { ok: false, error: 'reserved_name' };
  }

  const res = computeNamedSetOp(operator, setNames);
  if (!res.ok) {
    showToast(res.error);
    return res;
  }

  doc.namedSets[cleanName] = res.nodes;
  renderNamedSetsUI(cleanName);
  if (selectResult) {
    selectedNodes.clear();
    for (const vi of res.nodes) selectedNodes.add(vi);
    updateAllTransformsAndColors();
  }
  markDirty();
  showToast(`Created "${cleanName}" via ${res.op}(${res.sources.join(', ')}) → ${res.nodes.length} nodes`);
  return { ok: true, name: cleanName, op: res.op, sources: res.sources, count: res.nodes.length, nodes: res.nodes };
}

function updateNamedSetStatus() {
  const activeName = elNsSelect.value;
  const exists = Boolean(activeName && Array.isArray(doc.namedSets[activeName]));
  elBtnNsUse.disabled = !exists;
  elBtnNsDelete.disabled = !exists || isBuiltinNamedSet(activeName);
  if (!exists) {
    elNsStatus.textContent = 'Save selections as NamedSets for reuse & localized ops.';
    return;
  }
  const setNodes = doc.namedSets[activeName];
  const sub = isSubsetOf(activeName, selectedNodes);
  const autoTag = isBuiltinNamedSet(activeName) ? ' (auto)' : '';
  elNsStatus.textContent =
    `"${activeName}"${autoTag}: ${setNodes.length} node${setNodes.length === 1 ? '' : 's'} · ` +
    `isSubsetOf: ${sub ? 'true ✓' : 'false'}`;
}

function renderNamedSetsUI(selectName = null) {
  syncAllNamedSet();
  const prev = selectName !== null ? selectName : elNsSelect.value;
  const customNames = Object.keys(doc.namedSets)
    .filter(n => !isBuiltinNamedSet(n))
    .sort();
  const names = [BUILTIN_ALL_SET, BUILTIN_NONE_SET, ...customNames];
  elNsSelect.innerHTML = '';
  for (const name of names) {
    const opt = document.createElement('option');
    opt.value = name;
    const suffix = isBuiltinNamedSet(name) ? ' · auto' : '';
    opt.textContent = `${name} (${doc.namedSets[name].length} nodes${suffix})`;
    elNsSelect.appendChild(opt);
  }
  elNsSelect.value = names.includes(prev) ? prev : BUILTIN_ALL_SET;
  updateNamedSetStatus();
}

function syncDocHeader() {
  elDocId.textContent = doc.id;
  elDocTitleHdr.textContent = doc.title;
  elInpId.value = doc.id;
  elInpTitle.value = doc.title;
  elDocDirty.classList.toggle('hidden', !doc.dirty);
  elBtnUndo.disabled = undoStack.length === 0;
}

function markDirty() {
  doc.dirty = true;
  syncDocHeader();
}

function pushUndoSnapshot() {
  undoStack.push({
    vertices: doc.vertices.map(v => [v.x, v.y, v.z]),
    faces: doc.faces.map(fv => fv.slice()),
    namedSets: JSON.parse(JSON.stringify(doc.namedSets))
  });
  if (undoStack.length > 40) undoStack.shift();
  elBtnUndo.disabled = false;
}

function undo() {
  if (undoStack.length === 0) return;
  const prev = undoStack.pop();
  const topoChanged = prev.vertices.length !== doc.vertices.length ||
    prev.faces.length !== doc.faces.length ||
    prev.faces.some((fv, i) => fv.length !== doc.faces[i].length || fv.some((v, j) => v !== doc.faces[i][j]));

  doc.vertices = prev.vertices.map(p => new THREE.Vector3(p[0], p[1], p[2]));
  doc.faces = prev.faces.map(fv => fv.slice());
  if (prev.namedSets) {
    doc.namedSets = JSON.parse(JSON.stringify(prev.namedSets));
  }
  syncAllNamedSet();
  renderNamedSetsUI();

  if (topoChanged) {
    selectedNodes.clear();
    rebuildVisuals();
  } else {
    updateAllTransformsAndColors();
  }
  markDirty();
  showToast('Undid last mesh edit');
  elBtnUndo.disabled = undoStack.length === 0;
}

// --- Load Topology into Editable Document ---
function loadFromTopology(topo, { id, title, isSavedOnServer = false, namedSets = null }) {
  doc.id = sanitizeId(id) || 'untitled_mesh';
  doc.title = title || doc.id;
  doc.isSavedOnServer = isSavedOnServer;
  doc.dirty = !isSavedOnServer;
  doc.vertices = topo.vertices.map(v => v.clone());
  doc.faces = topo.faces.map(fv => fv.slice());
  doc.namedSets = {};
  if (namedSets && typeof namedSets === 'object') {
    const V = doc.vertices.length;
    for (const [k, arr] of Object.entries(namedSets)) {
      if (isBuiltinNamedSet(k)) continue;
      if (Array.isArray(arr)) {
        doc.namedSets[k] = Array.from(new Set(arr.filter(i => Number.isInteger(i) && i >= 0 && i < V))).sort((a, b) => a - b);
      }
    }
  }
  syncAllNamedSet();
  selectedNodes.clear();
  undoStack.length = 0;
  hoveredNode = -1;
  hoveredLink = -1;
  hoveredFace = -1;
  rebuildVisuals();
  renderNamedSetsUI();
  syncDocHeader();
  if (aiChat) aiChat.setLevelId(`mesh:${doc.id}`);
}

function exportDocumentSpec() {
  syncAllNamedSet();
  const spec = {
    id: sanitizeId(elInpId.value) || doc.id,
    kind: 'mesh',
    title: elInpTitle.value.trim() || doc.title || doc.id,
    format: 'polygons',
    vertices: doc.vertices.map(v => [+v.x.toFixed(5), +v.y.toFixed(5), +v.z.toFixed(5)]),
    faces: doc.faces.map(fv => fv.slice()),
    namedSets: JSON.parse(JSON.stringify(doc.namedSets))
  };
  return spec;
}

// --- Server File Operations (Open, New, New from Existing, Save, Save As) ---
async function openMeshById(id) {
  try {
    const resp = await fetch(`/api/meshes/${encodeURIComponent(id)}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const spec = await resp.json();
    registerCustomMesh(spec);
    const topo = buildTopologyByPreset(spec.id);
    loadFromTopology(topo, {
      id: spec.id,
      title: spec.title || spec.id,
      isSavedOnServer: true,
      namedSets: spec.namedSets || null
    });
    showToast(`Opened mesh: ${spec.id}`);
  } catch (err) {
    showToast(`Open failed: ${err.message}`);
  }
}

async function saveMeshToId(targetId, targetTitle) {
  const cleanId = sanitizeId(targetId);
  if (!cleanId) {
    showToast('Enter a valid mesh ID first');
    return false;
  }
  doc.id = cleanId;
  doc.title = (targetTitle || '').trim() || cleanId;
  elInpId.value = doc.id;
  elInpTitle.value = doc.title;

  const spec = exportDocumentSpec();
  try {
    const resp = await fetch(`/api/meshes/${encodeURIComponent(cleanId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(spec)
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    registerCustomMesh(spec);
    doc.isSavedOnServer = true;
    doc.dirty = false;
    syncDocHeader();
    if (aiChat) aiChat.setLevelId(`mesh:${doc.id}`);
    showToast(`Saved mesh: ${cleanId}`);
    return true;
  } catch (err) {
    showToast(`Save failed: ${err.message}`);
    return false;
  }
}

// --- Raycast Picking (Nodes + Transparentish Polygon Surfaces) ---
function pickTarget(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);

  // 1) Prioritize vertex node spheres
  if (showNodes && nodeInstMesh) {
    const nodeHits = raycaster.intersectObject(nodeInstMesh, false);
    if (nodeHits.length > 0 && nodeHits[0].instanceId !== undefined && nodeHits[0].instanceId < doc.vertices.length) {
      return { type: 'node', id: nodeHits[0].instanceId };
    }
  }

  // 2) Next prioritize edge link pipes
  if (showLinks && linkInstMesh) {
    const linkHits = raycaster.intersectObject(linkInstMesh, false);
    if (linkHits.length > 0 && linkHits[0].instanceId !== undefined && linkHits[0].instanceId < doc.edges.length) {
      return { type: 'link', id: linkHits[0].instanceId };
    }
  }

  // 3) Otherwise pick polygon surface
  if (showPolys && polyMesh) {
    const polyHits = raycaster.intersectObject(polyMesh, false);
    if (polyHits.length > 0) {
      const triIdx = Math.floor(polyHits[0].faceIndex);
      if (triIdx >= 0 && triIdx < doc.faceTriToFace.length) {
        return { type: 'face', id: doc.faceTriToFace[triIdx] };
      }
    }
  }
  return { type: 'none', id: -1 };
}

function setHover(target) {
  const nextNode = target.type === 'node' ? target.id : -1;
  const nextLink = target.type === 'link' ? target.id : -1;
  const nextFace = target.type === 'face' ? target.id : -1;
  if (nextNode === hoveredNode && nextLink === hoveredLink && nextFace === hoveredFace) return;
  hoveredNode = nextNode;
  hoveredLink = nextLink;
  hoveredFace = nextFace;

  if (hoveredNode !== -1) {
    const v = doc.vertices[hoveredNode];
    elHoverReadout.textContent = `Node #${hoveredNode} (${v.x.toFixed(3)}, ${v.y.toFixed(3)}, ${v.z.toFixed(3)}) ${selectedNodes.has(hoveredNode) ? '[Selected]' : ''}`;
    elHoverReadout.classList.remove('hidden');
    container.classList.add('hover-tile');
  } else if (hoveredLink !== -1) {
    const [u, v] = doc.edges[hoveredLink];
    elHoverReadout.textContent = `Link #${hoveredLink} (nodes ${u} ↔ ${v}) — click to invert both`;
    elHoverReadout.classList.remove('hidden');
    container.classList.add('hover-tile');
  } else if (hoveredFace !== -1) {
    const fv = doc.faces[hoveredFace];
    elHoverReadout.textContent = `Poly #${hoveredFace} (${fv.length}-gon · nodes [${fv.join(', ')}])`;
    elHoverReadout.classList.remove('hidden');
    container.classList.add('hover-tile');
  } else {
    elHoverReadout.classList.add('hidden');
    container.classList.remove('hover-tile');
  }
  updateAllTransformsAndColors();
}

function handleViewportClick(target) {
  if (target.type === 'node') {
    if (selectedNodes.has(target.id)) selectedNodes.delete(target.id);
    else selectedNodes.add(target.id);
    updateAllTransformsAndColors();
  } else if (target.type === 'link') {
    const edge = doc.edges[target.id];
    if (!edge) return;
    const [u, v] = edge;
    if (selectedNodes.has(u)) selectedNodes.delete(u); else selectedNodes.add(u);
    if (selectedNodes.has(v)) selectedNodes.delete(v); else selectedNodes.add(v);
    updateAllTransformsAndColors();
  } else if (target.type === 'face') {
    const fv = doc.faces[target.id];
    if (!fv || fv.length === 0) return;
    // Toggle face's vertices: if all are selected -> remove them; otherwise add all of them
    const allSelected = fv.every(v => selectedNodes.has(v));
    if (allSelected) {
      for (const v of fv) selectedNodes.delete(v);
    } else {
      for (const v of fv) selectedNodes.add(v);
    }
    updateAllTransformsAndColors();
  }
}

function bindViewportEvents() {
  const dom = renderer.domElement;
  dom.addEventListener('contextmenu', e => e.preventDefault());

  dom.addEventListener('pointerdown', e => {
    isPointerDown = true;
    pointerMoved = false;
    pointerDownPos.x = e.clientX;
    pointerDownPos.y = e.clientY;
    pointerPrevPos.x = e.clientX;
    pointerPrevPos.y = e.clientY;
    dom.setPointerCapture(e.pointerId);
  });

  dom.addEventListener('pointermove', e => {
    if (!isPointerDown) {
      setHover(pickTarget(e.clientX, e.clientY));
      return;
    }
    if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 5) {
      pointerMoved = true;
      container.classList.add('dragging');
      setHover({ type: 'none', id: -1 });
    }
    if (pointerMoved) {
      const dx = e.clientX - pointerPrevPos.x;
      const dy = e.clientY - pointerPrevPos.y;
      const angle = Math.hypot(dx, dy) * 0.0055;
      if (angle > 1e-5) {
        const axis = new THREE.Vector3(dy, dx, 0).normalize();
        const q = new THREE.Quaternion().setFromAxisAngle(axis, angle);
        meshGroup.quaternion.premultiply(q).normalize();
        requestRender();
      }
    }
    pointerPrevPos.x = e.clientX;
    pointerPrevPos.y = e.clientY;
  });

  dom.addEventListener('pointerup', e => {
    if (!isPointerDown) return;
    isPointerDown = false;
    container.classList.remove('dragging');
    try { dom.releasePointerCapture(e.pointerId); } catch (_) {}
    if (!pointerMoved && e.button === 0) {
      handleViewportClick(pickTarget(e.clientX, e.clientY));
    }
  });

  dom.addEventListener('wheel', e => {
    e.preventDefault();
    targetZoom = Math.max(2.0, Math.min(12.0, targetZoom + e.deltaY * 0.0045));
    requestRender();
  }, { passive: false });

  window.addEventListener('resize', () => {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    requestRender();
  });

  window.addEventListener('keydown', e => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
    if (e.key === 'Escape') {
      selectedNodes.clear();
      updateAllTransformsAndColors();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      triggerSave();
    }
  });
}

// --- Sculpting Operations ---
function computeSelectionAverageNormal(indices) {
  const n = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), cr = new THREE.Vector3();
  const idxSet = new Set(indices);
  for (const fv of doc.faces) {
    if (fv.length < 3) continue;
    if (!fv.some(v => idxSet.has(v))) continue;
    e1.subVectors(doc.vertices[fv[1]], doc.vertices[fv[0]]);
    e2.subVectors(doc.vertices[fv[2]], doc.vertices[fv[0]]);
    cr.crossVectors(e1, e2);
    if (cr.lengthSq() > 1e-10) n.add(cr.normalize());
  }
  if (n.lengthSq() > 1e-10) return n.normalize();
  return new THREE.Vector3(0, 1, 0);
}

function displaceNodes(indices, amount, along = 'radial') {
  const list = Array.from(indices).filter(i => i >= 0 && i < doc.vertices.length);
  if (list.length === 0) {
    showToast('Select at least one node first');
    return 0;
  }
  pushUndoSnapshot();
  const avgNorm = along === 'normal' ? computeSelectionAverageNormal(list) : null;
  const dir = new THREE.Vector3();

  for (const vi of list) {
    const v = doc.vertices[vi];
    if (along === 'x') dir.set(1, 0, 0);
    else if (along === 'y') dir.set(0, 1, 0);
    else if (along === 'z') dir.set(0, 0, 1);
    else if (along === 'normal' && avgNorm) dir.copy(avgNorm);
    else {
      dir.copy(v);
      if (dir.lengthSq() > 1e-10) dir.normalize();
      else dir.set(0, 1, 0);
    }
    v.addScaledVector(dir, amount);
  }
  updateAllTransformsAndColors();
  markDirty();
  return list.length;
}

function smoothSelectedNodes(factor = 0.35) {
  if (selectedNodes.size === 0) {
    showToast('Select at least one node first');
    return;
  }
  pushUndoSnapshot();
  const nextPos = new Map();
  for (const vi of selectedNodes) {
    const nbs = Array.from(doc.vertAdj[vi] || []);
    if (nbs.length === 0) continue;
    const avg = new THREE.Vector3();
    for (const nb of nbs) avg.add(doc.vertices[nb]);
    avg.divideScalar(nbs.length);
    nextPos.set(vi, doc.vertices[vi].clone().lerp(avg, factor));
  }
  for (const [vi, p] of nextPos.entries()) doc.vertices[vi].copy(p);
  updateAllTransformsAndColors();
  markDirty();
}

/**
 * AlignToPlane('XY' | 'XZ' | 'ZY'):
 * Active when all vertices of at least one polygon are selected.
 * Rotates the mesh around the origin so the selected polygon's outward normal
 * aligns with +Z (XY), +Y (XZ), or +X (ZY).
 */
function alignToPlane(plane, opts = {}) {
  const fullFaces = getFullySelectedFaces();
  if (fullFaces.length === 0) {
    showToast(`Select all vertices of a polygon to use Align${plane}()`);
    return { ok: false, plane, alignedFaces: 0 };
  }

  const avgNormal = new THREE.Vector3();
  for (const f of fullFaces) {
    const { normal } = computePolygonPlane(doc.faces[f]);
    avgNormal.add(normal);
  }
  if (avgNormal.lengthSq() < 1e-12) {
    showToast('Selected polygon has degenerate normal');
    return { ok: false, plane, alignedFaces: 0 };
  }
  avgNormal.normalize();

  const planeCfg = {
    XY: { target: new THREE.Vector3(0, 0, 1), flipAxis: new THREE.Vector3(0, 1, 0), axisKey: 'z', axisLabel: '+Z' },
    XZ: { target: new THREE.Vector3(0, 1, 0), flipAxis: new THREE.Vector3(1, 0, 0), axisKey: 'y', axisLabel: '+Y' },
    ZY: { target: new THREE.Vector3(1, 0, 0), flipAxis: new THREE.Vector3(0, 1, 0), axisKey: 'x', axisLabel: '+X' }
  }[plane] || { target: new THREE.Vector3(0, 0, 1), flipAxis: new THREE.Vector3(0, 1, 0), axisKey: 'z', axisLabel: '+Z' };

  const q = new THREE.Quaternion();
  const dot = avgNormal.dot(planeCfg.target);
  if (dot < -0.999999) {
    q.setFromAxisAngle(planeCfg.flipAxis, Math.PI);
  } else if (dot < 0.999999) {
    q.setFromUnitVectors(avgNormal, planeCfg.target);
  }

  pushUndoSnapshot();
  for (let i = 0; i < doc.vertices.length; i++) {
    doc.vertices[i].applyQuaternion(q);
  }

  if (opts && (opts.moveToZ0 || opts.moveToPlane0)) {
    let sum = 0, count = 0;
    for (const f of fullFaces) {
      for (const vi of doc.faces[f]) { sum += doc.vertices[vi][planeCfg.axisKey]; count++; }
    }
    const avg = count > 0 ? sum / count : 0;
    for (let i = 0; i < doc.vertices.length; i++) doc.vertices[i][planeCfg.axisKey] -= avg;
  }

  updateAllTransformsAndColors();
  markDirty();
  showToast(`Aligned ${fullFaces.length} polygon${fullFaces.length === 1 ? '' : 's'} to ${plane} plane (normal → ${planeCfg.axisLabel})`);
  return { ok: true, plane, alignedFaces: fullFaces.length };
}

function alignXY(opts = {}) { return alignToPlane('XY', opts); }
function alignXZ(opts = {}) { return alignToPlane('XZ', opts); }
function alignZY(opts = {}) { return alignToPlane('ZY', opts); }

/**
 * RecenterInX / Y / Z:
 * Translates all mesh vertices along the chosen axis so the bounding-box center
 * of the selected nodes (or the entire mesh if no nodes are selected) lies at 0.
 */
function recenterInAxis(axis) {
  if (doc.vertices.length === 0) return { ok: false, axis, offset: 0 };
  const useSelection = selectedNodes.size > 0;
  const indices = useSelection
    ? Array.from(selectedNodes).filter(i => i >= 0 && i < doc.vertices.length)
    : Array.from({ length: doc.vertices.length }, (_, i) => i);

  let minV = Infinity, maxV = -Infinity;
  for (const vi of indices) {
    const val = doc.vertices[vi][axis];
    if (val < minV) minV = val;
    if (val > maxV) maxV = val;
  }
  const center = (minV + maxV) * 0.5;
  if (Math.abs(center) < 1e-7) {
    showToast(`Already centered in ${axis.toUpperCase()}`);
    return { ok: true, axis, offset: 0 };
  }

  pushUndoSnapshot();
  for (let i = 0; i < doc.vertices.length; i++) {
    doc.vertices[i][axis] -= center;
  }
  updateAllTransformsAndColors();
  markDirty();
  const scope = useSelection ? ' (from selection)' : '';
  showToast(`Recentered in ${axis.toUpperCase()}${scope} (${(-center).toFixed(4)})`);
  return { ok: true, axis, offset: +(-center).toFixed(5) };
}

function recenterInX() { return recenterInAxis('x'); }
function recenterInY() { return recenterInAxis('y'); }
function recenterInZ() { return recenterInAxis('z'); }

/**
 * Axis translation helpers (moveUp / moveDown / moveLeft / moveRight / moveForward / moveBack):
 * Translates the selected nodes (or the entire mesh if no nodes are selected) by `step`
 * along the RGB world axes (+Y/-Y, -X/+X, +Z/-Z).
 */
function getAxisStep(overrideStep) {
  if (typeof overrideStep === 'number' && Number.isFinite(overrideStep)) return Math.abs(overrideStep);
  const el = document.getElementById('axis-step');
  const v = el ? parseFloat(el.value) : 0.10;
  return Number.isFinite(v) && v !== 0 ? Math.abs(v) : 0.10;
}

function translateAxis(dx, dy, dz, label) {
  if (doc.vertices.length === 0) return { ok: false, moved: 0 };
  const useSelection = selectedNodes.size > 0;
  const indices = useSelection
    ? Array.from(selectedNodes).filter(i => i >= 0 && i < doc.vertices.length)
    : Array.from({ length: doc.vertices.length }, (_, i) => i);

  pushUndoSnapshot();
  for (const vi of indices) {
    doc.vertices[vi].x += dx;
    doc.vertices[vi].y += dy;
    doc.vertices[vi].z += dz;
  }
  updateAllTransformsAndColors();
  markDirty();
  const scope = useSelection ? `${indices.length} selected node${indices.length === 1 ? '' : 's'}` : 'mesh';
  showToast(`Moved ${scope} ${label}`);
  return { ok: true, moved: indices.length, delta: [+dx.toFixed(5), +dy.toFixed(5), +dz.toFixed(5)] };
}

function moveUp(step)      { const s = getAxisStep(step); return translateAxis(0,  s, 0, `Up (+Y ${s.toFixed(2)})`); }
function moveDown(step)    { const s = getAxisStep(step); return translateAxis(0, -s, 0, `Down (-Y ${s.toFixed(2)})`); }
function moveLeft(step)    { const s = getAxisStep(step); return translateAxis(-s, 0, 0, `Left (-X ${s.toFixed(2)})`); }
function moveRight(step)   { const s = getAxisStep(step); return translateAxis( s, 0, 0, `Right (+X ${s.toFixed(2)})`); }
function moveForward(step) { const s = getAxisStep(step); return translateAxis(0, 0,  s, `Forward (+Z ${s.toFixed(2)})`); }
function moveBack(step)    { const s = getAxisStep(step); return translateAxis(0, 0, -s, `Back (-Z ${s.toFixed(2)})`); }

/**
 * FlipX / FlipY / FlipZ:
 * Mirrors the selected nodes (or the entire mesh if no nodes are selected) across the
 * X=0, Y=0, or Z=0 plane, reversing winding on fully flipped polygons so outward normals
 * remain consistent.
 */
function flipAxis(axis) {
  if (doc.vertices.length === 0) return { ok: false, axis, flipped: 0 };
  const flipAll = selectedNodes.size === 0 || selectedNodes.size === doc.vertices.length;
  const indices = flipAll
    ? Array.from({ length: doc.vertices.length }, (_, i) => i)
    : Array.from(selectedNodes).filter(i => i >= 0 && i < doc.vertices.length);

  pushUndoSnapshot();
  for (const vi of indices) {
    doc.vertices[vi][axis] = -doc.vertices[vi][axis];
  }

  let reversedFaces = 0;
  if (flipAll) {
    for (let f = 0; f < doc.faces.length; f++) {
      doc.faces[f].reverse();
      reversedFaces++;
    }
  } else {
    for (let f = 0; f < doc.faces.length; f++) {
      const fv = doc.faces[f];
      if (fv.length >= 3 && fv.every(vi => selectedNodes.has(vi))) {
        fv.reverse();
        reversedFaces++;
      }
    }
  }

  updateAllTransformsAndColors();
  markDirty();
  const scope = flipAll ? 'mesh' : `${indices.length} selected node${indices.length === 1 ? '' : 's'}`;
  showToast(`Flipped ${scope} across ${axis.toUpperCase()}=0`);
  return { ok: true, axis, flipped: indices.length, reversedFaces };
}

function flipX() { return flipAxis('x'); }
function flipY() { return flipAxis('y'); }
function flipZ() { return flipAxis('z'); }

const COPLANAR_PLANE_TOL = 1e-3;
const COPLANAR_NORMAL_DOT = 0.9992;

function computePolygonPlane(fv) {
  const k = fv.length;
  const centroid = new THREE.Vector3();
  const normal = new THREE.Vector3();
  for (let i = 0; i < k; i++) {
    const cur = doc.vertices[fv[i]];
    const nxt = doc.vertices[fv[(i + 1) % k]];
    centroid.add(cur);
    normal.x += (cur.y - nxt.y) * (cur.z + nxt.z);
    normal.y += (cur.z - nxt.z) * (cur.x + nxt.x);
    normal.z += (cur.x - nxt.x) * (cur.y + nxt.y);
  }
  centroid.divideScalar(Math.max(1, k));
  if (normal.lengthSq() > 1e-12) normal.normalize();
  return { centroid, normal };
}

function getPolygonPlanarityError(fv) {
  if (fv.length <= 3) return 0;
  const { centroid, normal } = computePolygonPlane(fv);
  if (normal.lengthSq() < 1e-12) return 0;
  let maxErr = 0;
  const d = new THREE.Vector3();
  for (let i = 0; i < fv.length; i++) {
    d.subVectors(doc.vertices[fv[i]], centroid);
    const dist = Math.abs(d.dot(normal));
    if (dist > maxErr) maxErr = dist;
  }
  return maxErr;
}

function areFacesCoplanar(fvA, fvB, dotTol = COPLANAR_NORMAL_DOT, planeTol = COPLANAR_PLANE_TOL) {
  const pA = computePolygonPlane(fvA);
  const pB = computePolygonPlane(fvB);
  if (pA.normal.lengthSq() < 1e-12 || pB.normal.lengthSq() < 1e-12) return false;
  if (pA.normal.dot(pB.normal) < dotTol) return false;
  const d = new THREE.Vector3();
  for (let i = 0; i < fvB.length; i++) {
    d.subVectors(doc.vertices[fvB[i]], pA.centroid);
    if (Math.abs(d.dot(pA.normal)) > planeTol) return false;
  }
  return true;
}

function areNodesCoplanar(nodeIds = selectedNodes, planeTol = COPLANAR_PLANE_TOL) {
  const V = doc.vertices.length;
  const list = Array.from(new Set(Array.from(nodeIds).filter(i => Number.isInteger(i) && i >= 0 && i < V)));
  const barycenter = new THREE.Vector3();
  if (list.length < 3) {
    return { coplanar: false, count: list.length, barycenter, maxErr: Infinity };
  }
  for (const vi of list) barycenter.add(doc.vertices[vi]);
  barycenter.divideScalar(list.length);

  // Pick a well-conditioned triangle (p0, p1, p2) to define the plane
  const p0 = doc.vertices[list[0]];
  let p1 = p0;
  let bestDistSq = -1;
  for (let i = 1; i < list.length; i++) {
    const p = doc.vertices[list[i]];
    const dSq = p.distanceToSquared(p0);
    if (dSq > bestDistSq) { bestDistSq = dSq; p1 = p; }
  }
  if (bestDistSq < 1e-12) {
    return { coplanar: true, count: list.length, barycenter, maxErr: 0 };
  }

  const e1 = new THREE.Vector3().subVectors(p1, p0);
  const e2 = new THREE.Vector3();
  const cr = new THREE.Vector3();
  const bestNormal = new THREE.Vector3();
  let bestCrossSq = 0;
  for (let i = 1; i < list.length; i++) {
    e2.subVectors(doc.vertices[list[i]], p0);
    cr.crossVectors(e1, e2);
    const cSq = cr.lengthSq();
    if (cSq > bestCrossSq) { bestCrossSq = cSq; bestNormal.copy(cr); }
  }
  if (bestCrossSq < 1e-12) {
    // Collinear points always lie in a common plane
    return { coplanar: true, count: list.length, barycenter, maxErr: 0 };
  }

  bestNormal.normalize();
  let maxErr = 0;
  const d = new THREE.Vector3();
  for (const vi of list) {
    d.subVectors(doc.vertices[vi], barycenter);
    const err = Math.abs(d.dot(bestNormal));
    if (err > maxErr) maxErr = err;
  }
  return { coplanar: maxErr <= planeTol, count: list.length, barycenter, maxErr };
}

/**
 * AddBaricenterVertex(on selected coplanar set):
 * Adds a detached vertex at the barycenter of 3+ selected coplanar nodes and selects it.
 */
function addBaricenterVertex(nodeIds = selectedNodes, planeTol = COPLANAR_PLANE_TOL) {
  const check = areNodesCoplanar(nodeIds, planeTol);
  if (check.count < 3) {
    showToast('Select at least 3 coplanar nodes for AddBaricenterVertex()');
    return { ok: false, error: 'need_at_least_3_nodes' };
  }
  if (!check.coplanar) {
    showToast(`Selected nodes are not coplanar (max err ${check.maxErr.toFixed(4)})`);
    return { ok: false, error: 'not_coplanar', maxErr: +check.maxErr.toFixed(5) };
  }

  pushUndoSnapshot();
  const newId = doc.vertices.length;
  doc.vertices.push(check.barycenter.clone());

  selectedNodes.clear();
  selectedNodes.add(newId);
  hoveredNode = -1;
  hoveredLink = -1;
  hoveredFace = -1;
  rebuildVisuals();
  markDirty();

  const p = check.barycenter;
  showToast(`Added detached vertex #${newId} at barycenter of ${check.count} coplanar nodes`);
  return {
    ok: true,
    nodeId: newId,
    fromCount: check.count,
    pos: [+p.x.toFixed(5), +p.y.toFixed(5), +p.z.toFixed(5)]
  };
}

function tryMergeFacesAcrossEdge(fvA, fvB, u, v) {
  const kA = fvA.length, kB = fvB.length;
  let iA = -1, revA = false;
  for (let i = 0; i < kA; i++) {
    const a0 = fvA[i], a1 = fvA[(i + 1) % kA];
    if (a0 === u && a1 === v) { iA = i; revA = false; break; }
    if (a0 === v && a1 === u) { iA = i; revA = true; break; }
  }
  if (iA === -1) return null;
  const dirU = revA ? v : u;
  const dirV = revA ? u : v;

  // In consistently wound manifold meshes, fB traverses the shared edge in opposite direction (dirV -> dirU)
  let iB = -1;
  for (let j = 0; j < kB; j++) {
    if (fvB[j] === dirV && fvB[(j + 1) % kB] === dirU) { iB = j; break; }
  }
  if (iB === -1) return null;

  const merged = [];
  for (let step = 1; step <= kA; step++) {
    merged.push(fvA[(iA + step) % kA]);
  }
  for (let step = 2; step < kB; step++) {
    merged.push(fvB[(iB + step) % kB]);
  }

  // Reject if faces shared additional vertices (would create a pinch/hole)
  if (merged.length < 3 || new Set(merged).size !== merged.length) return null;
  return merged;
}

function splitPolygonAtIndices(fv, idxA, idxB) {
  const k = fv.length;
  const i0 = Math.min(idxA, idxB);
  const i1 = Math.max(idxA, idxB);
  const poly1 = [];
  for (let i = i0; i <= i1; i++) poly1.push(fv[i]);
  const poly2 = [];
  for (let i = i1; i < k; i++) poly2.push(fv[i]);
  for (let i = 0; i <= i0; i++) poly2.push(fv[i]);
  return [poly1, poly2];
}

function hasExistingEdge(u, v) {
  return Boolean(doc.vertAdj[u] && doc.vertAdj[u].has(v));
}

function findBestSplitDiagonal(fv, allowedSet = null) {
  const k = fv.length;
  if (k < 4) return null;
  let best = null;

  for (let i = 0; i < k; i++) {
    const u = fv[i];
    if (allowedSet && !allowedSet.has(u)) continue;
    for (let j = i + 2; j < k; j++) {
      if (i === 0 && j === k - 1) continue; // adjacent wrap-around edge
      const v = fv[j];
      if (allowedSet && !allowedSet.has(v)) continue;
      if (hasExistingEdge(u, v)) continue;

      const [p1, p2] = splitPolygonAtIndices(fv, i, j);
      const err = Math.max(getPolygonPlanarityError(p1), getPolygonPlanarityError(p2));
      const len = doc.vertices[u].distanceTo(doc.vertices[v]);

      if (!best || err < best.err - 1e-6 || (Math.abs(err - best.err) <= 1e-6 && len < best.len)) {
        best = { i, j, u, v, p1, p2, err, len };
      }
    }
  }
  return best;
}

function collectNonPlanarSplitVertices(fv, planeTol, outSet) {
  if (fv.length <= 3) return;
  if (getPolygonPlanarityError(fv) <= planeTol) return;
  const best = findBestSplitDiagonal(fv, null);
  if (!best) return;
  outSet.add(best.u);
  outSet.add(best.v);
  collectNonPlanarSplitVertices(best.p1, planeTol, outSet);
  collectNonPlanarSplitVertices(best.p2, planeTol, outSet);
}

/**
 * DeleteCoPlanarLinks(on selected VertexesWithACoplanarLink):
 * Removes edges whose endpoints are both selected and whose 2 incident faces are coplanar,
 * merging those two faces into a single polygon.
 */
function deleteCoPlanarLinks(nodeIds = selectedNodes) {
  const selSet = new Set(nodeIds);
  if (selSet.size < 2) {
    showToast('Select at least 2 vertices connected by a coplanar link');
    return 0;
  }

  let deletedCount = 0;
  let snapshotTaken = false;

  while (true) {
    // Map undirected edges to their incident face indices
    const edgeToFaces = new Map();
    for (let f = 0; f < doc.faces.length; f++) {
      const fv = doc.faces[f];
      const k = fv.length;
      for (let i = 0; i < k; i++) {
        const u = fv[i], v = fv[(i + 1) % k];
        const key = u < v ? `${u}_${v}` : `${v}_${u}`;
        let list = edgeToFaces.get(key);
        if (!list) { list = { u, v, faces: [] }; edgeToFaces.set(key, list); }
        list.faces.push(f);
      }
    }

    let mergedOne = false;
    for (const entry of edgeToFaces.values()) {
      if (entry.faces.length !== 2) continue;
      if (!selSet.has(entry.u) || !selSet.has(entry.v)) continue;
      const [fA, fB] = entry.faces;
      if (fA === fB) continue;
      if (!areFacesCoplanar(doc.faces[fA], doc.faces[fB])) continue;

      const merged = tryMergeFacesAcrossEdge(doc.faces[fA], doc.faces[fB], entry.u, entry.v);
      if (!merged) continue;

      if (!snapshotTaken) {
        pushUndoSnapshot();
        snapshotTaken = true;
      }
      const hi = Math.max(fA, fB);
      const lo = Math.min(fA, fB);
      doc.faces[lo] = merged;
      doc.faces.splice(hi, 1);
      deletedCount++;
      mergedOne = true;
      break;
    }

    if (!mergedOne) break;
  }

  if (deletedCount > 0) {
    rebuildVisuals();
    markDirty();
    showToast(`Deleted ${deletedCount} coplanar link${deletedCount === 1 ? '' : 's'}`);
  } else {
    showToast('No deletable coplanar links found among selected vertices');
  }
  return deletedCount;
}

/**
 * AddCoPlanarLink(on selected CoPlanarVertexes):
 * Splits polygons that contain non-adjacent selected vertices by inserting diagonal link(s):
 *  - If selected vertices form an inscribed loop/chord with unselected vertices between them
 *    (e.g. 5 peaks around a 10-gon star hole, or 2 opposite corners of a quad), connects
 *    consecutive selected vertices around the polygon perimeter without over-triangulating
 *    the resulting flat central polygon.
 *  - If all vertices of a non-planar polygon are selected (e.g. from CoPlanarityCheck()),
 *    falls back to the best planarity-restoring diagonal.
 */
function addCoPlanarLink(nodeIds = selectedNodes) {
  const selSet = new Set(nodeIds);
  if (selSet.size < 2) {
    showToast('Select at least 2 non-adjacent vertices on a polygon');
    return 0;
  }

  let addedCount = 0;
  let snapshotTaken = false;
  let guard = 0;

  while (guard++ < 256) {
    let splitOne = false;

    for (let f = 0; f < doc.faces.length; f++) {
      const fv = doc.faces[f];
      const k = fv.length;
      if (k < 4) continue;

      const selIdx = [];
      for (let i = 0; i < k; i++) {
        if (selSet.has(fv[i])) selIdx.push(i);
      }
      if (selIdx.length < 2) continue;

      let splitChoice = null;

      // 1) Perimeter ear-cut between consecutive selected vertices that have unselected vertex(es) between them
      let bestEarSpan = Infinity;
      let bestEarLen = Infinity;
      for (let s = 0; s < selIdx.length; s++) {
        const idxA = selIdx[s];
        const idxB = selIdx[(s + 1) % selIdx.length];
        const span = (idxB - idxA + k) % k;
        if (span <= 1 || span >= k - 1) continue; // already adjacent edge along polygon
        const u = fv[idxA];
        const v = fv[idxB];
        if (hasExistingEdge(u, v)) continue;

        const len = doc.vertices[u].distanceTo(doc.vertices[v]);
        if (span < bestEarSpan || (span === bestEarSpan && len < bestEarLen)) {
          bestEarSpan = span;
          bestEarLen = len;
          const [p1, p2] = splitPolygonAtIndices(fv, idxA, idxB);
          splitChoice = { u, v, p1, p2 };
        }
      }

      // 2) Fallback: if all vertices of a non-planar polygon are selected, pick best planarity-restoring diagonal
      if (!splitChoice && getPolygonPlanarityError(fv) > COPLANAR_PLANE_TOL) {
        const best = findBestSplitDiagonal(fv, selSet);
        if (best) splitChoice = best;
      }

      if (!splitChoice) continue;

      if (!snapshotTaken) {
        pushUndoSnapshot();
        snapshotTaken = true;
      }
      doc.faces.splice(f, 1, splitChoice.p1, splitChoice.p2);
      if (doc.vertAdj[splitChoice.u]) doc.vertAdj[splitChoice.u].add(splitChoice.v);
      if (doc.vertAdj[splitChoice.v]) doc.vertAdj[splitChoice.v].add(splitChoice.u);
      addedCount++;
      splitOne = true;
      break;
    }

    if (!splitOne) break;
  }

  if (addedCount > 0) {
    rebuildVisuals();
    markDirty();
    showToast(`Added ${addedCount} coplanar link${addedCount === 1 ? '' : 's'}`);
  } else {
    showToast('No valid coplanar diagonal found among selected vertices');
  }
  return addedCount;
}

/**
 * CoPlanarityCheck():
 * Inspects all polygons with 4+ vertices and selects all vertices that need a link
 * between them to restore coplanarity.
 */
function coPlanarityCheck(planeTol = COPLANAR_PLANE_TOL) {
  const flaggedVerts = new Set();
  let nonPlanarFaces = 0;

  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    if (fv.length < 4) continue;
    if (getPolygonPlanarityError(fv) > planeTol) {
      nonPlanarFaces++;
      collectNonPlanarSplitVertices(fv, planeTol, flaggedVerts);
    }
  }

  selectedNodes.clear();
  for (const vi of flaggedVerts) selectedNodes.add(vi);
  updateAllTransformsAndColors();

  if (nonPlanarFaces === 0) {
    showToast('CoPlanarityCheck: all polygons are coplanar ✓');
  } else {
    showToast(`CoPlanarityCheck: ${nonPlanarFaces} non-planar poly${nonPlanarFaces === 1 ? '' : 's'} → selected ${flaggedVerts.size} nodes`);
  }
  return { nonPlanarFaces, selectedNodes: Array.from(flaggedVerts).sort((a, b) => a - b) };
}

/**
 * DeleteNodes(on selected nodes):
 * Removes the selected vertices and their incident faces, extracts the exact CCW
 * boundary loop(s) of each resulting hole, and caps each loop with a single polygon
 * (the minimum possible polygon count while preserving watertightness).
 */
function deleteNodes(nodeIds = selectedNodes) {
  const V = doc.vertices.length;
  const delSet = new Set(Array.from(nodeIds).filter(i => Number.isInteger(i) && i >= 0 && i < V));
  if (delSet.size === 0) {
    showToast('Select at least one node to delete');
    return { deletedNodes: 0, removedFaces: 0, addedFaces: 0 };
  }
  if (V - delSet.size < 3) {
    showToast('Cannot delete: mesh needs at least 3 remaining nodes');
    return { deletedNodes: 0, removedFaces: 0, addedFaces: 0 };
  }

  const survivingFaces = [];
  const removedFaces = [];
  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    if (fv.some(v => delSet.has(v))) removedFaces.push(fv);
    else survivingFaces.push(fv.slice());
  }

  if (removedFaces.length === 0) {
    showToast('Selected nodes are not attached to any polygons');
    return { deletedNodes: 0, removedFaces: 0, addedFaces: 0 };
  }

  // Collect directed half-edges from removed faces; cancel opposite interior pairs
  const directed = new Set();
  for (const fv of removedFaces) {
    const k = fv.length;
    for (let i = 0; i < k; i++) {
      const u = fv[i];
      const v = fv[(i + 1) % k];
      const revKey = `${v}_${u}`;
      if (directed.has(revKey)) {
        directed.delete(revKey);
      } else {
        directed.add(`${u}_${v}`);
      }
    }
  }

  // Build adjacency for remaining outer boundary edges (excluding any deleted endpoint)
  const outEdges = new Map(); // u -> number[]
  const edgePool = new Set();
  for (const key of directed) {
    const [uStr, vStr] = key.split('_');
    const u = Number(uStr), v = Number(vStr);
    if (delSet.has(u) || delSet.has(v) || u === v) continue;
    edgePool.add(key);
    if (!outEdges.has(u)) outEdges.set(u, []);
    outEdges.get(u).push(v);
  }

  // Trace minimal simple boundary cycles (1 polygon per hole loop)
  const capPolys = [];
  const usedEdges = new Set();

  for (const startKey of edgePool) {
    if (usedEdges.has(startKey)) continue;
    const [sU, sV] = startKey.split('_').map(Number);
    usedEdges.add(startKey);

    const path = [sU, sV];
    const indexInPath = new Map([[sU, 0], [sV, 1]]);
    let cur = sV;
    let guard = 0;

    while (guard++ <= edgePool.size + 2) {
      const nexts = outEdges.get(cur) || [];
      let picked = -1;
      // Prefer closing back to sU if available
      for (const nxt of nexts) {
        if (nxt === sU && !usedEdges.has(`${cur}_${nxt}`)) {
          picked = nxt;
          break;
        }
      }
      if (picked === -1) {
        for (const nxt of nexts) {
          if (!usedEdges.has(`${cur}_${nxt}`)) {
            picked = nxt;
            break;
          }
        }
      }
      if (picked === -1) break;

      usedEdges.add(`${cur}_${picked}`);
      if (picked === sU) {
        if (path.length >= 3) capPolys.push(path);
        break;
      }
      if (indexInPath.has(picked)) {
        // Pinch vertex: extract the closed sub-loop cleanly and continue
        const cutIdx = indexInPath.get(picked);
        const subLoop = path.slice(cutIdx);
        if (subLoop.length >= 3) capPolys.push(subLoop);
        path.length = cutIdx + 1;
        indexInPath.clear();
        for (let i = 0; i < path.length; i++) indexInPath.set(path[i], i);
        cur = picked;
      } else {
        indexInPath.set(picked, path.length);
        path.push(picked);
        cur = picked;
      }
    }
  }

  const nextFacesRaw = survivingFaces.concat(capPolys);
  if (nextFacesRaw.length === 0) {
    showToast('Cannot delete: would leave 0 polygons');
    return { deletedNodes: 0, removedFaces: 0, addedFaces: 0 };
  }

  pushUndoSnapshot();

  // Compact vertex list (drop deleted & any orphaned vertices) and remap indices
  const usedVerts = new Set();
  for (const fv of nextFacesRaw) {
    for (const vi of fv) usedVerts.add(vi);
  }
  const oldToNew = new Map();
  const newVertices = [];
  for (let i = 0; i < V; i++) {
    if (!delSet.has(i) && usedVerts.has(i)) {
      oldToNew.set(i, newVertices.length);
      newVertices.push(doc.vertices[i]);
    }
  }

  doc.vertices = newVertices;
  doc.faces = nextFacesRaw.map(fv => fv.map(vi => oldToNew.get(vi)));

  // Remap NamedSets so surviving node references stay accurate
  for (const [name, list] of Object.entries(doc.namedSets)) {
    doc.namedSets[name] = list
      .filter(vi => oldToNew.has(vi))
      .map(vi => oldToNew.get(vi))
      .sort((a, b) => a - b);
  }

  selectedNodes.clear();
  hoveredNode = -1;
  hoveredLink = -1;
  hoveredFace = -1;
  rebuildVisuals();
  renderNamedSetsUI();
  markDirty();

  const deletedCount = V - newVertices.length;
  showToast(`Deleted ${deletedCount} node${deletedCount === 1 ? '' : 's'} (${removedFaces.length} → ${capPolys.length} poly${capPolys.length === 1 ? '' : 's'})`);
  return { deletedNodes: deletedCount, removedFaces: removedFaces.length, addedFaces: capPolys.length };
}

/**
 * SplitLink(on selected links):
 * Splits every edge whose two endpoints are both selected by inserting a midpoint node
 * into all incident polygons (preserving CCW winding & watertightness), then selects
 * the newly created midpoint node(s).
 */
function splitLink(nodeIds = selectedNodes) {
  const selSet = new Set(nodeIds);
  if (selSet.size < 2) {
    showToast('Select a link (or 2 connected nodes) to split');
    return { splitLinks: 0, newNodes: [] };
  }

  const targetEdges = [];
  for (let e = 0; e < doc.edges.length; e++) {
    const [u, v] = doc.edges[e];
    if (selSet.has(u) && selSet.has(v)) {
      targetEdges.push([u, v]);
    }
  }

  if (targetEdges.length === 0) {
    showToast('No links found between selected nodes');
    return { splitLinks: 0, newNodes: [] };
  }

  pushUndoSnapshot();

  const edgeMidMap = new Map();
  const newNodeIds = [];
  for (const [u, v] of targetEdges) {
    const key = u < v ? `${u}_${v}` : `${v}_${u}`;
    if (edgeMidMap.has(key)) continue;
    const mid = new THREE.Vector3().addVectors(doc.vertices[u], doc.vertices[v]).multiplyScalar(0.5);
    const midId = doc.vertices.length;
    doc.vertices.push(mid);
    edgeMidMap.set(key, midId);
    newNodeIds.push(midId);
  }

  // Insert each midpoint node into every incident polygon along the split edge
  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    const k = fv.length;
    let changed = false;
    const nextFv = [];
    for (let i = 0; i < k; i++) {
      const a = fv[i];
      const b = fv[(i + 1) % k];
      nextFv.push(a);
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const midId = edgeMidMap.get(key);
      if (midId !== undefined) {
        nextFv.push(midId);
        changed = true;
      }
    }
    if (changed) doc.faces[f] = nextFv;
  }

  selectedNodes.clear();
  for (const nid of newNodeIds) selectedNodes.add(nid);
  hoveredNode = -1;
  hoveredLink = -1;
  hoveredFace = -1;
  rebuildVisuals();
  markDirty();

  showToast(`Split ${newNodeIds.length} link${newNodeIds.length === 1 ? '' : 's'} (+${newNodeIds.length} node${newNodeIds.length === 1 ? '' : 's'})`);
  return { splitLinks: newNodeIds.length, newNodes: newNodeIds };
}

// --- Modal Helpers ---
function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }
document.querySelectorAll('[data-close]').forEach(btn => {
  btn.addEventListener('click', () => closeModal(btn.dataset.close));
});

async function showOpenModal() {
  openModal('modal-open');
  const elList = document.getElementById('open-list');
  const elSearch = document.getElementById('open-search');
  elList.innerHTML = '<div class="text-xs text-slate-500 p-4 text-center">Loading saved meshes...</div>';
  try {
    const resp = await fetch('/api/meshes');
    const data = await resp.json();
    const items = data.meshes || [];
    const render = () => {
      const q = elSearch.value.trim().toLowerCase();
      const filtered = items.filter(m =>
        !q || m.id.toLowerCase().includes(q) || (m.title || '').toLowerCase().includes(q)
      );
      if (!filtered.length) {
        elList.innerHTML = '<div class="text-xs text-slate-500 p-4 text-center">No saved meshes found.</div>';
        return;
      }
      elList.innerHTML = '';
      for (const m of filtered) {
        const row = document.createElement('div');
        row.className = 'ms-list-item';
        row.innerHTML = `
          <div style="min-width:0;flex:1;">
            <div class="mono text-xs font-semibold text-slate-100">${m.id}</div>
            <div class="text-[11px] text-slate-400 truncate">${m.title || m.id}</div>
          </div>
          <span class="mono text-[10px] px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30">${m.format || 'mesh'}</span>
        `;
        row.addEventListener('click', async () => {
          closeModal('modal-open');
          await openMeshById(m.id);
        });
        elList.appendChild(row);
      }
    };
    elSearch.oninput = render;
    elSearch.value = '';
    render();
    elSearch.focus();
  } catch (err) {
    elList.innerHTML = `<div class="text-xs text-rose-400 p-4">Failed: ${err.message}</div>`;
  }
}

async function showNewFromExistingModal() {
  openModal('modal-new-from');
  const elList = document.getElementById('newfrom-list');
  const elSearch = document.getElementById('newfrom-search');
  elList.innerHTML = '<div class="text-xs text-slate-500 p-4 text-center">Loading sources...</div>';

  const sources = [];
  // 1) Stored custom meshes
  try {
    const resp = await fetch('/api/meshes');
    if (resp.ok) {
      const data = await resp.json();
      for (const m of (data.meshes || [])) {
        sources.push({ kind: 'saved', id: m.id, label: m.title || m.id, badge: `saved · ${m.format || 'mesh'}` });
      }
    }
  } catch (_) {}

  // 2) Built-in presets
  for (const p of Object.values(MESH_PRESETS)) {
    if (p.type === 'custom') continue;
    sources.push({ kind: 'preset', id: p.id, label: p.label, badge: 'preset' });
  }

  const render = () => {
    const q = elSearch.value.trim().toLowerCase();
    const filtered = sources.filter(s => !q || s.id.toLowerCase().includes(q) || s.label.toLowerCase().includes(q));
    elList.innerHTML = '';
    for (const s of filtered) {
      const row = document.createElement('div');
      row.className = 'ms-list-item';
      row.innerHTML = `
        <div style="min-width:0;flex:1;">
          <div class="mono text-xs font-semibold text-slate-100">${s.id}</div>
          <div class="text-[11px] text-slate-400 truncate">${s.label}</div>
        </div>
        <span class="mono text-[10px] px-2 py-0.5 rounded-full ${s.kind === 'saved' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-slate-700/60 text-slate-300 border-slate-600/40'} border">${s.badge}</span>
      `;
      row.addEventListener('click', async () => {
        closeModal('modal-new-from');
        try {
          if (s.kind === 'saved') {
            const r = await fetch(`/api/meshes/${encodeURIComponent(s.id)}`);
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            registerCustomMesh(await r.json());
          }
          const topo = buildTopologyByPreset(s.id);
          loadFromTopology(topo, {
            id: `${s.id}_copy`,
            title: `${s.label} (Copy)`,
            isSavedOnServer: false
          });
          showToast(`Created new mesh from ${s.id}`);
        } catch (err) {
          showToast(`Clone failed: ${err.message}`);
        }
      });
      elList.appendChild(row);
    }
  };
  elSearch.oninput = render;
  elSearch.value = '';
  render();
  elSearch.focus();
}

function showNewModal() {
  document.getElementById('new-id').value = `mesh_${Math.floor(Math.random() * 900 + 100)}`;
  document.getElementById('new-title').value = 'New Mesh';
  openModal('modal-new');
  document.getElementById('new-id').focus();
}

function showSaveAsModal() {
  document.getElementById('saveas-id').value = doc.isSavedOnServer ? `${doc.id}_copy` : doc.id;
  document.getElementById('saveas-title').value = doc.title;
  openModal('modal-save-as');
  document.getElementById('saveas-id').focus();
}

async function triggerSave() {
  if (!doc.isSavedOnServer) {
    showSaveAsModal();
    return;
  }
  await saveMeshToId(elInpId.value || doc.id, elInpTitle.value || doc.title);
}

// --- Wire Toolbar & Sidebar Controls ---
document.getElementById('btn-ms-new').addEventListener('click', showNewModal);
document.getElementById('btn-ms-new-from').addEventListener('click', showNewFromExistingModal);
document.getElementById('btn-ms-open').addEventListener('click', showOpenModal);
document.getElementById('btn-ms-save').addEventListener('click', triggerSave);
document.getElementById('btn-ms-save-as').addEventListener('click', showSaveAsModal);
document.getElementById('btn-ms-undo').addEventListener('click', undo);
document.getElementById('btn-ms-reset-cam').addEventListener('click', () => {
  meshGroup.quaternion.identity();
  targetZoom = 6.2;
  requestRender();
});

document.getElementById('btn-new-confirm').addEventListener('click', () => {
  const id = sanitizeId(document.getElementById('new-id').value) || 'new_mesh';
  const title = document.getElementById('new-title').value.trim() || id;
  const starter = document.getElementById('new-starter').value;
  closeModal('modal-new');
  const topo = buildTopologyByPreset(starter);
  loadFromTopology(topo, { id, title, isSavedOnServer: false });
  showToast(`Created new mesh "${id}"`);
});

document.getElementById('btn-saveas-confirm').addEventListener('click', async () => {
  const id = sanitizeId(document.getElementById('saveas-id').value);
  const title = document.getElementById('saveas-title').value.trim();
  if (!id) { showToast('Enter a valid mesh ID'); return; }
  const ok = await saveMeshToId(id, title);
  if (ok) closeModal('modal-save-as');
});

elInpId.addEventListener('input', () => { doc.id = sanitizeId(elInpId.value) || doc.id; markDirty(); });
elInpTitle.addEventListener('input', () => { doc.title = elInpTitle.value; markDirty(); });

// Display toggles
const btnTogNodes = document.getElementById('tog-nodes');
const btnTogLinks = document.getElementById('tog-links');
const btnTogPolys = document.getElementById('tog-polys');
const btnTogOrigin = document.getElementById('tog-origin');

btnTogNodes.addEventListener('click', () => {
  showNodes = !showNodes;
  btnTogNodes.classList.toggle('active', showNodes);
  if (nodeInstMesh) nodeInstMesh.visible = showNodes;
  requestRender();
});
btnTogLinks.addEventListener('click', () => {
  showLinks = !showLinks;
  btnTogLinks.classList.toggle('active', showLinks);
  if (linkInstMesh) linkInstMesh.visible = showLinks;
  requestRender();
});
btnTogPolys.addEventListener('click', () => {
  showPolys = !showPolys;
  btnTogPolys.classList.toggle('active', showPolys);
  if (polyMesh) polyMesh.visible = showPolys;
  requestRender();
});
btnTogOrigin.addEventListener('click', () => {
  showOrigin = !showOrigin;
  btnTogOrigin.classList.toggle('active', showOrigin);
  if (originAxes) originAxes.visible = showOrigin;
  requestRender();
});

// NamedSet controls
document.getElementById('btn-ns-add').addEventListener('click', () => {
  elNsModalInfo.textContent = `Save current selection (${selectedNodes.size} node${selectedNodes.size === 1 ? '' : 's'}) as a NamedSet.`;
  elNsNameInput.value = '';
  openModal('modal-named-set');
  elNsNameInput.focus();
});

document.getElementById('btn-ns-confirm').addEventListener('click', () => {
  if (addNamedSet(elNsNameInput.value, selectedNodes)) {
    closeModal('modal-named-set');
  }
});

elNsNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    if (addNamedSet(elNsNameInput.value, selectedNodes)) {
      closeModal('modal-named-set');
    }
  }
});

elNsSelect.addEventListener('change', () => updateNamedSetStatus());
elBtnNsUse.addEventListener('click', () => {
  if (elNsSelect.value) useNamedSetAsSelection(elNsSelect.value);
});
elBtnNsDelete.addEventListener('click', () => {
  if (elNsSelect.value) deleteNamedSet(elNsSelect.value);
});

// Combine NamedSets (AND / OR / XOR) modal controls
const elNsOpName = document.getElementById('ns-op-name');
const elNsOpType = document.getElementById('ns-op-type');
const elNsOpList = document.getElementById('ns-op-list');
const elNsOpPreview = document.getElementById('ns-op-preview');
const elNsOpSelectRes = document.getElementById('ns-op-select-res');
const elBtnNsOpConfirm = document.getElementById('btn-ns-op-confirm');
const nsOpChosen = new Set();

function updateCombineModalState() {
  const op = elNsOpType.value;
  const chosen = Array.from(nsOpChosen);
  const name = elNsOpName.value.trim();
  const calc = computeNamedSetOp(op, chosen);

  if (!calc.ok) {
    elNsOpPreview.textContent = calc.error;
    elNsOpPreview.className = 'mono text-[11px] text-amber-300 bg-slate-900/70 border border-slate-800 rounded-lg px-2.5 py-1.5';
    elBtnNsOpConfirm.disabled = true;
    return;
  }

  elNsOpPreview.textContent = `${op}(${chosen.join(', ')}) → ${calc.nodes.length} node${calc.nodes.length === 1 ? '' : 's'}`;
  elNsOpPreview.className = 'mono text-[11px] text-emerald-300 bg-slate-900/70 border border-emerald-500/30 rounded-lg px-2.5 py-1.5';
  elBtnNsOpConfirm.disabled = !name || isBuiltinNamedSet(name);
}

function showCombineNamedSetsModal() {
  syncAllNamedSet();
  nsOpChosen.clear();
  elNsOpName.value = '';
  elNsOpList.innerHTML = '';

  const customNames = Object.keys(doc.namedSets).filter(n => !isBuiltinNamedSet(n)).sort();
  const names = [BUILTIN_ALL_SET, BUILTIN_NONE_SET, ...customNames];

  if (names.length < 2) {
    showToast('Create at least one custom NamedSet first (need 2+ sets to combine)');
    return;
  }

  for (const name of names) {
    const row = document.createElement('label');
    row.className = 'ms-list-item';
    row.innerHTML = `
      <span class="flex items-center gap-2 min-w-0 flex-1">
        <input type="checkbox" class="accent-violet-400" value="${name}" />
        <span class="mono text-xs font-semibold text-slate-100 truncate">${name}</span>
      </span>
      <span class="mono text-[10px] text-slate-400">${doc.namedSets[name].length} nodes</span>
    `;
    const cb = row.querySelector('input');
    cb.addEventListener('change', () => {
      if (cb.checked) nsOpChosen.add(name);
      else nsOpChosen.delete(name);
      updateCombineModalState();
    });
    elNsOpList.appendChild(row);
  }

  openModal('modal-named-set-op');
  updateCombineModalState();
  elNsOpName.focus();
}

document.getElementById('btn-ns-combine').addEventListener('click', showCombineNamedSetsModal);
elNsOpType.addEventListener('change', updateCombineModalState);
elNsOpName.addEventListener('input', updateCombineModalState);
elBtnNsOpConfirm.addEventListener('click', () => {
  const res = combineNamedSets(elNsOpName.value, elNsOpType.value, Array.from(nsOpChosen), {
    selectResult: elNsOpSelectRes.checked
  });
  if (res.ok) closeModal('modal-named-set-op');
});
elNsOpName.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !elBtnNsOpConfirm.disabled) {
    e.preventDefault();
    elBtnNsOpConfirm.click();
  }
});

elNodeScale.addEventListener('input', () => {
  nodeScaleMult = parseFloat(elNodeScale.value);
  elNodeScaleVal.textContent = `${nodeScaleMult.toFixed(1)}×`;
  updateAllTransformsAndColors();
});

// Selection buttons
document.getElementById('btn-sel-grow').addEventListener('click', () => {
  const add = [];
  for (const vi of selectedNodes) {
    for (const nb of (doc.vertAdj[vi] || [])) add.push(nb);
  }
  for (const vi of add) selectedNodes.add(vi);
  updateAllTransformsAndColors();
});
document.getElementById('btn-sel-shrink').addEventListener('click', () => {
  const rem = [];
  for (const vi of selectedNodes) {
    const nbs = doc.vertAdj[vi] || [];
    for (const nb of nbs) {
      if (!selectedNodes.has(nb)) { rem.push(vi); break; }
    }
  }
  for (const vi of rem) selectedNodes.delete(vi);
  updateAllTransformsAndColors();
});
document.getElementById('btn-sel-all').addEventListener('click', () => {
  for (let v = 0; v < doc.vertices.length; v++) selectedNodes.add(v);
  updateAllTransformsAndColors();
});
document.getElementById('btn-sel-invert').addEventListener('click', () => {
  for (let v = 0; v < doc.vertices.length; v++) {
    if (selectedNodes.has(v)) selectedNodes.delete(v);
    else selectedNodes.add(v);
  }
  updateAllTransformsAndColors();
});
document.getElementById('btn-sel-clear').addEventListener('click', () => {
  selectedNodes.clear();
  updateAllTransformsAndColors();
});

// Sculpt buttons
document.getElementById('btn-sculpt-out').addEventListener('click', () => {
  const step = Math.abs(parseFloat(document.getElementById('sculpt-step').value) || 0.08);
  const along = document.getElementById('sculpt-axis').value;
  displaceNodes(selectedNodes, step, along);
});
document.getElementById('btn-sculpt-in').addEventListener('click', () => {
  const step = Math.abs(parseFloat(document.getElementById('sculpt-step').value) || 0.08);
  const along = document.getElementById('sculpt-axis').value;
  displaceNodes(selectedNodes, -step, along);
});
document.getElementById('btn-sculpt-smooth').addEventListener('click', () => smoothSelectedNodes(0.35));
elBtnAlignXY.addEventListener('click', () => alignXY());
elBtnAlignXZ.addEventListener('click', () => alignXZ());
elBtnAlignZY.addEventListener('click', () => alignZY());
document.getElementById('btn-recenter-x').addEventListener('click', () => recenterInX());
document.getElementById('btn-recenter-y').addEventListener('click', () => recenterInY());
document.getElementById('btn-recenter-z').addEventListener('click', () => recenterInZ());
document.getElementById('btn-move-up').addEventListener('click', () => moveUp());
document.getElementById('btn-move-down').addEventListener('click', () => moveDown());
document.getElementById('btn-move-left').addEventListener('click', () => moveLeft());
document.getElementById('btn-move-right').addEventListener('click', () => moveRight());
document.getElementById('btn-move-fwd').addEventListener('click', () => moveForward());
document.getElementById('btn-move-back').addEventListener('click', () => moveBack());
document.getElementById('btn-flip-x').addEventListener('click', () => flipX());
document.getElementById('btn-flip-y').addEventListener('click', () => flipY());
document.getElementById('btn-flip-z').addEventListener('click', () => flipZ());
document.getElementById('btn-split-link').addEventListener('click', () => splitLink());
document.getElementById('btn-delete-nodes').addEventListener('click', () => deleteNodes());
elBtnAddBarycenter.addEventListener('click', () => addBaricenterVertex());
document.getElementById('btn-coplanar-check').addEventListener('click', () => coPlanarityCheck());
document.getElementById('btn-coplanar-add').addEventListener('click', () => addCoPlanarLink());
document.getElementById('btn-coplanar-del').addEventListener('click', () => deleteCoPlanarLinks());

// --- AI Chat Context & Direct Mesh Studio Actions ---
function buildAiStudioContext() {
  const V = doc.vertices.length;
  const E = doc.edges.length;
  const F = doc.faces.length;
  const selArr = Array.from(selectedNodes).sort((a, b) => a - b);
  const fullFaces = getFullySelectedFaces();

  const sideHist = {};
  for (const fv of doc.faces) sideHist[fv.length] = (sideHist[fv.length] || 0) + 1;

  // Selection centroid & detailed node list (cap at 48 nodes to keep tokens tidy)
  let selCentroid = null;
  if (selArr.length > 0) {
    const c = new THREE.Vector3();
    for (const vi of selArr) c.add(doc.vertices[vi]);
    c.divideScalar(selArr.length);
    selCentroid = [+c.x.toFixed(4), +c.y.toFixed(4), +c.z.toFixed(4)];
  }

  const selNodeDetails = selArr.slice(0, 48).map(vi => {
    const v = doc.vertices[vi];
    return { id: vi, pos: [+v.x.toFixed(4), +v.y.toFixed(4), +v.z.toFixed(4)] };
  });

  const ctx = {
    mode: 'Net3 Detached Mesh Studio',
    mesh: {
      id: doc.id,
      title: doc.title,
      savedOnServer: doc.isSavedOnServer,
      unsavedChanges: doc.dirty,
      nodeCount: V,
      linkCount: E,
      polygonCount: F,
      polygonSidesHistogram: sideHist,
      avgEdgeLen: +doc.avgEdgeLen.toFixed(4)
    },
    selection: {
      selectedNodeCount: selArr.length,
      selectedNodeIds: selArr.slice(0, 120),
      selectionCentroid: selCentroid,
      selectedNodesSample: selNodeDetails,
      fullySelectedFaceIds: fullFaces.slice(0, 120)
    },
    namedSets: Object.fromEntries(
      Object.entries(doc.namedSets).map(([name, nodes]) => [
        name,
        { count: nodes.length, nodes: nodes.slice(0, 120), selectionIsSubset: isSubsetOf(name, selectedNodes) }
      ])
    ),
    meshStudioActions: [
      '{"op":"select_nodes","mode":"set|add|remove|clear|grow","nodes":[0,1,2]}',
      '{"op":"add_named_set","name":"my_set","nodes":[0,1,2]}',
      '{"op":"combine_named_sets","name":"out_set","operator":"AND|OR|XOR","sets":["setA","setB"],"selectResult":true}',
      '{"op":"delete_named_set","name":"my_set"}',
      '{"op":"use_named_set","name":"my_set"}',
      '{"op":"align_xy"}',
      '{"op":"align_xz"}',
      '{"op":"align_zy"}',
      '{"op":"recenter_x"}',
      '{"op":"recenter_y"}',
      '{"op":"recenter_z"}',
      '{"op":"move_up","step":0.1}',
      '{"op":"move_down","step":0.1}',
      '{"op":"move_left","step":0.1}',
      '{"op":"move_right","step":0.1}',
      '{"op":"move_forward","step":0.1}',
      '{"op":"move_back","step":0.1}',
      '{"op":"flip_x"}',
      '{"op":"flip_y"}',
      '{"op":"flip_z"}',
      '{"op":"split_link","nodes":[0,1]}',
      '{"op":"delete_nodes","nodes":[0]}',
      '{"op":"add_baricenter_vertex","nodes":[0,1,2]}',
      '{"op":"coplanarity_check"}',
      '{"op":"add_coplanar_link","nodes":[0,2]}',
      '{"op":"delete_coplanar_links","nodes":[0,1]}',
      '{"op":"displace_selected","along":"radial|normal|x|y|z","amount":-0.25,"falloff":"flat|bowl|smooth"}',
      '{"op":"set_vertices","updates":[{"id":0,"pos":[x,y,z]}]}',
      '{"op":"replace_mesh","vertices":[[x,y,z],...],"faces":[[i0,i1,i2],...]}',
      '{"op":"save_mesh","id":"optional_new_id","title":"optional_title"}'
    ]
  };
  return `Live Mesh Studio Context:\n${JSON.stringify(ctx, null, 2)}`;
}

async function handleStudioAiAction(action) {
  const op = action.op;

  if (op === 'align_xy') {
    return alignXY({ moveToPlane0: Boolean(action.moveToZ0 || action.moveToPlane0) });
  }
  if (op === 'align_xz') {
    return alignXZ({ moveToPlane0: Boolean(action.moveToY0 || action.moveToPlane0) });
  }
  if (op === 'align_zy') {
    return alignZY({ moveToPlane0: Boolean(action.moveToX0 || action.moveToPlane0) });
  }
  if (op === 'recenter_x') return recenterInX();
  if (op === 'recenter_y') return recenterInY();
  if (op === 'recenter_z') return recenterInZ();
  if (op === 'move_up') return moveUp(action.step);
  if (op === 'move_down') return moveDown(action.step);
  if (op === 'move_left') return moveLeft(action.step);
  if (op === 'move_right') return moveRight(action.step);
  if (op === 'move_forward') return moveForward(action.step);
  if (op === 'move_back') return moveBack(action.step);
  if (op === 'flip_x') return flipX();
  if (op === 'flip_y') return flipY();
  if (op === 'flip_z') return flipZ();

  if (op === 'split_link') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    const res = splitLink(nodes);
    return { ok: res.splitLinks > 0, ...res };
  }

  if (op === 'delete_nodes') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    const res = deleteNodes(nodes);
    return { ok: res.deletedNodes > 0, ...res };
  }

  if (op === 'add_baricenter_vertex') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    const tol = typeof action.tol === 'number' ? action.tol : COPLANAR_PLANE_TOL;
    return addBaricenterVertex(nodes, tol);
  }

  if (op === 'add_named_set') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    const ok = addNamedSet(action.name, nodes);
    return { ok, name: action.name, count: ok ? (doc.namedSets[action.name] || []).length : 0 };
  }

  if (op === 'combine_named_sets') {
    return combineNamedSets(action.name, action.operator || action.opType, action.sets, {
      selectResult: Boolean(action.selectResult)
    });
  }

  if (op === 'delete_named_set') {
    const ok = deleteNamedSet(action.name);
    return { ok, deleted: action.name };
  }

  if (op === 'use_named_set') {
    const ok = useNamedSetAsSelection(action.name);
    return { ok, name: action.name, selectedNodeCount: selectedNodes.size };
  }

  if (op === 'coplanarity_check') {
    const res = coPlanarityCheck(typeof action.tol === 'number' ? action.tol : COPLANAR_PLANE_TOL);
    return { ok: true, ...res };
  }

  if (op === 'add_coplanar_link') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    const added = addCoPlanarLink(nodes);
    return { ok: added > 0, addedLinks: added };
  }

  if (op === 'delete_coplanar_links') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    const deleted = deleteCoPlanarLinks(nodes);
    return { ok: deleted > 0, deletedLinks: deleted };
  }

  if (op === 'select_nodes') {
    const mode = action.mode || 'set';
    const nodes = Array.isArray(action.nodes) ? action.nodes : [];
    if (mode === 'clear') {
      selectedNodes.clear();
    } else if (mode === 'grow') {
      const add = [];
      for (const vi of selectedNodes) for (const nb of (doc.vertAdj[vi] || [])) add.push(nb);
      for (const vi of add) selectedNodes.add(vi);
    } else if (mode === 'set') {
      selectedNodes.clear();
      for (const vi of nodes) if (vi >= 0 && vi < doc.vertices.length) selectedNodes.add(vi);
    } else if (mode === 'add') {
      for (const vi of nodes) if (vi >= 0 && vi < doc.vertices.length) selectedNodes.add(vi);
    } else if (mode === 'remove') {
      for (const vi of nodes) selectedNodes.delete(vi);
    }
    updateAllTransformsAndColors();
    return { ok: true, selectedNodeCount: selectedNodes.size };
  }

  if (op === 'displace_selected') {
    const amount = typeof action.amount === 'number' ? action.amount : -0.2;
    const along = action.along || 'radial';
    const falloff = action.falloff || 'flat';
    const list = Array.from(selectedNodes);
    if (list.length === 0) return { ok: false, error: 'no_nodes_selected' };

    pushUndoSnapshot();
    const center = new THREE.Vector3();
    for (const vi of list) center.add(doc.vertices[vi]);
    center.divideScalar(list.length);

    let maxD = 1e-6;
    const dists = new Map();
    for (const vi of list) {
      const d = doc.vertices[vi].distanceTo(center);
      dists.set(vi, d);
      if (d > maxD) maxD = d;
    }

    const avgNorm = along === 'normal' ? computeSelectionAverageNormal(list) : null;
    const dir = new THREE.Vector3();
    for (const vi of list) {
      const t = Math.min(1, dists.get(vi) / maxD);
      let w = 1.0;
      if (falloff === 'smooth') w = 0.5 * (1 + Math.cos(Math.PI * t));
      else if (falloff === 'bowl') w = Math.sqrt(Math.max(0, 1 - t * t));

      const v = doc.vertices[vi];
      if (along === 'x') dir.set(1, 0, 0);
      else if (along === 'y') dir.set(0, 1, 0);
      else if (along === 'z') dir.set(0, 0, 1);
      else if (along === 'normal' && avgNorm) dir.copy(avgNorm);
      else dir.copy(v).normalize();

      v.addScaledVector(dir, amount * w);
    }
    updateAllTransformsAndColors();
    markDirty();
    return { ok: true, displaced: list.length, along, amount, falloff };
  }

  if (op === 'set_vertices' && Array.isArray(action.updates)) {
    pushUndoSnapshot();
    let count = 0;
    for (const u of action.updates) {
      if (u && Number.isInteger(u.id) && u.id >= 0 && u.id < doc.vertices.length && Array.isArray(u.pos) && u.pos.length === 3) {
        doc.vertices[u.id].set(Number(u.pos[0]), Number(u.pos[1]), Number(u.pos[2]));
        count++;
      }
    }
    updateAllTransformsAndColors();
    markDirty();
    return { ok: true, updatedVertices: count };
  }

  if (op === 'replace_mesh' && Array.isArray(action.vertices) && Array.isArray(action.faces)) {
    const verts = action.vertices.map(v => new THREE.Vector3(v[0], v[1], v[2]));
    const rawPolys = action.faces.map(fv => fv.map(i => verts[i]).filter(Boolean)).filter(p => p.length >= 3);
    if (rawPolys.length === 0) return { ok: false, error: 'no_valid_faces' };
    const topo = buildPolygonTopology(rawPolys, { forceConvexOutward: false, weldPrecision: 1e4 });
    loadFromTopology(topo, {
      id: action.id || doc.id,
      title: action.title || doc.title,
      isSavedOnServer: false
    });
    return { ok: true, nodes: doc.vertices.length, polygons: doc.faces.length };
  }

  if (op === 'save_mesh') {
    const ok = await saveMeshToId(action.id || doc.id, action.title || doc.title);
    return { ok, id: doc.id };
  }

  return null; // fall through to standard Net3 API handler in ai_chat.js
}

// Mount AI Architect Chat
let aiChat = null;

async function boot() {
  initThree();

  aiChat = mountAiChat({
    startMinimized: false,
    getLevelId: () => `mesh:${doc.id}`,
    getContext: buildAiStudioContext,
    executeCustomAction: handleStudioAiAction
  });

  // Expose NamedSet & selection helpers for console / future localized ops
  window.meshStudio = {
    addNamedSet,
    combineNamedSets,
    deleteNamedSet,
    useNamedSetAsSelection,
    isSubsetOf,
    alignXY,
    alignXZ,
    alignZY,
    recenterInX,
    recenterInY,
    recenterInZ,
    moveUp,
    moveDown,
    moveLeft,
    moveRight,
    moveForward,
    moveBack,
    flipX,
    flipY,
    flipZ,
    splitLink,
    deleteNodes,
    addBaricenterVertex,
    deleteCoPlanarLinks,
    addCoPlanarLink,
    coPlanarityCheck,
    getNamedSets: () => doc.namedSets,
    getSelection: () => Array.from(selectedNodes)
  };

  // Load mesh from ?mesh=<id> if provided, else start with a clean Icosahedron
  const params = new URLSearchParams(window.location.search);
  const initMeshId = params.get('mesh');
  if (initMeshId) {
    if (MESH_PRESETS[initMeshId] && MESH_PRESETS[initMeshId].type !== 'custom') {
      const topo = buildTopologyByPreset(initMeshId);
      loadFromTopology(topo, { id: `${initMeshId}_edit`, title: `${MESH_PRESETS[initMeshId].label} (Edit)`, isSavedOnServer: false });
    } else {
      await openMeshById(initMeshId);
    }
  } else {
    const topo = buildTopologyByPreset('ico_20');
    loadFromTopology(topo, { id: 'untitled_ico', title: 'Untitled Icosahedron', isSavedOnServer: false });
  }
}

window.addEventListener('load', boot);
