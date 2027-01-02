# Architecture

Net3 is becoming a **generic cell-based game engine**, with Net3 (rotate tiles to power a spanning tree) as its first game. Net3 must stay playable at every step. The long-term target is a framework capable of MUSH-style, D&D-like games.

This document maps what exists today, labels each part as **engine**, **game** or **tool**, and lists the seams to cut. It describes code as of commit `b86c5c3`.

## 1. Target layers

```mermaid
flowchart TB
  subgraph Tools
    MS[Mesh Studio] --- TS[Things Studio] --- LF[LevelFactoryEditor] --- TV[Telemetry dashboard] --- AI[AI chat]
  end
  subgraph Game["Game: Net3"]
    RULES[Rules: masks, power, rotate, lock, hex flip]
    GEN[Generators, solver, verifiers, shakeups]
    PIECES[Piece renderer: pipes, hubs, pucks, crystal]
  end
  subgraph Engine
    TOPO[Cell graph: topology from meshes]
    VIEW[Board view: scene, camera, orbit, picking, cell slabs]
    THINGS[Things: props placed on cells]
    CONTENT[Content store: kinds, ids, extends, resolve]
    REG[Plugin registries with paramSchema]
    LOG[Event log and telemetry]
  end
  Tools --> Game --> Engine
  Tools --> Engine
  SERVER[server.py: static files, object store, telemetry, AI proxy, SSE] --- CONTENT
```

| Layer | Owns | Must not know about |
|---|---|---|
| **Engine** | Meshes and cell graphs, board rendering and input, Things, the content store, registries, event logging | Masks, power, pipes, tiers, StartPoint |
| **Game** (Net3) | Cell state, actions, win and evaluation rules, generation and verification, piece visuals, game content kinds | Editor UIs |
| **Tool** | Authoring UIs, the AI chat, dashboards | Nothing; tools may depend on both layers |

## 2. Module map (today)

JS lives in [static/js/](static/js/). "Layer" is where the module belongs; "Coupling" is what stops it being there today.

| Module | Lines | Layer | Role | Coupling / notes |
|---|---:|---|---|---|
| [topology.js](static/js/topology.js) | 1059 | engine | Mesh presets, polygon→cell-graph builder, custom-mesh registry, face selectors, declarative edits, validation, introspection | Builder is purely geometric (hex-flip detection moved to `net3_hex.js`). Header still says "Net3 topology". Uses Three only for vector math. |
| [config.js](static/js/config.js) | 115 | engine + game | `GFX` render/camera/light settings and the colour palette | Palette and geometry keys are Net3 pieces (`pipePowered`, `puck…`). |
| [net3_hex.js](static/js/net3_hex.js) | 17 | game | `findHexFlipVertices`: degree-6 all-triangle vertices for the hex-flip move | Used by `engine.js` and `ai_chat.js` (`hexCapCount`). |
| [engine.js](static/js/engine.js) | 1655 | **mixed** | `Net3Engine`: Three.js scene, camera, orbit, picking, render-on-demand **and** Net3 state, rules, piece visuals, timers, telemetry hooks | The main seam; see §6.1. |
| [solver.js](static/js/solver.js) | 681 | game | Seeds/RNG, mask rotation, tree generation, DSU solver, difficulty, `evaluateNetwork` | `mulberry32`/`parseSeed`/`formatSeed` are generic utilities. |
| [factory_registries.js](static/js/factory_registries.js) | 315 | game (engine pattern) | Tree generators, verifiers, runtimes, markers; each entry has `paramSchema` | The `paramSchema` registry pattern is the generic part worth promoting. |
| [level_factory.js](static/js/level_factory.js) | 259 | game | Factory spec → playable level (mesh + NamedSet gameField → generator → verifier → runtime) | `extractGameFieldTopology` is generic (sub-graph from a NamedSet). |
| [level_runner.js](static/js/level_runner.js) | 340 | mixed | Applies a resolved `net3_level_v2`: theme, board, shakeup, dive/end animations, SSE live preview | Camera animations are generic; `unscramble_reveal` and `power_wave` are Net3. |
| [thing_runtime.js](static/js/thing_runtime.js) | 391 | engine | Resolve and place Things (mesh + palette + materials) on cells | Only used for StartPoint markers today. |
| [telemetry.js](static/js/telemetry.js) | 304 | mixed | Attempt/event recording, offline queue, delivery | Event vocabulary is Net3 (`recordRotate`, `recordHexFlip`). |
| [main.js](static/js/main.js) | 158 | game entry | Runtime page (`index.html`): URL params, HUD, level boot | — |
| [editor.js](static/js/editor.js) | 759 | tool | LevelFactoryEditor page | — |
| [mesh_studio.js](static/js/mesh_studio.js) | 4681 | tool | Mesh Studio page: A/B selection, ~25 geometry ops, snapshot undo/redo, save/load, AI adapter | Geometry ops are generic but entangled with UI state; see §6.4. |
| [mesh_graft.js](static/js/mesh_graft.js) | 149 | tool | Graft algorithm + panel, used by Mesh Studio | — |
| [meshes_menu.js](static/js/meshes_menu.js) | 474 | tool | Mesh browser inside the LevelFactoryEditor | — |
| [thing_studio.js](static/js/thing_studio.js) | 1166 | tool | Things Studio page | Own Three.js viewport (duplicated). |
| [ai_chat.js](static/js/ai_chat.js) | 1210 | tool | Shared chat window, streaming, action protocol, per-page adapters | Prompt and generic actions are Net3-flavoured. |
| [telemetry_view.js](static/js/telemetry_view.js) | 416 | tool | Telemetry dashboard | Uses `scoreDifficulty`. |

Python (stdlib only):

| File | Lines | Layer | Role |
|---|---:|---|---|
| [server.py](server.py) | 827 | engine (with Net3 kind list) | Static files, object store `/api/objects/{kind}/{id}`, `/api/meshes`, level resolution (`extends`, slots), SSE previews, telemetry JSONL, AI proxy |
| [mesh_introspect.py](mesh_introspect.py) | 295 | engine | Server-side introspection for the AI; **re-implements** 9 presets in Python |
| [mesh_check.py](mesh_check.py) | 55 | engine | Polygon-mesh validator (CLI + used by server) |
| [ghost_mesh.py](ghost_mesh.py), [torus_mesh.py](torus_mesh.py) | — | tool | One-shot parametric mesh generators |
| [repo_bundler.py](repo_bundler.py), [skeleton_updater_template.py](skeleton_updater_template.py) | — | dev tooling | Context bundles for external LLMs; anchored patch template |

Pages: `index.html` → `main.js`, `editor.html` → `editor.js`, `mesh_editor.html` → `mesh_studio.js`, `thing_editor.html` → `thing_studio.js`, `telemetry.html` → `telemetry_view.js`. All import Three.js r188 (vendored in `static/vendor/three/`) through `static/js/three.js`; Tailwind still comes from its CDN.

Import graph (engine-ish modules have no project imports):

```
topology  solver  config  mesh_graft  telemetry          (leaves)
thing_runtime → topology
engine        → config, topology, thing_runtime, solver
level_runner  → config, topology, solver
registries    → solver
level_factory → topology, registries
main          → engine, telemetry, level_runner, ai_chat
editor        → engine, registries, level_factory, level_runner, ai_chat, meshes_menu
mesh_studio   → mesh_graft, config, topology, ai_chat
thing_studio  → topology, thing_runtime, ai_chat
```

## 3. Core data model

### 3.1 Topology (the cell graph)
Built by `buildPolygonTopology` in [topology.js](static/js/topology.js) from raw polygons. Vertices are welded, centred and scaled to unit radius.

| Field | Meaning | Layer |
|---|---|---|
| `N`, `M` | Cell (face) and edge counts | engine |
| `vertices`, `vertexNormals` | `THREE.Vector3[]` | engine |
| `faces[f]` | Vertex indices of cell `f` (winding defines side order) | engine |
| `faceSides[f]` | Side count (`Uint8Array`) | engine |
| `faceEdges[f][k]` | Edge id on local side `k` | engine |
| `edgeFaces[e]` | `[f0, f1]`, `-1` when open | engine |
| `edgeLocalIdx[e]` | Local side index of `e` in each face | engine |
| `faceAdj[f]`, `vertexFaces[v]` | Neighbour cells; `{faceId, corner}` per vertex | engine |
| `faceOrientation` | Optional ±1, set by `flipNormals` edits | engine |
| `presetId`, `presetLabel` | Source mesh identity | engine |

Cell ids are **positional**: they change when the source mesh changes. Cell ids may vary by design, so a game field is built only from its namedSets (vertex sets), which Mesh Studio renews after each edit (§3.3). Stored levels still reference cells by id (`startPoint.faceId`, `solvedMasks`, `preLockedFaces`) and AI face references depend on the same ordering; fixing that belongs to the project-level work (§9).

### 3.2 Net3 game state
`engine.game`: `solvedMasks`, `currentMasks` (`Uint32Array`, bit `k` = pipe on side `k`), `rootFace`, `seed`, `solver`, `difficulty`, `evalRes`. Lock flags live in `engine.tileData[f].locked`, mixed with render bookkeeping.

### 3.3 Meshes
Stored in `static/levels/meshes/{id}.json` with `format`: `polygons` (`vertices`, `faces`, optional `namedSets`), `obj`, `voxels`, or `mesh_edit` (`baseMesh` + declarative `edits`). Built-ins are generated by code in `MESH_PRESETS`. NamedSets are vertex-index lists.

**NamedSet renewal** (Mesh Studio, `renewNamedSets`): after an op that only appends vertices or adds faces (split, subdivide, extrude, …), a new vertex, or one that had no faces before, joins custom set S when one of its faces has at least two vertices in S. Only such new vertices join; pre-existing vertices never change membership, so a face with two in-set vertices and one outside vertex adds its new vertices but not the outside one. This repeats until nothing changes, so extruded strips join the set. Ops that remove or replace vertices (weld, delete, graft) remap sets themselves. Consequences: a split on an edge leaving the field joins S, so triangulating that face later can add a new field cell; mirrored faces that touch the mirror plane can join a set when two in-set vertices lie on the plane.

### 3.4 Content store
`server.py` maps `/api/objects/{kind}/{id}` to `static/levels/{kind}/{id}.json`. Ids match `[A-Za-z0-9_-]{1,80}`. Kinds: `boards, dive_anims, end_anims, level_factories, levels, loggers, materials, meshes, palettes, shakeups, themes, things`. Levels compose other objects by id in named slots; `GET /api/levels/{id}/resolved` inlines them and follows `extends`. Writes are not schema- or reference-checked.

| Kind | Generic or Net3 | References |
|---|---|---|
| meshes, materials, palettes, things | generic | things → mesh, palette; palette → materials |
| themes, dive_anims, end_anims, loggers | mostly generic (theme colour names are Net3) | — |
| boards, shakeups, level_factories | Net3 | board/factory → mesh |
| levels | Net3 composition (`format: net3_level_v2`) | all slots |

## 4. Runtime flows

**Play a stored level**: `index.html?level=ID` → `main.js` fetches `/api/levels/ID/resolved` → `loadResolvedLevel` applies the theme, registers any inline custom mesh, calls `engine.loadCustomTree` or `engine.loadLevel`, computes the shakeup, then runs the dive animation.

**Build a level**: LevelFactoryEditor → `buildLevelFromFactory`: resolve mesh + NamedSets → extract gameField sub-graph (renumbers cells) → tree generator → StartPoint → verifier → `levelSpec` with string slot ids → saved via `/api/objects/levels/{id}`.

**AI actions**: the model emits fenced `net3-action` JSON. The host page adapter runs it first; otherwise generic actions hit `/api/objects`, `/api/ai/schema`, `/api/ai/preview`. Previews reach open runtimes over SSE (`/api/events`). Action results are not fed back to the model automatically.

## 5. Conventions
- Stdlib-only Python; vanilla ES modules; Three.js r188 imported via `static/js/three.js` (no globals). That wrapper disables colour management, renders with linear output and exposes `LEGACY_LIGHT_SCALE` (π) so r128-era themes and light intensities look the same.
- No `alert()`/`confirm()`; render-on-demand (`requestRender`) and capped DPR.
- Registries expose `paramSchema` so editors can build forms and the AI can discover parameters.

## 6. Seams and coupling

### 6.1 `Net3Engine` does three jobs
Split into:
1. **`BoardView`** (engine): scene, lights, camera, orbit, zoom, slerp-to-normal, render-on-demand, inner shell, merged cell slabs with per-cell colour, picking that returns `{cellId}`.
2. **`Net3Game`** (game, no `THREE`): state (`masks`, `locks`, `root`), actions `rotate`/`toggleLock`/`flipHex`/`reveal`, `evaluate`, `isWon`, serialize/restore.
3. **`Net3Pieces`** (game): instanced pipes, elbows, hubs, pucks, lock dots, hex buttons, server crystal; driven by `Net3Game` state.

Input then becomes: `BoardView` reports `{cellId, button, modifiers}` → the game maps it to an action → the action returns events → telemetry records the events and the pieces redraw. The same action objects serve undo, replay, telemetry and, later, networked play.

### 6.2 Topology carries a game rule
Done: `findHexFlipVertices(topo)` in `net3_hex.js` returns `{ vertices, faceButtons }`; `Net3Engine._buildVisuals` stores it as `engine.hex`. The builder is purely geometric.

### 6.3 Two sources of mesh truth
`mesh_introspect.py` rebuilds 9 of the 25 presets in Python (geodesic, dodecahedron, pentakis, disdyakis, quad cube) and stored `polygons` meshes; bevel, torus and voxel presets 404 on `/api/ai/mesh/{id}`. Face order must match the JS builder exactly or AI face ids are wrong; `tests/unit/parity.test.mjs` now checks counts, centroids and neighbours for those 9. Remaining options: have the browser post introspection, or bake presets to JSON once. Validation is also duplicated (`mesh_check.py` vs `validateMeshTopology`). `buildTopologyByPreset` silently falls back to `geo_180` for unknown ids, which hides broken meshes.

### 6.4 Mesh Studio ops are not replayable
Ops read selections from module state (vertex-index `Set`s A/B), mutate `doc` in place, and take full snapshots (`pushUndoSnapshot`, 40 deep) with redo (`captureDocState`/`restoreDocState`). Every mutating op, including namedSet add/delete/combine and a manual Redraw Skin, records one undo step; the timed auto skin cleanup folds into the preceding step and is flushed before undo/redo. The procedural editor needs ops as pure `(mesh, selection, params) → mesh` functions plus selections that survive upstream edits (rules or stable names instead of raw indices).

### 6.5 Duplicated tool plumbing
Mesh Studio and Things Studio each build their own viewport; mesh list/load/save is repeated in Mesh Studio, the graft panel and the meshes menu. Meshes are reachable at both `/api/meshes` (with usage info and delete protection) and `/api/objects/meshes` (plain store, no delete protection); both use `static/levels/meshes/`.

### 6.6 Content kinds are hard-coded
The server's kind list, level slots and `net3_level_v2` resolution are Net3's. A game should declare its kinds and slots; the engine should own storage, `extends`, resolution, and (new) schema and reference validation.

## 7. Known issues found while mapping
- Removed: `mesh_editor.js` (dead voxel/OBJ dialog). Its builders live on in `topology.js`; the only unique feature, an OBJ paste/upload UI, is a candidate for Mesh Studio import later.
- Fixed: masks are now `Uint32Array` (`MASK_MAX_SIDES` = 32 in `solver.js`, use `fullMask(sides)`). Telemetry mask strings are fixed-width hex per cell (`mask_hex_width` = ceil(maxSides/4); 1 for triangle/quad boards, unchanged from before).
- Fixed: levels with a `masks`/`edges` board source fired victory (and a `solved` telemetry record) on load; the level runner now calls `loadCustomTree` with `checkVictory: false` and scrambles first.
- Fixed: `index.html?mesh=<stored id>` fell back to `geo_180`; boot now fetches and registers stored meshes.
- Fixed: `meshes/mesh_deathstar_dish` lacked `"format": "mesh_edit"`, so `death_star_80` failed to load and fell back to a 180-tile board.
- Fixed: mesh delete protection ignored level factories (`meshId`, custom StartPoint marker).
- Removed: open WIP meshes `fantasma_copy` and `unskinned_icoplus`; every stored polygon mesh must now pass `mesh_check`.
- Removed: `levels/geo_180_a_preview.json` (referenced a missing factory `geo_180_a`).
- Three factory previews (`levels/*_preview.json`) are committed although `.gitignore` excludes that pattern; the tests treat them as generated and skip them. Decide: commit them as real levels (rename) or untrack them.
- Parallel `ds_*` and `*_deathstar` objects in several kinds look like duplicates.
- `/api/ai/proxy` forwards to any `http(s)` URL. Safe only while the server stays on `127.0.0.1` or a private forwarded port.
- Tailwind still comes from its CDN, so pages do not work fully offline (Three.js is vendored).

## 8. Migration order
Each step keeps Net3 playable and is covered by the smoke tests before it lands.

1. **Smoke tests**. Done: `npm test` (see README); every page loads without console errors; levels resolve and build their own board; references and meshes validate; JS/Python preset parity.
2. **Remove dead code and fix dangling data**. Done: `mesh_editor.js`, missing factory ref. Pending: duplicate objects after review.
3. **Move hex detection** out of `topology.js` (§6.2). Done.
4. **Extract `Net3Game`** from `engine.js` with no behaviour change; add rule-level tests (rotate, evaluate, win) that need no browser.
5. **Extract `BoardView` and `Net3Pieces`**; `Net3Engine` becomes a thin composition kept for compatibility.
6. **Game-declared content kinds** and server-side schema/reference validation.
7. **Procedural Mesh Studio**: pure ops, op list, step panel, durable selections (undo/redo and namedSet renewal done).
8. **Shared tool viewport and mesh I/O**; vendor Tailwind (Three.js done).

## 9. Open decisions
- **Where authoritative rules run.** Rules are JS-only today; the server is Python. A multiplayer or MUSH-style game needs server-side rules: Node, a Python port, or a shared declarative rule format.
- **Cell identity.** Positional ids break when meshes change. The game field comes only from namedSets; stored cell references (levels, saves) still need stable ids or per-revision id maps. Containment and dependencies between objects will be handled at a "project" level (later).
- **Mesh generators.** Stray points, grids, origin and referencing come in a later iteration, together with procedural Mesh Studio.
- **Cell state model.** Direction: cells own their data and hold references to their occupants, either as processes or as inline data when that fits better. Net3 needs one mask per cell. Richer games need layers (terrain, occupants, items) and entities that move between cells. Decide before generalising `Net3Game`'s state.
- **Three.js version.** Done: upgraded r128 → r188 ahead of everything else. Adopting proper sRGB colour management later means retuning every theme.
