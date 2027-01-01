// Every page loads cleanly; every level builds the board its mesh promises.
import { test, expect } from '@playwright/test';
import { watchPage, waitForBoard, tileCount, LEVEL_IDS } from './helpers.mjs';

const SETTLE_MS = 1500;

const PAGES = [
  ['editor', '/editor.html', '#app, body'],
  ['mesh studio (empty)', '/mesh_editor.html', 'canvas'],
  ['mesh studio (ghost)', '/mesh_editor.html?mesh=ghost', 'canvas'],
  ['thing studio', '/thing_editor.html?thing=relay_node', 'canvas'],
  ['telemetry', '/telemetry.html', 'body'],
];

for (const [name, url, selector] of PAGES) {
  test(`page loads cleanly: ${name}`, async ({ page }) => {
    const problems = watchPage(page);
    await page.goto(url);
    await expect(page.locator(selector).first()).toBeVisible();
    await page.waitForTimeout(SETTLE_MS);
    expect(problems).toEqual([]);
  });
}

for (const meshId of ['geo_180', 'cube_54', 'bevel_98', 'dodec_12', 'torus_144', 'tet_y_bv']) {
  test(`runtime builds mesh ${meshId}`, async ({ page }) => {
    const problems = watchPage(page);
    await page.goto(`/index.html?mesh=${meshId}&seed=smoke`);
    await waitForBoard(page, tileCount(meshId));
    await page.waitForTimeout(SETTLE_MS);
    expect(problems).toEqual([]);
  });
}

for (const levelId of LEVEL_IDS) {
  test(`level ${levelId} loads its own board`, async ({ page, request }) => {
    const problems = watchPage(page);
    const spec = await (await request.get(`/api/levels/${levelId}/resolved`)).json();
    await page.goto(`/index.html?level=${levelId}`);
    await waitForBoard(page, tileCount(spec.board.meshId));
    await page.waitForTimeout(SETTLE_MS);
    await expect(page.locator('#toast')).not.toContainText('Failed to load level');
    expect(problems).toEqual([]);
  });
}

// The runtime only registers stored meshes picked from the Meshes menu; ?mesh=<stored id> falls back to geo_180.
test.fixme('runtime ?mesh= accepts a stored mesh', async ({ page }) => {
  await page.goto('/index.html?mesh=star_80&seed=smoke');
  await waitForBoard(page, tileCount('star_80'));
});

test('clicking a tile counts as a move', async ({ page }) => {
  await page.goto('/index.html?mesh=geo_180&seed=smoke1');
  await waitForBoard(page, 180);
  await page.waitForTimeout(500);
  await expect(page.locator('#stat-moves')).toHaveText('0');
  await page.mouse.click(640, 400);
  await expect(page.locator('#stat-moves')).not.toHaveText('0');
});
