// Reusable, DOM-free Net3 3D puzzle runtime used by both Game Runtime and Level Editor.
import * as THREE from './three.js';
import { LEGACY_LIGHT_SCALE, applyLegacyOutput } from './three.js';
import { GFX, createColorPalette } from './config.js';
import { buildTopologyByPreset, MESH_PRESETS } from './topology.js';
import { findHexFlipVertices } from './net3_hex.js';
import { resolveThing, buildThingPrototype, computeThingPlacement, thingTileFromTileData } from './thing_runtime.js';
import {
  generatePuzzleForTier, runSolver, scoreDifficulty, getRotationalMasks,
  mulberry32, parseSeed, rotateMaskCCW, rotateMaskCW, popcount, evaluateNetwork, fullMask
} from './solver.js';

export class Net3Engine {
  constructor(opts) {
    this.container = opts.container;
    this.telemetry = opts.telemetry || null;
    this.onLoaded = opts.onLoaded || (() => {});
    this.onStats = opts.onStats || (() => {});
    this.onVictory = opts.onVictory || (() => {});
    this.onToast = opts.onToast || (() => {});
    this.onDrawCalls = opts.onDrawCalls || (() => {});
    this.onSearching = opts.onSearching || (() => {});
    this.onHoverFace = opts.onHoverFace || (() => {});

    this.colors = createColorPalette();
    this.themeOverrides = null;
    this.currentMeshId = 'geo_180';
    this.currentTier = 'Any';
    this.topo = null;
    this.hex = { vertices: [], faceButtons: [] };
    this.game = null;
    this.tileData = [];
    this.triToFace = [];
    this.pipeToFace = [];
    this.hubToFace = [];
    this.puckToFace = [];
    this.edgeJoints = [];
    this.hoveredFace = -1;
    this.hoveredHexBtn = -1;

    this.innerShellMesh = null;
    this.mergedTilesMesh = null;
    this.pipeInstMesh = null;
    this.elbowInstMesh = null;
    this.hubInstMesh = null;
    this.puckCollarInstMesh = null;
    this.puckCoreInstMesh = null;
    this.lockDotInstMesh = null;
    this.hexBtnInstMesh = null;
    this.serverCrystalMesh = null;
    this.startIndicatorMesh = null;
    this.startPointConfig = null;
    this._thingApplyToken = 0;
    this._lastThingWarnId = null;

    this._dummyMat = new THREE.Matrix4();
    this._basisMat = new THREE.Matrix4();
    this._pos = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
    this._scale = new THREE.Vector3();
    this._dirX = new THREE.Vector3();
    this._dirY = new THREE.Vector3();
    this._tmpColor = new THREE.Color();
    this._worldNormal = new THREE.Vector3();
    this._toCam = new THREE.Vector3();
    this._zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

    this.moves = 0;
    this.startTime = 0;
    this.elapsedSec = 0;
    this.timerRunning = false;
    this.victoryShown = false;
    this.renderScheduled = false;

    this.isPointerDown = false;
    this.pointerButton = 0;
    this.pointerMoved = false;
    this.pointerDownPos = { x: 0, y: 0 };
    this.pointerPrevPos = { x: 0, y: 0 };
    this.orbitStartPerf = 0;
    this.orbitAngleAccum = 0;
    this.targetZoom = GFX.camera.defaultZoom;
    this.slerpAnim = null;
    this.activeLevelSpec = null;
    this._customFrameHook = null;

    this._renderFrame = this._renderFrame.bind(this);
    this._initThree();
  }

  _initThree() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(this.colors.bg);

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(
      GFX.camera.fov, w / h, GFX.camera.near, GFX.camera.far
    );
    this.camera.position.set(0, 0, this.targetZoom);

    this.renderer = new THREE.WebGLRenderer({
      antialias: GFX.renderer.antialias,
      powerPreference: GFX.renderer.powerPreference
    });
    applyLegacyOutput(this.renderer);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, GFX.renderer.maxDpr));
    this.renderer.setSize(w, h);
    this.container.appendChild(this.renderer.domElement);

    this.scene.add(new THREE.AmbientLight(GFX.lights.ambient.color, GFX.lights.ambient.intensity * LEGACY_LIGHT_SCALE));
    for (const key of ['key', 'rim', 'fill']) {
      const l = GFX.lights[key];
      const dir = new THREE.DirectionalLight(l.color, l.intensity * LEGACY_LIGHT_SCALE);
      dir.position.set(...l.pos);
      this.scene.add(dir);
    }

    this.sphereGroup = new THREE.Group();
    this.scene.add(this.sphereGroup);

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();

    this._timerId = setInterval(() => {
      if (this.timerRunning) {
        this.elapsedSec = Math.floor((performance.now() - this.startTime) / 1000);
        this._emitStats();
      }
    }, 1000);

    this._bindEvents();
    const reapplyThing = () => {
      const sp = this.startPointConfig;
      if (sp && sp.thingId && this.topo && this.game && this.tileData[this.game.rootFace]) {
        this._applyThingMarker(sp, this.tileData[this.game.rootFace]);
      }
    };
    window.addEventListener('net3:thing-updated', reapplyThing);
    window.addEventListener('net3:material-updated', reapplyThing);
    window.addEventListener('net3:palette-updated', reapplyThing);
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.requestRender();
  }

  setCustomFrameHook(fn) {
    this._customFrameHook = fn || null;
    if (fn) this.requestRender();
  }

  requestRender() {
    if (!this.renderScheduled) {
      this.renderScheduled = true;
      requestAnimationFrame(this._renderFrame);
    }
  }

  _disposeVisuals() {
    const meshes = [
      this.innerShellMesh, this.mergedTilesMesh, this.pipeInstMesh, this.elbowInstMesh,
      this.hubInstMesh, this.puckCollarInstMesh, this.puckCoreInstMesh,
      this.lockDotInstMesh, this.hexBtnInstMesh, this.serverCrystalMesh, this.startIndicatorMesh
    ];
    for (const mesh of meshes) {
      if (!mesh) continue;
      this.sphereGroup.remove(mesh);
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) {
        if (Array.isArray(mesh.material)) mesh.material.forEach(m => m.dispose());
        else mesh.material.dispose();
      }
    }
    this.innerShellMesh = this.mergedTilesMesh = this.pipeInstMesh = this.elbowInstMesh = null;
    this.hubInstMesh = this.puckCollarInstMesh = this.puckCoreInstMesh = null;
    this.lockDotInstMesh = this.hexBtnInstMesh = this.serverCrystalMesh = this.startIndicatorMesh = null;
    this._thingApplyToken++;
    this.tileData = [];
    this.triToFace = [];
    this.pipeToFace = [];
    this.hubToFace = [];
    this.puckToFace = [];
    this.edgeJoints = [];
    this.hoveredFace = -1;
    this.hoveredHexBtn = -1;
  }

  loadLevel({ meshId = this.currentMeshId, targetTier = this.currentTier, seed = null, abandonReason = 'new_game' } = {}) {
    if (this.telemetry && this.game && !this.victoryShown) {
      this.telemetry.finish('abandoned', abandonReason, this.game, false);
    }
    this.currentMeshId = MESH_PRESETS[meshId] ? meshId : 'geo_180';
    this.currentTier = targetTier || 'Any';
    this.victoryShown = false;
    this.moves = 0;
    this.elapsedSec = 0;

    const runGen = () => {
      this.topo = buildTopologyByPreset(this.currentMeshId);
      const { puzzle, matched, attempts } = generatePuzzleForTier(this.topo, this.currentTier, seed);
      this.game = puzzle;
      this.startTime = performance.now();
      this.timerRunning = true;

      this.onSearching(false, '');
      if (this.currentTier !== 'Any' && !matched && !seed) {
        this.onToast(`Closest to ${this.currentTier}: ${puzzle.difficulty.tier} · ${puzzle.difficulty.score.toFixed(1)} (${attempts} tries)`);
      }

      this._buildVisuals();
      if (this.telemetry) {
        this.telemetry.startAttempt({
          meshId: this.currentMeshId,
          targetTier: this.currentTier,
          topo: this.topo,
          game: this.game,
          gfx: GFX
        });
      }

      const res = this.refreshNetworkVisuals();
      this.onLoaded({
        meshId: this.currentMeshId,
        preset: MESH_PRESETS[this.currentMeshId],
        topo: this.topo,
        game: this.game,
        matched,
        attempts
      });
      this._checkVictory(res);
    };

    if (this.currentTier !== 'Any' && !seed) {
      this.onSearching(true, `Searching ${this.currentTier} board...`);
      setTimeout(runGen, 16);
    } else {
      runGen();
    }
  }

  loadCustomTree({ meshId = 'ico_20', solvedMasks, rootFace = 0, scramble = true, seedLabel = 'custom', abandonReason = 'custom_tree', checkVictory = true } = {}) {
    if (this.telemetry && this.game && !this.victoryShown) {
      this.telemetry.finish('abandoned', abandonReason, this.game, false);
    }
    this.currentMeshId = MESH_PRESETS[meshId] ? meshId : 'ico_20';
    this.currentTier = 'Custom';
    this.victoryShown = false;
    this.moves = 0;
    this.elapsedSec = 0;

    const t0 = performance.now();
    this.topo = buildTopologyByPreset(this.currentMeshId);
    const { N, M, faceSides } = this.topo;

    if (!solvedMasks || solvedMasks.length !== N) {
      this.onToast(`Invalid mask length: expected ${N} faces`);
      return false;
    }

    const solvedArr = new Uint32Array(N);
    for (let f = 0; f < N; f++) solvedArr[f] = (solvedMasks[f] & fullMask(faceSides[f])) >>> 0;

    const safeRoot = (rootFace >= 0 && rootFace < N) ? rootFace : 0;
    const checkTree = evaluateNetwork(this.topo, solvedArr, safeRoot);
    if (checkTree.poweredCount !== N || checkTree.loopEdgeCount !== 0) {
      this.onToast(`Not a valid spanning tree (powered ${checkTree.poweredCount}/${N}, loops ${checkTree.loopEdgeCount})`);
    }

    const solverRes = runSolver(this.topo, solvedArr, true);
    const difficulty = scoreDifficulty(N, M, solverRes);
    const currentMasks = new Uint32Array(N);

    if (scramble) {
      const rng = mulberry32(parseSeed(seedLabel));
      for (let f = 0; f < N; f++) {
        const sm = solvedArr[f];
        const rots = getRotationalMasks(sm, faceSides[f]);
        if (rots.length <= 1) {
          currentMasks[f] = sm;
        } else {
          const others = rots.filter(m => m !== sm);
          currentMasks[f] = others[Math.floor(rng() * others.length)];
        }
      }
    } else {
      currentMasks.set(solvedArr);
    }

    this.game = {
      seed: seedLabel,
      isCustomTree: true,
      genMs: Math.round(performance.now() - t0),
      solvedMasks: solvedArr,
      currentMasks,
      rootFace: safeRoot,
      isUnique: solverRes.isUnique,
      unknownRemaining: solverRes.unknownRemaining,
      mutations: 0,
      solver: solverRes,
      difficulty
    };

    this.startTime = performance.now();
    this.timerRunning = true;
    this.onSearching(false, '');

    this._buildVisuals();
    if (this.telemetry) {
      this.telemetry.startAttempt({
        meshId: this.currentMeshId,
        targetTier: 'Custom',
        topo: this.topo,
        game: this.game,
        gfx: GFX
      });
    }

    const res = this.refreshNetworkVisuals();
    this.onLoaded({
      meshId: this.currentMeshId,
      preset: MESH_PRESETS[this.currentMeshId],
      topo: this.topo,
      game: this.game,
      matched: true,
      attempts: 1
    });
    // Callers that scramble afterwards (level shakeups) pass checkVictory: false.
    if (checkVictory) this._checkVictory(res);
    return true;
  }

  _buildVisuals() {
    this._disposeVisuals();
    this.hex = findHexFlipVertices(this.topo);
    const { N, vertices, vertexNormals, faces, faceSides } = this.topo;
    const G = GFX.geometry;
    const M = GFX.materials;

    let totalEdgeLen = 0;
    let totalEdgeCount = 0;
    let totalGpuTris = 0;
    let totalPipeSlots = 0;
    const hubFaces = [];
    const puckFaces = [];

    for (let f = 0; f < N; f++) {
      const fv = faces[f];
      const sides = faceSides[f];
      const verts = [];
      const centroid = new THREE.Vector3();

      for (let k = 0; k < sides; k++) {
        const v = vertices[fv[k]].clone().multiplyScalar(GFX.sphereRadius);
        verts.push(v);
        centroid.add(v);
      }
      centroid.divideScalar(sides);

      for (let k = 0; k < sides; k++) {
        totalEdgeLen += verts[k].distanceTo(verts[(k + 1) % sides]);
      }
      totalEdgeCount += sides;

      const normal = new THREE.Vector3()
        .crossVectors(
          new THREE.Vector3().subVectors(verts[1], verts[0]),
          new THREE.Vector3().subVectors(verts[2], verts[0])
        )
        .normalize();
      if (this.topo.faceOrientation && this.topo.faceOrientation[f] === -1) {
        normal.negate();
      }
      const tangentX = new THREE.Vector3().subVectors(verts[0], centroid).normalize();
      const tangentY = new THREE.Vector3().crossVectors(normal, tangentX).normalize();

      const edgeAngles = [];
      const edgeLengths = [];
      for (let k = 0; k < sides; k++) {
        const mid = new THREE.Vector3().addVectors(verts[k], verts[(k + 1) % sides]).multiplyScalar(0.5);
        const d = new THREE.Vector3().subVectors(mid, centroid);
        edgeAngles.push(Math.atan2(d.dot(tangentY), d.dot(tangentX)));
        edgeLengths.push(d.length());
      }

      const sm = this.game.solvedMasks[f];
      const deg = popcount(sm);
      const isRoot = f === this.game.rootFace;

      let hubIdx = -1;
      let puckIdx = -1;
      if (!isRoot) {
        if (deg === 1) { puckIdx = puckFaces.length; puckFaces.push(f); }
        else { hubIdx = hubFaces.length; hubFaces.push(f); }
      }

      const triStart = totalGpuTris;
      const triCount = sides - 2;
      totalGpuTris += triCount;

      const pipeBaseIdx = totalPipeSlots;
      totalPipeSlots += sides;

      this.tileData.push({
        faceId: f, sides, verts, centroid, normal, tangentX, tangentY,
        edgeAngles, edgeLengths,
        connAngles: edgeAngles.slice(),
        connLengths: edgeLengths.slice(),
        deg, isRoot, hubIdx, puckIdx,
        triStart, triCount, pipeBaseIdx,
        locked: false, anim: null
      });
    }

    const avgEdgeLen = totalEdgeLen / totalEdgeCount;
    const pipeRadius = avgEdgeLen * G.pipeRadiusFactor;
    const pipeLift = avgEdgeLen * G.pipeLiftFactor;

    // Exact 3D miter joint points for shared edges
    this.edgeJoints = new Array(this.topo.M).fill(null);
    const bisector = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const armVec = new THREE.Vector3();
    const pOrigin = new THREE.Vector3();

    for (let e = 0; e < this.topo.M; e++) {
      const [fA, fB] = this.topo.edgeFaces[e];
      if (fB === -1) continue;
      const [idxA, idxB] = this.topo.edgeLocalIdx[e];
      const tA = this.tileData[fA];
      const tB = this.tileData[fB];

      const vU = tA.verts[idxA];
      const vV = tA.verts[(idxA + 1) % tA.sides];
      mid.addVectors(vU, vV).multiplyScalar(0.5);

      bisector.addVectors(tA.normal, tB.normal);
      if (bisector.lengthSq() < 1e-8) bisector.copy(tA.normal);
      else bisector.normalize();

      const cosHalf = Math.max(0.25, bisector.dot(tA.normal));
      const joint = mid.clone().addScaledVector(bisector, pipeLift / cosHalf);
      this.edgeJoints[e] = joint;

      pOrigin.copy(tA.centroid).addScaledVector(tA.normal, pipeLift);
      armVec.subVectors(joint, pOrigin);
      tA.connAngles[idxA] = Math.atan2(armVec.dot(tA.tangentY), armVec.dot(tA.tangentX));
      tA.connLengths[idxA] = armVec.length();

      pOrigin.copy(tB.centroid).addScaledVector(tB.normal, pipeLift);
      armVec.subVectors(joint, pOrigin);
      tB.connAngles[idxB] = Math.atan2(armVec.dot(tB.tangentY), armVec.dot(tB.tangentX));
      tB.connLengths[idxB] = armVec.length();
    }

    // 1) Normal-Offset Inner Shell
    const shellOffset = Math.min(avgEdgeLen * G.innerShellOffsetFactor, GFX.sphereRadius * 0.05);
    const shellPositions = new Float32Array(totalGpuTris * 9);
    const s0 = new THREE.Vector3(), s1 = new THREE.Vector3(), s2 = new THREE.Vector3();
    let writeTri = 0;

    for (let f = 0; f < N; f++) {
      const fv = faces[f];
      const sides = fv.length;
      s0.copy(vertices[fv[0]]).multiplyScalar(GFX.sphereRadius).addScaledVector(vertexNormals[fv[0]], -shellOffset);
      for (let k = 1; k < sides - 1; k++) {
        s1.copy(vertices[fv[k]]).multiplyScalar(GFX.sphereRadius).addScaledVector(vertexNormals[fv[k]], -shellOffset);
        s2.copy(vertices[fv[k + 1]]).multiplyScalar(GFX.sphereRadius).addScaledVector(vertexNormals[fv[k + 1]], -shellOffset);
        const b = writeTri * 9;
        shellPositions[b]     = s0.x; shellPositions[b + 1] = s0.y; shellPositions[b + 2] = s0.z;
        shellPositions[b + 3] = s1.x; shellPositions[b + 4] = s1.y; shellPositions[b + 5] = s1.z;
        shellPositions[b + 6] = s2.x; shellPositions[b + 7] = s2.y; shellPositions[b + 8] = s2.z;
        writeTri++;
      }
    }
    const shellGeo = new THREE.BufferGeometry();
    shellGeo.setAttribute('position', new THREE.BufferAttribute(shellPositions, 3));
    this.innerShellMesh = new THREE.Mesh(shellGeo, new THREE.MeshBasicMaterial({ color: GFX.colors.innerCore }));
    this.sphereGroup.add(this.innerShellMesh);

    // 2) Merged Tile Bases
    const positions = new Float32Array(totalGpuTris * 9);
    const colors = new Float32Array(totalGpuTris * 9);
    this.triToFace = new Int32Array(totalGpuTris);
    const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
    writeTri = 0;

    for (let f = 0; f < N; f++) {
      const t = this.tileData[f];
      p0.copy(t.verts[0]).lerp(t.centroid, G.tileInset);
      for (let k = 1; k < t.sides - 1; k++) {
        p1.copy(t.verts[k]).lerp(t.centroid, G.tileInset);
        p2.copy(t.verts[k + 1]).lerp(t.centroid, G.tileInset);
        const b = writeTri * 9;
        positions[b]     = p0.x; positions[b + 1] = p0.y; positions[b + 2] = p0.z;
        positions[b + 3] = p1.x; positions[b + 4] = p1.y; positions[b + 5] = p1.z;
        positions[b + 6] = p2.x; positions[b + 7] = p2.y; positions[b + 8] = p2.z;
        this.triToFace[writeTri] = f;
        writeTri++;
      }
    }

    const mergedGeo = new THREE.BufferGeometry();
    mergedGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const colorAttr = new THREE.BufferAttribute(colors, 3);
    colorAttr.setUsage(THREE.DynamicDrawUsage);
    mergedGeo.setAttribute('color', colorAttr);
    mergedGeo.computeVertexNormals();

    this.mergedTilesMesh = new THREE.Mesh(
      mergedGeo,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: M.tileRoughness, metalness: M.tileMetalness, side: (this.topo.faceOrientation && this.topo.faceOrientation.includes(-1)) ? THREE.DoubleSide : THREE.FrontSide })
    );
    this.sphereGroup.add(this.mergedTilesMesh);

    // 3) Pipes InstancedMesh
    this.pipeToFace = new Int32Array(totalPipeSlots);
    for (let f = 0; f < N; f++) {
      const t = this.tileData[f];
      for (let k = 0; k < t.sides; k++) this.pipeToFace[t.pipeBaseIdx + k] = f;
    }
    this.hubToFace = hubFaces;
    this.puckToFace = puckFaces;

    const unitCylGeo = new THREE.CylinderGeometry(1, 1, 1, G.pipeRadialSegments, 1, false);
    unitCylGeo.rotateZ(-Math.PI / 2);
    unitCylGeo.translate(0.5, 0, 0);
    this.pipeInstMesh = new THREE.InstancedMesh(
      unitCylGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: M.pipeRoughness, metalness: M.pipeMetalness }),
      totalPipeSlots
    );
    this.pipeInstMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sphereGroup.add(this.pipeInstMesh);

    // 3b) Elbow Joint Spheres
    this.elbowInstMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(1, G.elbowSegW, G.elbowSegH),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: M.pipeRoughness, metalness: M.pipeMetalness }),
      Math.max(1, this.topo.M)
    );
    this.elbowInstMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let e = 0; e < this.topo.M; e++) this.elbowInstMesh.setMatrixAt(e, this._zeroMatrix);
    this.elbowInstMesh.instanceMatrix.needsUpdate = true;
    this.sphereGroup.add(this.elbowInstMesh);

    // 4) Hubs
    this.hubInstMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(1, G.hubSegW, G.hubSegH),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: M.pipeRoughness, metalness: M.pipeMetalness }),
      Math.max(1, hubFaces.length)
    );
    for (let i = 0; i < hubFaces.length; i++) {
      const t = this.tileData[hubFaces[i]];
      this._pos.copy(t.centroid).addScaledVector(t.normal, pipeLift);
      this._quat.identity();
      this._scale.setScalar(pipeRadius * G.hubScaleFactor);
      this._dummyMat.compose(this._pos, this._quat, this._scale);
      this.hubInstMesh.setMatrixAt(i, this._dummyMat);
    }
    this.hubInstMesh.instanceMatrix.needsUpdate = true;
    this.sphereGroup.add(this.hubInstMesh);

    // 5 & 6) Terminal Pucks
    const collarGeo = new THREE.CylinderGeometry(1, 1, G.puckCollarHeight, G.puckSegments);
    collarGeo.rotateX(Math.PI / 2);
    this.puckCollarInstMesh = new THREE.InstancedMesh(
      collarGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: M.puckCollarRoughness, metalness: M.puckCollarMetalness }),
      Math.max(1, puckFaces.length)
    );

    const corePuckGeo = new THREE.CylinderGeometry(1, 1, G.puckCoreHeight, G.puckSegments);
    corePuckGeo.rotateX(Math.PI / 2);
    this.puckCoreInstMesh = new THREE.InstancedMesh(
      corePuckGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      Math.max(1, puckFaces.length)
    );

    for (let i = 0; i < puckFaces.length; i++) {
      const t = this.tileData[puckFaces[i]];
      this._basisMat.makeBasis(t.tangentX, t.tangentY, t.normal);
      this._quat.setFromRotationMatrix(this._basisMat);

      this._pos.copy(t.centroid).addScaledVector(t.normal, pipeLift);
      this._scale.setScalar(G.puckCollarScale * pipeRadius);
      this._dummyMat.compose(this._pos, this._quat, this._scale);
      this.puckCollarInstMesh.setMatrixAt(i, this._dummyMat);

      this._pos.copy(t.centroid).addScaledVector(t.normal, pipeLift + pipeRadius * G.puckCoreLiftFactor);
      this._scale.set(G.puckCoreScale * pipeRadius, G.puckCoreScale * pipeRadius, G.puckCollarScale * pipeRadius);
      this._dummyMat.compose(this._pos, this._quat, this._scale);
      this.puckCoreInstMesh.setMatrixAt(i, this._dummyMat);
    }
    this.puckCollarInstMesh.instanceMatrix.needsUpdate = true;
    this.puckCoreInstMesh.instanceMatrix.needsUpdate = true;
    this.sphereGroup.add(this.puckCollarInstMesh);
    this.sphereGroup.add(this.puckCoreInstMesh);

    // 7) Lock Dots
    const lockGeo = new THREE.CylinderGeometry(1, 1, G.lockDotHeight, G.lockDotSegments);
    lockGeo.rotateX(Math.PI / 2);
    this.lockDotInstMesh = new THREE.InstancedMesh(lockGeo, new THREE.MeshBasicMaterial({ color: this.colors.lockDot }), N);
    for (let f = 0; f < N; f++) this.lockDotInstMesh.setMatrixAt(f, this._zeroMatrix);
    this.lockDotInstMesh.instanceMatrix.needsUpdate = true;
    this.sphereGroup.add(this.lockDotInstMesh);

    // 8) Hex Vertex Flip Buttons
    if (this.hex.vertices.length > 0) {
      const hexBtnGeo = new THREE.CylinderGeometry(1, 1, G.hexBtnHeight, 6);
      hexBtnGeo.rotateX(Math.PI / 2);
      this.hexBtnInstMesh = new THREE.InstancedMesh(
        hexBtnGeo,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: M.hexBtnRoughness, metalness: M.hexBtnMetalness }),
        this.hex.vertices.length
      );
      this.hexBtnInstMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.sphereGroup.add(this.hexBtnInstMesh);
    }

    // 9) Server Crystal
    const rootT = this.tileData[this.game.rootFace];
    this.serverCrystalMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({
        color: this.colors.serverCore,
        emissive: this.colors.serverEmissive,
        emissiveIntensity: M.serverEmissiveIntensity,
        roughness: M.serverRoughness,
        metalness: M.serverMetalness
      })
    );
    this._basisMat.makeBasis(rootT.tangentX, rootT.tangentY, rootT.normal);
    this.serverCrystalMesh.quaternion.setFromRotationMatrix(this._basisMat);
    this.serverCrystalMesh.position.copy(rootT.centroid).addScaledVector(rootT.normal, pipeLift + pipeRadius * G.serverLiftFactor);
    this.serverCrystalMesh.scale.set(pipeRadius * G.serverScaleXY, pipeRadius * G.serverScaleXY, pipeRadius * G.serverScaleZ);
    this.sphereGroup.add(this.serverCrystalMesh);

    this.game.avgEdgeLen = avgEdgeLen;
    this.game.pipeRadius = pipeRadius;
    this.game.pipeLift = pipeLift;

    for (let f = 0; f < N; f++) this._updateTilePipesStatic(f, this.game.currentMasks[f]);
    this.pipeInstMesh.instanceMatrix.needsUpdate = true;
    this._updateAllHexButtons();
    if (this.themeOverrides) this._syncThemeToMaterials();
    if (this.startPointConfig) this._applyStartPointVisuals();
    this.alignNormalToCamera(rootT.normal, false);
  }


  loadBuiltLevel({
    meshId = 'custom',
    topo,
    solvedMasks,
    currentMasks,
    rootFace = 0,
    seed = 'factory',
    solver = null,
    difficulty = null,
    mutations = 0,
    genMs = 0,
    startPoint = null,
    abandonReason = 'factory_build'
  } = {}) {
    if (this.telemetry && this.game && !this.victoryShown) {
      this.telemetry.finish('abandoned', abandonReason, this.game, false);
    }
    this.currentMeshId = meshId;
    this.currentTier = 'Factory';
    this.victoryShown = false;
    this.moves = 0;
    this.elapsedSec = 0;
    this.topo = topo;
    this.startPointConfig = startPoint || null;

    const solvedArr = solvedMasks instanceof Uint32Array ? solvedMasks : new Uint32Array(solvedMasks);
    const curArr = currentMasks instanceof Uint32Array ? currentMasks : new Uint32Array(currentMasks || solvedArr);
    const safeRoot = (rootFace >= 0 && rootFace < topo.N) ? rootFace : 0;
    const solverRes = solver || runSolver(topo, solvedArr, true);
    const diff = difficulty || scoreDifficulty(topo.N, topo.M, solverRes);

    this.game = {
      seed,
      isCustomTree: true,
      genMs,
      solvedMasks: solvedArr,
      currentMasks: curArr,
      rootFace: safeRoot,
      isUnique: solverRes.isUnique,
      unknownRemaining: solverRes.unknownRemaining,
      mutations,
      solver: solverRes,
      difficulty: diff
    };

    this.startTime = performance.now();
    this.timerRunning = true;
    this.onSearching(false, '');
    this._buildVisuals();

    if (this.telemetry) {
      this.telemetry.startAttempt({
        meshId: this.currentMeshId,
        targetTier: 'Factory',
        topo: this.topo,
        game: this.game,
        gfx: GFX
      });
    }

    const res = this.refreshNetworkVisuals();
    this.onLoaded({
      meshId: this.currentMeshId,
      preset: MESH_PRESETS[this.currentMeshId] || { id: this.currentMeshId, label: topo.presetLabel || this.currentMeshId },
      topo: this.topo,
      game: this.game,
      matched: true,
      attempts: 1
    });
    this._checkVictory(res);
  }

  _createMarkerGeometry(markerMeshId) {
    const id = markerMeshId || 'octahedron';
    if (id === 'octahedron') return { geo: new THREE.OctahedronGeometry(1, 0), scaleXY: 2.3, scaleZ: 3.0 };
    if (id === 'crystal_tall') return { geo: new THREE.OctahedronGeometry(1, 0), scaleXY: 1.9, scaleZ: 4.4 };
    if (id === 'sphere') return { geo: new THREE.SphereGeometry(1, 14, 10), scaleXY: 2.3, scaleZ: 2.3 };
    if (id === 'cube') return { geo: new THREE.BoxGeometry(1.5, 1.5, 1.5), scaleXY: 2.0, scaleZ: 2.0 };
    if (id === 'cone') {
      const g = new THREE.ConeGeometry(1, 2.2, 10);
      g.rotateX(Math.PI / 2);
      return { geo: g, scaleXY: 2.2, scaleZ: 2.4 };
    }
    // Try building from any custom mesh or preset via topology.js
    try {
      const mTopo = buildTopologyByPreset(id);
      const pos = [];
      for (let f = 0; f < mTopo.N; f++) {
        const fv = mTopo.faces[f];
        if (fv.length < 3) continue;
        const v0 = mTopo.vertices[fv[0]];
        for (let k = 1; k < fv.length - 1; k++) {
          const v1 = mTopo.vertices[fv[k]];
          const v2 = mTopo.vertices[fv[k + 1]];
          pos.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
        }
      }
      if (pos.length >= 9) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.computeVertexNormals();
        return { geo: g, scaleXY: 2.8, scaleZ: 2.8 };
      }
    } catch (_) {}
    return { geo: new THREE.OctahedronGeometry(1, 0), scaleXY: 2.3, scaleZ: 3.0 };
  }

  _applyStartPointVisuals() {
    const sp = this.startPointConfig;
    if (!sp || !this.topo || !this.game || !this.tileData[this.game.rootFace]) return;
    const rootT = this.tileData[this.game.rootFace];
    const G = GFX.geometry;

    // 1. Path color override
    if (sp.pathColor) {
      this.colors.pipePowered.set(sp.pathColor);
    }

    // 2. Marker: Thing (mesh + palette + placement) or legacy marker geometry
    if (sp.thingId) {
      this._applyThingMarker(sp, rootT);
    } else if (this.serverCrystalMesh) {
      const { geo, scaleXY, scaleZ } = this._createMarkerGeometry(sp.markerMeshId);
      if (this.serverCrystalMesh.geometry) this.serverCrystalMesh.geometry.dispose();
      this.serverCrystalMesh.geometry = geo;
      if (Array.isArray(this.serverCrystalMesh.material)) {
        this.serverCrystalMesh.material.forEach(m => m.dispose());
        this.serverCrystalMesh.material = new THREE.MeshStandardMaterial({
          color: this.colors.serverCore,
          emissive: this.colors.serverEmissive,
          emissiveIntensity: GFX.materials.serverEmissiveIntensity,
          roughness: GFX.materials.serverRoughness,
          metalness: GFX.materials.serverMetalness
        });
      }
      this.serverCrystalMesh.scale.set(
        this.game.pipeRadius * scaleXY,
        this.game.pipeRadius * scaleXY,
        this.game.pipeRadius * scaleZ
      );
      this.serverCrystalMesh.position.copy(rootT.centroid)
        .addScaledVector(rootT.normal, this.game.pipeLift + this.game.pipeRadius * G.serverLiftFactor);
    }

    // 3. Optional StartPoint tile indicator
    if (this.startIndicatorMesh) {
      this.sphereGroup.remove(this.startIndicatorMesh);
      if (this.startIndicatorMesh.geometry) this.startIndicatorMesh.geometry.dispose();
      if (this.startIndicatorMesh.material) this.startIndicatorMesh.material.dispose();
      this.startIndicatorMesh = null;
    }

    const ind = sp.tileIndicator;
    if (ind && ind.enabled) {
      const indColor = this._hexToInt(ind.color || '#fbbf24');
      const style = ind.style || 'ring';
      const lift = this.game.pipeLift * 0.45;
      const posArr = [];
      const outerT = style === 'halo' ? 0.04 : 0.08;
      const innerT = style === 'halo' ? 0.45 : (style === 'corners' ? 0.25 : 0.24);
      const a0 = new THREE.Vector3(), a1 = new THREE.Vector3(), b0 = new THREE.Vector3(), b1 = new THREE.Vector3();

      for (let k = 0; k < rootT.sides; k++) {
        const v0 = rootT.verts[k];
        const v1 = rootT.verts[(k + 1) % rootT.sides];
        a0.copy(v0).lerp(rootT.centroid, outerT).addScaledVector(rootT.normal, lift);
        a1.copy(v1).lerp(rootT.centroid, outerT).addScaledVector(rootT.normal, lift);
        b0.copy(v0).lerp(rootT.centroid, innerT).addScaledVector(rootT.normal, lift);
        b1.copy(v1).lerp(rootT.centroid, innerT).addScaledVector(rootT.normal, lift);
        if (style === 'corners') {
          const midA = a0.clone().lerp(a1, 0.32);
          posArr.push(a0.x, a0.y, a0.z, midA.x, midA.y, midA.z, b0.x, b0.y, b0.z);
        } else {
          posArr.push(
            a0.x, a0.y, a0.z, a1.x, a1.y, a1.z, b1.x, b1.y, b1.z,
            a0.x, a0.y, a0.z, b1.x, b1.y, b1.z, b0.x, b0.y, b0.z
          );
        }
      }
      const indGeo = new THREE.BufferGeometry();
      indGeo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
      const indMat = new THREE.MeshBasicMaterial({
        color: indColor,
        transparent: true,
        opacity: style === 'halo' ? 0.35 : 0.85,
        side: THREE.DoubleSide
      });
      this.startIndicatorMesh = new THREE.Mesh(indGeo, indMat);
      this.sphereGroup.add(this.startIndicatorMesh);
    }
  }

  async _applyThingMarker(sp, rootT) {
    const token = ++this._thingApplyToken;
    let resolved;
    try {
      resolved = await resolveThing(sp.thingId);
    } catch (err) {
      if (token === this._thingApplyToken) {
        this.onToast(`Thing "${sp.thingId}" failed: ${err.message} — legacy marker`);
        this.startPointConfig = { ...sp, thingId: '' };
        this._applyStartPointVisuals();
      }
      return;
    }
    if (token !== this._thingApplyToken || !this.sphereGroup) return;
    const proto = buildThingPrototype(resolved);
    const tile = thingTileFromTileData(rootT);
    const pl = computeThingPlacement(tile, resolved.thing.placement, resolved.baseFrame);
    const mesh = new THREE.Mesh(proto.geometry, proto.materials);
    mesh.position.copy(pl.position);
    mesh.quaternion.copy(pl.quaternion);
    mesh.scale.setScalar(pl.scale);
    mesh.userData.thingId = resolved.thing.id;
    const old = this.serverCrystalMesh;
    this.serverCrystalMesh = mesh;
    this.sphereGroup.add(mesh);
    if (old) {
      this.sphereGroup.remove(old);
      if (old.geometry) old.geometry.dispose();
      if (Array.isArray(old.material)) old.material.forEach(m => m.dispose());
      else if (old.material) old.material.dispose();
    }
    if (resolved.warnings.length && this._lastThingWarnId !== resolved.thing.id) {
      this._lastThingWarnId = resolved.thing.id;
      this.onToast(`Thing "${resolved.thing.id}": ${resolved.warnings[0]}`);
    }
    this.requestRender();
  }
  applyStartPoint(startPoint) {
    this.startPointConfig = startPoint || null;
    if (this.topo && this.game) {
      this._applyStartPointVisuals();
      this.refreshNetworkVisuals();
    }
  }

  _hexToInt(val) {
    if (typeof val === 'number') return val;
    if (typeof val === 'string') return parseInt(val.replace('#', ''), 16);
    return 0;
  }

  _intToHex(num) {
    return '#' + (num >>> 0).toString(16).padStart(6, '0');
  }

  getTheme() {
    const c = this.colors;
    const matTile = this.mergedTilesMesh ? this.mergedTilesMesh.material : null;
    const matPipe = this.pipeInstMesh ? this.pipeInstMesh.material : null;
    return {
      colors: {
        bg: this._intToHex(c.bg),
        innerCore: this._intToHex(this._innerCoreHex ?? GFX.colors.innerCore),
        tileUnpowered: '#' + c.tileUnpowered.getHexString(),
        tilePowered: '#' + c.tilePowered.getHexString(),
        tileLocked: '#' + c.tileLocked.getHexString(),
        tileHoverTint: '#' + c.tileHoverTint.getHexString(),
        pipeUnpowered: '#' + c.pipeUnpowered.getHexString(),
        pipePowered: '#' + c.pipePowered.getHexString(),
        pipeLoop: '#' + c.pipeLoop.getHexString(),
        coreUnpowered: '#' + c.coreUnpowered.getHexString(),
        corePowered: '#' + c.corePowered.getHexString(),
        coreLoop: '#' + c.coreLoop.getHexString(),
        lockDot: this._intToHex(c.lockDot),
        serverCore: this._intToHex(c.serverCore),
        serverEmissive: this._intToHex(c.serverEmissive),
        hexBtnIdle: '#' + c.hexBtnIdle.getHexString(),
        hexBtnHover: '#' + c.hexBtnHover.getHexString()
      },
      materials: {
        tileRoughness: matTile ? matTile.roughness : GFX.materials.tileRoughness,
        pipeRoughness: matPipe ? matPipe.roughness : GFX.materials.pipeRoughness
      }
    };
  }

  _syncThemeToMaterials() {
    if (!this.scene) return;
    this.scene.background.set(this.colors.bg);
    if (this.innerShellMesh) {
      this.innerShellMesh.material.color.setHex(this._innerCoreHex ?? GFX.colors.innerCore);
    }
    if (this.lockDotInstMesh) {
      this.lockDotInstMesh.material.color.setHex(this.colors.lockDot);
    }
    const serverMat = this.serverCrystalMesh && this.serverCrystalMesh.material;
    if (serverMat && !Array.isArray(serverMat)) {
      serverMat.color.setHex(this.colors.serverCore);
      serverMat.emissive.setHex(this.colors.serverEmissive);
    }
    const mats = this.themeOverrides && this.themeOverrides.materials;
    if (mats) {
      if (typeof mats.tileRoughness === 'number' && this.mergedTilesMesh) {
        this.mergedTilesMesh.material.roughness = mats.tileRoughness;
      }
      if (typeof mats.pipeRoughness === 'number') {
        if (this.pipeInstMesh) this.pipeInstMesh.material.roughness = mats.pipeRoughness;
        if (this.elbowInstMesh) this.elbowInstMesh.material.roughness = mats.pipeRoughness;
        if (this.hubInstMesh) this.hubInstMesh.material.roughness = mats.pipeRoughness;
      }
    }
  }

  applyTheme(theme) {
    if (!theme) {
      this.themeOverrides = null;
      this.colors = createColorPalette();
      this._innerCoreHex = GFX.colors.innerCore;
    } else {
      this.themeOverrides = {
        colors: { ...(this.themeOverrides?.colors || {}), ...(theme.colors || {}) },
        materials: { ...(this.themeOverrides?.materials || {}), ...(theme.materials || {}) }
      };
      const tc = this.themeOverrides.colors;
      const colorObjKeys = [
        'tileUnpowered', 'tilePowered', 'tileLocked', 'tileHoverTint',
        'pipeUnpowered', 'pipePowered', 'pipeLoop',
        'coreUnpowered', 'corePowered', 'coreLoop',
        'hexBtnIdle', 'hexBtnHover'
      ];
      for (const k of colorObjKeys) {
        if (tc[k] !== undefined) this.colors[k].set(tc[k]);
      }
      if (tc.bg !== undefined) this.colors.bg = this._hexToInt(tc.bg);
      if (tc.innerCore !== undefined) this._innerCoreHex = this._hexToInt(tc.innerCore);
      if (tc.lockDot !== undefined) this.colors.lockDot = this._hexToInt(tc.lockDot);
      if (tc.serverCore !== undefined) this.colors.serverCore = this._hexToInt(tc.serverCore);
      if (tc.serverEmissive !== undefined) this.colors.serverEmissive = this._hexToInt(tc.serverEmissive);
    }
    this._syncThemeToMaterials();
    this._updateAllHexButtons();
    if (this.topo && this.game) this.refreshNetworkVisuals();
    else this.requestRender();
  }

  getLevelSpec(title = '') {
    if (!this.topo || !this.game) return null;
    const spec = {
      format: 'net3_level_v1',
      title: title || this.topo.presetLabel || this.currentMeshId,
      meshId: this.currentMeshId,
      seed: this.game.seed,
      faces: this.topo.N,
      edges: this.topo.M,
      difficulty: this.game.difficulty,
      isUnique: this.game.isUnique
    };
    if (this.game.isCustomTree) {
      spec.rootFace = this.game.rootFace;
      spec.solvedMasks = Array.from(this.game.solvedMasks);
    }
    if (this.themeOverrides) spec.theme = this.getTheme();
    return spec;
  }

  _isHexUnlocked(hexIdx) {
    const inc = this.topo.vertexFaces[this.hex.vertices[hexIdx]];
    for (let i = 0; i < inc.length; i++) {
      if (this.tileData[inc[i].faceId].locked) return false;
    }
    return true;
  }

  _updateHexButtonInstance(hexIdx) {
    if (!this.hexBtnInstMesh || !this.topo || !this.game) return;
    if (!this._isHexUnlocked(hexIdx)) {
      this.hexBtnInstMesh.setMatrixAt(hexIdx, this._zeroMatrix);
      return;
    }
    const G = GFX.geometry;
    const vIdx = this.hex.vertices[hexIdx];
    const vPos = this.topo.vertices[vIdx];
    const normal = this.topo.vertexNormals[vIdx];
    const ref = Math.abs(normal.y) < 0.9 ? this._dirY.set(0, 1, 0) : this._dirY.set(1, 0, 0);
    this._dirX.crossVectors(ref, normal).normalize();
    this._dirY.crossVectors(normal, this._dirX).normalize();
    this._basisMat.makeBasis(this._dirX, this._dirY, normal);
    this._quat.setFromRotationMatrix(this._basisMat);

    const radius = this.game.avgEdgeLen * G.hexBtnRadiusFactor * (hexIdx === this.hoveredHexBtn ? G.hexBtnHoverScale : 1.0);
    this._pos.copy(vPos).multiplyScalar(GFX.sphereRadius).addScaledVector(normal, this.game.avgEdgeLen * G.hexBtnLiftFactor);
    this._scale.setScalar(radius);
    this._dummyMat.compose(this._pos, this._quat, this._scale);
    this.hexBtnInstMesh.setMatrixAt(hexIdx, this._dummyMat);
    this.hexBtnInstMesh.setColorAt(hexIdx, hexIdx === this.hoveredHexBtn ? this.colors.hexBtnHover : this.colors.hexBtnIdle);
  }

  _updateAllHexButtons() {
    if (!this.hexBtnInstMesh || !this.topo) return;
    for (let h = 0; h < this.hex.vertices.length; h++) this._updateHexButtonInstance(h);
    this.hexBtnInstMesh.instanceMatrix.needsUpdate = true;
    if (this.hexBtnInstMesh.instanceColor) this.hexBtnInstMesh.instanceColor.needsUpdate = true;
  }

  _updateHexButtonsForFace(faceId) {
    if (!this.hexBtnInstMesh || !this.topo) return;
    for (const h of this.hex.faceButtons[faceId]) {
      if (this.hoveredHexBtn === h && !this._isHexUnlocked(h)) this.hoveredHexBtn = -1;
      this._updateHexButtonInstance(h);
    }
    this.hexBtnInstMesh.instanceMatrix.needsUpdate = true;
    if (this.hexBtnInstMesh.instanceColor) this.hexBtnInstMesh.instanceColor.needsUpdate = true;
  }

  _setPipeArmMatrix(instIdx, t, angle, length) {
    this._dirX.copy(t.tangentX).multiplyScalar(Math.cos(angle)).addScaledVector(t.tangentY, Math.sin(angle));
    this._dirY.crossVectors(t.normal, this._dirX);
    this._basisMat.makeBasis(this._dirX, this._dirY, t.normal);
    this._quat.setFromRotationMatrix(this._basisMat);
    this._pos.copy(t.centroid).addScaledVector(t.normal, this.game.pipeLift);
    this._scale.set(length, this.game.pipeRadius, this.game.pipeRadius);
    this._dummyMat.compose(this._pos, this._quat, this._scale);
    this.pipeInstMesh.setMatrixAt(instIdx, this._dummyMat);
  }

  _isEdgeConnectedStatic(e) {
    if (!this.game || !this.game.evalRes || !this.game.evalRes.activeEdge || !this.game.evalRes.activeEdge[e]) return false;
    const [fA, fB] = this.topo.edgeFaces[e];
    if (fB === -1) return false;
    return !this.tileData[fA].anim && !this.tileData[fB].anim;
  }

  _updateElbowInstance(e) {
    if (!this.elbowInstMesh || !this.edgeJoints[e]) return;
    if (!this._isEdgeConnectedStatic(e)) {
      this.elbowInstMesh.setMatrixAt(e, this._zeroMatrix);
      return;
    }
    const res = this.game.evalRes;
    const [fA] = this.topo.edgeFaces[e];
    const isLoop = !res.isBridge[e];
    const isPow = res.powered[fA] === 1;
    const col = isLoop ? this.colors.pipeLoop : (isPow ? this.colors.pipePowered : this.colors.pipeUnpowered);

    this._quat.identity();
    this._scale.setScalar(this.game.pipeRadius * GFX.geometry.elbowScaleFactor);
    this._dummyMat.compose(this.edgeJoints[e], this._quat, this._scale);
    this.elbowInstMesh.setMatrixAt(e, this._dummyMat);
    this.elbowInstMesh.setColorAt(e, col);
  }

  _updateTilePipesStatic(f, mask) {
    const t = this.tileData[f];
    const baseIdx = t.pipeBaseIdx;
    const fe = this.topo.faceEdges[f];
    for (let k = 0; k < t.sides; k++) {
      if ((mask >> k) & 1) {
        const conn = this._isEdgeConnectedStatic(fe[k]);
        this._setPipeArmMatrix(
          baseIdx + k, t,
          conn ? t.connAngles[k] : t.edgeAngles[k],
          conn ? t.connLengths[k] : t.edgeLengths[k]
        );
      } else {
        this.pipeInstMesh.setMatrixAt(baseIdx + k, this._zeroMatrix);
      }
    }
  }

  _updateTileBaseColor(f) {
    if (!this.mergedTilesMesh || !this.game || !this.game.evalRes) return;
    const t = this.tileData[f];
    const isPow = this.game.evalRes.powered[f] === 1;
    if (t.locked) this._tmpColor.copy(this.colors.tileLocked);
    else if (isPow) this._tmpColor.copy(this.colors.tilePowered);
    else this._tmpColor.copy(this.colors.tileUnpowered);
    if (f === this.hoveredFace) this._tmpColor.add(this.colors.tileHoverTint);

    const attr = this.mergedTilesMesh.geometry.attributes.color;
    const vStart = t.triStart * 3;
    const vEnd = vStart + t.triCount * 3;
    for (let vi = vStart; vi < vEnd; vi++) {
      attr.setXYZ(vi, this._tmpColor.r, this._tmpColor.g, this._tmpColor.b);
    }
    attr.needsUpdate = true;
  }

  _updateLockDotInstance(f) {
    const t = this.tileData[f];
    const G = GFX.geometry;
    if (t.locked) {
      this._basisMat.makeBasis(t.tangentX, t.tangentY, t.normal);
      this._quat.setFromRotationMatrix(this._basisMat);
      const cornerDist = t.verts[0].distanceTo(t.centroid) * G.lockDotCornerFactor;
      this._pos.copy(t.centroid)
        .addScaledVector(t.tangentX, cornerDist)
        .addScaledVector(t.normal, this.game.pipeLift * G.lockDotLiftFactor);
      this._scale.setScalar(this.game.pipeRadius * G.lockDotScaleFactor);
      this._dummyMat.compose(this._pos, this._quat, this._scale);
      this.lockDotInstMesh.setMatrixAt(f, this._dummyMat);
    } else {
      this.lockDotInstMesh.setMatrixAt(f, this._zeroMatrix);
    }
    this.lockDotInstMesh.instanceMatrix.needsUpdate = true;
  }

  _updateTileAnimations(now) {
    let anyActive = false;
    let matrixDirty = false;
    let elbowDirty = false;
    for (let f = 0; f < this.tileData.length; f++) {
      const t = this.tileData[f];
      if (!t.anim) continue;
      const p = Math.min(1, (now - t.anim.startTime) / GFX.animDurationMs);
      const ease = 1 - Math.pow(1 - p, 3);
      const { dir, oldMask, newMask } = t.anim;

      if (p >= 1) {
        t.anim = null;
        this._updateTilePipesStatic(f, newMask);
        const fe = this.topo.faceEdges[f];
        for (let k = 0; k < fe.length; k++) {
          const e = fe[k];
          const other = this.topo.edgeFaces[e][0] === f ? this.topo.edgeFaces[e][1] : this.topo.edgeFaces[e][0];
          if (other !== -1 && !this.tileData[other].anim) {
            this._updateTilePipesStatic(other, this.game.currentMasks[other]);
          }
          this._updateElbowInstance(e);
        }
        matrixDirty = true;
        elbowDirty = true;
      } else {
        anyActive = true;
        matrixDirty = true;
        const baseIdx = t.pipeBaseIdx;
        const fe = this.topo.faceEdges[f];
        for (let k = 0; k < t.sides; k++) {
          if ((oldMask >> k) & 1) {
            const targetK = (k + dir + t.sides) % t.sides;
            let delta = t.edgeAngles[targetK] - t.edgeAngles[k];
            if (dir === 1 && delta <= 0) delta += Math.PI * 2;
            if (dir === -1 && delta >= 0) delta -= Math.PI * 2;
            const angle = t.edgeAngles[k] + delta * ease;
            const targetE = fe[targetK];
            const willConn = this.game.evalRes && this.game.evalRes.activeEdge && this.game.evalRes.activeEdge[targetE] === 1;
            const targetLen = willConn ? t.connLengths[targetK] : t.edgeLengths[targetK];
            const len = t.edgeLengths[k] + (targetLen - t.edgeLengths[k]) * ease;
            this._setPipeArmMatrix(baseIdx + k, t, angle, len);
          } else {
            this.pipeInstMesh.setMatrixAt(baseIdx + k, this._zeroMatrix);
          }
        }
      }
    }
    if (matrixDirty && this.pipeInstMesh) this.pipeInstMesh.instanceMatrix.needsUpdate = true;
    if (elbowDirty && this.elbowInstMesh) {
      this.elbowInstMesh.instanceMatrix.needsUpdate = true;
      if (this.elbowInstMesh.instanceColor) this.elbowInstMesh.instanceColor.needsUpdate = true;
    }
    return anyActive;
  }

  _emitStats() {
    if (!this.topo || !this.game || !this.game.evalRes) return;
    this.onStats({
      poweredCount: this.game.evalRes.poweredCount,
      totalFaces: this.topo.N,
      loopEdgeCount: this.game.evalRes.loopEdgeCount,
      moves: this.moves,
      elapsedSec: this.elapsedSec
    });
  }

  refreshNetworkVisuals() {
    const res = evaluateNetwork(this.topo, this.game.currentMasks, this.game.rootFace);
    this.game.evalRes = res;

    const colorAttr = this.mergedTilesMesh.geometry.attributes.color;
    for (let f = 0; f < this.topo.N; f++) {
      const t = this.tileData[f];
      const isPow = res.powered[f] === 1;
      const isLoop = res.inLoopFace[f] === 1;

      if (!t.anim) this._updateTilePipesStatic(f, this.game.currentMasks[f]);

      if (t.locked) this._tmpColor.copy(this.colors.tileLocked);
      else if (isPow) this._tmpColor.copy(this.colors.tilePowered);
      else this._tmpColor.copy(this.colors.tileUnpowered);
      if (f === this.hoveredFace) this._tmpColor.add(this.colors.tileHoverTint);

      const vStart = t.triStart * 3;
      const vEnd = vStart + t.triCount * 3;
      for (let vi = vStart; vi < vEnd; vi++) {
        colorAttr.setXYZ(vi, this._tmpColor.r, this._tmpColor.g, this._tmpColor.b);
      }

      const pipeCol = isLoop ? this.colors.pipeLoop : (isPow ? this.colors.pipePowered : this.colors.pipeUnpowered);
      const pBase = t.pipeBaseIdx;
      for (let k = 0; k < t.sides; k++) this.pipeInstMesh.setColorAt(pBase + k, pipeCol);

      if (t.hubIdx !== -1) this.hubInstMesh.setColorAt(t.hubIdx, pipeCol);
      if (t.puckIdx !== -1) {
        this.puckCollarInstMesh.setColorAt(t.puckIdx, pipeCol);
        this.puckCoreInstMesh.setColorAt(
          t.puckIdx,
          isLoop ? this.colors.coreLoop : (isPow ? this.colors.corePowered : this.colors.coreUnpowered)
        );
      }
    }

    for (let e = 0; e < this.topo.M; e++) this._updateElbowInstance(e);

    colorAttr.needsUpdate = true;
    if (this.pipeInstMesh) this.pipeInstMesh.instanceMatrix.needsUpdate = true;
    if (this.pipeInstMesh.instanceColor) this.pipeInstMesh.instanceColor.needsUpdate = true;
    if (this.elbowInstMesh) {
      this.elbowInstMesh.instanceMatrix.needsUpdate = true;
      if (this.elbowInstMesh.instanceColor) this.elbowInstMesh.instanceColor.needsUpdate = true;
    }
    if (this.hubInstMesh.instanceColor) this.hubInstMesh.instanceColor.needsUpdate = true;
    if (this.puckCollarInstMesh.instanceColor) this.puckCollarInstMesh.instanceColor.needsUpdate = true;
    if (this.puckCoreInstMesh.instanceColor) this.puckCoreInstMesh.instanceColor.needsUpdate = true;

    this._emitStats();
    this.requestRender();
    return res;
  }

  _checkVictory(res) {
    if (!this.victoryShown && res.poweredCount === this.topo.N && res.loopEdgeCount === 0) {
      this.victoryShown = true;
      this.timerRunning = false;
      if (this.telemetry) this.telemetry.finish('solved', null, this.game, false);
      this.onVictory({ elapsedSec: this.elapsedSec, moves: this.moves });
    }
  }

  alignNormalToCamera(localNormal, animate = true) {
    const targetDir = new THREE.Vector3(0, 0, 1);
    const worldNormal = localNormal.clone().applyQuaternion(this.sphereGroup.quaternion).normalize();
    const deltaQ = new THREE.Quaternion().setFromUnitVectors(worldNormal, targetDir);
    const endQ = deltaQ.multiply(this.sphereGroup.quaternion).normalize();

    if (!animate) {
      this.sphereGroup.quaternion.copy(endQ);
      this.slerpAnim = null;
    } else {
      this.slerpAnim = {
        startQ: this.sphereGroup.quaternion.clone(),
        endQ,
        startTime: performance.now(),
        duration: GFX.slerpDurationMs
      };
    }
    this.requestRender();
  }

  findNearestUnpowered() {
    if (!this.game || !this.game.evalRes) return;
    const { powered } = this.game.evalRes;
    let bestFace = -1;
    let bestDot = -2;
    const camDir = new THREE.Vector3(0, 0, 1);
    const tmp = new THREE.Vector3();

    for (let f = 0; f < this.topo.N; f++) {
      if (!powered[f]) {
        tmp.copy(this.tileData[f].normal).applyQuaternion(this.sphereGroup.quaternion);
        const d = tmp.dot(camDir);
        if (d > bestDot) {
          bestDot = d;
          bestFace = f;
        }
      }
    }

    if (bestFace === -1) {
      this.onToast('All tiles are powered!');
    } else {
      if (this.telemetry) this.telemetry.recordFind(bestFace);
      this.alignNormalToCamera(this.tileData[bestFace].normal, true);
    }
  }

  clearLocks() {
    let cleared = 0;
    for (let f = 0; f < this.tileData.length; f++) {
      if (this.tileData[f].locked) {
        this.tileData[f].locked = false;
        this._updateLockDotInstance(f);
        this._updateTileBaseColor(f);
        cleared++;
      }
    }
    if (cleared > 0) {
      this._updateAllHexButtons();
      if (this.telemetry) this.telemetry.recordClearLocks(cleared);
      this.requestRender();
      this.onToast(`Cleared ${cleared} locks`);
    }
  }

  revealSolution() {
    if (!this.game || !this.topo) return;
    this.game.currentMasks.set(this.game.solvedMasks);
    for (let f = 0; f < this.topo.N; f++) this.tileData[f].anim = null;
    this.refreshNetworkVisuals();
    this.onToast('Showing solved tree');
  }

  rotateTile(faceId, dir) {
    const t = this.tileData[faceId];
    if (!t) return;
    const oldMask = this.game.currentMasks[faceId];
    if (t.locked) {
      if (this.telemetry) this.telemetry.recordReject('X', faceId, oldMask);
      this.onToast('Tile is locked (Shift+Click to unlock)');
      return;
    }
    const full = fullMask(t.sides);
    if (oldMask === full || oldMask === 0) {
      if (this.telemetry) this.telemetry.recordReject('I', faceId, oldMask);
      return;
    }

    const newMask = dir === 1 ? rotateMaskCCW(oldMask, t.sides) : rotateMaskCW(oldMask, t.sides);
    this.game.currentMasks[faceId] = newMask;
    this.moves++;

    t.anim = { startTime: performance.now(), dir, oldMask, newMask };
    const res = this.refreshNetworkVisuals();
    if (this.telemetry) this.telemetry.recordRotate(faceId, dir, oldMask, newMask, res);
    this._checkVictory(res);
  }

  toggleLock(faceId) {
    const t = this.tileData[faceId];
    if (!t) return;
    t.locked = !t.locked;
    this._updateLockDotInstance(faceId);
    this._updateTileBaseColor(faceId);
    this._updateHexButtonsForFace(faceId);
    if (this.telemetry) {
      const mask = this.game.currentMasks[faceId];
      const isCorrect = mask === this.game.solvedMasks[faceId];
      this.telemetry.recordLockToggle(faceId, t.locked, mask, isCorrect, this.game.evalRes || { poweredCount: 0, loopEdgeCount: 0 });
    }
    this.requestRender();
  }

  flipHexagon(hexIdx) {
    if (!this.topo || !this.game || !this._isHexUnlocked(hexIdx)) return;
    const vIdx = this.hex.vertices[hexIdx];
    const inc = this.topo.vertexFaces[vIdx];
    const now = performance.now();
    let changedCount = 0;

    for (let i = 0; i < inc.length; i++) {
      const { faceId, corner } = inc[i];
      const oldMask = this.game.currentMasks[faceId];
      if (oldMask === 7 || oldMask === 0) continue;

      const edgeA = corner;
      const edgeB = (corner + 2) % 3;
      const edgeO = (corner + 1) % 3;
      const bitA = (oldMask >> edgeA) & 1;
      const bitB = (oldMask >> edgeB) & 1;
      const bitO = (oldMask >> edgeO) & 1;
      const newMask = (bitO << edgeO) | (bitB << edgeA) | (bitA << edgeB);

      if (newMask !== oldMask) {
        this.game.currentMasks[faceId] = newMask;
        const dir = (rotateMaskCCW(oldMask, 3) === newMask) ? 1 : -1;
        this.tileData[faceId].anim = { startTime: now, dir, oldMask, newMask };
        changedCount++;
      }
    }

    if (changedCount > 0) {
      this.moves++;
      const res = this.refreshNetworkVisuals();
      if (this.telemetry) this.telemetry.recordHexFlip(hexIdx, changedCount, res);
      this._checkVictory(res);
    } else {
      this.onToast('Hexagon is already symmetric across its axes');
    }
  }

  _isFrontFacing(localNormal, hitPoint) {
    this._worldNormal.copy(localNormal).applyQuaternion(this.sphereGroup.quaternion);
    this._toCam.subVectors(this.camera.position, hitPoint);
    return this._worldNormal.dot(this._toCam) > 0;
  }

  _pickTarget(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    const targets = [];
    if (this.mergedTilesMesh) targets.push(this.mergedTilesMesh);
    if (this.innerShellMesh) targets.push(this.innerShellMesh);
    if (this.pipeInstMesh) targets.push(this.pipeInstMesh);
    if (this.hubInstMesh) targets.push(this.hubInstMesh);
    if (this.puckCollarInstMesh) targets.push(this.puckCollarInstMesh);
    if (this.puckCoreInstMesh) targets.push(this.puckCoreInstMesh);
    if (this.serverCrystalMesh) targets.push(this.serverCrystalMesh);
    if (this.hexBtnInstMesh) targets.push(this.hexBtnInstMesh);

    const hits = this.raycaster.intersectObjects(targets, false);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      const obj = hit.object;

      if (obj === this.innerShellMesh) return { type: 'none', id: -1 };

      if (obj === this.hexBtnInstMesh) {
        const hexIdx = hit.instanceId;
        if (hexIdx !== undefined && this._isHexUnlocked(hexIdx)) {
          const vIdx = this.hex.vertices[hexIdx];
          if (this._isFrontFacing(this.topo.vertexNormals[vIdx], hit.point)) {
            return { type: 'hex', id: hexIdx };
          }
        }
        continue;
      }

      let faceId = -1;
      if (obj === this.mergedTilesMesh) {
        const triIdx = Math.floor(hit.faceIndex);
        if (triIdx >= 0 && triIdx < this.triToFace.length) faceId = this.triToFace[triIdx];
      } else if (obj === this.pipeInstMesh && hit.instanceId !== undefined && hit.instanceId < this.pipeToFace.length) {
        const cand = this.pipeToFace[hit.instanceId];
        const localEdge = hit.instanceId - this.tileData[cand].pipeBaseIdx;
        if ((this.game.currentMasks[cand] >> localEdge) & 1) faceId = cand;
      } else if (obj === this.hubInstMesh && hit.instanceId !== undefined && hit.instanceId < this.hubToFace.length) {
        faceId = this.hubToFace[hit.instanceId];
      } else if ((obj === this.puckCollarInstMesh || obj === this.puckCoreInstMesh) && hit.instanceId !== undefined && hit.instanceId < this.puckToFace.length) {
        faceId = this.puckToFace[hit.instanceId];
      } else if (obj === this.serverCrystalMesh && this.game) {
        faceId = this.game.rootFace;
      }

      if (faceId !== -1 && this.tileData[faceId] && this._isFrontFacing(this.tileData[faceId].normal, hit.point)) {
        return { type: 'tile', id: faceId };
      }
    }
    return { type: 'none', id: -1 };
  }

  _setHoverTarget(target) {
    const nextFace = target.type === 'tile' ? target.id : -1;
    const nextHex = target.type === 'hex' ? target.id : -1;
    if (this.hoveredFace === nextFace && this.hoveredHexBtn === nextHex) return;

    const prevFace = this.hoveredFace;
    const prevHex = this.hoveredHexBtn;
    this.hoveredFace = nextFace;
    this.hoveredHexBtn = nextHex;

    if (prevFace !== -1) this._updateTileBaseColor(prevFace);
    if (this.hoveredFace !== -1) this._updateTileBaseColor(this.hoveredFace);

    if (prevHex !== -1 || this.hoveredHexBtn !== -1) {
      if (prevHex !== -1) this._updateHexButtonInstance(prevHex);
      if (this.hoveredHexBtn !== -1) this._updateHexButtonInstance(this.hoveredHexBtn);
      if (this.hexBtnInstMesh) {
        this.hexBtnInstMesh.instanceMatrix.needsUpdate = true;
        if (this.hexBtnInstMesh.instanceColor) this.hexBtnInstMesh.instanceColor.needsUpdate = true;
      }
    }

    this.container.classList.toggle('hover-tile', this.hoveredFace !== -1 || this.hoveredHexBtn !== -1);
    this.onHoverFace(this.hoveredFace);
    this.requestRender();
  }

  _bindEvents() {
    const dom = this.renderer.domElement;
    dom.addEventListener('contextmenu', e => e.preventDefault());

    dom.addEventListener('pointerdown', e => {
      this.isPointerDown = true;
      this.pointerButton = e.button;
      this.pointerMoved = false;
      this.pointerDownPos.x = e.clientX;
      this.pointerDownPos.y = e.clientY;
      this.pointerPrevPos.x = e.clientX;
      this.pointerPrevPos.y = e.clientY;
      this.orbitStartPerf = performance.now();
      this.orbitAngleAccum = 0;
      this.slerpAnim = null;
      dom.setPointerCapture(e.pointerId);
    });

    dom.addEventListener('pointermove', e => {
      if (!this.isPointerDown) {
        this._setHoverTarget(this._pickTarget(e.clientX, e.clientY));
        return;
      }

      const totalDist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      if (totalDist > GFX.camera.dragThresholdPx) {
        this.pointerMoved = true;
        this.container.classList.add('dragging');
        this._setHoverTarget({ type: 'none', id: -1 });
      }

      if (this.pointerMoved) {
        const dx = e.clientX - this.pointerPrevPos.x;
        const dy = e.clientY - this.pointerPrevPos.y;
        const angle = Math.hypot(dx, dy) * GFX.camera.orbitSpeed;
        if (angle > 1e-5) {
          this.orbitAngleAccum += angle;
          const axis = new THREE.Vector3(dy, dx, 0).normalize();
          const qDelta = new THREE.Quaternion().setFromAxisAngle(axis, angle);
          this.sphereGroup.quaternion.premultiply(qDelta).normalize();
          this.requestRender();
        }
      }
      this.pointerPrevPos.x = e.clientX;
      this.pointerPrevPos.y = e.clientY;
    });

    dom.addEventListener('pointerup', e => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;
      this.container.classList.remove('dragging');
      try { dom.releasePointerCapture(e.pointerId); } catch (_) {}

      if (this.pointerMoved) {
        if (this.telemetry && this.orbitAngleAccum > 0.01) {
          this.telemetry.recordOrbit(performance.now() - this.orbitStartPerf, this.orbitAngleAccum);
        }
        return;
      }

      const target = this._pickTarget(e.clientX, e.clientY);
      if (target.type === 'hex') {
        if (!e.shiftKey && this.pointerButton === 0) this.flipHexagon(target.id);
      } else if (target.type === 'tile') {
        if (e.shiftKey || this.pointerButton === 1) this.toggleLock(target.id);
        else if (this.pointerButton === 2) this.rotateTile(target.id, -1);
        else if (this.pointerButton === 0) this.rotateTile(target.id, 1);
      }
    });

    dom.addEventListener('wheel', e => {
      e.preventDefault();
      this.targetZoom = Math.max(
        GFX.camera.minZoom,
        Math.min(GFX.camera.maxZoom, this.targetZoom + e.deltaY * GFX.camera.zoomWheelSpeed)
      );
      if (this.telemetry) this.telemetry.recordZoom();
      this.requestRender();
    }, { passive: false });

    window.addEventListener('resize', () => this.resize());

    window.addEventListener('keydown', e => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
      if (e.key === 'f' || e.key === 'F') this.findNearestUnpowered();
    });

    if (this.telemetry) {
      document.addEventListener('visibilitychange', () => {
        this.telemetry.recordVisibility(document.hidden);
      });
      window.addEventListener('pagehide', () => {
        if (this.game && !this.victoryShown) {
          this.telemetry.finish('abandoned', 'page_unload', this.game, true);
        }
      });
    }
  }

  _renderFrame(now) {
    this.renderScheduled = false;
    let needsAnotherFrame = false;

    const zoomDiff = this.targetZoom - this.camera.position.z;
    if (Math.abs(zoomDiff) > 0.001) {
      this.camera.position.z += zoomDiff * GFX.camera.zoomLerp;
      needsAnotherFrame = true;
    } else {
      this.camera.position.z = this.targetZoom;
    }

    if (this.slerpAnim) {
      const p = Math.min(1, (now - this.slerpAnim.startTime) / this.slerpAnim.duration);
      const ease = 1 - Math.pow(1 - p, 3);
      this.sphereGroup.quaternion.slerpQuaternions(this.slerpAnim.startQ, this.slerpAnim.endQ, ease);
      if (p >= 1) this.slerpAnim = null;
      else needsAnotherFrame = true;
    }

    if (this._updateTileAnimations(now)) needsAnotherFrame = true;
    if (this._customFrameHook && this._customFrameHook(now)) needsAnotherFrame = true;

    this.renderer.render(this.scene, this.camera);
    this.onDrawCalls(this.renderer.info.render.calls);

    if (needsAnotherFrame) this.requestRender();
  }
}
