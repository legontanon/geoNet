// Generic mixed-polygon (triangles, quads, pentagons, hexagons) Net3 topology builder & presets.
import * as THREE from './three.js';

export const TETROMINO_VOXELS = {
  I: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]],
  O: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]],
  T: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [1, 1, 0]],
  L: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 0]],
  S: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [2, 1, 0]],
  Tripod: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]
};

export const MESH_PRESETS = {
  dodec_12:    { id: 'dodec_12',    label: 'Dodecahedron (12 pent)',          type: 'dodecahedron' },
  ico_20:      { id: 'ico_20',      label: 'Icosahedron (20 tri)',            type: 'geodesic', n: 1 },
  pentakis_60: { id: 'pentakis_60', label: 'Pentakis Dodecahedron (60 tri)',  type: 'pentakis' },
  cube_54:     { id: 'cube_54',     label: 'Square Cube 3x3 (54 quad)',       type: 'quad_cube', segs: 3 },
  cube_96:     { id: 'cube_96',     label: 'Square Cube 4x4 (96 quad)',       type: 'quad_cube', segs: 4 },
  bevel_56:    { id: 'bevel_56',    label: 'Beveled Cube (48q + 8t)',         type: 'bevel_cube', m: 2 },
  geo_80:        { id: 'geo_80',        label: 'Geodesic (80 tri)',                  type: 'geodesic', n: 2 },
  disdyakis_120: { id: 'disdyakis_120', label: 'Disdyakis Triacontahedron (120 tri)', type: 'disdyakis_120' },
  bevel_98:    { id: 'bevel_98',    label: 'Beveled Cube (90q + 8t)',         type: 'bevel_cube', m: 3 },
  bevel_152:   { id: 'bevel_152',   label: 'Beveled Cube (144q + 8t)',        type: 'bevel_cube', m: 4 },
  geo_180:     { id: 'geo_180',     label: 'Geodesic (180 tri)',              type: 'geodesic', n: 3 },
  geo_320:     { id: 'geo_320',     label: 'Geodesic (320 tri)',              type: 'geodesic', n: 4 },
  torus_144:   { id: 'torus_144',   label: 'Torus (144 tri)',                 type: 'torus', radialSegs: 6, tubularSegs: 12 },
  tet_i_sq:    { id: 'tet_i_sq',    label: 'Tetris I — Square (162)',         type: 'voxel_sq', shape: 'I', sub: 3 },
  tet_o_sq:    { id: 'tet_o_sq',    label: 'Tetris O — Square (144)',         type: 'voxel_sq', shape: 'O', sub: 3 },
  tet_t_sq:    { id: 'tet_t_sq',    label: 'Tetris T — Square (162)',         type: 'voxel_sq', shape: 'T', sub: 3 },
  tet_l_sq:    { id: 'tet_l_sq',    label: 'Tetris L — Square (162)',         type: 'voxel_sq', shape: 'L', sub: 3 },
  tet_s_sq:    { id: 'tet_s_sq',    label: 'Tetris S — Square (162)',         type: 'voxel_sq', shape: 'S', sub: 3 },
  tet_y_sq:    { id: 'tet_y_sq',    label: 'Tetris Tripod 3D — Square (162)', type: 'voxel_sq', shape: 'Tripod', sub: 3 },
  tet_i_bv:    { id: 'tet_i_bv',    label: 'Tetris I — Beveled (74)',         type: 'voxel_bv', shape: 'I', sub: 1 },
  tet_o_bv:    { id: 'tet_o_bv',    label: 'Tetris O — Beveled (66)',         type: 'voxel_bv', shape: 'O', sub: 1 },
  tet_t_bv:    { id: 'tet_t_bv',    label: 'Tetris T — Beveled (78)',         type: 'voxel_bv', shape: 'T', sub: 1 },
  tet_l_bv:    { id: 'tet_l_bv',    label: 'Tetris L — Beveled (76)',         type: 'voxel_bv', shape: 'L', sub: 1 },
  tet_s_bv:    { id: 'tet_s_bv',    label: 'Tetris S — Beveled (78)',         type: 'voxel_bv', shape: 'S', sub: 1 },
  tet_y_bv:    { id: 'tet_y_bv',    label: 'Tetris Tripod 3D — Beveled (77)', type: 'voxel_bv', shape: 'Tripod', sub: 1 }
};

export function buildPolygonTopology(rawPolygons, opts = {}) {
  const { forceConvexOutward = false, weldPrecision = 1e4 } = opts;

  const box = new THREE.Box3();
  for (let i = 0; i < rawPolygons.length; i++) {
    const poly = rawPolygons[i];
    for (let j = 0; j < poly.length; j++) box.expandByPoint(poly[j]);
  }
  const center = new THREE.Vector3();
  box.getCenter(center);

  let maxR = 1e-6;
  for (let i = 0; i < rawPolygons.length; i++) {
    const poly = rawPolygons[i];
    for (let j = 0; j < poly.length; j++) {
      const d = poly[j].distanceTo(center);
      if (d > maxR) maxR = d;
    }
  }

  const vertices = [];
  const vertMap = new Map();
  const tmpP = new THREE.Vector3();

  function getWeldedVertex(vec) {
    tmpP.copy(vec).sub(center).divideScalar(maxR);
    const key = `${Math.round(tmpP.x * weldPrecision)},${Math.round(tmpP.y * weldPrecision)},${Math.round(tmpP.z * weldPrecision)}`;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = vertices.length;
      vertices.push(tmpP.clone());
      vertMap.set(key, idx);
    }
    return idx;
  }

  const faces = [];
  for (let i = 0; i < rawPolygons.length; i++) {
    const poly = rawPolygons[i];
    const indices = [];
    for (let j = 0; j < poly.length; j++) {
      const vi = getWeldedVertex(poly[j]);
      if (indices.length === 0 || indices[indices.length - 1] !== vi) {
        indices.push(vi);
      }
    }
    if (indices.length > 1 && indices[indices.length - 1] === indices[0]) {
      indices.pop();
    }
    if (indices.length >= 3) faces.push(indices);
  }

  const tmpE1 = new THREE.Vector3();
  const tmpE2 = new THREE.Vector3();
  const tmpCross = new THREE.Vector3();
  const tmpCent = new THREE.Vector3();

  if (forceConvexOutward) {
    for (let f = 0; f < faces.length; f++) {
      const fv = faces[f];
      tmpCent.set(0, 0, 0);
      for (let k = 0; k < fv.length; k++) tmpCent.add(vertices[fv[k]]);
      tmpCent.divideScalar(fv.length);
      tmpE1.subVectors(vertices[fv[1]], vertices[fv[0]]);
      tmpE2.subVectors(vertices[fv[2]], vertices[fv[0]]);
      tmpCross.crossVectors(tmpE1, tmpE2);
      if (tmpCross.dot(tmpCent) < 0) fv.reverse();
    }
  }

  const N = faces.length;
  const faceSides = new Uint8Array(N);
  const faceEdges = new Array(N);
  const edgeFaces = [];
  const edgeLocalIdx = [];
  const edgeKeyMap = new Map();

  for (let f = 0; f < N; f++) {
    const fv = faces[f];
    const sides = fv.length;
    faceSides[f] = sides;
    faceEdges[f] = new Array(sides).fill(-1);

    for (let local = 0; local < sides; local++) {
      const u = fv[local];
      const v = fv[(local + 1) % sides];
      const key = u < v ? `${u}_${v}` : `${v}_${u}`;
      let e = edgeKeyMap.get(key);
      if (e === undefined) {
        e = edgeFaces.length;
        edgeKeyMap.set(key, e);
        edgeFaces.push([f, -1]);
        edgeLocalIdx.push([local, -1]);
      } else if (edgeFaces[e][1] === -1) {
        edgeFaces[e][1] = f;
        edgeLocalIdx[e][1] = local;
      }
      faceEdges[f][local] = e;
    }
  }

  const M = edgeFaces.length;
  const faceAdj = Array.from({ length: N }, (_, f) => {
    const neighbors = [];
    const fe = faceEdges[f];
    for (let k = 0; k < fe.length; k++) {
      const e = fe[k];
      const other = edgeFaces[e][0] === f ? edgeFaces[e][1] : edgeFaces[e][0];
      if (other !== -1) neighbors.push(other);
    }
    return neighbors;
  });

  const vertexFaces = Array.from({ length: vertices.length }, () => []);
  const vertexNormals = Array.from({ length: vertices.length }, () => new THREE.Vector3());

  for (let f = 0; f < N; f++) {
    const fv = faces[f];
    tmpE1.subVectors(vertices[fv[1]], vertices[fv[0]]);
    tmpE2.subVectors(vertices[fv[2]], vertices[fv[0]]);
    tmpCross.crossVectors(tmpE1, tmpE2).normalize();
    for (let corner = 0; corner < fv.length; corner++) {
      const vi = fv[corner];
      vertexFaces[vi].push({ faceId: f, corner });
      vertexNormals[vi].add(tmpCross);
    }
  }
  for (let v = 0; v < vertexNormals.length; v++) {
    if (vertexNormals[v].lengthSq() > 1e-10) vertexNormals[v].normalize();
    else vertexNormals[v].copy(vertices[v]).normalize();
  }

  const hexVertices = [];
  const faceHexButtons = Array.from({ length: N }, () => []);
  for (let v = 0; v < vertices.length; v++) {
    const inc = vertexFaces[v];
    if (inc.length === 6 && inc.every(entry => faceSides[entry.faceId] === 3)) {
      const hexIdx = hexVertices.length;
      hexVertices.push(v);
      for (const entry of inc) faceHexButtons[entry.faceId].push(hexIdx);
    }
  }

  return {
    N, M, vertices, vertexNormals, faces, faceSides, faceEdges, edgeFaces, edgeLocalIdx,
    faceAdj, vertexFaces, hexVertices, faceHexButtons
  };
}

export function meshToTopology(geometry, opts = {}) {
  const posAttr = geometry.attributes.position;
  const indexAttr = geometry.index;
  const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(posAttr.count / 3);
  const rawPolygons = [];

  for (let t = 0; t < triCount; t++) {
    const a = indexAttr ? indexAttr.getX(t * 3)     : t * 3;
    const b = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const c = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
    rawPolygons.push([
      new THREE.Vector3().fromBufferAttribute(posAttr, a),
      new THREE.Vector3().fromBufferAttribute(posAttr, b),
      new THREE.Vector3().fromBufferAttribute(posAttr, c)
    ]);
  }
  return buildPolygonTopology(rawPolygons, opts);
}

function getIcosahedronBase() {
  const phi = (1 + Math.sqrt(5)) / 2;
  const rawVerts = [
    [-1,  phi, 0], [ 1,  phi, 0], [-1, -phi, 0], [ 1, -phi, 0],
    [ 0, -1,  phi], [ 0,  1,  phi], [ 0, -1, -phi], [ 0,  1, -phi],
    [ phi, 0, -1], [ phi, 0,  1], [-phi, 0, -1], [-phi, 0,  1]
  ].map(v => new THREE.Vector3(v[0], v[1], v[2]).normalize());

  const icoFaces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
  ];
  return { rawVerts, icoFaces };
}

function buildDodecahedronPentagons() {
  const { rawVerts: icoVerts, icoFaces } = getIcosahedronBase();
  // Dual of the icosahedron: 20 face centroids -> 20 dodecahedron vertices
  const dodecVerts = icoFaces.map(([a, b, c]) =>
    new THREE.Vector3().add(icoVerts[a]).add(icoVerts[b]).add(icoVerts[c]).normalize()
  );

  // Each of the 12 icosahedron vertices becomes 1 regular pentagon face (CCW outward)
  const pentagons = [];
  for (let iv = 0; iv < 12; iv++) {
    const axis = icoVerts[iv];
    const ref = Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const tx = new THREE.Vector3().crossVectors(ref, axis).normalize();
    const ty = new THREE.Vector3().crossVectors(axis, tx).normalize();

    const ring = [];
    for (let f = 0; f < 20; f++) {
      if (icoFaces[f].includes(iv)) {
        const p = dodecVerts[f];
        ring.push({ p, ang: Math.atan2(p.dot(ty), p.dot(tx)) });
      }
    }
    ring.sort((a, b) => a.ang - b.ang);
    pentagons.push({ apex: axis.clone(), verts: ring.map(r => r.p.clone()) });
  }
  return pentagons;
}

export function buildDodecahedronTopology() {
  const pentagons = buildDodecahedronPentagons();
  const rawPolygons = pentagons.map(p => p.verts);
  return buildPolygonTopology(rawPolygons, { forceConvexOutward: true, weldPrecision: 1e4 });
}

/**
 * Pentakis Dodecahedron (60 triangles):
 * Stars each of the 12 dodecahedron pentagons with a center vertex on the unit sphere.
 * All 20 original dodecahedron vertices become degree-6 (automatic Hex Flip buttons).
 */
export function buildPentakisDodecahedronTopology(apexScale = 1.0) {
  const pentagons = buildDodecahedronPentagons();
  const rawPolygons = [];
  for (const { apex, verts } of pentagons) {
    const centerV = apex.clone().multiplyScalar(apexScale);
    for (let k = 0; k < 5; k++) {
      rawPolygons.push([centerV.clone(), verts[k].clone(), verts[(k + 1) % 5].clone()]);
    }
  }
  return buildPolygonTopology(rawPolygons, { forceConvexOutward: true, weldPrecision: 1e4 });
}

/**
 * Disdyakis Triacontahedron (120 congruent scalene triangles, 180 edges, 62 vertices).
 * Canonical Catalan dual of the truncated icosidodecahedron:
 *   - 12 degree-10 vertices (icosahedron directions)
 *   - 20 degree-6  vertices (dodecahedron directions -> automatic Hex Flip buttons)
 *   - 30 degree-4  vertices (icosidodecahedron edge midpoints)
 */
export function buildDisdyakisTriacontahedronTopology() {
  const phi = (1 + Math.sqrt(5)) / 2;
  const rIco = 1.0;
  const rDod = (5 / (3 + phi)) * (1 / Math.sqrt(3)) * Math.sqrt(3); // ~1.0827 scaled below
  // Exact canonical vertex radii for the Catalan Disdyakis Triacontahedron (planar rhombic triacontahedron dual):
  //   r5 (12 ico verts)  = 1 / (phi * sqrt(3 - phi)) * sqrt(...) -> exact ratios:
  //   v5_r : v3_r : v2_r = (phi + 2) / sqrt(phi + 2) : ...
  // Using exact Cartesian coordinates normalized to unit max radius:
  const s5 = 1.0 / Math.sqrt(1 + phi * phi);
  const s3 = Math.sqrt(15 / (5 + 2 * Math.sqrt(5))) / Math.sqrt(3);
  const r5 = (3 * phi + 1) / (phi * phi * Math.sqrt(phi + 2));
  const r3 = (2 * phi + 1) / (phi * Math.sqrt(3));
  const r2 = (2 * phi + 1) / (phi * phi);
  const maxR = Math.max(r5, r3, r2);
  const k5 = r5 / maxR;
  const k3 = r3 / maxR;
  const k2 = r2 / maxR;
  void s5; void s3; void rIco; void rDod;

  const { rawVerts: icoVerts, icoFaces } = getIcosahedronBase();
  const rawPolygons = [];

  for (const [a, b, c] of icoFaces) {
    const va = icoVerts[a].clone().multiplyScalar(k5);
    const vb = icoVerts[b].clone().multiplyScalar(k5);
    const vc = icoVerts[c].clone().multiplyScalar(k5);

    const vCenter = new THREE.Vector3().add(icoVerts[a]).add(icoVerts[b]).add(icoVerts[c]).normalize().multiplyScalar(k3);
    const mAB = new THREE.Vector3().add(icoVerts[a]).add(icoVerts[b]).normalize().multiplyScalar(k2);
    const mBC = new THREE.Vector3().add(icoVerts[b]).add(icoVerts[c]).normalize().multiplyScalar(k2);
    const mCA = new THREE.Vector3().add(icoVerts[c]).add(icoVerts[a]).normalize().multiplyScalar(k2);

    rawPolygons.push(
      [va.clone(), mAB.clone(), vCenter.clone()],
      [mAB.clone(), vb.clone(), vCenter.clone()],
      [vb.clone(), mBC.clone(), vCenter.clone()],
      [mBC.clone(), vc.clone(), vCenter.clone()],
      [vc.clone(), mCA.clone(), vCenter.clone()],
      [mCA.clone(), va.clone(), vCenter.clone()]
    );
  }
  return buildPolygonTopology(rawPolygons, { forceConvexOutward: true, weldPrecision: 1e4 });
}

export function buildGeodesicTopology(n) {
  const { rawVerts, icoFaces } = getIcosahedronBase();
  const rawPolygons = [];
  for (const [a, b, c] of icoFaces) {
    const va = rawVerts[a], vb = rawVerts[b], vc = rawVerts[c];
    const grid = [];
    for (let i = 0; i <= n; i++) {
      grid[i] = [];
      for (let j = 0; j <= n - i; j++) {
        const k = n - i - j;
        grid[i][j] = new THREE.Vector3()
          .addScaledVector(va, k / n)
          .addScaledVector(vb, i / n)
          .addScaledVector(vc, j / n)
          .normalize();
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n - i; j++) {
        rawPolygons.push([grid[i][j], grid[i + 1][j], grid[i][j + 1]]);
        if (i + j < n - 1) {
          rawPolygons.push([grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]]);
        }
      }
    }
  }

  return buildPolygonTopology(rawPolygons, { forceConvexOutward: true, weldPrecision: 1e5 });
}

const CUBE_FACE_BASES = [
  { n: [ 0,  0,  1], u: [ 1,  0,  0], v: [ 0,  1,  0] },
  { n: [ 0,  0, -1], u: [-1,  0,  0], v: [ 0,  1,  0] },
  { n: [ 1,  0,  0], u: [ 0,  0, -1], v: [ 0,  1,  0] },
  { n: [-1,  0,  0], u: [ 0,  0,  1], v: [ 0,  1,  0] },
  { n: [ 0,  1,  0], u: [ 1,  0,  0], v: [ 0,  0, -1] },
  { n: [ 0, -1,  0], u: [ 1,  0,  0], v: [ 0,  0,  1] }
];

export function buildQuadCubeTopology(segs = 3) {
  const a = segs / 2;
  const rawPolygons = [];

  for (const basis of CUBE_FACE_BASES) {
    const nv = new THREE.Vector3(...basis.n);
    const uv = new THREE.Vector3(...basis.u);
    const vv = new THREE.Vector3(...basis.v);
    const pt = (i, j) => new THREE.Vector3()
      .addScaledVector(nv, a)
      .addScaledVector(uv, -a + i)
      .addScaledVector(vv, -a + j);

    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < segs; j++) {
        rawPolygons.push([pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)]);
      }
    }
  }

  return buildPolygonTopology(rawPolygons, { forceConvexOutward: true, weldPrecision: 1e4 });
}

export function buildBeveledCubeTopology(m = 3) {
  const a = m / 2;
  const H = a + Math.SQRT1_2;
  const rawPolygons = [];

  for (const basis of CUBE_FACE_BASES) {
    const nv = new THREE.Vector3(...basis.n);
    const uv = new THREE.Vector3(...basis.u);
    const vv = new THREE.Vector3(...basis.v);
    const pt = (i, j) => new THREE.Vector3()
      .addScaledVector(nv, H)
      .addScaledVector(uv, -a + i)
      .addScaledVector(vv, -a + j);

    for (let i = 0; i < m; i++) {
      for (let j = 0; j < m; j++) {
        rawPolygons.push([pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)]);
      }
    }
  }

  for (const s1 of [-1, 1]) {
    for (const s2 of [-1, 1]) {
      for (let i = 0; i < m; i++) {
        const t0 = -a + i;
        const t1 = -a + i + 1;
        rawPolygons.push([
          new THREE.Vector3(s1 * H, s2 * a, t0),
          new THREE.Vector3(s1 * a, s2 * H, t0),
          new THREE.Vector3(s1 * a, s2 * H, t1),
          new THREE.Vector3(s1 * H, s2 * a, t1)
        ]);
        rawPolygons.push([
          new THREE.Vector3(t0, s1 * H, s2 * a),
          new THREE.Vector3(t0, s1 * a, s2 * H),
          new THREE.Vector3(t1, s1 * a, s2 * H),
          new THREE.Vector3(t1, s1 * H, s2 * a)
        ]);
        rawPolygons.push([
          new THREE.Vector3(s2 * a, t0, s1 * H),
          new THREE.Vector3(s2 * H, t0, s1 * a),
          new THREE.Vector3(s2 * H, t1, s1 * a),
          new THREE.Vector3(s2 * a, t1, s1 * H)
        ]);
      }
    }
  }

  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        rawPolygons.push([
          new THREE.Vector3(sx * H, sy * a, sz * a),
          new THREE.Vector3(sx * a, sy * H, sz * a),
          new THREE.Vector3(sx * a, sy * a, sz * H)
        ]);
      }
    }
  }

  return buildPolygonTopology(rawPolygons, { forceConvexOutward: true, weldPrecision: 1e4 });
}

export function buildTorusTopology(radialSegs = 6, tubularSegs = 12) {
  const geo = new THREE.TorusGeometry(1.0, 0.44, radialSegs, tubularSegs);
  const topo = meshToTopology(geo, { forceConvexOutward: false, weldPrecision: 1e4 });
  geo.dispose();
  return topo;
}

function buildVoxelSurfaceQuads(voxels, sub = 4) {
  const occupied = new Set(voxels.map(v => `${v[0]},${v[1]},${v[2]}`));
  const rawQuads = [];
  const step = 1 / sub;

  for (const [vx, vy, vz] of voxels) {
    for (const basis of CUBE_FACE_BASES) {
      const nx = vx + basis.n[0];
      const ny = vy + basis.n[1];
      const nz = vz + basis.n[2];
      if (occupied.has(`${nx},${ny},${nz}`)) continue;

      const nv = new THREE.Vector3(...basis.n);
      const uv = new THREE.Vector3(...basis.u);
      const vv = new THREE.Vector3(...basis.v);
      const faceCenter = new THREE.Vector3(vx + 0.5, vy + 0.5, vz + 0.5).addScaledVector(nv, 0.5);

      const pt = (i, j) => faceCenter.clone()
        .addScaledVector(uv, -0.5 + i * step)
        .addScaledVector(vv, -0.5 + j * step);

      for (let i = 0; i < sub; i++) {
        for (let j = 0; j < sub; j++) {
          rawQuads.push([pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)]);
        }
      }
    }
  }
  return rawQuads;
}

export function buildVoxelTopology(voxels, sub = 4) {
  const rawQuads = buildVoxelSurfaceQuads(voxels, sub);
  return buildPolygonTopology(rawQuads, { forceConvexOutward: false, weldPrecision: 1e4 });
}

export function buildBeveledVoxelTopology(voxels, sub = 2, inset = 0.25) {
  const rawQuads = buildVoxelSurfaceQuads(voxels, sub);
  const verts = [];
  const vertMap = new Map();
  const getV = (p) => {
    const key = `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)},${Math.round(p.z * 1e4)}`;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = verts.length;
      verts.push(p.clone());
      vertMap.set(key, idx);
    }
    return idx;
  };

  const faces = rawQuads.map(q => q.map(getV));
  const F = faces.length;
  const V = verts.length;
  const faceNormals = new Array(F);
  const fp = new Array(F);
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const rawPolygons = [];

  for (let f = 0; f < F; f++) {
    const fv = faces[f];
    const p0 = verts[fv[0]], p1 = verts[fv[1]], p2 = verts[fv[2]], p3 = verts[fv[3]];
    e1.subVectors(p1, p0);
    e2.subVectors(p2, p0);
    faceNormals[f] = new THREE.Vector3().crossVectors(e1, e2).normalize();

    const cent = new THREE.Vector3().add(p0).add(p1).add(p2).add(p3).multiplyScalar(0.25);
    const pts = fv.map(vi => verts[vi].clone().lerp(cent, inset * 2));
    fp[f] = pts;
    rawPolygons.push([pts[0], pts[1], pts[2], pts[3]]);
  }

  const halfEdge = new Map();
  const vertStartFace = new Array(V).fill(null);

  for (let f = 0; f < F; f++) {
    const fv = faces[f];
    for (let k = 0; k < 4; k++) {
      const u = fv[k];
      const v = fv[(k + 1) % 4];
      halfEdge.set(`${u}_${v}`, { f, local: k });
      if (!vertStartFace[u]) vertStartFace[u] = { f, local: k };
    }
  }

  for (let f = 0; f < F; f++) {
    const fv = faces[f];
    for (let k = 0; k < 4; k++) {
      const u = fv[k];
      const v = fv[(k + 1) % 4];
      if (u >= v) continue;
      const twin = halfEdge.get(`${v}_${u}`);
      if (!twin) continue;
      const a0 = fp[f][k];
      const a1 = fp[f][(k + 1) % 4];
      const b0 = fp[twin.f][twin.local];
      const b1 = fp[twin.f][(twin.local + 1) % 4];
      rawPolygons.push([a1, a0, b1, b0]);
    }
  }

  for (let v = 0; v < V; v++) {
    const start = vertStartFace[v];
    if (!start) continue;

    const ringFaces = [];
    const ringPts = [];
    let curF = start.f;
    let curK = start.local;
    let guard = 0;

    while (guard++ < 12) {
      ringFaces.push(curF);
      ringPts.push(fp[curF][curK]);
      const prevV = faces[curF][(curK + 3) % 4];
      const next = halfEdge.get(`${v}_${prevV}`);
      if (!next || next.f === start.f) break;
      curF = next.f;
      curK = next.local;
    }

    const d = ringPts.length;
    if (d === 3 || d === 4) {
      rawPolygons.push(ringPts);
    } else if (d === 5) {
      let midIdx = -1;
      for (let i = 0; i < 5; i++) {
        const nPrev = faceNormals[ringFaces[(i + 4) % 5]];
        const nCur  = faceNormals[ringFaces[i]];
        const nNext = faceNormals[ringFaces[(i + 1) % 5]];
        if (nCur.dot(nPrev) > 0.99 && nCur.dot(nNext) > 0.99) {
          midIdx = i;
          break;
        }
      }
      if (midIdx !== -1) {
        const iPrev  = (midIdx + 4) % 5;
        const iNext  = (midIdx + 1) % 5;
        const iSide1 = (midIdx + 2) % 5;
        const iSide2 = (midIdx + 3) % 5;
        rawPolygons.push([ringPts[iPrev], ringPts[midIdx], ringPts[iNext]]);
        rawPolygons.push([ringPts[iNext], ringPts[iSide1], ringPts[iSide2], ringPts[iPrev]]);
      } else {
        rawPolygons.push(ringPts);
      }
    } else if (d === 6) {
      rawPolygons.push(ringPts);
    } else if (d > 6) {
      for (let i = 1; i < d - 1; i++) {
        rawPolygons.push([ringPts[0], ringPts[i], ringPts[i + 1]]);
      }
    }
  }

  return buildPolygonTopology(rawPolygons, { forceConvexOutward: false, weldPrecision: 1e4 });
}


// --- Custom Mesh Registry (Voxels, Polygons, Wavefront .OBJ) ---
export const CUSTOM_MESHES = {};

export function registerCustomMesh(spec) {
  if (!spec || !spec.id) return;
  CUSTOM_MESHES[spec.id] = spec;
  MESH_PRESETS[spec.id] = {
    id: spec.id,
    label: spec.title || spec.id,
    type: 'custom'
  };
}

export function parseObjToPolygons(objText) {
  const verts = [];
  const rawPolygons = [];
  const lines = String(objText || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === 'v' && parts.length >= 4) {
      verts.push(new THREE.Vector3(parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])));
    } else if (parts[0] === 'f' && parts.length >= 4) {
      const poly = [];
      for (let k = 1; k < parts.length; k++) {
        const rawIdx = parseInt(parts[k].split('/')[0], 10);
        if (!Number.isFinite(rawIdx)) continue;
        const idx = rawIdx < 0 ? verts.length + rawIdx : rawIdx - 1;
        if (verts[idx]) poly.push(verts[idx].clone());
      }
      if (poly.length >= 3) rawPolygons.push(poly);
    }
  }
  return rawPolygons;
}

export function buildTopologyFromCustomMesh(spec) {
  if (!spec) throw new Error('Missing mesh spec');
  let topo;
  if (spec.format === 'voxels') {
    const voxels = spec.voxels;
    if (!Array.isArray(voxels) || voxels.length === 0) throw new Error('voxels array is empty');
    const sub = Math.max(1, Math.min(4, parseInt(spec.sub, 10) || 1));
    if (spec.style === 'square') {
      topo = buildVoxelTopology(voxels, sub);
    } else {
      topo = buildBeveledVoxelTopology(voxels, sub);
    }
  } else if (spec.format === 'obj') {
    const rawPolygons = parseObjToPolygons(spec.obj || '');
    if (rawPolygons.length === 0) throw new Error('OBJ contains no valid faces');
    topo = buildPolygonTopology(rawPolygons, { forceConvexOutward: false, weldPrecision: 1e4 });
  } else if (spec.format === 'polygons') {
    const verts = (spec.vertices || []).map(v => new THREE.Vector3(v[0], v[1], v[2]));
    const rawPolygons = (spec.faces || [])
      .map(f => f.map(idx => verts[idx]).filter(Boolean))
      .filter(p => p.length >= 3);
    if (rawPolygons.length === 0) throw new Error('polygons mesh contains no valid faces');
    topo = buildPolygonTopology(rawPolygons, { forceConvexOutward: false, weldPrecision: 1e4 });
  } else if (spec.format === 'mesh_edit') {
    const baseId = spec.baseMesh || 'geo_180';
    topo = buildTopologyByPreset(baseId);
    applyMeshEdits(topo, spec.edits || []);
  } else {
    throw new Error(`Unsupported mesh format: ${spec.format}`);
  }
  topo.presetId = spec.id || 'custom';
  topo.presetLabel = spec.title || spec.id || 'Custom Mesh';
  return topo;
}

export function buildTopologyByPreset(presetId = 'geo_180') {
  if (CUSTOM_MESHES[presetId]) return buildTopologyFromCustomMesh(CUSTOM_MESHES[presetId]);
  const preset = MESH_PRESETS[presetId] || MESH_PRESETS.geo_180;
  let topo;
  if (preset.type === 'dodecahedron') {
    topo = buildDodecahedronTopology();
  } else if (preset.type === 'pentakis') {
    topo = buildPentakisDodecahedronTopology();
  } else if (preset.type === 'disdyakis_120') {
    topo = buildDisdyakisTriacontahedronTopology();
  } else if (preset.type === 'quad_cube') {
    topo = buildQuadCubeTopology(preset.segs);
  } else if (preset.type === 'bevel_cube') {
    topo = buildBeveledCubeTopology(preset.m);
  } else if (preset.type === 'voxel_sq') {
    topo = buildVoxelTopology(TETROMINO_VOXELS[preset.shape], preset.sub);
  } else if (preset.type === 'voxel_bv') {
    topo = buildBeveledVoxelTopology(TETROMINO_VOXELS[preset.shape], preset.sub);
  } else if (preset.type === 'torus') {
    topo = buildTorusTopology(preset.radialSegs, preset.tubularSegs);
  } else {
    topo = buildGeodesicTopology(preset.n);
  }
  topo.presetId = preset.id;
  topo.presetLabel = preset.label;
  return topo;
}


// =========================================================================
// TIERS 1-4: MESH INTROSPECTION, FACE ADDRESSING, GEOMETRY EDITS & VALIDATION
// =========================================================================

function polyTypeName(sides) {
  if (sides === 3) return 'triangle';
  if (sides === 4) return 'quad';
  if (sides === 5) return 'pentagon';
  if (sides === 6) return 'hexagon';
  return `${sides}-gon`;
}

function computeFaceMetrics(topo) {
  const { N, vertices, faces } = topo;
  const centroids = new Array(N);
  const normals = new Array(N);
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();

  for (let f = 0; f < N; f++) {
    const fv = faces[f];
    const c = new THREE.Vector3();
    for (let k = 0; k < fv.length; k++) c.add(vertices[fv[k]]);
    c.divideScalar(fv.length);
    centroids[f] = c;

    e1.subVectors(vertices[fv[1]], vertices[fv[0]]);
    e2.subVectors(vertices[fv[2]], vertices[fv[0]]);
    const n = new THREE.Vector3().crossVectors(e1, e2);
    if (n.lengthSq() > 1e-12) n.normalize();
    else n.copy(c).normalize();
    if (topo.faceOrientation && topo.faceOrientation[f] === -1) n.negate();
    normals[f] = n;
  }
  return { centroids, normals };
}

function getPentagonCaps(topo) {
  const caps = [];
  for (let v = 0; v < topo.vertices.length; v++) {
    const inc = topo.vertexFaces[v];
    if (inc.length === 5) {
      caps.push({
        vertexId: v,
        pos: topo.vertices[v],
        faces: inc.map(x => x.faceId)
      });
    }
  }
  return caps;
}

/**
 * Tier 2: Resolve any face selector into { faces: number[], faceRing: Map<faceId, ring>, center: Vector3 }.
 * Supported selectors:
 *   - { faces: [42, 43] }
 *   - { seedFace: 42, radius: 1, typeFilter: "triangle" }
 *   - { cap: "pentagon", nearestTo: [0,0,1], radius: 1 }
 *   - { type: "pentagon" | "triangle" | "quad" | "any", nearestTo: [0,0,1], radius: 0 }
 *   - { band: "equator", width: 0.14 }
 */
export function selectFaces(topo, sel = {}) {
  const { N, faceSides, faceAdj, vertices } = topo;
  const { centroids } = computeFaceMetrics(topo);
  const faceRing = new Map();
  let seedFaces = [];
  let center = new THREE.Vector3(0, 0, 0);

  if (Array.isArray(sel)) {
    seedFaces = sel.filter(f => Number.isInteger(f) && f >= 0 && f < N);
  } else if (Array.isArray(sel.faces)) {
    seedFaces = sel.faces.filter(f => Number.isInteger(f) && f >= 0 && f < N);
  } else if (sel.band === 'equator' || Array.isArray(sel.yRange)) {
    const halfW = typeof sel.width === 'number' ? sel.width * 0.5 : 0.08;
    const yMin = Array.isArray(sel.yRange) ? sel.yRange[0] : -halfW;
    const yMax = Array.isArray(sel.yRange) ? sel.yRange[1] : halfW;
    for (let f = 0; f < N; f++) {
      if (centroids[f].y >= yMin && centroids[f].y <= yMax) {
        seedFaces.push(f);
      }
    }
  } else if (sel.cap === 'pentagon' || (sel.type === 'pentagon' && !Array.from(faceSides).includes(5))) {
    // On pure-triangle geodesic spheres, "pentagon" refers to one of the 12 degree-5 pentagonal caps!
    const caps = getPentagonCaps(topo);
    if (caps.length > 0) {
      const target = Array.isArray(sel.nearestTo)
        ? new THREE.Vector3(sel.nearestTo[0], sel.nearestTo[1], sel.nearestTo[2]).normalize()
        : new THREE.Vector3(0, 0, 1);
      let bestCap = caps[0];
      let bestDot = -Infinity;
      for (const cap of caps) {
        const d = cap.pos.clone().normalize().dot(target);
        if (d > bestDot) { bestDot = d; bestCap = cap; }
      }
      seedFaces = bestCap.faces.slice();
      center.copy(bestCap.pos);
    }
  } else if (typeof sel.seedFace === 'number' && sel.seedFace >= 0 && sel.seedFace < N) {
    seedFaces = [sel.seedFace];
    center.copy(centroids[sel.seedFace]);
  } else if (Array.isArray(sel.nearestTo)) {
    const target = new THREE.Vector3(sel.nearestTo[0], sel.nearestTo[1], sel.nearestTo[2]).normalize();
    const wantType = sel.type && sel.type !== 'any' ? sel.type : null;
    let bestF = -1;
    let bestDot = -Infinity;
    for (let f = 0; f < N; f++) {
      if (wantType && polyTypeName(faceSides[f]) !== wantType) continue;
      const d = centroids[f].clone().normalize().dot(target);
      if (d > bestDot) { bestDot = d; bestF = f; }
    }
    if (bestF !== -1) {
      seedFaces = [bestF];
      center.copy(centroids[bestF]);
    }
  }

  // BFS expansion by radius
  const radius = Math.max(0, parseInt(sel.radius, 10) || 0);
  const queue = [];
  for (const f of seedFaces) {
    if (!faceRing.has(f)) {
      faceRing.set(f, 0);
      queue.push(f);
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const u = queue[i];
    const r = faceRing.get(u);
    if (r >= radius) continue;
    for (const v of faceAdj[u]) {
      if (!faceRing.has(v)) {
        faceRing.set(v, r + 1);
        queue.push(v);
      }
    }
  }

  let selected = Array.from(faceRing.keys());
  if (sel.typeFilter && sel.typeFilter !== 'any') {
    selected = selected.filter(f => polyTypeName(faceSides[f]) === sel.typeFilter);
  }
  if (center.lengthSq() < 1e-10 && selected.length > 0) {
    for (const f of selected) center.add(centroids[f]);
    center.divideScalar(selected.length);
  }

  return { faces: selected, faceRing, center };
}

function recomputeVertexNormalsInPlace(topo) {
  const { N, vertices, faces, vertexNormals } = topo;
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const cross = new THREE.Vector3();
  for (let v = 0; v < vertexNormals.length; v++) vertexNormals[v].set(0, 0, 0);
  for (let f = 0; f < N; f++) {
    const fv = faces[f];
    e1.subVectors(vertices[fv[1]], vertices[fv[0]]);
    e2.subVectors(vertices[fv[2]], vertices[fv[0]]);
    cross.crossVectors(e1, e2);
    if (cross.lengthSq() > 1e-12) cross.normalize();
    if (topo.faceOrientation && topo.faceOrientation[f] === -1) cross.negate();
    for (let k = 0; k < fv.length; k++) vertexNormals[fv[k]].add(cross);
  }
  for (let v = 0; v < vertexNormals.length; v++) {
    if (vertexNormals[v].lengthSq() > 1e-10) vertexNormals[v].normalize();
    else vertexNormals[v].copy(vertices[v]).normalize();
  }
}

/**
 * Tier 3: Deterministically apply declarative geometry/orientation edits to a topology.
 * Preserves exact face IDs and edge adjacency so puzzles, solver, and shakeup stay valid.
 */
export function applyMeshEdits(topo, edits = []) {
  if (!Array.isArray(edits) || edits.length === 0) return topo;
  if (!topo.faceOrientation) topo.faceOrientation = new Int8Array(topo.N).fill(1);

  for (const edit of edits) {
    if (!edit || !edit.op) continue;
    const selector = edit.select || edit;
    const { faces: selFaces, center } = selectFaces(topo, selector);
    if (selFaces.length === 0) continue;

    if (edit.op === 'flipNormals') {
      for (const f of selFaces) {
        topo.faceOrientation[f] = topo.faceOrientation[f] === -1 ? 1 : -1;
      }
      recomputeVertexNormalsInPlace(topo);
      continue;
    }

    if (edit.op === 'displace') {
      const amount = typeof edit.amount === 'number' ? edit.amount : -0.25;
      const falloff = edit.falloff || 'smooth';
      const along = edit.along || 'radial';
      const customAxis = Array.isArray(edit.axis)
        ? new THREE.Vector3(edit.axis[0], edit.axis[1], edit.axis[2]).normalize()
        : null;

      // Collect unique vertices belonging to selected faces & find boundary vertices
      const selFaceSet = new Set(selFaces);
      const vertSet = new Set();
      for (const f of selFaces) {
        for (const vi of topo.faces[f]) vertSet.add(vi);
      }

      const boundaryVerts = new Set();
      for (const vi of vertSet) {
        const inc = topo.vertexFaces[vi];
        if (inc.some(entry => !selFaceSet.has(entry.faceId))) {
          boundaryVerts.add(vi);
        }
      }

      // Compute average outward normal of the selected region (for along === 'normal')
      const { normals } = computeFaceMetrics(topo);
      const regionNormal = new THREE.Vector3();
      for (const f of selFaces) regionNormal.add(normals[f]);
      if (regionNormal.lengthSq() > 1e-10) regionNormal.normalize();
      else regionNormal.copy(center).normalize();

      // Compute max distance from region center for smooth/bowl/linear falloff
      let maxDist = 1e-6;
      const distMap = new Map();
      for (const vi of vertSet) {
        const d = topo.vertices[vi].distanceTo(center);
        distMap.set(vi, d);
        if (d > maxDist) maxDist = d;
      }

      const dir = new THREE.Vector3();
      for (const vi of vertSet) {
        // Keep outer rim anchored smoothly when using non-flat falloff
        if (falloff !== 'flat' && boundaryVerts.has(vi) && vertSet.size > boundaryVerts.size) {
          continue;
        }
        const t = Math.min(1, distMap.get(vi) / maxDist);
        let w = 1.0;
        if (falloff === 'linear') w = 1.0 - t;
        else if (falloff === 'smooth') w = 0.5 * (1.0 + Math.cos(Math.PI * t));
        else if (falloff === 'bowl') w = Math.sqrt(Math.max(0, 1.0 - t * t));

        if (along === 'axis' && customAxis) dir.copy(customAxis);
        else if (along === 'normal') dir.copy(regionNormal);
        else dir.copy(topo.vertices[vi]).normalize();

        topo.vertices[vi].addScaledVector(dir, amount * w);
      }
      recomputeVertexNormalsInPlace(topo);
    }
  }
  return topo;
}

/**
 * Tier 4: Validate topology health (connectivity, open edges, degenerate faces, flipped count).
 */
export function validateMeshTopology(topo) {
  const { N, M, vertices, faces, edgeFaces, faceAdj } = topo;
  let openEdges = 0;
  for (let e = 0; e < M; e++) if (edgeFaces[e][1] === -1) openEdges++;

  // BFS connectivity check
  const vis = new Uint8Array(N);
  let reached = 0;
  if (N > 0) {
    const q = [0];
    vis[0] = 1;
    reached = 1;
    for (let i = 0; i < q.length; i++) {
      for (const nb of faceAdj[q[i]]) {
        if (!vis[nb]) { vis[nb] = 1; reached++; q.push(nb); }
      }
    }
  }

  let degenerateFaces = 0;
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), cr = new THREE.Vector3();
  for (let f = 0; f < N; f++) {
    const fv = faces[f];
    e1.subVectors(vertices[fv[1]], vertices[fv[0]]);
    e2.subVectors(vertices[fv[2]], vertices[fv[0]]);
    if (cr.crossVectors(e1, e2).lengthSq() < 1e-10) degenerateFaces++;
  }

  let flippedFaces = 0;
  if (topo.faceOrientation) {
    for (let f = 0; f < N; f++) if (topo.faceOrientation[f] === -1) flippedFaces++;
  }

  return {
    ok: N > 0 && reached === N && degenerateFaces === 0,
    faces: N,
    edges: M,
    connected: reached === N,
    openEdges,
    degenerateFaces,
    flippedFaces
  };
}

/**
 * Tier 1: Rich introspection JSON for the Local AI Architect.
 */
export function introspectTopology(topo, opts = {}) {
  const { centroids, normals } = computeFaceMetrics(topo);
  const polygonTypes = {};
  for (let f = 0; f < topo.N; f++) {
    const tn = polyTypeName(topo.faceSides[f]);
    polygonTypes[tn] = (polygonTypes[tn] || 0) + 1;
  }

  const pentagonCaps = getPentagonCaps(topo).map(c => ({
    vertexId: c.vertexId,
    pos: [+c.pos.x.toFixed(4), +c.pos.y.toFixed(4), +c.pos.z.toFixed(4)],
    faces: c.faces
  }));

  const makeFaceRec = (f) => ({
    id: f,
    type: polyTypeName(topo.faceSides[f]),
    sides: topo.faceSides[f],
    centroid: [+centroids[f].x.toFixed(4), +centroids[f].y.toFixed(4), +centroids[f].z.toFixed(4)],
    normal: [+normals[f].x.toFixed(4), +normals[f].y.toFixed(4), +normals[f].z.toFixed(4)],
    orientation: (topo.faceOrientation && topo.faceOrientation[f] === -1) ? 'in' : 'out',
    neighbors: topo.faceAdj[f]
  });

  let facesOut = [];
  if (opts.query) {
    const sel = selectFaces(topo, opts.query);
    facesOut = sel.faces.map(makeFaceRec);
  } else if (opts.includeFaces || topo.N <= 60) {
    for (let f = 0; f < topo.N; f++) facesOut.push(makeFaceRec(f));
  } else {
    for (let f = 0; f < Math.min(12, topo.N); f++) facesOut.push(makeFaceRec(f));
  }

  return {
    meshId: topo.presetId || 'custom',
    faceCount: topo.N,
    vertexCount: topo.vertices.length,
    edgeCount: topo.M,
    polygonTypes,
    pentagonCaps,
    hexCapCount: topo.hexVertices.length,
    health: validateMeshTopology(topo),
    facesReturned: facesOut.length,
    faces: facesOut
  };
}
