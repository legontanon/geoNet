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
const elBtnSplitInPolys = document.getElementById('btn-split-in-polys');
const elSplitPolysSides = document.getElementById('split-polys-sides');
const elBtnSplitFacetTris = document.getElementById('btn-split-facet-tris');
const elSplitLinkParts = document.getElementById('split-link-parts');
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
const elMarquee = document.getElementById('marquee-box');
const elLassoSvg = document.getElementById('lasso-svg');
const elLassoPoly = document.getElementById('lasso-poly');
const elBtnAddLine = document.getElementById('btn-add-line');
const elBtnCoplanarize = document.getElementById('btn-coplanarize');
const elBtnExtrudeTri = document.getElementById('btn-extrude-tri');
const elBtnRedrawSkin = document.getElementById('btn-redraw-skin');
const elBtnDeleteSkin = document.getElementById('btn-delete-skin');
const elBtnWeldDups = document.getElementById('btn-weld-dups');
const elBtnFixWinding = document.getElementById('btn-fix-winding');
const elScaleFactor = document.getElementById('scale-factor');
const elExtSegments = document.getElementById('ext-segments');
const elExtTwist = document.getElementById('ext-twist');
const elExtDistance = document.getElementById('ext-distance');
const elExtInfo = document.getElementById('ext-info');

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
  freeLines: [], // Array<[u, v]> standalone links added via addLine()
  vertAdj: [],  // Array<Set<number>> vertex adjacency
  faceTriToFace: [],
  skinRenderTris: [],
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

  if (!Array.isArray(doc.freeLines)) doc.freeLines = [];
  for (let i = 0; i < doc.freeLines.length; i++) {
    const [u, v] = doc.freeLines[i];
    if (u === v || u < 0 || v < 0 || u >= V || v >= V) continue;
    vertAdj[u].add(v);
    vertAdj[v].add(u);
    const key = u < v ? `${u}_${v}` : `${v}_${u}`;
    if (!edgeMap.has(key)) {
      edgeMap.set(key, 2); // standalone lines do not count as open polygon boundary edges
      edges.push([u, v]);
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

  // 3) Polygons: Ear-clipped transparentish skin triangles (no concave webbing)
  doc.skinRenderTris = computeSkinRenderTris();
  const totalTris = doc.skinRenderTris.length;
  const positions = new Float32Array(totalTris * 9);
  const colors = new Float32Array(totalTris * 9);
  doc.faceTriToFace = new Int32Array(totalTris);
  for (let tIdx = 0; tIdx < totalTris; tIdx++) {
    doc.faceTriToFace[tIdx] = doc.skinRenderTris[tIdx].f;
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

  // Update transparentish polygons (ear-clipped skinRenderTris)
  if (polyMesh && Array.isArray(doc.skinRenderTris)) {
    const posAttr = polyMesh.geometry.attributes.position;
    const colAttr = polyMesh.geometry.attributes.color;
    for (let tIdx = 0; tIdx < doc.skinRenderTris.length; tIdx++) {
      const { f, tri } = doc.skinRenderTris[tIdx];
      const fv = doc.faces[f];
      if (!fv) continue;

      let selCount = 0;
      for (let i = 0; i < fv.length; i++) if (selectedNodes.has(fv[i])) selCount++;

      if (f === hoveredFace) _tmpCol.copy(STUDIO_COLORS.polyHover);
      else if (selCount === fv.length) _tmpCol.copy(STUDIO_COLORS.polySelected);
      else if (selCount > 0) _tmpCol.copy(STUDIO_COLORS.polyPartial);
      else _tmpCol.copy(STUDIO_COLORS.polyIdle);

      const v0 = doc.vertices[tri[0]];
      const v1 = doc.vertices[tri[1]];
      const v2 = doc.vertices[tri[2]];
      if (!v0 || !v1 || !v2) continue;
      const vi = tIdx * 3;
      posAttr.setXYZ(vi,     v0.x * MESH_SCALE, v0.y * MESH_SCALE, v0.z * MESH_SCALE);
      posAttr.setXYZ(vi + 1, v1.x * MESH_SCALE, v1.y * MESH_SCALE, v1.z * MESH_SCALE);
      posAttr.setXYZ(vi + 2, v2.x * MESH_SCALE, v2.y * MESH_SCALE, v2.z * MESH_SCALE);
      colAttr.setXYZ(vi,     _tmpCol.r, _tmpCol.g, _tmpCol.b);
      colAttr.setXYZ(vi + 1, _tmpCol.r, _tmpCol.g, _tmpCol.b);
      colAttr.setXYZ(vi + 2, _tmpCol.r, _tmpCol.g, _tmpCol.b);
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
  if (elBtnSplitInPolys) {
    elBtnSplitInPolys.disabled = nSel < 3;
  }
  if (elBtnSplitFacetTris) {
    const canSplitFacet = fullFaces.some(f => doc.faces[f].length >= 4) ||
      (fullFaces.length > 0 && selectedNodes.size > Math.min(...fullFaces.map(f => doc.faces[f].length)));
    elBtnSplitFacetTris.disabled = !canSplitFacet;
  }
  const isCoplanar = nSel >= 3 && areNodesCoplanar(selectedNodes).coplanar;
  if (elBtnAddBarycenter) elBtnAddBarycenter.disabled = !isCoplanar;
  if (elBtnAddLine) elBtnAddLine.disabled = nSel !== 2;
  if (elBtnCoplanarize) elBtnCoplanarize.disabled = nSel < 3;
  if (elBtnExtrudeTri) elBtnExtrudeTri.disabled = !isCoplanar;
  if (elBtnDeleteSkin) elBtnDeleteSkin.disabled = noFullFace;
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

const COPLANAR_PLANE_TOL = 1e-3;
const COPLANAR_NORMAL_DOT = 0.998;

function renderNamedSetsUI(selectName = null) {
  syncAllNamedSet();
  const prev = selectName !== null ? selectName : elNsSelect.value;
  const customNames = Object.keys(doc.namedSets).filter(n => !isBuiltinNamedSet(n)).sort();
  const names = [BUILTIN_ALL_SET, BUILTIN_NONE_SET, ...customNames];

  elNsSelect.innerHTML = names.map(n => {
    const cnt = (doc.namedSets[n] || []).length;
    const tag = isBuiltinNamedSet(n) ? ' · auto' : '';
    return `<option value="${n}">${n} (${cnt} nodes${tag})</option>`;
  }).join('');

  elNsSelect.value = names.includes(prev) ? prev : BUILTIN_ALL_SET;
  updateNamedSetStatus();
}

function updateNamedSetStatus() {
  const chosen = elNsSelect.value;
  const exists = Boolean(chosen && Array.isArray(doc.namedSets[chosen]));
  elBtnNsUse.disabled = !exists;
  elBtnNsDelete.disabled = !exists || isBuiltinNamedSet(chosen);
  if (!exists) {
    elNsStatus.textContent = 'Save selections as NamedSets for reuse & localized ops.';
    return;
  }
  const sub = isSubsetOf(chosen, selectedNodes);
  elNsStatus.textContent = `isSubsetOf("${chosen}"): ${sub ? 'true ✓' : 'false'} (${doc.namedSets[chosen].length} nodes)`;
}

function computeNamedSetOp(operator, setNames) {
  const op = String(operator || 'AND').toUpperCase();
  const list = Array.isArray(setNames) ? setNames.filter(n => Array.isArray(doc.namedSets[n])) : [];
  if (op === 'XOR') {
    if (list.length !== 2) return { ok: false, error: 'XOR requires exactly 2 NamedSets.' };
    const a = new Set(doc.namedSets[list[0]]);
    const b = new Set(doc.namedSets[list[1]]);
    const out = [];
    for (const v of a) if (!b.has(v)) out.push(v);
    for (const v of b) if (!a.has(v)) out.push(v);
    out.sort((x, y) => x - y);
    return { ok: true, nodes: out };
  }
  if (list.length < 2) return { ok: false, error: `${op} requires at least 2 NamedSets.` };
  if (op === 'AND') {
    let cur = new Set(doc.namedSets[list[0]]);
    for (let i = 1; i < list.length; i++) {
      const next = new Set(doc.namedSets[list[i]]);
      cur = new Set([...cur].filter(v => next.has(v)));
    }
    return { ok: true, nodes: Array.from(cur).sort((x, y) => x - y) };
  }
  if (op === 'OR') {
    const out = new Set();
    for (const n of list) for (const v of doc.namedSets[n]) out.add(v);
    return { ok: true, nodes: Array.from(out).sort((x, y) => x - y) };
  }
  return { ok: false, error: `Unknown operator: ${op}` };
}

function combineNamedSets(name, operator, setNames, { selectResult = false } = {}) {
  const cleanName = String(name || '').trim();
  if (!cleanName || isBuiltinNamedSet(cleanName)) {
    showToast('Enter a valid custom name for the combined NamedSet');
    return { ok: false, error: 'invalid_name' };
  }
  const calc = computeNamedSetOp(operator, setNames);
  if (!calc.ok) {
    showToast(calc.error);
    return calc;
  }
  doc.namedSets[cleanName] = calc.nodes;
  renderNamedSetsUI(cleanName);
  markDirty();
  if (selectResult) {
    useNamedSetAsSelection(cleanName);
  } else {
    showToast(`Created NamedSet "${cleanName}" (${calc.nodes.length} nodes)`);
  }
  return { ok: true, name: cleanName, count: calc.nodes.length, nodes: calc.nodes };
}

// --- Document Lifecycle (Dirty, Undo, Load, Open, Save) ---
function syncDocHeader() {
  elDocId.textContent = doc.id || 'untitled';
  elDocTitleHdr.textContent = doc.title || doc.id || 'Untitled Mesh';
  elDocDirty.classList.toggle('hidden', !doc.dirty);
  if (elInpId.value !== doc.id) elInpId.value = doc.id;
  if (elInpTitle.value !== doc.title) elInpTitle.value = doc.title;
  if (elBtnUndo) elBtnUndo.disabled = undoStack.length === 0;
}

function markDirty(isDirty = true) {
  doc.dirty = Boolean(isDirty);
  syncDocHeader();
}

function pushUndoSnapshot() {
  undoStack.push({
    vertices: doc.vertices.map(v => v.clone()),
    faces: doc.faces.map(fv => fv.slice()),
    freeLines: (doc.freeLines || []).map(e => e.slice()),
    namedSets: Object.fromEntries(
      Object.entries(doc.namedSets).map(([k, arr]) => [k, arr.slice()])
    ),
    selection: Array.from(selectedNodes)
  });
  if (undoStack.length > 40) undoStack.shift();
  if (elBtnUndo) elBtnUndo.disabled = false;
}

function undo() {
  const snap = undoStack.pop();
  if (!snap) return false;
  doc.vertices = snap.vertices;
  doc.faces = snap.faces;
  doc.freeLines = (snap.freeLines || []).map(e => e.slice());
  doc.namedSets = snap.namedSets || {};
  selectedNodes.clear();
  for (const vi of snap.selection) {
    if (vi >= 0 && vi < doc.vertices.length) selectedNodes.add(vi);
  }
  hoveredNode = -1;
  hoveredLink = -1;
  hoveredFace = -1;
  rebuildVisuals();
  syncDocHeader();
  showToast('Undid last mesh edit');
  return true;
}

function loadFromTopology(topo, { id = 'untitled_mesh', title = 'Untitled Mesh', isSavedOnServer = false, namedSets = null } = {}) {
  doc.id = sanitizeId(id) || 'untitled_mesh';
  doc.title = title || doc.id;
  doc.isSavedOnServer = Boolean(isSavedOnServer);
  doc.dirty = !isSavedOnServer;
  doc.vertices = topo.vertices.map(v => v.clone());
  doc.faces = topo.faces.map(fv => fv.slice());
  doc.namedSets = {};
  if (namedSets && typeof namedSets === 'object') {
    for (const [k, arr] of Object.entries(namedSets)) {
      if (isBuiltinNamedSet(k) || !Array.isArray(arr)) continue;
      doc.namedSets[k] = arr.filter(i => Number.isInteger(i) && i >= 0 && i < doc.vertices.length);
    }
  }
  selectedNodes.clear();
  undoStack.length = 0;
  hoveredNode = -1;
  hoveredLink = -1;
  hoveredFace = -1;
  rebuildVisuals();
  syncDocHeader();
  if (aiChat) aiChat.setLevelId(`mesh:${doc.id}`);
}

async function openMeshById(meshId) {
  const cleanId = sanitizeId(meshId);
  if (!cleanId) return false;
  try {
    const resp = await fetch(`/api/meshes/${encodeURIComponent(cleanId)}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const spec = await resp.json();
    registerCustomMesh(spec);

    if (spec.format === 'polygons' && Array.isArray(spec.vertices) && Array.isArray(spec.faces)) {
      doc.id = spec.id || cleanId;
      doc.title = spec.title || doc.id;
      doc.isSavedOnServer = true;
      doc.dirty = false;
      doc.vertices = spec.vertices.map(v => new THREE.Vector3(Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0));
      doc.faces = spec.faces.map(fv => fv.slice());
      doc.freeLines = Array.isArray(spec.lines)
        ? spec.lines.filter(e => Array.isArray(e) && e.length === 2).map(e => [Number(e[0]), Number(e[1])])
        : [];
      doc.namedSets = {};
      if (spec.namedSets && typeof spec.namedSets === 'object') {
        for (const [k, arr] of Object.entries(spec.namedSets)) {
          if (isBuiltinNamedSet(k) || !Array.isArray(arr)) continue;
          doc.namedSets[k] = arr.filter(i => Number.isInteger(i) && i >= 0 && i < doc.vertices.length);
        }
      }
      selectedNodes.clear();
      undoStack.length = 0;
      hoveredNode = -1;
      hoveredLink = -1;
      hoveredFace = -1;
      rebuildVisuals();
      syncDocHeader();
      if (aiChat) aiChat.setLevelId(`mesh:${doc.id}`);
    } else {
      const topo = buildTopologyByPreset(spec.id || cleanId);
      loadFromTopology(topo, {
        id: spec.id || cleanId,
        title: spec.title || cleanId,
        isSavedOnServer: true,
        namedSets: spec.namedSets || null
      });
    }
    const openWeld = weldDuplicateNodes({ silent: true, recordUndo: false });
    if (openWeld.merged > 0 || openWeld.removedFaces > 0) {
      doc.dirty = true;
      syncDocHeader();
    }
    const weldNote = openWeld.merged > 0
      ? ` (welded ${openWeld.merged} dup node${openWeld.merged === 1 ? '' : 's'}${openWeld.removedFaces > 0 ? `, dropped ${openWeld.removedFaces} sliver face${openWeld.removedFaces === 1 ? '' : 's'}` : ''})`
      : '';
    showToast(`Opened mesh "${doc.id}"${weldNote}`);
    return true;
  } catch (err) {
    showToast(`Open failed: ${err.message}`);
    return false;
  }
}

async function saveMeshToId(id, title) {
  const cleanId = sanitizeId(id || doc.id);
  if (!cleanId) {
    showToast('Invalid mesh ID');
    return false;
  }
  const cleanTitle = String(title || doc.title || cleanId).trim() || cleanId;
  const weldRes = weldDuplicateNodes({ silent: true, recordUndo: false });
  redrawSkin({ silent: true, cleanFaces: true });
  const windingFix = fixFaceWinding({ silent: true, recordUndo: false });
  syncAllNamedSet();

  const payload = {
    id: cleanId,
    kind: 'mesh',
    title: cleanTitle,
    format: 'polygons',
    vertices: doc.vertices.map(v => [+v.x.toFixed(6), +v.y.toFixed(6), +v.z.toFixed(6)]),
    faces: doc.faces.map(fv => fv.slice()),
    lines: doc.freeLines.map(e => e.slice()),
    namedSets: doc.namedSets
  };

  try {
    const resp = await fetch(`/api/meshes/${encodeURIComponent(cleanId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    doc.id = cleanId;
    doc.title = cleanTitle;
    doc.isSavedOnServer = true;
    doc.dirty = false;
    registerCustomMesh(payload);
    syncDocHeader();
    if (aiChat) aiChat.setLevelId(`mesh:${doc.id}`);
    const notes = [];
    if (weldRes.merged > 0) notes.push(`welded ${weldRes.merged} dup node${weldRes.merged === 1 ? '' : 's'}`);
    if (windingFix.flipped > 0) notes.push(`fixed ${windingFix.flipped} inverted face${windingFix.flipped === 1 ? '' : 's'}`);
    const fixNote = notes.length > 0 ? ` (${notes.join(', ')})` : '';
    showToast(`Saved mesh "${cleanId}"${fixNote}`);
    return true;
  } catch (err) {
    showToast(`Save failed: ${err.message}`);
    return false;
  }
}

// --- Viewport Picking, Orbit, Zoom & Keyboard Shortcuts ---
function pickStudioTarget(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);

  if (showNodes && nodeInstMesh && doc.vertices.length > 0) {
    const hits = raycaster.intersectObject(nodeInstMesh, false);
    if (hits.length > 0 && hits[0].instanceId !== undefined && hits[0].instanceId < doc.vertices.length) {
      return { type: 'node', id: hits[0].instanceId };
    }
  }
  if (showLinks && linkInstMesh && doc.edges.length > 0) {
    const hits = raycaster.intersectObject(linkInstMesh, false);
    if (hits.length > 0 && hits[0].instanceId !== undefined && hits[0].instanceId < doc.edges.length) {
      return { type: 'link', id: hits[0].instanceId };
    }
  }
  if (showPolys && polyMesh && doc.faces.length > 0) {
    const hits = raycaster.intersectObject(polyMesh, false);
    if (hits.length > 0) {
      const triIdx = Math.floor(hits[0].faceIndex);
      if (triIdx >= 0 && triIdx < doc.faceTriToFace.length) {
        return { type: 'face', id: doc.faceTriToFace[triIdx] };
      }
    }
  }
  return { type: 'none', id: -1 };
}

function setHoverTarget(target) {
  const nextNode = target.type === 'node' ? target.id : -1;
  const nextLink = target.type === 'link' ? target.id : -1;
  const nextFace = target.type === 'face' ? target.id : -1;
  if (hoveredNode === nextNode && hoveredLink === nextLink && hoveredFace === nextFace) return;

  hoveredNode = nextNode;
  hoveredLink = nextLink;
  hoveredFace = nextFace;

  if (hoveredNode !== -1) {
    const v = doc.vertices[hoveredNode];
    elHoverReadout.textContent = `Node #${hoveredNode} (${v.x.toFixed(3)}, ${v.y.toFixed(3)}, ${v.z.toFixed(3)})`;
    elHoverReadout.classList.remove('hidden');
  } else if (hoveredLink !== -1) {
    const [u, v] = doc.edges[hoveredLink];
    elHoverReadout.textContent = `Link #${hoveredLink} (${u} ↔ ${v})`;
    elHoverReadout.classList.remove('hidden');
  } else if (hoveredFace !== -1) {
    const fv = doc.faces[hoveredFace];
    elHoverReadout.textContent = `Poly #${hoveredFace} (${fv.length}-gon: [${fv.join(', ')}])`;
    elHoverReadout.classList.remove('hidden');
  } else {
    elHoverReadout.classList.add('hidden');
  }

  container.classList.toggle('hover-tile', hoveredNode !== -1 || hoveredLink !== -1 || hoveredFace !== -1);
  updateAllTransformsAndColors();
}

function bindViewportEvents() {
  const dom = renderer.domElement;
  dom.addEventListener('contextmenu', e => e.preventDefault());

  let dragMode = 'none'; // 'orbit' | 'marquee' | 'lasso'
  let lassoPts = [];

  dom.addEventListener('pointerdown', e => {
    isPointerDown = true;
    pointerMoved = false;
    if (e.shiftKey) dragMode = 'marquee';
    else if (e.ctrlKey || e.metaKey) dragMode = 'lasso';
    else dragMode = 'orbit';

    pointerDownPos.x = e.clientX;
    pointerDownPos.y = e.clientY;
    pointerPrevPos.x = e.clientX;
    pointerPrevPos.y = e.clientY;

    if (dragMode === 'lasso') {
      const rect = dom.getBoundingClientRect();
      lassoPts = [[e.clientX - rect.left, e.clientY - rect.top]];
    } else {
      lassoPts = [];
    }
    dom.setPointerCapture(e.pointerId);
  });

  dom.addEventListener('pointermove', e => {
    if (!isPointerDown) {
      setHoverTarget(pickStudioTarget(e.clientX, e.clientY));
      return;
    }
    const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    if (dist > 5) {
      pointerMoved = true;
      setHoverTarget({ type: 'none', id: -1 });
      if (dragMode === 'orbit') container.classList.add('dragging');
    }
    if (pointerMoved) {
      if (dragMode === 'orbit') {
        const dx = e.clientX - pointerPrevPos.x;
        const dy = e.clientY - pointerPrevPos.y;
        const angle = Math.hypot(dx, dy) * 0.006;
        if (angle > 1e-5) {
          const axis = new THREE.Vector3(dy, dx, 0).normalize();
          const q = new THREE.Quaternion().setFromAxisAngle(axis, angle);
          meshGroup.quaternion.premultiply(q).normalize();
          requestRender();
        }
      } else if (dragMode === 'marquee' && elMarquee) {
        const rect = dom.getBoundingClientRect();
        const x0 = Math.min(pointerDownPos.x, e.clientX) - rect.left;
        const y0 = Math.min(pointerDownPos.y, e.clientY) - rect.top;
        const w = Math.abs(e.clientX - pointerDownPos.x);
        const h = Math.abs(e.clientY - pointerDownPos.y);
        elMarquee.style.left = `${x0}px`;
        elMarquee.style.top = `${y0}px`;
        elMarquee.style.width = `${w}px`;
        elMarquee.style.height = `${h}px`;
        elMarquee.classList.remove('hidden');
      } else if (dragMode === 'lasso' && elLassoSvg && elLassoPoly) {
        const rect = dom.getBoundingClientRect();
        const lx = e.clientX - rect.left;
        const ly = e.clientY - rect.top;
        const prev = lassoPts[lassoPts.length - 1];
        if (!prev || Math.hypot(lx - prev[0], ly - prev[1]) >= 4) {
          lassoPts.push([lx, ly]);
          elLassoPoly.setAttribute('points', lassoPts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' '));
          elLassoSvg.classList.remove('hidden');
        }
      }
    }
    pointerPrevPos.x = e.clientX;
    pointerPrevPos.y = e.clientY;
  });

  dom.addEventListener('pointerup', e => {
    if (!isPointerDown) return;
    isPointerDown = false;
    container.classList.remove('dragging');
    if (elMarquee) elMarquee.classList.add('hidden');
    if (elLassoSvg) elLassoSvg.classList.add('hidden');
    if (elLassoPoly) elLassoPoly.setAttribute('points', '');
    try { dom.releasePointerCapture(e.pointerId); } catch (_) {}

    if (pointerMoved) {
      if (dragMode === 'marquee') {
        const rect = dom.getBoundingClientRect();
        const minX = Math.min(pointerDownPos.x, e.clientX);
        const maxX = Math.max(pointerDownPos.x, e.clientX);
        const minY = Math.min(pointerDownPos.y, e.clientY);
        const maxY = Math.max(pointerDownPos.y, e.clientY);

        meshGroup.updateMatrixWorld(true);
        const proj = new THREE.Vector3();
        let added = 0;
        for (let v = 0; v < doc.vertices.length; v++) {
          proj.copy(doc.vertices[v]).multiplyScalar(MESH_SCALE).applyMatrix4(meshGroup.matrixWorld).project(camera);
          if (proj.z < -1 || proj.z > 1) continue;
          const sx = rect.left + (proj.x * 0.5 + 0.5) * rect.width;
          const sy = rect.top + (-proj.y * 0.5 + 0.5) * rect.height;
          if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) {
            if (!selectedNodes.has(v)) {
              selectedNodes.add(v);
              added++;
            }
          }
        }
        updateAllTransformsAndColors();
        if (added > 0) showToast(`Box-selected +${added} node${added === 1 ? '' : 's'}`);
      } else if (dragMode === 'lasso' && lassoPts.length >= 3) {
        const rect = dom.getBoundingClientRect();
        meshGroup.updateMatrixWorld(true);
        const proj = new THREE.Vector3();
        let added = 0;
        for (let v = 0; v < doc.vertices.length; v++) {
          proj.copy(doc.vertices[v]).multiplyScalar(MESH_SCALE).applyMatrix4(meshGroup.matrixWorld).project(camera);
          if (proj.z < -1 || proj.z > 1) continue;
          const sx = (proj.x * 0.5 + 0.5) * rect.width;
          const sy = (-proj.y * 0.5 + 0.5) * rect.height;
          if (pointInPoly2D([sx, sy], lassoPts)) {
            if (!selectedNodes.has(v)) {
              selectedNodes.add(v);
              added++;
            }
          }
        }
        updateAllTransformsAndColors();
        if (added > 0) showToast(`Lasso-selected +${added} node${added === 1 ? '' : 's'}`);
      }
      lassoPts = [];
      dragMode = 'none';
      return;
    }

    lassoPts = [];
    dragMode = 'none';
    const hit = pickStudioTarget(e.clientX, e.clientY);
    if (hit.type === 'node') {
      if (selectedNodes.has(hit.id)) selectedNodes.delete(hit.id);
      else selectedNodes.add(hit.id);
      updateAllTransformsAndColors();
    } else if (hit.type === 'link') {
      const [u, v] = doc.edges[hit.id];
      if (selectedNodes.has(u)) selectedNodes.delete(u); else selectedNodes.add(u);
      if (selectedNodes.has(v)) selectedNodes.delete(v); else selectedNodes.add(v);
      updateAllTransformsAndColors();
    } else if (hit.type === 'face') {
      const fv = doc.faces[hit.id];
      const allSel = fv.every(vi => selectedNodes.has(vi));
      for (const vi of fv) {
        if (allSel) selectedNodes.delete(vi);
        else selectedNodes.add(vi);
      }
      updateAllTransformsAndColors();
    }
  });

  dom.addEventListener('wheel', e => {
    e.preventDefault();
    targetZoom = Math.max(2.0, Math.min(14.0, targetZoom + e.deltaY * 0.0045));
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
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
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

// --- Sculpt, Axis & Transform Operations ---
function computeSelectionAverageNormal(nodeList) {
  const selSet = new Set(nodeList);
  const avg = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const cr = new THREE.Vector3();
  for (const fv of doc.faces) {
    if (fv.length >= 3 && fv.some(vi => selSet.has(vi))) {
      e1.subVectors(doc.vertices[fv[1]], doc.vertices[fv[0]]);
      e2.subVectors(doc.vertices[fv[2]], doc.vertices[fv[0]]);
      cr.crossVectors(e1, e2);
      if (cr.lengthSq() > 1e-12) avg.add(cr.normalize());
    }
  }
  if (avg.lengthSq() > 1e-10) return avg.normalize();
  for (const vi of nodeList) avg.add(doc.vertices[vi]);
  return avg.lengthSq() > 1e-10 ? avg.normalize() : new THREE.Vector3(0, 0, 1);
}

function displaceNodes(nodeIds, amount, along = 'radial') {
  const list = Array.from(nodeIds);
  if (list.length === 0) {
    showToast('Select at least 1 node first');
    return;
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
}

function smoothSelectedNodes(factor = 0.35) {
  const list = Array.from(selectedNodes);
  if (list.length === 0) {
    showToast('Select at least 1 node to smooth');
    return;
  }
  pushUndoSnapshot();
  const nextPos = new Map();
  for (const vi of list) {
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
  showToast(`Smoothed ${nextPos.size} node(s)`);
}

function computePolygonPlane(fv) {
  const centroid = new THREE.Vector3();
  const k = fv.length;
  for (let i = 0; i < k; i++) centroid.add(doc.vertices[fv[i]]);
  centroid.divideScalar(Math.max(1, k));

  const normal = new THREE.Vector3();
  for (let i = 0; i < k; i++) {
    const a = doc.vertices[fv[i]];
    const b = doc.vertices[fv[(i + 1) % k]];
    normal.x += (a.y - b.y) * (a.z + b.z);
    normal.y += (a.z - b.z) * (a.x + b.x);
    normal.z += (a.x - b.x) * (a.y + b.y);
  }
  if (normal.lengthSq() > 1e-12) normal.normalize();
  return { centroid, normal };
}

function alignToPlane(targetAxis, label, { moveToPlane0 = false } = {}) {
  const fullFaces = getFullySelectedFaces();
  if (fullFaces.length === 0) {
    showToast(`Select all vertices of a polygon to ${label}`);
    return { ok: false, error: 'no_full_polygon_selected' };
  }
  const { centroid, normal } = computePolygonPlane(doc.faces[fullFaces[0]]);
  if (normal.lengthSq() < 1e-12) return { ok: false, error: 'degenerate_polygon' };

  pushUndoSnapshot();
  const q = new THREE.Quaternion().setFromUnitVectors(normal, targetAxis);
  for (const v of doc.vertices) v.applyQuaternion(q);
  if (moveToPlane0) {
    const rotC = centroid.clone().applyQuaternion(q);
    const offset = rotC.dot(targetAxis);
    for (const v of doc.vertices) v.addScaledVector(targetAxis, -offset);
  }
  updateAllTransformsAndColors();
  markDirty();
  showToast(`${label} applied on poly #${fullFaces[0]}`);
  return { ok: true, faceId: fullFaces[0] };
}

function alignXY(opts) { return alignToPlane(new THREE.Vector3(0, 0, 1), 'AlignXY', opts); }
function alignXZ(opts) { return alignToPlane(new THREE.Vector3(0, 1, 0), 'AlignXZ', opts); }
function alignZY(opts) { return alignToPlane(new THREE.Vector3(1, 0, 0), 'AlignZY', opts); }

function recenterAxis(axisKey, label) {
  const indices = selectedNodes.size > 0
    ? Array.from(selectedNodes)
    : Array.from({ length: doc.vertices.length }, (_, i) => i);
  if (indices.length === 0) return { ok: false, error: 'empty_mesh' };
  let minV = Infinity, maxV = -Infinity;
  for (const vi of indices) {
    const val = doc.vertices[vi][axisKey];
    if (val < minV) minV = val;
    if (val > maxV) maxV = val;
  }
  const shift = (minV + maxV) * 0.5;
  pushUndoSnapshot();
  for (const v of doc.vertices) v[axisKey] -= shift;
  updateAllTransformsAndColors();
  markDirty();
  showToast(`${label} (Δ${axisKey.toUpperCase()} = ${(-shift).toFixed(3)})`);
  return { ok: true, shift: -shift };
}

function recenterInX() { return recenterAxis('x', 'Recentered X'); }
function recenterInY() { return recenterAxis('y', 'Recentered Y'); }
function recenterInZ() { return recenterAxis('z', 'Recentered Z'); }

function getAxisMoveStep(step) {
  if (typeof step === 'number' && Number.isFinite(step)) return Math.abs(step);
  const el = document.getElementById('axis-step');
  return Math.abs(parseFloat(el ? el.value : '0.10') || 0.10);
}

function moveBy(dx, dy, dz, label) {
  const indices = selectedNodes.size > 0
    ? Array.from(selectedNodes)
    : Array.from({ length: doc.vertices.length }, (_, i) => i);
  if (indices.length === 0) return { ok: false, error: 'empty_mesh' };
  pushUndoSnapshot();
  for (const vi of indices) {
    doc.vertices[vi].x += dx;
    doc.vertices[vi].y += dy;
    doc.vertices[vi].z += dz;
  }
  updateAllTransformsAndColors();
  markDirty();
  showToast(`${label} (${indices.length} nodes)`);
  return { ok: true, moved: indices.length, delta: [dx, dy, dz] };
}

function moveUp(step)      { return moveBy(0,  getAxisMoveStep(step), 0, 'Moved Up'); }
function moveDown(step)    { return moveBy(0, -getAxisMoveStep(step), 0, 'Moved Down'); }
function moveLeft(step)    { return moveBy(-getAxisMoveStep(step), 0, 0, 'Moved Left'); }
function moveRight(step)   { return moveBy( getAxisMoveStep(step), 0, 0, 'Moved Right'); }
function moveForward(step) { return moveBy(0, 0,  getAxisMoveStep(step), 'Moved Forward'); }
function moveBack(step)    { return moveBy(0, 0, -getAxisMoveStep(step), 'Moved Back'); }

function flipAxis(axisKey, label) {
  const wholeMesh = selectedNodes.size === 0 || selectedNodes.size === doc.vertices.length;
  const indices = wholeMesh
    ? Array.from({ length: doc.vertices.length }, (_, i) => i)
    : Array.from(selectedNodes);
  if (indices.length === 0) return { ok: false, error: 'empty_mesh' };

  pushUndoSnapshot();
  for (const vi of indices) doc.vertices[vi][axisKey] = -doc.vertices[vi][axisKey];
  if (wholeMesh) {
    for (const fv of doc.faces) fv.reverse();
  } else {
    const idxSet = new Set(indices);
    for (const fv of doc.faces) {
      if (fv.every(vi => idxSet.has(vi))) fv.reverse();
    }
  }
  rebuildVisuals();
  markDirty();
  showToast(`${label} (${indices.length} nodes)`);
  return { ok: true, flipped: indices.length };
}

function flipX() { return flipAxis('x', 'Flipped X'); }
function flipY() { return flipAxis('y', 'Flipped Y'); }
function flipZ() { return flipAxis('z', 'Flipped Z'); }

// --- Coplanarity, Barycenter, DeleteNodes & Coplanar Links ---
function areNodesCoplanar(nodeIds, tol = COPLANAR_PLANE_TOL) {
  const list = Array.from(nodeIds).filter(i => Number.isInteger(i) && i >= 0 && i < doc.vertices.length);
  if (list.length < 3) return { coplanar: false, centroid: null, normal: null };
  const pts = list.map(i => doc.vertices[i]);
  const centroid = new THREE.Vector3();
  for (const p of pts) centroid.add(p);
  centroid.divideScalar(pts.length);

  // Pick 3 non-collinear points to define the plane
  let normal = null;
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), cr = new THREE.Vector3();
  for (let i = 0; i < pts.length && !normal; i++) {
    for (let j = i + 1; j < pts.length && !normal; j++) {
      e1.subVectors(pts[j], pts[i]);
      if (e1.lengthSq() < 1e-10) continue;
      for (let k = j + 1; k < pts.length; k++) {
        e2.subVectors(pts[k], pts[i]);
        cr.crossVectors(e1, e2);
        if (cr.lengthSq() > 1e-10) {
          normal = cr.clone().normalize();
          break;
        }
      }
    }
  }
  if (!normal) return { coplanar: false, centroid, normal: null };

  const d = new THREE.Vector3();
  for (const p of pts) {
    d.subVectors(p, centroid);
    if (Math.abs(d.dot(normal)) > tol) {
      return { coplanar: false, centroid, normal };
    }
  }
  return { coplanar: true, centroid, normal };
}

function addBaricenterVertex(nodeIds = selectedNodes, tol = COPLANAR_PLANE_TOL) {
  const check = areNodesCoplanar(nodeIds, tol);
  if (!check.coplanar || !check.centroid) {
    showToast('Select 3+ coplanar nodes to add a barycenter vertex');
    return { ok: false, error: 'not_coplanar' };
  }
  pushUndoSnapshot();
  const newId = doc.vertices.length;
  doc.vertices.push(check.centroid.clone());
  selectedNodes.clear();
  selectedNodes.add(newId);
  rebuildVisuals();
  markDirty();
  showToast(`Added barycenter node #${newId}`);
  return { ok: true, nodeId: newId, pos: [+check.centroid.x.toFixed(4), +check.centroid.y.toFixed(4), +check.centroid.z.toFixed(4)] };
}

function addBaricenter(nodeIds = selectedNodes, tol = COPLANAR_PLANE_TOL) {
  return addBaricenterVertex(nodeIds, tol);
}

function addLine(nodeIds = selectedNodes) {
  const list = Array.from(new Set(Array.from(nodeIds).filter(i => Number.isInteger(i) && i >= 0 && i < doc.vertices.length)));
  if (list.length !== 2) {
    showToast('Select exactly 2 nodes to add a line');
    return { ok: false, error: 'need_2_nodes' };
  }
  const [u, v] = list;
  const exists = doc.edges.some(([a, b]) => (a === u && b === v) || (a === v && b === u));
  if (exists) {
    showToast(`Line already exists between #${u} and #${v}`);
    return { ok: false, error: 'line_exists' };
  }
  pushUndoSnapshot();
  doc.freeLines.push([u, v]);
  rebuildVisuals();
  markDirty();
  showToast(`Added line #${u} ↔ #${v}`);
  return { ok: true, line: [u, v] };
}

function computeSkinRenderTris() {
  const renderTris = [];
  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    if (fv.length < 3) continue;
    if (fv.length === 3) {
      renderTris.push({ f, tri: [fv[0], fv[1], fv[2]] });
    } else {
      const basis = buildFacet2DBasis(fv);
      const tris = basis ? earClipFacet(fv, basis) : null;
      if (tris && tris.length > 0) {
        for (const tri of tris) renderTris.push({ f, tri });
      } else {
        for (let k = 1; k < fv.length - 1; k++) {
          renderTris.push({ f, tri: [fv[0], fv[k], fv[k + 1]] });
        }
      }
    }
  }
  return renderTris;
}

function redrawSkin({ silent = false, cleanFaces = true } = {}) {
  const V = doc.vertices.length;
  let removed = 0;
  if (cleanFaces) {
    const seenKeys = new Set();
    const cleaned = [];
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), cr = new THREE.Vector3();
    for (let f = 0; f < doc.faces.length; f++) {
      const fv = doc.faces[f];
      const uniq = [];
      for (const vi of fv) {
        if (Number.isInteger(vi) && vi >= 0 && vi < V && (uniq.length === 0 || uniq[uniq.length - 1] !== vi)) {
          uniq.push(vi);
        }
      }
      if (uniq.length > 1 && uniq[uniq.length - 1] === uniq[0]) uniq.pop();
      if (uniq.length < 3 || new Set(uniq).size < 3) {
        removed++;
        continue;
      }
      // Check for non-zero area
      let areaSq = 0;
      const p0 = doc.vertices[uniq[0]];
      for (let k = 1; k < uniq.length - 1; k++) {
        e1.subVectors(doc.vertices[uniq[k]], p0);
        e2.subVectors(doc.vertices[uniq[k + 1]], p0);
        areaSq += cr.crossVectors(e1, e2).lengthSq();
      }
      if (areaSq < 1e-11) {
        removed++;
        continue;
      }
      const key = uniq.slice().sort((a, b) => a - b).join('_');
      if (seenKeys.has(key)) {
        removed++;
        continue;
      }
      seenKeys.add(key);
      cleaned.push(uniq);
    }
    if (removed > 0) doc.faces = cleaned;
  }

  rebuildVisuals();
  if (!silent) {
    showToast(removed > 0 ? `Redrew skin (removed ${removed} stale face${removed === 1 ? '' : 's'})` : 'Redrew skin');
  }
  return { ok: true, faces: doc.faces.length, removed };
}

function deleteSelectedFaces(nodeIds = selectedNodes) {
  const selSet = new Set(nodeIds);
  const keep = [];
  let removed = 0;
  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    if (fv.length >= 3 && fv.every(vi => selSet.has(vi))) {
      removed++;
    } else {
      keep.push(fv);
    }
  }
  if (removed === 0) {
    showToast('Select all nodes of a polygon surface to delete its skin');
    return { ok: false, removed: 0 };
  }
  pushUndoSnapshot();
  doc.faces = keep;
  hoveredFace = -1;
  rebuildVisuals();
  markDirty();
  showToast(`Deleted ${removed} polygon surface${removed === 1 ? '' : 's'} (nodes kept)`);
  return { ok: true, removed };
}

function weldDuplicateNodes({ tol = null, silent = false, recordUndo = true } = {}) {
  const V = doc.vertices.length;
  if (V < 2) return { ok: true, merged: 0, removedFaces: 0 };

  const effTol = (typeof tol === 'number' && tol > 0)
    ? tol
    : Math.min(0.01, Math.max(1e-3, (doc.avgEdgeLen || 0.4) * 0.03));
  const tolSq = effTol * effTol;

  // Union-Find over vertices within effTol distance
  const parent = new Int32Array(V);
  for (let i = 0; i < V; i++) parent[i] = i;
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const unite = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra === rb) return false;
    if (ra < rb) parent[rb] = ra;
    else parent[ra] = rb;
    return true;
  };

  let merged = 0;
  for (let i = 0; i < V; i++) {
    const vi = doc.vertices[i];
    for (let j = i + 1; j < V; j++) {
      const vj = doc.vertices[j];
      const dx = vi.x - vj.x;
      if (Math.abs(dx) > effTol) continue;
      const dy = vi.y - vj.y;
      if (Math.abs(dy) > effTol) continue;
      const dz = vi.z - vj.z;
      if (dx * dx + dy * dy + dz * dz <= tolSq) {
        if (unite(i, j)) merged++;
      }
    }
  }

  if (merged === 0) {
    if (!silent) showToast(`No duplicate nodes found (tol=${effTol.toFixed(4)}) ✓`);
    return { ok: true, merged: 0, removedFaces: 0, tol: effTol };
  }

  if (recordUndo) pushUndoSnapshot();

  // Build averaged vertex positions per cluster & old->new index map
  const clusterMap = new Map();
  const nextVerts = [];
  const oldToNew = new Int32Array(V);

  for (let i = 0; i < V; i++) {
    const root = find(i);
    let entry = clusterMap.get(root);
    if (!entry) {
      entry = { newId: nextVerts.length, sum: new THREE.Vector3(), count: 0 };
      clusterMap.set(root, entry);
      nextVerts.push(entry.sum);
    }
    entry.sum.add(doc.vertices[i]);
    entry.count++;
    oldToNew[i] = entry.newId;
  }
  for (const entry of clusterMap.values()) {
    entry.sum.divideScalar(entry.count);
  }

  // Remap faces and drop collapsed/duplicate polygons
  const nextFaces = [];
  const seenFaces = new Set();
  let removedFaces = 0;
  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    const mapped = [];
    for (let k = 0; k < fv.length; k++) {
      const ni = oldToNew[fv[k]];
      if (mapped.length === 0 || mapped[mapped.length - 1] !== ni) mapped.push(ni);
    }
    if (mapped.length > 1 && mapped[mapped.length - 1] === mapped[0]) mapped.pop();
    if (mapped.length < 3 || new Set(mapped).size < 3) {
      removedFaces++;
      continue;
    }
    const fKey = mapped.slice().sort((a, b) => a - b).join('_');
    if (seenFaces.has(fKey)) {
      removedFaces++;
      continue;
    }
    seenFaces.add(fKey);
    nextFaces.push(mapped);
  }

  // Remap freeLines
  const nextLines = [];
  const seenLines = new Set();
  for (let i = 0; i < doc.freeLines.length; i++) {
    const u = oldToNew[doc.freeLines[i][0]];
    const v = oldToNew[doc.freeLines[i][1]];
    if (u === v) continue;
    const lKey = u < v ? `${u}_${v}` : `${v}_${u}`;
    if (!seenLines.has(lKey)) {
      seenLines.add(lKey);
      nextLines.push([u, v]);
    }
  }

  // Remap NamedSets
  const nextNamed = {};
  for (const [k, arr] of Object.entries(doc.namedSets)) {
    if (isBuiltinNamedSet(k)) continue;
    const set = new Set();
    for (const vi of arr) if (vi >= 0 && vi < V) set.add(oldToNew[vi]);
    nextNamed[k] = Array.from(set).sort((a, b) => a - b);
  }

  // Remap selection
  const nextSel = new Set();
  for (const vi of selectedNodes) if (vi >= 0 && vi < V) nextSel.add(oldToNew[vi]);
  selectedNodes.clear();
  for (const ni of nextSel) selectedNodes.add(ni);

  doc.vertices = nextVerts;
  doc.faces = nextFaces;
  doc.freeLines = nextLines;
  doc.namedSets = nextNamed;
  hoveredNode = hoveredLink = hoveredFace = -1;
  rebuildVisuals();
  if (recordUndo) markDirty();

  if (!silent) {
    showToast(`Welded ${merged} duplicate node${merged === 1 ? '' : 's'}${removedFaces > 0 ? `, dropped ${removedFaces} sliver face${removedFaces === 1 ? '' : 's'}` : ''}`);
  }
  return { ok: true, merged, removedFaces, tol: effTol };
}

function fixFaceWinding({ silent = false, recordUndo = true } = {}) {
  const F = doc.faces.length;
  if (F === 0) return { ok: true, flipped: 0, components: 0 };

  // Build undirected edge -> list of { f, dir } (+1 if min->max, -1 if max->min)
  const edgeInc = new Map();
  for (let f = 0; f < F; f++) {
    const fv = doc.faces[f];
    const k = fv.length;
    for (let i = 0; i < k; i++) {
      const u = fv[i], v = fv[(i + 1) % k];
      const key = u < v ? `${u}_${v}` : `${v}_${u}`;
      const dir = u < v ? 1 : -1;
      let list = edgeInc.get(key);
      if (!list) { list = []; edgeInc.set(key, list); }
      list.push({ f, dir });
    }
  }

  // Adjacency across manifold shared edges (2 incident faces)
  const adj = Array.from({ length: F }, () => []);
  for (const list of edgeInc.values()) {
    if (list.length !== 2) continue;
    const a = list[0], b = list[1];
    if (a.f === b.f) continue;
    const sameDir = a.dir === b.dir;
    adj[a.f].push({ nb: b.f, flipRel: sameDir });
    adj[b.f].push({ nb: a.f, flipRel: sameDir });
  }

  const meshCenter = new THREE.Vector3();
  if (doc.vertices.length > 0) {
    for (const v of doc.vertices) meshCenter.add(v);
    meshCenter.divideScalar(doc.vertices.length);
  }

  const visited = new Uint8Array(F);
  const shouldFlip = new Uint8Array(F);
  let components = 0;
  const cross = new THREE.Vector3();

  for (let seed = 0; seed < F; seed++) {
    if (visited[seed]) continue;
    components++;
    const compFaces = [];
    const queue = [seed];
    visited[seed] = 1;
    shouldFlip[seed] = 0;

    for (let qi = 0; qi < queue.length; qi++) {
      const u = queue[qi];
      compFaces.push(u);
      for (const { nb, flipRel } of adj[u]) {
        if (!visited[nb]) {
          visited[nb] = 1;
          shouldFlip[nb] = flipRel ? (1 - shouldFlip[u]) : shouldFlip[u];
          queue.push(nb);
        }
      }
    }

    let openEdgeCount = 0;
    const compSet = new Set(compFaces);
    for (const f of compFaces) {
      const fv = doc.faces[f];
      for (let i = 0; i < fv.length; i++) {
        const u = fv[i], v = fv[(i + 1) % fv.length];
        const key = u < v ? `${u}_${v}` : `${v}_${u}`;
        const inc = edgeInc.get(key);
        if (!inc || inc.length !== 2 || !compSet.has(inc[0].f) || !compSet.has(inc[1].f)) {
          openEdgeCount++;
        }
      }
    }

    let vol6 = 0;
    let radialScore = 0;
    for (const f of compFaces) {
      const rawFv = doc.faces[f];
      if (rawFv.length < 3) continue;
      const fv = shouldFlip[f] ? rawFv.slice().reverse() : rawFv;
      const basis = fv.length > 3 ? buildFacet2DBasis(fv) : null;
      const tris = fv.length === 3
        ? [[fv[0], fv[1], fv[2]]]
        : (basis ? earClipFacet(fv, basis) : Array.from({ length: fv.length - 2 }, (_, k) => [fv[0], fv[k + 1], fv[k + 2]]));

      for (const [a, b, c] of tris) {
        const v0 = doc.vertices[a], v1 = doc.vertices[b], v2 = doc.vertices[c];
        cross.crossVectors(v1, v2);
        vol6 += v0.dot(cross);
      }
      const { centroid, normal } = computePolygonPlane(fv);
      radialScore += normal.dot(centroid.clone().sub(meshCenter));
    }

    const invertComponent = (openEdgeCount === 0 && Math.abs(vol6) > 1e-6)
      ? (vol6 < 0)
      : (radialScore < 0);

    if (invertComponent) {
      for (const f of compFaces) shouldFlip[f] = 1 - shouldFlip[f];
    }
  }

  let flipped = 0;
  for (let f = 0; f < F; f++) if (shouldFlip[f]) flipped++;

  if (flipped > 0) {
    if (recordUndo) pushUndoSnapshot();
    for (let f = 0; f < F; f++) {
      if (shouldFlip[f]) doc.faces[f].reverse();
    }
    rebuildVisuals();
    if (recordUndo) markDirty();
  }

  if (!silent) {
    showToast(
      flipped > 0
        ? `Fixed winding on ${flipped} inverted face${flipped === 1 ? '' : 's'}`
        : 'All face normals are consistently outward ✓'
    );
  }
  return { ok: true, flipped, components };
}

function scaleNodes(factor = 1.1, nodeIds = selectedNodes) {
  const list = Array.from(nodeIds).filter(i => Number.isInteger(i) && i >= 0 && i < doc.vertices.length);
  if (list.length < 2) {
    showToast('Select at least 2 nodes to scale');
    return { ok: false, error: 'need_2_nodes' };
  }
  const f = Number(factor);
  if (!Number.isFinite(f) || Math.abs(f) < 1e-6) {
    showToast('Enter a non-zero scale factor');
    return { ok: false, error: 'invalid_factor' };
  }
  pushUndoSnapshot();
  const bary = new THREE.Vector3();
  for (const vi of list) bary.add(doc.vertices[vi]);
  bary.divideScalar(list.length);

  for (const vi of list) {
    doc.vertices[vi].sub(bary).multiplyScalar(f).add(bary);
  }
  updateAllTransformsAndColors();
  markDirty();
  showToast(`Scaled ${list.length} nodes by ${f.toFixed(2)}× at barycenter`);
  return { ok: true, count: list.length, factor: f };
}

function fitBestPlane(nodeIds) {
  const list = Array.from(nodeIds).filter(i => Number.isInteger(i) && i >= 0 && i < doc.vertices.length);
  if (list.length < 3) return null;
  const centroid = new THREE.Vector3();
  for (const vi of list) centroid.add(doc.vertices[vi]);
  centroid.divideScalar(list.length);

  // 3x3 symmetric covariance matrix
  const a = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0]
  ];
  for (const vi of list) {
    const dx = doc.vertices[vi].x - centroid.x;
    const dy = doc.vertices[vi].y - centroid.y;
    const dz = doc.vertices[vi].z - centroid.z;
    a[0][0] += dx * dx; a[0][1] += dx * dy; a[0][2] += dx * dz;
    a[1][1] += dy * dy; a[1][2] += dy * dz;
    a[2][2] += dz * dz;
  }
  a[1][0] = a[0][1]; a[2][0] = a[0][2]; a[2][1] = a[1][2];

  // Jacobi eigenvalue iteration for 3x3 symmetric matrix
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 15; sweep++) {
    let p = 0, q = 1, maxOff = Math.abs(a[0][1]);
    if (Math.abs(a[0][2]) > maxOff) { p = 0; q = 2; maxOff = Math.abs(a[0][2]); }
    if (Math.abs(a[1][2]) > maxOff) { p = 1; q = 2; maxOff = Math.abs(a[1][2]); }
    if (maxOff < 1e-12) break;

    const app = a[p][p], aqq = a[q][q], apq = a[p][q];
    const tau = (aqq - app) / (2 * apq);
    const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
    const c = 1 / Math.sqrt(1 + t * t);
    const s = t * c;

    a[p][p] = app - t * apq;
    a[q][q] = aqq + t * apq;
    a[p][q] = a[q][p] = 0;
    const r = 3 - p - q;
    const arp = a[r][p], arq = a[r][q];
    a[r][p] = a[p][r] = c * arp - s * arq;
    a[r][q] = a[q][r] = s * arp + c * arq;

    for (let i = 0; i < 3; i++) {
      const vip = v[i][p], viq = v[i][q];
      v[i][p] = c * vip - s * viq;
      v[i][q] = s * vip + c * viq;
    }
  }

  let minIdx = 0;
  if (a[1][1] < a[minIdx][minIdx]) minIdx = 1;
  if (a[2][2] < a[minIdx][minIdx]) minIdx = 2;
  const normal = new THREE.Vector3(v[0][minIdx], v[1][minIdx], v[2][minIdx]).normalize();
  return { centroid, normal, list };
}

function coplanarizeNodes(nodeIds = selectedNodes) {
  const fit = fitBestPlane(nodeIds);
  if (!fit) {
    showToast('Select 3+ nodes to coplanarize');
    return { ok: false, error: 'need_3_nodes' };
  }
  pushUndoSnapshot();
  const d = new THREE.Vector3();
  let maxMove = 0;
  for (const vi of fit.list) {
    d.subVectors(doc.vertices[vi], fit.centroid);
    const dist = d.dot(fit.normal);
    if (Math.abs(dist) > maxMove) maxMove = Math.abs(dist);
    doc.vertices[vi].addScaledVector(fit.normal, -dist);
  }
  updateAllTransformsAndColors();
  markDirty();
  showToast(`Coplanarized ${fit.list.length} nodes (max Δ=${maxMove.toFixed(4)})`);
  return { ok: true, count: fit.list.length, maxDelta: +maxMove.toFixed(5) };
}

function extractOrderedCoplanarLoop(nodeIds) {
  const selSet = new Set(nodeIds);
  const fullFaces = [];
  for (let f = 0; f < doc.faces.length; f++) {
    if (doc.faces[f].length >= 3 && doc.faces[f].every(vi => selSet.has(vi))) {
      fullFaces.push(f);
    }
  }

  // Case 1: Extract outer CCW boundary of selected face(s)
  if (fullFaces.length > 0) {
    const dirCount = new Map();
    for (const f of fullFaces) {
      const fv = doc.faces[f];
      for (let i = 0; i < fv.length; i++) {
        const u = fv[i], v = fv[(i + 1) % fv.length];
        const revKey = `${v}_${u}`;
        if ((dirCount.get(revKey) || 0) > 0) dirCount.set(revKey, dirCount.get(revKey) - 1);
        else dirCount.set(`${u}_${v}`, (dirCount.get(`${u}_${v}`) || 0) + 1);
      }
    }
    const nextMap = new Map();
    for (const [key, cnt] of dirCount.entries()) {
      if (cnt <= 0) continue;
      const [u, v] = key.split('_').map(Number);
      nextMap.set(u, v);
    }
    if (nextMap.size >= 3) {
      const start = nextMap.keys().next().value;
      const loop = [start];
      let cur = nextMap.get(start);
      let guard = 0;
      while (cur !== undefined && cur !== start && guard++ < nextMap.size + 2) {
        loop.push(cur);
        cur = nextMap.get(cur);
      }
      if (cur === start && loop.length >= 3) {
        const { centroid, normal } = computePolygonPlane(loop);
        return { loop, fullFaces, centroid, normal };
      }
    }
  }

  // Case 2: No full face — order coplanar nodes angularly around centroid
  const check = areNodesCoplanar(selSet);
  if (!check.coplanar || !check.normal) return null;
  const normal = check.normal.clone();
  if (normal.dot(check.centroid) < 0) normal.negate();
  const ref = Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const tx = new THREE.Vector3().crossVectors(ref, normal).normalize();
  const ty = new THREE.Vector3().crossVectors(normal, tx).normalize();

  const sorted = Array.from(selSet).map(vi => {
    const d = new THREE.Vector3().subVectors(doc.vertices[vi], check.centroid);
    return { vi, ang: Math.atan2(d.dot(ty), d.dot(tx)) };
  }).sort((a, b) => a.ang - b.ang).map(x => x.vi);

  return { loop: sorted, fullFaces: [], centroid: check.centroid, normal };
}

function computeAvgIntraNodeDist(loop) {
  if (!loop || loop.length < 2) return doc.avgEdgeLen || 0.4;
  let sum = 0;
  for (let i = 0; i < loop.length; i++) {
    sum += doc.vertices[loop[i]].distanceTo(doc.vertices[loop[(i + 1) % loop.length]]);
  }
  return sum / loop.length;
}

function extrudeTriangularized(nodeIds = selectedNodes, opts = {}) {
  const info = extractOrderedCoplanarLoop(nodeIds);
  if (!info || info.loop.length < 3) {
    showToast('Select 3+ coplanar nodes forming a loop or facet');
    return { ok: false, error: 'invalid_coplanar_selection' };
  }

  const segments = Math.max(1, Math.min(32, parseInt(opts.segments ?? 2, 10) || 2));
  const twistDeg = Number.isFinite(Number(opts.twistAngle)) ? Number(opts.twistAngle) : 60;
  const distance = Number.isFinite(Number(opts.distance))
    ? Number(opts.distance)
    : computeAvgIntraNodeDist(info.loop);

  pushUndoSnapshot();

  const { loop, fullFaces, centroid, normal } = info;
  const k = loop.length;
  const removeFaceSet = new Set(fullFaces);
  const nextFaces = doc.faces.filter((_, idx) => !removeFaceSet.has(idx));

  const rings = [loop.slice()];
  const twistRadTotal = THREE.MathUtils.degToRad(twistDeg);

  for (let s = 1; s <= segments; s++) {
    const t = s / segments;
    const qRot = new THREE.Quaternion().setFromAxisAngle(normal, twistRadTotal * t);
    const ring = [];
    for (let i = 0; i < k; i++) {
      const baseV = doc.vertices[loop[i]];
      const pt = baseV.clone().sub(centroid).applyQuaternion(qRot).add(centroid).addScaledVector(normal, distance * t);
      const nid = doc.vertices.length;
      doc.vertices.push(pt);
      ring.push(nid);
    }
    rings.push(ring);

    // Triangulate strip between rings[s - 1] and rings[s] using shorter diagonal
    const prevR = rings[s - 1];
    for (let i = 0; i < k; i++) {
      const a0 = prevR[i];
      const b0 = prevR[(i + 1) % k];
      const a1 = ring[i];
      const b1 = ring[(i + 1) % k];
      const d1 = doc.vertices[a0].distanceToSquared(doc.vertices[b1]);
      const d2 = doc.vertices[b0].distanceToSquared(doc.vertices[a1]);
      if (d1 <= d2) {
        nextFaces.push([a0, b0, b1], [a0, b1, a1]);
      } else {
        nextFaces.push([a0, b0, a1], [b0, b1, a1]);
      }
    }
  }

  // Cap top ring
  const topRing = rings[rings.length - 1];
  nextFaces.push(topRing.slice());

  doc.faces = nextFaces;
  selectedNodes.clear();
  for (const vi of topRing) selectedNodes.add(vi);
  hoveredNode = hoveredLink = hoveredFace = -1;
  rebuildVisuals();
  markDirty();

  showToast(`Extruded ${segments} segs (${twistDeg}°, d=${distance.toFixed(3)})`);
  return { ok: true, segments, twistAngle: twistDeg, distance, topRing };
}

function deleteNodes(nodeIds = selectedNodes) {
  const delSet = new Set(Array.from(nodeIds).filter(i => Number.isInteger(i) && i >= 0 && i < doc.vertices.length));
  if (delSet.size === 0) {
    showToast('Select at least 1 node to delete');
    return { deletedNodes: 0, cappedHoles: 0 };
  }
  pushUndoSnapshot();

  const keptFaces = [];
  const removedFaces = [];
  for (const fv of doc.faces) {
    if (fv.some(vi => delSet.has(vi))) removedFaces.push(fv);
    else keptFaces.push(fv.slice());
  }

  // Cancel opposite half-edges among removed faces to find outer CCW boundary loops
  const dirCount = new Map();
  for (const fv of removedFaces) {
    const k = fv.length;
    for (let i = 0; i < k; i++) {
      const u = fv[i], v = fv[(i + 1) % k];
      if (delSet.has(u) || delSet.has(v)) continue;
      const revKey = `${v}_${u}`;
      if ((dirCount.get(revKey) || 0) > 0) {
        dirCount.set(revKey, dirCount.get(revKey) - 1);
      } else {
        const key = `${u}_${v}`;
        dirCount.set(key, (dirCount.get(key) || 0) + 1);
      }
    }
  }

  const nextMap = new Map();
  for (const [key, cnt] of dirCount.entries()) {
    if (cnt <= 0) continue;
    const [u, v] = key.split('_').map(Number);
    if (!nextMap.has(u)) nextMap.set(u, []);
    for (let c = 0; c < cnt; c++) nextMap.get(u).push(v);
  }

  const capPolys = [];
  for (const [startU, outs] of nextMap.entries()) {
    while (outs.length > 0) {
      const loop = [startU];
      let cur = outs.pop();
      let guard = 0;
      while (cur !== startU && guard++ < doc.vertices.length + 4) {
        loop.push(cur);
        const nxtList = nextMap.get(cur);
        if (!nxtList || nxtList.length === 0) break;
        cur = nxtList.pop();
      }
      if (cur === startU && loop.length >= 3) {
        capPolys.push(loop);
      }
    }
  }

  const allFaces = [...keptFaces, ...capPolys];

  // Compact surviving vertices & remap faces + NamedSets
  const usedVerts = new Set();
  for (const fv of allFaces) for (const vi of fv) usedVerts.add(vi);
  const oldToNew = new Map();
  const nextVerts = [];
  for (let i = 0; i < doc.vertices.length; i++) {
    if (!delSet.has(i) && (usedVerts.has(i) || removedFaces.length === 0)) {
      oldToNew.set(i, nextVerts.length);
      nextVerts.push(doc.vertices[i]);
    }
  }

  doc.vertices = nextVerts;
  doc.faces = allFaces.map(fv => fv.map(vi => oldToNew.get(vi)).filter(vi => vi !== undefined)).filter(fv => fv.length >= 3);

  const nextNamed = {};
  for (const [k, arr] of Object.entries(doc.namedSets)) {
    if (isBuiltinNamedSet(k)) continue;
    nextNamed[k] = arr.map(vi => oldToNew.get(vi)).filter(vi => vi !== undefined);
  }
  doc.namedSets = nextNamed;
  doc.freeLines = (doc.freeLines || [])
    .map(([u, v]) => [oldToNew.get(u), oldToNew.get(v)])
    .filter(([u, v]) => u !== undefined && v !== undefined && u !== v);

  selectedNodes.clear();
  hoveredNode = -1;
  hoveredLink = -1;
  hoveredFace = -1;
  rebuildVisuals();
  markDirty();
  showToast(`Deleted ${delSet.size} node(s), capped ${capPolys.length} hole(s)`);
  return { deletedNodes: delSet.size, cappedHoles: capPolys.length };
}

function getPolygonPlanarityError(fv) {
  if (fv.length <= 3) return 0;
  const { centroid, normal } = computePolygonPlane(fv);
  if (normal.lengthSq() < 1e-12) return 0;
  let maxErr = 0;
  const d = new THREE.Vector3();
  for (const vi of fv) {
    d.subVectors(doc.vertices[vi], centroid);
    const err = Math.abs(d.dot(normal));
    if (err > maxErr) maxErr = err;
  }
  return maxErr;
}

function coPlanarityCheck(tol = COPLANAR_PLANE_TOL) {
  selectedNodes.clear();
  let nonPlanarFaces = 0;
  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    if (fv.length < 4) continue;
    if (getPolygonPlanarityError(fv) > tol) {
      nonPlanarFaces++;
      for (const vi of fv) selectedNodes.add(vi);
    }
  }
  updateAllTransformsAndColors();
  showToast(
    nonPlanarFaces > 0
      ? `Found ${nonPlanarFaces} non-planar poly(s) — selected ${selectedNodes.size} nodes`
      : 'All polygons are planar ✓'
  );
  return { nonPlanarFaces, selectedNodes: selectedNodes.size };
}

function addCoPlanarLink(nodeIds = selectedNodes) {
  const selSet = new Set(nodeIds);
  if (selSet.size < 2) {
    showToast('Select 2+ non-adjacent vertices on a polygon');
    return 0;
  }

  let addedLinks = 0;
  const nextFaces = [];
  let mutated = false;

  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    const k = fv.length;
    if (k < 4) {
      nextFaces.push(fv);
      continue;
    }

    const selLocal = [];
    for (let i = 0; i < k; i++) if (selSet.has(fv[i])) selLocal.push(i);
    if (selLocal.length < 2) {
      nextFaces.push(fv);
      continue;
    }

    // If 3+ selected vertices form an alternating/perimeter ring (e.g. 5 peaks on a 10-gon),
    // cut every consecutive selected-vertex ear cleanly in one pass!
    if (selLocal.length >= 3) {
      const m = selLocal.length;
      const capPoly = [];
      let cutCount = 0;
      for (let i = 0; i < m; i++) {
        const a = selLocal[i];
        const b = selLocal[(i + 1) % m];
        capPoly.push(fv[a]);
        const span = (b - a + k) % k;
        if (span >= 2) {
          const ear = [];
          for (let s = 0; s <= span; s++) ear.push(fv[(a + s) % k]);
          nextFaces.push(ear);
          cutCount++;
        }
      }
      if (cutCount > 0) {
        if (capPoly.length >= 3) nextFaces.push(capPoly);
        addedLinks += cutCount;
        mutated = true;
        continue;
      }
    }

    // 2-vertex diagonal split (a -> b)
    let splitDone = false;
    for (let i = 0; i < selLocal.length && !splitDone; i++) {
      for (let j = i + 1; j < selLocal.length && !splitDone; j++) {
        const a = selLocal[i];
        const b = selLocal[j];
        const diff = (b - a + k) % k;
        if (diff <= 1 || diff >= k - 1) continue;
        const p1 = [];
        for (let s = 0; s <= diff; s++) p1.push(fv[(a + s) % k]);
        const p2 = [];
        for (let s = 0; s <= k - diff; s++) p2.push(fv[(b + s) % k]);
        if (p1.length >= 3 && p2.length >= 3) {
          nextFaces.push(p1, p2);
          addedLinks++;
          mutated = true;
          splitDone = true;
        }
      }
    }
    if (!splitDone) nextFaces.push(fv);
  }

  if (!mutated) {
    showToast('No valid diagonal link could be added between selected nodes');
    return 0;
  }

  pushUndoSnapshot();
  doc.faces = nextFaces;
  rebuildVisuals();
  markDirty();
  showToast(`Added ${addedLinks} link${addedLinks === 1 ? '' : 's'}`);
  return addedLinks;
}

function tryMergeFacesAcrossEdge(fvA, fvB, u, v) {
  const kA = fvA.length, kB = fvB.length;
  let iA = -1, iB = -1;
  for (let i = 0; i < kA; i++) {
    if (fvA[i] === u && fvA[(i + 1) % kA] === v) { iA = i; break; }
  }
  for (let i = 0; i < kB; i++) {
    if (fvB[i] === v && fvB[(i + 1) % kB] === u) { iB = i; break; }
  }
  if (iA === -1 || iB === -1) return null;

  const merged = [];
  for (let s = 1; s < kA; s++) merged.push(fvA[(iA + s) % kA]);
  for (let s = 1; s < kB; s++) merged.push(fvB[(iB + s) % kB]);
  // Guard against pinch / duplicate vertices
  if (new Set(merged).size !== merged.length || merged.length < 3) return null;
  return merged;
}

function deleteCoPlanarLinks(nodeIds = selectedNodes) {
  const selSet = new Set(nodeIds);
  if (selSet.size < 2) {
    showToast('Select 2+ nodes connected by a coplanar link');
    return 0;
  }

  let deleted = 0;
  let facesWork = doc.faces.map(fv => fv.slice());
  let changed = true;

  while (changed) {
    changed = false;
    // Build directed half-edge -> face index map
    const heMap = new Map();
    for (let f = 0; f < facesWork.length; f++) {
      const fv = facesWork[f];
      for (let i = 0; i < fv.length; i++) {
        heMap.set(`${fv[i]}_${fv[(i + 1) % fv.length]}`, f);
      }
    }

    for (let f = 0; f < facesWork.length; f++) {
      const fvA = facesWork[f];
      const nA = computePolygonPlane(fvA).normal;
      let mergedThis = false;
      for (let i = 0; i < fvA.length; i++) {
        const u = fvA[i], v = fvA[(i + 1) % fvA.length];
        if (!selSet.has(u) || !selSet.has(v)) continue;
        const other = heMap.get(`${v}_${u}`);
        if (other === undefined || other === f) continue;
        const fvB = facesWork[other];
        const nB = computePolygonPlane(fvB).normal;
        if (nA.dot(nB) < COPLANAR_NORMAL_DOT) continue;

        const merged = tryMergeFacesAcrossEdge(fvA, fvB, u, v);
        if (!merged) continue;

        const hi = Math.max(f, other);
        const lo = Math.min(f, other);
        facesWork.splice(hi, 1);
        facesWork.splice(lo, 1, merged);
        deleted++;
        changed = true;
        mergedThis = true;
        break;
      }
      if (mergedThis) break;
    }
  }

  if (deleted === 0) {
    showToast('No coplanar links found between selected nodes');
    return 0;
  }

  pushUndoSnapshot();
  doc.faces = facesWork;
  rebuildVisuals();
  markDirty();
  showToast(`Deleted ${deleted} coplanar link${deleted === 1 ? '' : 's'}`);
  return deleted;
}

/**
 * SplitLink(parts = 2, nodeIds = selectedNodes):
 * Splits every edge whose two endpoints are both selected into `parts` equal segments
 * (inserting `parts - 1` evenly spaced nodes into all incident polygons while preserving
 * CCW winding & watertightness), then selects the newly created nodes.
 */
function splitLink(partsOrNodes = 2, maybeNodeIds = selectedNodes) {
  let parts = 2;
  let nodeIds = selectedNodes;
  if (partsOrNodes instanceof Set || Array.isArray(partsOrNodes)) {
    nodeIds = partsOrNodes;
    parts = parseInt(maybeNodeIds, 10) || 2;
  } else {
    parts = parseInt(partsOrNodes, 10) || 2;
    if (maybeNodeIds instanceof Set || Array.isArray(maybeNodeIds)) {
      nodeIds = maybeNodeIds;
    }
  }
  parts = Math.max(2, Math.min(64, parts));

  const selSet = new Set(nodeIds);
  if (selSet.size < 2) {
    showToast('Select a link (or 2 connected nodes) to split');
    return { splitLinks: 0, parts, newNodes: [] };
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
    return { splitLinks: 0, parts, newNodes: [] };
  }

  pushUndoSnapshot();

  // Store newly created interior vertices ordered from canonical min(u,v) -> max(u,v)
  const edgeMidsMap = new Map();
  const newNodeIds = [];
  for (const [u, v] of targetEdges) {
    const a = Math.min(u, v);
    const b = Math.max(u, v);
    const key = `${a}_${b}`;
    if (edgeMidsMap.has(key)) continue;

    const pA = doc.vertices[a];
    const pB = doc.vertices[b];
    const mids = [];
    for (let s = 1; s < parts; s++) {
      const t = s / parts;
      const pt = new THREE.Vector3().lerpVectors(pA, pB, t);
      const nid = doc.vertices.length;
      doc.vertices.push(pt);
      mids.push(nid);
      newNodeIds.push(nid);
    }
    edgeMidsMap.set(key, mids);
  }

  // Insert each edge's new vertices into every incident polygon in the exact traversal direction
  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    const k = fv.length;
    let changed = false;
    const nextFv = [];
    for (let i = 0; i < k; i++) {
      const curr = fv[i];
      const next = fv[(i + 1) % k];
      nextFv.push(curr);
      const key = curr < next ? `${curr}_${next}` : `${next}_${curr}`;
      const mids = edgeMidsMap.get(key);
      if (mids) {
        if (curr < next) {
          for (let j = 0; j < mids.length; j++) nextFv.push(mids[j]);
        } else {
          for (let j = mids.length - 1; j >= 0; j--) nextFv.push(mids[j]);
        }
        changed = true;
      }
    }
    if (changed) doc.faces[f] = nextFv;
  }

  // Also split any standalone freeLines matching the split edges
  if (doc.freeLines.length > 0) {
    const nextFreeLines = [];
    for (let i = 0; i < doc.freeLines.length; i++) {
      const [u, v] = doc.freeLines[i];
      const key = u < v ? `${u}_${v}` : `${v}_${u}`;
      const mids = edgeMidsMap.get(key);
      if (mids && mids.length > 0) {
        const chain = u < v ? [u, ...mids, v] : [u, ...mids.slice().reverse(), v];
        for (let c = 0; c < chain.length - 1; c++) {
          nextFreeLines.push([chain[c], chain[c + 1]]);
        }
      } else {
        nextFreeLines.push([u, v]);
      }
    }
    doc.freeLines = nextFreeLines;
  }

  selectedNodes.clear();
  for (const nid of newNodeIds) selectedNodes.add(nid);
  hoveredNode = -1;
  hoveredLink = -1;
  hoveredFace = -1;
  rebuildVisuals();
  markDirty();

  showToast(`Split ${targetEdges.length} link${targetEdges.length === 1 ? '' : 's'} into ${parts} (+${newNodeIds.length} nodes)`);
  return { splitLinks: targetEdges.length, parts, newNodes: newNodeIds };
}

// --- 2D Projection & Ear-Clipping Triangulation Helpers ---
function buildFacet2DBasis(fv) {
  const { centroid, normal } = computePolygonPlane(fv);
  if (normal.lengthSq() < 1e-12) return null;
  const ref = Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const tangentX = new THREE.Vector3().crossVectors(ref, normal).normalize();
  const tangentY = new THREE.Vector3().crossVectors(normal, tangentX).normalize();
  const project = (v3) => {
    const d = new THREE.Vector3().subVectors(v3, centroid);
    return [d.dot(tangentX), d.dot(tangentY)];
  };
  return { centroid, normal, tangentX, tangentY, project };
}

function cross2D(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function pointInTri2D(p, a, b, c, eps = 1e-7) {
  const c1 = cross2D(a, b, p);
  const c2 = cross2D(b, c, p);
  const c3 = cross2D(c, a, p);
  return c1 >= -eps && c2 >= -eps && c3 >= -eps;
}

function pointInPoly2D(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect = ((yi > p[1]) !== (yj > p[1])) &&
      (p[0] < ((xj - xi) * (p[1] - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function isStarShapedAround2D(p, poly, eps = 1e-6) {
  for (let i = 0; i < poly.length; i++) {
    if (cross2D(poly[i], poly[(i + 1) % poly.length], p) <= eps) return false;
  }
  return true;
}

function earClipFacet(fv, basis) {
  const k = fv.length;
  if (k <= 3) return [fv.slice()];

  const poly2D = fv.map(vi => basis.project(doc.vertices[vi]));
  let signedArea = 0;
  for (let i = 0; i < k; i++) {
    const a = poly2D[i], b = poly2D[(i + 1) % k];
    signedArea += a[0] * b[1] - b[0] * a[1];
  }
  const orient = signedArea >= 0 ? 1 : -1;

  const rem = fv.map((vi, idx) => ({ vi, p: poly2D[idx] }));
  const tris = [];
  let guard = 0;

  while (rem.length > 3 && guard++ < k * k + 16) {
    let earFound = false;
    const m = rem.length;
    for (let i = 0; i < m; i++) {
      const prev = rem[(i + m - 1) % m];
      const curr = rem[i];
      const next = rem[(i + 1) % m];

      if (orient * cross2D(prev.p, curr.p, next.p) <= 1e-7) continue;

      let containsOther = false;
      for (let j = 0; j < m; j++) {
        if (j === i || j === (i + m - 1) % m || j === (i + 1) % m) continue;
        const pTest = rem[j].p;
        const ok = orient > 0
          ? pointInTri2D(pTest, prev.p, curr.p, next.p, 1e-7)
          : pointInTri2D(pTest, prev.p, next.p, curr.p, 1e-7);
        if (ok) { containsOther = true; break; }
      }
      if (containsOther) continue;

      tris.push([prev.vi, curr.vi, next.vi]);
      rem.splice(i, 1);
      earFound = true;
      break;
    }

    if (!earFound) {
      // Degenerate/collinear fallback: fan from remaining vertex 0
      for (let i = 1; i < rem.length - 1; i++) {
        tris.push([rem[0].vi, rem[i].vi, rem[i + 1].vi]);
      }
      rem.length = 0;
      break;
    }
  }
  if (rem.length === 3) {
    tris.push([rem[0].vi, rem[1].vi, rem[2].vi]);
  }
  return tris;
}

/**
 * SplitFacetToTriangles(nodeIds = selectedNodes):
 * Splits every fully selected polygonal facet into triangles using the vertices available:
 *   - Uses the facet's own perimeter vertices (including any vertices inserted by SplitLink),
 *   - Plus any selected interior coplanar vertices (e.g. from AddBaricenterVertex()).
 */
function splitFacetToTriangles(nodeIds = selectedNodes) {
  const selSet = new Set(nodeIds);
  const fullFaces = [];
  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    if (fv.length >= 3 && fv.every(vi => selSet.has(vi))) {
      fullFaces.push(f);
    }
  }
  if (fullFaces.length === 0) {
    showToast('Select all vertices of a polygonal facet to split into triangles');
    return { ok: false, splitFacets: 0, trianglesCreated: 0 };
  }

  const fullFaceSet = new Set(fullFaces);
  const nextFaces = [];
  let splitFacets = 0;
  let trianglesCreated = 0;
  const tmpD = new THREE.Vector3();

  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    if (!fullFaceSet.has(f)) {
      nextFaces.push(fv);
      continue;
    }

    const basis = buildFacet2DBasis(fv);
    if (!basis) {
      nextFaces.push(fv);
      continue;
    }

    const fvSet = new Set(fv);
    const poly2D = fv.map(vi => basis.project(doc.vertices[vi]));

    // Find any selected vertices not on fv that lie coplanar & strictly inside fv
    const interiorVerts = [];
    for (const vi of selSet) {
      if (fvSet.has(vi) || vi < 0 || vi >= doc.vertices.length) continue;
      tmpD.subVectors(doc.vertices[vi], basis.centroid);
      if (Math.abs(tmpD.dot(basis.normal)) > COPLANAR_PLANE_TOL) continue;
      const p2 = basis.project(doc.vertices[vi]);
      if (pointInPoly2D(p2, poly2D)) {
        interiorVerts.push({ vi, p: p2 });
      }
    }

    if (fv.length < 4 && interiorVerts.length === 0) {
      nextFaces.push(fv);
      continue;
    }

    let tris = [];
    if (interiorVerts.length === 1 && isStarShapedAround2D(interiorVerts[0].p, poly2D)) {
      // Clean symmetric star fan from the single interior vertex (e.g. barycenter)
      const cId = interiorVerts[0].vi;
      for (let i = 0; i < fv.length; i++) {
        tris.push([cId, fv[i], fv[(i + 1) % fv.length]]);
      }
    } else {
      tris = earClipFacet(fv, basis);
      // Incrementally insert any interior vertices into their containing triangles
      for (const iv of interiorVerts) {
        for (let t = 0; t < tris.length; t++) {
          const [a, b, c] = tris[t];
          const pA = basis.project(doc.vertices[a]);
          const pB = basis.project(doc.vertices[b]);
          const pC = basis.project(doc.vertices[c]);
          const area = cross2D(pA, pB, pC);
          const inside = area >= 0
            ? pointInTri2D(iv.p, pA, pB, pC, 1e-6)
            : pointInTri2D(iv.p, pA, pC, pB, 1e-6);
          if (!inside) continue;

          const subTris = [];
          if (Math.abs(cross2D(pA, pB, iv.p)) > 1e-6) subTris.push([a, b, iv.vi]);
          if (Math.abs(cross2D(pB, pC, iv.p)) > 1e-6) subTris.push([b, c, iv.vi]);
          if (Math.abs(cross2D(pC, pA, iv.p)) > 1e-6) subTris.push([c, a, iv.vi]);
          if (subTris.length >= 2) {
            tris.splice(t, 1, ...subTris);
          }
          break;
        }
      }
    }

    if (tris.length > 0) {
      for (const tri of tris) nextFaces.push(tri);
      splitFacets++;
      trianglesCreated += tris.length;
    } else {
      nextFaces.push(fv);
    }
  }

  if (splitFacets === 0) {
    showToast('Selected facet is already a triangle (select a 4+-gon or include an interior vertex)');
    return { ok: false, splitFacets: 0, trianglesCreated: 0 };
  }

  pushUndoSnapshot();
  doc.faces = nextFaces;
  hoveredNode = -1;
  hoveredLink = -1;
  hoveredFace = -1;
  rebuildVisuals();
  markDirty();

  showToast(`Split ${splitFacets} facet${splitFacets === 1 ? '' : 's'} into ${trianglesCreated} triangles`);
  return { ok: true, splitFacets, trianglesCreated };
}

// --- Balanced Interior Netting: Constrained Delaunay + Laplacian Relaxation ---
function distPointToSeg2D(p, a, b) {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const wx = p[0] - a[0], wy = p[1] - a[1];
  const lenSq = vx * vx + vy * vy;
  let t = lenSq > 1e-12 ? (wx * vx + wy * vy) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vy));
}

function minDistToPolyBoundary2D(p, poly2D) {
  let minD = Infinity;
  const k = poly2D.length;
  for (let i = 0; i < k; i++) {
    const d = distPointToSeg2D(p, poly2D[i], poly2D[(i + 1) % k]);
    if (d < minD) minD = d;
  }
  return minD;
}

function inCircle2D(a, b, c, d) {
  const ax = a[0] - d[0], ay = a[1] - d[1];
  const bx = b[0] - d[0], by = b[1] - d[1];
  const cx = c[0] - d[0], cy = c[1] - d[1];
  return (
    (ax * ax + ay * ay) * (bx * cy - cx * by) -
    (bx * bx + by * by) * (ax * cy - cx * ay) +
    (cx * cx + cy * cy) * (ax * by - bx * ay)
  );
}

function lawsonDelaunayFlip(tris, pts2D, boundaryEdgeKeys) {
  const maxPasses = Math.max(4, tris.length * 4);
  for (let pass = 0; pass < maxPasses; pass++) {
    let flipped = false;
    // Build directed half-edge -> { triIdx, oppLocalIdx }
    const heMap = new Map();
    for (let t = 0; t < tris.length; t++) {
      const tri = tris[t];
      for (let i = 0; i < 3; i++) {
        const u = tri[i], v = tri[(i + 1) % 3], opp = tri[(i + 2) % 3];
        heMap.set(`${u}_${v}`, { t, u, v, opp });
      }
    }

    for (let t = 0; t < tris.length; t++) {
      const tri = tris[t];
      let didFlip = false;
      for (let i = 0; i < 3; i++) {
        const u = tri[i], v = tri[(i + 1) % 3], c = tri[(i + 2) % 3];
        const edgeKey = u < v ? `${u}_${v}` : `${v}_${u}`;
        if (boundaryEdgeKeys.has(edgeKey)) continue;

        const twin = heMap.get(`${v}_${u}`);
        if (!twin || twin.t <= t) continue;
        const d = twin.opp;
        if (d === c) continue;

        const pU = pts2D[u], pV = pts2D[v], pC = pts2D[c], pD = pts2D[d];
        // Ensure quad (u, d, v, c) is strictly convex
        if (cross2D(pC, pU, pD) <= 1e-9 || cross2D(pD, pV, pC) <= 1e-9) continue;
        // Delaunay empty-circumcircle test
        if (inCircle2D(pU, pV, pC, pD) > 1e-8) {
          tris[t] = [u, d, c];
          tris[twin.t] = [v, c, d];
          flipped = true;
          didFlip = true;
          break;
        }
      }
      if (didFlip) break;
    }
    if (!flipped) break;
  }
}

function pairTrianglesToQuads(tris, pts2D, boundaryEdgeKeys) {
  // Score every shared interior edge by how close the merged quad's angles are to 90 deg
  const heMap = new Map();
  for (let t = 0; t < tris.length; t++) {
    const tri = tris[t];
    for (let i = 0; i < 3; i++) {
      heMap.set(`${tri[i]}_${tri[(i + 1) % 3]}`, { t, opp: tri[(i + 2) % 3] });
    }
  }

  const candidates = [];
  for (let t = 0; t < tris.length; t++) {
    const tri = tris[t];
    for (let i = 0; i < 3; i++) {
      const u = tri[i], v = tri[(i + 1) % 3], c = tri[(i + 2) % 3];
      const edgeKey = u < v ? `${u}_${v}` : `${v}_${u}`;
      if (boundaryEdgeKeys.has(edgeKey)) continue;
      const twin = heMap.get(`${v}_${u}`);
      if (!twin || twin.t <= t) continue;
      const d = twin.opp;
      const q = [u, d, v, c];
      const qp = q.map(idx => pts2D[idx]);

      // Verify strict convexity & compute angle regularity
      let convex = true;
      let err = 0;
      for (let k = 0; k < 4; k++) {
        const a = qp[(k + 3) % 4], b = qp[k], n = qp[(k + 1) % 4];
        if (cross2D(a, b, n) <= 1e-7) { convex = false; break; }
        const ux = a[0] - b[0], uy = a[1] - b[1];
        const vx = n[0] - b[0], vy = n[1] - b[1];
        const cosA = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
        err += Math.abs(cosA); // 0 = perfect 90 deg
      }
      if (convex) candidates.push({ tA: t, tB: twin.t, quad: q, err });
    }
  }

  candidates.sort((a, b) => a.err - b.err);
  const used = new Uint8Array(tris.length);
  const outPolys = [];
  for (const cand of candidates) {
    if (used[cand.tA] || used[cand.tB]) continue;
    used[cand.tA] = 1;
    used[cand.tB] = 1;
    outPolys.push(cand.quad);
  }
  for (let t = 0; t < tris.length; t++) {
    if (!used[t]) outPolys.push(tris[t]);
  }
  return outPolys;
}

/**
 * splitInPolys(selection = selectedNodes, sides = 3):
 * Generates a complete, balanced interior netting of `sides`-gons (3 = equilateral-ish
 * triangles via hexagonal lattice + Constrained Delaunay + Laplacian relaxation;
 * 4 = balanced quad pairing) across every fully selected 4+-sided polygon.
 */
function computeConvexHull2D(items) {
  // items: Array<{ vi, p: [x, y] }> -> returns CCW hull items
  if (items.length <= 3) return items.slice();
  const sorted = items.slice().sort((a, b) => (a.p[0] - b.p[0]) || (a.p[1] - b.p[1]));
  const lower = [];
  for (const it of sorted) {
    while (lower.length >= 2 && cross2D(lower[lower.length - 2].p, lower[lower.length - 1].p, it.p) <= 1e-9) {
      lower.pop();
    }
    lower.push(it);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const it = sorted[i];
    while (upper.length >= 2 && cross2D(upper[upper.length - 2].p, upper[upper.length - 1].p, it.p) <= 1e-9) {
      upper.pop();
    }
    upper.push(it);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function findClosedEdgeLoopInSelection(validSet) {
  const adj = new Map();
  for (const vi of validSet) adj.set(vi, []);
  for (let e = 0; e < doc.edges.length; e++) {
    const [u, v] = doc.edges[e];
    if (validSet.has(u) && validSet.has(v)) {
      adj.get(u).push(v);
      adj.get(v).push(u);
    }
  }
  const deg2Nodes = Array.from(validSet).filter(vi => (adj.get(vi) || []).length === 2);
  if (deg2Nodes.length < 3) return null;

  const visited = new Set();
  let bestLoop = null;
  for (const start of deg2Nodes) {
    if (visited.has(start)) continue;
    const loop = [start];
    visited.add(start);
    let prev = start;
    let cur = adj.get(start)[0];
    let guard = 0;
    while (cur !== start && guard++ < validSet.size + 2) {
      if ((adj.get(cur) || []).length !== 2) { loop.length = 0; break; }
      loop.push(cur);
      visited.add(cur);
      const nbs = adj.get(cur);
      const nxt = nbs[0] === prev ? nbs[1] : nbs[0];
      prev = cur;
      cur = nxt;
    }
    if (cur === start && loop.length >= 3 && (!bestLoop || loop.length > bestLoop.length)) {
      bestLoop = loop;
    }
  }
  return bestLoop;
}

function buildPlaneBasisFromFit(centroid, normal) {
  const n = normal.clone().normalize();
  const ref = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const tangentX = new THREE.Vector3().crossVectors(ref, n).normalize();
  const tangentY = new THREE.Vector3().crossVectors(n, tangentX).normalize();
  const project = (v3) => {
    const d = new THREE.Vector3().subVectors(v3, centroid);
    return [d.dot(tangentX), d.dot(tangentY)];
  };
  return { centroid, normal: n, tangentX, tangentY, project };
}

function splitArbitrarySelectionInPolys(selSet, sides) {
  const validNodes = Array.from(selSet).filter(i => Number.isInteger(i) && i >= 0 && i < doc.vertices.length);
  if (validNodes.length < 3) {
    showToast('Select at least 3 nodes for SplitInPolys');
    return { ok: false, splitFacets: 0, addedNodes: 0, polysCreated: 0 };
  }
  const validSet = new Set(validNodes);

  let loop = null;
  let removeFaceIndices = new Set();
  let extraInteriorIds = [];

  // 1) Check if selected faces form a patch with a single outer boundary
  const selFaceIdx = [];
  for (let f = 0; f < doc.faces.length; f++) {
    if (doc.faces[f].length >= 3 && doc.faces[f].every(vi => validSet.has(vi))) {
      selFaceIdx.push(f);
    }
  }
  if (selFaceIdx.length > 0) {
    const info = extractOrderedCoplanarLoop(validSet);
    if (info && info.loop.length >= 3 && info.fullFaces.length > 0) {
      loop = info.loop;
      removeFaceIndices = new Set(info.fullFaces);
    }
  }

  // 2) Otherwise check if selected nodes form a closed edge/freeLine cycle
  if (!loop) {
    const edgeLoop = findClosedEdgeLoopInSelection(validSet);
    if (edgeLoop && edgeLoop.length >= 3) {
      loop = edgeLoop;
      const loopSet = new Set(loop);
      extraInteriorIds = validNodes.filter(vi => !loopSet.has(vi));
    }
  }

  // 3) Fallback: project arbitrary node selection onto best-fit plane & take 2D convex hull
  let basis = null;
  if (!loop) {
    const fit = fitBestPlane(validNodes);
    if (!fit) {
      showToast('Could not fit a plane to selected nodes');
      return { ok: false, splitFacets: 0, addedNodes: 0, polysCreated: 0 };
    }
    const n = fit.normal.clone();
    if (fit.centroid.lengthSq() > 1e-8 && n.dot(fit.centroid) < 0) n.negate();
    basis = buildPlaneBasisFromFit(fit.centroid, n);
    const items = validNodes.map(vi => ({ vi, p: basis.project(doc.vertices[vi]) }));
    const hull = computeConvexHull2D(items);
    if (hull.length < 3) {
      showToast('Selected nodes are collinear — need 3+ non-collinear nodes');
      return { ok: false, splitFacets: 0, addedNodes: 0, polysCreated: 0 };
    }
    loop = hull.map(it => it.vi);
    const hullSet = new Set(loop);
    extraInteriorIds = validNodes.filter(vi => !hullSet.has(vi));
  } else {
    const fit = fitBestPlane(loop);
    const polyPlane = computePolygonPlane(loop);
    const n = (polyPlane.normal.lengthSq() > 1e-10 ? polyPlane.normal : fit.normal).clone().normalize();
    if (removeFaceIndices.size === 0 && fit.centroid.lengthSq() > 1e-8 && n.dot(fit.centroid) < 0) {
      n.negate();
    }
    basis = buildPlaneBasisFromFit(fit ? fit.centroid : polyPlane.centroid, n);
  }

  const k = loop.length;
  const poly2D = loop.map(vi => basis.project(doc.vertices[vi]));
  let signedArea = 0;
  let perimeter = 0;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < k; i++) {
    const a = poly2D[i], b = poly2D[(i + 1) % k];
    signedArea += a[0] * b[1] - b[0] * a[1];
    perimeter += Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (a[0] < minX) minX = a[0];
    if (a[0] > maxX) maxX = a[0];
    if (a[1] < minY) minY = a[1];
    if (a[1] > maxY) maxY = a[1];
  }
  const wasReversed = signedArea < 0;
  const workFv = wasReversed ? loop.slice().reverse() : loop.slice();
  const workPoly2D = wasReversed ? poly2D.slice().reverse() : poly2D.slice();
  const h = Math.max(1e-4, perimeter / k);

  const pts2D = workPoly2D.map(p => [p[0], p[1]]);
  const localToGlobal = workFv.slice();

  // Preserve any user-selected interior nodes strictly inside the boundary
  for (const vi of extraInteriorIds) {
    const p2 = basis.project(doc.vertices[vi]);
    if (pointInPoly2D(p2, workPoly2D) && minDistToPolyBoundary2D(p2, workPoly2D) > 1e-4) {
      pts2D.push(p2);
      localToGlobal.push(vi);
    }
  }
  const fixedCount = pts2D.length;

  // Generate balanced interior lattice
  const margin = 0.52 * h;
  const dx = h;
  const dy = sides === 4 ? h : h * (Math.sqrt(3) / 2);
  const rowStart = Math.floor(minY / dy) - 1;
  const rowEnd = Math.ceil(maxY / dy) + 1;
  const colStart = Math.floor(minX / dx) - 1;
  const colEnd = Math.ceil(maxX / dx) + 1;

  for (let row = rowStart; row <= rowEnd; row++) {
    const y = row * dy;
    const xOff = (sides === 3 && (Math.abs(row) % 2 === 1)) ? dx * 0.5 : 0;
    for (let col = colStart; col <= colEnd; col++) {
      const p = [col * dx + xOff, y];
      if (!pointInPoly2D(p, workPoly2D)) continue;
      if (minDistToPolyBoundary2D(p, workPoly2D) < margin) continue;
      let tooClose = false;
      for (let j = k; j < pts2D.length; j++) {
        if (Math.hypot(p[0] - pts2D[j][0], p[1] - pts2D[j][1]) < 0.45 * h) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) pts2D.push(p);
    }
  }

  if (pts2D.length === k && k >= 4 && pointInPoly2D([0, 0], workPoly2D) && minDistToPolyBoundary2D([0, 0], workPoly2D) >= 0.45 * h) {
    pts2D.push([0, 0]);
  }

  const boundaryEdgeKeys = new Set();
  for (let i = 0; i < k; i++) {
    const u = i, v = (i + 1) % k;
    boundaryEdgeKeys.add(u < v ? `${u}_${v}` : `${v}_${u}`);
  }

  const localTris = earClipFacet(workFv, basis).map(tri => tri.map(vi => workFv.indexOf(vi)));
  for (const tri of localTris) {
    if (cross2D(pts2D[tri[0]], pts2D[tri[1]], pts2D[tri[2]]) < 0) {
      const tmp = tri[1]; tri[1] = tri[2]; tri[2] = tmp;
    }
  }

  for (let pid = k; pid < pts2D.length; pid++) {
    const p = pts2D[pid];
    for (let t = 0; t < localTris.length; t++) {
      const [a, b, c] = localTris[t];
      if (!pointInTri2D(p, pts2D[a], pts2D[b], pts2D[c], 1e-7)) continue;
      const sub = [];
      if (cross2D(pts2D[a], pts2D[b], p) > 1e-8) sub.push([a, b, pid]);
      if (cross2D(pts2D[b], pts2D[c], p) > 1e-8) sub.push([b, c, pid]);
      if (cross2D(pts2D[c], pts2D[a], p) > 1e-8) sub.push([c, a, pid]);
      if (sub.length >= 2) localTris.splice(t, 1, ...sub);
      break;
    }
  }

  lawsonDelaunayFlip(localTris, pts2D, boundaryEdgeKeys);

  // Relax only newly generated lattice points, keeping user-selected nodes anchored
  if (pts2D.length > fixedCount) {
    for (let iter = 0; iter < 6; iter++) {
      const adj = Array.from({ length: pts2D.length }, () => new Set());
      for (const [a, b, c] of localTris) {
        adj[a].add(b); adj[a].add(c);
        adj[b].add(a); adj[b].add(c);
        adj[c].add(a); adj[c].add(b);
      }
      const nextPts = new Map();
      for (let pid = fixedCount; pid < pts2D.length; pid++) {
        const nbs = Array.from(adj[pid]);
        if (nbs.length === 0) continue;
        let sx = 0, sy = 0;
        for (const nb of nbs) { sx += pts2D[nb][0]; sy += pts2D[nb][1]; }
        const nx = pts2D[pid][0] * 0.4 + (sx / nbs.length) * 0.6;
        const ny = pts2D[pid][1] * 0.4 + (sy / nbs.length) * 0.6;
        if (pointInPoly2D([nx, ny], workPoly2D)) nextPts.set(pid, [nx, ny]);
      }
      for (const [pid, np] of nextPts.entries()) pts2D[pid] = np;
      lawsonDelaunayFlip(localTris, pts2D, boundaryEdgeKeys);
    }
  }

  const finalLocalPolys = sides === 4
    ? pairTrianglesToQuads(localTris, pts2D, boundaryEdgeKeys)
    : localTris;

  pushUndoSnapshot();

  const addedNodeIds = [];
  for (let pid = fixedCount; pid < pts2D.length; pid++) {
    const [px, py] = pts2D[pid];
    const v3 = basis.centroid.clone()
      .addScaledVector(basis.tangentX, px)
      .addScaledVector(basis.tangentY, py);
    const gid = doc.vertices.length;
    doc.vertices.push(v3);
    localToGlobal.push(gid);
    addedNodeIds.push(gid);
  }

  const nextFaces = doc.faces.filter((_, idx) => !removeFaceIndices.has(idx));
  const createdEdgeKeys = new Set();
  for (const lp of finalLocalPolys) {
    const gp = lp.map(li => localToGlobal[li]);
    if (wasReversed) gp.reverse();
    nextFaces.push(gp);
    for (let i = 0; i < gp.length; i++) {
      const u = gp[i], v = gp[(i + 1) % gp.length];
      createdEdgeKeys.add(u < v ? `${u}_${v}` : `${v}_${u}`);
    }
  }

  doc.faces = nextFaces;
  // Clean up standalone freeLines that are now edges of the new polygons
  doc.freeLines = doc.freeLines.filter(([u, v]) => !createdEdgeKeys.has(u < v ? `${u}_${v}` : `${v}_${u}`));

  for (const gid of addedNodeIds) selectedNodes.add(gid);
  hoveredNode = hoveredLink = hoveredFace = -1;
  rebuildVisuals();
  markDirty();

  showToast(`SplitInPolys(${sides}): selection → ${finalLocalPolys.length} polys (+${addedNodeIds.length} nodes)`);
  return { ok: true, sides, splitFacets: 1, addedNodes: addedNodeIds.length, polysCreated: finalLocalPolys.length, newNodes: addedNodeIds };
}

function splitInPolys(selectionOrSides = selectedNodes, maybeSides = 3) {
  let nodeIds = selectedNodes;
  let sides = 3;
  if (typeof selectionOrSides === 'number') {
    sides = Math.round(selectionOrSides);
  } else {
    if (selectionOrSides instanceof Set || Array.isArray(selectionOrSides)) {
      nodeIds = selectionOrSides;
    }
    if (typeof maybeSides === 'number' && Number.isFinite(maybeSides)) {
      sides = Math.round(maybeSides);
    }
  }
  sides = sides === 4 ? 4 : 3;

  const selSet = new Set(nodeIds);
  const fullFaces = [];
  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    if (fv.length >= 4 && fv.every(vi => selSet.has(vi))) {
      fullFaces.push(f);
    }
  }

  if (fullFaces.length === 0) {
    return splitArbitrarySelectionInPolys(selSet, sides);
  }

  pushUndoSnapshot();

  const fullFaceSet = new Set(fullFaces);
  const nextFaces = [];
  const addedNodeIds = [];
  let splitFacets = 0;
  let polysCreated = 0;

  for (let f = 0; f < doc.faces.length; f++) {
    const fv = doc.faces[f];
    if (!fullFaceSet.has(f)) {
      nextFaces.push(fv);
      continue;
    }

    const basis = buildFacet2DBasis(fv);
    if (!basis) {
      nextFaces.push(fv);
      continue;
    }

    const k = fv.length;
    const poly2D = fv.map(vi => basis.project(doc.vertices[vi]));

    // Ensure 2D projection is CCW for Delaunay tests
    let signedArea = 0;
    let perimeter = 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < k; i++) {
      const a = poly2D[i], b = poly2D[(i + 1) % k];
      signedArea += a[0] * b[1] - b[0] * a[1];
      perimeter += Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (a[0] < minX) minX = a[0];
      if (a[0] > maxX) maxX = a[0];
      if (a[1] < minY) minY = a[1];
      if (a[1] > maxY) maxY = a[1];
    }
    const wasReversed = signedArea < 0;
    const workFv = wasReversed ? fv.slice().reverse() : fv.slice();
    const workPoly2D = wasReversed ? poly2D.slice().reverse() : poly2D.slice();
    const h = Math.max(1e-4, perimeter / k);

    // Local point table: 0..k-1 = boundary vertices, k.. = generated interior Steiner vertices
    const pts2D = workPoly2D.map(p => [p[0], p[1]]);
    const margin = 0.52 * h;
    const dx = h;
    const dy = sides === 4 ? h : h * (Math.sqrt(3) / 2);

    const rowStart = Math.floor(minY / dy) - 1;
    const rowEnd = Math.ceil(maxY / dy) + 1;
    const colStart = Math.floor(minX / dx) - 1;
    const colEnd = Math.ceil(maxX / dx) + 1;

    for (let row = rowStart; row <= rowEnd; row++) {
      const y = row * dy;
      const xOff = (sides === 3 && (Math.abs(row) % 2 === 1)) ? dx * 0.5 : 0;
      for (let col = colStart; col <= colEnd; col++) {
        const p = [col * dx + xOff, y];
        if (!pointInPoly2D(p, workPoly2D)) continue;
        if (minDistToPolyBoundary2D(p, workPoly2D) < margin) continue;
        pts2D.push(p);
      }
    }

    // If a medium polygon had no lattice hit, add its 2D centroid if well inside
    if (pts2D.length === k && pointInPoly2D([0, 0], workPoly2D) && minDistToPolyBoundary2D([0, 0], workPoly2D) >= 0.45 * h) {
      pts2D.push([0, 0]);
    }

    // Boundary edge set (in local indices 0..k-1) so Lawson flips never break the rim
    const boundaryEdgeKeys = new Set();
    for (let i = 0; i < k; i++) {
      const u = i, v = (i + 1) % k;
      boundaryEdgeKeys.add(u < v ? `${u}_${v}` : `${v}_${u}`);
    }

    // Initial boundary triangulation via ear-clipping (local indices 0..k-1)
    const localIds = Array.from({ length: k }, (_, i) => i);
    const localTris = earClipFacet(workFv, basis).map(tri => tri.map(vi => workFv.indexOf(vi)));
    // Normalize initial localTris to strict CCW in 2D
    for (const tri of localTris) {
      if (cross2D(pts2D[tri[0]], pts2D[tri[1]], pts2D[tri[2]]) < 0) {
        const tmp = tri[1]; tri[1] = tri[2]; tri[2] = tmp;
      }
    }

    // Incrementally insert every interior Steiner point into its containing triangle
    for (let pid = k; pid < pts2D.length; pid++) {
      const p = pts2D[pid];
      for (let t = 0; t < localTris.length; t++) {
        const [a, b, c] = localTris[t];
        if (!pointInTri2D(p, pts2D[a], pts2D[b], pts2D[c], 1e-7)) continue;
        const sub = [];
        if (cross2D(pts2D[a], pts2D[b], p) > 1e-8) sub.push([a, b, pid]);
        if (cross2D(pts2D[b], pts2D[c], p) > 1e-8) sub.push([b, c, pid]);
        if (cross2D(pts2D[c], pts2D[a], p) > 1e-8) sub.push([c, a, pid]);
        if (sub.length >= 2) {
          localTris.splice(t, 1, ...sub);
        }
        break;
      }
    }

    // Constrained Delaunay edge-flipping
    lawsonDelaunayFlip(localTris, pts2D, boundaryEdgeKeys);

    // Iterative Laplacian relaxation on interior nodes + re-flipping for balanced netting
    const interiorCount = pts2D.length - k;
    if (interiorCount > 0) {
      for (let iter = 0; iter < 6; iter++) {
        const adj = Array.from({ length: pts2D.length }, () => new Set());
        for (const [a, b, c] of localTris) {
          adj[a].add(b); adj[a].add(c);
          adj[b].add(a); adj[b].add(c);
          adj[c].add(a); adj[c].add(b);
        }
        const nextPts = new Map();
        for (let pid = k; pid < pts2D.length; pid++) {
          const nbs = Array.from(adj[pid]);
          if (nbs.length === 0) continue;
          let sx = 0, sy = 0;
          for (const nb of nbs) { sx += pts2D[nb][0]; sy += pts2D[nb][1]; }
          const nx = pts2D[pid][0] * 0.4 + (sx / nbs.length) * 0.6;
          const ny = pts2D[pid][1] * 0.4 + (sy / nbs.length) * 0.6;
          if (pointInPoly2D([nx, ny], workPoly2D)) {
            nextPts.set(pid, [nx, ny]);
          }
        }
        for (const [pid, np] of nextPts.entries()) pts2D[pid] = np;
        lawsonDelaunayFlip(localTris, pts2D, boundaryEdgeKeys);
      }
    }

    // Final polygons (triangles for sides=3, paired quads for sides=4)
    const finalLocalPolys = sides === 4
      ? pairTrianglesToQuads(localTris, pts2D, boundaryEdgeKeys)
      : localTris;

    // Lift interior 2D points back into 3D mesh vertices
    const localToGlobal = workFv.slice();
    for (let pid = k; pid < pts2D.length; pid++) {
      const [px, py] = pts2D[pid];
      const v3 = basis.centroid.clone()
        .addScaledVector(basis.tangentX, px)
        .addScaledVector(basis.tangentY, py);
      const gid = doc.vertices.length;
      doc.vertices.push(v3);
      localToGlobal.push(gid);
      addedNodeIds.push(gid);
    }

    for (const lp of finalLocalPolys) {
      const gp = lp.map(li => localToGlobal[li]);
      if (wasReversed) gp.reverse();
      nextFaces.push(gp);
      polysCreated++;
    }
    splitFacets++;
  }

  doc.faces = nextFaces;
  for (const gid of addedNodeIds) selectedNodes.add(gid);
  hoveredNode = -1;
  hoveredLink = -1;
  hoveredFace = -1;
  rebuildVisuals();
  markDirty();

  showToast(`SplitInPolys(${sides}): ${splitFacets} facet(s) → ${polysCreated} polys (+${addedNodeIds.length} nodes)`);
  return { ok: true, sides, splitFacets, addedNodes: addedNodeIds.length, polysCreated, newNodes: addedNodeIds };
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

elPolyOpacity.addEventListener('input', () => {
  polyOpacity = parseFloat(elPolyOpacity.value);
  elPolyOpacityVal.textContent = polyOpacity.toFixed(2);
  if (polyMesh && polyMesh.material) polyMesh.material.opacity = polyOpacity;
  requestRender();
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
document.getElementById('btn-split-link').addEventListener('click', () => {
  const parts = parseInt(elSplitLinkParts ? elSplitLinkParts.value : '2', 10) || 2;
  splitLink(parts);
});
elBtnSplitInPolys.addEventListener('click', () => {
  const sides = parseInt(elSplitPolysSides ? elSplitPolysSides.value : '3', 10) || 3;
  splitInPolys(selectedNodes, sides);
});
elBtnSplitFacetTris.addEventListener('click', () => splitFacetToTriangles());
document.getElementById('btn-delete-nodes').addEventListener('click', () => deleteNodes());
elBtnAddBarycenter.addEventListener('click', () => addBaricenter());
elBtnAddLine.addEventListener('click', () => addLine());
if (elBtnRedrawSkin) elBtnRedrawSkin.addEventListener('click', () => redrawSkin());
if (elBtnDeleteSkin) elBtnDeleteSkin.addEventListener('click', () => deleteSelectedFaces());
if (elBtnWeldDups) elBtnWeldDups.addEventListener('click', () => weldDuplicateNodes());
if (elBtnFixWinding) elBtnFixWinding.addEventListener('click', () => fixFaceWinding());
document.getElementById('btn-scale-nodes').addEventListener('click', () => {
  scaleNodes(parseFloat(elScaleFactor.value) || 1.1);
});
elBtnCoplanarize.addEventListener('click', () => coplanarizeNodes());
elBtnExtrudeTri.addEventListener('click', () => {
  const info = extractOrderedCoplanarLoop(selectedNodes);
  if (!info) {
    showToast('Select 3+ coplanar nodes first');
    return;
  }
  const avgDist = computeAvgIntraNodeDist(info.loop);
  elExtSegments.value = '2';
  elExtTwist.value = '60';
  elExtDistance.value = avgDist.toFixed(3);
  elExtInfo.textContent = `Loop of ${info.loop.length} coplanar nodes (avg intra-node dist: ${avgDist.toFixed(3)}).`;
  openModal('modal-extrude-tri');
  elExtSegments.focus();
});
document.getElementById('btn-ext-confirm').addEventListener('click', () => {
  const res = extrudeTriangularized(selectedNodes, {
    segments: parseInt(elExtSegments.value, 10) || 2,
    twistAngle: parseFloat(elExtTwist.value) || 0,
    distance: parseFloat(elExtDistance.value)
  });
  if (res.ok) closeModal('modal-extrude-tri');
});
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
      '{"op":"split_link","parts":2,"nodes":[0,1]}',
      '{"op":"split_in_polys","sides":3,"nodes":[0,1,2,3]}',
      '{"op":"split_facet_to_triangles","nodes":[0,1,2,3]}',
      '{"op":"delete_nodes","nodes":[0]}',
      '{"op":"add_baricenter_vertex","nodes":[0,1,2]}',
      '{"op":"add_line","nodes":[0,1]}',
      '{"op":"redraw_skin"}',
      '{"op":"delete_selected_faces","nodes":[0,1,2]}',
      '{"op":"weld_duplicates","tol":0.005}',
      '{"op":"fix_winding"}',
      '{"op":"scale_nodes","factor":1.1,"nodes":[0,1,2]}',
      '{"op":"coplanarize_nodes","nodes":[0,1,2,3]}',
      '{"op":"extrude_triangularized","segments":2,"twistAngle":60,"distance":0.4,"nodes":[0,1,2,3]}',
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
    const parts = parseInt(action.parts ?? action.count ?? 2, 10) || 2;
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    const res = splitLink(parts, nodes);
    return { ok: res.splitLinks > 0, ...res };
  }

  if (op === 'split_in_polys') {
    const sides = parseInt(action.sides ?? 3, 10) || 3;
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    return splitInPolys(nodes, sides);
  }

  if (op === 'split_facet_to_triangles') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    return splitFacetToTriangles(nodes);
  }

  if (op === 'delete_nodes') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    const res = deleteNodes(nodes);
    return { ok: res.deletedNodes > 0, ...res };
  }

  if (op === 'add_baricenter_vertex' || op === 'add_baricenter') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    const tol = typeof action.tol === 'number' ? action.tol : COPLANAR_PLANE_TOL;
    return addBaricenter(nodes, tol);
  }

  if (op === 'add_line') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    return addLine(nodes);
  }

  if (op === 'redraw_skin') {
    return redrawSkin();
  }

  if (op === 'delete_selected_faces') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    return deleteSelectedFaces(nodes);
  }

  if (op === 'weld_duplicates') {
    return weldDuplicateNodes({ tol: typeof action.tol === 'number' ? action.tol : null });
  }

  if (op === 'fix_winding') {
    return fixFaceWinding();
  }

  if (op === 'scale_nodes') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    return scaleNodes(action.factor ?? 1.1, nodes);
  }

  if (op === 'coplanarize_nodes') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    return coplanarizeNodes(nodes);
  }

  if (op === 'extrude_triangularized') {
    const nodes = Array.isArray(action.nodes) ? action.nodes : selectedNodes;
    return extrudeTriangularized(nodes, {
      segments: action.segments ?? 2,
      twistAngle: action.twistAngle ?? 60,
      distance: action.distance
    });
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
    splitInPolys,
    splitFacetToTriangles,
    deleteNodes,
    addBaricenterVertex,
    addBaricenter,
    addLine,
    redrawSkin,
    deleteSelectedFaces,
    weldDuplicateNodes,
    fixFaceWinding,
    scaleNodes,
    coplanarizeNodes,
    extrudeTriangularized,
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

if (document.readyState !== 'loading') {
  boot();
} else {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
}
