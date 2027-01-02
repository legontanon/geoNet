import { runMeshCode } from './js_sandbox.js';
import { buildTopologyByPreset, registerCustomMesh, introspectTopology } from './topology.js';
import { findHexFlipVertices } from './net3_hex.js';

// Net3 Local AI Architect — Floating, minimizable chat client with per-level threads,
// settings (Model URL, System Message, Global & Level Memory), and live Net3 API actions.

const SETTINGS_KEY = 'net3_ai_settings_v1';
const CHATS_KEY = 'net3_ai_chats_v1';
const MEMORY_KEY = 'net3_ai_level_memory_v1';

export const DEFAULT_SYSTEM_PROMPT = `You are the Net3 Level Architect AI.
A Net3 level is composed of 6 modular objects plus custom 3D meshes:
0. mesh      (kind: "meshes" — format: "voxels" {voxels:[[x,y,z],...], style:"beveled"|"square", sub:1..3} OR "polygons" {vertices, faces} OR "obj" {obj})
1. board     (meshId + source: seed | masks | edges)
2. shakeup   (strategy: random_away | bfs_ring | exact_masks | none, preLockedFaces)
3. theme     (colors hex map + materials: tileRoughness, pipeRoughness)
4. diveAnim  (type: zoom_spin | unscramble_reveal | instant, durationMs, startZoom, endZoom, spinRad)
5. endAnim   (type: power_wave | celebrate_orbit | none, durationMs, waveSpeedMsPerRing, orbitSpeed)
6. logger    (enabled, profile: full | summary_only | silent, captureEvents, tags)

You can directly create, inspect, patch, and live-preview objects in the running Net3 engine by outputting one or more fenced JSON blocks labeled net3-action:

\`\`\`net3-action
{
  "op": "inspect_mesh | list_objects | get_object | put_object | patch_object | delete_object | get_schema | preview_level",
  "kind": "meshes | levels | boards | shakeups | themes | dive_anims | end_anims | loggers",
  "id": "object_id",
  "data": { }
}
\`\`\`

For preview_level, pass {"op":"preview_level","id":"<level_id>"} or {"op":"preview_level","data":{...inline level spec...}}.
Mesh Introspection & Sculpting (Tiers 1-3):
- Inspect any mesh: {"op":"inspect_mesh","meshId":"geo_180","query":{"cap":"pentagon","nearestTo":[0,0,1],"radius":1}}
- Sculpt a mesh by saving a "meshes" object with "format":"mesh_edit":
  {
    "format": "mesh_edit",
    "baseMesh": "geo_180",
    "edits": [
      {"op":"displace","select":{"cap":"pentagon","nearestTo":[0.35,0.55,0.75],"radius":1},"along":"radial","amount":-0.34,"falloff":"bowl"},
      {"op":"displace","select":{"band":"equator","width":0.14},"along":"radial","amount":-0.09,"falloff":"flat"},
      {"op":"flipNormals","select":{"faces":[0]}}
    ]
  }
  Selectors: {faces:[...]}, {seedFace:42, radius:1, typeFilter:"triangle"}, {cap:"pentagon", nearestTo:[x,y,z], radius:1}, {type:"pentagon|triangle|quad", nearestTo:[x,y,z], radius:1}, {band:"equator", width:0.14}.
  Falloffs: "bowl" (concave dish), "smooth", "linear", "flat".
Always keep explanations concise and preview your changes so the user sees them live in 3D.`;

const DEFAULT_SETTINGS = {
  modelUrl: 'http://127.0.0.1:9931/v1/chat/completions',
  modelName: '',
  apiKey: '',
  temperature: '',
  useProxy: true,
  autoRunActions: true,
  maxHistory: 16,
  systemMessage: DEFAULT_SYSTEM_PROMPT,
  globalMemory: ''
};


const AI_DEBUG = true;
function aiLog(step, detail) {
  if (!AI_DEBUG) return;
  const ts = new Date().toISOString().slice(11, 23);
  if (detail !== undefined) console.log(`[Net3 AI ${ts}] ${step}`, detail);
  else console.log(`[Net3 AI ${ts}] ${step}`);
}

function makeId(prefix = 'chat') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function saveJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (_) {}
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatMessageHtml(text) {
  // Minimal safe formatter: fenced code blocks + inline code + line breaks
  const parts = String(text || '').split(/(```[\s\S]*?```)/g);
  return parts.map(part => {
    if (part.startsWith('```') && part.endsWith('```')) {
      const inner = part.slice(3, -3);
      const nl = inner.indexOf('\n');
      const lang = nl > -1 ? inner.slice(0, nl).trim() : '';
      const code = nl > -1 ? inner.slice(nl + 1) : inner;
      return `<pre class="n3c-code"><div class="n3c-code-lang">${escapeHtml(lang || 'code')}</div><code>${escapeHtml(code.trim())}</code></pre>`;
    }
    return escapeHtml(part)
      .replace(/`([^`]+)`/g, '<code class="n3c-inline-code">$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br>');
  }).join('');
}

function extractActions(text) {
  const actions = [];
  const re = /```(?:net3-action|json-action)\s*\n([\s\S]*?)```/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    try {
      const parsed = JSON.parse(m[1].trim());
      if (Array.isArray(parsed)) actions.push(...parsed);
      else if (parsed && typeof parsed === 'object') actions.push(parsed);
    } catch (_) {}
  }
  for (const b of text.matchAll(/```net3-js[ \t]+id=([\w-]+)[^\n]*\n([\s\S]*?)```/g)) {
    actions.push({ op: 'run_js', id: b[1], code: b[2] });
  }
  return actions;
}

async function executeNet3Action(action) {
  aiLog('executeNet3Action:start', action);
  const op = action.op;
  const kind = action.kind;
  const id = action.id;
  const data = action.data || action.payload || {};

  if (op === 'run_js') {
    const url = `/api/objects/meshes/${encodeURIComponent(id)}`;
    const old = await fetch(url);
    const prev = old.ok ? await old.json() : null;
    if (prev && (prev.mesh || prev.object || prev).generator !== 'js') {
      throw new Error(`mesh "${id}" already exists and was not made by code; pick another id`);
    }
    const mesh = await runMeshCode(action.code);
    const saved = await executeNet3Action({ op: 'put_object', kind: 'meshes', id,
      data: { id, title: id, format: 'polygons', generator: 'js', ...mesh } });
    return { ok: saved?.ok !== false, id, tiles: mesh.faces.length, check: saved?.check || saved?.object?.check };
  }

  if (op === 'inspect_mesh') {
    const mid = action.meshId || id || 'geo_180';
    try {
      const r = await fetch(`/api/objects/meshes/${encodeURIComponent(mid)}`);
      if (r.ok) {
        const spec = await r.json();
        if (spec && spec.format) registerCustomMesh(spec);
      }
    } catch (_) {}
    const topo = buildTopologyByPreset(mid);
    return {
      ...introspectTopology(topo, {
        query: action.query || null,
        includeFaces: Boolean(action.includeFaces)
      }),
      hexCapCount: findHexFlipVertices(topo).vertices.length
    };
  }
  if (op === 'get_schema') {
    const r = await fetch('/api/ai/schema');
    return await r.json();
  }
  if (op === 'list_objects') {
    const r = await fetch(`/api/objects/${encodeURIComponent(kind)}`);
    return await r.json();
  }
  if (op === 'get_object') {
    const r = await fetch(`/api/objects/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`);
    return await r.json();
  }
  if (op === 'put_object') {
    const r = await fetch(`/api/objects/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    const out = await r.json();
    if (kind === 'meshes' && out.ok) window.dispatchEvent(new CustomEvent('net3:mesh-updated', { detail: { id } }));
    return out;
  }
  if (op === 'patch_object') {
    const r = await fetch(`/api/objects/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    return await r.json();
  }
  if (op === 'delete_object') {
    const r = await fetch(`/api/objects/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
    const out = await r.json();
    if (kind === 'meshes' && out.ok) window.dispatchEvent(new CustomEvent('net3:mesh-deleted', { detail: { id } }));
    return out;
  }
  if (op === 'preview_level') {
    const body = id ? { levelId: id } : { spec: data };
    const r = await fetch('/api/ai/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return await r.json();
  }
  return { ok: false, error: `Unknown op: ${op}` };
}

function injectStyles() {
  if (document.getElementById('net3-ai-chat-styles')) return;
  const style = document.createElement('style');
  style.id = 'net3-ai-chat-styles';
  style.textContent = `
    .n3c-pill {
      position: fixed; right: 16px; bottom: 16px; z-index: 60;
      display: flex; align-items: center; gap: 8px;
      padding: 8px 14px; border-radius: 9999px;
      background: rgba(15, 20, 30, 0.92); color: #e2e8f0;
      border: 1px solid rgba(56, 189, 248, 0.45);
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.55);
      backdrop-filter: blur(12px); cursor: pointer;
      font: 600 12px/1 'Inter', system-ui, sans-serif;
      transition: transform 0.15s ease, border-color 0.15s ease;
    }
    .n3c-pill:hover { transform: translateY(-1px); border-color: #38bdf8; }
    .n3c-pill.hidden, .n3c-win.hidden { display: none !important; }
    .n3c-dot { width: 8px; height: 8px; border-radius: 9999px; background: #38bdf8; box-shadow: 0 0 8px #38bdf8; }

    .n3c-win {
      position: fixed; right: 18px; bottom: 18px; z-index: 60;
      width: 390px; max-width: calc(100vw - 24px);
      height: 540px; max-height: calc(100vh - 32px);
      display: flex; flex-direction: column; overflow: hidden;
      border-radius: 16px;
      background: rgba(13, 17, 25, 0.94); color: #e2e8f0;
      border: 1px solid rgba(148, 163, 184, 0.22);
      box-shadow: 0 18px 50px rgba(0, 0, 0, 0.65);
      backdrop-filter: blur(14px);
      font-family: 'Inter', system-ui, sans-serif;
    }
    .n3c-header {
      display: flex; align-items: center; gap: 6px;
      padding: 9px 10px;
      background: rgba(20, 27, 40, 0.95);
      border-bottom: 1px solid rgba(148, 163, 184, 0.16);
      cursor: grab; user-select: none;
    }
    .n3c-header:active { cursor: grabbing; }
    .n3c-title-wrap { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
    .n3c-title { font-size: 12px; font-weight: 700; color: #f8fafc; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .n3c-sub { font-size: 10px; color: #94a3b8; font-family: 'JetBrains Mono', monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

    .n3c-icon-btn {
      background: rgba(30, 41, 59, 0.85); color: #cbd5e1;
      border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 8px; padding: 4px 8px; font-size: 12px;
      cursor: pointer; line-height: 1.2; transition: all 0.12s ease;
    }
    .n3c-icon-btn:hover { background: rgba(51, 65, 85, 0.95); color: #fff; border-color: rgba(56, 189, 248, 0.5); }
    .n3c-icon-btn.active { background: rgba(14, 165, 233, 0.22); color: #38bdf8; border-color: rgba(56, 189, 248, 0.65); }

    .n3c-body { position: relative; flex: 1; display: flex; flex-direction: column; min-height: 0; }

    /* Chat List Menu Drawer */
    .n3c-menu {
      position: absolute; inset: 0; z-index: 10;
      background: rgba(11, 15, 23, 0.98);
      display: flex; flex-direction: column; padding: 12px; gap: 10px;
    }
    .n3c-menu.hidden { display: none; }
    .n3c-menu-list { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
    .n3c-chat-item {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 8px 10px; border-radius: 10px; cursor: pointer;
      background: rgba(23, 30, 44, 0.8); border: 1px solid rgba(148, 163, 184, 0.14);
      font-size: 12px; color: #cbd5e1;
    }
    .n3c-chat-item:hover { border-color: rgba(56, 189, 248, 0.45); color: #fff; }
    .n3c-chat-item.active { background: rgba(14, 165, 233, 0.16); border-color: rgba(56, 189, 248, 0.6); color: #e0f2fe; }
    .n3c-chat-del { background: transparent; border: 0; color: #94a3b8; cursor: pointer; padding: 2px 5px; border-radius: 4px; font-size: 11px; }
    .n3c-chat-del:hover { color: #fb7185; background: rgba(244, 63, 94, 0.15); }

    /* Settings Panel */
    .n3c-settings {
      position: absolute; inset: 0; z-index: 12;
      background: rgba(11, 15, 23, 0.99);
      overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px;
      font-size: 11px;
    }
    .n3c-settings.hidden { display: none; }
    .n3c-field { display: flex; flex-direction: column; gap: 4px; }
    .n3c-field label { color: #94a3b8; font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; }
    .n3c-input, .n3c-textarea {
      width: 100%; background: rgba(22, 29, 43, 0.95); color: #e2e8f0;
      border: 1px solid rgba(148, 163, 184, 0.22); border-radius: 8px;
      padding: 6px 8px; font-size: 11px; outline: none;
      font-family: 'JetBrains Mono', monospace;
      user-select: text; -webkit-user-select: text;
    }
    .n3c-input:focus, .n3c-textarea:focus { border-color: #38bdf8; }

    /* Messages Pane */
    .n3c-msgs {
      flex: 1; overflow-y: auto; padding: 12px;
      display: flex; flex-direction: column; gap: 10px;
      font-size: 12px; line-height: 1.45;
    }
    .n3c-msgs, .n3c-msgs *, .n3c-win input, .n3c-win textarea {
      user-select: text !important;
      -webkit-user-select: text !important;
    }
    .n3c-msgs button, .n3c-msgs button * {
      user-select: none !important;
      -webkit-user-select: none !important;
    }
    .n3c-empty {
      margin: auto; text-align: center; color: #94a3b8;
      display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 12px;
    }
    .n3c-chips { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 4px; }
    .n3c-chip {
      background: rgba(30, 41, 59, 0.85); border: 1px solid rgba(148, 163, 184, 0.22);
      color: #cbd5e1; border-radius: 9999px; padding: 4px 10px; font-size: 11px; cursor: pointer;
    }
    .n3c-chip:hover { border-color: #38bdf8; color: #fff; }

    .n3c-msg { max-width: 92%; padding: 8px 10px; border-radius: 12px; word-break: break-word; }
    .n3c-msg.user { align-self: flex-end; background: rgba(14, 165, 233, 0.22); border: 1px solid rgba(56, 189, 248, 0.35); color: #f0f9ff; }
    .n3c-msg.assistant { align-self: flex-start; background: rgba(24, 32, 48, 0.92); border: 1px solid rgba(148, 163, 184, 0.16); color: #e2e8f0; }
    .n3c-msg.tool { align-self: stretch; max-width: 100%; background: rgba(16, 185, 129, 0.1); border: 1px solid rgba(52, 211, 153, 0.28); color: #a7f3d0; font-family: 'JetBrains Mono', monospace; font-size: 10px; }
    .n3c-msg.error { align-self: stretch; max-width: 100%; background: rgba(244, 63, 94, 0.14); border: 1px solid rgba(251, 113, 133, 0.35); color: #fecdd3; font-size: 11px; }

    .n3c-code {
      margin: 6px 0; padding: 6px 8px; border-radius: 8px;
      background: rgba(8, 11, 18, 0.95); border: 1px solid rgba(148, 163, 184, 0.18);
      overflow-x: auto; font-family: 'JetBrains Mono', monospace; font-size: 10px; color: #cbd5e1;
    }
    .n3c-code-lang { font-size: 9px; text-transform: uppercase; color: #64748b; margin-bottom: 3px; }
    .n3c-inline-code { background: rgba(15, 23, 42, 0.9); padding: 1px 4px; border-radius: 4px; font-family: 'JetBrains Mono', monospace; font-size: 11px; color: #7dd3fc; }

    .n3c-action-bar { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
    .n3c-action-btn {
      background: rgba(56, 189, 248, 0.18); border: 1px solid rgba(56, 189, 248, 0.45);
      color: #7dd3fc; border-radius: 6px; padding: 3px 8px; font-size: 10px; font-weight: 600; cursor: pointer;
    }
    .n3c-action-btn:hover { background: rgba(56, 189, 248, 0.32); color: #fff; }
    .n3c-copy-btn {
      margin-left: auto;
      background: rgba(30, 41, 59, 0.8); border: 1px solid rgba(148, 163, 184, 0.25);
      color: #94a3b8; border-radius: 6px; padding: 2px 7px; font-size: 10px; font-weight: 600; cursor: pointer;
    }
    .n3c-copy-btn:hover { color: #f8fafc; border-color: rgba(56, 189, 248, 0.5); }

    /* Composer */
    .n3c-composer {
      display: flex; gap: 6px; padding: 8px 10px;
      background: rgba(16, 22, 34, 0.95);
      border-top: 1px solid rgba(148, 163, 184, 0.16);
    }
    .n3c-composer textarea {
      flex: 1; resize: none; height: 38px; max-height: 110px;
      background: rgba(24, 32, 48, 0.95); color: #f8fafc;
      border: 1px solid rgba(148, 163, 184, 0.22); border-radius: 10px;
      padding: 8px 10px; font-size: 12px; outline: none;
      font-family: 'Inter', system-ui, sans-serif;
      user-select: text; -webkit-user-select: text;
    }
    .n3c-composer textarea:focus { border-color: #38bdf8; }
    .n3c-send {
      background: #0ea5e9; color: #082f49; border: 0; border-radius: 10px;
      padding: 0 13px; font-size: 12px; font-weight: 700; cursor: pointer;
    }
    .n3c-send:hover { background: #38bdf8; }
    .n3c-send:disabled { opacity: 0.5; cursor: not-allowed; }
  `;
  document.head.appendChild(style);
}

export function mountAiChat(opts = {}) {
  injectStyles();

  const getLevelId = opts.getLevelId || (() => 'default_level');
  const getContext = typeof opts.getContext === 'function' ? opts.getContext : null;
  const executeCustomAction = typeof opts.executeCustomAction === 'function' ? opts.executeCustomAction : null;
  const startMinimized = Boolean(opts.startMinimized);

  let settings = { ...DEFAULT_SETTINGS, ...loadJson(SETTINGS_KEY, {}) };
  aiLog('mountAiChat:init', {
    modelUrl: settings.modelUrl,
    modelName: settings.modelName,
    useProxy: settings.useProxy,
    autoRunActions: settings.autoRunActions,
    hasCustomContext: typeof opts.getContext === 'function',
    hasCustomAction: typeof opts.executeCustomAction === 'function'
  });
  let chatsByLevel = loadJson(CHATS_KEY, {});
  let memoryByLevel = loadJson(MEMORY_KEY, {});
  let activeLevelId = getLevelId() || 'default_level';
  let activeChatId = null;
  let busy = false;
  let abortCtrl = null;

  function ensureLevelChats(levelId) {
    if (!Array.isArray(chatsByLevel[levelId]) || chatsByLevel[levelId].length === 0) {
      const first = { id: makeId('chat'), title: 'New Chat', updatedAt: Date.now(), messages: [] };
      chatsByLevel[levelId] = [first];
      saveJson(CHATS_KEY, chatsByLevel);
    }
    return chatsByLevel[levelId];
  }

  function getActiveChat() {
    const list = ensureLevelChats(activeLevelId);
    let chat = list.find(c => c.id === activeChatId);
    if (!chat) {
      chat = list[0];
      activeChatId = chat.id;
    }
    return chat;
  }

  // --- DOM Construction ---
  const pill = document.createElement('button');
  pill.className = 'n3c-pill' + (startMinimized ? '' : ' hidden');
  pill.innerHTML = `<span class="n3c-dot"></span><span>AI Architect</span><span class="n3c-sub" id="n3c-pill-lvl"></span>`;

  const win = document.createElement('section');
  win.className = 'n3c-win' + (startMinimized ? ' hidden' : '');
  win.innerHTML = `
    <div class="n3c-header" id="n3c-drag-handle">
      <button class="n3c-icon-btn" id="n3c-btn-menu" title="Chats for this level">☰</button>
      <div class="n3c-title-wrap">
        <div class="n3c-title" id="n3c-chat-title">New Chat</div>
        <div class="n3c-sub" id="n3c-level-badge">level: default</div>
      </div>
      <button class="n3c-icon-btn" id="n3c-btn-new-top" title="New chat in this level">＋</button>
      <button class="n3c-icon-btn" id="n3c-btn-settings" title="Model, System Message &amp; Memory">⚙</button>
      <button class="n3c-icon-btn" id="n3c-btn-min" title="Minimize">―</button>
    </div>

    <div class="n3c-body">
      <!-- Per-Level Chat List Menu -->
      <div class="n3c-menu hidden" id="n3c-menu">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <div>
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#f8fafc;">Level Chats</div>
            <div class="n3c-sub" id="n3c-menu-lvl"></div>
          </div>
          <button class="n3c-icon-btn" id="n3c-btn-new-menu" style="color:#7dd3fc;">+ New Chat</button>
        </div>
        <div class="n3c-menu-list" id="n3c-menu-list"></div>
      </div>

      <!-- Settings Panel (Model URL, System Message, Memory) -->
      <div class="n3c-settings hidden" id="n3c-settings">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <strong style="font-size:12px;color:#f8fafc;">AI Settings &amp; Memory</strong>
          <button class="n3c-icon-btn" id="n3c-btn-settings-close">Done</button>
        </div>

        <div class="n3c-field">
          <label>Model URL (OpenAI-compatible)</label>
          <input id="n3c-set-url" class="n3c-input" type="text" placeholder="http://127.0.0.1:9931/v1/chat/completions" />
          <div style="display:flex;gap:5px;margin-top:2px;">
            <button type="button" class="n3c-icon-btn" data-url="http://127.0.0.1:9931/v1/chat/completions" style="font-size:10px;padding:2px 6px;color:#7dd3fc;">Local :9931</button>
            <button type="button" class="n3c-icon-btn" data-url="http://127.0.0.1:11434/v1/chat/completions" style="font-size:10px;padding:2px 6px;">Ollama :11434</button>
            <button type="button" class="n3c-icon-btn" data-url="http://127.0.0.1:1234/v1/chat/completions" style="font-size:10px;padding:2px 6px;">LM Studio :1234</button>
            <button type="button" class="n3c-icon-btn" data-url="http://127.0.0.1:8081/v1/chat/completions" style="font-size:10px;padding:2px 6px;">llama.cpp :8081</button>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:1fr 78px;gap:8px;">
          <div class="n3c-field">
            <label>Model Name</label>
            <input id="n3c-set-model" class="n3c-input" type="text" placeholder="(optional — omit if empty)" />
          </div>
          <div class="n3c-field">
            <label>Temp</label>
            <input id="n3c-set-temp" class="n3c-input" type="number" min="0" max="2" step="0.1" placeholder="auto" />
          </div>
        </div>

        <div style="display:grid;grid-template-columns:1fr 86px;gap:8px;">
          <div class="n3c-field">
            <label>API Key (optional)</label>
            <input id="n3c-set-key" class="n3c-input" type="password" placeholder="optional bearer token" />
          </div>
          <div class="n3c-field">
            <label>History Turns</label>
            <input id="n3c-set-hist" class="n3c-input" type="number" min="2" max="50" step="1" />
          </div>
        </div>

        <div style="display:flex;gap:12px;align-items:center;color:#cbd5e1;">
          <label style="display:flex;align-items:center;gap:5px;cursor:pointer;">
            <input id="n3c-set-proxy" type="checkbox" /> Local Proxy (/api/ai/proxy)
          </label>
          <label style="display:flex;align-items:center;gap:5px;cursor:pointer;">
            <input id="n3c-set-autorun" type="checkbox" /> Auto-run Actions
          </label>
        </div>

        <div class="n3c-field">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <label>System Message</label>
            <button type="button" class="n3c-icon-btn" id="n3c-btn-reset-sys" style="font-size:10px;padding:2px 6px;">Reset Default</button>
          </div>
          <textarea id="n3c-set-sys" class="n3c-textarea" rows="5"></textarea>
        </div>

        <div class="n3c-field">
          <label>Level Memory (<span id="n3c-mem-lvl-label"></span>)</label>
          <textarea id="n3c-set-lvl-mem" class="n3c-textarea" rows="3" placeholder="Persistent notes &amp; constraints remembered for this level..."></textarea>
        </div>

        <div class="n3c-field">
          <label>Global Memory (All Levels)</label>
          <textarea id="n3c-set-glob-mem" class="n3c-textarea" rows="3" placeholder="Overarching art style, difficulty preferences, recurring motifs..."></textarea>
        </div>
      </div>

      <!-- Chat Messages -->
      <div class="n3c-msgs" id="n3c-msgs"></div>

      <!-- Input Composer -->
      <div class="n3c-composer">
        <textarea id="n3c-input" placeholder="Ask AI to build or modify this level... (Enter to send)"></textarea>
        <select id="n3c-think" title="Thinking level for this chat" style="background:#0f172a;color:#cbd5e1;border:1px solid #334155;border-radius:8px;font-size:11px;">
          <option value="">think: default</option>
          <option value="off">think: off</option>
          <option value="low">think: low</option>
          <option value="high">think: high</option>
          <option value="xhigh">think: xhigh</option>
        </select>
        <button class="n3c-send" id="n3c-send">Send</button>
      </div>
    </div>
  `;

  document.body.appendChild(pill);
  document.body.appendChild(win);

  // --- Element Refs ---
  const elPillLvl = pill.querySelector('#n3c-pill-lvl');
  const elDrag = win.querySelector('#n3c-drag-handle');
  const elChatTitle = win.querySelector('#n3c-chat-title');
  const elLevelBadge = win.querySelector('#n3c-level-badge');
  const elBtnMenu = win.querySelector('#n3c-btn-menu');
  const elBtnSettings = win.querySelector('#n3c-btn-settings');
  const elMenu = win.querySelector('#n3c-menu');
  const elMenuLvl = win.querySelector('#n3c-menu-lvl');
  const elMenuList = win.querySelector('#n3c-menu-list');
  const elSettings = win.querySelector('#n3c-settings');
  const elMsgs = win.querySelector('#n3c-msgs');
  const elInput = win.querySelector('#n3c-input');
  const elSend = win.querySelector('#n3c-send');
  const elThink = win.querySelector('#n3c-think');
  elThink.addEventListener('change', () => {
    getActiveChat().thinking = elThink.value;
    saveJson(CHATS_KEY, chatsByLevel);
  });

  const elSetUrl = win.querySelector('#n3c-set-url');
  const elSetModel = win.querySelector('#n3c-set-model');
  const elSetTemp = win.querySelector('#n3c-set-temp');
  const elSetKey = win.querySelector('#n3c-set-key');
  const elSetHist = win.querySelector('#n3c-set-hist');
  const elSetProxy = win.querySelector('#n3c-set-proxy');
  const elSetAutoRun = win.querySelector('#n3c-set-autorun');
  const elSetSys = win.querySelector('#n3c-set-sys');
  const elSetLvlMem = win.querySelector('#n3c-set-lvl-mem');
  const elSetGlobMem = win.querySelector('#n3c-set-glob-mem');
  const elMemLvlLabel = win.querySelector('#n3c-mem-lvl-label');

  // --- Resizable Window ---
  win.style.boxSizing = 'border-box';
  const SIZE_KEY = 'net3_ai_win_size';
  try {
    const s = JSON.parse(localStorage.getItem(SIZE_KEY));
    if (s) { win.style.width = `${s.w}px`; win.style.height = `${s.h}px`; }
  } catch (_) {}

  for (const dir of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
    const h = document.createElement('div');
    const corner = dir.length === 2;
    h.dataset.resize = dir;
    h.style.cssText = `position:absolute;z-index:${corner ? 21 : 20};touch-action:none;cursor:${dir}-resize;`;
    if (corner || dir === 'n' || dir === 's') h.style[dir[0] === 'n' ? 'top' : 'bottom'] = '0';
    if (corner || dir === 'e' || dir === 'w') h.style[dir.endsWith('e') ? 'right' : 'left'] = '0';
    if (corner) { h.style.width = h.style.height = '12px'; }
    else if (dir === 'n' || dir === 's') { h.style.left = h.style.right = '0'; h.style.height = '5px'; }
    else { h.style.top = h.style.bottom = '0'; h.style.width = '4px'; }

    let start = null;
    h.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const r = win.getBoundingClientRect();
      start = { x: e.clientX, y: e.clientY, l: r.left, t: r.top, r: r.right, b: r.bottom };
      h.setPointerCapture(e.pointerId);
    });
    h.addEventListener('pointermove', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      let { l, t, r, b } = start;
      if (dir.includes('w')) l = clamp(l + dx, 8, r - 300);
      if (dir.includes('e')) r = clamp(r + dx, l + 300, window.innerWidth - 8);
      if (dir.includes('n')) t = clamp(t + dy, 8, b - 320);
      if (dir.includes('s')) b = clamp(b + dy, t + 320, window.innerHeight - 8);
      Object.assign(win.style, {
        left: `${l}px`, top: `${t}px`, right: 'auto', bottom: 'auto',
        width: `${r - l}px`, height: `${b - t}px`
      });
    });
    const stop = () => {
      if (!start) return;
      start = null;
      try { localStorage.setItem(SIZE_KEY, JSON.stringify({ w: win.offsetWidth, h: win.offsetHeight })); } catch (_) {}
    };
    h.addEventListener('pointerup', stop);
    h.addEventListener('pointercancel', stop);
    win.appendChild(h);
  }

  // --- Draggable Floating Window ---
  let dragging = false;
  let dragOffX = 0, dragOffY = 0;

  elDrag.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    dragging = true;
    const rect = win.getBoundingClientRect();
    win.style.left = `${rect.left}px`;
    win.style.top = `${rect.top}px`;
    win.style.right = 'auto';
    win.style.bottom = 'auto';
    dragOffX = e.clientX - rect.left;
    dragOffY = e.clientY - rect.top;
    elDrag.setPointerCapture(e.pointerId);
  });

  elDrag.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const maxL = Math.max(8, window.innerWidth - win.offsetWidth - 8);
    const maxT = Math.max(8, window.innerHeight - win.offsetHeight - 8);
    const left = Math.min(maxL, Math.max(8, e.clientX - dragOffX));
    const top = Math.min(maxT, Math.max(8, e.clientY - dragOffY));
    win.style.left = `${left}px`;
    win.style.top = `${top}px`;
  });

  elDrag.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    try { elDrag.releasePointerCapture(e.pointerId); } catch (_) {}
  });

  // --- Minimize / Restore ---
  win.querySelector('#n3c-btn-min').addEventListener('click', () => {
    win.classList.add('hidden');
    pill.classList.remove('hidden');
  });
  pill.addEventListener('click', () => {
    pill.classList.add('hidden');
    win.classList.remove('hidden');
    syncLevelContext();
    elInput.focus();
  });

  // --- Settings Sync ---
  function loadSettingsIntoUI() {
    elSetUrl.value = settings.modelUrl;
    elSetModel.value = settings.modelName || '';
    elSetTemp.value = (settings.temperature === '' || settings.temperature === null || settings.temperature === undefined) ? '' : String(settings.temperature);
    elSetKey.value = settings.apiKey;
    elSetHist.value = String(settings.maxHistory);
    elSetProxy.checked = Boolean(settings.useProxy);
    elSetAutoRun.checked = Boolean(settings.autoRunActions);
    elSetSys.value = settings.systemMessage;
    elSetGlobMem.value = settings.globalMemory || '';
    elMemLvlLabel.textContent = activeLevelId;
    elSetLvlMem.value = memoryByLevel[activeLevelId] || '';
  }

  function persistSettingsFromUI() {
    settings.modelUrl = elSetUrl.value.trim() || DEFAULT_SETTINGS.modelUrl;
    settings.modelName = elSetModel.value.trim();
    const rawTemp = elSetTemp.value.trim();
    if (rawTemp === '') {
      settings.temperature = '';
    } else {
      const parsedTemp = parseFloat(rawTemp);
      settings.temperature = Number.isFinite(parsedTemp) ? Math.max(0, Math.min(2, parsedTemp)) : '';
    }
    settings.apiKey = elSetKey.value;
    settings.maxHistory = Math.max(2, Math.min(50, parseInt(elSetHist.value, 10) || 16));
    settings.useProxy = elSetProxy.checked;
    settings.autoRunActions = elSetAutoRun.checked;
    settings.systemMessage = elSetSys.value;
    settings.globalMemory = elSetGlobMem.value;
    memoryByLevel[activeLevelId] = elSetLvlMem.value;
    saveJson(SETTINGS_KEY, settings);
    saveJson(MEMORY_KEY, memoryByLevel);
  }

  for (const el of [elSetUrl, elSetModel, elSetTemp, elSetKey, elSetHist, elSetProxy, elSetAutoRun, elSetSys, elSetLvlMem, elSetGlobMem]) {
    el.addEventListener('change', persistSettingsFromUI);
  }
  elSettings.querySelectorAll('button[data-url]').forEach(btn => {
    btn.addEventListener('click', () => {
      elSetUrl.value = btn.dataset.url;
      persistSettingsFromUI();
    });
  });
  win.querySelector('#n3c-btn-reset-sys').addEventListener('click', () => {
    elSetSys.value = DEFAULT_SYSTEM_PROMPT;
    persistSettingsFromUI();
  });

  function toggleMenu(force) {
    const open = force !== undefined ? force : elMenu.classList.contains('hidden');
    elMenu.classList.toggle('hidden', !open);
    elBtnMenu.classList.toggle('active', open);
    if (open) {
      elSettings.classList.add('hidden');
      elBtnSettings.classList.remove('active');
      renderChatList();
    }
  }

  function toggleSettings(force) {
    const open = force !== undefined ? force : elSettings.classList.contains('hidden');
    elSettings.classList.toggle('hidden', !open);
    elBtnSettings.classList.toggle('active', open);
    if (open) {
      elMenu.classList.add('hidden');
      elBtnMenu.classList.remove('active');
      loadSettingsIntoUI();
    } else {
      persistSettingsFromUI();
    }
  }

  elBtnMenu.addEventListener('click', () => toggleMenu());
  elBtnSettings.addEventListener('click', () => toggleSettings());
  win.querySelector('#n3c-btn-settings-close').addEventListener('click', () => toggleSettings(false));

  function createNewChat() {
    const list = ensureLevelChats(activeLevelId);
    const chat = { id: makeId('chat'), title: 'New Chat', updatedAt: Date.now(), messages: [] };
    list.unshift(chat);
    activeChatId = chat.id;
    saveJson(CHATS_KEY, chatsByLevel);
    toggleMenu(false);
    render();
    elInput.focus();
  }

  win.querySelector('#n3c-btn-new-top').addEventListener('click', createNewChat);
  win.querySelector('#n3c-btn-new-menu').addEventListener('click', createNewChat);

  function renderChatList() {
    const list = ensureLevelChats(activeLevelId);
    elMenuLvl.textContent = `scope: ${activeLevelId}`;
    elMenuList.innerHTML = '';

    for (const chat of list) {
      const row = document.createElement('div');
      row.className = 'n3c-chat-item' + (chat.id === activeChatId ? ' active' : '');
      const count = chat.messages.length;
      row.innerHTML = `
        <div style="min-width:0;flex:1;">
          <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(chat.title)}</div>
          <div class="n3c-sub">${count} msg${count === 1 ? '' : 's'}</div>
        </div>
        <button class="n3c-chat-del" title="Delete chat">✕</button>
      `;
      row.addEventListener('click', (e) => {
        if (e.target.closest('.n3c-chat-del')) {
          const idx = list.findIndex(c => c.id === chat.id);
          if (idx !== -1) list.splice(idx, 1);
          if (list.length === 0) ensureLevelChats(activeLevelId);
          if (activeChatId === chat.id) activeChatId = chatsByLevel[activeLevelId][0].id;
          saveJson(CHATS_KEY, chatsByLevel);
          renderChatList();
          render();
          return;
        }
        activeChatId = chat.id;
        toggleMenu(false);
        render();
      });
      elMenuList.appendChild(row);
    }
  }

  function render() {
    const chat = getActiveChat();
    stamp(chat);
    elChatTitle.textContent = chat.title;
    elThink.value = chat.thinking || '';
    elLevelBadge.textContent = `level: ${activeLevelId}`;
    elPillLvl.textContent = activeLevelId;

    elMsgs.innerHTML = '';
    if (chat.messages.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'n3c-empty';
      empty.innerHTML = `
        <div style="font-size:13px;font-weight:700;color:#e2e8f0;">Net3 AI Architect</div>
        <div style="font-size:11px;max-width:270px;">Create or tweak boards, shakeups, themes, dive/end animations, and loggers for <span class="n3c-inline-code">${escapeHtml(activeLevelId)}</span>.</div>
        <div class="n3c-chips">
          <button class="n3c-chip" data-prompt="List all existing levels and themes in the object store.">List objects</button>
          <button class="n3c-chip" data-prompt="Inspect geo_180, then sculpt a Death Star mesh (meshes/ai_death_star) with a bowl superlaser dish on one pentagon cap and an equatorial trench, apply an imperial dark steel + green laser theme, and preview it live.">Build Death Star</button>
          <button class="n3c-chip" data-prompt="Create a custom beveled voxel mesh of a small sci-fi rover (meshes/ai_rover), then create a level using it and preview it live.">Build Voxel Rover</button>
        </div>
      `;
      empty.querySelectorAll('.n3c-chip').forEach(btn => {
        btn.addEventListener('click', () => {
          elInput.value = btn.dataset.prompt;
          sendMessage();
        });
      });
      elMsgs.appendChild(empty);
      return;
    }

    for (const [mi, msg] of chat.messages.entries()) {
      const div = document.createElement('div');
      div.className = `n3c-msg ${msg.role}`;
      div.innerHTML = formatMessageHtml(msg.content);
      if (msg.depth) { // one line per delegation level
        div.style.paddingLeft = `${msg.depth * 6 + 8}px`;
        div.style.backgroundImage = Array.from({ length: msg.depth },
          (_, i) => `linear-gradient(#38bdf8,#38bdf8) ${i * 6}px 0/2px 100% no-repeat`).join(',');
      }

      let box = null;
      if (msg.role === 'tool') {
        const label = (/^\[([^\]]*)\]/.exec(msg.content) || [])[1] || 'result';
        const mark = /"ok":\s*false/.test(msg.content) ? '✗' : '✓';
        box = document.createElement('details');
        box.open = Boolean(msg.open);
        box.innerHTML = `<summary style="cursor:pointer;">${mark} ${escapeHtml(label)}</summary>${div.innerHTML}`;
        box.addEventListener('toggle', () => { msg.open = box.open; });
        div.replaceChildren(box);
      }

      const bar = document.createElement('div');
      bar.className = 'n3c-action-bar';

      if (msg.role === 'assistant') {
        const actions = extractActions(msg.content);
        actions.forEach((act, idx) => {
          const btn = document.createElement('button');
          btn.className = 'n3c-action-btn';
          btn.textContent = `▶ ${act.op}${act.id ? ` (${act.id})` : ''}`;
          const run = async () => {
            try {
              const customRes = act.op === 'delegate' ? delegate(act) : executeCustomAction ? await executeCustomAction(act) : null;
              const res = customRes !== null ? customRes : await executeNet3Action(act);
              chat.messages.push({ role: 'tool', src: mi, act: idx, content: `[${act.op} #${idx + 1}] ${JSON.stringify(res)}` });
            } catch (e) {
              chat.messages.push({ role: 'error', src: mi, act: idx, content: `Action ${act.op} failed: ${e.message}` });
            }
            saveJson(CHATS_KEY, chatsByLevel);
            render();
            reveal(mi, idx);
          };
          const reveal = (m, a) => {
            const hit = [...elMsgs.querySelectorAll(`[data-res="${m}:${a}"]`)].pop(); // newest run
            if (!hit) return false;
            const d = hit.querySelector('details');
            if (d) d.open = true;
            hit.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            return true;
          };
          btn.addEventListener('click', () => { if (!reveal(mi, idx)) run(); });
          const again = document.createElement('button');
          again.className = 'n3c-action-btn';
          again.textContent = '↻';
          again.title = `Run ${act.op} again`;
          again.addEventListener('click', run);
          bar.append(btn, again);
        });
      }

      const copyBtn = document.createElement('button');
      copyBtn.className = 'n3c-copy-btn';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(msg.content);
        } catch (_) {
          const ta = document.createElement('textarea');
          ta.value = msg.content;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
        }
        copyBtn.textContent = 'Copied ✓';
        setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1400);
      });
      bar.appendChild(copyBtn);
      (box || div).appendChild(bar);

      if (msg.role === 'tool' || msg.role === 'error') {
        let src = msg.src, act = msg.act;
        if (src === undefined) { // results saved before this patch: match by order
          let j = mi - 1;
          while (j >= 0 && ['tool', 'error'].includes(chat.messages[j].role)) j--;
          src = j; act = mi - j - 1;
        }
        div.dataset.res = `${src}:${act}`;
      }
      elMsgs.appendChild(div);
    }
    elMsgs.scrollTop = elMsgs.scrollHeight;
  }

  function buildPromptMessages(chat) {
    const sysParts = [settings.systemMessage || DEFAULT_SYSTEM_PROMPT];
    sysParts.push(`Active Level Context: ${activeLevelId}`);
    if (settings.globalMemory && settings.globalMemory.trim()) {
      sysParts.push(`Global Memory:\n${settings.globalMemory.trim()}`);
    }
    const lvlMem = memoryByLevel[activeLevelId];
    if (lvlMem && lvlMem.trim()) {
      sysParts.push(`Level Memory (${activeLevelId}):\n${lvlMem.trim()}`);
    }
    if (getContext) {
      try {
        const liveCtx = getContext();
        if (liveCtx && String(liveCtx).trim()) sysParts.push(String(liveCtx).trim());
      } catch (_) {}
    }

    sysParts.push('To create a mesh from scratch, put_object kind "meshes" with data '
      + '{"format":"polygons","title":"...","vertices":[[x,y,z],...],"faces":[[i,j,k],...]} (0-based indices).');
    sysParts.push('To BUILD a mesh, do not compute coordinates by hand. Write JavaScript in a fence '
      + 'that starts with ```net3-js id=my_mesh and ends with ```. It is a function body with THREE (r128), '
      + 'math (mathjs) and loft(rings) in scope, and must return {vertices, faces} or a THREE geometry. '
      + 'For organic shapes use loft: rings of [x,y,z] points, all the same length, placed along a spine; '
      + 'it returns a closed mesh. Keep the radius near 1 and the face count in the requested range. '
      + 'Think briefly, write the code, and let it do the arithmetic.');
    if (stack.length < MAX_DEPTH) {
      sysParts.push('Do not manage or worry about context size. To hand off a sub-task to a fresh SubChat, emit one '
        + 'net3-action {"op":"delegate","task":"..."}. The SubChat sees only the task text, so include every detail. '
        + 'Its final reply comes back to you as the delegate result.');
    }
    if (stack.length) sysParts.push('You are a SubChat. Do the task, then reply with a short report and no actions.');
    const out = [{ role: 'system', content: sysParts.join('\n\n') }];
    const recent = chat.messages.filter(m => m.sid === top()?.sid).slice(-settings.maxHistory);
    for (const m of recent) {
      if (m.role === 'user' || m.role === 'assistant') {
        out.push({ role: m.role, content: m.content });
      } else if (m.role === 'error' && m.content.startsWith('Action ')) {
        out.push({ role: 'user', content: `Net3 API Tool Error:\n${m.content}` });
      } else if (m.role === 'tool') {
        out.push({ role: 'user', content: `Net3 API Tool Result:\n${m.content}` });
      }
    }
    const totalChars = out.reduce((acc, m) => acc + String(m.content || '').length, 0);
    aiLog('buildPromptMessages:done', {
      levelId: activeLevelId,
      messageCount: out.length,
      totalChars,
      roles: out.map(m => m.role)
    });
    return out;
  }

  async function readStream(resp, t0) {
    const live = document.createElement('div');
    live.className = 'n3c-msg assistant';
    live.style.whiteSpace = 'pre-wrap';
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = '', content = '', thinking = '', chunks = 0, finish = null;
    for (;;) {
      const { done, value } = await reader.read();
      buf += decoder.decode(value || new Uint8Array(), { stream: !done });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const body = line.slice(5).trim();
        if (body === '[DONE]') continue;
        const ev = JSON.parse(body);
        if (ev.error) throw new Error(ev.error.message || JSON.stringify(ev.error));
        const choice = ev.choices && ev.choices[0];
        if (!choice) continue;
        const d = choice.delta || {};
        if (d.reasoning_content) { thinking += d.reasoning_content; chunks++; }
        if (d.content) { content += d.content; chunks++; }
        finish = choice.finish_reason || finish;
      }
      const secs = Math.round((performance.now() - t0) / 1000);
      live.textContent = `${content ? 'writing' : 'thinking'} · ${secs}s · ${chunks} chunks\n\n`
        + (content || thinking).slice(-600);
      if (!live.isConnected) elMsgs.appendChild(live);
      elMsgs.scrollTop = elMsgs.scrollHeight;
      if (done) break;
    }
    aiLog('readStream:done', { chunks, finish, thinkingChars: thinking.length, contentChars: content.length });
    if (finish === 'length') content += '\n\n[Cut off: the model hit its context or output limit]';
    return { choices: [{ message: { content, reasoning_content: thinking }, finish_reason: finish }] };
  }

  async function callLocalModel(messages) {
    const payload = {
      messages,
      stream: true
    };
    const modelStr = String(settings.modelName ?? '').trim();
    if (modelStr !== '') {
      payload.model = modelStr;
    }
    const rawTemp = settings.temperature;
    if (rawTemp !== '' && rawTemp !== null && rawTemp !== undefined) {
      const tVal = Number(rawTemp);
      if (Number.isFinite(tVal)) payload.temperature = tVal;
    }

    const think = getActiveChat().thinking;
    if (think === 'off') payload.chat_template_kwargs = { enable_thinking: false };
    else if (think) payload.chat_template_kwargs = { reasoning_effort: think };

    const headers = { 'Content-Type': 'application/json' };
    if (settings.apiKey) headers['Authorization'] = `Bearer ${settings.apiKey}`;

    const t0 = performance.now();
    const targetEndpoint = settings.useProxy ? '/api/ai/proxy' : settings.modelUrl;
    aiLog('callLocalModel:request', {
      mode: settings.useProxy ? 'proxy' : 'direct',
      endpoint: targetEndpoint,
      modelUrl: settings.modelUrl,
      model: payload.model ?? '(omitted)',
      temperature: payload.temperature ?? '(omitted)',
      messageCount: messages.length,
      payload
    });

    let resp;
    try {
      resp = await fetch(targetEndpoint, {
        method: 'POST',
        headers: settings.useProxy ? { 'Content-Type': 'application/json' } : headers,
        signal: abortCtrl.signal,
        body: JSON.stringify(
          settings.useProxy
            ? { url: settings.modelUrl, apiKey: settings.apiKey || '', payload }
            : payload
        )
      });
    } catch (fetchErr) {
      aiLog('callLocalModel:fetch_error', {
        name: fetchErr.name,
        message: fetchErr.message,
        elapsedMs: Math.round(performance.now() - t0)
      });
      throw fetchErr;
    }

    const elapsedMs = Math.round(performance.now() - t0);
    aiLog('callLocalModel:response_headers', {
      status: resp.status,
      statusText: resp.statusText,
      ok: resp.ok,
      contentType: resp.headers.get('content-type'),
      elapsedMs
    });

    if (resp.ok && (resp.headers.get('content-type') || '').includes('text/event-stream')) {
      return readStream(resp, t0);
    }

    const rawText = await resp.text();
    aiLog('callLocalModel:raw_body', {
      bytes: rawText.length,
      preview: rawText.slice(0, 600),
      full: rawText
    });

    if (!rawText || !rawText.trim()) {
      throw new Error(`Empty response body (HTTP ${resp.status}) after ${elapsedMs}ms`);
    }

    let data;
    try {
      data = JSON.parse(rawText);
    } catch (parseErr) {
      aiLog('callLocalModel:json_parse_error', { message: parseErr.message, rawPreview: rawText.slice(0, 300) });
      throw new Error(`Non-JSON response (HTTP ${resp.status}): ${rawText.slice(0, 180)}`);
    }

    aiLog('callLocalModel:parsed_json', data);

    if (!resp.ok || data.error) {
      const errMsg = typeof data.error === 'string'
        ? data.error
        : JSON.stringify(data.error || data);
      aiLog('callLocalModel:api_error', { status: resp.status, errMsg });
      throw new Error(errMsg || `HTTP ${resp.status}`);
    }
    return data;
  }

  let followUp = false, rounds = 0;

  // --- SubChat delegation ---
  const MAX_DEPTH = 3, MAX_SUBCHATS = 8;
  let stack = [], pendingTask = null, spawned = 0;
  const top = () => stack[stack.length - 1];

  function stamp(chat) { // tag messages added while a subchat is running
    const f = top();
    if (!f || f.chat !== chat) return;
    for (const m of chat.messages.slice(f.start)) {
      if (m.sid === undefined) { m.sid = f.sid; m.depth = stack.length; }
    }
  }

  function nextStep(chat) { // after a turn: enter a new subchat, or report back and leave one
    stamp(chat);
    if (abortCtrl.signal.aborted) return;
    if (pendingTask) {
      const task = pendingTask;
      pendingTask = null;
      stack.push({ chat, sid: `s${Date.now()}`, start: chat.messages.length, rounds });
      chat.messages.push({ role: 'user', content: task });
      spawned++;
      rounds = -1;
      followUp = true;
    } else if (stack.length && !followUp) {
      const f = top();
      const last = chat.messages.filter(m => m.sid === f.sid && m.role === 'assistant').pop();
      stack.pop();
      chat.messages.push({ role: 'tool', content: `[delegate result] ${last ? last.content : '(no reply)'}` });
      stamp(chat);
      rounds = f.rounds - 1; // delegating does not use up the parent's follow-ups
      followUp = true;
    }
    stamp(chat);
    saveJson(CHATS_KEY, chatsByLevel);
    render();
  }

  function delegate(action) {
    if (!action.task) throw new Error('delegate needs a "task" string');
    if (stack.length >= MAX_DEPTH) throw new Error('maximum subchat depth reached; do this task yourself');
    if (spawned >= MAX_SUBCHATS) throw new Error('subchat budget used up; finish with what you have');
    if (pendingTask) throw new Error('only one delegate per reply; send the next one after this reports back');
    pendingTask = String(action.task);
    return { ok: true, started: true };
  }

  async function sendMessage() {
    if (busy) {
      aiLog('sendMessage:abort_clicked');
      if (abortCtrl) abortCtrl.abort();
      return;
    }
    const auto = followUp;
    followUp = false;
    const text = auto ? '' : elInput.value.trim();
    if (!auto && !text) return;
    rounds = auto ? rounds + 1 : 0;
    if (!auto) { stack = []; pendingTask = null; spawned = 0; }

    const chat = getActiveChat();
    aiLog('sendMessage:start', { levelId: activeLevelId, chatId: chat.id, text });

    if (!auto && chat.messages.length === 0) {
      chat.title = text.length > 32 ? text.slice(0, 32) + '…' : text;
    }
    if (!auto) chat.messages.push({ role: 'user', content: text });
    chat.updatedAt = Date.now();
    saveJson(CHATS_KEY, chatsByLevel);

    if (!auto) elInput.value = ''; // keep what is being typed during a follow-up
    busy = true;
    elSend.textContent = 'Stop';
    abortCtrl = new AbortController();
    render();

    try {
      aiLog('sendMessage:step1_build_prompt');
      const promptMsgs = buildPromptMessages(chat);

      aiLog('sendMessage:step2_call_model', { url: settings.modelUrl, model: settings.modelName });
      const data = await callLocalModel(promptMsgs);

      aiLog('sendMessage:step3_extract_reply', {
        hasChoices: Array.isArray(data.choices),
        choiceCount: Array.isArray(data.choices) ? data.choices.length : 0,
        keys: Object.keys(data || {})
      });

      const choice = data.choices && data.choices[0];
      const msgObj = (choice && choice.message) || data.message || null;
      let reply = (msgObj && typeof msgObj.content === 'string' && msgObj.content.length > 0 ? msgObj.content : null)
        || (msgObj && typeof msgObj.reasoning_content === 'string' && msgObj.reasoning_content.length > 0 ? msgObj.reasoning_content : null)
        || (choice && typeof choice.text === 'string' && choice.text.length > 0 ? choice.text : null)
        || (typeof data.response === 'string' && data.response.length > 0 ? data.response : null)
        || (typeof data.content === 'string' && data.content.length > 0 ? data.content : null);

      if (!reply) {
        aiLog('sendMessage:empty_reply_warning', { choice, data });
        reply = `[Empty model content] Raw keys: ${Object.keys(data || {}).join(', ')}
\`\`\`json
${JSON.stringify(data, null, 2).slice(0, 800)}
\`\`\``;
      } else {
        aiLog('sendMessage:reply_extracted', { length: reply.length, preview: reply.slice(0, 240) });
      }

      chat.messages.push({ role: 'assistant', content: reply });
      chat.updatedAt = Date.now();

      const src = chat.messages.length - 1;
      const actions = extractActions(reply);
      aiLog('sendMessage:step4_actions_extracted', { count: actions.length, autoRun: settings.autoRunActions, actions });

      if (settings.autoRunActions && actions.length > 0) {
        for (let idx = 0; idx < actions.length; idx++) {
          const act = actions[idx];
          aiLog(`sendMessage:step5_run_action[${idx}]`, act);
          try {
          const customRes = act.op === 'delegate' ? delegate(act) : executeCustomAction ? await executeCustomAction(act) : null;
          const res = customRes !== null ? customRes : await executeNet3Action(act);
            aiLog(`sendMessage:step5_action_result[${idx}]`, res);
            chat.messages.push({ role: 'tool', src, act: idx, content: `[${act.op}] ${JSON.stringify(res)}` });
          } catch (actErr) {
            aiLog(`sendMessage:step5_action_error[${idx}]`, actErr);
            chat.messages.push({ role: 'error', src, act: idx, content: `Action ${act.op} failed: ${actErr.message}` });
          }
        }
      }
      saveJson(CHATS_KEY, chatsByLevel);
      followUp = settings.autoRunActions && actions.length > 0 && rounds < 4 && !abortCtrl.signal.aborted;
      nextStep(chat);
      aiLog('sendMessage:step6_complete');
    } catch (err) {
      aiLog('sendMessage:caught_error', { name: err.name, message: err.message, stack: err.stack });
      if (err.name !== 'AbortError') {
        chat.messages.push({ role: 'error', content: `Model request failed: ${err.message}` });
        saveJson(CHATS_KEY, chatsByLevel);
      }
    } finally {
      busy = false;
      abortCtrl = null;
      elSend.textContent = 'Send';
      render();
      aiLog('sendMessage:finally_done');
      if (followUp) setTimeout(() => { if (getActiveChat() === chat && !busy) sendMessage(); else followUp = false; }, 0);
    }
  }

  elSend.addEventListener('click', sendMessage);
  elInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  function syncLevelContext(nextId) {
    const resolved = nextId || getLevelId() || 'default_level';
    if (resolved !== activeLevelId) {
      activeLevelId = resolved;
      activeChatId = null;
      ensureLevelChats(activeLevelId);
      if (!elSettings.classList.contains('hidden')) loadSettingsIntoUI();
      if (!elMenu.classList.contains('hidden')) renderChatList();
      render();
    }
  }

  // Initial render
  ensureLevelChats(activeLevelId);
  render();

  return {
    setLevelId: syncLevelContext,
    open: () => { pill.classList.add('hidden'); win.classList.remove('hidden'); },
    minimize: () => { win.classList.add('hidden'); pill.classList.remove('hidden'); }
  };
}
