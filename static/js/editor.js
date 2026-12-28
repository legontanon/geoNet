// Net3 Level Editor & Mesh Sandbox (telemetry disabled to keep gameplay logs clean).
import { Net3Engine } from './engine.js';
import { buildTopologyByPreset } from './topology.js';
import { mountMeshEditor } from './mesh_editor.js';
import { mountMeshesMenu } from './meshes_menu.js';
import { loadResolvedLevel, connectLivePreview } from './level_runner.js';
import { mountAiChat } from './ai_chat.js';

const elMesh = document.getElementById('ed-mesh');
const elTier = document.getElementById('ed-tier');
const elSeed = document.getElementById('ed-seed');
const elTitle = document.getElementById('ed-title');
const elUnique = document.getElementById('ed-unique');
const elDiff = document.getElementById('ed-diff');
const elSolverGrid = document.getElementById('ed-solver-grid');
const elJson = document.getElementById('ed-json');
const elPowered = document.getElementById('ed-powered');
const elDraws = document.getElementById('ed-draws');
const elGenStatus = document.getElementById('gen-status');
const elGenStatusText = document.getElementById('gen-status-text');
const elToast = document.getElementById('toast');
const elThemeDialog = document.getElementById('theme-dialog');
const elThemeColorGrid = document.getElementById('theme-color-grid');
const elTileRough = document.getElementById('th-tile-rough');
const elTileRoughVal = document.getElementById('th-tile-rough-val');
const elPipeRough = document.getElementById('th-pipe-rough');
const elPipeRoughVal = document.getElementById('th-pipe-rough-val');

const THEME_PRESETS = {
  cyber: null, // restores GFX defaults
  blueprint: {
    colors: {
      bg: '#081226', innerCore: '#040a17',
      tileUnpowered: '#0f2547', tilePowered: '#163766', tileLocked: '#0a1830', tileHoverTint: '#1b4b80',
      pipeUnpowered: '#4b6b94', pipePowered: '#e0f2fe', pipeLoop: '#fb7185',
      coreUnpowered: '#0b1930', corePowered: '#ffffff', coreLoop: '#ff2a5f',
      lockDot: '#38bdf8', serverCore: '#fde047', serverEmissive: '#ca8a04',
      hexBtnIdle: '#60a5fa', hexBtnHover: '#ffffff'
    },
    materials: { tileRoughness: 0.85, pipeRoughness: 0.3 }
  },
  ember: {
    colors: {
      bg: '#140c0a', innerCore: '#0a0504',
      tileUnpowered: '#261a17', tilePowered: '#36231d', tileLocked: '#17100e', tileHoverTint: '#47281c',
      pipeUnpowered: '#6b534b', pipePowered: '#fb923c', pipeLoop: '#c084fc',
      coreUnpowered: '#1c110e', corePowered: '#fff7ed', coreLoop: '#e879f9',
      lockDot: '#38bdf8', serverCore: '#fde047', serverEmissive: '#ea580c',
      hexBtnIdle: '#9a7b70', hexBtnHover: '#fb923c'
    },
    materials: { tileRoughness: 0.82, pipeRoughness: 0.32 }
  },
  matrix: {
    colors: {
      bg: '#060d09', innerCore: '#030805',
      tileUnpowered: '#102118', tilePowered: '#163022', tileLocked: '#0a140f', tileHoverTint: '#14452b',
      pipeUnpowered: '#3d5c4a', pipePowered: '#34d399', pipeLoop: '#f43f5e',
      coreUnpowered: '#0a1710', corePowered: '#ecfdf5', coreLoop: '#ff2a5f',
      lockDot: '#fbbf24', serverCore: '#a7f3d0', serverEmissive: '#059669',
      hexBtnIdle: '#4ade80', hexBtnHover: '#bbf7d0'
    },
    materials: { tileRoughness: 0.78, pipeRoughness: 0.28 }
  },
  daylight: {
    colors: {
      bg: '#dbe4f0', innerCore: '#94a3b8',
      tileUnpowered: '#cbd5e1', tilePowered: '#f1f5f9', tileLocked: '#94a3b8', tileHoverTint: '#1d4ed8',
      pipeUnpowered: '#64748b', pipePowered: '#0284c7', pipeLoop: '#e11d48',
      coreUnpowered: '#475569', corePowered: '#ffffff', coreLoop: '#fda4af',
      lockDot: '#d97706', serverCore: '#f59e0b', serverEmissive: '#b45309',
      hexBtnIdle: '#475569', hexBtnHover: '#0284c7'
    },
    materials: { tileRoughness: 0.65, pipeRoughness: 0.25 }
  }
};

const COLOR_FIELDS = [
  ['bg', 'Background'],
  ['innerCore', 'Inner Seam'],
  ['tileUnpowered', 'Tile Off'],
  ['tilePowered', 'Tile On'],
  ['tileLocked', 'Tile Locked'],
  ['pipeUnpowered', 'Pipe Off'],
  ['pipePowered', 'Pipe On'],
  ['pipeLoop', 'Loop Alert'],
  ['corePowered', 'Puck Core'],
  ['serverCore', 'Server'],
  ['lockDot', 'Lock Dot'],
  ['hexBtnIdle', 'Hex Button']
];

const colorInputs = {};
for (const [key, label] of COLOR_FIELDS) {
  const wrap = document.createElement('label');
  wrap.className = 'flex items-center justify-between gap-1.5 bg-slate-900/60 border border-slate-800 rounded-lg px-2 py-1 cursor-pointer';
  wrap.innerHTML = `<span class="text-[11px] text-slate-300 truncate">${label}</span><input type="color" class="w-5 h-5 bg-transparent border-0 cursor-pointer" />`;
  const inp = wrap.querySelector('input');
  inp.addEventListener('input', () => {
    engine.applyTheme({ colors: { [key]: inp.value } });
    refreshSpecJson();
  });
  colorInputs[key] = inp;
  elThemeColorGrid.appendChild(wrap);
}

function syncThemeDialogInputs() {
  const th = engine.getTheme();
  for (const [key] of COLOR_FIELDS) {
    if (colorInputs[key] && th.colors[key]) colorInputs[key].value = th.colors[key];
  }
  elTileRough.value = th.materials.tileRoughness.toFixed(2);
  elTileRoughVal.textContent = Number(elTileRough.value).toFixed(2);
  elPipeRough.value = th.materials.pipeRoughness.toFixed(2);
  elPipeRoughVal.textContent = Number(elPipeRough.value).toFixed(2);
}

elTileRough.addEventListener('input', () => {
  const v = parseFloat(elTileRough.value);
  elTileRoughVal.textContent = v.toFixed(2);
  engine.applyTheme({ materials: { tileRoughness: v } });
  refreshSpecJson();
});
elPipeRough.addEventListener('input', () => {
  const v = parseFloat(elPipeRough.value);
  elPipeRoughVal.textContent = v.toFixed(2);
  engine.applyTheme({ materials: { pipeRoughness: v } });
  refreshSpecJson();
});

document.getElementById('btn-ed-theme').addEventListener('click', () => {
  syncThemeDialogInputs();
  elThemeDialog.classList.toggle('hidden');
});
document.getElementById('btn-theme-close').addEventListener('click', () => elThemeDialog.classList.add('hidden'));
document.getElementById('btn-theme-done').addEventListener('click', () => elThemeDialog.classList.add('hidden'));
document.getElementById('btn-theme-reset').addEventListener('click', () => {
  engine.applyTheme(null);
  syncThemeDialogInputs();
  refreshSpecJson();
  showToast('Theme reset to default');
});
document.querySelectorAll('#theme-presets button[data-preset]').forEach(btn => {
  btn.addEventListener('click', () => {
    const preset = THEME_PRESETS[btn.dataset.preset];
    engine.applyTheme(preset);
    syncThemeDialogInputs();
    refreshSpecJson();
    showToast(`Applied ${btn.textContent} theme`);
  });
});

let toastTimer = null;
function showToast(msg) {
  elToast.textContent = msg;
  elToast.classList.remove('opacity-0');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elToast.classList.add('opacity-0'), 2200);
}

const engine = new Net3Engine({
  container: document.getElementById('canvas-container'),
  telemetry: null, // Sandbox testing never pollutes player telemetry
  onToast: showToast,
  onDrawCalls: (calls) => { elDraws.textContent = `Draws: ${calls}`; },
  onSearching: (active, text) => {
    elGenStatus.classList.toggle('hidden', !active);
    if (text) elGenStatusText.textContent = text;
  },
  onStats: ({ poweredCount, totalFaces }) => {
    elPowered.textContent = `Pow: ${poweredCount}/${totalFaces}`;
  },
  onLoaded: ({ topo, game }) => {
    elSeed.value = game.seed;
    const d = game.difficulty;
    const s = game.solver;
    elDiff.textContent = `${d.tier} · ${d.score.toFixed(1)} (U:${d.components.U} P:${d.components.P} L:${d.components.L})`;

    if (game.isUnique) {
      elUnique.textContent = game.mutations > 0 ? `Unique ✓ (${game.mutations} mut)` : 'Unique ✓';
      elUnique.className = 'mono text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
    } else {
      elUnique.textContent = `Near-Unique (${game.unknownRemaining} unk)`;
      elUnique.className = 'mono text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30';
    }

    const sideHist = {};
    for (let f = 0; f < topo.N; f++) {
      const k = topo.faceSides[f];
      sideHist[k] = (sideHist[k] || 0) + 1;
    }
    const polySummary = Object.entries(sideHist).map(([k, v]) => `${v}×${k}-gon`).join(', ');

    elSolverGrid.innerHTML = `
      <div><span class="text-slate-500">Faces:</span> ${topo.N}</div>
      <div><span class="text-slate-500">Edges:</span> ${topo.M}</div>
      <div class="col-span-2"><span class="text-slate-500">Polys:</span> ${polySummary}</div>
      <div><span class="text-slate-500">no_la_unk:</span> ${s.no_lookahead_unknowns}</div>
      <div><span class="text-slate-500">prop_pass:</span> ${s.prop_passes}</div>
      <div><span class="text-slate-500">la_checks:</span> ${s.lookahead_checks}</div>
      <div><span class="text-slate-500">spec_pass:</span> ${s.spec_prop_passes}</div>
      <div><span class="text-slate-500">gen_ms:</span> ${game.genMs}ms</div>
      <div><span class="text-slate-500">hex_btns:</span> ${topo.hexVertices.length}</div>
    `;
    refreshSpecJson();
  }
});

function refreshSpecJson() {
  const spec = engine.getLevelSpec(elTitle.value.trim());
  if (spec) elJson.value = JSON.stringify(spec, null, 2);
}

function buildIcoCritterMasks(variant = 'A') {
  const topo = buildTopologyByPreset('ico_20');
  const { N, M, faceEdges, edgeFaces, faceAdj } = topo;

  // BFS distance rings from chest = face 0: 1 + 3 + 6 + 6 + 3 + 1 = 20
  const dist = new Int8Array(N).fill(-1);
  const queue = [0];
  dist[0] = 0;
  for (let i = 0; i < queue.length; i++) {
    const u = queue[i];
    for (const v of faceAdj[u]) {
      if (dist[v] === -1) {
        dist[v] = dist[u] + 1;
        queue.push(v);
      }
    }
  }

  const rings = [[], [], [], [], [], []];
  for (let f = 0; f < N; f++) rings[dist[f]].push(f);

  const treeEdges = new Uint8Array(M);
  const connect = (u, v) => {
    for (const e of faceEdges[u]) {
      const other = edgeFaces[e][0] === u ? edgeFaces[e][1] : edgeFaces[e][0];
      if (other === v) { treeEdges[e] = 1; return true; }
    }
    return false;
  };

  // Ring 0 -> Ring 1: Chest connects to Head, Left Shoulder, Right Shoulder
  const chest = rings[0][0];
  for (const r1 of rings[1]) connect(chest, r1);

  // Ring 1 -> Ring 2: All 3 shoulders/head are Y-junctions branching into all 6 Ring-2 limb bases
  for (const r1 of rings[1]) {
    for (const v of faceAdj[r1]) {
      if (dist[v] === 2) connect(r1, v);
    }
  }

  // Ring 2 -> Ring 3: Perfect matching along the alternating 12-cycle so all 6 limbs extend cleanly
  const usedR3 = new Set();
  for (const r2 of rings[2]) {
    const cand = faceAdj[r2].filter(v => dist[v] === 3 && !usedR3.has(v));
    if (cand.length > 0) {
      connect(r2, cand[0]);
      usedR3.add(cand[0]);
    }
  }

  const r4List = rings[4];
  const r5Antipode = rings[5][0];

  if (variant === 'B') {
    // Option B (Pelvis Fork): 1 leg steps into Ring 4 -> Ring 5 (Y-junction) -> forks into other 2 Ring-4 feet
    const pelvisBase = r4List[0];
    const legR3 = faceAdj[pelvisBase].find(v => dist[v] === 3);
    connect(legR3, pelvisBase);
    connect(pelvisBase, r5Antipode);
    connect(r5Antipode, r4List[1]);
    connect(r5Antipode, r4List[2]);
  } else {
    // Option A (Arms + Tail): 3 limbs step into all 3 Ring-4 faces, and 1 extends to Ring-5 tail
    for (const r4 of r4List) {
      const parentR3 = faceAdj[r4].find(v => dist[v] === 3);
      connect(parentR3, r4);
    }
    connect(r4List[0], r5Antipode);
  }

  const solvedMasks = new Uint8Array(N);
  for (let f = 0; f < N; f++) {
    let m = 0;
    const fe = faceEdges[f];
    for (let k = 0; k < fe.length; k++) {
      if (treeEdges[fe[k]]) m |= (1 << k);
    }
    solvedMasks[f] = m;
  }
  return { solvedMasks, rootFace: chest };
}

function loadCritterPreset(variant) {
  elMesh.value = 'ico_20';
  elTitle.value = variant === 'B' ? 'Ico Critter B (Pelvis Fork)' : 'Ico Critter A (Arms + Tail)';
  const { solvedMasks, rootFace } = buildIcoCritterMasks(variant);
  engine.loadCustomTree({
    meshId: 'ico_20',
    solvedMasks,
    rootFace,
    scramble: false, // Show the critter silhouette immediately; click Play in Runtime to scramble & play
    seedLabel: `critter_${variant.toLowerCase()}`
  });
  showToast(`Loaded ${elTitle.value} — inspect uniqueness in Solver panel`);
}

document.getElementById('btn-ed-critter-a').addEventListener('click', () => loadCritterPreset('A'));
document.getElementById('btn-ed-critter-b').addEventListener('click', () => loadCritterPreset('B'));

function buildPentakis3CrittersMasks() {
  const topo = buildTopologyByPreset('pentakis_60');
  const { N, M, vertices, faces, faceEdges, edgeFaces, hexVertices } = topo;

  // Compute normalized centroid for each of the 60 triangular faces
  const cents = [];
  for (let f = 0; f < N; f++) {
    const fv = faces[f];
    cents.push(
      new THREE.Vector3().add(vertices[fv[0]]).add(vertices[fv[1]]).add(vertices[fv[2]]).normalize()
    );
  }

  // Exact 3-fold rotational symmetry around any degree-6 dodecahedron vertex
  const axis = vertices[hexVertices[0]].clone().normalize();
  const rotQ = new THREE.Quaternion().setFromAxisAngle(axis, (2 * Math.PI) / 3);
  const rot120 = new Int32Array(N);
  const tmp = new THREE.Vector3();
  for (let f = 0; f < N; f++) {
    tmp.copy(cents[f]).applyQuaternion(rotQ);
    let best = 0, bestDot = -2;
    for (let g = 0; g < N; g++) {
      const d = tmp.dot(cents[g]);
      if (d > bestDot) { bestDot = d; best = g; }
    }
    rot120[f] = best;
  }

  // Faces 5*p..5*p+4 belong to pentagon p (p = 0..11)
  const pentCents = [];
  const rotPent = new Int32Array(12);
  for (let p = 0; p < 12; p++) {
    const c = new THREE.Vector3();
    for (let k = 0; k < 5; k++) c.add(cents[p * 5 + k]);
    pentCents.push(c.normalize());
    rotPent[p] = Math.floor(rot120[p * 5] / 5);
  }

  // Build pentagon adjacency & bridge-edge lookup
  const pentAdj = Array.from({ length: 12 }, () => new Set());
  const pentBridge = new Map(); // "pA_pB" -> edgeId
  for (let e = 0; e < M; e++) {
    const [fA, fB] = edgeFaces[e];
    const pA = Math.floor(fA / 5);
    const pB = Math.floor(fB / 5);
    if (pA !== pB) {
      pentAdj[pA].add(pB);
      pentAdj[pB].add(pA);
      pentBridge.set(`${pA}_${pB}`, e);
      pentBridge.set(`${pB}_${pA}`, e);
    }
  }

  // Partition the 12 pentagons into 4 rings of 3 around the 3-fold axis:
  // Ring 0 (North Cap), Ring 1 (North Belt), Ring 2 (South Belt), Ring 3 (South Cap)
  const sortedP = Array.from({ length: 12 }, (_, p) => p)
    .sort((a, b) => pentCents[b].dot(axis) - pentCents[a].dot(axis));
  const capNSet = new Set(sortedP.slice(0, 3));
  const capSSet = new Set(sortedP.slice(9, 12));

  const beltNSet = new Set();
  const beltSSet = new Set();
  for (let p = 0; p < 12; p++) {
    if (capNSet.has(p) || capSSet.has(p)) continue;
    let adjN = 0;
    for (const nb of pentAdj[p]) if (capNSet.has(nb)) adjN++;
    if (adjN === 2) beltNSet.add(p);
    else beltSSet.add(p);
  }

  // Pick 1 connected 4-pentagon sector: Head(capN0) - Chest(beltN0) - Torso(beltS0) - Legs(capS0)
  const capN0 = sortedP[0];
  const beltN0 = [...pentAdj[capN0]].find(p => beltNSet.has(p));
  const beltS0 = [...pentAdj[capN0]].find(p => beltSSet.has(p) && pentAdj[beltN0].has(p));
  const capS0 = [...pentAdj[beltS0]].find(p => capSSet.has(p));

  const sec0Pents = [capN0, beltN0, beltS0, capS0];
  const sec1Pents = new Set(sec0Pents.map(p => rotPent[p]));

  const treeEdges = new Uint8Array(M);
  const edgeLookup = (u, v) => {
    for (const e of faceEdges[u]) {
      const other = edgeFaces[e][0] === u ? edgeFaces[e][1] : edgeFaces[e][0];
      if (other === v) return e;
    }
    return -1;
  };

  // Helper: turn pentagon p's 5-cycle into a spanning tree by cutting 1 internal edge
  const addPentInternal = (p, cutLocalA) => {
    for (let k = 0; k < 5; k++) {
      if (k === cutLocalA) continue;
      const e = edgeLookup(p * 5 + k, p * 5 + ((k + 1) % 5));
      if (e !== -1) treeEdges[e] = 1;
    }
  };

  // Connect the 3 inter-pentagon spine bridges inside Critter 0
  const eHeadChest = pentBridge.get(`${capN0}_${beltN0}`);
  const eChestTorso = pentBridge.get(`${beltN0}_${beltS0}`);
  const eTorsoLegs = pentBridge.get(`${beltS0}_${capS0}`);
  treeEdges[eHeadChest] = 1;
  treeEdges[eChestTorso] = 1;
  treeEdges[eTorsoLegs] = 1;

  const localInPent = (edgeId, p) => {
    const [fA, fB] = edgeFaces[edgeId];
    return (Math.floor(fA / 5) === p ? fA : fB) % 5;
  };

  // Head (capN0) & Pelvis (capS0): cut opposite the bridge so entry triangle is a Y-junction -> 2 symmetric limbs!
  addPentInternal(capN0, (localInPent(eHeadChest, capN0) + 2) % 5);
  addPentInternal(capS0, (localInPent(eTorsoLegs, capS0) + 2) % 5);
  // Chest (beltN0) & Torso (beltS0): cut away from spine bridges so arms extend toward neighbor sectors
  addPentInternal(beltN0, (localInPent(eHeadChest, beltN0) + 2) % 5);
  addPentInternal(beltS0, (localInPent(eTorsoLegs, beltS0) + 2) % 5);

  // Replicate Critter 0's 19 edges by +120 deg and +240 deg to build Critter 1 and Critter 2 (57 edges)
  const critter0Edges = [];
  for (let e = 0; e < M; e++) if (treeEdges[e]) critter0Edges.push(e);

  for (const e of critter0Edges) {
    const [u, v] = edgeFaces[e];
    const u1 = rot120[u], v1 = rot120[v];
    const u2 = rot120[u1], v2 = rot120[v1];
    treeEdges[edgeLookup(u1, v1)] = 1;
    treeEdges[edgeLookup(u2, v2)] = 1;
  }

  // Find a handshake edge connecting an arm tip of Critter 0 (in beltN0/beltS0) to Critter 1
  const deg0 = new Uint8Array(N);
  for (let e = 0; e < M; e++) {
    if (!treeEdges[e]) continue;
    deg0[edgeFaces[e][0]]++;
    deg0[edgeFaces[e][1]]++;
  }

  let handshakeEdge = -1;
  let bestScore = Infinity;
  for (let e = 0; e < M; e++) {
    if (treeEdges[e]) continue;
    const [fA, fB] = edgeFaces[e];
    const pA = Math.floor(fA / 5);
    const pB = Math.floor(fB / 5);
    const aIn0 = (pA === beltN0 || pA === beltS0);
    const bIn0 = (pB === beltN0 || pB === beltS0);
    if ((aIn0 && sec1Pents.has(pB)) || (bIn0 && sec1Pents.has(pA))) {
      const score = deg0[fA] + deg0[fB]; // prefer connecting two degree-1 hand tips!
      if (score < bestScore) {
        bestScore = score;
        handshakeEdge = e;
      }
    }
  }

  // Add 2 handshakes (Critter 0 <-> Critter 1, Critter 1 <-> Critter 2); leave 3rd open for 2 loose hands!
  if (handshakeEdge !== -1) {
    treeEdges[handshakeEdge] = 1;
    const [hu, hv] = edgeFaces[handshakeEdge];
    treeEdges[edgeLookup(rot120[hu], rot120[hv])] = 1;
  }

  const solvedMasks = new Uint8Array(N);
  for (let f = 0; f < N; f++) {
    let m = 0;
    for (let k = 0; k < faceEdges[f].length; k++) {
      if (treeEdges[faceEdges[f][k]]) m |= (1 << k);
    }
    solvedMasks[f] = m;
  }

  // Place server crystal on the middle critter's chest (Critter 1)
  const rootFace = rot120[beltN0 * 5 + localInPent(eHeadChest, beltN0)];
  return { solvedMasks, rootFace };
}

document.getElementById('btn-ed-critter-3').addEventListener('click', () => {
  elMesh.value = 'pentakis_60';
  elTitle.value = '3 Critters Holding Hands (60)';
  const { solvedMasks, rootFace } = buildPentakis3CrittersMasks();
  engine.loadCustomTree({
    meshId: 'pentakis_60',
    solvedMasks,
    rootFace,
    scramble: false,
    seedLabel: '3_critters_60'
  });
  showToast('Loaded 3-Critter Handshake on Pentakis Dodecahedron (60)');
});

document.getElementById('btn-ed-import').addEventListener('click', () => {
  try {
    const spec = JSON.parse(elJson.value);
    const meshId = spec.meshId || elMesh.value;
    elMesh.value = meshId;
    if (spec.title) elTitle.value = spec.title;
    if (spec.theme) {
      engine.applyTheme(spec.theme);
      syncThemeDialogInputs();
    }
    if (Array.isArray(spec.solvedMasks)) {
      engine.loadCustomTree({
        meshId,
        solvedMasks: spec.solvedMasks,
        rootFace: spec.rootFace ?? 0,
        scramble: false,
        seedLabel: spec.seed || 'imported_masks'
      });
      showToast('Imported custom solvedMasks');
    } else if (Array.isArray(spec.edges)) {
      const topo = buildTopologyByPreset(meshId);
      const treeEdges = new Uint8Array(topo.M);
      for (const [u, v] of spec.edges) {
        for (const e of topo.faceEdges[u]) {
          const other = topo.edgeFaces[e][0] === u ? topo.edgeFaces[e][1] : topo.edgeFaces[e][0];
          if (other === v) treeEdges[e] = 1;
        }
      }
      const masks = new Uint8Array(topo.N);
      for (let f = 0; f < topo.N; f++) {
        let m = 0;
        for (let k = 0; k < topo.faceEdges[f].length; k++) {
          if (treeEdges[topo.faceEdges[f][k]]) m |= (1 << k);
        }
        masks[f] = m;
      }
      engine.loadCustomTree({
        meshId,
        solvedMasks: masks,
        rootFace: spec.rootFace ?? 0,
        scramble: false,
        seedLabel: spec.seed || 'imported_edges'
      });
      showToast('Imported custom edge list');
    } else if (spec.seed) {
      engine.loadLevel({ meshId, targetTier: 'Any', seed: spec.seed });
      showToast(`Loaded seed ${spec.seed}`);
    } else {
      showToast('JSON must contain solvedMasks, edges, or seed');
    }
  } catch (err) {
    showToast(`Invalid JSON: ${err.message}`);
  }
});

elTitle.addEventListener('input', refreshSpecJson);
elMesh.addEventListener('change', () => {
  engine.loadLevel({ meshId: elMesh.value, targetTier: elTier.value, seed: null });
});
elTier.addEventListener('change', () => {
  engine.loadLevel({ meshId: elMesh.value, targetTier: elTier.value, seed: null });
});
document.getElementById('btn-ed-gen').addEventListener('click', () => {
  engine.loadLevel({ meshId: elMesh.value, targetTier: elTier.value, seed: null });
});
document.getElementById('btn-ed-apply-seed').addEventListener('click', () => {
  engine.loadLevel({ meshId: elMesh.value, targetTier: 'Any', seed: elSeed.value.trim() || null });
});
document.getElementById('btn-ed-reveal').addEventListener('click', () => engine.revealSolution());
document.getElementById('btn-ed-find').addEventListener('click', () => engine.findNearestUnpowered());

document.getElementById('btn-ed-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(elJson.value);
    showToast('Level JSON copied to clipboard');
  } catch (_) {
    elJson.select();
    document.execCommand('copy');
    showToast('Level JSON copied');
  }
});

document.getElementById('btn-ed-download').addEventListener('click', () => {
  const spec = engine.getLevelSpec(elTitle.value.trim());
  if (!spec) return;
  const blob = new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${spec.meshId}_${spec.seed}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

document.getElementById('btn-ed-play').addEventListener('click', () => {
  const spec = engine.getLevelSpec(elTitle.value.trim());
  if (!spec) return;
  const qs = new URLSearchParams({ mesh: spec.meshId, seed: spec.seed });
  if (elTitle.value.trim()) qs.set('title', elTitle.value.trim());
  if (spec.solvedMasks) {
    qs.set('masks', spec.solvedMasks.join(','));
    qs.set('root', String(spec.rootFace ?? 0));
  }
  if (spec.theme) qs.set('theme', JSON.stringify(spec.theme));
  window.open(`./index.html?${qs.toString()}`, '_blank');
});

window.addEventListener('load', () => {
  engine.loadLevel({ meshId: elMesh.value, targetTier: elTier.value, seed: null });
});

const aiChat = mountAiChat({
  startMinimized: false,
  getLevelId: () => (engine.activeLevelSpec && engine.activeLevelSpec.id) || elTitle.value.trim() || engine.currentMeshId
});

connectLivePreview((spec) => {
  if (spec.title) elTitle.value = spec.title;
  if (spec.board && spec.board.meshId) elMesh.value = spec.board.meshId;
  loadResolvedLevel(engine, spec, null);
  syncThemeDialogInputs();
  aiChat.setLevelId(spec.id || engine.currentMeshId);
  showToast(`AI Live Preview: ${spec.title || spec.id}`);
});

elMesh.addEventListener('change', () => aiChat.setLevelId(elMesh.value));

const meshEditor = mountMeshEditor({
  engine,
  onToast: showToast,
  onMeshApplied: (spec) => {
    if (!Array.from(elMesh.options).some(o => o.value === spec.id)) {
      const opt = document.createElement('option');
      opt.value = spec.id;
      opt.textContent = `Custom: ${spec.title || spec.id}`;
      elMesh.appendChild(opt);
    }
    elMesh.value = spec.id;
    elTitle.value = spec.title || spec.id;
  }
});
const btnMeshEd = document.getElementById('btn-ed-mesh-editor');
if (btnMeshEd) btnMeshEd.addEventListener('click', () => meshEditor.toggle());


function syncCustomMeshesDropdown(meshList) {
  let group = document.getElementById('ed-mesh-custom-group');
  if (!group) {
    group = document.createElement('optgroup');
    group.id = 'ed-mesh-custom-group';
    group.label = 'Custom Library';
    elMesh.appendChild(group);
  }
  const prevVal = elMesh.value;
  group.innerHTML = '';
  for (const m of meshList) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = `${m.title || m.id} (${m.id})`;
    group.appendChild(opt);
  }
  if (Array.from(elMesh.options).some(o => o.value === prevVal)) {
    elMesh.value = prevVal;
  }
}

const meshesMenu = mountMeshesMenu({
  engine,
  meshEditor: typeof meshEditor !== 'undefined' ? meshEditor : null,
  onToast: showToast,
  onLibraryChanged: syncCustomMeshesDropdown,
  onSelectMesh: (spec) => {
    if (Array.from(elMesh.options).some(o => o.value === spec.id)) {
      elMesh.value = spec.id;
    }
    elTitle.value = spec.title || spec.id;
  }
});

const btnMeshesMenu = document.getElementById('btn-ed-meshes-menu');
if (btnMeshesMenu) btnMeshesMenu.addEventListener('click', () => meshesMenu.toggle());

// Ensure selecting a custom mesh from the main dropdown retrieves it if not yet cached
elMesh.addEventListener('change', async () => {
  const val = elMesh.value;
  const opt = elMesh.selectedOptions[0];
  if (opt && opt.parentElement && opt.parentElement.id === 'ed-mesh-custom-group') {
    try {
      await meshesMenu.retrieveMeshById(val);
      engine.loadLevel({ meshId: val, targetTier: elTier.value, seed: null });
    } catch (_) {}
  }
}, true);
