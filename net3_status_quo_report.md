# Net3 — Status Quo & New Chat Handoff Report

Use this report together with a fresh repository bundle (`python3 repo_bundler.py`) to resume development cleanly in a new chat.

- **Date:** 2026-12-30
- **Last Known Commits:** `5a910da` (session start) → `b77f0ee` (mid-session push) + uncommitted Mesh Studio updates (`Secondary Selection B`, `mirrorAcrossB`, `RMB Radial Menu`, `skinSelection`, `skeleton_updater.py`).

---

## 1. Project Overview

**Net3** is a 3D polyhedral & mixed-polygon logic puzzle inspired by Simon Tatham's *Net*, built with **Three.js (r128)**, **Tailwind CSS (CDN)**, vanilla **ES Modules**, and a zero-dependency **Python 3 stdlib** backend (`server.py`).

Players rotate 3D polygonal tiles (triangles, quads, pentagons, hexagons, or arbitrary custom meshes) to route power from a **StartPoint** server marker to every tile in a **GameField** with **zero closed loops**.

---

## 2. Current Architecture

### Backend (`server.py` + `mesh_introspect.py`)
- Serves `static/` with `Cache-Control: no-store`.
- **Telemetry API:** `POST /api/telemetry` (JSONL append), `GET /api/telemetry/runs`, `/run?id=...`, `/summary`, `/download`.
- **Modular Object Store (`/api/objects/{kind}[/{id}]`):** CRUD + deep-merge `PATCH` for `levels`, `boards`, `shakeups`, `themes`, `dive_anims`, `end_anims`, `loggers`, `meshes`, and `level_factories`.
- **Meshes CRUD API (`/api/meshes[/{id}]`):** Lists custom meshes with reference tracking, create/store, retrieve, and safe `DELETE` (`409 Conflict` if referenced).
- **Level Resolver & Live Preview:** `GET /api/levels/{id}/resolved` (resolves references, `extends`, `customMesh`, `startPoint`, and `factoryId`); SSE stream `GET /api/events` + `POST /api/ai/preview`.
- **Local LLM Proxy & Introspection:** `POST /api/ai/proxy`, `GET /api/ai/schema`, `GET /api/ai/mesh/{meshId}` (now including `disdyakis_120`).

### Frontend Applications (`static/`)
1. **Runtime (`index.html` + `js/main.js` + `js/engine.js` + `js/level_runner.js`)**
   - Batched/instanced Three.js renderer (~9–10 draw calls), render-on-demand loop (0% idle GPU for Linux `amdgpu` stability), normal-offset inner shell, mitered 3D pipe elbows, high-contrast degree-1 terminal pucks, unlocked degree-6 hex-flip buttons, and quaternion arcball camera.
   - Supports `diveAnim`, `endAnim`, `shakeup`, `theme`, `logger`, and `StartPoint` visuals (`markerMeshId`, `pathColor`, optional `tileIndicator`).

2. **LevelFactoryEditor (`editor.html` + `js/editor.js` + `js/level_factory.js` + `js/factory_registries.js`)**
   - Modular **LevelFactory** authoring pipeline: **Mesh** (built-in presets + custom library) → **GameField** (`NamedSet`) → **StartPoint** → **TreeGenerator** → **Verifier** → **Runtime**.
   - Transparent top-left hover readout displaying the hovered `faceId`.
   - Saves/loads factories at `/api/objects/level_factories` and launches directly into Runtime.

3. **Detached Mesh Studio (`mesh_editor.html` + `js/mesh_studio.js`)**
   - Full 3D node/link/polygon authoring environment with `NamedSets`, `AND`/`OR`/`XOR` set combinators, `Ctrl+Z` Undo, and live AI Architect integration.
   - Expanded significantly in this session (see Section 3).

4. **Local AI Architect (`js/ai_chat.js`)**
   - Floating, draggable, minimizable chat client defaulting to `http://127.0.0.1:9931/v1/chat/completions`, with per-level/per-mesh threads, System Message, Global & Level Memory, and live `net3-action` execution.

5. **Telemetry Dashboard (`telemetry.html` + `js/telemetry_view.js`)**
   - KPIs, Difficulty-vs-Time scatter plot, per-run event timeline, and local `.jsonl` file inspection.

---

## 3. Completed in This Session

### Mesh Studio Interaction & Selection
- **Viewport Controls:**
  - `Drag` alone orbits.
  - `Shift + Drag` marquee box-selects **nodes only** into Primary Selection (**A**).
  - `Ctrl + Drag` (or `Cmd + Drag`) lasso-selects **nodes only** into Primary Selection (**A**).
- **Secondary Selection (B):**
  - `Alt + Click` (node/link/poly), `Alt + Drag` (magenta box-select), and `Alt + Ctrl + Drag` (magenta lasso) edit Selection **B**.
  - `Alt + Space` swaps **A ↔ B**; `Alt + Esc` clears **B**; `Esc` cancels the radial menu or clears **A**.
  - Overlapping **A ∩ B** nodes highlight in emerald.
- **Right-Mouse Radial Ops Menu:**
  - Holding **RMB** opens a radial pie menu displaying *only valid operations* for the current selection.
  - Hovering highlights a wedge and previews the op in the center hub; releasing **RMB** executes it; staying in the center deadzone or pressing `Esc` cancels.

### New Mesh Studio Geometry, Topology & Hygiene Tools
- **`addBaricenter()`** (alias for `addBaricenterVertex()`): inserts a detached vertex at the barycenter of 3+ coplanar nodes.
- **`addLine()`**: connects any 2 arbitrary selected nodes with a standalone link (`doc.freeLines`), persisted in mesh JSON and Undo snapshots.
- **`splitLink()`**: updated to split both polygon edges and standalone `doc.freeLines` into `N` equal segments.
- **`scaleNodes()`**: uniformly scales selected nodes around their barycenter.
- **`coplanarizeNodes()`**: projects 3+ selected nodes onto their closest best-fit plane via a 3×3 covariance Jacobi eigensolver.
- **`extrudeTriangularized()`**: modal extrude taking `segments` (default `2`), `twistAngle` (default `60°`), and `distance` (default = average intra-node edge length), using shortest-diagonal triangulation.
- **`splitInPolys()`**: generalized to work on arbitrary 3+ node selections (4+-gon faces, multi-face patches, closed degree-2 link loops, or arbitrary node clouds via best-fit plane + 2D convex hull with interior Steiner points).
- **`mirrorAcrossB()`**: mirrors Selection **A** across Selection **B**'s coplanar plane, welding seam vertices on the plane and reversing mirrored face winding.
- **`skinSelection()`**: skins open 3-cycles (triangles) and chordless coplanar 4-cycles (quads) in selected wireframes while enforcing 2-manifold edge limits, cleans up covered `freeLines`, and auto-orients winding.
- **Skin & Mesh Hygiene:**
  - Ear-clipped translucent skin rendering (`doc.skinRenderTris`) eliminates concave fan bleed.
  - Automatic debounced `redrawSkin()` after edits + manual **Redraw** and **Del Skin** (`deleteSelectedFaces()`) buttons.
  - **`weldDuplicateNodes()`**: Union-Find distance welding of near-duplicate vertices and sliver cleanup; runs automatically on **Open** and **Save** (+ manual **Weld Dups** button).
  - **`fixFaceWinding()`**: manifold edge-consistency BFS + ear-clipped signed-volume outward orientation check (handles concave meshes); runs automatically on **Save** (+ manual **Fix Winding** button).
- All new tools are wired into `window.meshStudio` and `handleStudioAiAction`.

### New Polyhedron Preset
- **Disdyakis Triacontahedron (`disdyakis_120`)** — 120 congruent scalene triangles, 180 edges, 62 vertices (with 20 degree-6 hex-flip vertices) added across `topology.js`, `editor.html`, `mesh_editor.html`, `server.py`, and `mesh_introspect.py`.

### Reusable Developer Tooling
- **`skeleton_updater.py`**: documented, stdlib-only, atomic/idempotent session patcher template (`Path.cwd()` repo root, `--dry-run`, `--diff`, `--reset [REF]` pinned to `BASE_COMMIT`, duplicate-anchor detection, and `difflib` closest-line failure diagnostics).

---

## 4. Open Items & Next Priorities

1. **Commit & Push Session State**
   - Commit the latest Mesh Studio additions (`Secondary Selection B`, `mirrorAcrossB`, `RMB Radial Menu`, `skinSelection`), `skeleton_updater.py`, and newly authored custom meshes (`asteroid_180.json`, `fantasma_copy.json`, `stardome.json`).
   - Re-run `python3 repo_bundler.py` before starting the next chat.
2. **More Secondary Selection (A/B) Operations**
   - Bridge / stitch loop **A** to loop **B** (with twist/segment options).
   - Project / snap **A** onto **B**'s plane.
   - Scale or rotate **A** around **B**'s barycenter / axis.
3. **Verify Runtime & LevelFactoryEditor with New Custom Meshes**
   - Test `disdyakis_120`, `asteroid_180`, `stardome`, and Pac-Man through `LevelFactoryEditor` → `index.html?level=...` to verify winding, solver difficulty, and `StartPoint` rendering.
4. **Local LLM on `:9931` Debugging**
   - Note: Browser console during this session showed `useProxy: false` in `mountAiChat:init` (`localStorage`). Re-enable **Local Proxy (`/api/ai/proxy`)** in the AI Settings panel and check `[Net3 AI]` browser logs + `[ai/proxy]` server logs to diagnose why `:9931` wasn't yielding.
5. **Expand LevelFactory Registries**
   - Add richer `TreeGenerators`, `Verifiers`, `Runtimes`, and `StartPoint` behaviors/indicators.
6. **Campaign / Overworld Meta-Game**
   - Connect authored `LevelFactories` onto a geodesic Overworld progression map.

---

## 5. Development Conventions

- **Run server:** `python3 server.py` (supports `--port`, e.g. `8080` or `8088`).
- **Zero Python dependencies:** Keep `server.py` and helper scripts strictly Python 3 stdlib.
- **No `alert()` / `confirm()`:** Use in-page modals and toast notifications.
- **GPU safety:** Preserve render-on-demand, instanced meshes, `antialias: false`, and capped DPR (`<= 1.5`).
- **Patching workflow:** Use `skeleton_updater.py` as the base for future session patchers; always pin `BASE_COMMIT` to current `HEAD` at session start.