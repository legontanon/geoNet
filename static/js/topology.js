// Generic BufferGeometry -> Net3 topology builder + procedural polyhedra & torus presets.

export const MESH_PRESETS = {
  ico_20:    { id: 'ico_20',    label: 'Icosahedron (20)', type: 'geodesic', n: 1 },
  cube_48:   { id: 'cube_48',   label: 'Cube (48)',        type: 'cube',     segs: 2 },
  geo_80:    { id: 'geo_80',    label: 'Geodesic (80)',    type: 'geodesic', n: 2 },
  torus_144: { id: 'torus_144', label: 'Torus (144)',      type: 'torus',    radialSegs: 6, tubularSegs: 12 },
  geo_180:   { id: 'geo_180',   label: 'Geodesic (180)',   type: 'geodesic', n: 3 },
  geo_320:   { id: 'geo_320',   label: 'Geodesic (320)',   type: 'geodesic', n: 4 }
};

/**
 * Convert any triangulated THREE.BufferGeometry into a Net3 face-edge topology.
 * Normalizes the mesh to unit bounding radius centered at (0, 0, 0), welds shared
 * vertices, computes smooth outward vertex normals, and detects degree-6 vertices.
 */
export function meshToTopology(geometry, opts = {}) {
  const { forceConvexOutward = false, weldPrecision = 1e4 } = opts;
  const posAttr = geometry.attributes.position;
  const indexAttr = geometry.index;

  // Compute bounding sphere to center and normalize to unit radius
  geometry.computeBoundingSphere();
  const center = geometry.boundingSphere ? geometry.boundingSphere.center.clone() : new THREE.Vector3();
  const radius = (geometry.boundingSphere && geometry.boundingSphere.radius > 1e-6)
    ? geometry.boundingSphere.radius
    : 1.0;

  const vertices = [];
  const vertMap = new Map();
  const tmpP = new THREE.Vector3();

  function getWeldedVertex(rawIdx) {
    tmpP.fromBufferAttribute(posAttr, rawIdx).sub(center).divideScalar(radius);
    const key = `${Math.round(tmpP.x * weldPrecision)},${Math.round(tmpP.y * weldPrecision)},${Math.round(tmpP.z * weldPrecision)}`;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = vertices.length;
      vertices.push(tmpP.clone());
      vertMap.set(key, idx);
    }
    return idx;
  }

  const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(posAttr.count / 3);
  const faces = [];

  for (let t = 0; t < triCount; t++) {
    const a = indexAttr ? indexAttr.getX(t * 3)     : t * 3;
    const b = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const c = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
    const v0 = getWeldedVertex(a);
    const v1 = getWeldedVertex(b);
    const v2 = getWeldedVertex(c);
    // Skip degenerate sliver triangles collapsed by welding
    if (v0 === v1 || v1 === v2 || v2 === v0) continue;
    faces.push([v0, v1, v2]);
  }

  const tmpE1 = new THREE.Vector3();
  const tmpE2 = new THREE.Vector3();
  const tmpCross = new THREE.Vector3();
  const tmpCent = new THREE.Vector3();

  if (forceConvexOutward) {
    for (let f = 0; f < faces.length; f++) {
      const [v0, v1, v2] = faces[f];
      tmpE1.subVectors(vertices[v1], vertices[v0]);
      tmpE2.subVectors(vertices[v2], vertices[v0]);
      tmpCross.crossVectors(tmpE1, tmpE2);
      tmpCent.copy(vertices[v0]).add(vertices[v1]).add(vertices[v2]);
      if (tmpCross.dot(tmpCent) < 0) faces[f] = [v0, v2, v1];
    }
  }

  const N = faces.length;
  const faceEdges = Array.from({ length: N }, () => [-1, -1, -1]);
  const edgeFaces = [];
  const edgeLocalIdx = [];
  const edgeKeyMap = new Map();

  for (let f = 0; f < N; f++) {
    const fv = faces[f];
    for (let local = 0; local < 3; local++) {
      const u = fv[local];
      const v = fv[(local + 1) % 3];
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
    for (let k = 0; k < 3; k++) {
      const e = faceEdges[f][k];
      const other = edgeFaces[e][0] === f ? edgeFaces[e][1] : edgeFaces[e][0];
      if (other !== -1) neighbors.push(other);
    }
    return neighbors;
  });

  // Compute smooth outward vertex normals and incident face lists
  const vertexFaces = Array.from({ length: vertices.length }, () => []);
  const vertexNormals = Array.from({ length: vertices.length }, () => new THREE.Vector3());

  for (let f = 0; f < N; f++) {
    const [v0, v1, v2] = faces[f];
    tmpE1.subVectors(vertices[v1], vertices[v0]);
    tmpE2.subVectors(vertices[v2], vertices[v0]);
    tmpCross.crossVectors(tmpE1, tmpE2).normalize();
    for (let corner = 0; corner < 3; corner++) {
      const vi = faces[f][corner];
      vertexFaces[vi].push({ faceId: f, corner });
      vertexNormals[vi].add(tmpCross);
    }
  }
  for (let v = 0; v < vertexNormals.length; v++) {
    if (vertexNormals[v].lengthSq() > 1e-10) vertexNormals[v].normalize();
    else vertexNormals[v].copy(vertices[v]).normalize();
  }

  // Degree-6 vertices (where 6 triangles meet) receive interactive hex-flip buttons
  const hexVertices = [];
  const faceHexButtons = Array.from({ length: N }, () => []);
  for (let v = 0; v < vertices.length; v++) {
    if (vertexFaces[v].length === 6) {
      const hexIdx = hexVertices.length;
      hexVertices.push(v);
      for (const entry of vertexFaces[v]) {
        faceHexButtons[entry.faceId].push(hexIdx);
      }
    }
  }

  return {
    N, M, vertices, vertexNormals, faces, faceEdges, edgeFaces, edgeLocalIdx,
    faceAdj, vertexFaces, hexVertices, faceHexButtons
  };
}

export function buildGeodesicTopology(n) {
  const phi = (1 + Math.sqrt(5)) / 2;
  const rawVerts = [
    [-1,  phi, 0], [ 1,  phi, 0], [-1, -phi, 0], [ 1, -phi, 0],
    [ 0, -1,  phi], [ 0,  1,  phi], [ 0, -1, -phi], [ 0,  1, -phi],
    [ phi, 0, -1], [ phi, 0,  1], [-phi, 0, -1], [-phi, 0,  1]
  ].map(v => {
    const len = Math.hypot(v[0], v[1], v[2]);
    return new THREE.Vector3(v[0] / len, v[1] / len, v[2] / len);
  });

  const icoFaces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
  ];

  const pos = [];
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
        const p0 = grid[i][j], p1 = grid[i + 1][j], p2 = grid[i][j + 1];
        pos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
        if (i + j < n - 1) {
          const q0 = grid[i + 1][j], q1 = grid[i + 1][j + 1], q2 = grid[i][j + 1];
          pos.push(q0.x, q0.y, q0.z, q1.x, q1.y, q1.z, q2.x, q2.y, q2.z);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const topo = meshToTopology(geo, { forceConvexOutward: true, weldPrecision: 1e5 });
  geo.dispose();
  return topo;
}

export function buildCubeTopology(segs = 2) {
  const geo = new THREE.BoxGeometry(2, 2, 2, segs, segs, segs);
  const topo = meshToTopology(geo, { forceConvexOutward: true, weldPrecision: 1e4 });
  geo.dispose();
  return topo;
}

export function buildTorusTopology(radialSegs = 6, tubularSegs = 12) {
  const geo = new THREE.TorusGeometry(1.0, 0.44, radialSegs, tubularSegs);
  const topo = meshToTopology(geo, { forceConvexOutward: false, weldPrecision: 1e4 });
  geo.dispose();
  return topo;
}

export function buildTopologyByPreset(presetId = 'geo_180') {
  const preset = MESH_PRESETS[presetId] || MESH_PRESETS.geo_180;
  let topo;
  if (preset.type === 'cube') {
    topo = buildCubeTopology(preset.segs);
  } else if (preset.type === 'torus') {
    topo = buildTorusTopology(preset.radialSegs, preset.tubularSegs);
  } else {
    topo = buildGeodesicTopology(preset.n);
  }
  topo.presetId = preset.id;
  topo.presetLabel = preset.label;
  return topo;
}
