import { scoreDifficulty } from './solver.js';

let allRuns = [];
let localCache = new Map(); // attempt_id -> full record (when loaded from local file)
let isLocalMode = false;
let selectedId = null;
let sortKey = 'started_epoch_ms';
let sortDir = -1;

const elSource = document.getElementById('source-label');
const elStatus = document.getElementById('status-msg');
const elTbody = document.getElementById('runs-tbody');
const elScatter = document.getElementById('scatter-wrap');
const elTimeline = document.getElementById('timeline-wrap');
const elTimelineTitle = document.getElementById('timeline-title');
const elRunDetail = document.getElementById('run-detail');

const elFilterOutcome = document.getElementById('filter-outcome');
const elFilterSize = document.getElementById('filter-size');
const elFilterTier = document.getElementById('filter-tier');

function fmtDuration(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function median(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function normalizeRun(rec) {
  const m = rec.model || {};
  const s = m.solver || {};
  const met = rec.metrics || {};
  const faces = m.faces || 180;
  const edges = m.edges || Math.round(faces * 1.5);
  const diff = m.difficulty || scoreDifficulty(faces, edges, {
    no_lookahead_unknowns: s.no_lookahead_unknowns || 0,
    prop_passes: s.prop_passes || 0,
    spec_prop_passes: s.spec_prop_passes || 0,
    lookahead_checks: s.lookahead_checks || 0
  });
  const activeMs = met.active_ms ?? met.wall_ms ?? 0;
  const orbitMs = met.orbit_ms ?? 0;
  const rotations = met.rotations_raw ?? 0;
  const optCcw = m.optimal_clicks_d0_ccw || null;
  const poweredPeak = met.powered_peak ?? met.powered_end ?? 0;

  return {
    raw: rec,
    attempt_id: rec.attempt_id || String(rec._idx ?? Math.random()),
    started_at: rec.started_at || '',
    started_epoch_ms: rec.started_epoch_ms || (rec.started_at ? Date.parse(rec.started_at) : 0),
    seed: m.seed || '—',
    faces,
    edges,
    outcome: rec.outcome || 'unknown',
    abandon_reason: rec.abandon_reason || null,
    diff,
    diff_score: diff.score,
    tier: diff.tier,
    solver: s,
    active_ms: activeMs,
    rotations,
    opt_ccw: optCcw,
    rot_ratio: optCcw ? rotations / optCcw : null,
    hex_flips: met.hex_flips ?? 0,
    wrong_locks: met.locks_wrong ?? 0,
    locks_raw: met.locks_raw ?? 0,
    orbit_ms: orbitMs,
    orbit_pct: activeMs > 0 ? (orbitMs / activeMs) * 100 : 0,
    powered_peak: poweredPeak,
    powered_pct: faces > 0 ? (poweredPeak / faces) * 100 : 0,
    loop_peak: met.loop_edges_peak ?? 0
  };
}

function getFilteredRuns() {
  const outF = elFilterOutcome.value;
  const sizeF = elFilterSize.value;
  const tierF = elFilterTier.value;
  return allRuns.filter(r => {
    if (outF !== 'all' && r.outcome !== outF) return false;
    if (sizeF !== 'all' && String(r.faces) !== sizeF) return false;
    if (tierF !== 'all' && r.tier !== tierF) return false;
    return true;
  });
}

function tierBadgeHtml(tier, score) {
  const map = {
    Easy:   'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    Medium: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
    Hard:   'bg-amber-500/15 text-amber-300 border-amber-500/35',
    Brutal: 'bg-rose-500/15 text-rose-300 border-rose-500/40'
  };
  const cls = map[tier] || 'bg-slate-700/40 text-slate-300 border-slate-600/40';
  return `<span class="px-2 py-0.5 rounded-full border text-[11px] ${cls}">${tier} · ${score.toFixed(1)}</span>`;
}

function renderKPIs(runs) {
  const total = runs.length;
  const solved = runs.filter(r => r.outcome === 'solved');
  const aband = runs.filter(r => r.outcome === 'abandoned');
  const clean = runs.filter(r => r.wrong_locks < 10);
  const cleanSolved = clean.filter(r => r.outcome === 'solved');

  document.getElementById('kpi-total').textContent = String(total);
  document.getElementById('kpi-split').textContent = `${solved.length} solved · ${aband.length} aband`;
  document.getElementById('kpi-winrate').textContent = total ? `${((solved.length / total) * 100).toFixed(0)}%` : '—';
  document.getElementById('kpi-clean-wr').textContent = clean.length
    ? `clean (<10 WL): ${((cleanSolved.length / clean.length) * 100).toFixed(0)}%`
    : 'clean (<10 WL): —';

  const medTime = median(solved.map(r => r.active_ms));
  const medOrbit = median(runs.map(r => r.orbit_pct));
  document.getElementById('kpi-time').textContent = fmtDuration(medTime);
  document.getElementById('kpi-orbit').textContent = medOrbit != null ? `orbit share: ${medOrbit.toFixed(0)}%` : 'orbit share: —';

  const medRot = median(solved.map(r => r.rotations));
  const ratios = solved.map(r => r.rot_ratio).filter(v => v != null);
  const medRatio = median(ratios);
  document.getElementById('kpi-rot').textContent = medRot != null ? String(Math.round(medRot)) : '—';
  document.getElementById('kpi-ratio').textContent = medRatio != null ? `vs opt CCW: ${medRatio.toFixed(2)}x` : 'vs opt CCW: —';

  const avgWL = total ? runs.reduce((a, r) => a + r.wrong_locks, 0) / total : null;
  const maxWL = total ? Math.max(...runs.map(r => r.wrong_locks)) : null;
  document.getElementById('kpi-wl').textContent = avgWL != null ? avgWL.toFixed(1) : '—';
  document.getElementById('kpi-wl-max').textContent = maxWL != null ? `max: ${maxWL}` : 'max: —';

  const sumHex = runs.reduce((a, r) => a + r.hex_flips, 0);
  document.getElementById('kpi-hex').textContent = String(sumHex);
  document.getElementById('kpi-hex-avg').textContent = total ? `avg / run: ${(sumHex / total).toFixed(1)}` : 'avg / run: 0.0';
}

function renderScatter(runs) {
  if (!runs.length) {
    elScatter.innerHTML = '<div class="w-full h-full flex items-center justify-center text-xs text-slate-500">No runs match current filters.</div>';
    return;
  }
  const W = 540, H = 240, padL = 44, padR = 18, padT = 14, padB = 30;
  const maxMin = Math.max(5, ...runs.map(r => r.active_ms / 60000)) * 1.1;
  const xOf = d => padL + (Math.min(100, Math.max(0, d)) / 100) * (W - padL - padR);
  const yOf = m => H - padB - (m / maxMin) * (H - padT - padB);

  let svg = `<svg viewBox="0 0 ${W} ${H}" class="w-full h-full">`;

  // Tier shading bands
  const bands = [
    { x0: 0, x1: 30, fill: 'rgba(16,185,129,0.05)' },
    { x0: 30, x1: 55, fill: 'rgba(56,189,248,0.05)' },
    { x0: 55, x1: 75, fill: 'rgba(245,158,11,0.05)' },
    { x0: 75, x1: 100, fill: 'rgba(244,63,94,0.06)' }
  ];
  for (const b of bands) {
    svg += `<rect x="${xOf(b.x0)}" y="${padT}" width="${xOf(b.x1) - xOf(b.x0)}" height="${H - padT - padB}" fill="${b.fill}" />`;
  }

  // Grid lines
  for (const xTick of [0, 30, 55, 75, 100]) {
    const x = xOf(xTick);
    svg += `<line x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" stroke="rgba(148,163,184,0.14)" stroke-dasharray="2,3"/>`;
    svg += `<text x="${x}" y="${H - 10}" text-anchor="middle" fill="#94a3b8" font-size="10" class="mono">${xTick}</text>`;
  }
  const ySteps = 4;
  for (let i = 0; i <= ySteps; i++) {
    const val = (maxMin * i) / ySteps;
    const y = yOf(val);
    svg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(148,163,184,0.12)"/>`;
    svg += `<text x="${padL - 8}" y="${y + 3}" text-anchor="end" fill="#94a3b8" font-size="10" class="mono">${val.toFixed(0)}m</text>`;
  }

  // Points
  for (const r of runs) {
    const cx = xOf(r.diff_score);
    const cy = yOf(r.active_ms / 60000);
    const fill = r.outcome === 'solved' ? '#34d399' : '#fb7185';
    const isSel = r.attempt_id === selectedId;
    const stroke = isSel ? '#ffffff' : (r.wrong_locks >= 10 ? '#fbbf24' : '#0c0e12');
    const sw = isSel ? 2.5 : (r.wrong_locks >= 10 ? 2 : 1.2);
    const rad = isSel ? 6.5 : 5;
    const tip = `${r.seed} (${r.tier} ${r.diff_score.toFixed(1)}) · ${r.outcome} · ${fmtDuration(r.active_ms)} · ${r.rotations} rot · ${r.wrong_locks} WL`;
    svg += `<circle data-id="${r.attempt_id}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rad}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" class="cursor-pointer"><title>${tip}</title></circle>`;
  }

  svg += `</svg>`;
  elScatter.innerHTML = svg;
  elScatter.querySelectorAll('circle[data-id]').forEach(c => {
    c.addEventListener('click', () => selectRun(c.dataset.id));
  });
}

function renderTable(runs) {
  const sorted = [...runs].sort((a, b) => {
    const av = a[sortKey] ?? -Infinity;
    const bv = b[sortKey] ?? -Infinity;
    if (typeof av === 'string') return av.localeCompare(bv) * sortDir;
    return (av - bv) * sortDir;
  });

  if (!sorted.length) {
    elTbody.innerHTML = '<tr><td colspan="11" class="px-4 py-8 text-center text-slate-500">No telemetry runs recorded yet.</td></tr>';
    return;
  }

  elTbody.innerHTML = sorted.map(r => {
    const dt = r.started_epoch_ms ? new Date(r.started_epoch_ms).toLocaleString([], { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
    const outCls = r.outcome === 'solved' ? 'text-emerald-400' : 'text-rose-400';
    const wlCls = r.wrong_locks >= 10 ? 'text-amber-300 font-semibold' : 'text-slate-300';
    const selCls = r.attempt_id === selectedId ? 'selected' : '';
    return `
      <tr class="run-row ${selCls}" data-id="${r.attempt_id}">
        <td class="px-4 py-2.5 text-slate-300 whitespace-nowrap">${dt}</td>
        <td class="px-3 py-2.5 text-sky-300">${r.seed}</td>
        <td class="px-3 py-2.5 text-slate-300">${r.faces}</td>
        <td class="px-3 py-2.5 whitespace-nowrap">${tierBadgeHtml(r.tier, r.diff_score)}</td>
        <td class="px-3 py-2.5 font-medium ${outCls}">${r.outcome}</td>
        <td class="px-3 py-2.5 text-right text-slate-200">${fmtDuration(r.active_ms)}</td>
        <td class="px-3 py-2.5 text-right text-slate-200">${r.rotations}${r.rot_ratio ? ` <span class="text-slate-500">(${r.rot_ratio.toFixed(1)}x)</span>` : ''}</td>
        <td class="px-3 py-2.5 text-right text-violet-300">${r.hex_flips}</td>
        <td class="px-3 py-2.5 text-right ${wlCls}">${r.wrong_locks}</td>
        <td class="px-3 py-2.5 text-right text-slate-400">${r.orbit_pct.toFixed(0)}%</td>
        <td class="px-4 py-2.5 text-right text-sky-300">${r.powered_peak}/${r.faces}</td>
      </tr>
    `;
  }).join('');

  elTbody.querySelectorAll('tr.run-row').forEach(tr => {
    tr.addEventListener('click', () => selectRun(tr.dataset.id));
  });
}

function renderTimeline(fullRec, summary) {
  elTimelineTitle.textContent = `Run Timeline — ${summary.seed} (${summary.tier} · ${summary.diff_score.toFixed(1)}, ${summary.outcome})`;

  const events = fullRec.events || [];
  const faces = summary.faces;
  const maxT = Math.max(1000, summary.active_ms, ...events.map(e => e[0] || 0));

  const powPts = [];
  const loopPts = [];
  const hexMarks = [];
  const clearMarks = [];
  const wrongLockMarks = [];

  for (const ev of events) {
    const t = ev[0];
    const type = ev[2];
    if (type === 'R' && ev.length >= 9) {
      powPts.push([t, ev[7]]);
      loopPts.push([t, ev[8]]);
    } else if (type === 'H' && ev.length >= 7) {
      powPts.push([t, ev[5]]);
      loopPts.push([t, ev[6]]);
      hexMarks.push([t, ev[5]]);
    } else if (type === 'LK' && ev.length >= 8) {
      if (ev[5] === 0) wrongLockMarks.push([t, ev[6]]);
    } else if (type === 'CL') {
      clearMarks.push(t);
    }
  }

  const W = 540, H = 220, padL = 40, padR = 16, padT = 14, padB = 28;
  const xOf = t => padL + (t / maxT) * (W - padL - padR);
  const yPow = p => H - padB - (Math.min(faces, Math.max(0, p)) / faces) * (H - padT - padB);
  const maxLoop = Math.max(20, ...loopPts.map(p => p[1]));
  const yLoop = l => H - padB - (l / maxLoop) * (H - padT - padB) * 0.5;

  let svg = `<svg viewBox="0 0 ${W} ${H}" class="w-full h-full">`;
  for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
    const y = yPow(faces * frac);
    svg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(148,163,184,0.12)"/>`;
    svg += `<text x="${padL - 6}" y="${y + 3}" text-anchor="end" fill="#94a3b8" font-size="9" class="mono">${Math.round(faces * frac)}</text>`;
  }
  for (let i = 0; i <= 4; i++) {
    const t = (maxT * i) / 4;
    svg += `<text x="${xOf(t)}" y="${H - 8}" text-anchor="middle" fill="#94a3b8" font-size="9" class="mono">${fmtDuration(t)}</text>`;
  }

  for (const t of clearMarks) {
    const x = xOf(t);
    svg += `<line x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" stroke="#f59e0b" stroke-width="1.2" stroke-dasharray="3,3"/>`;
  }

  if (loopPts.length > 1) {
    const d = loopPts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p[0]).toFixed(1)},${yLoop(p[1]).toFixed(1)}`).join(' ');
    svg += `<path d="${d}" fill="none" stroke="#f43f5e" stroke-width="1.4" opacity="0.8"/>`;
  }
  if (powPts.length > 1) {
    const d = powPts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p[0]).toFixed(1)},${yPow(p[1]).toFixed(1)}`).join(' ');
    svg += `<path d="${d}" fill="none" stroke="#38bdf8" stroke-width="2"/>`;
  }

  for (const [t, p] of wrongLockMarks) {
    svg += `<circle cx="${xOf(t).toFixed(1)}" cy="${yPow(p).toFixed(1)}" r="2.8" fill="#f43f5e"><title>Wrong lock at ${fmtDuration(t)}</title></circle>`;
  }
  for (const [t, p] of hexMarks) {
    svg += `<circle cx="${xOf(t).toFixed(1)}" cy="${yPow(p).toFixed(1)}" r="3.5" fill="#fbbf24"><title>Hex flip at ${fmtDuration(t)}</title></circle>`;
  }

  svg += `</svg>`;
  elTimeline.innerHTML = powPts.length
    ? svg
    : '<div class="text-xs text-slate-500">No rotation/flip events recorded in this run.</div>';

  const s = summary.solver;
  const c = summary.diff.components;
  elRunDetail.classList.remove('hidden');
  elRunDetail.innerHTML = `
    <div><span class="text-slate-500">U/P/L:</span> <span class="text-slate-200">${c.U} / ${c.P} / ${c.L}</span></div>
    <div><span class="text-slate-500">no_la_unk:</span> <span class="text-slate-200">${s.no_lookahead_unknowns ?? '—'}</span></div>
    <div><span class="text-slate-500">prop_passes:</span> <span class="text-slate-200">${s.prop_passes ?? '—'}</span></div>
    <div><span class="text-slate-500">la_checks:</span> <span class="text-slate-200">${s.lookahead_checks ?? '—'} (${s.spec_prop_passes ?? 0})</span></div>
  `;
}

async function selectRun(attemptId) {
  selectedId = attemptId;
  renderAll();
  const summary = allRuns.find(r => r.attempt_id === attemptId);
  if (!summary) return;

  if (isLocalMode && localCache.has(attemptId)) {
    renderTimeline(localCache.get(attemptId), summary);
    return;
  }

  elTimeline.innerHTML = '<div class="text-xs text-sky-300 mono">Loading run events...</div>';
  try {
    const resp = await fetch(`/api/telemetry/run?id=${encodeURIComponent(attemptId)}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const fullRec = await resp.json();
    renderTimeline(fullRec, summary);
  } catch (err) {
    elTimeline.innerHTML = `<div class="text-xs text-rose-400">Failed to load events: ${err.message}</div>`;
  }
}

function renderAll() {
  const filtered = getFilteredRuns();
  renderKPIs(filtered);
  renderScatter(filtered);
  renderTable(filtered);
  elStatus.textContent = `${filtered.length} / ${allRuns.length} runs`;
}

async function loadFromServer() {
  isLocalMode = false;
  localCache.clear();
  elSource.textContent = 'Source: /api/telemetry/runs';
  elStatus.textContent = 'Loading...';
  try {
    const resp = await fetch('/api/telemetry/runs');
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    allRuns = (data.runs || []).map(normalizeRun);
    renderAll();
    if (allRuns.length && !selectedId) {
      selectRun(allRuns[allRuns.length - 1].attempt_id);
    }
  } catch (err) {
    elStatus.textContent = `Server error: ${err.message}`;
  }
}

function loadFromFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const lines = String(reader.result || '').split(/\r?\n/);
    const parsed = [];
    localCache.clear();
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const rec = JSON.parse(line);
        rec._idx = i;
        const norm = normalizeRun(rec);
        localCache.set(norm.attempt_id, rec);
        parsed.push(norm);
      } catch (_) {}
    }
    isLocalMode = true;
    selectedId = null;
    allRuns = parsed;
    elSource.textContent = `Source: ${file.name} (local)`;
    renderAll();
    if (allRuns.length) selectRun(allRuns[allRuns.length - 1].attempt_id);
  };
  reader.readAsText(file);
}

document.getElementById('btn-refresh').addEventListener('click', loadFromServer);
document.getElementById('file-input').addEventListener('change', e => {
  if (e.target.files && e.target.files[0]) loadFromFile(e.target.files[0]);
});
elFilterOutcome.addEventListener('change', renderAll);
elFilterSize.addEventListener('change', renderAll);
elFilterTier.addEventListener('change', renderAll);

document.querySelectorAll('th.sortable').forEach(th => {
  th.addEventListener('click', () => {
    const key = th.dataset.sort;
    if (sortKey === key) sortDir *= -1;
    else { sortKey = key; sortDir = -1; }
    renderAll();
  });
});

loadFromServer();

// --- Live run list ---
window.addEventListener('focus', () => { if (!isLocalMode) loadFromServer(); });
