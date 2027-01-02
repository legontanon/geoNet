# Geodesic Net

A 3D spherical adaptation of Simon Tatham's **Net** logic puzzle, played on a subdivided icosahedron (geodesic sphere).

Rotate triangular tiles on the surface of a sphere to route power from the central server crystal to every node—forming a single connected spanning tree with **zero closed loops**.

---

## Core Mechanics & Features

- **Geodesic Triangle Topology:** Subdivides a regular icosahedron into **80** ($n=2$), **180** ($n=3$), or **320** ($n=4$) outward-wound triangular faces with exact 3-neighbor edge adjacency.
- **Unique Logic-Solvable Generation:** Uses a DFS-biased Growing Tree generator with a degree-2 branching penalty, verified by a Disjoint Set Union (DSU) constraint-propagation solver (local degree saturation, cycle prevention, component bridge rule, and 1-ply contradiction lookahead) plus a targeted cycle-swap mutation loop.
- **Composite Difficulty Scoring:** Automatically grades each board ($D \in [0, 100]$) into **Easy**, **Medium**, **Hard**, or **Brutal** based on unresolved ambiguity, propagation depth, and speculative lookahead effort, with a target-tier generator selector.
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
├── server.py                  # Stdlib HTTP server + JSONL telemetry API
├── data/                      # Local telemetry JSONL output (gitignored)
└── static/
    ├── index.html             # Game viewport & HUD
    ├── telemetry.html         # Telemetry dashboard UI
    ├── styles.css             # Game styles
    └── js/
        ├── config.js          # Unified GFX configuration object & palette
        ├── topology.js        # Icosphere subdivision, adjacency, hex vertices
        ├── solver.js          # Biased tree gen, DSU solver, difficulty scorer
        ├── telemetry.js       # Schema-v3 event tracker + beacon/retry queue
        ├── main.js            # Three.js instanced renderer, arcball, controls
        └── telemetry_view.js  # Dashboard charts, filters, & .jsonl loader
```

---

## Development Status

**Current Stage:** Playable Alpha (split architecture + local telemetry active)

### Completed
- [x] Geodesic subdivision ($n = 2, 3, 4$) with consistent CCW face-edge adjacency
- [x] Biased spanning tree generator + DSU uniqueness solver + targeted cycle-swap mutations
- [x] Composite difficulty scorer (`Easy / Medium / Hard / Brutal`) and tier-targeted generator
- [x] Batched/instanced Three.js renderer (~9 draw calls) and render-on-demand frame loop
- [x] Dynamic inner backing sphere (sagitta clipping fix) and high-contrast degree-1 terminal pucks
- [x] Unified `GFX` configuration object
- [x] Interactive hexagon vertex flip buttons on fully unlocked degree-6 vertices
- [x] Python stdlib server (`server.py`) with JSONL telemetry ingestion and read/download API
- [x] Dedicated telemetry dashboard (`telemetry.html`) with local `.jsonl` file inspection

### Known Issues & Active Work
- **Linux `amdgpu` WebGL stability:** Heavy WebGL workloads on some Linux `amdgpu` kernels can trigger non-deterministic driver crashes. The renderer has been hardened with render-on-demand, instanced meshes, MSAA disabled, and capped DPR (`<= 1.5`) to minimize GPU submission pressure.
- **Difficulty calibration:** Tier cutoffs (`30 / 55 / 75`) were calibrated primarily on 180-face ($n=3$) telemetry and still need validation across 80-face and 320-face runs.

### Planned / Next Up
- [ ] In-game graphical settings dialog wired directly to `GFX` in `static/js/config.js`
- [ ] Deterministic seeded board sharing (URL `?seed=...` support)
- [ ] Logic hint system extracted from the constraint-propagation solver
- [ ] Optional undo stack and wrong-lock warning heuristics