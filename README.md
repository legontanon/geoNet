# Net3

A 3D take on Simon Tatham's **Net** logic puzzle, played on polyhedra and arbitrary meshes: geodesic spheres, Platonic and Catalan solids, bevelled cubes, a torus, tetromino voxel shapes and custom meshes (a Death Star, a Pac-Man ghost…).

Rotate the tiles to route power from the StartPoint to every cell, forming a single connected spanning tree with **zero closed loops**.

Net3 is also the first game of a growing **cell-based game engine** and its toolchain. See [ARCHITECTURE.md](ARCHITECTURE.md) for the module map and migration plan, [quo_vadis.md](quo_vadis.md) for the roadmap and [net3_status_quo_report.md](net3_status_quo_report.md) for the current status.

---

## Core Mechanics & Features

- **Any Polygon Mesh:** 25 built-in presets plus stored meshes; cells may have up to 32 sides. Topology is built from polygons with consistent outward winding and edge adjacency.
- **Unique Logic-Solvable Generation:** Uses a DFS-biased Growing Tree generator with a degree-2 branching penalty, verified by a Disjoint Set Union (DSU) constraint-propagation solver (local degree saturation, cycle prevention, component bridge rule, and 1-ply contradiction lookahead) plus a targeted cycle-swap mutation loop.
- **Composite Difficulty Scoring:** Automatically grades each board ($D \in [0, 100]$) into **Easy**, **Medium**, **Hard**, or **Brutal** based on unresolved ambiguity, propagation depth, and speculative lookahead effort, with a target-tier generator selector.
- **Data-Driven Levels:** levels are JSON objects composed from boards, themes, shakeups, dive/end animations, loggers, palettes, materials and things; each slot takes an id, an inline object or `{"extends": "<id>", …}`.
- **Unlocked Hexagon Flip Buttons:** Degree-6 vertices display an interactive hex button whenever all 6 surrounding triangles are unlocked; clicking it mirrors all 6 tiles across their radial axes.
- **GPU-Friendly Instanced Renderer:** Batches tiles, pipes, hubs, high-contrast degree-1 terminal pucks, lock dots, and hex buttons into ~9 WebGL draw calls on a **render-on-demand** loop (0% GPU usage when idle) with a gimbal-lock-free quaternion arcball camera.
- **Built-In Telemetry & Dashboard:** Local Python server logs every completed or abandoned run as JSONL and serves an interactive analytics dashboard (`telemetry.html`) with KPIs, Difficulty-vs-Time scatter plots, and per-run event timelines.

---

## Quick Start

Requires **Python 3.10+** (standard library only, no pip dependencies).

```bash
python3 server.py
```

- **Play:** `http://127.0.0.1:8080`
- **Telemetry Dashboard:** `http://127.0.0.1:8080/telemetry.html`
- **Level Factory Editor:** `/editor.html` · **Mesh Studio:** `/mesh_editor.html?mesh=<id>` · **Things Studio:** `/thing_editor.html?thing=<id>`

Runtime URL parameters (`index.html`): `level` (stored level id), `mesh` (preset or stored mesh id), `seed`, `tier` (`Easy`, `Medium`, `Hard`, `Brutal`, `Any`), `theme`, `title`, `masks`, `root`.

The AI Architect chat (in the runtime and every editor) talks to a local OpenAI-compatible llama-server on `:9931` through `/api/ai/proxy`; see [net3_level_spec_local_ai_interface.md](net3_level_spec_local_ai_interface.md).

Optional flags:
```bash
python3 server.py --host 127.0.0.1 --port 8080 --data data/geodesic_net_telemetry.jsonl
```

### Tests

The app needs nothing beyond Python; the tests need Node 20+ and Playwright's Chromium.

```bash
npm install && npx playwright install chromium   # once
npm test              # everything (~1 min)
npm run test:unit     # Node: topology invariants, masks, solver, JS/Python parity (tests/unit)
npm run test:py       # Python: content references, mesh checks, HTTP API (tests/py)
npm run test:e2e      # Playwright: pages, levels, Mesh Studio undo/renewal, AI chat (tests/e2e)
```

Tests that need the server run it from a temporary copy of the app (`tests/support/server_copy.py`), so they never write into `static/levels`. Mark a known, unfixed bug with `test.fixme` rather than deleting its test.

---

## Controls

| Input | Action |
| :--- | :--- |
| **Left Click (tile)** | Rotate tile counter-clockwise (CCW) |
| **Right Click (tile)** | Rotate tile clockwise (CW) |
| **Shift + Click** or **Middle Click** | Lock / unlock tile |
| **Left Click (hex vertex button)** | Flip all 6 surrounding tiles across their radial axes |
| **Click + Drag** | Quaternion arcball orbit |
| **Mouse Wheel** | Zoom in / out |
| **`F` key** (or *Find Unpowered*) | Smoothly slerp camera to the nearest unpowered tile |

---

## Repository Layout

```text
.
├── server.py                 # Stdlib server: static files, object store, level resolution, SSE, telemetry, AI proxy
├── mesh_check.py             # Mesh validator (also run on every mesh save)
├── mesh_introspect.py        # Server-side mesh introspection for the AI
├── ghost_mesh.py, torus_mesh.py   # Mesh generators (CLI)
├── repo_bundler.py, skeleton_updater_template.py   # Helpers for AI sessions without repo access
├── tests/                    # unit (Node), py (unittest), e2e (Playwright), support
├── data/                     # Telemetry JSONL (gitignored)
└── static/
    ├── index.html            # Game runtime
    ├── editor.html           # Level Factory Editor
    ├── mesh_editor.html      # Mesh Studio
    ├── thing_editor.html     # Things Studio
    ├── telemetry.html        # Telemetry dashboard
    ├── vendor/three/         # Three.js r188 (ES modules)
    ├── levels/<kind>/<id>.json   # Object store: boards, dive_anims, end_anims, level_factories,
    │                             # levels, loggers, materials, meshes, palettes, shakeups, themes, things
    └── js/
        ├── three.js          # The single Three.js import
        ├── topology.js       # Mesh presets, polygon→cell graph, custom meshes, validation
        ├── engine.js         # Net3Engine: scene, pieces, rules, input
        ├── net3_hex.js       # Hex-flip vertex detection
        ├── solver.js         # Generator, DSU uniqueness solver, difficulty scorer
        ├── config.js         # GFX settings and palette
        ├── main.js, level_runner.js   # Runtime boot and level application
        ├── level_factory.js, factory_registries.js, editor.js   # Level factories
        ├── mesh_studio.js, mesh_graft.js, meshes_menu.js        # Mesh Studio
        ├── thing_studio.js, thing_runtime.js                    # Things
        ├── ai_chat.js        # AI Architect chat
        └── telemetry.js, telemetry_view.js                      # Telemetry
```

---

## Development Status

**Current stage:** playable alpha; engine extraction under way ([ARCHITECTURE.md](ARCHITECTURE.md) §8).

### Completed
- [x] Geodesic, polyhedral, torus, voxel and custom meshes; cells up to 32 sides
- [x] Biased spanning tree generator + DSU uniqueness solver + targeted cycle-swap mutations
- [x] Composite difficulty scorer (`Easy / Medium / Hard / Brutal`) and tier-targeted generator
- [x] Instanced Three.js r188 renderer (vendored) with a render-on-demand frame loop
- [x] Interactive hexagon vertex flip buttons on fully unlocked degree-6 vertices
- [x] Deterministic seeded boards (`?seed=`)
- [x] Data-driven levels, Level Factory Editor, Mesh Studio (undo/redo, namedSets), Things Studio
- [x] Local AI Architect chat with streamed replies and actions
- [x] Python stdlib server with JSONL telemetry and dashboard
- [x] Automated tests (`npm test`)

### Known Issues
- **Linux `amdgpu` WebGL stability:** heavy WebGL workloads on some Linux `amdgpu` kernels can trigger non-deterministic driver crashes. The renderer is hardened with render-on-demand, instanced meshes, MSAA disabled and capped DPR (`<= 1.5`).
- **Difficulty calibration:** tier cutoffs (`30 / 55 / 75`) were calibrated mostly on 180-face telemetry.
- More in [net3_status_quo_report.md](net3_status_quo_report.md) §5 and [ARCHITECTURE.md](ARCHITECTURE.md) §7.

### Planned
- [ ] In-game graphical settings dialog wired to `GFX` in `static/js/config.js`
- [ ] Logic hint system extracted from the constraint-propagation solver
- [ ] In-game undo and wrong-lock warning heuristics
- [ ] See [quo_vadis.md](quo_vadis.md) for the wider roadmap
