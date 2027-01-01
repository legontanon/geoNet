// Deterministic Mulberry32 PRNG, mixed-polygon biased spanning tree generator,
// rotational-mask DSU uniqueness solver (supports triangles, straight/bend quads, etc.), and evaluator.

export function mulberry32(seedInt) {
  let a = seedInt >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function parseSeed(seedInput) {
  if (typeof seedInput === 'number' && Number.isFinite(seedInput)) {
    return seedInput >>> 0;
  }
  if (typeof seedInput === 'string' && seedInput.trim().length > 0) {
    const s = seedInput.trim();
    if (/^0x[0-9a-fA-F]+$/.test(s)) return parseInt(s, 16) >>> 0;
    if (/^\d+$/.test(s)) return parseInt(s, 10) >>> 0;
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  return (Math.random() * 0x100000000) >>> 0;
}

export function formatSeed(seedInt) {
  return '0x' + (seedInt >>> 0).toString(16).padStart(8, '0');
}

export function popcount(mask) {
  let c = 0;
  let m = mask;
  while (m) {
    m &= m - 1;
    c++;
  }
  return c;
}

// Connection masks hold one bit per cell side, stored in Uint32Array.
export const MASK_MAX_SIDES = 32;

export function fullMask(sides) {
  return sides >= 32 ? 0xFFFFFFFF : ((1 << sides) - 1) >>> 0;
}

export function rotateMaskCCW(mask, sides = 3) {
  return (((mask << 1) | (mask >>> (sides - 1))) & fullMask(sides)) >>> 0;
}

export function rotateMaskCW(mask, sides = 3) {
  return (((mask >>> 1) | (mask << (sides - 1))) & fullMask(sides)) >>> 0;
}

export function getRotationalMasks(mask, sides) {
  const list = [];
  let cur = mask;
  for (let i = 0; i < sides; i++) {
    if (!list.includes(cur)) list.push(cur);
    cur = rotateMaskCCW(cur, sides);
  }
  return list;
}

export function generateBiasedTree(topo, dfsBias = 0.8, deg2Penalty = 0.7, rng = Math.random) {
  const { N, M, faceSides, faceEdges, edgeFaces } = topo;
  const visited = new Uint8Array(N);
  const deg = new Uint8Array(N);
  const treeEdges = new Uint8Array(M);
  const frontier = [];

  const root = Math.floor(rng() * N);
  visited[root] = 1;
  frontier.push(root);

  while (frontier.length > 0) {
    const idx = rng() < dfsBias
      ? frontier.length - 1
      : Math.floor(rng() * frontier.length);
    const u = frontier[idx];

    const candEdges = [];
    const fe = faceEdges[u];
    for (let k = 0; k < fe.length; k++) {
      const e = fe[k];
      const v = edgeFaces[e][0] === u ? edgeFaces[e][1] : edgeFaces[e][0];
      if (v !== -1 && !visited[v]) candEdges.push({ e, v });
    }

    if (candEdges.length === 0) {
      frontier.splice(idx, 1);
      continue;
    }

    // Penalize creating invariant full-degree hubs (deg 3 on tris, deg 4 on quads)
    if (deg[u] >= faceSides[u] - 1 && frontier.length > 1 && rng() < deg2Penalty) {
      continue;
    }

    const pick = candEdges[Math.floor(rng() * candEdges.length)];
    visited[pick.v] = 1;
    deg[u]++;
    deg[pick.v]++;
    treeEdges[pick.e] = 1;
    frontier.push(pick.v);
  }

  return { treeEdges, deg };
}

function createSolverState(topo) {
  const { N, M } = topo;
  const parent = new Int32Array(N);
  const compSize = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    parent[i] = i;
    compSize[i] = 1;
  }
  return {
    edgeState: new Int8Array(M).fill(-1),
    parent,
    compSize,
    unknownCount: M,
    contradiction: false
  };
}

function cloneSolverState(s) {
  return {
    edgeState: new Int8Array(s.edgeState),
    parent: new Int32Array(s.parent),
    compSize: new Int32Array(s.compSize),
    unknownCount: s.unknownCount,
    contradiction: s.contradiction
  };
}

function dsuFind(parent, x) {
  while (parent[x] !== x) {
    parent[x] = parent[parent[x]];
    x = parent[x];
  }
  return x;
}

function setSolverEdge(topo, s, e, val) {
  const cur = s.edgeState[e];
  if (cur === val) return false;
  if (cur !== -1) {
    s.contradiction = true;
    return false;
  }
  const [u, v] = topo.edgeFaces[e];
  if (v === -1) {
    if (val === 1) {
      s.contradiction = true;
      return false;
    }
    s.edgeState[e] = 0;
    s.unknownCount--;
    return true;
  }

  if (val === 1) {
    const ru = dsuFind(s.parent, u);
    const rv = dsuFind(s.parent, v);
    if (ru === rv) {
      s.contradiction = true;
      return false;
    }
    if (s.compSize[ru] < s.compSize[rv]) {
      s.parent[ru] = rv;
      s.compSize[rv] += s.compSize[ru];
    } else {
      s.parent[rv] = ru;
      s.compSize[ru] += s.compSize[rv];
    }
  }
  s.edgeState[e] = val;
  s.unknownCount--;
  return true;
}

function propagateSolver(topo, allowedMasks, s) {
  const { N, M, faceEdges, edgeFaces } = topo;
  const compOutCount = new Int32Array(N);
  const compOutEdge = new Int32Array(N);
  let passes = 0;

  while (!s.contradiction) {
    let changed = false;

    // Rule 1: Exact Rotational-Mask Filtering (handles tris, straight vs bend quads, T-junctions, crosses)
    for (let f = 0; f < N; f++) {
      const fe = faceEdges[f];
      const sides = fe.length;
      let onMask = 0;
      let offMask = 0;
      let hasUnknown = false;

      for (let k = 0; k < sides; k++) {
        const st = s.edgeState[fe[k]];
        if (st === 1) onMask |= (1 << k);
        else if (st === 0) offMask |= (1 << k);
        else hasUnknown = true;
      }

      const allowed = allowedMasks[f];
      let mustOn = fullMask(sides);
      let mayOn = 0;
      let compatCount = 0;

      for (let i = 0; i < allowed.length; i++) {
        const m = allowed[i];
        if ((m & onMask) === onMask && (m & offMask) === 0) {
          compatCount++;
          mustOn &= m;
          mayOn |= m;
        }
      }

      if (compatCount === 0) {
        s.contradiction = true;
        return passes;
      }

      if (hasUnknown) {
        for (let k = 0; k < sides; k++) {
          const e = fe[k];
          if (s.edgeState[e] !== -1) continue;
          if ((mustOn >> k) & 1) {
            if (setSolverEdge(topo, s, e, 1)) changed = true;
            if (s.contradiction) return passes;
          } else if (!((mayOn >> k) & 1)) {
            if (setSolverEdge(topo, s, e, 0)) changed = true;
            if (s.contradiction) return passes;
          }
        }
      }
    }

    // Rule 2: Cycle Prevention (DSU) & Rule 3 Prep
    compOutCount.fill(0);
    for (let e = 0; e < M; e++) {
      if (s.edgeState[e] !== -1) continue;
      const [u, v] = edgeFaces[e];
      if (v === -1) {
        if (setSolverEdge(topo, s, e, 0)) changed = true;
        continue;
      }
      const ru = dsuFind(s.parent, u);
      const rv = dsuFind(s.parent, v);
      if (ru === rv) {
        if (setSolverEdge(topo, s, e, 0)) changed = true;
        if (s.contradiction) return passes;
      } else {
        compOutCount[ru]++;
        compOutEdge[ru] = e;
        compOutCount[rv]++;
        compOutEdge[rv] = e;
      }
    }

    // Rule 3: Component Bridge Rule
    for (let f = 0; f < N; f++) {
      if (s.parent[f] === f && s.compSize[f] < N) {
        const out = compOutCount[f];
        if (out === 0) {
          s.contradiction = true;
          return passes;
        }
        if (out === 1) {
          const e = compOutEdge[f];
          if (s.edgeState[e] === -1) {
            if (setSolverEdge(topo, s, e, 1)) changed = true;
            if (s.contradiction) return passes;
          }
        }
      }
    }

    if (changed) passes++;
    else break;
  }

  return passes;
}

export function runSolver(topo, targetMasks, useLookahead = true) {
  const { N, M, faceSides, edgeFaces } = topo;
  const s = createSolverState(topo);

  const allowedMasks = new Array(N);
  const deg = new Uint8Array(N);
  for (let f = 0; f < N; f++) {
    allowedMasks[f] = getRotationalMasks(targetMasks[f], faceSides[f]);
    deg[f] = popcount(targetMasks[f]);
  }

  // Initialization: open boundary edges & adjacent degree-1 endpoints
  for (let e = 0; e < M; e++) {
    const [u, v] = edgeFaces[e];
    if (v === -1 || (deg[u] === 1 && deg[v] === 1)) {
      setSolverEdge(topo, s, e, 0);
    }
  }

  let propPasses = propagateSolver(topo, allowedMasks, s);
  const noLookaheadUnknowns = s.unknownCount;
  let specPropPasses = 0;
  let lookaheadRounds = 0;
  let lookaheadChecks = 0;
  let lookaheadDeductions = 0;

  if (useLookahead && !s.contradiction && s.unknownCount > 0) {
    while (!s.contradiction && s.unknownCount > 0) {
      lookaheadRounds++;
      let deduced = false;

      for (let e = 0; e < M; e++) {
        if (s.edgeState[e] !== -1) continue;
        lookaheadChecks++;

        const tryOn = cloneSolverState(s);
        setSolverEdge(topo, tryOn, e, 1);
        specPropPasses += propagateSolver(topo, allowedMasks, tryOn);
        if (tryOn.contradiction) {
          setSolverEdge(topo, s, e, 0);
          propPasses += propagateSolver(topo, allowedMasks, s);
          lookaheadDeductions++;
          deduced = true;
          break;
        }

        const tryOff = cloneSolverState(s);
        setSolverEdge(topo, tryOff, e, 0);
        specPropPasses += propagateSolver(topo, allowedMasks, tryOff);
        if (tryOff.contradiction) {
          setSolverEdge(topo, s, e, 1);
          propPasses += propagateSolver(topo, allowedMasks, s);
          lookaheadDeductions++;
          deduced = true;
          break;
        }
      }

      if (!deduced) break;
    }
  }

  return {
    isUnique: !s.contradiction && s.unknownCount === 0,
    unknownRemaining: s.unknownCount,
    edgeState: s.edgeState,
    no_lookahead_unknowns: noLookaheadUnknowns,
    prop_passes: propPasses,
    spec_prop_passes: specPropPasses,
    lookahead_rounds: lookaheadRounds,
    lookahead_checks: lookaheadChecks,
    lookahead_deductions: lookaheadDeductions
  };
}

export function scoreDifficulty(faces, edges, solver) {
  const U = 25 * Math.min(1, solver.no_lookahead_unknowns / (0.50 * edges));
  const P = 35 * Math.min(1, solver.prop_passes / (4.5 * Math.sqrt(faces)));
  const L = 20 * Math.min(1, Math.log1p(solver.spec_prop_passes) / Math.log1p(5000))
          + 20 * Math.min(1, Math.log1p(solver.lookahead_checks) / Math.log1p(1500));
  const score = Math.round((U + P + L) * 10) / 10;
  const tier = score < 30 ? 'Easy' : score < 55 ? 'Medium' : score < 75 ? 'Hard' : 'Brutal';
  return { score, tier, components: { U: +U.toFixed(1), P: +P.toFixed(1), L: +L.toFixed(1) } };
}

function findTreePathEdges(topo, treeEdges, startFace, endFace) {
  const { N, faceEdges, edgeFaces } = topo;
  const prevFace = new Int32Array(N).fill(-1);
  const prevEdge = new Int32Array(N).fill(-1);
  const queue = [startFace];
  prevFace[startFace] = startFace;
  let head = 0;

  while (head < queue.length) {
    const u = queue[head++];
    if (u === endFace) break;
    const fe = faceEdges[u];
    for (let k = 0; k < fe.length; k++) {
      const e = fe[k];
      if (!treeEdges[e]) continue;
      const v = edgeFaces[e][0] === u ? edgeFaces[e][1] : edgeFaces[e][0];
      if (v !== -1 && prevFace[v] === -1) {
        prevFace[v] = u;
        prevEdge[v] = e;
        queue.push(v);
      }
    }
  }

  const path = [];
  let cur = endFace;
  while (cur !== startFace && prevEdge[cur] !== -1) {
    path.push(prevEdge[cur]);
    cur = prevFace[cur];
  }
  return path;
}

function computeMasksFromTree(topo, treeEdges) {
  const { N, faceEdges } = topo;
  const masks = new Uint32Array(N);
  for (let f = 0; f < N; f++) {
    const fe = faceEdges[f];
    let mask = 0;
    for (let k = 0; k < fe.length; k++) {
      if (treeEdges[fe[k]]) mask |= (1 << k);
    }
    masks[f] = mask;
  }
  return masks;
}

export function generateUniquePuzzle(topo, opts = {}) {
  const t0 = performance.now();
  const {
    seed: seedInput = null,
    dfsBias = 0.8,
    deg2Penalty = 0.7,
    maxIter = 150,
    mutateWorseProb = 0.1,
    scrambleAwayProb = 0.85
  } = opts;
  const { N, M, faceSides, faceEdges, edgeFaces, edgeLocalIdx } = topo;

  const seedInt = parseSeed(seedInput);
  const seed = formatSeed(seedInt);
  const rng = mulberry32(seedInt);

  let { treeEdges, deg } = generateBiasedTree(topo, dfsBias, deg2Penalty, rng);
  let solvedMasks = computeMasksFromTree(topo, treeEdges);
  let solverRes = runSolver(topo, solvedMasks, true);
  let mutations = 0;

  for (let iter = 0; iter < maxIter && !solverRes.isUnique; iter++) {
    const unkNonTree = [];
    for (let e = 0; e < M; e++) {
      if (solverRes.edgeState[e] === -1 && !treeEdges[e] && edgeFaces[e][1] !== -1) {
        unkNonTree.push(e);
      }
    }
    if (unkNonTree.length === 0) break;

    const eAdd = unkNonTree[Math.floor(rng() * unkNonTree.length)];
    const [uAdd, vAdd] = edgeFaces[eAdd];
    const cycleEdges = findTreePathEdges(topo, treeEdges, uAdd, vAdd);
    if (cycleEdges.length === 0) continue;

    const unkCycle = cycleEdges.filter(e => solverRes.edgeState[e] === -1);
    const pool = unkCycle.length > 0 ? unkCycle : cycleEdges;
    const eRem = pool[Math.floor(rng() * pool.length)];
    const [uRem, vRem] = edgeFaces[eRem];

    const [laAdd, lbAdd] = edgeLocalIdx[eAdd];
    const [laRem, lbRem] = edgeLocalIdx[eRem];

    treeEdges[eAdd] = 1;
    treeEdges[eRem] = 0;
    deg[uAdd]++; deg[vAdd]++;
    deg[uRem]--; deg[vRem]--;
    solvedMasks[uAdd] |= (1 << laAdd);
    solvedMasks[vAdd] |= (1 << lbAdd);
    solvedMasks[uRem] &= ~(1 << laRem);
    solvedMasks[vRem] &= ~(1 << lbRem);

    const nextRes = runSolver(topo, solvedMasks, true);
    if (nextRes.unknownRemaining <= solverRes.unknownRemaining || rng() < mutateWorseProb) {
      solverRes = nextRes;
      mutations++;
    } else {
      treeEdges[eAdd] = 0;
      treeEdges[eRem] = 1;
      deg[uAdd]--; deg[vAdd]--;
      deg[uRem]++; deg[vRem]++;
      solvedMasks[uAdd] &= ~(1 << laAdd);
      solvedMasks[vAdd] &= ~(1 << lbAdd);
      solvedMasks[uRem] |= (1 << laRem);
      solvedMasks[vRem] |= (1 << lbRem);
    }
  }

  // Leaf-peeling to place server near topological tree center
  const peelDeg = new Uint8Array(deg);
  let leaves = [];
  let remaining = N;
  for (let f = 0; f < N; f++) {
    if (peelDeg[f] <= 1) leaves.push(f);
  }
  while (remaining > 2 && leaves.length > 0) {
    const nextLeaves = [];
    remaining -= leaves.length;
    for (let i = 0; i < leaves.length; i++) {
      const u = leaves[i];
      const fe = faceEdges[u];
      for (let k = 0; k < fe.length; k++) {
        const e = fe[k];
        if (!treeEdges[e]) continue;
        const v = edgeFaces[e][0] === u ? edgeFaces[e][1] : edgeFaces[e][0];
        if (v !== -1 && peelDeg[v] > 1) {
          peelDeg[v]--;
          if (peelDeg[v] === 1) nextLeaves.push(v);
        }
      }
    }
    leaves = nextLeaves;
  }
  const rootFace = leaves.length > 0 ? leaves[0] : 0;

  // Scramble non-invariant tiles into a random other orientation
  const currentMasks = new Uint32Array(N);
  for (let f = 0; f < N; f++) {
    const sm = solvedMasks[f];
    const sides = faceSides[f];
    const rots = getRotationalMasks(sm, sides);
    if (rots.length <= 1) {
      currentMasks[f] = sm;
    } else if (rng() < scrambleAwayProb) {
      const others = rots.filter(m => m !== sm);
      currentMasks[f] = others[Math.floor(rng() * others.length)];
    } else {
      currentMasks[f] = sm;
    }
  }

  const difficulty = scoreDifficulty(N, M, solverRes);
  const genMs = Math.round(performance.now() - t0);
  return {
    seed,
    genMs,
    solvedMasks,
    currentMasks,
    rootFace,
    isUnique: solverRes.isUnique,
    unknownRemaining: solverRes.unknownRemaining,
    mutations,
    solver: solverRes,
    difficulty
  };
}

export function generatePuzzleForTier(topo, targetTier = 'Any', fixedSeed = null) {
  if (fixedSeed !== null && fixedSeed !== undefined && String(fixedSeed).trim() !== '') {
    return { puzzle: generateUniquePuzzle(topo, { seed: fixedSeed }), matched: true, attempts: 1 };
  }
  if (targetTier === 'Any') {
    return { puzzle: generateUniquePuzzle(topo), matched: true, attempts: 1 };
  }

  const tierConfig = {
    Easy:   { targetScore: 16, dfsBias: 0.55, deg2Penalty: 0.45 },
    Medium: { targetScore: 42, dfsBias: 0.78, deg2Penalty: 0.68 },
    Hard:   { targetScore: 65, dfsBias: 0.86, deg2Penalty: 0.78 },
    Brutal: { targetScore: 86, dfsBias: 0.92, deg2Penalty: 0.86 }
  };
  const cfg = tierConfig[targetTier] || tierConfig.Medium;
  const t0 = performance.now();
  let bestPuzzle = null;
  let bestDist = Infinity;
  let attempts = 0;

  while (attempts < 35 && (attempts === 0 || performance.now() - t0 < 400)) {
    attempts++;
    const puzzle = generateUniquePuzzle(topo, {
      dfsBias: cfg.dfsBias,
      deg2Penalty: cfg.deg2Penalty
    });
    if (puzzle.isUnique && puzzle.difficulty.tier === targetTier) {
      return { puzzle, matched: true, attempts };
    }
    const dist = Math.abs(puzzle.difficulty.score - cfg.targetScore) + (puzzle.isUnique ? 0 : 100);
    if (dist < bestDist) {
      bestDist = dist;
      bestPuzzle = puzzle;
    }
  }

  return { puzzle: bestPuzzle, matched: false, attempts };
}

export function evaluateNetwork(topo, masks, rootFace) {
  const { N, M, faceEdges, edgeFaces, edgeLocalIdx } = topo;
  const activeEdge = new Uint8Array(M);
  for (let e = 0; e < M; e++) {
    const [fA, fB] = edgeFaces[e];
    if (fB === -1) continue;
    const [idxA, idxB] = edgeLocalIdx[e];
    if (((masks[fA] >> idxA) & 1) && ((masks[fB] >> idxB) & 1)) {
      activeEdge[e] = 1;
    }
  }

  const powered = new Uint8Array(N);
  const queue = [rootFace];
  powered[rootFace] = 1;
  let poweredCount = 1;
  let head = 0;

  while (head < queue.length) {
    const u = queue[head++];
    const fe = faceEdges[u];
    for (let k = 0; k < fe.length; k++) {
      const e = fe[k];
      if (!activeEdge[e]) continue;
      const v = edgeFaces[e][0] === u ? edgeFaces[e][1] : edgeFaces[e][0];
      if (v !== -1 && !powered[v]) {
        powered[v] = 1;
        poweredCount++;
        queue.push(v);
      }
    }
  }

  const disc = new Int32Array(N);
  const low = new Int32Array(N);
  const isBridge = new Uint8Array(M);
  let timer = 0;

  function dfsBridge(startNode) {
    const stack = [[startNode, -1, 0]];
    disc[startNode] = low[startNode] = ++timer;

    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      const u = frame[0];
      const pEdge = frame[1];
      const k = frame[2];
      const fe = faceEdges[u];

      if (k < fe.length) {
        frame[2] = k + 1;
        const e = fe[k];
        if (!activeEdge[e] || e === pEdge) continue;
        const v = edgeFaces[e][0] === u ? edgeFaces[e][1] : edgeFaces[e][0];
        if (v === -1) continue;
        if (disc[v] === 0) {
          disc[v] = low[v] = ++timer;
          stack.push([v, e, 0]);
        } else if (disc[v] < low[u]) {
          low[u] = disc[v];
        }
      } else {
        stack.pop();
        if (stack.length > 0) {
          const parent = stack[stack.length - 1][0];
          if (low[u] < low[parent]) low[parent] = low[u];
          if (low[u] > disc[parent]) isBridge[pEdge] = 1;
        }
      }
    }
  }

  for (let f = 0; f < N; f++) {
    if (disc[f] === 0) dfsBridge(f);
  }

  const inLoopFace = new Uint8Array(N);
  let loopEdgeCount = 0;
  for (let e = 0; e < M; e++) {
    if (activeEdge[e] && !isBridge[e]) {
      loopEdgeCount++;
      const [fA, fB] = edgeFaces[e];
      inLoopFace[fA] = 1;
      inLoopFace[fB] = 1;
    }
  }

  return { powered, poweredCount, inLoopFace, loopEdgeCount, activeEdge, isBridge };
}
