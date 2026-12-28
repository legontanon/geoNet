import { GFX, createColorPalette } from './config.js';
import { buildTopologyByPreset, MESH_PRESETS } from './topology.js';
import { generatePuzzleForTier, rotateMaskCCW, rotateMaskCW, evaluateNetwork } from './solver.js';
import { TelemetryTracker } from './telemetry.js';

const COLORS = createColorPalette();
const telemetry = new TelemetryTracker('/api/telemetry');

let scene, camera, renderer, sphereGroup, raycaster, pointerNDC;
let currentMeshId = 'geo_180';
let currentTier = 'Any';
let topo = null;
let game = null;
let tileData = [];
let hoveredFace = -1;
let hoveredHexBtn = -1;

let innerShellMesh = null;
let mergedTilesMesh = null;
let pipeInstMesh = null;
let hubInstMesh = null;
let puckCollarInstMesh = null;
let puckCoreInstMesh = null;
let lockDotInstMesh = null;
let hexBtnInstMesh = null;
let serverCrystalMesh = null;

const _dummyMat = new THREE.Matrix4();
const _basisMat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _dirX = new THREE.Vector3();
const _dirY = new THREE.Vector3();
const _tmpColor = new THREE.Color();
const _zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

let moves = 0;
let startTime = 0;
let elapsedSec = 0;
let timerRunning = false;
let victoryShown = false;
let renderScheduled = false;

let isPointerDown = false;
let pointerButton = 0;
let pointerMoved = false;
let pointerDownPos = { x: 0, y: 0 };
let pointerPrevPos = { x: 0, y: 0 };
let orbitStartPerf = 0;
let orbitAngleAccum = 0;
let targetZoom = GFX.camera.defaultZoom;
let slerpAnim = null;

const container = document.getElementById('canvas-container');
const elPowered = document.getElementById('stat-powered');
const elMoves = document.getElementById('stat-moves');
const elTime = document.getElementById('stat-time');
const elCalls = document.getElementById('stat-calls');
const elDiffBadge = document.getElementById('difficulty-badge');
const elSolverBadge = document.getElementById('solver-badge');
const elMeshSelect = document.getElementById('mesh-select');
const elTierSelect = document.getElementById('tier-select');
const elGenStatus = document.getElementById('gen-status');
const elGenStatusText = document.getElementById('gen-status-text');
const elLoopWarn = document.getElementById('loop-warning');
const elVictory = document.getElementById('victory-overlay');
const elVicTime = document.getElementById('vic-time');
const elVicMoves = document.getElementById('vic-moves');
const elToast = document.getElementById('toast');
let toastTimer = null;

function showToast(msg) {
  elToast.textContent = msg;
  elToast.classList.remove('opacity-0');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elToast.classList.add('opacity-0'), 2200);
}

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function requestRender() {
  if (!renderScheduled) {
    renderScheduled = true;
    requestAnimationFrame(renderFrame);
  }
}

function initThree() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(COLORS.bg);

  camera = new THREE.PerspectiveCamera(
    GFX.camera.fov,
    window.innerWidth / window.innerHeight,
    GFX.camera.near,
    GFX.camera.far
  );
  camera.position.set(0, 0, targetZoom);

  renderer = new THREE.WebGLRenderer({
    antialias: GFX.renderer.antialias,
    powerPreference: GFX.renderer.powerPreference
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, GFX.renderer.maxDpr));
  renderer.setSize(window.innerWidth, window.innerHeight);
  container.appendChild(renderer.domElement);

  scene.add(new THREE.AmbientLight(GFX.lights.ambient.color, GFX.lights.ambient.intensity));
  for (const key of ['key', 'rim', 'fill']) {
    const l = GFX.lights[key];
    const dir = new THREE.DirectionalLight(l.color, l.intensity);
    dir.position.set(...l.pos);
    scene.add(dir);
  }

  sphereGroup = new THREE.Group();
  scene.add(sphereGroup);

  raycaster = new THREE.Raycaster();
  pointerNDC = new THREE.Vector2();

  setInterval(() => {
    if (timerRunning) {
      elapsedSec = Math.floor((performance.now() - startTime) / 1000);
      elTime.textContent = formatTime(elapsedSec);
    }
  }, 1000);

  bindEvents();
}

function disposeSphereGroup() {
  const meshes = [
    innerShellMesh, mergedTilesMesh, pipeInstMesh, hubInstMesh,
    puckCollarInstMesh, puckCoreInstMesh, lockDotInstMesh,
    hexBtnInstMesh, serverCrystalMesh
  ];
  for (const mesh of meshes) {
    if (!mesh) continue;
    sphereGroup.remove(mesh);
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) {
      if (Array.isArray(mesh.material)) mesh.material.forEach(m => m.dispose());
      else mesh.material.dispose();
    }
  }
  innerShellMesh = mergedTilesMesh = pipeInstMesh = hubInstMesh = null;
  puckCollarInstMesh = puckCoreInstMesh = lockDotInstMesh = hexBtnInstMesh = serverCrystalMesh = null;
  tileData = [];
  hoveredFace = -1;
  hoveredHexBtn = -1;
}

function buildMeshVisuals() {
  disposeSphereGroup();

  const { N, vertices, vertexNormals, faces } = topo;
  const G = GFX.geometry;
  const M = GFX.materials;

  let totalEdgeLen = 0;
  const hubFaces = [];
  const puckFaces = [];

  for (let f = 0; f < N; f++) {
    const [i0, i1, i2] = faces[f];
    const v0 = vertices[i0].clone().multiplyScalar(GFX.sphereRadius);
    const v1 = vertices[i1].clone().multiplyScalar(GFX.sphereRadius);
    const v2 = vertices[i2].clone().multiplyScalar(GFX.sphereRadius);

    const centroid = new THREE.Vector3().add(v0).add(v1).add(v2).divideScalar(3);
    totalEdgeLen += v0.distanceTo(v1) + v1.distanceTo(v2) + v2.distanceTo(v0);

    const normal = new THREE.Vector3()
      .crossVectors(new THREE.Vector3().subVectors(v1, v0), new THREE.Vector3().subVectors(v2, v0))
      .normalize();
    const tangentX = new THREE.Vector3().subVectors(v0, centroid).normalize();
    const tangentY = new THREE.Vector3().crossVectors(normal, tangentX).normalize();

    const midpoints = [
      new THREE.Vector3().addVectors(v0, v1).multiplyScalar(0.5),
      new THREE.Vector3().addVectors(v1, v2).multiplyScalar(0.5),
      new THREE.Vector3().addVectors(v2, v0).multiplyScalar(0.5)
    ];
    const edgeAngles = [];
    const edgeLengths = [];
    for (let k = 0; k < 3; k++) {
      const d = new THREE.Vector3().subVectors(midpoints[k], centroid);
      edgeAngles.push(Math.atan2(d.dot(tangentY), d.dot(tangentX)));
      edgeLengths.push(d.length());
    }

    const sm = game.solvedMasks[f];
    const deg = (sm & 1) + ((sm >> 1) & 1) + ((sm >> 2) & 1);
    const isRoot = f === game.rootFace;

    let hubIdx = -1;
    let puckIdx = -1;
    if (!isRoot) {
      if (deg === 1) { puckIdx = puckFaces.length; puckFaces.push(f); }
      else { hubIdx = hubFaces.length; hubFaces.push(f); }
    }

    tileData.push({
      faceId: f, v0, v1, v2, centroid, normal, tangentX, tangentY,
      edgeAngles, edgeLengths, deg, isRoot, hubIdx, puckIdx,
      locked: false, anim: null
    });
  }

  const avgEdgeLen = totalEdgeLen / (3 * N);
  const pipeRadius = avgEdgeLen * G.pipeRadiusFactor;
  const pipeLift = avgEdgeLen * G.pipeLiftFactor;

  // 1) Universal Normal-Offset Inner Shell (works for Spheres, Cubes, Toruses, & arbitrary meshes)
  const shellOffset = Math.min(avgEdgeLen * G.innerShellOffsetFactor, GFX.sphereRadius * 0.05);
  const shellPositions = new Float32Array(N * 9);
  const tmpS = new THREE.Vector3();
  for (let f = 0; f < N; f++) {
    const [i0, i1, i2] = faces[f];
    const b = f * 9;
    tmpS.copy(vertices[i0]).multiplyScalar(GFX.sphereRadius).addScaledVector(vertexNormals[i0], -shellOffset);
    shellPositions[b] = tmpS.x; shellPositions[b + 1] = tmpS.y; shellPositions[b + 2] = tmpS.z;
    tmpS.copy(vertices[i1]).multiplyScalar(GFX.sphereRadius).addScaledVector(vertexNormals[i1], -shellOffset);
    shellPositions[b + 3] = tmpS.x; shellPositions[b + 4] = tmpS.y; shellPositions[b + 5] = tmpS.z;
    tmpS.copy(vertices[i2]).multiplyScalar(GFX.sphereRadius).addScaledVector(vertexNormals[i2], -shellOffset);
    shellPositions[b + 6] = tmpS.x; shellPositions[b + 7] = tmpS.y; shellPositions[b + 8] = tmpS.z;
  }
  const shellGeo = new THREE.BufferGeometry();
  shellGeo.setAttribute('position', new THREE.BufferAttribute(shellPositions, 3));
  innerShellMesh = new THREE.Mesh(
    shellGeo,
    new THREE.MeshBasicMaterial({ color: GFX.colors.innerCore })
  );
  sphereGroup.add(innerShellMesh);

  // 2) Merged Outer Tile Bases
  const positions = new Float32Array(N * 9);
  const colors = new Float32Array(N * 9);
  const tmpV = new THREE.Vector3();
  for (let f = 0; f < N; f++) {
    const t = tileData[f];
    const b = f * 9;
    tmpV.copy(t.v0).lerp(t.centroid, G.tileInset);
    positions[b] = tmpV.x; positions[b + 1] = tmpV.y; positions[b + 2] = tmpV.z;
    tmpV.copy(t.v1).lerp(t.centroid, G.tileInset);
    positions[b + 3] = tmpV.x; positions[b + 4] = tmpV.y; positions[b + 5] = tmpV.z;
    tmpV.copy(t.v2).lerp(t.centroid, G.tileInset);
    positions[b + 6] = tmpV.x; positions[b + 7] = tmpV.y; positions[b + 8] = tmpV.z;
  }

  const mergedGeo = new THREE.BufferGeometry();
  mergedGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const colorAttr = new THREE.BufferAttribute(colors, 3);
  colorAttr.setUsage(THREE.DynamicDrawUsage);
  mergedGeo.setAttribute('color', colorAttr);
  mergedGeo.computeVertexNormals();

  mergedTilesMesh = new THREE.Mesh(
    mergedGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: M.tileRoughness, metalness: M.tileMetalness })
  );
  sphereGroup.add(mergedTilesMesh);

  // 3) Pipes InstancedMesh
  const unitCylGeo = new THREE.CylinderGeometry(1, 1, 1, G.pipeRadialSegments, 1, false);
  unitCylGeo.rotateZ(-Math.PI / 2);
  unitCylGeo.translate(0.5, 0, 0);
  pipeInstMesh = new THREE.InstancedMesh(
    unitCylGeo,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: M.pipeRoughness, metalness: M.pipeMetalness }),
    3 * N
  );
  pipeInstMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  sphereGroup.add(pipeInstMesh);

  // 4) Hubs InstancedMesh
  hubInstMesh = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, G.hubSegW, G.hubSegH),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: M.pipeRoughness, metalness: M.pipeMetalness }),
    Math.max(1, hubFaces.length)
  );
  for (let i = 0; i < hubFaces.length; i++) {
    const t = tileData[hubFaces[i]];
    _pos.copy(t.centroid).addScaledVector(t.normal, pipeLift);
    _quat.identity();
    _scale.setScalar(pipeRadius * G.hubScaleFactor);
    _dummyMat.compose(_pos, _quat, _scale);
    hubInstMesh.setMatrixAt(i, _dummyMat);
  }
  hubInstMesh.instanceMatrix.needsUpdate = true;
  sphereGroup.add(hubInstMesh);

  // 5 & 6) Terminal Pucks InstancedMeshes
  const collarGeo = new THREE.CylinderGeometry(1, 1, G.puckCollarHeight, G.puckSegments);
  collarGeo.rotateX(Math.PI / 2);
  puckCollarInstMesh = new THREE.InstancedMesh(
    collarGeo,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: M.puckCollarRoughness, metalness: M.puckCollarMetalness }),
    Math.max(1, puckFaces.length)
  );

  const corePuckGeo = new THREE.CylinderGeometry(1, 1, G.puckCoreHeight, G.puckSegments);
  corePuckGeo.rotateX(Math.PI / 2);
  puckCoreInstMesh = new THREE.InstancedMesh(
    corePuckGeo,
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
    Math.max(1, puckFaces.length)
  );

  for (let i = 0; i < puckFaces.length; i++) {
    const t = tileData[puckFaces[i]];
    _basisMat.makeBasis(t.tangentX, t.tangentY, t.normal);
    _quat.setFromRotationMatrix(_basisMat);

    _pos.copy(t.centroid).addScaledVector(t.normal, pipeLift);
    _scale.setScalar(G.puckCollarScale * pipeRadius);
    _dummyMat.compose(_pos, _quat, _scale);
    puckCollarInstMesh.setMatrixAt(i, _dummyMat);

    _pos.copy(t.centroid).addScaledVector(t.normal, pipeLift + pipeRadius * G.puckCoreLiftFactor);
    _scale.set(G.puckCoreScale * pipeRadius, G.puckCoreScale * pipeRadius, G.puckCollarScale * pipeRadius);
    _dummyMat.compose(_pos, _quat, _scale);
    puckCoreInstMesh.setMatrixAt(i, _dummyMat);
  }
  puckCollarInstMesh.instanceMatrix.needsUpdate = true;
  puckCoreInstMesh.instanceMatrix.needsUpdate = true;
  sphereGroup.add(puckCollarInstMesh);
  sphereGroup.add(puckCoreInstMesh);

  // 7) Lock Dots InstancedMesh
  const lockGeo = new THREE.CylinderGeometry(1, 1, G.lockDotHeight, G.lockDotSegments);
  lockGeo.rotateX(Math.PI / 2);
  lockDotInstMesh = new THREE.InstancedMesh(lockGeo, new THREE.MeshBasicMaterial({ color: COLORS.lockDot }), N);
  for (let f = 0; f < N; f++) lockDotInstMesh.setMatrixAt(f, _zeroMatrix);
  lockDotInstMesh.instanceMatrix.needsUpdate = true;
  sphereGroup.add(lockDotInstMesh);

  // 8) Unlocked Hexagon Vertex Flip Buttons InstancedMesh
  if (topo.hexVertices.length > 0) {
    const hexBtnGeo = new THREE.CylinderGeometry(1, 1, G.hexBtnHeight, 6);
    hexBtnGeo.rotateX(Math.PI / 2);
    hexBtnInstMesh = new THREE.InstancedMesh(
      hexBtnGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: M.hexBtnRoughness, metalness: M.hexBtnMetalness }),
      topo.hexVertices.length
    );
    hexBtnInstMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    sphereGroup.add(hexBtnInstMesh);
  }

  // 9) Server Crystal
  const rootT = tileData[game.rootFace];
  serverCrystalMesh = new THREE.Mesh(
    new THREE.OctahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({
      color: COLORS.serverCore,
      emissive: COLORS.serverEmissive,
      emissiveIntensity: M.serverEmissiveIntensity,
      roughness: M.serverRoughness,
      metalness: M.serverMetalness
    })
  );
  _basisMat.makeBasis(rootT.tangentX, rootT.tangentY, rootT.normal);
  serverCrystalMesh.quaternion.setFromRotationMatrix(_basisMat);
  serverCrystalMesh.position.copy(rootT.centroid).addScaledVector(rootT.normal, pipeLift + pipeRadius * G.serverLiftFactor);
  serverCrystalMesh.scale.set(pipeRadius * G.serverScaleXY, pipeRadius * G.serverScaleXY, pipeRadius * G.serverScaleZ);
  sphereGroup.add(serverCrystalMesh);

  game.avgEdgeLen = avgEdgeLen;
  game.pipeRadius = pipeRadius;
  game.pipeLift = pipeLift;

  for (let f = 0; f < N; f++) updateTilePipesStatic(f, game.currentMasks[f]);
  pipeInstMesh.instanceMatrix.needsUpdate = true;
  updateAllHexButtons();
  alignNormalToCamera(rootT.normal, false);
}

function isHexUnlocked(hexIdx) {
  const inc = topo.vertexFaces[topo.hexVertices[hexIdx]];
  for (let i = 0; i < inc.length; i++) {
    if (tileData[inc[i].faceId].locked) return false;
  }
  return true;
}

function updateHexButtonInstance(hexIdx) {
  if (!hexBtnInstMesh || !topo || !game) return;
  if (!isHexUnlocked(hexIdx)) {
    hexBtnInstMesh.setMatrixAt(hexIdx, _zeroMatrix);
    return;
  }
  const G = GFX.geometry;
  const vIdx = topo.hexVertices[hexIdx];
  const vPos = topo.vertices[vIdx];
  const normal = topo.vertexNormals[vIdx];
  const ref = Math.abs(normal.y) < 0.9 ? _dirY.set(0, 1, 0) : _dirY.set(1, 0, 0);
  _dirX.crossVectors(ref, normal).normalize();
  _dirY.crossVectors(normal, _dirX).normalize();
  _basisMat.makeBasis(_dirX, _dirY, normal);
  _quat.setFromRotationMatrix(_basisMat);

  const radius = game.avgEdgeLen * G.hexBtnRadiusFactor * (hexIdx === hoveredHexBtn ? G.hexBtnHoverScale : 1.0);
  _pos.copy(vPos).multiplyScalar(GFX.sphereRadius).addScaledVector(normal, game.avgEdgeLen * G.hexBtnLiftFactor);
  _scale.setScalar(radius);
  _dummyMat.compose(_pos, _quat, _scale);
  hexBtnInstMesh.setMatrixAt(hexIdx, _dummyMat);
  hexBtnInstMesh.setColorAt(hexIdx, hexIdx === hoveredHexBtn ? COLORS.hexBtnHover : COLORS.hexBtnIdle);
}

function updateAllHexButtons() {
  if (!hexBtnInstMesh || !topo) return;
  for (let h = 0; h < topo.hexVertices.length; h++) updateHexButtonInstance(h);
  hexBtnInstMesh.instanceMatrix.needsUpdate = true;
  if (hexBtnInstMesh.instanceColor) hexBtnInstMesh.instanceColor.needsUpdate = true;
}

function updateHexButtonsForFace(faceId) {
  if (!hexBtnInstMesh || !topo) return;
  for (const h of topo.faceHexButtons[faceId]) {
    if (hoveredHexBtn === h && !isHexUnlocked(h)) hoveredHexBtn = -1;
    updateHexButtonInstance(h);
  }
  hexBtnInstMesh.instanceMatrix.needsUpdate = true;
  if (hexBtnInstMesh.instanceColor) hexBtnInstMesh.instanceColor.needsUpdate = true;
}

function setPipeArmMatrix(instIdx, t, angle, length) {
  _dirX.copy(t.tangentX).multiplyScalar(Math.cos(angle)).addScaledVector(t.tangentY, Math.sin(angle));
  _dirY.crossVectors(t.normal, _dirX);
  _basisMat.makeBasis(_dirX, _dirY, t.normal);
  _quat.setFromRotationMatrix(_basisMat);
  _pos.copy(t.centroid).addScaledVector(t.normal, game.pipeLift);
  _scale.set(length, game.pipeRadius, game.pipeRadius);
  _dummyMat.compose(_pos, _quat, _scale);
  pipeInstMesh.setMatrixAt(instIdx, _dummyMat);
}

function updateTilePipesStatic(f, mask) {
  const t = tileData[f];
  const baseIdx = f * 3;
  for (let k = 0; k < 3; k++) {
    if ((mask >> k) & 1) setPipeArmMatrix(baseIdx + k, t, t.edgeAngles[k], t.edgeLengths[k]);
    else pipeInstMesh.setMatrixAt(baseIdx + k, _zeroMatrix);
  }
}

function updateTileBaseColor(f) {
  if (!mergedTilesMesh || !game || !game.evalRes) return;
  const t = tileData[f];
  const isPow = game.evalRes.powered[f] === 1;
  if (t.locked) _tmpColor.copy(COLORS.tileLocked);
  else if (isPow) _tmpColor.copy(COLORS.tilePowered);
  else _tmpColor.copy(COLORS.tileUnpowered);
  if (f === hoveredFace) _tmpColor.add(COLORS.tileHoverTint);

  const attr = mergedTilesMesh.geometry.attributes.color;
  const base = f * 3;
  attr.setXYZ(base, _tmpColor.r, _tmpColor.g, _tmpColor.b);
  attr.setXYZ(base + 1, _tmpColor.r, _tmpColor.g, _tmpColor.b);
  attr.setXYZ(base + 2, _tmpColor.r, _tmpColor.g, _tmpColor.b);
  attr.needsUpdate = true;
}

function updateLockDotInstance(f) {
  const t = tileData[f];
  const G = GFX.geometry;
  if (t.locked) {
    _basisMat.makeBasis(t.tangentX, t.tangentY, t.normal);
    _quat.setFromRotationMatrix(_basisMat);
    const cornerDist = t.v0.distanceTo(t.centroid) * G.lockDotCornerFactor;
    _pos.copy(t.centroid)
      .addScaledVector(t.tangentX, cornerDist)
      .addScaledVector(t.normal, game.pipeLift * G.lockDotLiftFactor);
    _scale.setScalar(game.pipeRadius * G.lockDotScaleFactor);
    _dummyMat.compose(_pos, _quat, _scale);
    lockDotInstMesh.setMatrixAt(f, _dummyMat);
  } else {
    lockDotInstMesh.setMatrixAt(f, _zeroMatrix);
  }
  lockDotInstMesh.instanceMatrix.needsUpdate = true;
}

function updateTileAnimations(now) {
  let anyActive = false;
  let matrixDirty = false;
  for (let f = 0; f < tileData.length; f++) {
    const t = tileData[f];
    if (!t.anim) continue;
    const p = Math.min(1, (now - t.anim.startTime) / GFX.animDurationMs);
    const ease = 1 - Math.pow(1 - p, 3);
    const { dir, oldMask, newMask } = t.anim;

    if (p >= 1) {
      t.anim = null;
      updateTilePipesStatic(f, newMask);
      matrixDirty = true;
    } else {
      anyActive = true;
      matrixDirty = true;
      const baseIdx = f * 3;
      for (let k = 0; k < 3; k++) {
        if ((oldMask >> k) & 1) {
          const targetK = (k + dir + 3) % 3;
          let delta = t.edgeAngles[targetK] - t.edgeAngles[k];
          if (dir === 1 && delta <= 0) delta += Math.PI * 2;
          if (dir === -1 && delta >= 0) delta -= Math.PI * 2;
          const angle = t.edgeAngles[k] + delta * ease;
          const len = t.edgeLengths[k] + (t.edgeLengths[targetK] - t.edgeLengths[k]) * ease;
          setPipeArmMatrix(baseIdx + k, t, angle, len);
        } else {
          pipeInstMesh.setMatrixAt(baseIdx + k, _zeroMatrix);
        }
      }
    }
  }
  if (matrixDirty && pipeInstMesh) pipeInstMesh.instanceMatrix.needsUpdate = true;
  return anyActive;
}

function refreshNetworkVisuals() {
  const res = evaluateNetwork(topo, game.currentMasks, game.rootFace);
  game.evalRes = res;

  const colorAttr = mergedTilesMesh.geometry.attributes.color;
  for (let f = 0; f < topo.N; f++) {
    const t = tileData[f];
    const isPow = res.powered[f] === 1;
    const isLoop = res.inLoopFace[f] === 1;

    if (t.locked) _tmpColor.copy(COLORS.tileLocked);
    else if (isPow) _tmpColor.copy(COLORS.tilePowered);
    else _tmpColor.copy(COLORS.tileUnpowered);
    if (f === hoveredFace) _tmpColor.add(COLORS.tileHoverTint);

    const vBase = f * 3;
    colorAttr.setXYZ(vBase, _tmpColor.r, _tmpColor.g, _tmpColor.b);
    colorAttr.setXYZ(vBase + 1, _tmpColor.r, _tmpColor.g, _tmpColor.b);
    colorAttr.setXYZ(vBase + 2, _tmpColor.r, _tmpColor.g, _tmpColor.b);

    const pipeCol = isLoop ? COLORS.pipeLoop : (isPow ? COLORS.pipePowered : COLORS.pipeUnpowered);
    const pBase = f * 3;
    pipeInstMesh.setColorAt(pBase, pipeCol);
    pipeInstMesh.setColorAt(pBase + 1, pipeCol);
    pipeInstMesh.setColorAt(pBase + 2, pipeCol);

    if (t.hubIdx !== -1) hubInstMesh.setColorAt(t.hubIdx, pipeCol);
    if (t.puckIdx !== -1) {
      puckCollarInstMesh.setColorAt(t.puckIdx, pipeCol);
      puckCoreInstMesh.setColorAt(
        t.puckIdx,
        isLoop ? COLORS.coreLoop : (isPow ? COLORS.corePowered : COLORS.coreUnpowered)
      );
    }
  }

  colorAttr.needsUpdate = true;
  if (pipeInstMesh.instanceColor) pipeInstMesh.instanceColor.needsUpdate = true;
  if (hubInstMesh.instanceColor) hubInstMesh.instanceColor.needsUpdate = true;
  if (puckCollarInstMesh.instanceColor) puckCollarInstMesh.instanceColor.needsUpdate = true;
  if (puckCoreInstMesh.instanceColor) puckCoreInstMesh.instanceColor.needsUpdate = true;

  elPowered.textContent = `${res.poweredCount} / ${topo.N}`;
  elMoves.textContent = String(moves);
  elLoopWarn.classList.toggle('hidden', res.loopEdgeCount === 0);

  requestRender();
  return res;
}

function checkVictory(res) {
  if (!victoryShown && res.poweredCount === topo.N && res.loopEdgeCount === 0) {
    victoryShown = true;
    timerRunning = false;
    telemetry.finish('solved', null, game, false);
    elVicTime.textContent = formatTime(elapsedSec);
    elVicMoves.textContent = String(moves);
    setTimeout(() => elVictory.classList.remove('hidden'), 320);
  }
}

function updateDifficultyBadge(diff, solver, seed) {
  const styles = {
    Easy:   'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    Medium: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
    Hard:   'bg-amber-500/15 text-amber-300 border-amber-500/35',
    Brutal: 'bg-rose-500/15 text-rose-300 border-rose-500/40'
  };
  elDiffBadge.className = `ml-auto text-[11px] mono font-semibold px-2 py-0.5 rounded-full border cursor-help ${styles[diff.tier] || styles.Medium}`;
  elDiffBadge.textContent = `${diff.tier} · ${diff.score.toFixed(1)}`;
  elDiffBadge.title =
    `Seed: ${seed}\n` +
    `Score: ${diff.score.toFixed(1)} (${diff.tier})\n` +
    `U: ${diff.components.U} / P: ${diff.components.P} / L: ${diff.components.L}\n` +
    `no_la_unk: ${solver.no_lookahead_unknowns}, prop_passes: ${solver.prop_passes}, ` +
    `la_checks: ${solver.lookahead_checks}, spec_passes: ${solver.spec_prop_passes}`;
}

function startNewGame(meshId = currentMeshId, targetTier = currentTier, abandonReason = 'new_game', fixedSeed = null) {
  if (game && !victoryShown) {
    telemetry.finish('abandoned', abandonReason, game, false);
  }
  currentMeshId = MESH_PRESETS[meshId] ? meshId : 'geo_180';
  currentTier = targetTier;
  elVictory.classList.add('hidden');
  victoryShown = false;
  moves = 0;
  elapsedSec = 0;
  elTime.textContent = '00:00';

  if (elMeshSelect.value !== currentMeshId) elMeshSelect.value = currentMeshId;
  if (elTierSelect.value !== targetTier) elTierSelect.value = targetTier;

  const runGeneration = () => {
    topo = buildTopologyByPreset(currentMeshId);
    const { puzzle, matched, attempts } = generatePuzzleForTier(topo, targetTier, fixedSeed);
    game = puzzle;
    elGenStatus.classList.add('hidden');
    startTime = performance.now();
    timerRunning = true;

    updateDifficultyBadge(game.difficulty, game.solver, game.seed);
    if (game.isUnique) {
      elSolverBadge.textContent = game.mutations > 0 ? `Unique ✓ (${game.mutations})` : 'Unique ✓';
      elSolverBadge.className = 'text-[10px] mono px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
    } else {
      elSolverBadge.textContent = `Near-Unique (${game.unknownRemaining})`;
      elSolverBadge.className = 'text-[10px] mono px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30';
    }

    if (targetTier !== 'Any' && !matched && !fixedSeed) {
      showToast(`Closest to ${targetTier}: ${game.difficulty.tier} · ${game.difficulty.score.toFixed(1)} (${attempts} tries)`);
    }

    buildMeshVisuals();
    telemetry.startAttempt({ meshId: currentMeshId, targetTier, topo, game, gfx: GFX });
    const res = refreshNetworkVisuals();
    checkVictory(res);
  };

  if (targetTier !== 'Any' && !fixedSeed) {
    elGenStatusText.textContent = `Searching ${targetTier} board...`;
    elGenStatus.classList.remove('hidden');
    setTimeout(runGeneration, 16);
  } else {
    runGeneration();
  }
}

function alignNormalToCamera(localNormal, animate = true) {
  const targetDir = new THREE.Vector3(0, 0, 1);
  const worldNormal = localNormal.clone().applyQuaternion(sphereGroup.quaternion).normalize();
  const deltaQ = new THREE.Quaternion().setFromUnitVectors(worldNormal, targetDir);
  const endQ = deltaQ.multiply(sphereGroup.quaternion).normalize();

  if (!animate) {
    sphereGroup.quaternion.copy(endQ);
    slerpAnim = null;
  } else {
    slerpAnim = {
      startQ: sphereGroup.quaternion.clone(),
      endQ,
      startTime: performance.now(),
      duration: GFX.slerpDurationMs
    };
  }
  requestRender();
}

function findNearestUnpowered() {
  if (!game || !game.evalRes) return;
  const { powered } = game.evalRes;
  let bestFace = -1;
  let bestDot = -2;
  const camDir = new THREE.Vector3(0, 0, 1);
  const tmp = new THREE.Vector3();

  for (let f = 0; f < topo.N; f++) {
    if (!powered[f]) {
      tmp.copy(tileData[f].normal).applyQuaternion(sphereGroup.quaternion);
      const d = tmp.dot(camDir);
      if (d > bestDot) {
        bestDot = d;
        bestFace = f;
      }
    }
  }

  if (bestFace === -1) {
    showToast('All tiles are powered!');
  } else {
    telemetry.recordFind(bestFace);
    alignNormalToCamera(tileData[bestFace].normal, true);
  }
}

function rotateTile(faceId, dir) {
  const t = tileData[faceId];
  if (!t) return;
  const oldMask = game.currentMasks[faceId];
  if (t.locked) {
    telemetry.recordReject('X', faceId, oldMask);
    showToast('Tile is locked (Shift+Click to unlock)');
    return;
  }
  if (oldMask === 7 || oldMask === 0) {
    telemetry.recordReject('I', faceId, oldMask);
    return;
  }

  const newMask = dir === 1 ? rotateMaskCCW(oldMask) : rotateMaskCW(oldMask);
  game.currentMasks[faceId] = newMask;
  moves++;

  t.anim = { startTime: performance.now(), dir, oldMask, newMask };
  const res = refreshNetworkVisuals();
  telemetry.recordRotate(faceId, dir, oldMask, newMask, res);
  checkVictory(res);
}

function toggleLock(faceId) {
  const t = tileData[faceId];
  if (!t) return;
  t.locked = !t.locked;
  updateLockDotInstance(faceId);
  updateTileBaseColor(faceId);
  updateHexButtonsForFace(faceId);
  const mask = game.currentMasks[faceId];
  telemetry.recordLockToggle(faceId, t.locked, mask, mask === game.solvedMasks[faceId], game.evalRes);
  requestRender();
}

function flipHexagon(hexIdx) {
  if (!topo || !game || !isHexUnlocked(hexIdx)) return;
  const vIdx = topo.hexVertices[hexIdx];
  const inc = topo.vertexFaces[vIdx];
  const now = performance.now();
  let changedCount = 0;

  for (let i = 0; i < inc.length; i++) {
    const { faceId, corner } = inc[i];
    const oldMask = game.currentMasks[faceId];
    if (oldMask === 7 || oldMask === 0) continue;

    const edgeA = corner;
    const edgeB = (corner + 2) % 3;
    const edgeO = (corner + 1) % 3;
    const bitA = (oldMask >> edgeA) & 1;
    const bitB = (oldMask >> edgeB) & 1;
    const bitO = (oldMask >> edgeO) & 1;
    const newMask = (bitO << edgeO) | (bitB << edgeA) | (bitA << edgeB);

    if (newMask !== oldMask) {
      game.currentMasks[faceId] = newMask;
      const dir = rotateMaskCCW(oldMask) === newMask ? 1 : -1;
      tileData[faceId].anim = { startTime: now, dir, oldMask, newMask };
      changedCount++;
    }
  }

  if (changedCount > 0) {
    moves++;
    const res = refreshNetworkVisuals();
    telemetry.recordHexFlip(hexIdx, changedCount, res);
    checkVictory(res);
  } else {
    showToast('Hexagon is already symmetric across its axes');
  }
}

function pickTarget(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);

  if (hexBtnInstMesh) {
    const hexHits = raycaster.intersectObject(hexBtnInstMesh, false);
    if (hexHits.length > 0 && hexHits[0].instanceId !== undefined && isHexUnlocked(hexHits[0].instanceId)) {
      return { type: 'hex', id: hexHits[0].instanceId };
    }
  }
  if (mergedTilesMesh) {
    const tileHits = raycaster.intersectObject(mergedTilesMesh, false);
    if (tileHits.length > 0) {
      return { type: 'tile', id: Math.floor(tileHits[0].faceIndex) };
    }
  }
  return { type: 'none', id: -1 };
}

function setHoverTarget(target) {
  const nextFace = target.type === 'tile' ? target.id : -1;
  const nextHex = target.type === 'hex' ? target.id : -1;
  if (hoveredFace === nextFace && hoveredHexBtn === nextHex) return;

  const prevFace = hoveredFace;
  const prevHex = hoveredHexBtn;
  hoveredFace = nextFace;
  hoveredHexBtn = nextHex;

  if (prevFace !== -1) updateTileBaseColor(prevFace);
  if (hoveredFace !== -1) updateTileBaseColor(hoveredFace);

  if (prevHex !== -1 || hoveredHexBtn !== -1) {
    if (prevHex !== -1) updateHexButtonInstance(prevHex);
    if (hoveredHexBtn !== -1) updateHexButtonInstance(hoveredHexBtn);
    if (hexBtnInstMesh) {
      hexBtnInstMesh.instanceMatrix.needsUpdate = true;
      if (hexBtnInstMesh.instanceColor) hexBtnInstMesh.instanceColor.needsUpdate = true;
    }
  }

  container.classList.toggle('hover-tile', hoveredFace !== -1 || hoveredHexBtn !== -1);
  requestRender();
}

function bindEvents() {
  const dom = renderer.domElement;
  dom.addEventListener('contextmenu', e => e.preventDefault());

  dom.addEventListener('pointerdown', e => {
    isPointerDown = true;
    pointerButton = e.button;
    pointerMoved = false;
    pointerDownPos.x = e.clientX;
    pointerDownPos.y = e.clientY;
    pointerPrevPos.x = e.clientX;
    pointerPrevPos.y = e.clientY;
    orbitStartPerf = performance.now();
    orbitAngleAccum = 0;
    slerpAnim = null;
    dom.setPointerCapture(e.pointerId);
  });

  dom.addEventListener('pointermove', e => {
    if (!isPointerDown) {
      setHoverTarget(pickTarget(e.clientX, e.clientY));
      return;
    }

    const totalDist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    if (totalDist > GFX.camera.dragThresholdPx) {
      pointerMoved = true;
      container.classList.add('dragging');
      setHoverTarget({ type: 'none', id: -1 });
    }

    if (pointerMoved) {
      const dx = e.clientX - pointerPrevPos.x;
      const dy = e.clientY - pointerPrevPos.y;
      const angle = Math.hypot(dx, dy) * GFX.camera.orbitSpeed;
      if (angle > 1e-5) {
        orbitAngleAccum += angle;
        const axis = new THREE.Vector3(dy, dx, 0).normalize();
        const qDelta = new THREE.Quaternion().setFromAxisAngle(axis, angle);
        sphereGroup.quaternion.premultiply(qDelta).normalize();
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

    if (pointerMoved) {
      if (orbitAngleAccum > 0.01) {
        telemetry.recordOrbit(performance.now() - orbitStartPerf, orbitAngleAccum);
      }
      return;
    }

    const target = pickTarget(e.clientX, e.clientY);
    if (target.type === 'hex') {
      if (!e.shiftKey && pointerButton === 0) flipHexagon(target.id);
    } else if (target.type === 'tile') {
      if (e.shiftKey || pointerButton === 1) toggleLock(target.id);
      else if (pointerButton === 2) rotateTile(target.id, -1);
      else if (pointerButton === 0) rotateTile(target.id, 1);
    }
  });

  dom.addEventListener('wheel', e => {
    e.preventDefault();
    targetZoom = Math.max(
      GFX.camera.minZoom,
      Math.min(GFX.camera.maxZoom, targetZoom + e.deltaY * GFX.camera.zoomWheelSpeed)
    );
    telemetry.recordZoom();
    requestRender();
  }, { passive: false });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    requestRender();
  });

  window.addEventListener('keydown', e => {
    if (e.key === 'f' || e.key === 'F') findNearestUnpowered();
  });

  document.addEventListener('visibilitychange', () => {
    telemetry.recordVisibility(document.hidden);
  });

  window.addEventListener('pagehide', () => {
    if (game && !victoryShown) telemetry.finish('abandoned', 'page_unload', game, true);
  });

  elMeshSelect.addEventListener('change', () => {
    startNewGame(elMeshSelect.value, currentTier, 'mesh_change');
  });
  elTierSelect.addEventListener('change', () => {
    startNewGame(currentMeshId, elTierSelect.value, 'tier_change');
  });
  document.getElementById('btn-new').addEventListener('click', () => startNewGame(currentMeshId, currentTier, 'new_game'));
  document.getElementById('btn-find').addEventListener('click', findNearestUnpowered);
  document.getElementById('btn-clear-locks').addEventListener('click', () => {
    let cleared = 0;
    for (let f = 0; f < tileData.length; f++) {
      if (tileData[f].locked) {
        tileData[f].locked = false;
        updateLockDotInstance(f);
        updateTileBaseColor(f);
        cleared++;
      }
    }
    if (cleared > 0) {
      updateAllHexButtons();
      telemetry.recordClearLocks(cleared);
      requestRender();
      showToast(`Cleared ${cleared} locks`);
    }
  });
  document.getElementById('btn-vic-inspect').addEventListener('click', () => elVictory.classList.add('hidden'));
  document.getElementById('btn-vic-again').addEventListener('click', () => startNewGame(currentMeshId, currentTier, 'play_again'));
}

function renderFrame(now) {
  renderScheduled = false;
  let needsAnotherFrame = false;

  const zoomDiff = targetZoom - camera.position.z;
  if (Math.abs(zoomDiff) > 0.001) {
    camera.position.z += zoomDiff * GFX.camera.zoomLerp;
    needsAnotherFrame = true;
  } else {
    camera.position.z = targetZoom;
  }

  if (slerpAnim) {
    const p = Math.min(1, (now - slerpAnim.startTime) / slerpAnim.duration);
    const ease = 1 - Math.pow(1 - p, 3);
    THREE.Quaternion.slerp(slerpAnim.startQ, slerpAnim.endQ, sphereGroup.quaternion, ease);
    if (p >= 1) slerpAnim = null;
    else needsAnotherFrame = true;
  }

  if (updateTileAnimations(now)) needsAnotherFrame = true;

  renderer.render(scene, camera);
  elCalls.textContent = String(renderer.info.render.calls);

  if (needsAnotherFrame) requestRender();
}

window.addEventListener('load', () => {
  initThree();
  const params = new URLSearchParams(window.location.search);
  const initMesh = params.get('mesh') || 'geo_180';
  const initTier = params.get('tier') || 'Any';
  const initSeed = params.get('seed') || null;
  startNewGame(initMesh, initTier, 'init', initSeed);
});
