# Net3 — Modular Level Architecture & Local AI Interface

To let a local AI (the built-in AI Architect chat, an MCP agent or a local script) cleanly create, remix, and iterate on **Net3** levels without breaking engine invariants, every level is decomposed into **6 independent, composable objects**.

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

All objects live as plain JSON files (`static/levels/<kind>/<id>.json`) so both Git and a local AI can read and diff them. The server stamps `id` and `kind` on write.

```text
static/levels/
├── levels/           # Composed level specs (ch1_03_critter_forge.json)
├── boards/           # Solved boards (ico_critter_a.json)
├── shakeups/         # Scramble strategies (gentle_intro.json)
├── themes/           # Colour, material and lighting themes (ember_forge.json)
├── dive_anims/       # Entry animations (dramatic_dive.json)
├── end_anims/        # Victory animations (power_wave_spin.json)
├── loggers/          # Telemetry profiles (campaign_full.json)
├── meshes/           # Stored meshes: polygons, obj, voxels or mesh_edit (ghost.json)
├── level_factories/  # Level Factory Editor recipes
├── materials/        # Reusable materials
├── palettes/         # Colour palettes
└── things/           # Props placed on cells (Things Studio)
```

Sections 1–2 cover the six level objects; the other kinds are documented in [ARCHITECTURE.md](ARCHITECTURE.md) §3.

---

## 4. Local AI Interface (REST + Tool Schema + Live Preview)

All routes are served by `server.py` (stdlib only). `{kind}` is any folder from §3.

| Method & Route | Purpose |
| :--- | :--- |
| `GET /api/health` | Liveness check. |
| `GET /api/ai/schema` | JSON Schemas, valid `meshId` presets, enums and action hints for the model. |
| `GET /api/ai/mesh/{meshId}?compact=1` | Face ids, centroids, neighbours and named sets of a mesh, so the model can reference cells. Covers stored `polygons` meshes and 9 of the 25 presets (see ARCHITECTURE §6.3). |
| `GET /api/objects/{kind}` | Lists ids and summaries. |
| `GET /api/objects/{kind}/{id}` | Reads one object. |
| `PUT /api/objects/{kind}/{id}` | Creates or replaces an object. |
| `PATCH /api/objects/{kind}/{id}` | Deep-merges a partial update (good for small models tweaking one or two fields). |
| `DELETE /api/objects/{kind}/{id}` | Removes an object. Meshes still referenced by boards, levels or level factories return `409`. |
| `GET /api/meshes` | Lists stored meshes. |
| `GET /api/meshes/{id}` | Reads a stored mesh. |
| `POST /api/meshes`, `PUT /api/meshes/{id}` | Saves a mesh and returns a `mesh_check` report (`check`). |
| `DELETE /api/meshes/{id}` | Deletes an unused mesh (`409 mesh_in_use` with `usedBy` otherwise). |
| `GET /api/levels/{id}/resolved` | Resolves every `"extends"` and id reference into one self-contained `net3_level_v2` payload. |
| `POST /api/ai/preview` | Broadcasts `{ "levelId": "..." }` over Server-Sent Events (`GET /api/events`); open runtimes hot-reload the level. |
| `POST /api/ai/proxy` | Forwards `{ url, payload, apiKey? }` to an OpenAI-compatible endpoint and streams the reply back (avoids CORS). |
| `POST /api/telemetry`, `GET /api/telemetry/{summary,runs,run,download}` | Telemetry ingestion and the dashboard's read API. |

### Example Local AI Workflow
1. The AI calls `GET /api/ai/schema` to discover meshes (`ico_20`, `pentakis_60`, `bevel_98`, `tet_y_bv`, …) and object fields.
2. It creates a theme with `PUT /api/objects/themes/neon_lava`.
3. It tweaks the victory ripple with `PATCH /api/objects/end_anims/power_wave_spin` (`{ "waveSpeedMsPerRing": 45 }`).
4. It composes a level with `PUT /api/objects/levels/lava_tripod`.
5. It calls `POST /api/ai/preview` with `{ "levelId": "lava_tripod" }`; the browser plays the `diveAnim` and loads the level live.

---

## 5. The AI Architect Chat

The plan this section used to hold is implemented. `static/js/ai_chat.js` adds the chat to the runtime and every editor:

- It talks to llama-server (default `http://127.0.0.1:9931/v1/chat/completions`) through `POST /api/ai/proxy`, streaming replies and reasoning. The thinking level is chosen per chat, so leave `--reasoning-effort` out of the llama-server unit.
- The model emits fenced `net3-action` JSON blocks. The host page (Mesh Studio, Things Studio, Level Factory Editor) runs the actions it knows; the rest go to the routes above.
- Action results are shown in the chat but not sent back to the model until the next user message (see [quo_vadis.md](quo_vadis.md), "Close the AI loop").
- A System Message saved in the chat settings replaces the built-in default prompt, including later changes to it.
