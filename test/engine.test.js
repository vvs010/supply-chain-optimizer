// Runs the three DataCo templates on the bundled sample and checks the solver finds an optimum.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Papa = require('papaparse');
const E = require('../engine.js');
const TEMPLATES = require('../templates.js');

const csv = fs.readFileSync(path.join(__dirname, '..', 'sample.csv'), 'utf8');
const parsed = Papa.parse(csv, { skipEmptyLines: true });
const store = E.buildStore(parsed.data.shift(), parsed.data);

test('formula language', () => {
  const env = k => ({ a: [1, 2, 3], b: [4, 5, 6], t: { x: 2 } })[k];
  assert.strictEqual(E.compile('sum(a * b)')(env), 32);
  assert.strictEqual(E.compile('t["x"] ^ 3')(env), 8);
  assert.strictEqual(E.compile('1 < 2 and not 0 ? 5 : 6')(env), 5);
  assert.deepStrictEqual(E.compile('if(a > 1, a, 0)')(env), [0, 2, 3]);
  assert.strictEqual(E.compile('-2^2')(env), -4);
  assert.throws(() => E.compile('nope + 1')(env), /Unknown name/);
});

test('sample loads', () => {
  assert.strictEqual(store.n, 12000);
  assert.ok(store.cols.some(c => c.id === 'Shipping_Mode'));
});

for (const t of TEMPLATES) {
  test('template solves: ' + t.title, async () => {
    const highs = await require('highs')();
    const params = E.parseParams(t.params);
    const table = E.prepare(store, t.prep, params);
    const built = E.buildModel(table, params, t.model);
    const res = E.readSolution(built, highs.solve(built.lp, {}));
    assert.strictEqual(res.status, 'Optimal');
    assert.ok(Number.isFinite(res.objective));
    for (const r of res.rows) {
      const tol = 1e-6 * Math.max(1, Math.abs(r.rhs));
      if (r.sense === '<=') assert.ok(r.lhs <= r.rhs + tol, r.name + ' ' + r.label);
      if (r.sense === '>=') assert.ok(r.lhs >= r.rhs - tol, r.name + ' ' + r.label);
    }
  });
}
