// Net3 hex-flip rule: a vertex shared by exactly six triangles gets a flip button
// that rotates the surrounding hexagon. Game-specific, so it lives outside topology.js.

export function findHexFlipVertices(topo) {
  const { N, vertexFaces, faceSides } = topo;
  const vertices = [];
  const faceButtons = Array.from({ length: N }, () => []);
  for (let v = 0; v < vertexFaces.length; v++) {
    const inc = vertexFaces[v];
    if (inc.length === 6 && inc.every(entry => faceSides[entry.faceId] === 3)) {
      const hexIdx = vertices.length;
      vertices.push(v);
      for (const entry of inc) faceButtons[entry.faceId].push(hexIdx);
    }
  }
  return { vertices, faceButtons };
}
