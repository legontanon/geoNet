# Net3: Status Quo and Handoff

**Date:** 2026-12-30
**Last HEAD seen:** `0d77da4` (bundle taken before this session's patches)
**Use with:** a fresh bundle from `python3 repo_bundler.py`. Add `--include-data` to include custom meshes.

## 1. Project
Net3 is a 3D rotate-the-tiles puzzle on polyhedra and arbitrary meshes: power every tile from the StartPoint with no loops. Three.js r128, Tailwind CDN, vanilla ES modules, Python stdlib backend.

## 2. Parts
- `server.py`, `mesh_introspect.py`: static files, object store, telemetry, AI proxy.
- Runtime: `index.html`, `engine.js`, `level_runner.js`.
- LevelFactoryEditor: `editor.html`, `editor.js`, `level_factory.js`, `factory_registries.js`.
- Mesh Studio: `mesh_editor.html`, `mesh_studio.js` (A/B selection, radial menu, mirror, skinning, weld/winding cleanup).
- AI chat: `ai_chat.js`, talking to llama-server on `:9931`.
- Telemetry dashboard: `telemetry.html`, `telemetry_view.js`.

## 3. This session
| Patch | Change |
|---|---|
| `patch_ai_streaming.py` | Live streamed replies, SSE through the proxy, `polygons` format added to the prompt |
| `patch_ai_thinking.py` | Per-chat thinking level |
| `patch_ai_boxes.py` | Minimized result boxes, ▶ jumps to them, ↻ re-runs |
| `patch_ai_resize.py` | Resizable window, size remembered |

The user reported these as working well. Claude's own tests used a fake LLM; box and resize behaviour was checked in a headless browser.

**Things Studio** (`install_things_studio.py`, originally written with Qwen): one broken anchor was fixed. It installed cleanly on a rebuilt copy, was idempotent, and its main endpoints returned 200. Its UI is untested, and whether it is installed in the real repo is unconfirmed. It is left out of this session's commit message.

## 4. Check first
1. `git status`: the last bundle showed staged, uncommitted Mesh Studio, preset and mesh changes, plus a stray `written` entry (`git rm --cached written`).
2. If Things Studio is installed, `server.py` holds both changes. Use `git add -p server.py` to keep the commits separate.
3. Do not run the installer's `--reset` with uncommitted work: it checks files out from `0d77da4`.

## 5. Open items
- A 170–190 tile Pac-Man ghost has not been produced.
- Action results are not sent back to the model until the next user message.
- A System Message saved in browser settings overrides changes to the default prompt.
- Leave `--reasoning-effort` out of the llama-server unit when using the chat's thinking selector.
- Verify `disdyakis_120` and the custom meshes in LevelFactoryEditor and Runtime.

## 6. Conventions
Stdlib-only Python, no `alert()`/`confirm()`, render-on-demand and capped DPR for GPU stability. Patch with exact anchors (`skeleton_updater_template.py`), with `BASE_COMMIT` pinned to the current HEAD.
