# Quo Vadis, Net3?

Ideas, not commitments. Effort is a rough guess: S, M or L. Status as of `b86c5c3`; see [net3_status_quo_report.md](net3_status_quo_report.md).

## Direction
Evolve the toolkit into a **generic cell-based game engine**, eventually able to host a MUSH-style, D&D-like game, while Net3 keeps evolving as a playable game on top of it. The engine migration order lives in [ARCHITECTURE.md](ARCHITECTURE.md) §8; this file covers everything else.

## Done
- Settle the repo: everything committed, Things Studio kept.
- Mesh validator: `mesh_check.py`, with a check report returned on every mesh save.
- Mesh Studio redo (and a working undo).
- Smoke tests: `npm test` runs unit, content/API and browser tests with a fake LLM.
- Vendor Three.js (r188).
- Seeded sharing (`?seed=`), unique-solution generation and a solver difficulty score.

## Next up
1. **Engine migration (L):** follow ARCHITECTURE §8, one step at a time, with the tests green.
2. **Close the AI loop (M):** send action results and validator errors back automatically, with a retry limit and the Stop button.
3. **Split `mesh_studio.js` (M):** separate selection, geometry ops, AI actions and UI. Prerequisite for the procedural Mesh Studio.

## Later
- **Procedural Mesh Studio (L):** record edits as a replayable history so parameters of past steps can be changed. The `mesh_edit` format (`baseMesh` + declarative `edits`) is the seed.
- **Mesh generators (M/L):** stray points, grids, origin and referencing, as steps of the procedural history.
- **Parametric generator (M):** capable of building the Pac-Man ghost from parameters (`tiles`, eye depth…). `ghost_mesh.py` is the one-off prototype.
- **Project level (L):** containment and dependencies between objects.

## Make the AI Architect more capable
- **Constrain the output (M):** use llama-server's JSON schema or tool calling so actions always parse.
- **Offer high-level ops (M):** extrude, mirror, split and skin instead of raw coordinates.
- **Let it see (L):** send a viewport screenshot, if a vision projector is loaded.

## Mesh Studio
- Bridge loop A to loop B, with twist and segments (M).
- Project A onto B's plane; rotate or scale A about B (S).

## The game
- **Calibrate difficulty (M):** compare `scoreDifficulty` with telemetry solve times.
- **Campaign overworld (L):** a geodesic map linking authored levels.
- **Daily puzzle (S):** seed the generator from the date.

## Engineering health
- **Vendor Tailwind (S):** work fully offline.
- **Retire one-off patchers (S):** `skeleton_updater_template.py` and `repo_bundler.py`, once no session needs them.
- **Single source for presets and validation (M):** see ARCHITECTURE §6.3.
