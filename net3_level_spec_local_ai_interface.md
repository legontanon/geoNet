# Net3 — Modular Level Architecture & Local AI Interface

To let a local AI (Ollama, LM Studio, MCP agent, or local script) cleanly create, remix, and iterate on **Net3** levels without breaking engine invariants, every level is decomposed into **6 independent, composable objects**.

A level can either **reference** reusable library objects by ID, **inline** them, or **extend + override** a preset with a minimal patch.

---

## 1. The 6 Level Objects

### 1.1 `board` — The Solved Board
Defines the 3D mesh and the canonical solved spanning tree.

```json
{
  "id": "ico_critter_a",
  "kind": "board",
  "meshId": "ico_20",
  "source": {
    "type": "masks",
    "solvedMasks": [7, 7, 7, 7, 3, 3, 3, 3, 3, 3, 5, 5, 5, 5, 5, 5, 3, 2, 2, 1],
    "rootFace": 0
  }
}
```
*   **Supported `source.type` values:**
    *   `"seed"`: `{ "type": "seed", "seed": "0x1a2b3c4d", "targetTier": "Hard" }` — deterministic via `Mulberry32`.
    *   `"masks"`: `{ "type": "masks", "solvedMasks": [...], "rootFace": 0 }` — explicit per-face bitmasks.
    *   `"edges"`: `{ "type": "edges", "edges": [[0,1], [1,4], ...], "rootFace": 0 }` — undirected face-pair spanning tree (easiest for an LLM to author by hand).

### 1.2 `shakeup` — Scramble & Starting State
Defines how the solved `board` is transformed into the player's initial puzzle state.

```json
{
  "id": "gentle_intro",
  "kind": "shakeup",
  "strategy": "random_away",
  "seed": "0x0000cafe",
  "scrambleProb": 0.85,
  "minClicks": 1,
  "maxClicks": 2,
  "keepRootSolved": false,
  "preLockedFaces": []
}
```
*   **Supported `strategy` values:**
    *   `"random_away"` — rotates non-invariant tiles away from their solved mask with probability `scrambleProb`.
    *   `"bfs_ring"` — only scrambles faces at graph distance `>= minRing` from `rootFace` (great for tutorials).
    *   `"exact_masks"` — uses an explicit `initMasks[]` array.
    *   `"none"` — starts solved (useful for showcase/inspection).

### 1.3 `theme` — Colors, Materials & Lighting
Directly maps to `Net3Engine.applyTheme()`.

```json
{
  "id": "ember_forge",
  "kind": "theme",
  "colors": {
    "bg": "#140c0a",
    "innerCore": "#0a0504",
    "tileUnpowered": "#261a17",
    "tilePowered": "#36231d",
    "tileLocked": "#17100e",
    "tileHoverTint": "#47281c",
    "pipeUnpowered": "#6b534b",
    "pipePowered": "#fb923c",
    "pipeLoop": "#c084fc",
    "coreUnpowered": "#1c110e",
    "corePowered": "#fff7ed",
    "coreLoop": "#e879f9",
    "lockDot": "#38bdf8",
    "serverCore": "#fde047",
    "serverEmissive": "#ea580c",
    "hexBtnIdle": "#9a7b70",
    "hexBtnHover": "#fb923c"
  },
  "materials": {
    "tileRoughness": 0.82,
    "pipeRoughness": 0.32
  }
}
```

### 1.4 `diveAnim` — Level Entry Animation
Runs when a level loads before the player takes control.

```json
{
  "id": "dramatic_dive",
  "kind": "diveAnim",
  "type": "zoom_spin",
  "durationMs": 900,
  "easing": "cubicOut",
  "startZoom": 13.5,
  "endZoom": 6.2,
  "spinRad": 1.25,
  "previewSolvedMs": 0
}
```
*   **Supported `type` values:**
    *   `"zoom_spin"` — swoops camera from `startZoom` to `endZoom` while rotating smoothly to face `rootFace`.
    *   `"unscramble_reveal"` — displays the solved board for `previewSolvedMs`, then animates every tile snapping into its scrambled `shakeup` orientation.
    *   `"instant"` — zero-delay snap to `rootFace`.

### 1.5 `endAnim` — Victory Animation
Runs when `poweredCount === N && loopEdgeCount === 0` before showing the Victory overlay.

```json
{
  "id": "power_wave_spin",
  "kind": "endAnim",
  "type": "power_wave",
  "durationMs": 1400,
  "waveSpeedMsPerRing": 70,
  "orbitSpeed": 0.85,
  "zoomOutDelta": 0.9,
  "crystalPulseScale": 1.35,
  "overlayDelayMs": 1100
}
```
*   **Supported `type` values:**
    *   `"power_wave"` — ripples a bright highlight outward from `rootFace` by BFS ring while gently orbiting.
    *   `"celebrate_orbit"` — smooth turntable orbit + zoom out + server crystal pulse.
    *   `"none"` — immediate victory overlay.

### 1.6 `logger` — Telemetry & Event Policy
Controls what the runtime records for this level.

```json
{
  "id": "campaign_full",
  "kind": "logger",
  "enabled": true,
  "endpoint": "/api/telemetry",
  "profile": "full",
  "captureEvents": ["R", "H", "LK", "UN", "X", "I", "F", "CL", "O", "P"],
  "tags": {
    "chapter": "ch1",
    "author": "local_ai"
  }
}
```
*   **Supported `profile` values:** `"full"`, `"summary_only"` (omits raw `events[]`), `"silent"` (disables POSTing).

---

## 2. The Composed `level` Object

A `level` wires the 6 objects together. Any slot accepts **either a string ID** (resolved from the object store) **or an inline object** (with optional `"extends": "<id>"` for partial overrides):

```json
{
  "id": "ch1_03_critter_forge",
  "kind": "level",
  "format": "net3_level_v2",
  "title": "Ember Critter",
  "board": "ico_critter_a",
  "shakeup": "gentle_intro",
  "theme": {
    "extends": "ember_forge",
    "colors": { "pipePowered": "#38bdf8" }
  },
  "diveAnim": "dramatic_dive",
  "endAnim": "power_wave_spin",
  "logger": "campaign_full"
}
```

---

## 3. On-Disk Object Store Layout

All objects live as plain JSON files so both Git and a local AI can read/diff them trivially:

```text
static/levels/
├── levels/       # Composed level specs (ch1_03_critter_forge.json)
├── boards/       # Solved boards (ico_critter_a.json, pentakis_3critters.json)
├── shakeups/     # Scramble strategies (gentle_intro.json, brutal_full.json)
├── themes/       # Color & material themes (ember_forge.json, blueprint.json)
├── dive_anims/   # Entry animations (dramatic_dive.json, unscramble_reveal.json)
├── end_anims/    # Victory animations (power_wave_spin.json)
└── loggers/      # Telemetry profiles (campaign_full.json, editor_silent.json)
```

---

## 4. Local AI Interface (REST + Tool Schema + Live Preview)

Extend `server.py` (stdlib only, zero external packages) with a clean CRUD + resolution + live-reload API:

| Method & Route | Purpose |
| :--- | :--- |
| `GET /api/ai/schema` | Returns JSON Schemas, valid `meshId` presets, enums, and tool definitions for local LLM function-calling / MCP. |
| `GET /api/objects/{kind}` | Lists all IDs and summaries for `kind` $\in$ `levels, boards, shakeups, themes, dive_anims, end_anims, loggers`. |
| `GET /api/objects/{kind}/{id}` | Reads a single object JSON. |
| `PUT /api/objects/{kind}/{id}` | Creates or replaces an object (validates required fields & types). |
| `PATCH /api/objects/{kind}/{id}` | Deep-merges a partial JSON update (ideal for small local models tweaking 1–2 fields). |
| `DELETE /api/objects/{kind}/{id}` | Removes an object from the library. |
| `GET /api/levels/{id}/resolved` | Resolves all `"extends"` and ID references into a single self-contained `net3_level_v2` payload for `Net3Engine`. |
| `POST /api/ai/preview` | Broadcasts `{ "levelId": "..." }` over Server-Sent Events (`GET /api/events`) so the open browser tab hot-reloads the level immediately. |

### Example Local AI Workflow
1. Local AI calls `GET /api/ai/schema` to discover available meshes (`ico_20`, `pentakis_60`, `bevel_98`, `tet_y_bv`, ...) and object fields.
2. AI creates a new theme via `PUT /api/objects/themes/neon_lava`.
3. AI tweaks the victory ripple via `PATCH /api/objects/end_anims/power_wave_spin` (`{ "waveSpeedMsPerRing": 45 }`).
4. AI composes a level via `PUT /api/objects/levels/lava_tripod`.
5. AI calls `POST /api/ai/preview` with `{ "levelId": "lava_tripod" }` — your browser immediately plays the `diveAnim` and loads the new level live.

---

## 5. Implementation Plan (2 Clean Steps)

1. **Step 1 — Server Object Store & AI API (`server.py`):**
   * Add `/api/objects/{kind}[/{id}]` CRUD + deep-merge `PATCH` + `/api/levels/{id}/resolved` + `/api/ai/schema` + SSE `/api/events` & `/api/ai/preview`.
   * Seed default library objects (`boards`, `shakeups`, `themes`, `dive_anims`, `end_anims`, `loggers`, and 2–3 starter `levels`).
2. **Step 2 — Engine Support (`engine.js`, `main.js`, `editor.js`):**
   * Add `engine.loadLevelSpec(resolvedSpec)` supporting all 6 objects.
   * Implement `diveAnim` (`zoom_spin`, `unscramble_reveal`), `endAnim` (`power_wave`, `celebrate_orbit`), `shakeup` strategies, and `logger` profiles.
   * Subscribe `index.html` / `editor.html` to `/api/events` so AI edits hot-reload live in the 3D viewport.