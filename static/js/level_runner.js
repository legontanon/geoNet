// Executes composed Net3 Level v2 specs (board, shakeup, theme, diveAnim, endAnim, logger)
import * as THREE from './three.js';
// and subscribes to /api/events for instant live-preview from a local AI.

import { GFX } from './config.js';
import { masksToString } from './telemetry.js';
import { buildTopologyByPreset, registerCustomMesh } from './topology.js';
import {
  mulberry32, parseSeed, getRotationalMasks, rotateMaskCCW, evaluateNetwork, fullMask
} from './solver.js';

function computeBfsRings(topo, rootFace) {
  const dist = new Int32Array(topo.N).fill(-1);
  const q = [rootFace];
  dist[rootFace] = 0;
  let maxRing = 0;
  for (let i = 0; i < q.length; i++) {
    const u = q[i];
    for (const v of topo.faceAdj[u]) {
      if (dist[v] === -1) {
        dist[v] = dist[u] + 1;
        if (dist[v] > maxRing) maxRing = dist[v];
        q.push(v);
      }
    }
  }
  return { dist, maxRing };
}

function masksFromEdges(topo, edges) {
  const treeEdges = new Uint8Array(topo.M);
  for (const [u, v] of edges) {
    if (u < 0 || u >= topo.N || v < 0 || v >= topo.N) continue;
    for (const e of topo.faceEdges[u]) {
      const other = topo.edgeFaces[e][0] === u ? topo.edgeFaces[e][1] : topo.edgeFaces[e][0];
      if (other === v) treeEdges[e] = 1;
    }
  }
  const masks = new Uint32Array(topo.N);
  for (let f = 0; f < topo.N; f++) {
    let m = 0;
    const fe = topo.faceEdges[f];
    for (let k = 0; k < fe.length; k++) {
      if (treeEdges[fe[k]]) m |= (1 << k);
    }
    masks[f] = m;
  }
  return masks;
}

function computeShakeupMasks(topo, solvedMasks, rootFace, shakeup, fallbackSeed) {
  const N = topo.N;
  const out = new Uint32Array(solvedMasks);
  if (!shakeup || shakeup.strategy === 'none') return out;

  if (shakeup.strategy === 'exact_masks' && Array.isArray(shakeup.initMasks) && shakeup.initMasks.length === N) {
    for (let f = 0; f < N; f++) out[f] = (shakeup.initMasks[f] & fullMask(topo.faceSides[f])) >>> 0;
    return out;
  }

  const rng = mulberry32(parseSeed(shakeup.seed || fallbackSeed));
  const prob = typeof shakeup.scrambleProb === 'number' ? shakeup.scrambleProb : 0.85;
  const keepRoot = Boolean(shakeup.keepRootSolved);
  let rings = null;
  const minRing = typeof shakeup.minRing === 'number' ? shakeup.minRing : 1;
  if (shakeup.strategy === 'bfs_ring') {
    rings = computeBfsRings(topo, rootFace).dist;
  }

  for (let f = 0; f < N; f++) {
    if (keepRoot && f === rootFace) continue;
    if (rings && rings[f] < minRing) continue;
    const sm = solvedMasks[f];
    const rots = getRotationalMasks(sm, topo.faceSides[f]);
    if (rots.length <= 1) continue;
    if (rng() < prob) {
      const others = rots.filter(m => m !== sm);
      out[f] = others[Math.floor(rng() * others.length)];
    }
  }
  return out;
}

function startDiveAnimation(engine, diveAnim, targetInitMasks) {
  if (!diveAnim || diveAnim.type === 'instant') {
    if (diveAnim && typeof diveAnim.endZoom === 'number') {
      engine.targetZoom = diveAnim.endZoom;
      engine.camera.position.z = diveAnim.endZoom;
    }
    engine.setCustomFrameHook(null);
    engine.requestRender();
    return;
  }

  const durationMs = Math.max(150, diveAnim.durationMs ?? 900);
  const startZoom = diveAnim.startZoom ?? 12.5;
  const endZoom = diveAnim.endZoom ?? GFX.camera.defaultZoom;
  const spinRad = diveAnim.spinRad ?? 1.2;
  const previewMs = diveAnim.type === 'unscramble_reveal' ? (diveAnim.previewSolvedMs ?? 850) : 0;

  const endQ = engine.sphereGroup.quaternion.clone();
  const spinQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0.18, 1, 0).normalize(), -spinRad);
  const startQ = spinQ.multiply(endQ.clone()).normalize();

  engine.sphereGroup.quaternion.copy(startQ);
  engine.camera.position.z = startZoom;
  engine.targetZoom = endZoom;

  if (diveAnim.type === 'unscramble_reveal') {
    // Temporarily show solved board before snapping to scrambled state
    engine.game.currentMasks.set(engine.game.solvedMasks);
    engine.refreshNetworkVisuals();
  }

  const t0 = performance.now();
  let scrambledTriggered = diveAnim.type !== 'unscramble_reveal';

  engine.setCustomFrameHook((now) => {
    const elapsed = now - t0;
    const p = Math.min(1, elapsed / durationMs);
    const ease = 1 - Math.pow(1 - p, 3);
    engine.sphereGroup.quaternion.slerpQuaternions(startQ, endQ, ease);
    engine.camera.position.z = startZoom + (endZoom - startZoom) * ease;

    if (!scrambledTriggered && elapsed >= previewMs) {
      scrambledTriggered = true;
      for (let f = 0; f < engine.topo.N; f++) {
        const oldM = engine.game.currentMasks[f];
        const newM = targetInitMasks[f];
        if (oldM !== newM) {
          engine.game.currentMasks[f] = newM;
          const dir = rotateMaskCCW(oldM, engine.topo.faceSides[f]) === newM ? 1 : -1;
          engine.tileData[f].anim = { startTime: now, dir, oldMask: oldM, newMask: newM };
        }
      }
      engine.refreshNetworkVisuals();
    }

    const done = p >= 1 && scrambledTriggered;
    if (done) engine.setCustomFrameHook(null);
    return !done;
  });
  engine.requestRender();
}

export function playEndAnimation(engine, endAnim, onComplete) {
  if (!endAnim || endAnim.type === 'none') {
    setTimeout(onComplete, endAnim?.overlayDelayMs ?? 280);
    return;
  }

  const durationMs = Math.max(400, endAnim.durationMs ?? 1400);
  const orbitSpeed = endAnim.orbitSpeed ?? 0.85;
  const zoomOutDelta = endAnim.zoomOutDelta ?? 0.8;
  const pulseScale = endAnim.crystalPulseScale ?? 1.35;
  const overlayDelayMs = endAnim.overlayDelayMs ?? 1100;
  const waveSpeed = Math.max(20, endAnim.waveSpeedMsPerRing ?? 70);

  engine.targetZoom = Math.min(GFX.camera.maxZoom, engine.targetZoom + zoomOutDelta);
  const { dist } = computeBfsRings(engine.topo, engine.game.rootFace);
  const baseCrystalScale = engine.serverCrystalMesh ? engine.serverCrystalMesh.scale.clone() : null;
  const t0 = performance.now();
  let lastNow = t0;
  let overlayFired = false;

  const glowColor = new THREE.Color(engine.colors.pipePowered);
  const baseColor = new THREE.Color(engine.colors.tilePowered);
  const tmpCol = new THREE.Color();

  engine.setCustomFrameHook((now) => {
    const dt = Math.min(0.05, (now - lastNow) / 1000);
    lastNow = now;
    const elapsed = now - t0;

    if (!overlayFired && elapsed >= overlayDelayMs) {
      overlayFired = true;
      onComplete();
    }

    // Gentle celebratory turntable orbit
    const qStep = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0.15, 1, 0).normalize(), orbitSpeed * dt);
    engine.sphereGroup.quaternion.premultiply(qStep).normalize();

    // Server crystal pulse
    if (engine.serverCrystalMesh && baseCrystalScale) {
      const pulse = 1 + (pulseScale - 1) * Math.sin(Math.min(1, elapsed / durationMs) * Math.PI);
      engine.serverCrystalMesh.scale.copy(baseCrystalScale).multiplyScalar(pulse);
    }

    // Power-wave ring highlight across tiles
    if (endAnim.type === 'power_wave' && engine.mergedTilesMesh) {
      const attr = engine.mergedTilesMesh.geometry.attributes.color;
      const waveFront = elapsed / waveSpeed;
      for (let f = 0; f < engine.topo.N; f++) {
        const d = Math.abs(dist[f] - waveFront);
        const boost = d < 1.5 ? Math.max(0, 1 - d / 1.5) * 0.65 : 0;
        tmpCol.copy(baseColor).lerp(glowColor, boost);
        const t = engine.tileData[f];
        const vStart = t.triStart * 3;
        const vEnd = vStart + t.triCount * 3;
        for (let vi = vStart; vi < vEnd; vi++) {
          attr.setXYZ(vi, tmpCol.r, tmpCol.g, tmpCol.b);
        }
      }
      attr.needsUpdate = true;
    }

    if (elapsed >= durationMs) {
      if (engine.serverCrystalMesh && baseCrystalScale) {
        engine.serverCrystalMesh.scale.copy(baseCrystalScale);
      }
      engine.setCustomFrameHook(null);
      engine.refreshNetworkVisuals();
      if (!overlayFired) {
        overlayFired = true;
        onComplete();
      }
      return false;
    }
    return true;
  });
  engine.requestRender();
}

export function loadResolvedLevel(engine, spec, telemetry = null) {
  engine.setCustomFrameHook(null);
  engine.activeLevelSpec = spec;

  // 6. Logger configuration
  if (telemetry && typeof telemetry.configure === 'function') {
    telemetry.configure(spec.logger || { enabled: true, profile: 'full' });
  }

  // 3. Theme
  engine.applyTheme(spec.theme || null);

  // 1. Board (register custom mesh or inline mesh_edit if present)
  const board = spec.board || { meshId: 'geo_180', source: { type: 'seed' } };
  if (board.customMesh) registerCustomMesh(board.customMesh);
  const src = board.source || { type: 'seed' };
  let meshId = board.meshId || 'geo_180';
  if (src.type === 'mesh_edit') {
    const editId = board.id || `${src.baseMesh || 'geo_180'}_edited`;
    registerCustomMesh({
      id: editId,
      kind: 'mesh',
      title: spec.title || editId,
      format: 'mesh_edit',
      baseMesh: src.baseMesh || 'geo_180',
      edits: src.edits || []
    });
    meshId = editId;
  }

  if (src.type === 'masks' && Array.isArray(src.solvedMasks)) {
    engine.loadCustomTree({
      meshId,
      solvedMasks: src.solvedMasks,
      rootFace: src.rootFace ?? 0,
      scramble: false,
      seedLabel: board.id || 'masks',
      abandonReason: 'level_load',
      checkVictory: false,
    });
  } else if (src.type === 'edges' && Array.isArray(src.edges)) {
    const tmpTopo = buildTopologyByPreset(meshId);
    const masks = masksFromEdges(tmpTopo, src.edges);
    engine.loadCustomTree({
      meshId,
      solvedMasks: masks,
      rootFace: src.rootFace ?? 0,
      scramble: false,
      seedLabel: board.id || 'edges',
      abandonReason: 'level_load',
      checkVictory: false,
    });
  } else {
    engine.loadLevel({
      meshId,
      targetTier: src.targetTier || 'Any',
      seed: src.seed || null,
      abandonReason: 'level_load',
    });
  }

  // 2. Shakeup (applied deterministically to engine.game.currentMasks)
  if (engine.topo && engine.game) {
    const targetInitMasks = computeShakeupMasks(
      engine.topo,
      engine.game.solvedMasks,
      engine.game.rootFace,
      spec.shakeup,
      engine.game.seed
    );
    engine.game.currentMasks.set(targetInitMasks);

    // Pre-locked faces
    if (spec.shakeup && Array.isArray(spec.shakeup.preLockedFaces)) {
      for (const f of spec.shakeup.preLockedFaces) {
        if (engine.tileData[f] && !engine.tileData[f].locked) {
          engine.tileData[f].locked = true;
          engine._updateLockDotInstance(f);
        }
      }
      engine._updateAllHexButtons();
    }

    // Re-sync telemetry init_masks if active
    if (telemetry && telemetry.session && telemetry.session.model) {
      telemetry.session.model.init_masks = masksToString(targetInitMasks, telemetry.session.model.mask_hex_width || 1);
      telemetry.session.model.level_id = spec.id || null;
    }

    if (spec.startPoint && typeof engine.applyStartPoint === 'function') {
      engine.applyStartPoint(spec.startPoint);
    }
    engine.victoryShown = false;
    engine.refreshNetworkVisuals();

    // 4. Dive Animation
    startDiveAnimation(engine, spec.diveAnim, targetInitMasks);
  }
}

export function connectLivePreview(onPreview) {
  if (typeof EventSource === 'undefined') return null;
  const es = new EventSource('/api/events');
  es.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg && msg.type === 'preview' && msg.spec) {
        onPreview(msg.spec);
      }
    } catch (_) {}
  };
  const closeEs = () => { try { es.close(); } catch (_) {} };
  window.addEventListener('pagehide', closeEs);
  window.addEventListener('beforeunload', closeEs);
  return es;
}
