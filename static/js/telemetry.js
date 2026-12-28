// Schema-v3 telemetry collector with sendBeacon unload delivery and localStorage retry queue.

const QUEUE_KEY = 'geodesic_net_telemetry_queue_v1';

function makeUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  });
}

function masksToString(arr) {
  let out = '';
  for (let i = 0; i < arr.length; i++) out += arr[i].toString(16);
  return out;
}

function popcount(m) {
  let c = 0;
  while (m) { m &= m - 1; c++; }
  return c;
}

export class TelemetryTracker {
  constructor(endpoint = '/api/telemetry') {
    this.endpoint = endpoint;
    this.session = null;
    this.enabled = true;
    this.profile = 'full';
    this.captureEvents = null;
    this.tags = {};
    this.flushPendingQueue();
  }

  configure(loggerSpec) {
    if (!loggerSpec) return;
    this.enabled = loggerSpec.enabled !== false && loggerSpec.profile !== 'silent';
    if (loggerSpec.endpoint) this.endpoint = loggerSpec.endpoint;
    this.profile = loggerSpec.profile || 'full';
    this.captureEvents = Array.isArray(loggerSpec.captureEvents) ? new Set(loggerSpec.captureEvents) : null;
    this.tags = loggerSpec.tags || {};
  }

  startAttempt({ meshId, targetTier, topo, game, gfx }) {
    const now = Date.now();
    const perf = performance.now();
    const degHist = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
    let rotatable = 0;

    for (let f = 0; f < topo.N; f++) {
      const m = game.solvedMasks[f];
      const d = popcount(m);
      degHist[d] = (degHist[d] || 0) + 1;
      const full = (1 << topo.faceSides[f]) - 1;
      if (m !== full && m !== 0) rotatable++;
    }

    const rootDeg = popcount(game.solvedMasks[game.rootFace]);

    this.session = {
      finished: false,
      startPerf: perf,
      hiddenStartPerf: null,
      hiddenMs: 0,
      attempt_id: makeUuid(),
      started_at: new Date(now).toISOString(),
      started_epoch_ms: now,
      model: {
        topology: meshId || 'geo_180',
        target_tier: targetTier,
        faces: topo.N,
        edges: topo.M,
        rotatable_faces: rotatable,
        degree_hist: degHist,
        root_face: game.rootFace,
        root_deg: rootDeg,
        seed: game.seed,
        gen_ms: game.genMs,
        difficulty: game.difficulty,
        solver: {
          is_unique: game.isUnique,
          unknown_remaining: game.unknownRemaining,
          no_lookahead_unknowns: game.solver.no_lookahead_unknowns,
          prop_passes: game.solver.prop_passes,
          spec_prop_passes: game.solver.spec_prop_passes,
          lookahead_rounds: game.solver.lookahead_rounds,
          lookahead_checks: game.solver.lookahead_checks,
          lookahead_deductions: game.solver.lookahead_deductions,
          mutations: game.mutations
        },
        solved_masks: masksToString(game.solvedMasks),
        init_masks: masksToString(game.currentMasks)
      },
      view: {
        viewport_w: window.innerWidth,
        viewport_h: window.innerHeight,
        dpr: Math.min(window.devicePixelRatio || 1, gfx.renderer.maxDpr)
      },
      metrics: {
        rotations_raw: 0,
        rotations_ccw: 0,
        rotations_cw: 0,
        hex_flips: 0,
        hex_flip_tiles: 0,
        locks_raw: 0,
        locks_correct: 0,
        locks_wrong: 0,
        unlocks_manual: 0,
        clear_locks_count: 0,
        locked_click_rejects: 0,
        invariant_click_rejects: 0,
        powered_peak: 0,
        loop_edges_peak: 0,
        find_unpowered_count: 0,
        orbit_drags: 0,
        orbit_ms: 0,
        orbit_angle_rad: 0,
        zoom_count: 0
      },
      events: []
    };
  }

  _times() {
    const s = this.session;
    const wall = Math.max(0, Math.round(performance.now() - s.startPerf));
    const curHidden = s.hiddenStartPerf ? performance.now() - s.hiddenStartPerf : 0;
    const active = Math.max(0, Math.round(wall - s.hiddenMs - curHidden));
    return [active, wall];
  }

  recordVisibility(hidden) {
    const s = this.session;
    if (!s || s.finished) return;
    if (hidden && !s.hiddenStartPerf) {
      s.hiddenStartPerf = performance.now();
      const [a, w] = this._times();
      s.events.push([a, w, 'P', -1, 'H']);
    } else if (!hidden && s.hiddenStartPerf) {
      s.hiddenMs += performance.now() - s.hiddenStartPerf;
      s.hiddenStartPerf = null;
      const [a, w] = this._times();
      s.events.push([a, w, 'P', -1, 'V']);
    }
  }

  recordRotate(faceId, dir, oldM, newM, evalRes) {
    const s = this.session;
    if (!s || s.finished) return;
    const [a, w] = this._times();
    s.metrics.rotations_raw++;
    if (dir === 1) s.metrics.rotations_ccw++;
    else s.metrics.rotations_cw++;
    s.metrics.powered_peak = Math.max(s.metrics.powered_peak, evalRes.poweredCount);
    s.metrics.loop_edges_peak = Math.max(s.metrics.loop_edges_peak, evalRes.loopEdgeCount);
    s.events.push([a, w, 'R', faceId, dir, oldM, newM, evalRes.poweredCount, evalRes.loopEdgeCount]);
  }

  recordHexFlip(hexIdx, changedCount, evalRes) {
    const s = this.session;
    if (!s || s.finished) return;
    const [a, w] = this._times();
    s.metrics.hex_flips++;
    s.metrics.hex_flip_tiles += changedCount;
    s.metrics.powered_peak = Math.max(s.metrics.powered_peak, evalRes.poweredCount);
    s.metrics.loop_edges_peak = Math.max(s.metrics.loop_edges_peak, evalRes.loopEdgeCount);
    s.events.push([a, w, 'H', hexIdx, changedCount, evalRes.poweredCount, evalRes.loopEdgeCount]);
  }

  recordLockToggle(faceId, locked, mask, isCorrect, evalRes) {
    const s = this.session;
    if (!s || s.finished) return;
    const [a, w] = this._times();
    if (locked) {
      s.metrics.locks_raw++;
      if (isCorrect) s.metrics.locks_correct++;
      else s.metrics.locks_wrong++;
      s.events.push([a, w, 'LK', faceId, mask, isCorrect ? 1 : 0, evalRes.poweredCount, evalRes.loopEdgeCount]);
    } else {
      s.metrics.unlocks_manual++;
      s.events.push([a, w, 'UN', faceId, mask, isCorrect ? 1 : 0, 'M']);
    }
  }

  recordReject(type, faceId, mask) {
    const s = this.session;
    if (!s || s.finished) return;
    const [a, w] = this._times();
    if (type === 'X') s.metrics.locked_click_rejects++;
    else s.metrics.invariant_click_rejects++;
    s.events.push([a, w, type, faceId, mask]);
  }

  recordOrbit(dragMs, angleRad) {
    const s = this.session;
    if (!s || s.finished) return;
    const [a, w] = this._times();
    s.metrics.orbit_drags++;
    s.metrics.orbit_ms += Math.round(dragMs);
    s.metrics.orbit_angle_rad = +(s.metrics.orbit_angle_rad + angleRad).toFixed(3);
    s.events.push([a, w, 'O', -1, Math.round(dragMs), +angleRad.toFixed(3)]);
  }

  recordZoom() {
    if (this.session && !this.session.finished) this.session.metrics.zoom_count++;
  }

  recordFind(targetFace) {
    const s = this.session;
    if (!s || s.finished) return;
    const [a, w] = this._times();
    s.metrics.find_unpowered_count++;
    s.events.push([a, w, 'F', targetFace]);
  }

  recordClearLocks(count) {
    const s = this.session;
    if (!s || s.finished || count === 0) return;
    const [a, w] = this._times();
    s.metrics.clear_locks_count++;
    s.events.push([a, w, 'CL', -1, count]);
  }

  finish(outcome, abandonReason, game, useBeacon = false) {
    const s = this.session;
    if (!s || s.finished) return;
    s.finished = true;
    if (!this.enabled || this.profile === 'silent') return;
    const [activeMs, wallMs] = this._times();
    const evalRes = game.evalRes || { poweredCount: 0, loopEdgeCount: 0 };

    const payload = {
      schema_v: 3,
      game: 'geodesic_net',
      attempt_id: s.attempt_id,
      started_at: s.started_at,
      ended_at: new Date().toISOString(),
      started_epoch_ms: s.started_epoch_ms,
      outcome,
      abandon_reason: abandonReason,
      ev_fmt: 'tuple:[active_ms,wall_ms,type,tile,...data] | R=rotate | H=hexFlip | LK=lock | UN=unlock | X=lockedReject | I=invariantReject | F=findUnpowered | CL=clearLocks | O=orbit | P=presence',
      model: { ...s.model, final_masks: masksToString(game.currentMasks) },
      view: s.view,
      metrics: {
        ...s.metrics,
        wall_ms: wallMs,
        active_ms: activeMs,
        hidden_ms: Math.round(s.hiddenMs),
        powered_end: evalRes.poweredCount,
        loop_edges_end: evalRes.loopEdgeCount,
        event_count: s.events.length
      },
      tags: this.tags,
      events: this.profile === 'summary_only' ? [] : (this.captureEvents ? s.events.filter(ev => this.captureEvents.has(ev[2])) : s.events)
    };

    this._send(payload, useBeacon);
  }

  _send(payload, useBeacon) {
    const body = JSON.stringify(payload);
    if (useBeacon && navigator.sendBeacon) {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon(this.endpoint, blob)) return;
    }
    fetch(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true
    }).catch(() => this._enqueue(payload));
  }

  _enqueue(payload) {
    try {
      const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
      q.push(payload);
      localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-20)));
    } catch (_) {}
  }

  flushPendingQueue() {
    try {
      const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
      if (!q.length) return;
      localStorage.removeItem(QUEUE_KEY);
      for (const item of q) this._send(item, false);
    } catch (_) {}
  }
}
