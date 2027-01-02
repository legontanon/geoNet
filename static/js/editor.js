import { watchLibrary } from './live_lists.js';
// Net3 LevelFactoryEditor — authors, verifies, saves, and runs LevelFactory specs.
import { Net3Engine } from './engine.js';
import {
  STARTPOINT_MARKERS,
  TREE_GENERATORS,
  VERIFIERS,
  RUNTIMES,
  getDefaultParams
} from './factory_registries.js';
import {
  createDefaultFactorySpec,
  resolveMeshAndNamedSets,
  buildLevelFromFactory
} from './level_factory.js';
import { loadResolvedLevel, connectLivePreview } from './level_runner.js';
import { mountAiChat } from './ai_chat.js';
import { mountMeshesMenu } from './meshes_menu.js';

// --- DOM Refs ---
const elLfSelect = document.getElementById('lf-select');
const elLfId = document.getElementById('lf-id');
const elLfTitle = document.getElementById('lf-title');
const elMesh = document.getElementById('ed-mesh');
const elGameField = document.getElementById('lf-gamefield');
const elFieldMeta = document.getElementById('lf-field-meta');

const elSpStrategy = document.getElementById('lf-sp-strategy');
const elSpFace = document.getElementById('lf-sp-face');
const elSpFaceReadout = document.getElementById('lf-sp-face-readout');
const elSpMarker = document.getElementById('lf-sp-marker');
const elSpThing = document.getElementById('lf-sp-thing');
const elSpColor = document.getElementById('lf-sp-color');
const elSpIndEn = document.getElementById('lf-sp-ind-en');
const elSpIndRow = document.getElementById('lf-sp-ind-row');
const elSpIndStyle = document.getElementById('lf-sp-ind-style');
const elSpIndColor = document.getElementById('lf-sp-ind-color');

const elGenId = document.getElementById('lf-gen-id');
const elGenParams = document.getElementById('lf-gen-params');
const elVerId = document.getElementById('lf-ver-id');
const elVerParams = document.getElementById('lf-ver-params');
const elVerIssues = document.getElementById('lf-ver-issues');
const elRtId = document.getElementById('lf-rt-id');
const elRtParams = document.getElementById('lf-rt-params');

const elUnique = document.getElementById('ed-unique');
const elDiff = document.getElementById('ed-diff');
const elSolverGrid = document.getElementById('ed-solver-grid');
const elJson = document.getElementById('ed-json');
const elPowered = document.getElementById('ed-powered');
const elDraws = document.getElementById('ed-draws');
const elHoverFace = document.getElementById('ed-hover-face');
const elGenStatus = document.getElementById('gen-status');
const elGenStatusText = document.getElementById('gen-status-text');
const elToast = document.getElementById('toast');

const elThemeDialog = document.getElementById('theme-dialog');
const elThemeColorGrid = document.getElementById('theme-color-grid');
const elTileRough = document.getElementById('th-tile-rough');
const elTileRoughVal = document.getElementById('th-tile-rough-val');
const elPipeRough = document.getElementById('th-pipe-rough');
const elPipeRoughVal = document.getElementById('th-pipe-rough-val');

let toastTimer = null;
function showToast(msg) {
  elToast.textContent = msg;
  elToast.classList.remove('opacity-0');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elToast.classList.add('opacity-0'), 2400);
}

// --- Active Factory State ---
let factorySpec = createDefaultFactorySpec({ id: 'geo_180_standard', title: 'Geodesic 180 · Standard Factory' });
let lastBuilt = null;
let customMeshList = [];
const objectRefCache = { themes: [], shakeups: [], dive_anims: [], end_anims: [], loggers: [] };

// --- Engine ---
const engine = new Net3Engine({
  container: document.getElementById('canvas-container'),
  telemetry: null,
  onToast: showToast,
  onDrawCalls: (calls) => { elDraws.textContent = `Draws: ${calls}`; },
  onSearching: (active, text) => {
    elGenStatus.classList.toggle('hidden', !active);
    if (text) elGenStatusText.textContent = text;
  },
  onHoverFace: (faceId) => {
    if (elHoverFace) elHoverFace.textContent = faceId >= 0 ? String(faceId) : '';
  },
  onStats: ({ poweredCount, totalFaces }) => {
    elPowered.textContent = `Pow: ${poweredCount}/${totalFaces}`;
  }
});

// --- Theme Dialog ---
const THEME_PRESETS = {
  cyber: null,
  blueprint: {
    colors: {
      bg: '#081226', innerCore: '#040a17',
      tileUnpowered: '#0f2547', tilePowered: '#163766', tileLocked: '#0a1830', tileHoverTint: '#1b4b80',
      pipeUnpowered: '#4b6b94', pipePowered: '#e0f2fe', pipeLoop: '#fb7185',
      coreUnpowered: '#0b1930', corePowered: '#ffffff', coreLoop: '#ff2a5f',
      lockDot: '#38bdf8', serverCore: '#fde047', serverEmissive: '#ca8a04',
      hexBtnIdle: '#60a5fa', hexBtnHover: '#ffffff'
    },
    materials: { tileRoughness: 0.85, pipeRoughness: 0.3 }
  },
  ember: {
    colors: {
      bg: '#140c0a', innerCore: '#0a0504',
      tileUnpowered: '#261a17', tilePowered: '#36231d', tileLocked: '#17100e', tileHoverTint: '#47281c',
      pipeUnpowered: '#6b534b', pipePowered: '#fb923c', pipeLoop: '#c084fc',
      coreUnpowered: '#1c110e', corePowered: '#fff7ed', coreLoop: '#e879f9',
      lockDot: '#38bdf8', serverCore: '#fde047', serverEmissive: '#ea580c',
      hexBtnIdle: '#9a7b70', hexBtnHover: '#fb923c'
    },
    materials: { tileRoughness: 0.82, pipeRoughness: 0.32 }
  },
  matrix: {
    colors: {
      bg: '#060d09', innerCore: '#030805',
      tileUnpowered: '#102118', tilePowered: '#163022', tileLocked: '#0a140f', tileHoverTint: '#14452b',
      pipeUnpowered: '#3d5c4a', pipePowered: '#34d399', pipeLoop: '#f43f5e',
      coreUnpowered: '#0a1710', corePowered: '#ecfdf5', coreLoop: '#ff2a5f',
      lockDot: '#fbbf24', serverCore: '#a7f3d0', serverEmissive: '#059669',
      hexBtnIdle: '#4ade80', hexBtnHover: '#bbf7d0'
    },
    materials: { tileRoughness: 0.78, pipeRoughness: 0.28 }
  },
  daylight: {
    colors: {
      bg: '#dbe4f0', innerCore: '#94a3b8',
      tileUnpowered: '#cbd5e1', tilePowered: '#f1f5f9', tileLocked: '#94a3b8', tileHoverTint: '#1d4ed8',
      pipeUnpowered: '#64748b', pipePowered: '#0284c7', pipeLoop: '#e11d48',
      coreUnpowered: '#475569', corePowered: '#ffffff', coreLoop: '#fda4af',
      lockDot: '#d97706', serverCore: '#f59e0b', serverEmissive: '#b45309',
      hexBtnIdle: '#475569', hexBtnHover: '#0284c7'
    },
    materials: { tileRoughness: 0.65, pipeRoughness: 0.25 }
  }
};

const COLOR_FIELDS = [
  ['bg', 'Background'], ['innerCore', 'Inner Seam'], ['tileUnpowered', 'Tile Off'],
  ['tilePowered', 'Tile On'], ['tileLocked', 'Tile Locked'], ['pipeUnpowered', 'Pipe Off'],
  ['pipePowered', 'Pipe On'], ['pipeLoop', 'Loop Alert'], ['corePowered', 'Puck Core'],
  ['serverCore', 'Server'], ['lockDot', 'Lock Dot'], ['hexBtnIdle', 'Hex Button']
];

const colorInputs = {};
for (const [key, label] of COLOR_FIELDS) {
  const wrap = document.createElement('label');
  wrap.className = 'flex items-center justify-between gap-1.5 bg-slate-900/60 border border-slate-800 rounded-lg px-2 py-1 cursor-pointer';
  wrap.innerHTML = `<span class="text-[11px] text-slate-300 truncate">${label}</span><input type="color" class="w-5 h-5 bg-transparent border-0 cursor-pointer" />`;
  const inp = wrap.querySelector('input');
  inp.addEventListener('input', () => {
    engine.applyTheme({ colors: { [key]: inp.value } });
    if (key === 'pipePowered') {
      elSpColor.value = inp.value;
      factorySpec.startPoint.pathColor = inp.value;
      refreshFactoryJson();
    }
  });
  colorInputs[key] = inp;
  elThemeColorGrid.appendChild(wrap);
}

function syncThemeDialogInputs() {
  const th = engine.getTheme();
  for (const [key] of COLOR_FIELDS) {
    if (colorInputs[key] && th.colors[key]) colorInputs[key].value = th.colors[key];
  }
  elTileRough.value = th.materials.tileRoughness.toFixed(2);
  elTileRoughVal.textContent = Number(elTileRough.value).toFixed(2);
  elPipeRough.value = th.materials.pipeRoughness.toFixed(2);
  elPipeRoughVal.textContent = Number(elPipeRough.value).toFixed(2);
}

elTileRough.addEventListener('input', () => {
  const v = parseFloat(elTileRough.value);
  elTileRoughVal.textContent = v.toFixed(2);
  engine.applyTheme({ materials: { tileRoughness: v } });
});
elPipeRough.addEventListener('input', () => {
  const v = parseFloat(elPipeRough.value);
  elPipeRoughVal.textContent = v.toFixed(2);
  engine.applyTheme({ materials: { pipeRoughness: v } });
});
document.getElementById('btn-ed-theme').addEventListener('click', () => {
  syncThemeDialogInputs();
  elThemeDialog.classList.toggle('hidden');
});
document.getElementById('btn-theme-close').addEventListener('click', () => elThemeDialog.classList.add('hidden'));
document.getElementById('btn-theme-done').addEventListener('click', () => elThemeDialog.classList.add('hidden'));
document.getElementById('btn-theme-reset').addEventListener('click', () => {
  engine.applyTheme(null);
  syncThemeDialogInputs();
  showToast('Theme reset');
});
document.querySelectorAll('#theme-presets button[data-preset]').forEach(btn => {
  btn.addEventListener('click', () => {
    engine.applyTheme(THEME_PRESETS[btn.dataset.preset]);
    syncThemeDialogInputs();
  });
});

// --- Dynamic Param Schema Renderer ---
function renderParamForm(container, schema, values, onChange) {
  container.innerHTML = '';
  if (!schema || schema.length === 0) {
    container.innerHTML = '<div class="col-span-2 text-[10px] text-slate-500 italic">No configurable parameters.</div>';
    return;
  }
  for (const field of schema) {
    const val = values[field.key] !== undefined ? values[field.key] : field.default;
    const wrap = document.createElement('label');
    wrap.className = field.type === 'checkbox'
      ? 'col-span-2 flex items-center justify-between gap-2 bg-slate-900/60 border border-slate-800 rounded-lg px-2 py-1 cursor-pointer'
      : 'flex flex-col gap-0.5';

    if (field.type === 'checkbox') {
      wrap.innerHTML = `<span class="text-[11px] text-slate-300">${field.label}</span><input type="checkbox" class="accent-sky-400" ${val ? 'checked' : ''} />`;
      wrap.querySelector('input').addEventListener('change', (e) => {
        values[field.key] = e.target.checked;
        onChange();
      });
    } else if (field.type === 'select' || field.type === 'object_ref') {
      const span = document.createElement('span');
      span.className = 'text-[10px] text-slate-400';
      span.textContent = field.label;
      const sel = document.createElement('select');
      sel.className = 'btn-hud px-2 py-1 rounded-lg outline-none text-[11px]';
      const opts = field.type === 'select'
        ? field.options.map(o => ({ id: o, label: o }))
        : (objectRefCache[field.kind] && objectRefCache[field.kind].length
            ? objectRefCache[field.kind].map(it => ({ id: it.id, label: it.id }))
            : [{ id: field.default, label: field.default }]);
      for (const o of opts) {
        const opt = document.createElement('option');
        opt.value = o.id;
        opt.textContent = o.label;
        sel.appendChild(opt);
      }
      if (!opts.some(o => o.id === val) && val) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = val;
        sel.appendChild(opt);
      }
      sel.value = val;
      sel.addEventListener('change', () => {
        values[field.key] = sel.value;
        onChange();
      });
      wrap.appendChild(span);
      wrap.appendChild(sel);
    } else {
      const span = document.createElement('span');
      span.className = 'text-[10px] text-slate-400';
      span.textContent = field.label;
      const inp = document.createElement('input');
      inp.type = field.type === 'number' ? 'number' : 'text';
      if (field.min !== undefined) inp.min = String(field.min);
      if (field.max !== undefined) inp.max = String(field.max);
      if (field.step !== undefined) inp.step = String(field.step);
      inp.className = 'btn-hud mono px-2 py-1 rounded-lg outline-none text-[11px]';
      inp.value = val ?? '';
      inp.addEventListener('change', () => {
        values[field.key] = field.type === 'number' ? parseFloat(inp.value) : inp.value.trim();
        onChange();
      });
      wrap.appendChild(span);
      wrap.appendChild(inp);
    }
    container.appendChild(wrap);
  }
}

// --- Populate Dropdowns ---
function populateRegistrySelects() {
  elGenId.innerHTML = Object.values(TREE_GENERATORS)
    .map(g => `<option value="${g.id}">${g.label}</option>`).join('');
  elVerId.innerHTML = Object.values(VERIFIERS)
    .map(v => `<option value="${v.id}">${v.label}</option>`).join('');
  elRtId.innerHTML = Object.values(RUNTIMES)
    .map(r => `<option value="${r.id}">${r.label}</option>`).join('');
}

function populateMarkerMeshSelect(selectedId) {
  const prev = selectedId || elSpMarker.value || 'octahedron';
  let html = '<optgroup label="Built-in Markers">' +
    Object.values(STARTPOINT_MARKERS).map(m => `<option value="${m.id}">${m.label}</option>`).join('') +
    '</optgroup>';
  if (customMeshList.length > 0) {
    html += '<optgroup label="Custom Meshes (/api/meshes)">' +
      customMeshList.map(m => `<option value="${m.id}">${m.title || m.id} (${m.id})</option>`).join('') +
      '</optgroup>';
  }
  elSpMarker.innerHTML = html;
  elSpMarker.value = Array.from(elSpMarker.options).some(o => o.value === prev) ? prev : 'octahedron';
}

async function populateThingSelect(selectedId = '') {
  let items = [];
  try {
    const r = await fetch('/api/objects/things');
    if (r.ok) items = (await r.json()).items || [];
  } catch (_) {}
  elSpThing.innerHTML = '<option value="">(legacy marker mesh)</option>' +
    items.map(it => `<option value="${it.id}">${it.title || it.id} (${it.id})</option>`).join('');
  if (selectedId && !items.some(it => it.id === selectedId)) {
    const opt = document.createElement('option');
    opt.value = selectedId; opt.textContent = selectedId;
    elSpThing.appendChild(opt);
  }
  elSpThing.value = selectedId || '';
  elSpMarker.parentElement.classList.toggle('opacity-40', Boolean(selectedId));
}
async function refreshObjectRefCaches() {
  await Promise.all(Object.keys(objectRefCache).map(async (kind) => {
    try {
      const r = await fetch(`/api/objects/${kind}`);
      if (r.ok) {
        const d = await r.json();
        objectRefCache[kind] = d.items || [];
      }
    } catch (_) {}
  }));
}

async function refreshFactoryList(selectId = null) {
  try {
    const r = await fetch('/api/objects/level_factories');
    if (!r.ok) {
      console.error('[LevelFactoryEditor] /api/objects/level_factories failed:', r.status);
      elLfSelect.innerHTML = `<option value="">-- Server error (${r.status}) — restart server.py --</option>`;
      return;
    }
    const d = await r.json();
    const items = d.items || [];
    elLfSelect.innerHTML = `<option value="">-- Saved LevelFactories (${items.length}) --</option>` +
      items.map(it => `<option value="${it.id}">${it.id} · ${it.title || it.id}</option>`).join('');
    if (selectId && items.some(it => it.id === selectId)) elLfSelect.value = selectId;
  } catch (err) {
    console.error('[LevelFactoryEditor] refreshFactoryList error:', err);
  }
}

function refreshFactoryJson() {
  elJson.value = JSON.stringify(factorySpec, null, 2);
}

async function refreshGameFieldSelect(meshId, selectedField = 'all') {
  try {
    const { topo, namedSets } = await resolveMeshAndNamedSets(meshId);
    const customNames = Object.keys(namedSets).filter(k => k !== 'all' && k !== 'none').sort();
    const names = ['all', ...customNames];
    elGameField.innerHTML = names.map(k => {
      const cnt = (namedSets[k] || []).length;
      return `<option value="${k}">${k} (${cnt} nodes)</option>`;
    }).join('');
    const chosen = names.includes(selectedField) ? selectedField : 'all';
    elGameField.value = chosen;
    factorySpec.gameField = chosen;
    elFieldMeta.textContent = `${topo.N} base polys`;
  } catch (err) {
    console.error('[LevelFactoryEditor] refreshGameFieldSelect error:', err);
    elGameField.innerHTML = '<option value="all">all</option>';
    elGameField.value = 'all';
    factorySpec.gameField = 'all';
  }
}

async function syncUIFromFactorySpec() {
  elLfId.value = factorySpec.id || '';
  elLfTitle.value = factorySpec.title || '';

  if (Array.from(elMesh.options).some(o => o.value === factorySpec.meshId)) {
    elMesh.value = factorySpec.meshId;
  }
  await refreshGameFieldSelect(factorySpec.meshId, factorySpec.gameField || 'all');

  const sp = factorySpec.startPoint || {};
  elSpStrategy.value = sp.strategy || 'tree_center';
  elSpFace.value = String(sp.faceId ?? 0);
  elSpFace.disabled = elSpStrategy.value !== 'fixed_face';
  populateMarkerMeshSelect(sp.markerMeshId || 'octahedron');
  populateThingSelect(sp.thingId || '');
  elSpColor.value = sp.pathColor || '#38bdf8';
  const ind = sp.tileIndicator || { enabled: true, style: 'ring', color: '#fbbf24' };
  elSpIndEn.checked = ind.enabled !== false;
  elSpIndStyle.value = ind.style || 'ring';
  elSpIndColor.value = ind.color || '#fbbf24';
  elSpIndRow.classList.toggle('opacity-40', !elSpIndEn.checked);

  const genEntry = TREE_GENERATORS[factorySpec.treeGenerator?.id] || TREE_GENERATORS.biased_growing_tree;
  elGenId.value = genEntry.id;
  factorySpec.treeGenerator = {
    id: genEntry.id,
    params: { ...getDefaultParams(genEntry), ...(factorySpec.treeGenerator?.params || {}) }
  };
  renderParamForm(elGenParams, genEntry.paramSchema, factorySpec.treeGenerator.params, refreshFactoryJson);

  const verEntry = VERIFIERS[factorySpec.verifier?.id] || VERIFIERS.dsu_uniqueness_1ply;
  elVerId.value = verEntry.id;
  factorySpec.verifier = {
    id: verEntry.id,
    params: { ...getDefaultParams(verEntry), ...(factorySpec.verifier?.params || {}) }
  };
  renderParamForm(elVerParams, verEntry.paramSchema, factorySpec.verifier.params, refreshFactoryJson);

  const rtEntry = RUNTIMES[factorySpec.runtime?.id] || RUNTIMES.net3_standard_runtime;
  elRtId.value = rtEntry.id;
  factorySpec.runtime = {
    id: rtEntry.id,
    params: { ...getDefaultParams(rtEntry), ...(factorySpec.runtime?.params || {}) }
  };
  renderParamForm(elRtParams, rtEntry.paramSchema, factorySpec.runtime.params, refreshFactoryJson);

  refreshFactoryJson();
}

// --- Execute Factory & Render in Viewport ---
async function runFactoryBuild({ forceRandomSeed = false } = {}) {
  elGenStatusText.textContent = 'Running LevelFactory...';
  elGenStatus.classList.remove('hidden');
  try {
    const built = await buildLevelFromFactory(factorySpec, { forceRandomSeed });
    lastBuilt = built;

    // Load theme from Runtime params if available
    const themeId = built.runtimeParams && built.runtimeParams.theme;
    if (themeId) {
      try {
        const tr = await fetch(`/api/objects/themes/${encodeURIComponent(themeId)}`);
        if (tr.ok) engine.applyTheme(await tr.json());
      } catch (_) {}
    }

    engine.loadBuiltLevel({
      meshId: built.meshId,
      topo: built.topo,
      solvedMasks: built.solvedMasks,
      currentMasks: built.currentMasks,
      rootFace: built.rootFace,
      seed: built.seed,
      solver: built.verification.solver,
      difficulty: built.verification.difficulty,
      mutations: built.mutations,
      genMs: built.genMs,
      startPoint: built.startPoint
    });

    // Update Verifier UI
    const v = built.verification;
    const d = v.difficulty;
    const s = v.solver;
    elSpFaceReadout.textContent = `face #${built.rootFace}`;
    elFieldMeta.textContent = `${built.topo.N} field polys${built.isSubset ? ' (subset)' : ''}`;
    elDiff.textContent = `${d.tier} · ${d.score.toFixed(1)} (U:${d.components.U} P:${d.components.P} L:${d.components.L})`;

    if (v.ok) {
      elUnique.textContent = v.isUnique ? `PASS · Unique ✓` : `PASS ✓`;
      elUnique.className = 'mono text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
      elVerIssues.classList.add('hidden');
    } else {
      elUnique.textContent = `FAIL (${v.issues.length})`;
      elUnique.className = 'mono text-[10px] px-1.5 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30';
      elVerIssues.textContent = v.issues.join(' · ');
      elVerIssues.classList.remove('hidden');
    }

    const sideHist = {};
    for (let f = 0; f < built.topo.N; f++) sideHist[built.topo.faceSides[f]] = (sideHist[built.topo.faceSides[f]] || 0) + 1;
    const polySummary = Object.entries(sideHist).map(([k, c]) => `${c}×${k}`).join(', ');

    elSolverGrid.innerHTML = `
      <div><span class="text-slate-500">Field:</span> ${built.topo.N}f / ${built.topo.M}e</div>
      <div><span class="text-slate-500">Seed:</span> ${built.seed}</div>
      <div class="col-span-2"><span class="text-slate-500">Polys:</span> ${polySummary}</div>
      <div><span class="text-slate-500">no_la_unk:</span> ${s.no_lookahead_unknowns}</div>
      <div><span class="text-slate-500">prop_pass:</span> ${s.prop_passes}</div>
      <div><span class="text-slate-500">la_checks:</span> ${s.lookahead_checks}</div>
      <div><span class="text-slate-500">gen_ms:</span> ${built.genMs}ms</div>
    `;

    syncThemeDialogInputs();
    refreshFactoryJson();
  } catch (err) {
    console.error('[LevelFactoryEditor] runFactoryBuild error:', err);
    showToast(`Factory error: ${err.message}`);
  } finally {
    elGenStatus.classList.add('hidden');
  }
}

// --- Event Listeners ---
elLfId.addEventListener('input', () => {
  factorySpec.id = elLfId.value.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'level_factory';
  refreshFactoryJson();
});
elLfTitle.addEventListener('input', () => {
  factorySpec.title = elLfTitle.value;
  refreshFactoryJson();
});

elLfSelect.addEventListener('change', async () => {
  const id = elLfSelect.value;
  if (!id) return;
  try {
    const r = await fetch(`/api/objects/level_factories/${encodeURIComponent(id)}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    factorySpec = createDefaultFactorySpec(await r.json());
    await syncUIFromFactorySpec();
    await runFactoryBuild();
    showToast(`Loaded LevelFactory: ${id}`);
  } catch (err) {
    showToast(`Load failed: ${err.message}`);
  }
});

document.getElementById('btn-lf-new').addEventListener('click', async () => {
  const id = `factory_${Math.floor(Math.random() * 900 + 100)}`;
  factorySpec = createDefaultFactorySpec({ id, title: `New Factory (${id})` });
  await syncUIFromFactorySpec();
  await runFactoryBuild();
  showToast(`Created ${id}`);
});

document.getElementById('btn-lf-save').addEventListener('click', async () => {
  const cleanId = (elLfId.value.trim() || factorySpec.id || 'level_factory').replace(/[^a-zA-Z0-9_-]/g, '_');
  factorySpec.id = cleanId;
  factorySpec.title = elLfTitle.value.trim() || cleanId;
  try {
    const r = await fetch(`/api/objects/level_factories/${encodeURIComponent(cleanId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(factorySpec)
    });
    const d = await r.json();
    if (!r.ok || !d.ok) throw new Error(d.error || `HTTP ${r.status}`);
    await refreshFactoryList(cleanId);
    showToast(`Saved LevelFactory "${cleanId}"`);
  } catch (err) {
    showToast(`Save failed: ${err.message}`);
  }
});

elMesh.addEventListener('change', async () => {
  factorySpec.meshId = elMesh.value;
  await refreshGameFieldSelect(factorySpec.meshId, 'all');
  refreshFactoryJson();
  await runFactoryBuild();
});

elGameField.addEventListener('change', async () => {
  factorySpec.gameField = elGameField.value;
  refreshFactoryJson();
  await runFactoryBuild();
});

// StartPoint controls
elSpStrategy.addEventListener('change', () => {
  factorySpec.startPoint.strategy = elSpStrategy.value;
  elSpFace.disabled = elSpStrategy.value !== 'fixed_face';
  refreshFactoryJson();
});
elSpFace.addEventListener('change', () => {
  factorySpec.startPoint.faceId = Math.max(0, parseInt(elSpFace.value, 10) || 0);
  refreshFactoryJson();
});
elSpMarker.addEventListener('change', async () => {
  factorySpec.startPoint.markerMeshId = elSpMarker.value;
  refreshFactoryJson();
  if (lastBuilt) await runFactoryBuild();
});
elSpThing.addEventListener('change', () => {
  factorySpec.startPoint.thingId = elSpThing.value;
  elSpMarker.parentElement.classList.toggle('opacity-40', Boolean(elSpThing.value));
  refreshFactoryJson();
  engine.applyStartPoint(factorySpec.startPoint);
});
window.addEventListener('net3:thing-updated', () => populateThingSelect(factorySpec.startPoint?.thingId || ''));
elSpColor.addEventListener('input', () => {
  factorySpec.startPoint.pathColor = elSpColor.value;
  engine.applyStartPoint(factorySpec.startPoint);
  refreshFactoryJson();
});
elSpIndEn.addEventListener('change', () => {
  factorySpec.startPoint.tileIndicator.enabled = elSpIndEn.checked;
  elSpIndRow.classList.toggle('opacity-40', !elSpIndEn.checked);
  engine.applyStartPoint(factorySpec.startPoint);
  refreshFactoryJson();
});
elSpIndStyle.addEventListener('change', () => {
  factorySpec.startPoint.tileIndicator.style = elSpIndStyle.value;
  engine.applyStartPoint(factorySpec.startPoint);
  refreshFactoryJson();
});
elSpIndColor.addEventListener('input', () => {
  factorySpec.startPoint.tileIndicator.color = elSpIndColor.value;
  engine.applyStartPoint(factorySpec.startPoint);
  refreshFactoryJson();
});

// Registry dropdowns
elGenId.addEventListener('change', () => {
  const g = TREE_GENERATORS[elGenId.value];
  factorySpec.treeGenerator = { id: g.id, params: getDefaultParams(g) };
  renderParamForm(elGenParams, g.paramSchema, factorySpec.treeGenerator.params, refreshFactoryJson);
  refreshFactoryJson();
});
elVerId.addEventListener('change', () => {
  const v = VERIFIERS[elVerId.value];
  factorySpec.verifier = { id: v.id, params: getDefaultParams(v) };
  renderParamForm(elVerParams, v.paramSchema, factorySpec.verifier.params, refreshFactoryJson);
  refreshFactoryJson();
});
elRtId.addEventListener('change', () => {
  const rt = RUNTIMES[elRtId.value];
  factorySpec.runtime = { id: rt.id, params: getDefaultParams(rt) };
  renderParamForm(elRtParams, rt.paramSchema, factorySpec.runtime.params, refreshFactoryJson);
  refreshFactoryJson();
});

// Build & Play actions
document.getElementById('btn-lf-build').addEventListener('click', () => runFactoryBuild());
document.getElementById('btn-lf-reroll').addEventListener('click', () => runFactoryBuild({ forceRandomSeed: true }));
document.getElementById('btn-ed-reveal').addEventListener('click', () => engine.revealSolution());
document.getElementById('btn-ed-find').addEventListener('click', () => engine.findNearestUnpowered());

document.getElementById('btn-ed-play').addEventListener('click', async () => {
  if (!lastBuilt) await runFactoryBuild();
  if (!lastBuilt) return;
  const lvlId = `${factorySpec.id}_preview`;
  const lvlSpec = { ...lastBuilt.levelSpec, id: lvlId };
  try {
    const r = await fetch(`/api/objects/levels/${encodeURIComponent(lvlId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(lvlSpec)
    });
    if (r.ok) {
      window.open(`./index.html?level=${encodeURIComponent(lvlId)}`, '_blank');
      return;
    }
  } catch (_) {}
  window.open(`./index.html?mesh=${encodeURIComponent(lastBuilt.meshId)}&seed=${encodeURIComponent(lastBuilt.seed)}`, '_blank');
});

document.getElementById('btn-ed-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(elJson.value); } catch (_) {}
  showToast('Factory JSON copied');
});

document.getElementById('btn-ed-import').addEventListener('click', async () => {
  try {
    const parsed = JSON.parse(elJson.value);
    factorySpec = createDefaultFactorySpec(parsed);
    await syncUIFromFactorySpec();
    await runFactoryBuild();
    showToast('Imported LevelFactory JSON');
  } catch (err) {
    showToast(`Invalid JSON: ${err.message}`);
  }
});

// --- MeshesMenu & Custom Library Sync ---
function syncCustomMeshesDropdown(meshList) {
  customMeshList = meshList || [];
  let group = document.getElementById('ed-mesh-custom-group');
  if (!group) {
    group = document.createElement('optgroup');
    group.id = 'ed-mesh-custom-group';
    group.label = 'Custom Library';
    elMesh.appendChild(group);
  }
  const prevVal = elMesh.value;
  group.innerHTML = '';
  for (const m of customMeshList) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = `${m.title || m.id} (${m.id})`;
    group.appendChild(opt);
  }
  if (Array.from(elMesh.options).some(o => o.value === prevVal)) elMesh.value = prevVal;
  populateMarkerMeshSelect(factorySpec.startPoint?.markerMeshId);
}

const meshesMenu = mountMeshesMenu({
  engine,
  meshEditor: null,
  onToast: showToast,
  onLibraryChanged: syncCustomMeshesDropdown,
  onSelectMesh: async (spec) => {
    factorySpec.meshId = spec.id;
    if (Array.from(elMesh.options).some(o => o.value === spec.id)) elMesh.value = spec.id;
    await refreshGameFieldSelect(spec.id, 'all');
    await runFactoryBuild();
  }
});
document.getElementById('btn-ed-meshes-menu').addEventListener('click', () => meshesMenu.toggle());

// --- AI Architect Chat with Live LevelFactory Context ---
const aiChat = mountAiChat({
  startMinimized: false,
  getLevelId: () => `factory:${factorySpec.id}`,
  getContext: () => `Active LevelFactoryEditor Context:\n${JSON.stringify({
    factory: factorySpec,
    lastVerification: lastBuilt ? {
      ok: lastBuilt.verification.ok,
      isUnique: lastBuilt.verification.isUnique,
      difficulty: lastBuilt.verification.difficulty,
      fieldFaces: lastBuilt.topo.N,
      rootFace: lastBuilt.rootFace,
      issues: lastBuilt.verification.issues
    } : null,
    availableTreeGenerators: Object.keys(TREE_GENERATORS),
    availableVerifiers: Object.keys(VERIFIERS),
    availableRuntimes: Object.keys(RUNTIMES)
  }, null, 2)}`
});

// --- Boot ---
async function boot() {
  console.log('[LevelFactoryEditor] boot:start', { readyState: document.readyState });
  populateRegistrySelects();
  console.log('[LevelFactoryEditor] boot:step1_registries_populated');
  await refreshObjectRefCaches();
  console.log('[LevelFactoryEditor] boot:step2_object_refs_loaded');
  await refreshFactoryList();
  console.log('[LevelFactoryEditor] boot:step3_factory_list_loaded');
  try {
    const r = await fetch('/api/objects/level_factories/geo_180_standard');
    if (r.ok) factorySpec = createDefaultFactorySpec(await r.json());
  } catch (err) {
    console.error('[LevelFactoryEditor] default factory fetch error:', err);
  }
  await syncUIFromFactorySpec();
  console.log('[LevelFactoryEditor] boot:step4_ui_synced', { meshId: factorySpec.meshId, gameField: factorySpec.gameField });
  await runFactoryBuild();
  console.log('[LevelFactoryEditor] boot:step5_build_done');

  // Open SSE live-preview AFTER initial fetches so it never competes for HTTP/1.1 slots
  connectLivePreview((spec) => {
    loadResolvedLevel(engine, spec, null);
    syncThemeDialogInputs();
    aiChat.setLevelId(spec.id || factorySpec.id);
    showToast(`AI Live Preview: ${spec.title || spec.id}`);
  });
}

if (document.readyState !== 'loading') {
  boot();
} else {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
}

// --- Live menus ---
watchLibrary(async () => {
  window.dispatchEvent(new Event('net3:mesh-updated')); // mesh and marker menus
  await refreshObjectRefCaches();
  await refreshFactoryList(elLfSelect.value);
  await refreshGameFieldSelect(factorySpec.meshId, elGameField.value); // named sets
});
