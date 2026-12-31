# Quo Vadis, Net3?

Ideas, not commitments. Effort is a rough guess: S, M or L.

## Next up
1. **Settle the repo (S).** Commit, decide on Things Studio, click through it in the browser.
2. **Parametric mesh generators (M).** Code builds the geometry; the model or a form only picks parameters (`ghost`, `tiles: 180`, eye depth). This is the most promising route to the Pac-Man ghost.
3. **Mesh validator (S/M).** Report tile count, open edges, non-manifold edges, winding and degenerate faces after every save.

## Make the AI Architect more capable
- **Close the loop (M):** send action results and validator errors back automatically, with a retry limit and the Stop button.
- **Constrain the output (M):** use llama-server's JSON schema or tool calling so actions always parse.
- **Offer high-level ops (M):** extrude, mirror, split and skin instead of raw coordinates.
- **Let it see (L):** send a viewport screenshot, if a vision projector is loaded.

## Mesh Studio
- Bridge loop A to loop B, with twist and segments (M).
- Project A onto B's plane; rotate or scale A about B (S).
- Redo, to match Undo (S).

## The game
- **Difficulty score (M):** have the solver rate boards, then compare with telemetry solve times.
- **Unique-solution check (M):** reject ambiguous boards at generation.
- **Campaign overworld (L):** a geodesic map linking authored levels.
- **Daily puzzle (S):** seed the generator from the date.

## Engineering health
- **Smoke tests (M):** a fake LLM and a headless browser, so patches get checked before you run them.
- **Vendor Three.js and Tailwind (S):** work offline and allow full local testing.
- **Split `mesh_studio.js` (M):** separate selection, geometry ops, AI actions and UI.
- **Retire one-off patchers (S):** once committed, git history is enough.

## Suggested order
Settle the repo, then validator, ghost generator and closed AI loop. After that, difficulty scoring opens the way to the campaign.
