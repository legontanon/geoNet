// Net3 Mesh Editor — Interactive 3D Voxel Sculptor, OBJ Importer, JSON Editor,
// and Topology Health Inspector backed by /api/objects/meshes.

import {
  buildTopologyFromCustomMesh,
  registerCustomMesh,
  parseObjToPolygons
} from './topology.js';

const GRID_SIZE = 6; // 6x6 X-Z voxel grid per Y layer
const MAX_LAYERS = 6;

const QUICK_TEMPLATES = {
  car: [
    [1,0,2],[2,0,2],[3,0,2],[4,0,2],
    [1,0,3],[2,0,3],[3,0,3],[4,0,3],
    [2,1,2],[3,1,2],[2,1,3],[3,1,3]
  ],
  arch: [
    [1,0,2],[1,1,2],[1,2,2],
    [3,0,2],[3,1,2],[3,2,2],
    [2,2,2]
  ],
  tower: [
    [2,0,2],[3,0,2],[2,0,3],[3,0,3],
    [2,1,2],[3,1,2],[2,1,3],[3,1,3],
    [2,2,2],[2,3,2]
  ],
  single: [[2,0,2]]
};

function injectMeshEditorStyles() {
  if (document.getElementById('net3-mesh-editor-styles')) return;
  const style = document.createElement('style');
  style.id = 'net3-mesh-editor-styles';
  style.textContent = `
    .n3me-dlg {
      position: fixed; top: 16px; left: 346px; z-index: 45;
      width: 356px; max-width: calc(100vw - 32px);
      max-height: calc(100vh - 32px);
      display: flex; flex-direction: column; overflow: hidden;
      border-radius: 16px;
      background: rgba(13, 17, 25, 0.96); color: #e2e8f0;
      border: 1px solid rgba(52, 211, 153, 0.3);
      box-shadow: 0 18px 50px rgba(0, 0, 0, 0.65);
      backdrop-filter: blur(14px);
      font-family: 'Inter', system-ui, sans-serif;
      font-size: 12px;
    }
    .n3me-dlg.hidden { display: none !important; }
    .n3me-hdr {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 12px;
      background: rgba(18, 25, 38, 0.96);
      border-bottom: 1px solid rgba(148, 163, 184, 0.16);
      cursor: grab; user-select: none;
    }
    .n3me-hdr:active { cursor: grabbing; }
    .n3me-body {
      padding: 12px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px;
    }
    .n3me-tabs {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px;
      background: rgba(15, 23, 42, 0.85); padding: 3px; border-radius: 10px;
      border: 1px solid rgba(148, 163, 184, 0.16);
    }
    .n3me-tab {
      border: 0; border-radius: 7px; padding: 5px 6px; font-size: 11px; font-weight: 600;
      background: transparent; color: #94a3b8; cursor: pointer;
    }
    .n3me-tab.active { background: rgba(16, 185, 129, 0.22); color: #6ee7b7; }
    .n3me-grid {
      display: grid; grid-template-columns: repeat(${GRID_SIZE}, 1fr); gap: 4px;
      background: rgba(8, 12, 20, 0.9); padding: 8px; border-radius: 10px;
      border: 1px solid rgba(148, 163, 184, 0.15);
    }
    .n3me-cell {
      aspect-ratio: 1; border-radius: 6px; cursor: pointer;
      border: 1px solid rgba(148, 163, 184, 0.18);
      background: rgba(24, 32, 48, 0.7);
      color: #64748b; font: 600 10px/1 'JetBrains Mono', monospace;
      display: flex; align-items: center; justify-content: center;
      transition: all 0.1s ease;
    }
    .n3me-cell:hover { border-color: #38bdf8; }
    .n3me-cell.below { background: rgba(56, 189, 248, 0.12); border-style: dashed; }
    .n3me-cell.on {
      background: rgba(16, 185, 129, 0.35); border-color: #34d399; color: #ecfdf5;
      box-shadow: inset 0 0 8px rgba(52, 211, 153, 0.35);
    }
    .n3me-layers { display: flex; gap: 4px; }
    .n3me-layer-btn {
      flex: 1; padding: 4px 0; border-radius: 6px; font-size: 10px; font-weight: 600;
      font-family: 'JetBrains Mono', monospace;
      background: rgba(30, 41, 59, 0.8); color: #94a3b8;
      border: 1px solid rgba(148, 163, 184, 0.18); cursor: pointer;
    }
    .n3me-layer-btn.active { background: rgba(14, 165, 233, 0.25); color: #7dd3fc; border-color: #38bdf8; }
    .n3me-health {
      display: grid; grid-template-columns: repeat(2, 1fr); gap: 4px 10px;
      padding: 8px 10px; border-radius: 10px;
      background: rgba(15, 23, 42, 0.85); border: 1px solid rgba(148, 163, 184, 0.15);
      font-family: 'JetBrains Mono', monospace; font-size: 10px; color: #cbd5e1;
    }
    .n3me-input {
      width: 100%; background: rgba(22, 29, 43, 0.95); color: #e2e8f0;
      border: 1px solid rgba(148, 163, 184, 0.22); border-radius: 8px;
      padding: 5px 8px; font-size: 11px; outline: none;
      font-family: 'JetBrains Mono', monospace;
      user-select: text; -webkit-user-select: text;
    }
    .n3me-input:focus { border-color: #34d399; }
  `;
  document.head.appendChild(style);
}

function inspectTopologyHealth(topo) {
  let openEdges = 0;
  for (let e = 0; e < topo.M; e++) {
    if (topo.edgeFaces[e][1] === -1) openEdges++;
  }
  const sideHist = {};
  for (let f = 0; f < topo.N; f++) {
    const k = topo.faceSides[f];
    sideHist[k] = (sideHist[k] || 0) + 1;
  }
  const polys = Object.entries(sideHist).map(([k, v]) => `${v}×${k}`).join(' ');
  return {
    faces: topo.N,
    edges: topo.M,
    openEdges,
    watertight: openEdges === 0,
    hexBtns: topo.hexVertices.length,
    polys
  };
}

export function mountMeshEditor({ engine, onToast = () => {}, onMeshApplied = () => {} }) {
  injectMeshEditorStyles();

  let activeTab = 'voxels';
  let activeLayerY = 0;
  let voxelSet = new Set(QUICK_TEMPLATES.car.map(v => v.join(',')));
  let currentSpec = {
    id: 'voxel_car',
    kind: 'mesh',
    title: 'Low-Poly Voxel Car',
    format: 'voxels',
    style: 'beveled',
    sub: 1,
    voxels: QUICK_TEMPLATES.car.map(v => [...v])
  };

  const dlg = document.createElement('section');
  dlg.className = 'n3me-dlg hidden';
  dlg.innerHTML = `
    <div class="n3me-hdr" id="n3me-drag">
      <div style="display:flex;align-items:center;gap:7px;">
        <span style="width:8px;height:8px;border-radius:9999px;background:#34d399;box-shadow:0 0 8px #34d399;"></span>
        <strong style="font-size:12px;letter-spacing:0.04em;text-transform:uppercase;color:#f8fafc;">Mesh Editor</strong>
      </div>
      <button id="n3me-close" class="btn-hud" style="padding:2px 8px;border-radius:6px;font-size:11px;">✕</button>
    </div>

    <div class="n3me-body">
      <!-- Library Loader -->
      <div style="display:flex;gap:6px;">
        <select id="n3me-lib" class="n3me-input" style="flex:1;"></select>
        <button id="n3me-refresh" class="btn-hud" style="padding:4px 8px;border-radius:8px;font-size:11px;" title="Reload saved meshes">↻</button>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        <input id="n3me-id" class="n3me-input" placeholder="mesh_id (e.g. my_car)" value="voxel_car" />
        <input id="n3me-title" class="n3me-input" placeholder="Display Title" value="Low-Poly Voxel Car" />
      </div>

      <!-- Mode Tabs -->
      <div class="n3me-tabs">
        <button class="n3me-tab active" data-tab="voxels">Voxel Grid</button>
        <button class="n3me-tab" data-tab="obj">OBJ Import</button>
        <button class="n3me-tab" data-tab="json">Raw JSON</button>
      </div>

      <!-- Tab 1: Voxel Sculptor -->
      <div id="n3me-pane-voxels" style="display:flex;flex-direction:column;gap:8px;">
        <div style="display:grid;grid-template-columns:1fr 78px;gap:6px;">
          <select id="n3me-style" class="n3me-input">
            <option value="beveled" selected>Style: Beveled (45°)</option>
            <option value="square">Style: Square (90°)</option>
          </select>
          <select id="n3me-sub" class="n3me-input" title="Subdivision per voxel">
            <option value="1" selected>Sub: 1</option>
            <option value="2">Sub: 2</option>
            <option value="3">Sub: 3</option>
          </select>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;font-size:10px;color:#94a3b8;">
          <span>Layer Y (dashed = voxel below)</span>
          <span id="n3me-vox-count" class="mono" style="color:#6ee7b7;">0 voxels</span>
        </div>
        <div class="n3me-layers" id="n3me-layers"></div>
        <div class="n3me-grid" id="n3me-grid"></div>

        <div style="display:flex;gap:4px;">
          <button class="btn-hud" data-tpl="car" style="flex:1;padding:4px;border-radius:6px;font-size:10px;">Car</button>
          <button class="btn-hud" data-tpl="arch" style="flex:1;padding:4px;border-radius:6px;font-size:10px;">Arch</button>
          <button class="btn-hud" data-tpl="tower" style="flex:1;padding:4px;border-radius:6px;font-size:10px;">Tower</button>
          <button class="btn-hud" data-tpl="single" style="flex:1;padding:4px;border-radius:6px;font-size:10px;color:#fb7185;">Clear</button>
        </div>
      </div>

      <!-- Tab 2: OBJ Importer -->
      <div id="n3me-pane-obj" style="display:none;flex-direction:column;gap:6px;">
        <label class="btn-hud" style="padding:6px 10px;border-radius:8px;text-align:center;cursor:pointer;font-size:11px;color:#7dd3fc;">
          Upload .obj File
          <input id="n3me-obj-file" type="file" accept=".obj,.txt" style="display:none;" />
        </label>
        <textarea id="n3me-obj-text" class="n3me-input" rows="8" placeholder="Paste Wavefront .obj vertices (v x y z) and faces (f a b c [d])..."></textarea>
        <button id="n3me-obj-apply" class="btn-hud" style="padding:6px;border-radius:8px;font-size:11px;color:#6ee7b7;">Parse &amp; Preview OBJ</button>
      </div>

      <!-- Tab 3: Raw JSON -->
      <div id="n3me-pane-json" style="display:none;flex-direction:column;gap:6px;">
        <textarea id="n3me-json-text" class="n3me-input" rows="10" placeholder="Custom mesh JSON..."></textarea>
        <button id="n3me-json-apply" class="btn-hud" style="padding:6px;border-radius:8px;font-size:11px;color:#6ee7b7;">Apply JSON to Viewport</button>
      </div>

      <!-- Health Inspector -->
      <div class="n3me-health" id="n3me-health">
        <div>Faces: —</div>
        <div>Edges: —</div>
        <div>Polys: —</div>
        <div>Watertight: —</div>
      </div>

      <!-- Actions -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        <button id="n3me-save" class="btn-hud" style="padding:7px;border-radius:8px;font-weight:600;color:#6ee7b7;">Save to Library</button>
        <button id="n3me-play" style="padding:7px;border-radius:8px;font-weight:700;background:#10b981;color:#022c22;border:0;cursor:pointer;">Play as Puzzle</button>
      </div>
    </div>
  `;
  document.body.appendChild(dlg);

  const elLib = dlg.querySelector('#n3me-lib');
  const elId = dlg.querySelector('#n3me-id');
  const elTitle = dlg.querySelector('#n3me-title');
  const elStyle = dlg.querySelector('#n3me-style');
  const elSub = dlg.querySelector('#n3me-sub');
  const elVoxCount = dlg.querySelector('#n3me-vox-count');
  const elLayers = dlg.querySelector('#n3me-layers');
  const elGrid = dlg.querySelector('#n3me-grid');
  const elHealth = dlg.querySelector('#n3me-health');
  const elObjText = dlg.querySelector('#n3me-obj-text');
  const elObjFile = dlg.querySelector('#n3me-obj-file');
  const elJsonText = dlg.querySelector('#n3me-json-text');

  // --- Draggable Header ---
  const elDrag = dlg.querySelector('#n3me-drag');
  let dragging = false, offX = 0, offY = 0;
  elDrag.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    dragging = true;
    const r = dlg.getBoundingClientRect();
    dlg.style.left = `${r.left}px`;
    dlg.style.top = `${r.top}px`;
    offX = e.clientX - r.left;
    offY = e.clientY - r.top;
    elDrag.setPointerCapture(e.pointerId);
  });
  elDrag.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    dlg.style.left = `${Math.max(8, Math.min(window.innerWidth - dlg.offsetWidth - 8, e.clientX - offX))}px`;
    dlg.style.top = `${Math.max(8, Math.min(window.innerHeight - dlg.offsetHeight - 8, e.clientY - offY))}px`;
  });
  elDrag.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    try { elDrag.releasePointerCapture(e.pointerId); } catch (_) {}
  });

  // --- Tabs ---
  function switchTab(tab) {
    activeTab = tab;
    dlg.querySelectorAll('.n3me-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    dlg.querySelector('#n3me-pane-voxels').style.display = tab === 'voxels' ? 'flex' : 'none';
    dlg.querySelector('#n3me-pane-obj').style.display = tab === 'obj' ? 'flex' : 'none';
    dlg.querySelector('#n3me-pane-json').style.display = tab === 'json' ? 'flex' : 'none';
    if (tab === 'json') elJsonText.value = JSON.stringify(currentSpec, null, 2);
  }
  dlg.querySelectorAll('.n3me-tab').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  // --- Voxel Grid UI ---
  function renderLayers() {
    elLayers.innerHTML = '';
    for (let y = 0; y < MAX_LAYERS; y++) {
      const btn = document.createElement('button');
      btn.className = 'n3me-layer-btn' + (y === activeLayerY ? ' active' : '');
      btn.textContent = `Y=${y}`;
      btn.addEventListener('click', () => {
        activeLayerY = y;
        renderLayers();
        renderGrid();
      });
      elLayers.appendChild(btn);
    }
  }

  function renderGrid() {
    elGrid.innerHTML = '';
    elVoxCount.textContent = `${voxelSet.size} voxel${voxelSet.size === 1 ? '' : 's'}`;
    for (let z = 0; z < GRID_SIZE; z++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        const key = `${x},${activeLayerY},${z}`;
        const belowKey = `${x},${activeLayerY - 1},${z}`;
        const isOn = voxelSet.has(key);
        const hasBelow = activeLayerY > 0 && voxelSet.has(belowKey);

        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'n3me-cell' + (isOn ? ' on' : (hasBelow ? ' below' : ''));
        cell.textContent = isOn ? '■' : (hasBelow ? '·' : '');
        cell.title = `(${x}, ${activeLayerY}, ${z})`;
        cell.addEventListener('click', () => {
          if (voxelSet.has(key)) {
            if (voxelSet.size <= 1) {
              onToast('Keep at least 1 voxel');
              return;
            }
            voxelSet.delete(key);
          } else {
            voxelSet.add(key);
          }
          syncSpecFromVoxels();
          renderGrid();
          previewCurrentMesh(false);
        });
        elGrid.appendChild(cell);
      }
    }
  }

  function syncSpecFromVoxels() {
    const voxels = [...voxelSet].map(s => s.split(',').map(Number));
    currentSpec = {
      id: (elId.value.trim() || 'custom_mesh').replace(/[^a-zA-Z0-9_-]/g, '_'),
      kind: 'mesh',
      title: elTitle.value.trim() || 'Custom Voxel Mesh',
      format: 'voxels',
      style: elStyle.value,
      sub: parseInt(elSub.value, 10) || 1,
      voxels
    };
    elJsonText.value = JSON.stringify(currentSpec, null, 2);
  }

  function loadSpecIntoUI(spec) {
    currentSpec = { ...spec, kind: 'mesh' };
    elId.value = spec.id || 'custom_mesh';
    elTitle.value = spec.title || spec.id || 'Custom Mesh';
    elJsonText.value = JSON.stringify(currentSpec, null, 2);

    if (spec.format === 'voxels' && Array.isArray(spec.voxels)) {
      elStyle.value = spec.style === 'square' ? 'square' : 'beveled';
      elSub.value = String(spec.sub || 1);
      // Center voxels nicely inside the 6x6 grid if possible
      const minX = Math.min(...spec.voxels.map(v => v[0]));
      const minY = Math.min(...spec.voxels.map(v => v[1]));
      const minZ = Math.min(...spec.voxels.map(v => v[2]));
      const offX = minX < 0 ? -minX : 0;
      const offY = minY < 0 ? -minY : 0;
      const offZ = minZ < 0 ? -minZ : 0;
      voxelSet = new Set(spec.voxels.map(v => `${v[0] + offX},${v[1] + offY},${v[2] + offZ}`));
      activeLayerY = 0;
      renderLayers();
      renderGrid();
      switchTab('voxels');
    } else if (spec.format === 'obj') {
      elObjText.value = spec.obj || '';
      switchTab('obj');
    } else {
      switchTab('json');
    }
  }

  function previewCurrentMesh(scramble = false) {
    try {
      currentSpec.id = (elId.value.trim() || 'custom_mesh').replace(/[^a-zA-Z0-9_-]/g, '_');
      currentSpec.title = elTitle.value.trim() || currentSpec.id;
      const topo = buildTopologyFromCustomMesh(currentSpec);
      const health = inspectTopologyHealth(topo);
      elHealth.innerHTML = `
        <div>Faces: <span style="color:#f8fafc;">${health.faces}</span></div>
        <div>Edges: <span style="color:#f8fafc;">${health.edges}</span></div>
        <div>Polys: <span style="color:#7dd3fc;">${health.polys}</span></div>
        <div>Mesh: <span style="color:${health.watertight ? '#34d399' : '#fbbf24'};">${health.watertight ? 'Watertight ✓' : `${health.openEdges} open`}</span></div>
      `;

      registerCustomMesh(currentSpec);
      engine.loadLevel({
        meshId: currentSpec.id,
        targetTier: 'Any',
        seed: scramble ? null : '0x12345678',
        abandonReason: 'mesh_editor_preview'
      });
      if (!scramble) engine.revealSolution();
      onMeshApplied(currentSpec);
    } catch (err) {
      onToast(`Mesh error: ${err.message}`);
    }
  }

  async function refreshLibraryList(selectId = null) {
    try {
      const resp = await fetch('/api/objects/meshes');
      if (!resp.ok) return;
      const data = await resp.json();
      const items = data.items || [];
      elLib.innerHTML = `<option value="">-- Load Saved Mesh (${items.length}) --</option>` +
        items.map(it => `<option value="${it.id}">${it.id} (${it.title})</option>`).join('');
      if (selectId) elLib.value = selectId;
    } catch (_) {}
  }

  elLib.addEventListener('change', async () => {
    const id = elLib.value;
    if (!id) return;
    try {
      const resp = await fetch(`/api/objects/meshes/${encodeURIComponent(id)}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const spec = await resp.json();
      loadSpecIntoUI(spec);
      previewCurrentMesh(false);
      onToast(`Loaded mesh: ${id}`);
    } catch (err) {
      onToast(`Failed to load ${id}: ${err.message}`);
    }
  });

  dlg.querySelector('#n3me-refresh').addEventListener('click', () => refreshLibraryList());
  elStyle.addEventListener('change', () => { syncSpecFromVoxels(); previewCurrentMesh(false); });
  elSub.addEventListener('change', () => { syncSpecFromVoxels(); previewCurrentMesh(false); });

  dlg.querySelectorAll('button[data-tpl]').forEach(btn => {
    btn.addEventListener('click', () => {
      const pts = QUICK_TEMPLATES[btn.dataset.tpl];
      voxelSet = new Set(pts.map(v => v.join(',')));
      activeLayerY = 0;
      syncSpecFromVoxels();
      renderLayers();
      renderGrid();
      previewCurrentMesh(false);
    });
  });

  elObjFile.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      elObjText.value = String(reader.result || '');
      if (!elId.value.trim() || elId.value === 'voxel_car') {
        elId.value = f.name.replace(/\.obj$/i, '').replace(/[^a-zA-Z0-9_-]/g, '_');
      }
      elTitle.value = f.name;
      dlg.querySelector('#n3me-obj-apply').click();
    };
    reader.readAsText(f);
  });

  dlg.querySelector('#n3me-obj-apply').addEventListener('click', () => {
    const txt = elObjText.value.trim();
    if (!txt) { onToast('Paste or upload an .obj first'); return; }
    const polys = parseObjToPolygons(txt);
    if (polys.length === 0) { onToast('No faces found in OBJ'); return; }
    currentSpec = {
      id: (elId.value.trim() || 'obj_mesh').replace(/[^a-zA-Z0-9_-]/g, '_'),
      kind: 'mesh',
      title: elTitle.value.trim() || 'Imported OBJ',
      format: 'obj',
      obj: txt
    };
    previewCurrentMesh(false);
    onToast(`Parsed ${polys.length} faces from OBJ`);
  });

  dlg.querySelector('#n3me-json-apply').addEventListener('click', () => {
    try {
      const parsed = JSON.parse(elJsonText.value);
      loadSpecIntoUI(parsed);
      previewCurrentMesh(false);
      onToast(`Applied JSON mesh: ${parsed.id || 'custom'}`);
    } catch (err) {
      onToast(`Invalid JSON: ${err.message}`);
    }
  });

  dlg.querySelector('#n3me-save').addEventListener('click', async () => {
    if (activeTab === 'voxels') syncSpecFromVoxels();
    const id = (elId.value.trim() || 'custom_mesh').replace(/[^a-zA-Z0-9_-]/g, '_');
    currentSpec.id = id;
    currentSpec.title = elTitle.value.trim() || id;
    try {
      const resp = await fetch(`/api/objects/meshes/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(currentSpec)
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      registerCustomMesh(currentSpec);
      await refreshLibraryList(id);
      onToast(`Saved mesh "${id}" to static/levels/meshes/`);
    } catch (err) {
      onToast(`Save failed: ${err.message}`);
    }
  });

  dlg.querySelector('#n3me-play').addEventListener('click', () => {
    if (activeTab === 'voxels') syncSpecFromVoxels();
    previewCurrentMesh(true);
    onToast(`Generated playable puzzle on ${currentSpec.id}`);
  });

  dlg.querySelector('#n3me-close').addEventListener('click', () => dlg.classList.add('hidden'));

  // Listen for AI-created meshes via ai_chat.js
  window.addEventListener('net3:mesh-updated', async (ev) => {
    const meshId = ev.detail && ev.detail.id;
    await refreshLibraryList(meshId);
    if (meshId) {
      try {
        const resp = await fetch(`/api/objects/meshes/${encodeURIComponent(meshId)}`);
        if (resp.ok) {
          const spec = await resp.json();
          loadSpecIntoUI(spec);
          previewCurrentMesh(false);
        }
      } catch (_) {}
    }
  });

  renderLayers();
  renderGrid();
  refreshLibraryList();

  return {
    toggle: () => {
      const willOpen = dlg.classList.contains('hidden');
      dlg.classList.toggle('hidden');
      if (willOpen) refreshLibraryList();
    },
    open: () => { dlg.classList.remove('hidden'); refreshLibraryList(); },
    close: () => dlg.classList.add('hidden'),
    loadMeshById: async (id) => {
      const resp = await fetch(`/api/objects/meshes/${encodeURIComponent(id)}`);
      if (resp.ok) {
        const spec = await resp.json();
        loadSpecIntoUI(spec);
        previewCurrentMesh(false);
      }
    }
  };
}
