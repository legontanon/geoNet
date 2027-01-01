// Shared helpers for the browser tests.
import { readFileSync, readdirSync } from 'node:fs';
import { registerCustomMesh, buildTopologyByPreset, MESH_PRESETS, CUSTOM_MESHES } from '../../static/js/topology.js';

const MESH_DIR = new URL('../../static/levels/meshes/', import.meta.url);
for (const f of readdirSync(MESH_DIR).filter(f => f.endsWith('.json'))) {
  const spec = JSON.parse(readFileSync(new URL(f, MESH_DIR), 'utf8'));
  if (spec.format) registerCustomMesh(spec);
}

// Strict: buildTopologyByPreset quietly falls back to geo_180 for unknown ids, which would hide broken meshes.
export function tileCount(meshId) {
  if (!MESH_PRESETS[meshId] && !CUSTOM_MESHES[meshId]) throw new Error(`mesh ${meshId} is neither a preset nor a loadable stored mesh`);
  return buildTopologyByPreset(meshId).N;
}

export const LEVEL_IDS = readdirSync(new URL('../../static/levels/levels/', import.meta.url))
  .filter(f => f.endsWith('.json') && !f.endsWith('_preview.json'))
  .map(f => f.slice(0, -5));

const IGNORED = [/cdn\.tailwindcss\.com should not be used/];

// Collects console errors/warnings, uncaught exceptions and failed or 4xx/5xx requests.
export function watchPage(page) {
  const problems = [];
  const add = msg => { if (!IGNORED.some(re => re.test(msg))) problems.push(msg); };
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') add(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', e => add(`pageerror: ${e.message}`));
  page.on('requestfailed', r => add(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', r => { if (r.status() >= 400) add(`http ${r.status()}: ${r.url()}`); });
  return problems;
}

// Resolves once the runtime HUD shows a board of the expected size.
export async function waitForBoard(page, n) {
  await page.locator('#stat-powered').filter({ hasText: new RegExp(`/ ${n}$`) }).waitFor();
}
