// Player-facing Game Runtime entry point (supports modular Level v2 specs + live AI preview).
import { Net3Engine } from './engine.js';
import { TelemetryTracker } from './telemetry.js';
import { loadResolvedLevel, playEndAnimation, connectLivePreview } from './level_runner.js';
import { mountAiChat } from './ai_chat.js';
import { MESH_PRESETS, registerCustomMesh } from './topology.js';

const elTitle = document.getElementById('level-title');
const elPowered = document.getElementById('stat-powered');
const elMoves = document.getElementById('stat-moves');
const elTime = document.getElementById('stat-time');
const elDiffBadge = document.getElementById('difficulty-badge');
const elGenStatus = document.getElementById('gen-status');
const elGenStatusText = document.getElementById('gen-status-text');
const elLoopWarn = document.getElementById('loop-warning');
const elVictory = document.getElementById('victory-overlay');
const elVicTime = document.getElementById('vic-time');
const elVicMoves = document.getElementById('vic-moves');
const elToast = document.getElementById('toast');

let toastTimer = null;
function showToast(msg) {
  elToast.textContent = msg;
  elToast.classList.remove('opacity-0');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elToast.classList.add('opacity-0'), 2400);
}

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const params = new URLSearchParams(window.location.search);
const initLevelId = params.get('level') || null;
let customTitle = params.get('title') || '';
const initMesh = params.get('mesh') || 'geo_180';
const initTier = params.get('tier') || 'Any';
const initSeed = params.get('seed') || null;
const initMasksParam = params.get('masks') || null;
const initRootParam = params.get('root');
let initTheme = null;
const rawTheme = params.get('theme');
if (rawTheme) {
  try { initTheme = JSON.parse(rawTheme); } catch (_) {}
}

const telemetry = new TelemetryTracker('/api/telemetry');

const engine = new Net3Engine({
  container: document.getElementById('canvas-container'),
  telemetry,
  onToast: showToast,
  onSearching: (active, text) => {
    elGenStatus.classList.toggle('hidden', !active);
    if (text) elGenStatusText.textContent = text;
  },
  onLoaded: ({ preset, game }) => {
    elVictory.classList.add('hidden');
    const specTitle = engine.activeLevelSpec && engine.activeLevelSpec.title;
    elTitle.textContent = specTitle || customTitle || (preset ? preset.label : 'Net3');
    const diff = game.difficulty;
    const styles = {
      Easy:   'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
      Medium: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
      Hard:   'bg-amber-500/15 text-amber-300 border-amber-500/35',
      Brutal: 'bg-rose-500/15 text-rose-300 border-rose-500/40'
    };
    elDiffBadge.className = `ml-auto text-[11px] mono font-semibold px-2 py-0.5 rounded-full border cursor-help ${styles[diff.tier] || styles.Medium}`;
    elDiffBadge.textContent = `${diff.tier} · ${diff.score.toFixed(1)}`;
    elDiffBadge.title = `Seed: ${game.seed} | Score: ${diff.score.toFixed(1)} (${diff.tier})`;
  },
  onStats: ({ poweredCount, totalFaces, loopEdgeCount, moves, elapsedSec }) => {
    elPowered.textContent = `${poweredCount} / ${totalFaces}`;
    elMoves.textContent = String(moves);
    elTime.textContent = formatTime(elapsedSec);
    elLoopWarn.classList.toggle('hidden', loopEdgeCount === 0);
  },
  onVictory: ({ elapsedSec, moves }) => {
    elVicTime.textContent = formatTime(elapsedSec);
    elVicMoves.textContent = String(moves);
    const endAnim = engine.activeLevelSpec ? engine.activeLevelSpec.endAnim : { type: 'power_wave', overlayDelayMs: 900 };
    playEndAnimation(engine, endAnim, () => elVictory.classList.remove('hidden'));
  }
});

document.getElementById('btn-new').addEventListener('click', () => {
  engine.activeLevelSpec = null;
  engine.loadLevel({ meshId: engine.currentMeshId, targetTier: engine.currentTier, seed: null, abandonReason: 'new_game' });
});
document.getElementById('btn-find').addEventListener('click', () => engine.findNearestUnpowered());
document.getElementById('btn-clear-locks').addEventListener('click', () => engine.clearLocks());
document.getElementById('btn-vic-inspect').addEventListener('click', () => elVictory.classList.add('hidden'));
document.getElementById('btn-vic-again').addEventListener('click', () => {
  engine.activeLevelSpec = null;
  engine.loadLevel({ meshId: engine.currentMeshId, targetTier: engine.currentTier, seed: null, abandonReason: 'play_again' });
});

const aiChat = mountAiChat({
  startMinimized: true,
  getLevelId: () => (engine.activeLevelSpec && engine.activeLevelSpec.id) || initLevelId || engine.currentMeshId
});

async function boot() {
  console.log('[Net3 Runtime] boot:start', { readyState: document.readyState, initLevelId, initMesh });
  // Subscribe to local AI live-preview stream
  connectLivePreview((spec) => {
    customTitle = spec.title || '';
    loadResolvedLevel(engine, spec, telemetry);
    aiChat.setLevelId(spec.id || engine.currentMeshId);
    showToast(`AI Live Preview: ${spec.title || spec.id}`);
  });

  if (initLevelId) {
    try {
      const resp = await fetch(`/api/levels/${encodeURIComponent(initLevelId)}/resolved`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const spec = await resp.json();
      loadResolvedLevel(engine, spec, telemetry);
      return;
    } catch (err) {
      showToast(`Failed to load level ${initLevelId}: ${err.message}`);
    }
  }

  if (!MESH_PRESETS[initMesh]) {
    try {
      const resp = await fetch(`/api/meshes/${encodeURIComponent(initMesh)}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      registerCustomMesh(await resp.json());
    } catch (err) {
      showToast(`Failed to load mesh ${initMesh}: ${err.message}`);
    }
  }

  if (initTheme) engine.applyTheme(initTheme);
  if (initMasksParam) {
    const parsedMasks = initMasksParam.split(',').map(v => parseInt(v, 10));
    const rootFace = initRootParam !== null ? parseInt(initRootParam, 10) : 0;
    engine.loadCustomTree({
      meshId: initMesh,
      solvedMasks: parsedMasks,
      rootFace: Number.isFinite(rootFace) ? rootFace : 0,
      scramble: true,
      seedLabel: initSeed || 'custom',
      abandonReason: 'init'
    });
  } else {
    engine.loadLevel({ meshId: initMesh, targetTier: initTier, seed: initSeed, abandonReason: 'init' });
  }
}

if (document.readyState !== 'loading') {
  boot();
} else {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
}
