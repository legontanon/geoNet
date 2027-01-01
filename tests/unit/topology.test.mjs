// Cell-graph invariants for every built-in preset and every stored mesh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import {
  MESH_PRESETS, registerCustomMesh, buildTopologyByPreset, buildTopologyFromCustomMesh,
  validateMeshTopology
} from '../../static/js/topology.js';
import { findHexFlipVertices } from '../../static/js/net3_hex.js';

const REPO = new URL('../../', import.meta.url);
const MESH_DIR = new URL('static/levels/meshes/', REPO);
const WIP_MESHES = new Set(['fantasma_copy', 'unskinned_icoplus']); // keep in sync with tests/py/test_content.py

const BUILTIN_PRESETS = Object.entries(MESH_PRESETS); // registerCustomMesh adds to MESH_PRESETS
const storedMeshes = readdirSync(MESH_DIR).filter(f => f.endsWith('.json'))
  .map(f => JSON.parse(readFileSync(new URL(f, MESH_DIR), 'utf8')));
for (const spec of storedMeshes) if (spec.format) registerCustomMesh(spec);

function assertEdgeTables(topo) {
  const { N, M, faceSides, faceEdges, edgeFaces, edgeLocalIdx } = topo;
  for (let f = 0; f < N; f++) assert.equal(faceEdges[f].length, faceSides[f], `face ${f} side count`);
  for (let e = 0; e < M; e++) {
    const [a, b] = edgeFaces[e];
    const [ia, ib] = edgeLocalIdx[e];
    assert.equal(faceEdges[a][ia], e, `edge ${e} side A`);
    if (b !== -1) {
      assert.notEqual(a, b, `edge ${e} joins a face to itself`);
      assert.equal(faceEdges[b][ib], e, `edge ${e} side B`);
    }
  }
}

// "Tetris I — Square (162)" -> 162, "Beveled Cube (48q + 8t)" -> 56
const labelTiles = label => (/\(([^)]*)\)\s*$/.exec(label)[1].match(/\d+/g) || []).map(Number).reduce((a, b) => a + b, 0);

for (const [id, preset] of BUILTIN_PRESETS) {
  test(`preset ${id} builds a closed, connected cell graph`, () => {
    const topo = buildTopologyByPreset(id);
    assert.equal(topo.N, labelTiles(preset.label), 'tile count matches label');
    assertEdgeTables(topo);
    const v = validateMeshTopology(topo);
    assert.deepEqual({ ok: v.ok, openEdges: v.openEdges }, { ok: true, openEdges: 0 });
  });
}

const pyTiles = JSON.parse(execFileSync('python3', ['-c', `
import json, glob, sys
sys.path.insert(0, '.')
from mesh_check import check
out = {}
for f in glob.glob('static/levels/meshes/*.json'):
    d = json.load(open(f))
    if d.get('format') == 'polygons':
        out[d['id']] = check(d)['tiles']
print(json.dumps(out))`], { cwd: REPO, encoding: 'utf8' }));

for (const spec of storedMeshes) {
  test(`stored mesh ${spec.id} builds`, () => {
    const topo = buildTopologyFromCustomMesh(spec);
    assert.ok(topo.N > 0);
    assertEdgeTables(topo);
    if (spec.format === 'polygons') assert.equal(topo.N, pyTiles[spec.id], 'JS and mesh_check agree on tiles');
    if (!WIP_MESHES.has(spec.id)) assert.ok(validateMeshTopology(topo).connected, 'connected');
  });
}

test('hex-flip vertices come from net3_hex, not topology', () => {
  const topo = buildTopologyByPreset('geo_180');
  assert.equal(topo.hexVertices, undefined);
  const hex = findHexFlipVertices(topo);
  assert.equal(hex.vertices.length, 80);
  assert.equal(hex.faceButtons.length, topo.N);
  for (const v of hex.vertices) assert.equal(topo.vertexFaces[v].length, 6);
  assert.equal(findHexFlipVertices(buildTopologyByPreset('cube_54')).vertices.length, 0, 'quads never flip');
});
