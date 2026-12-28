// Net3 MeshesMenu — Browse, create, retrieve, edit, and safely delete unused meshes by ID.
// Backed by /api/meshes (GET, POST, PUT, DELETE with unused-only reference protection).

import { registerCustomMesh, CUSTOM_MESHES, MESH_PRESETS } from './topology.js';

const STARTER_TEMPLATES = {
  cube: [[0, 0, 0]],
  arch: [[0, 0, 0], [0, 1, 0], [0, 2, 0], [2, 0, 0], [2, 1, 0], [2, 2, 0], [1, 2, 0]],
  tower: [[0, 0, 0], [1, 0, 0], [0, 0, 1], [1, 0, 1], [0, 1, 0], [1, 1, 0], [0, 1, 1], [1, 1, 1], [0, 2, 0]],
  car: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0], [0, 0, 1], [1, 0, 1], [2, 0, 1], [3, 0, 1], [1, 1, 0], [2, 1, 0], [1, 1, 1], [2, 1, 1]]
};

function injectMeshesMenuStyles() {
  if (document.getElementById('net3-meshes-menu-styles')) return;
  const style = document.createElement('style');
  style.id = 'net3-meshes-menu-styles';
  style.textContent = `
    .n3mm-dlg {
      position: fixed; top: 16px; left: 346px; z-index: 46;
      width: 390px; max-width: calc(100vw - 32px);
      max-height: calc(100vh - 32px);
      display: flex; flex-direction: column; overflow: hidden;
      border-radius: 16px;
      background: rgba(13, 17, 25, 0.96); color: #e2e8f0;
      border: 1px solid rgba(56, 189, 248, 0.32);
      box-shadow: 0 18px 50px rgba(0, 0, 0, 0.65);
      backdrop-filter: blur(14px);
      font-family: 'Inter', system-ui, sans-serif;
      font-size: 12px;
    }
    .n3mm-dlg.hidden { display: none !important; }
    .n3mm-hdr {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 10px 12px;
      background: rgba(18, 25, 38, 0.96);
      border-bottom: 1px solid rgba(148, 163, 184, 0.16);
      cursor: grab; user-select: none;
    }
    .n3mm-hdr:active { cursor: grabbing; }
    .n3mm-body {
      padding: 12px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px;
      min-height: 0; flex: 1;
    }
    .n3mm-input {
      width: 100%; background: rgba(22, 29, 43, 0.95); color: #e2e8f0;
      border: 1px solid rgba(148, 163, 184, 0.22); border-radius: 8px;
      padding: 5px 8px; font-size: 11px; outline: none;
      font-family: 'JetBrains Mono', monospace;
      user-select: text !important; -webkit-user-select: text !important;
    }
    .n3mm-input:focus { border-color: #38bdf8; }
    .n3mm-filters {
      display: flex; gap: 4px; align-items: center;
    }
    .n3mm-fbtn {
      flex: 1; border-radius: 7px; padding: 4px 6px; font-size: 10px; font-weight: 600;
      background: rgba(24, 32, 48, 0.85); color: #94a3b8;
      border: 1px solid rgba(148, 163, 184, 0.16); cursor: pointer;
    }
    .n3mm-fbtn.active { background: rgba(14, 165, 233, 0.22); color: #7dd3fc; border-color: rgba(56, 189, 248, 0.55); }
    .n3mm-create {
      background: rgba(15, 23, 42, 0.9); border: 1px solid rgba(52, 211, 153, 0.28);
      border-radius: 12px; padding: 10px; display: flex; flex-direction: column; gap: 7px;
    }
    .n3mm-create.hidden { display: none; }
    .n3mm-list {
      display: flex; flex-direction: column; gap: 6px;
      overflow-y: auto; max-height: 54vh; padding-right: 2px;
    }
    .n3mm-card {
      background: rgba(20, 27, 40, 0.85);
      border: 1px solid rgba(148, 163, 184, 0.16);
      border-radius: 10px; padding: 8px 10px;
      display: flex; flex-direction: column; gap: 6px;
      transition: border-color 0.12s ease;
    }
    .n3mm-card:hover { border-color: rgba(56, 189, 248, 0.45); }
    .n3mm-card.active { border-color: #38bdf8; background: rgba(14, 165, 233, 0.12); }
    .n3mm-row-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .n3mm-id { font-family: 'JetBrains Mono', monospace; font-size: 11px; font-weight: 600; color: #f8fafc; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .n3mm-title { font-size: 10px; color: #94a3b8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .n3mm-badge {
      font-family: 'JetBrains Mono', monospace; font-size: 9px; font-weight: 600;
      padding: 2px 6px; border-radius: 9999px; white-space: nowrap;
    }
    .n3mm-badge-fmt { background: rgba(56, 189, 248, 0.14); color: #7dd3fc; border: 1px solid rgba(56, 189, 248, 0.3); }
    .n3mm-badge-unused { background: rgba(16, 185, 129, 0.14); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.3); }
    .n3mm-badge-used { background: rgba(245, 158, 11, 0.14); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.32); cursor: help; }
    .n3mm-actions { display: flex; gap: 5px; align-items: center; }
    .n3mm-btn {
      background: rgba(30, 41, 59, 0.9); color: #cbd5e1;
      border: 1px solid rgba(148, 163, 184, 0.2); border-radius: 6px;
      padding: 3px 8px; font-size: 10px; font-weight: 600; cursor: pointer;
    }
    .n3mm-btn:hover:not(:disabled) { border-color: #38bdf8; color: #fff; }
    .n3mm-btn:disabled { opacity: 0.38; cursor: not-allowed; }
    .n3mm-btn-del { color: #fda4af; border-color: rgba(244, 63, 94, 0.35); margin-left: auto; }
    .n3mm-btn-del.armed { background: rgba(225, 29, 72, 0.35); color: #fff; border-color: #fb7185; }
    .n3mm-empty { text-align: center; color: #64748b; padding: 18px 8px; font-size: 11px; }
  `;
  document.head.appendChild(style);
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function mountMeshesMenu({
  engine,
  meshEditor = null,
  onToast = () => {},
  onSelectMesh = () => {},
  onLibraryChanged = () => {}
}) {
  injectMeshesMenuStyles();

  let meshes = [];
  let filterMode = 'all'; // all | unused | used
  let searchQuery = '';
  let armedDeleteId = null;

  const dlg = document.createElement('section');
  dlg.className = 'n3mm-dlg hidden';
  dlg.id = 'n3-meshes-menu';
  dlg.innerHTML = `
    <div class="n3mm-hdr" id="n3mm-drag">
      <div style="display:flex;align-items:center;gap:7px;">
        <span style="width:8px;height:8px;border-radius:9999px;background:#38bdf8;box-shadow:0 0 8px #38bdf8;"></span>
        <strong style="font-size:12px;letter-spacing:0.04em;text-transform:uppercase;color:#f8fafc;">Meshes Menu</strong>
        <span id="n3mm-count" class="n3mm-badge n3mm-badge-fmt">0</span>
      </div>
      <div style="display:flex;gap:5px;">
        <button id="n3mm-btn-new" class="n3mm-btn" style="color:#6ee7b7;border-color:rgba(52,211,153,0.4);">+ New</button>
        <button id="n3mm-btn-refresh" class="n3mm-btn" title="Refresh from server">↻</button>
        <button id="n3mm-btn-close" class="n3mm-btn">✕</button>
      </div>
    </div>

    <div class="n3mm-body">
      <!-- Inline Create Mesh Form -->
      <div id="n3mm-create-box" class="n3mm-create hidden">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#6ee7b7;">Create New Mesh</span>
          <button id="n3mm-create-cancel" class="n3mm-btn" style="padding:1px 6px;">Cancel</button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
          <input id="n3mm-new-id" class="n3mm-input" placeholder="mesh_id (e.g. moon_base)" />
          <input id="n3mm-new-title" class="n3mm-input" placeholder="Display Title" />
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
          <select id="n3mm-new-fmt" class="n3mm-input">
            <option value="voxels">Format: Voxels</option>
            <option value="mesh_edit">Format: Mesh Edit</option>
          </select>
          <select id="n3mm-new-tpl" class="n3mm-input">
            <option value="cube">Template: Single Block</option>
            <option value="car">Template: Voxel Car</option>
            <option value="arch">Template: Portal Arch</option>
            <option value="tower">Template: Watchtower</option>
          </select>
        </div>
        <select id="n3mm-new-base" class="n3mm-input" style="display:none;">
          <option value="geo_180">Base: Geodesic (180 tri)</option>
          <option value="geo_80">Base: Geodesic (80 tri)</option>
          <option value="ico_20">Base: Icosahedron (20 tri)</option>
          <option value="pentakis_60">Base: Pentakis Dodecahedron (60)</option>
          <option value="bevel_98">Base: Beveled Cube (98)</option>
          <option value="cube_54">Base: Square Cube (54)</option>
        </select>
        <button id="n3mm-create-submit" style="padding:6px;border-radius:8px;font-weight:700;font-size:11px;background:#10b981;color:#022c22;border:0;cursor:pointer;">
          Create &amp; Store Mesh
        </button>
      </div>

      <!-- Search & Usage Filters -->
      <input id="n3mm-search" class="n3mm-input" type="text" placeholder="Search meshes by id, title, or format..." />
      <div class="n3mm-filters">
        <button class="n3mm-fbtn active" data-filter="all">All</button>
        <button class="n3mm-fbtn" data-filter="unused">Unused</button>
        <button class="n3mm-fbtn" data-filter="used">In Use</button>
      </div>

      <!-- Mesh Cards -->
      <div id="n3mm-list" class="n3mm-list"></div>
    </div>
  `;
  document.body.appendChild(dlg);

  const elCount = dlg.querySelector('#n3mm-count');
  const elCreateBox = dlg.querySelector('#n3mm-create-box');
  const elNewId = dlg.querySelector('#n3mm-new-id');
  const elNewTitle = dlg.querySelector('#n3mm-new-title');
  const elNewFmt = dlg.querySelector('#n3mm-new-fmt');
  const elNewTpl = dlg.querySelector('#n3mm-new-tpl');
  const elNewBase = dlg.querySelector('#n3mm-new-base');
  const elSearch = dlg.querySelector('#n3mm-search');
  const elList = dlg.querySelector('#n3mm-list');

  // --- Draggable Header ---
  const elDrag = dlg.querySelector('#n3mm-drag');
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

  // --- API Operations ---
  async function fetchMeshes() {
    try {
      const resp = await fetch('/api/meshes');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      meshes = data.meshes || [];
      elCount.textContent = String(meshes.length);
      onLibraryChanged(meshes);
      renderList();
    } catch (err) {
      onToast(`Failed to load meshes: ${err.message}`);
    }
  }

  async function retrieveMeshById(id) {
    const resp = await fetch(`/api/meshes/${encodeURIComponent(id)}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const spec = await resp.json();
    registerCustomMesh(spec);
    return spec;
  }

  async function loadMeshIntoViewport(id) {
    try {
      const spec = await retrieveMeshById(id);
      engine.loadLevel({ meshId: spec.id, targetTier: 'Any', seed: null, abandonReason: 'meshes_menu_load' });
      onSelectMesh(spec);
      renderList();
      onToast(`Loaded mesh: ${spec.id}`);
    } catch (err) {
      onToast(`Load failed: ${err.message}`);
    }
  }

  async function deleteUnusedMesh(id) {
    try {
      const resp = await fetch(`/api/meshes/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        if (data.error === 'mesh_in_use') {
          onToast(`Cannot delete "${id}": used by ${(data.usedBy || []).join(', ')}`);
        } else {
          onToast(`Delete failed: ${data.error || resp.status}`);
        }
        return;
      }
      delete CUSTOM_MESHES[id];
      delete MESH_PRESETS[id];
      armedDeleteId = null;
      window.dispatchEvent(new CustomEvent('net3:mesh-deleted', { detail: { id } }));
      await fetchMeshes();
      onToast(`Deleted unused mesh: ${id}`);
    } catch (err) {
      onToast(`Delete failed: ${err.message}`);
    }
  }

  async function createMeshFromForm() {
    const rawId = elNewId.value.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!rawId) {
      onToast('Enter a valid mesh ID (letters, numbers, _ or -)');
      elNewId.focus();
      return;
    }
    const title = elNewTitle.value.trim() || rawId;
    const fmt = elNewFmt.value;

    let payload;
    if (fmt === 'mesh_edit') {
      payload = {
        id: rawId,
        kind: 'mesh',
        title,
        format: 'mesh_edit',
        baseMesh: elNewBase.value || 'geo_180',
        edits: []
      };
    } else {
      const tpl = STARTER_TEMPLATES[elNewTpl.value] || STARTER_TEMPLATES.cube;
      payload = {
        id: rawId,
        kind: 'mesh',
        title,
        format: 'voxels',
        style: 'beveled',
        sub: 1,
        voxels: tpl.map(v => [...v])
      };
    }

    try {
      const resp = await fetch('/api/meshes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      registerCustomMesh(data.mesh);
      elCreateBox.classList.add('hidden');
      elNewId.value = '';
      elNewTitle.value = '';
      window.dispatchEvent(new CustomEvent('net3:mesh-updated', { detail: { id: rawId } }));
      await fetchMeshes();
      await loadMeshIntoViewport(rawId);
      onToast(`Created mesh: ${rawId}`);
    } catch (err) {
      onToast(`Create failed: ${err.message}`);
    }
  }

  // --- Rendering ---
  function renderList() {
    const q = searchQuery.toLowerCase();
    const filtered = meshes.filter(m => {
      if (filterMode === 'unused' && m.inUse) return false;
      if (filterMode === 'used' && !m.inUse) return false;
      if (!q) return true;
      return (m.id || '').toLowerCase().includes(q)
        || (m.title || '').toLowerCase().includes(q)
        || (m.format || '').toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      elList.innerHTML = `<div class="n3mm-empty">No meshes match this filter.</div>`;
      return;
    }

    elList.innerHTML = '';
    for (const m of filtered) {
      const isCurrent = engine.currentMeshId === m.id;
      const isArmed = armedDeleteId === m.id;
      const usedTip = m.inUse ? `Referenced by:\n${(m.usedBy || []).join('\n')}` : 'Not referenced by any board, level, or mesh';

      const card = document.createElement('div');
      card.className = 'n3mm-card' + (isCurrent ? ' active' : '');
      card.innerHTML = `
        <div class="n3mm-row-top">
          <div style="min-width:0;flex:1;">
            <div class="n3mm-id">${escapeHtml(m.id)}</div>
            <div class="n3mm-title">${escapeHtml(m.title || m.id)}${m.baseMesh ? ` · base:${escapeHtml(m.baseMesh)}` : ''}</div>
          </div>
          <span class="n3mm-badge n3mm-badge-fmt">${escapeHtml(m.format || 'mesh')}</span>
          <span class="n3mm-badge ${m.inUse ? 'n3mm-badge-used' : 'n3mm-badge-unused'}" title="${escapeHtml(usedTip)}">
            ${m.inUse ? `Used (${m.usedBy.length})` : 'Unused'}
          </span>
        </div>
        <div class="n3mm-actions">
          <button class="n3mm-btn" data-act="load" style="color:#7dd3fc;">Load</button>
          ${meshEditor ? '<button class="n3mm-btn" data-act="edit" style="color:#6ee7b7;">Edit</button>' : ''}
          <button class="n3mm-btn" data-act="copy" title="Copy mesh ID">Copy ID</button>
          <button class="n3mm-btn n3mm-btn-del ${isArmed ? 'armed' : ''}" data-act="delete" ${m.canDelete ? '' : 'disabled'} title="${m.canDelete ? 'Delete unused mesh' : escapeHtml(usedTip)}">
            ${isArmed ? 'Confirm?' : 'Delete'}
          </button>
        </div>
      `;

      card.querySelector('[data-act="load"]').addEventListener('click', () => {
        armedDeleteId = null;
        loadMeshIntoViewport(m.id);
      });

      const editBtn = card.querySelector('[data-act="edit"]');
      if (editBtn && meshEditor) {
        editBtn.addEventListener('click', async () => {
          armedDeleteId = null;
          meshEditor.open();
          await meshEditor.loadMeshById(m.id);
        });
      }

      card.querySelector('[data-act="copy"]').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(m.id); } catch (_) {}
        onToast(`Copied ID: ${m.id}`);
      });

      const delBtn = card.querySelector('[data-act="delete"]');
      delBtn.addEventListener('click', () => {
        if (!m.canDelete) return;
        if (armedDeleteId !== m.id) {
          armedDeleteId = m.id;
          renderList();
          return;
        }
        deleteUnusedMesh(m.id);
      });

      elList.appendChild(card);
    }
  }

  // --- Wire Controls ---
  dlg.querySelector('#n3mm-btn-close').addEventListener('click', () => dlg.classList.add('hidden'));
  dlg.querySelector('#n3mm-btn-refresh').addEventListener('click', fetchMeshes);
  dlg.querySelector('#n3mm-btn-new').addEventListener('click', () => {
    elCreateBox.classList.toggle('hidden');
    if (!elCreateBox.classList.contains('hidden')) elNewId.focus();
  });
  dlg.querySelector('#n3mm-create-cancel').addEventListener('click', () => elCreateBox.classList.add('hidden'));
  dlg.querySelector('#n3mm-create-submit').addEventListener('click', createMeshFromForm);

  elNewFmt.addEventListener('change', () => {
    const isEdit = elNewFmt.value === 'mesh_edit';
    elNewTpl.style.display = isEdit ? 'none' : '';
    elNewBase.style.display = isEdit ? '' : 'none';
  });

  elSearch.addEventListener('input', () => {
    searchQuery = elSearch.value.trim();
    armedDeleteId = null;
    renderList();
  });

  dlg.querySelectorAll('.n3mm-fbtn').forEach(btn => {
    btn.addEventListener('click', () => {
      filterMode = btn.dataset.filter;
      armedDeleteId = null;
      dlg.querySelectorAll('.n3mm-fbtn').forEach(b => b.classList.toggle('active', b === btn));
      renderList();
    });
  });

  // Stay in sync when Mesh Editor or AI Architect modifies meshes
  window.addEventListener('net3:mesh-updated', () => fetchMeshes());
  window.addEventListener('net3:mesh-deleted', () => fetchMeshes());

  // Initial background fetch so Editor dropdown is populated immediately
  fetchMeshes();

  return {
    toggle: () => {
      const opening = dlg.classList.contains('hidden');
      dlg.classList.toggle('hidden');
      armedDeleteId = null;
      if (opening) fetchMeshes();
    },
    open: () => {
      dlg.classList.remove('hidden');
      armedDeleteId = null;
      fetchMeshes();
    },
    close: () => dlg.classList.add('hidden'),
    refresh: fetchMeshes,
    retrieveMeshById
  };
}
