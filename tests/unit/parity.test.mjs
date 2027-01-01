// The Python introspection (used by the AI endpoints) must describe the same cells as the JS runtime.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { buildTopologyByPreset, introspectTopology } from '../../static/js/topology.js';

const REPO = new URL('../../', import.meta.url);
const PRESETS = ['ico_20', 'geo_80', 'geo_180', 'geo_320', 'dodec_12', 'pentakis_60', 'disdyakis_120', 'cube_54', 'cube_96'];

const py = JSON.parse(execFileSync('python3', ['-c', `
import json, sys
from pathlib import Path
sys.path.insert(0, '.')
from mesh_introspect import introspect_mesh
out = {}
for i in ${JSON.stringify(PRESETS)}:
    r = introspect_mesh(i, Path('static/levels'))
    out[i] = {'N': r['faceCount'], 'M': r['edgeCount'], 'c': [f['centroid'] for f in r['faces']],
              'nb': [sorted(f['neighbors']) for f in r['faces']]}
print(json.dumps(out))`], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20 }));

for (const id of PRESETS) {
  test(`JS and Python agree on ${id}`, () => {
    const topo = buildTopologyByPreset(id);
    const js = introspectTopology(topo, { includeFaces: true });
    assert.equal(topo.N, py[id].N);
    assert.equal(topo.M, py[id].M);
    for (let f = 0; f < topo.N; f++) {
      const a = js.faces[f].centroid, b = py[id].c[f];
      assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-3, `${id} face ${f} centroid`);
      assert.deepEqual([...js.faces[f].neighbors].sort((x, y) => x - y), py[id].nb[f], `${id} face ${f} neighbours`);
    }
  });
}
