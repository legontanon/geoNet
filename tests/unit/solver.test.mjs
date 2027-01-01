// Rotation masks, puzzle generation and network evaluation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  rotateMaskCCW, rotateMaskCW, fullMask, popcount, getRotationalMasks, MASK_MAX_SIDES,
  generateUniquePuzzle, generatePuzzleForTier, evaluateNetwork
} from '../../static/js/solver.js';
import { buildTopologyByPreset, buildTopologyFromCustomMesh } from '../../static/js/topology.js';

test('masks rotate correctly for 3..32 sides', () => {
  assert.equal(MASK_MAX_SIDES, 32);
  for (let s = 3; s <= 32; s++) {
    const full = fullMask(s);
    assert.equal(popcount(full), s);
    const top = (1 << (s - 1)) >>> 0;
    for (const m of [1, 0b101, top, (0b11 | top) >>> 0]) {
      let r = m;
      for (let i = 0; i < s; i++) {
        r = rotateMaskCCW(r, s);
        assert.ok(r >= 0 && r <= full, `sides ${s}: stays in range`);
      }
      assert.equal(r, (m & full) >>> 0, `sides ${s}: ${s} rotations are the identity`);
      assert.equal(rotateMaskCW(rotateMaskCCW(m, s), s), m >>> 0, `sides ${s}: CW undoes CCW`);
      assert.equal(popcount(rotateMaskCCW(m, s)), popcount(m));
    }
    assert.equal(getRotationalMasks(1, s).length, s);
  }
});

function assertSolvedIsSpanningTree(topo, puzzle) {
  const { N, faceEdges, edgeFaces, edgeLocalIdx } = topo;
  const sm = puzzle.solvedMasks;
  for (let f = 0; f < N; f++) {
    for (let k = 0; k < topo.faceSides[f]; k++) {
      if (!((sm[f] >>> k) & 1)) continue;
      const e = faceEdges[f][k];
      const [a, b] = edgeFaces[e];
      assert.notEqual(b, -1, `face ${f} points off an open edge`);
      const [ia, ib] = edgeLocalIdx[e];
      const [other, otherIdx] = a === f ? [b, ib] : [a, ia];
      assert.equal((sm[other] >>> otherIdx) & 1, 1, `face ${f} bit ${k} has no partner`);
    }
  }
  const ev = evaluateNetwork(topo, sm, puzzle.rootFace);
  assert.equal(ev.poweredCount, N, 'solution powers every tile');
  assert.equal(ev.loopEdgeCount, 0, 'solution has no loops');
  assert.equal(ev.activeEdge.reduce((a, b) => a + b, 0), N - 1, 'tree has N-1 links');
}

test('seeded generation is deterministic and yields a spanning tree', () => {
  const topo = buildTopologyByPreset('geo_180');
  const a = generateUniquePuzzle(topo, { seed: '0xdea757a4' });
  const b = generateUniquePuzzle(topo, { seed: '0xdea757a4' });
  assert.deepEqual([...a.solvedMasks], [...b.solvedMasks]);
  assert.deepEqual([...a.currentMasks], [...b.currentMasks]);
  assert.ok(a.solvedMasks instanceof Uint32Array);
  assertSolvedIsSpanningTree(topo, a);
  assert.notDeepEqual([...a.currentMasks], [...a.solvedMasks], 'board starts scrambled');
});

test('tier generation with a fixed seed matches plain seeded generation', () => {
  const topo = buildTopologyByPreset('ico_20');
  const { puzzle } = generatePuzzleForTier(topo, 'Medium', '0x00001c02');
  assert.deepEqual([...puzzle.solvedMasks], [...generateUniquePuzzle(topo, { seed: '0x00001c02' }).solvedMasks]);
});

test('cells with more than 8 sides generate valid puzzles', () => {
  const n = 12;
  const ring = z => Array.from({ length: n }, (_, i) => [Math.cos(2 * Math.PI * i / n), Math.sin(2 * Math.PI * i / n), z]);
  const vertices = [...ring(-0.5), ...ring(0.5)];
  const faces = [
    Array.from({ length: n }, (_, i) => n - 1 - i),
    Array.from({ length: n }, (_, i) => n + i),
    ...Array.from({ length: n }, (_, i) => [i, (i + 1) % n, n + (i + 1) % n, n + i])
  ];
  const topo = buildTopologyFromCustomMesh({ id: 'prism12', format: 'polygons', vertices, faces });
  assert.deepEqual([...topo.faceSides].sort((x, y) => y - x).slice(0, 2), [12, 12]);
  for (const seed of ['p1', 'p2', 'p3']) {
    const puzzle = generateUniquePuzzle(topo, { seed });
    assertSolvedIsSpanningTree(topo, puzzle);
    for (let f = 0; f < topo.N; f++) assert.ok(puzzle.currentMasks[f] <= fullMask(topo.faceSides[f]));
  }
});
