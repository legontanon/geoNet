// Modular registries for Net3 LevelFactory:
//   - STARTPOINT_MARKERS (built-in 3D marker meshes; custom /api/meshes IDs also work)
//   - TREE_GENERATORS    (spanning-tree generators taking gameField topo + params)
//   - VERIFIERS          (field-map & puzzle-uniqueness verifiers)
//   - RUNTIMES           (runtime profiles & their parameters)

import {
  generateUniquePuzzle,
  generatePuzzleForTier,
  runSolver,
  scoreDifficulty,
  evaluateNetwork
} from './solver.js';

export const STARTPOINT_MARKERS = {
  octahedron:   { id: 'octahedron',   label: 'Server Crystal (Octahedron)' },
  crystal_tall: { id: 'crystal_tall', label: 'Tall Spire Crystal' },
  sphere:       { id: 'sphere',       label: 'Energy Orb (Sphere)' },
  cube:         { id: 'cube',         label: 'Core Cube' },
  cone:         { id: 'cone',         label: 'Beacon Cone' }
};

// ---------------------------------------------------------------------------
// 1. TREE GENERATORS
// ---------------------------------------------------------------------------
function buildIcoCritterMasksOnTopo(topo, variant = 'A') {
  const { N, M, faceEdges, edgeFaces, faceAdj } = topo;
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
  const maxD = Math.max(0, ...dist);
  const rings = Array.from({ length: maxD + 1 }, () => []);
  for (let f = 0; f < N; f++) if (dist[f] >= 0) rings[dist[f]].push(f);

  const treeEdges = new Uint8Array(M);
  const connect = (u, v) => {
    for (const e of faceEdges[u]) {
      const other = edgeFaces[e][0] === u ? edgeFaces[e][1] : edgeFaces[e][0];
      if (other === v) { treeEdges[e] = 1; return true; }
    }
    return false;
  };

  if (N !== 20 || rings.length < 6) {
    // Fallback to standard generator if applied to non-ico_20 field
    return generateUniquePuzzle(topo);
  }

  const chest = rings[0][0];
  for (const r1 of rings[1]) connect(chest, r1);
  for (const r1 of rings[1]) {
    for (const v of faceAdj[r1]) if (dist[v] === 2) connect(r1, v);
  }
  const usedR3 = new Set();
  for (const r2 of rings[2]) {
    const cand = faceAdj[r2].filter(v => dist[v] === 3 && !usedR3.has(v));
    if (cand.length > 0) { connect(r2, cand[0]); usedR3.add(cand[0]); }
  }
  const r4List = rings[4];
  const r5Antipode = rings[5][0];
  if (variant === 'B') {
    const pelvisBase = r4List[0];
    const legR3 = faceAdj[pelvisBase].find(v => dist[v] === 3);
    connect(legR3, pelvisBase);
    connect(pelvisBase, r5Antipode);
    connect(r5Antipode, r4List[1]);
    connect(r5Antipode, r4List[2]);
  } else {
    for (const r4 of r4List) {
      const parentR3 = faceAdj[r4].find(v => dist[v] === 3);
      connect(parentR3, r4);
    }
    connect(r4List[0], r5Antipode);
  }

  const solvedMasks = new Uint32Array(N);
  for (let f = 0; f < N; f++) {
    let m = 0;
    const fe = faceEdges[f];
    for (let k = 0; k < fe.length; k++) if (treeEdges[fe[k]]) m |= (1 << k);
    solvedMasks[f] = m;
  }
  const currentMasks = new Uint32Array(solvedMasks);
  return {
    seed: `critter_${variant.toLowerCase()}`,
    genMs: 1,
    solvedMasks,
    currentMasks,
    rootFace: chest,
    mutations: 0
  };
}

export const TREE_GENERATORS = {
  biased_growing_tree: {
    id: 'biased_growing_tree',
    label: 'Biased Growing Tree (Standard)',
    description: 'DFS-biased spanning tree with degree-2 penalty, cycle-swap mutation hill-climb, and optional tier targeting.',
    paramSchema: [
      { key: 'targetTier', label: 'Target Tier', type: 'select', options: ['Any', 'Easy', 'Medium', 'Hard', 'Brutal'], default: 'Any' },
      { key: 'seed', label: 'Seed (blank = random)', type: 'text', default: '' },
      { key: 'dfsBias', label: 'DFS Bias', type: 'number', min: 0, max: 1, step: 0.05, default: 0.80 },
      { key: 'deg2Penalty', label: 'Deg-2 Penalty', type: 'number', min: 0, max: 1, step: 0.05, default: 0.70 },
      { key: 'maxIter', label: 'Max Mutations', type: 'number', min: 0, max: 500, step: 10, default: 150 },
      { key: 'scrambleAwayProb', label: 'Scramble Prob', type: 'number', min: 0, max: 1, step: 0.05, default: 0.85 }
    ],
    run(topo, params = {}) {
      const seed = (params.seed && String(params.seed).trim()) ? String(params.seed).trim() : null;
      const tier = params.targetTier || 'Any';
      if (tier !== 'Any' && !seed) {
        const res = generatePuzzleForTier(topo, tier, null);
        return { ...res.puzzle, matchedTier: res.matched, attempts: res.attempts };
      }
      return generateUniquePuzzle(topo, {
        seed,
        dfsBias: Number.isFinite(Number(params.dfsBias)) ? Number(params.dfsBias) : 0.80,
        deg2Penalty: Number.isFinite(Number(params.deg2Penalty)) ? Number(params.deg2Penalty) : 0.70,
        maxIter: Number.isFinite(Number(params.maxIter)) ? Number(params.maxIter) : 150,
        mutateWorseProb: Number.isFinite(Number(params.mutateWorseProb)) ? Number(params.mutateWorseProb) : 0.10,
        scrambleAwayProb: Number.isFinite(Number(params.scrambleAwayProb)) ? Number(params.scrambleAwayProb) : 0.85
      });
    }
  },

  corridor_dfs_tree: {
    id: 'corridor_dfs_tree',
    label: 'Long Corridor DFS Tree',
    description: 'High DFS bias (0.97) producing long winding paths with minimal branching.',
    paramSchema: [
      { key: 'seed', label: 'Seed (blank = random)', type: 'text', default: '' },
      { key: 'maxIter', label: 'Max Mutations', type: 'number', min: 0, max: 400, step: 10, default: 180 },
      { key: 'scrambleAwayProb', label: 'Scramble Prob', type: 'number', min: 0, max: 1, step: 0.05, default: 0.90 }
    ],
    run(topo, params = {}) {
      const seed = (params.seed && String(params.seed).trim()) ? String(params.seed).trim() : null;
      return generateUniquePuzzle(topo, {
        seed,
        dfsBias: 0.97,
        deg2Penalty: 0.88,
        maxIter: Number.isFinite(Number(params.maxIter)) ? Number(params.maxIter) : 180,
        scrambleAwayProb: Number.isFinite(Number(params.scrambleAwayProb)) ? Number(params.scrambleAwayProb) : 0.90
      });
    }
  },

  starburst_bfs_tree: {
    id: 'starburst_bfs_tree',
    label: 'Starburst BFS Tree',
    description: 'Low DFS bias (0.12) producing radial, heavily branched trees.',
    paramSchema: [
      { key: 'seed', label: 'Seed (blank = random)', type: 'text', default: '' },
      { key: 'maxIter', label: 'Max Mutations', type: 'number', min: 0, max: 400, step: 10, default: 150 },
      { key: 'scrambleAwayProb', label: 'Scramble Prob', type: 'number', min: 0, max: 1, step: 0.05, default: 0.85 }
    ],
    run(topo, params = {}) {
      const seed = (params.seed && String(params.seed).trim()) ? String(params.seed).trim() : null;
      return generateUniquePuzzle(topo, {
        seed,
        dfsBias: 0.12,
        deg2Penalty: 0.25,
        maxIter: Number.isFinite(Number(params.maxIter)) ? Number(params.maxIter) : 150,
        scrambleAwayProb: Number.isFinite(Number(params.scrambleAwayProb)) ? Number(params.scrambleAwayProb) : 0.85
      });
    }
  },

  critter_ico_a: {
    id: 'critter_ico_a',
    label: 'Handcrafted Critter A (ico_20)',
    description: 'Symmetric 20-face critter spanning tree (Arms + Tail) on Icosahedron.',
    paramSchema: [],
    run(topo) {
      return buildIcoCritterMasksOnTopo(topo, 'A');
    }
  },

  critter_ico_b: {
    id: 'critter_ico_b',
    label: 'Handcrafted Critter B (ico_20)',
    description: 'Symmetric 20-face critter spanning tree (Pelvis Fork) on Icosahedron.',
    paramSchema: [],
    run(topo) {
      return buildIcoCritterMasksOnTopo(topo, 'B');
    }
  }
};

// ---------------------------------------------------------------------------
// 2. VERIFIERS
// ---------------------------------------------------------------------------
export const VERIFIERS = {
  dsu_uniqueness_1ply: {
    id: 'dsu_uniqueness_1ply',
    label: 'DSU Constraint + 1-Ply Lookahead',
    description: 'Verifies spanning-tree validity (connected, loop-free) and logical uniqueness with 1-ply contradiction lookahead.',
    paramSchema: [
      { key: 'useLookahead', label: 'Enable 1-Ply Lookahead', type: 'checkbox', default: true },
      { key: 'requireUnique', label: 'Require Unique Solution', type: 'checkbox', default: true },
      { key: 'requireConnected', label: 'Require Connected Field', type: 'checkbox', default: true },
      { key: 'allowLoops', label: 'Allow Closed Loops', type: 'checkbox', default: false }
    ],
    verify(topo, solvedMasks, rootFace, params = {}) {
      const useLookahead = params.useLookahead !== false;
      const requireUnique = params.requireUnique !== false;
      const requireConnected = params.requireConnected !== false;
      const allowLoops = Boolean(params.allowLoops);

      const net = evaluateNetwork(topo, solvedMasks, rootFace);
      const connected = net.poweredCount === topo.N;
      const loopFree = net.loopEdgeCount === 0;
      const solver = runSolver(topo, solvedMasks, useLookahead);
      const difficulty = scoreDifficulty(topo.N, topo.M, solver);

      const issues = [];
      if (requireConnected && !connected) issues.push(`Disconnected field (${net.poweredCount}/${topo.N} reachable)`);
      if (!allowLoops && !loopFree) issues.push(`Contains ${net.loopEdgeCount} loop edge(s)`);
      if (requireUnique && !solver.isUnique) issues.push(`Ambiguous (${solver.unknownRemaining} unknown edge(s))`);

      return {
        ok: issues.length === 0,
        connected,
        loopFree,
        loopEdgeCount: net.loopEdgeCount,
        poweredCount: net.poweredCount,
        totalFaces: topo.N,
        isUnique: solver.isUnique,
        unknownRemaining: solver.unknownRemaining,
        solver,
        difficulty,
        issues
      };
    }
  },

  dsu_propagation_only: {
    id: 'dsu_propagation_only',
    label: 'DSU Pure Propagation (No Guessing)',
    description: 'Strict human-friendly check: verifies the puzzle is uniquely solvable without any lookahead speculation.',
    paramSchema: [
      { key: 'requireUnique', label: 'Require 0 Unknowns', type: 'checkbox', default: true }
    ],
    verify(topo, solvedMasks, rootFace, params = {}) {
      return VERIFIERS.dsu_uniqueness_1ply.verify(topo, solvedMasks, rootFace, {
        useLookahead: false,
        requireUnique: params.requireUnique !== false,
        requireConnected: true,
        allowLoops: false
      });
    }
  },

  spanning_tree_only: {
    id: 'spanning_tree_only',
    label: 'Spanning Tree Topology Only',
    description: 'Checks that the field map is connected and loop-free without enforcing logical uniqueness.',
    paramSchema: [],
    verify(topo, solvedMasks, rootFace) {
      return VERIFIERS.dsu_uniqueness_1ply.verify(topo, solvedMasks, rootFace, {
        useLookahead: true,
        requireUnique: false,
        requireConnected: true,
        allowLoops: false
      });
    }
  }
};

// ---------------------------------------------------------------------------
// 3. RUNTIMES
// ---------------------------------------------------------------------------
export const RUNTIMES = {
  net3_standard_runtime: {
    id: 'net3_standard_runtime',
    label: 'Net3 Standard Runtime',
    description: 'Standard 3D Net3 runtime with Theme, Shakeup, Dive/End Animations, and Telemetry Logger.',
    paramSchema: [
      { key: 'theme', label: 'Theme', type: 'object_ref', kind: 'themes', default: 'cyber_slate' },
      { key: 'shakeup', label: 'Shakeup', type: 'object_ref', kind: 'shakeups', default: 'standard_full' },
      { key: 'diveAnim', label: 'Dive Anim', type: 'object_ref', kind: 'dive_anims', default: 'dramatic_dive' },
      { key: 'endAnim', label: 'End Anim', type: 'object_ref', kind: 'end_anims', default: 'power_wave_spin' },
      { key: 'logger', label: 'Logger', type: 'object_ref', kind: 'loggers', default: 'campaign_full' }
    ]
  },

  net3_zen_runtime: {
    id: 'net3_zen_runtime',
    label: 'Net3 Zen / Instant Runtime',
    description: 'Instant entry with silent telemetry for distraction-free playtesting.',
    paramSchema: [
      { key: 'theme', label: 'Theme', type: 'object_ref', kind: 'themes', default: 'cyber_slate' },
      { key: 'shakeup', label: 'Shakeup', type: 'object_ref', kind: 'shakeups', default: 'gentle_intro' },
      { key: 'diveAnim', label: 'Dive Anim', type: 'object_ref', kind: 'dive_anims', default: 'instant' },
      { key: 'endAnim', label: 'End Anim', type: 'object_ref', kind: 'end_anims', default: 'celebrate_orbit' },
      { key: 'logger', label: 'Logger', type: 'object_ref', kind: 'loggers', default: 'silent' }
    ]
  }
};

export function getDefaultParams(entry) {
  const out = {};
  if (!entry || !Array.isArray(entry.paramSchema)) return out;
  for (const field of entry.paramSchema) {
    out[field.key] = field.default;
  }
  return out;
}
