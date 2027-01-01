// Telemetry must describe what the player actually did.
import { test, expect } from '@playwright/test';
import { buildTopologyByPreset } from '../../static/js/topology.js';
import { generateUniquePuzzle } from '../../static/js/solver.js';
import { waitForBoard } from './helpers.mjs';

// Levels whose board is stored as solved masks (factory output) go through engine.loadCustomTree,
// which checks for victory before the level's shakeup scrambles the board, so every load is
// logged as an instant "solved" run.
test.fixme('loading a masks level does not log a solved run', async ({ page, request }) => {
  const { solvedMasks, rootFace } = generateUniquePuzzle(buildTopologyByPreset('ico_20'), { seed: 'tele' });
  const put = await request.put('/api/objects/levels/zz_masks_level', {
    data: {
      format: 'net3_level_v2', title: 'masks level',
      board: { id: 'zz_masks_board', kind: 'board', meshId: 'ico_20', source: { type: 'masks', solvedMasks: [...solvedMasks], rootFace } },
      shakeup: 'standard_full', theme: 'blueprint', diveAnim: 'dramatic_dive', endAnim: 'power_wave_spin', logger: 'campaign_full',
    },
  });
  expect(put.ok()).toBe(true);

  const outcomes = [];
  page.on('request', r => {
    if (r.method() === 'POST' && r.url().endsWith('/api/telemetry')) outcomes.push(JSON.parse(r.postData()).outcome);
  });
  await page.goto('/index.html?level=zz_masks_level');
  await waitForBoard(page, 20);
  await page.waitForTimeout(1500);
  await expect(page.locator('#victory-overlay')).toBeHidden();
  expect(outcomes).not.toContain('solved');
});
