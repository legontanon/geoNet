// Geodesic icosahedron subdivision, CCW face-edge adjacency, and degree-6 hexagon vertices.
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

  const vertices = [];
  const vertMap = new Map();
  function getWeldedVertex(vec) {
    const u = vec.clone().normalize();
    const key = `${Math.round(u.x * 1e5)},${Math.round(u.y * 1e5)},${Math.round(u.z * 1e5)}`;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = vertices.length;
      vertices.push(u);
      vertMap.set(key, idx);
    }
    return idx;
  }

  const faces = [];
  for (const [a, b, c] of icoFaces) {
    const va = rawVerts[a], vb = rawVerts[b], vc = rawVerts[c];
    const grid = [];
    for (let i = 0; i <= n; i++) {
      grid[i] = [];
      for (let j = 0; j <= n - i; j++) {
        const k = n - i - j;
        const p = new THREE.Vector3()
          .addScaledVector(va, k / n)
          .addScaledVector(vb, i / n)
          .addScaledVector(vc, j / n);
        grid[i][j] = getWeldedVertex(p);
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n - i; j++) {
        faces.push([grid[i][j], grid[i + 1][j], grid[i][j + 1]]);
        if (i + j < n - 1) {
          faces.push([grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]]);
        }
      }
    }
  }

  const tmpE1 = new THREE.Vector3();
  const tmpE2 = new THREE.Vector3();
  const tmpCross = new THREE.Vector3();
  const tmpCent = new THREE.Vector3();
  for (let f = 0; f < faces.length; f++) {
    const [v0, v1, v2] = faces[f];
    tmpE1.subVectors(vertices[v1], vertices[v0]);
    tmpE2.subVectors(vertices[v2], vertices[v0]);
    tmpCross.crossVectors(tmpE1, tmpE2);
    tmpCent.copy(vertices[v0]).add(vertices[v1]).add(vertices[v2]);
    if (tmpCross.dot(tmpCent) < 0) faces[f] = [v0, v2, v1];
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
      } else {
        edgeFaces[e][1] = f;
        edgeLocalIdx[e][1] = local;
      }
      faceEdges[f][local] = e;
    }
  }

  const M = edgeFaces.length;
  const faceAdj = Array.from({ length: N }, (_, f) =>
    faceEdges[f].map(e => (edgeFaces[e][0] === f ? edgeFaces[e][1] : edgeFaces[e][0]))
  );

  const vertexFaces = Array.from({ length: vertices.length }, () => []);
  for (let f = 0; f < N; f++) {
    const fv = faces[f];
    for (let corner = 0; corner < 3; corner++) {
      vertexFaces[fv[corner]].push({ faceId: f, corner });
    }
  }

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
    N, M, vertices, faces, faceEdges, edgeFaces, edgeLocalIdx,
    faceAdj, vertexFaces, hexVertices, faceHexButtons
  };
}
