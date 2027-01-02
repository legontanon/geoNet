// Runs model-written mesh code in a worker inside an opaque-origin iframe with no network.
const LIBS = ['https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/mathjs/11.8.0/math.min.js'];

const WORKER = `
// loft(rings): rings = arrays of [x,y,z] with equal length, in order along the shape. Returns a closed mesh.
function loft(rings) {
  const n = rings[0].length;
  if (rings.some(r => r.length !== n)) throw new Error('loft: all rings need the same point count');
  const vertices = rings.flat(), faces = [], id = (i, j) => i * n + j % n;
  for (let i = 0; i + 1 < rings.length; i++)
    for (let j = 0; j < n; j++) faces.push([id(i, j), id(i, j + 1), id(i + 1, j + 1), id(i + 1, j)]);
  for (const [i, flip] of [[0, true], [rings.length - 1, false]]) {
    const c = vertices.push([0, 1, 2].map(k => rings[i].reduce((s, p) => s + p[k], 0) / n)) - 1;
    for (let j = 0; j < n; j++) faces.push(flip ? [c, id(i, j + 1), id(i, j)] : [c, id(i, j), id(i, j + 1)]);
  }
  return { vertices, faces };
}
function clean(out) { // accept {vertices,faces} or a THREE geometry; weld, drop slivers, face outward
  if (out && out.attributes) {
    const p = out.attributes.position, idx = out.index ? out.index.array : [...Array(p.count).keys()];
    out = { vertices: [...Array(p.count).keys()].map(i => [p.getX(i), p.getY(i), p.getZ(i)]),
      faces: Array.from({ length: idx.length / 3 }, (_, t) => [idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]]) };
  }
  if (!out || !out.vertices || !out.faces) throw new Error('return {vertices, faces} or a THREE geometry');
  const ids = new Map(), V = [], F = [];
  const map = out.vertices.map(v => {
    if (!v.every(Number.isFinite)) throw new Error('non-finite vertex');
    const k = v.map(x => Math.round(x * 1e4)).join();
    if (!ids.has(k)) ids.set(k, V.push([v[0], v[1], v[2]]) - 1);
    return ids.get(k);
  });
  let vol = 0;
  for (const f of out.faces) {
    const g = f.map(i => map[i]).filter((v, i, a) => v !== undefined && v !== a[(i + 1) % a.length]);
    if (new Set(g).size < 3) continue;
    F.push(g);
    const [a, ...rest] = g.map(i => V[i]);
    for (let i = 0; i + 1 < rest.length; i++) {
      const b = rest[i], c = rest[i + 1];
      vol += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    }
  }
  if (F.length > 2000) throw new Error(F.length + ' faces; keep it under 2000');
  return { vertices: V, faces: vol < 0 ? F.map(f => f.reverse()) : F };
}
onmessage = e => {
  try {
    importScripts(...e.data.libs);
    postMessage({ mesh: clean(new Function('THREE', 'math', 'loft', e.data.code)(self.THREE, self.math, loft)) });
  } catch (err) { postMessage({ error: String(err.message || err) }); }
};`;

export function runMeshCode(code, timeoutMs = 10000) {
  const frame = document.createElement('iframe');
  frame.sandbox = 'allow-scripts';
  frame.style.display = 'none';
  const boot = `onmessage = e => {
    const w = new Worker(URL.createObjectURL(new Blob([e.data.worker], { type: 'text/javascript' })));
    w.onmessage = m => parent.postMessage(m.data, '*');
    w.onerror = m => parent.postMessage({ error: m.message || 'worker failed' }, '*');
    w.postMessage(e.data);
  };`;
  frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; worker-src blob:; script-src 'unsafe-inline' 'unsafe-eval' blob: https://cdnjs.cloudflare.com"><script>${boot}<\/script>`;
  return new Promise((resolve, reject) => {
    const done = (fn, v) => { clearTimeout(timer); window.removeEventListener('message', onMsg); frame.remove(); fn(v); };
    const onMsg = e => {
      if (e.source !== frame.contentWindow) return;
      if (e.data.error) done(reject, new Error(e.data.error)); else done(resolve, e.data.mesh);
    };
    const timer = setTimeout(() => done(reject, new Error(`timed out after ${timeoutMs / 1000}s`)), timeoutMs);
    window.addEventListener('message', onMsg);
    frame.onload = () => frame.contentWindow.postMessage({ worker: WORKER, code, libs: LIBS }, '*');
    document.body.appendChild(frame);
  });
}
