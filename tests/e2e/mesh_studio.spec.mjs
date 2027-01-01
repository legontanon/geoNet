// Mesh Studio: undo/redo history and NamedSet renewal after topology edits.
import { test, expect } from '@playwright/test';
import { watchPage } from './helpers.mjs';

test.beforeEach(async ({ page }) => {
  await page.goto('/mesh_editor.html?mesh=geo_180');
  await page.waitForFunction(() => window.meshStudio && window.meshStudio.getNamedSets().all.length === 92);
});

const state = page => page.evaluate(() => {
  const ns = window.meshStudio.getNamedSets();
  return {
    V: ns.all.length,
    ring: ns.ring ? ns.ring.length : null,
    canUndo: !document.getElementById('btn-ms-undo').disabled,
    canRedo: !document.getElementById('btn-ms-redo').disabled,
  };
});
const ms = (page, fn, ...args) => page.evaluate(([f, a]) => window.meshStudio[f](...a), [fn, args]);

test('undo and redo walk the edit history', async ({ page }) => {
  const problems = watchPage(page);
  expect(await state(page)).toEqual({ V: 92, ring: null, canUndo: false, canRedo: false });

  await ms(page, 'addNamedSet', 'ring', [0, 1, 2, 3, 4, 5]);
  await ms(page, 'deleteNodes', [0, 1]);
  await expect.poll(() => state(page)).toEqual({ V: 90, ring: 4, canUndo: true, canRedo: false });

  await ms(page, 'undo');
  expect(await state(page)).toEqual({ V: 92, ring: 6, canUndo: true, canRedo: true });
  await ms(page, 'undo');
  expect(await state(page)).toEqual({ V: 92, ring: null, canUndo: false, canRedo: true });
  await ms(page, 'undo');
  expect((await state(page)).ring).toBeNull();

  await ms(page, 'redo');
  expect((await state(page)).ring).toBe(6);
  await ms(page, 'redo');
  expect(await state(page)).toEqual({ V: 90, ring: 4, canUndo: true, canRedo: false });

  await ms(page, 'undo');
  await ms(page, 'deleteNamedSet', 'ring');
  expect(await state(page)).toEqual({ V: 92, ring: null, canUndo: true, canRedo: false });

  await page.mouse.click(1200, 700);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await state(page)).ring).toBe(6);
  await page.keyboard.press('Control+Shift+Z');
  await expect.poll(async () => (await state(page)).ring).toBeNull();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await state(page)).ring).toBeNull();
  expect(problems).toEqual([]);
});

test('NamedSets are renewed after splits, extrusion and weld', async ({ page }) => {
  const problems = watchPage(page);
  const r = await page.evaluate(async () => {
    const ms = window.meshStudio;
    const { buildTopologyByPreset } = await import('/js/topology.js');
    const t = buildTopologyByPreset('geo_180');
    const ring = new Set([0]);
    for (const { faceId } of t.vertexFaces[0]) for (const v of t.faces[faceId]) ring.add(v);
    const S = [...ring];
    const [n1, n2] = t.faces[t.vertexFaces[0][0].faceId].filter(v => v !== 0);
    const outside = t.faces.map(f => f.filter(v => !ring.has(v))).find(o => o.length >= 2);
    let w = -1;
    for (const f of t.faces) {
      if (!f.includes(n1)) continue;
      const o = f.filter(v => !ring.has(v));
      if (o.length === 1 && f.filter(v => ring.has(v)).length === 2) { w = o[0]; break; }
    }
    const V = () => ms.getNamedSets().all.length;
    const cap = () => new Set(ms.getNamedSets().cap);
    const newest = () => cap().has(V() - 1);
    const out = { capSize: S.length };

    ms.addNamedSet('cap', S);
    ms.splitLink(2, [0, n1]); out.inner = newest();
    ms.splitLink(2, [n1, n2]); out.boundary = newest();
    ms.splitLink(2, [outside[0], outside[1]]); out.outside = newest();
    const before = cap();
    ms.splitLink(2, [n1, w]);
    const after = cap();
    out.leaving = after.has(V() - 1);
    out.leavingKeepsOld = [...before].every(v => after.has(v)) && !after.has(w);

    for (let i = 0; i < 4; i++) ms.undo();
    out.afterUndo = { V: V(), cap: cap().size };
    const v0 = V();
    out.extrudeOk = ms.extrudeTriangularized(S, { segments: 1, twistAngle: 0, distance: 0.2 }).ok;
    const c = cap();
    out.extrudedAllInCap = V() > v0 && Array.from({ length: V() - v0 }, (_, i) => v0 + i).every(v => c.has(v));
    ms.weldDuplicateNodes();
    out.weldKeepsSetValid = ms.getNamedSets().cap.every(v => v < V());
    return out;
  });
  expect(r).toEqual({
    capSize: 6, // vertex 0 is a 5-valent icosahedron corner
    inner: true, boundary: true, outside: false, leaving: true, leavingKeepsOld: true,
    afterUndo: { V: 92, cap: 6 },
    extrudeOk: true, extrudedAllInCap: true, weldKeepsSetValid: true,
  });
  expect(problems).toEqual([]);
});
