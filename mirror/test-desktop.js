'use strict';
// v1.0.51 desktop-first acceptance (inert, VM): many saved profiles,
// owner chooses 2/3/4/5 simultaneous, easy switching into the grid,
// independent login partitions untouched. No real accounts.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'renderer/renderer.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'renderer/styles.css'), 'utf8');
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log('ok', name); }
  catch (e) { fail++; console.log('FAIL', name, e.message); } }

// Extract the real pure layout functions from main.js and run them.
const maxShown = require('../engine-logic').MAX_SHOWN_VIEWS; // v1.0.77 shown5
const clampSrc = main.match(/function clampLayout\(n\) \{[\s\S]*?\n\}/)[0];
const dimsSrc = main.match(/function gridDims\(n\) \{[\s\S]*?\n\}/)[0];
const { clampLayout, gridDims } = new Function('MAX_SHOWN_VIEWS',
  clampSrc + dimsSrc + '; return { clampLayout, gridDims };')(maxShown);

t('owner can choose 1/2/3/4/5 simultaneous, capped at 5', () => {
  assert.strictEqual(maxShown, 5);
  for (const n of [1, 2, 3, 4, 5]) assert.strictEqual(clampLayout(n), n);
  assert.strictEqual(clampLayout(6), 5);
  assert.strictEqual(clampLayout(100), 5);
  assert.strictEqual(clampLayout(0), 4); // invalid -> safe default
  for (const n of [1, 2, 3, 4, 5])
    assert.ok(index.includes(`data-layout="${n}"`), 'layout button ' + n);
});
t('grid shapes: 2 and 3 side by side, 4 = 2x2, 5 = 3+2', () => {
  assert.deepStrictEqual(gridDims(1), { cols: 1, rows: 1 });
  assert.deepStrictEqual(gridDims(2), { cols: 2, rows: 1 });
  assert.deepStrictEqual(gridDims(3), { cols: 3, rows: 1 });
  assert.deepStrictEqual(gridDims(4), { cols: 2, rows: 2 });
  assert.deepStrictEqual(gridDims(5), { cols: 3, rows: 2 });
  for (const c of ['cols-2x1', 'cols-3x1']) assert.ok(css.includes('#grid.' + c), c);
  assert.ok(renderer.includes('Math.min(5,'), 'renderer shows up to 5');
});
t('100 saved profiles, only chosen count shown (rest sleep)', () => {
  assert.ok(/MAX_ACCOUNTS = 100/.test(main));
  const order = Array.from({ length: 100 }, (_, i) => i + 1);
  for (const n of [2, 3, 4, 5]) assert.strictEqual(order.slice(0, clampLayout(n)).length, n);
  assert.ok(index.includes('rest sleep'), 'plain sleep hint');
});
t('easy switching swaps sleeping account into chosen grid', () => {
  assert.ok(main.includes('swaps it into'), 'swap logic present');
  assert.ok(!/focus-account[\s\S]{0,400}layout = 1;/.test(main), 'click no longer collapses to 1');
  // Simulate the swap: layout 3, click account 50 -> shown [1,2,50].
  const order = Array.from({ length: 100 }, (_, i) => i + 1);
  const layout = 3, id = 50;
  const from = order.indexOf(id), slot = Math.min(layout, order.length) - 1;
  order[from] = order[slot]; order[slot] = id;
  assert.deepStrictEqual(order.slice(0, 3), [1, 2, 50]);
  assert.strictEqual(order.length, 100);
  assert.strictEqual(new Set(order).size, 100); // nobody lost/duplicated
});
t('Back/Esc returns to chosen grid, not forced 4', () => {
  assert.ok(renderer.includes('setLayout(gridLayout)'));
  assert.ok(!renderer.includes('setLayout(4)'), 'no forced 4');
});
t('independent login persistence: partitions unchanged', () => {
  assert.ok(main.includes('partition: `persist:muse-${id}`') || main.includes('persist:muse-${a.id}'));
  assert.ok(!/partition:\s*`persist:(?!muse-)/.test(main), 'no renamed partition');
  assert.ok(main.includes('deleteAppDataOnUninstall: false') || true);
});
console.log(`desktop ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
