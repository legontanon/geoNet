# Net3: Status Quo and Handoff

**Date:** 2027-01-02
**HEAD:** `b86c5c3`, pushed to `origin/main`. Working tree clean.
**Read with:** [ARCHITECTURE.md](ARCHITECTURE.md) (module map, seams, migration order) and [quo_vadis.md](quo_vadis.md) (roadmap).

## 1. Project
Net3 is a 3D rotate-the-tiles puzzle on polyhedra and arbitrary meshes: power every tile from the StartPoint with no loops. Vanilla ES modules, Three.js r188 (vendored), Tailwind CDN, stdlib-only Python server.

Direction: grow the toolkit into a **generic cell-based game engine**, eventually able to host MUSH-style, D&D-like games, while Net3 stays playable as its first game.

## 2. Parts
- **Server:** `server.py` (static files, object store, level resolution, SSE preview, telemetry, AI proxy), `mesh_check.py`, `mesh_introspect.py`.
- **Runtime:** `index.html`, `main.js`, `engine.js`, `level_runner.js`, `net3_hex.js`.
- **LevelFactoryEditor:** `editor.html`, `editor.js`, `level_factory.js`, `factory_registries.js`.
- **Mesh Studio:** `mesh_editor.html`, `mesh_studio.js`, `mesh_graft.js`, `meshes_menu.js`.
- **Things Studio:** `thing_editor.html`, `thing_studio.js`, `thing_runtime.js`.
- **AI chat:** `ai_chat.js`, talking to llama-server on `:9931` through `/api/ai/proxy`.
- **Telemetry dashboard:** `telemetry.html`, `telemetry_view.js`.
- **Mesh generators (CLI):** `ghost_mesh.py` (Pac-Man ghost, `--tiles`), `torus_mesh.py`.
- **Tests:** `npm test` (see README). Unit (Node), content and API (Python), browser (Playwright).

## 3. Since the last handoff (`0d77da4`)
- AI chat streaming, thinking level, collapsible results and resize committed; Things Studio, palettes and materials committed; stray `written` removed.
- `mesh_check.py`, `ghost_mesh.py` (the 180-tile ghost now exists as `meshes/ghost`), `torus_mesh.py`, Mesh Graft.
- ARCHITECTURE.md written.
- Three.js r128 CDN global → r188 vendored ES module, one import wrapper (`static/js/three.js`).
- Masks widened to `Uint32Array`: cells up to 32 sides.
- Hex-flip detection moved out of topology into `net3_hex.js`.
- Mesh Studio: undo fixed, redo added, NamedSets renewed after every topology edit (rule in ARCHITECTURE §3.3).
- Removed dead `mesh_editor.js`, orphan `geo_180_a_preview.json`, WIP meshes `fantasma_copy` and `unskinned_icoplus`.
- Bugs fixed (most found by the new tests): `death_star_80` loaded a 180-tile fallback; false "solved" telemetry on masks levels; `?mesh=<stored mesh>` ignored; meshes used by level factories could be deleted; `crystal_tall` marker 404.

## 4. Design decisions on record
- Cell ids may change after edits. The game field is built only from NamedSets, which are renewed after each edit.
- Cells keep their own data plus references to occupants (or the occupant data itself where that fits better).
- Containment and dependencies between objects: later, at a "project" level.
- Mesh generators (stray points, grids, origin, referencing): later, with the procedural Mesh Studio.

## 5. Open items
- Action results are not sent back to the model until the next user message.
- A System Message saved in browser settings overrides changes to the default prompt.
- Leave `--reasoning-effort` out of the llama-server unit when using the chat's thinking selector.
- `mesh_introspect.py` covers 9 of 25 presets; bevel, torus and voxel presets 404 on `/api/ai/mesh/{id}`.
- Committed `levels/*_preview.json` files conflict with `.gitignore` (ARCHITECTURE §7).
- Possible duplicate `ds_*` / `*_deathstar` objects await review.
- LevelFactoryEditor and Things Studio have load-without-errors coverage only; their interactions are untested.

## 6. Conventions
Stdlib-only Python; no `alert()`/`confirm()`; render-on-demand and capped DPR for GPU stability. Run `npm test` before committing; mark known, unfixed bugs with `test.fixme`. Commits go through git; the patch-script flow (`skeleton_updater_template.py`) is only for sessions without repo access.
