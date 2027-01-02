// Graft: swap one side of a ring in the current mesh for one side of a ring in a donor mesh.
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
const key = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);

// Split faces along the ring; return one side and its boundary loop, ordered as its faces run.
function side(mesh, ring, which) {
  const set = new Set(ring), F = mesh.faces, edges = new Map(), cut = new Set(), deg = new Map();
  F.forEach((f, fi) => f.forEach((a, i) => {
    const k = key(a, f[(i + 1) % f.length]);
    if (!edges.has(k)) edges.set(k, []);
    edges.get(k).push(fi);
  }));
  for (const k of edges.keys()) {
    const [a, b] = k.split(',').map(Number);
    if (set.has(a) && set.has(b)) { cut.add(k); for (const v of [a, b]) deg.set(v, (deg.get(v) || 0) + 1); }
  }
  if (set.size < 3 || [...set].some((v) => deg.get(v) !== 2)) throw new Error('Selection is not a clean ring (each node needs exactly 2 ring neighbours).');
  const seen = new Set(), parts = [];
  F.forEach((_, start) => {
    if (seen.has(start)) return;
    const part = [start]; seen.add(start);
    for (let i = 0; i < part.length; i++) {
      const f = F[part[i]];
      f.forEach((a, j) => {
        const k = key(a, f[(j + 1) % f.length]);
        if (cut.has(k)) return;
        for (const n of edges.get(k)) if (!seen.has(n)) { seen.add(n); part.push(n); }
      });
    }
    parts.push(part);
  });
  if (parts.length !== 2) throw new Error(`Ring splits the mesh into ${parts.length} part(s); it must be 2.`);
  parts.sort((a, b) => a.length - b.length);
  const faces = new Set(parts[which === 'larger' ? 1 : 0]), next = new Map();
  for (const fi of faces) F[fi].forEach((a, i) => {
    const b = F[fi][(i + 1) % F[fi].length];
    if (cut.has(key(a, b))) next.set(a, b);
  });
  const loop = [ring[0]];
  while (next.has(loop.at(-1)) && next.get(loop.at(-1)) !== loop[0] && loop.length <= set.size) loop.push(next.get(loop.at(-1)));
  if (loop.length !== set.size) throw new Error('Selection must be a single ring.');
  return { faces, loop };
}

function frame(points) {
  const c = [0, 1, 2].map((i) => points.reduce((s, p) => s + p[i], 0) / points.length);
  let n = [0, 0, 0];
  points.forEach((p, i) => { const x = cross(sub(p, c), sub(points[(i + 1) % points.length], c)); n = n.map((v, j) => v + x[j]); });
  return { c, n: unit(n), s: points.reduce((s, p) => s + Math.hypot(...sub(p, c)), 0) / points.length };
}
const basis = (f, p) => { const d = sub(p, f.c), h = dot(d, f.n); const u = unit(d.map((x, i) => x - h * f.n[i])); return [u, cross(f.n, u), f.n]; };

export function graft(target, targetRing, donor, donorRing, replace = 'smaller', take = 'smaller') {
  if (targetRing.length !== donorRing.length) throw new Error(`Ring sizes differ: ${targetRing.length} here, ${donorRing.length} in donor.`);
  const t = side(target, targetRing, replace), d = side(donor, donorRing, take), N = t.loop.length;
  const tp = t.loop.map((v) => target.vertices[v]), dp = d.loop.map((v) => donor.vertices[v]);
  const ft = frame(tp), fd = frame(dp), bd = basis(fd, dp[0]);
  let best;
  for (let k = 0; k < N; k++) { // try every rotation, keep the least twisted fit
    const bt = basis(ft, tp[k]);
    const map = (p) => {
      const local = bd.map((a) => dot(sub(p, fd.c), a) * ft.s / fd.s);
      return ft.c.map((c, i) => c + bt[0][i] * local[0] + bt[1][i] * local[1] + bt[2][i] * local[2]);
    };
    const err = dp.reduce((s, p, i) => s + Math.hypot(...sub(map(p), tp[(i + k) % N])) ** 2, 0);
    if (!best || err < best.err) best = { err, k, map };
  }
  const vertices = [], ids = new Map(), dIds = new Map(d.loop.map((v, i) => [v, t.loop[(i + best.k) % N]]));
  const use = (v) => { if (!ids.has(v)) { ids.set(v, vertices.length); vertices.push(target.vertices[v]); } return ids.get(v); };
  const faces = target.faces.filter((_, i) => !t.faces.has(i)).map((f) => f.map(use));
  const added = new Map();
  for (const fi of d.faces) faces.push(donor.faces[fi].map((v) => {
    if (dIds.has(v)) return use(dIds.get(v));
    if (!added.has(v)) { added.set(v, vertices.length); vertices.push(best.map(donor.vertices[v])); }
    return added.get(v);
  }));
  return { vertices, faces, remap: ids };
}

// Minimizable donor viewer. host.get() -> {vertices, faces, ring}; host.apply(result).
export function mountGraftPanel(host) {
  const el = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; };
  const win = el(`<div style="position:fixed;left:12px;bottom:12px;z-index:9000;width:300px;background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:10px;font:12px sans-serif">
    <div id="gh" style="padding:6px 10px;cursor:pointer">⧉ Graft from mesh ▸</div>
    <div id="gb" style="padding:0 8px 8px;display:none;gap:6px">
      <select id="gm"></select><canvas width="284" height="220" style="background:#020617;touch-action:none"></canvas>
      <select id="gs"></select>
      <label>Take from donor <select id="gt"><option>smaller</option><option>larger</option></select> side</label>
      <label>Replace here <select id="gr"><option>smaller</option><option>larger</option></select> side</label>
      <button id="go" style="color:#e2e8f0;background:#065f46;border-radius:6px;padding:5px">Graft onto selection A</button>
      <div id="gmsg"></div></div></div>`);
  document.body.appendChild(win);
  const $ = (s) => win.querySelector(s), cv = $('canvas'), g = cv.getContext('2d');
  for (const s of win.querySelectorAll('select')) Object.assign(s.style, { background: '#1e293b', color: '#e2e8f0' });
  let donor = null, yaw = 0.6, pitch = 0.4, drag = null, space = false, panX = 0, panY = 0;
  window.addEventListener('keydown', (e) => { if (e.code === 'Space') space = true; }, true);
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') space = false; }, true);
  window.addEventListener('blur', () => { space = false; });
  const say = (m) => { $('#gmsg').textContent = m; };
  const ring = () => donor?.namedSets?.[$('#gs').value] || [];
  const json = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };

  function draw() {
    g.clearRect(0, 0, cv.width, cv.height);
    if (!donor) return;
    const c = [0, 1, 2].map((i) => donor.vertices.reduce((s, p) => s + p[i], 0) / donor.vertices.length);
    const R = Math.max(...donor.vertices.map((p) => Math.hypot(...sub(p, c)))) || 1;
    const P = donor.vertices.map((p) => {
      const [x, y, z] = sub(p, c), x1 = x * Math.cos(yaw) + z * Math.sin(yaw), z1 = z * Math.cos(yaw) - x * Math.sin(yaw);
      return [panX + 142 + x1 / R * 100, panY + 110 - (y * Math.cos(pitch) - z1 * Math.sin(pitch)) / R * 100, y * Math.sin(pitch) + z1 * Math.cos(pitch)];
    });
    const depth = (f) => f.reduce((s, v) => s + P[v][2], 0) / f.length;
    g.strokeStyle = '#64748b'; g.fillStyle = '#1e3a5f';
    for (const f of [...donor.faces].sort((a, b) => depth(a) - depth(b))) {
      g.beginPath(); f.forEach((v) => g.lineTo(P[v][0], P[v][1])); g.closePath(); g.fill(); g.stroke();
    }
    g.fillStyle = '#fbbf24';
    for (const v of ring()) g.fillRect(P[v][0] - 2.5, P[v][1] - 2.5, 5, 5);
  }
  async function load() {
    donor = await json(`/api/meshes/${$('#gm').value}`).then((j) => j.mesh || j.object || j);
    if (!donor.faces) { donor = null; draw(); throw new Error('Donor has no polygon data.'); }
    const names = Object.keys(donor.namedSets || {});
    $('#gs').replaceChildren(...names.map((n) => new Option(`${n} (${donor.namedSets[n].length})`, n)));
    say(names.length ? '' : 'Donor has no named sets: open it, name a ring, save.');
    draw();
  }
  const run = (fn) => async () => { try { await fn(); } catch (e) { say(e.message); } };
  let open = false, moved = false, grab = null;
  async function refresh() { // rebuild menus, keeping the current choices
    const mesh = $('#gm').value, set = $('#gs').value, list = (await json('/api/meshes')).meshes;
    $('#gm').replaceChildren(...list.map((m) => new Option(m.title || m.id, m.id)));
    if (list.some((m) => m.id === mesh)) $('#gm').value = mesh;
    if (!list.length) { donor = null; $('#gs').replaceChildren(); draw(); return; }
    await load();
    if (donor.namedSets?.[set]) { $('#gs').value = set; draw(); }
  }
  const head = $('#gh');
  head.style.touchAction = 'none';
  head.onpointerdown = (e) => {
    const r = win.getBoundingClientRect();
    grab = { x: e.clientX, y: e.clientY, l: r.left, t: r.top }; moved = false;
    head.setPointerCapture(e.pointerId);
  };
  head.onpointermove = (e) => {
    if (!grab) return;
    const dx = e.clientX - grab.x, dy = e.clientY - grab.y;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true;
    Object.assign(win.style, { bottom: 'auto', left: `${Math.max(0, Math.min(innerWidth - 80, grab.l + dx))}px`,
      top: `${Math.max(0, Math.min(innerHeight - 30, grab.t + dy))}px` });
  };
  head.onpointerup = run(async () => {
    grab = null;
    if (moved) return;
    open = !open;
    $('#gb').style.display = open ? 'grid' : 'none';
    head.textContent = `⧉ Graft from mesh ${open ? '▾' : '▸'}`;
    const r = win.getBoundingClientRect(); // keep an expanded panel on screen
    if (r.bottom > innerHeight) win.style.top = `${Math.max(0, innerHeight - r.height)}px`;
    if (open) await refresh();
  });
  window.addEventListener('net3:mesh-updated', run(async () => { if (open) await refresh(); }));
  $('#gm').onchange = run(load);
  $('#gs').onchange = draw;
  $('#go').onclick = run(() => {
    if (!donor) throw new Error('Pick a donor mesh first.');
    const t = host.get();
    host.apply(graft(t, t.ring, donor, ring(), $('#gr').value, $('#gt').value));
    say('Grafted. Ctrl+Z undoes it.');
  });
  cv.onpointerdown = (e) => { drag = e; cv.setPointerCapture(e.pointerId); };
  cv.onpointerup = () => { drag = null; };
  cv.onpointermove = (e) => { if (!drag) return; const dx = e.clientX - drag.clientX, dy = e.clientY - drag.clientY; if (space) { panX += dx; panY += dy; } else { yaw += dx / 80; pitch += dy / 80; } drag = e; draw(); };
}
