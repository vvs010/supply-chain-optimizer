/* Optimization engine: expression language, data prep, LP builder, result parsing.
   Works in browser (window.OptEngine) and Node (module.exports). No eval / new Function. */
(function (root) {
  'use strict';

  // ---------- identifiers ----------
  function ident(name) {
    let s = String(name).trim().replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    if (!s) s = 'col';
    if (/^[0-9]/.test(s)) s = 'c_' + s;
    return s;
  }

  // ---------- tokenizer ----------
  function tokenize(src) {
    const t = []; let i = 0; const n = src.length;
    while (i < n) {
      const c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
        const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
        if (m) { t.push({ k: 'num', v: parseFloat(m[0]) }); i += m[0].length; continue; }
      }
      if (c === '"' || c === "'") {
        let j = i + 1, s = '';
        while (j < n && src[j] !== c) { if (src[j] === '\\') j++; s += src[j++]; }
        if (j >= n) throw new Error('Unclosed quote');
        t.push({ k: 'str', v: s }); i = j + 1; continue;
      }
      if (c === '`') { // `Column Name With Spaces`
        const j = src.indexOf('`', i + 1); if (j < 0) throw new Error('Unclosed backtick');
        t.push({ k: 'id', v: ident(src.slice(i + 1, j)) }); i = j + 1; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
        const w = m[0];
        if (w === 'and') t.push({ k: 'op', v: '&&' });
        else if (w === 'or') t.push({ k: 'op', v: '||' });
        else if (w === 'not') t.push({ k: 'op', v: '!' });
        else if (w === 'true' || w === 'false') t.push({ k: 'num', v: w === 'true' ? 1 : 0 });
        else if (w === 'Infinity' || w === 'inf') t.push({ k: 'num', v: Infinity });
        else t.push({ k: 'id', v: w });
        i += w.length; continue;
      }
      const two = src.slice(i, i + 3) === '===' || src.slice(i, i + 3) === '!==' ? src.slice(i, i + 3) : src.slice(i, i + 2);
      if (['===', '!==', '==', '!=', '<=', '>=', '&&', '||', '**'].includes(two)) {
        t.push({ k: 'op', v: two.length === 3 ? two.slice(0, 2) : two }); i += two.length; continue;
      }
      if ('+-*/%^<>!?:(),[]='.includes(c)) {
        t.push({ k: 'op', v: c === '=' ? '==' : c }); i++; continue;
      }
      throw new Error('Unexpected character "' + c + '"');
    }
    return t;
  }

  // ---------- Pratt parser ----------
  const BP = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, '^': 8, '**': 8 };
  function parse(src) {
    const s = String(src == null ? '' : src).trim();
    if (!s) return null;
    const t = tokenize(s); let p = 0;
    const peek = () => t[p], next = () => t[p++];
    const expect = v => { const x = next(); if (!x || x.v !== v) throw new Error('Expected "' + v + '"'); };
    function prefix() {
      const x = next(); if (!x) throw new Error('Unexpected end of expression');
      if (x.k === 'num' || x.k === 'str') return { t: 'lit', v: x.v };
      if (x.k === 'id') {
        if (peek() && peek().v === '(') {
          next(); const args = [];
          if (peek() && peek().v !== ')') { do { args.push(expr(0)); } while (peek() && peek().v === ',' && next()); }
          expect(')'); return { t: 'call', f: x.v, a: args };
        }
        return { t: 'id', v: x.v };
      }
      if (x.v === '(') { const e = expr(0); expect(')'); return e; }
      if (x.v === '-') return { t: 'neg', e: expr(7) };
      if (x.v === '+') return expr(7);
      if (x.v === '!') return { t: 'not', e: expr(7) };
      throw new Error('Unexpected "' + x.v + '"');
    }
    function expr(rbp) {
      let left = prefix();
      for (;;) {
        const x = peek(); if (!x || x.k !== 'op') break;
        if (x.v === '[') { next(); const k = expr(0); expect(']'); left = { t: 'idx', o: left, k }; continue; }
        if (x.v === '?') {
          if (rbp > 0) break;
          next(); const a = expr(0); expect(':'); const b = expr(0);
          left = { t: 'tern', c: left, a, b }; continue;
        }
        const bp = BP[x.v]; if (!bp || bp <= rbp) break;
        next();
        const right = expr(x.v === '^' || x.v === '**' ? bp - 1 : bp);
        left = { t: 'bin', op: x.v, l: left, r: right };
      }
      return left;
    }
    const e = expr(0);
    if (p < t.length) throw new Error('Unexpected "' + t[p].v + '"');
    return e;
  }

  // ---------- evaluator (broadcasts over arrays) ----------
  const isArr = Array.isArray;
  function bmap(a, b, f) {
    if (isArr(a) && isArr(b)) return a.map((x, i) => f(x, b[i]));
    if (isArr(a)) return a.map(x => f(x, b));
    if (isArr(b)) return b.map(y => f(a, y));
    return f(a, b);
  }
  function umap(a, f) { return isArr(a) ? a.map(f) : f(a); }
  const num = v => (typeof v === 'number' ? v : v == null || v === '' ? NaN : +v);
  const OPS = {
    '+': (a, b) => (typeof a === 'string' || typeof b === 'string' ? String(a) + String(b) : a + b),
    '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b,
    '^': (a, b) => Math.pow(a, b), '**': (a, b) => Math.pow(a, b),
    '==': (a, b) => (a == b ? 1 : 0), '!=': (a, b) => (a != b ? 1 : 0),
    '<': (a, b) => (a < b ? 1 : 0), '>': (a, b) => (a > b ? 1 : 0), '<=': (a, b) => (a <= b ? 1 : 0), '>=': (a, b) => (a >= b ? 1 : 0),
    '&&': (a, b) => (a && b ? 1 : 0), '||': (a, b) => (a || b ? 1 : 0),
  };
  const flat = a => (isArr(a) ? a : [a]).filter(v => typeof v === 'number' && !isNaN(v));
  const FN = {
    sum: a => flat(a).reduce((s, v) => s + v, 0),
    mean: a => { const f = flat(a); return f.length ? f.reduce((s, v) => s + v, 0) / f.length : 0; },
    avg: a => FN.mean(a),
    count: a => (a === undefined ? undefined : isArr(a) ? a.length : 1),
    min: (...a) => (a.length === 1 && isArr(a[0]) ? Math.min(...flat(a[0])) : a.length === 2 ? bmap(a[0], a[1], Math.min) : Math.min(...a)),
    max: (...a) => (a.length === 1 && isArr(a[0]) ? Math.max(...flat(a[0])) : a.length === 2 ? bmap(a[0], a[1], Math.max) : Math.max(...a)),
    abs: a => umap(a, Math.abs), sqrt: a => umap(a, Math.sqrt), log: a => umap(a, Math.log), exp: a => umap(a, Math.exp),
    round: (a, d) => umap(a, v => { const m = Math.pow(10, d || 0); return Math.round(v * m) / m; }),
    floor: a => umap(a, Math.floor), ceil: a => umap(a, Math.ceil),
    if: (c, a, b) => (isArr(c) ? c.map((x, i) => (x ? (isArr(a) ? a[i] : a) : isArr(b) ? b[i] : b)) : c ? a : b),
    coalesce: (a, b) => bmap(a, b, (x, y) => (x == null || (typeof x === 'number' && isNaN(x)) ? y : x)),
    contains: (a, b) => bmap(a, b, (x, y) => (String(x).toLowerCase().includes(String(y).toLowerCase()) ? 1 : 0)),
    in: (a, ...list) => umap(a, x => (list.some(y => y == x) ? 1 : 0)),
    lookup: (tbl, k, d) => umap(k, kk => (tbl && Object.prototype.hasOwnProperty.call(tbl, kk) ? tbl[kk] : d === undefined ? NaN : d)),
    num: a => umap(a, num), str: a => umap(a, String),
  };
  function ev(n, env) {
    switch (n.t) {
      case 'lit': return n.v;
      case 'id': {
        const v = env(n.v);
        if (v === undefined) throw new Error('Unknown name "' + n.v + '"');
        return v;
      }
      case 'neg': return umap(ev(n.e, env), x => -x);
      case 'not': return umap(ev(n.e, env), x => (x ? 0 : 1));
      case 'tern': { const c = ev(n.c, env); if (isArr(c)) return FN.if(c, ev(n.a, env), ev(n.b, env)); return c ? ev(n.a, env) : ev(n.b, env); }
      case 'bin': {
        if (n.op === '&&') { const l = ev(n.l, env); if (!isArr(l) && !l) return 0; return bmap(l, ev(n.r, env), OPS['&&']); }
        if (n.op === '||') { const l = ev(n.l, env); if (!isArr(l) && l) return 1; return bmap(l, ev(n.r, env), OPS['||']); }
        return bmap(ev(n.l, env), ev(n.r, env), OPS[n.op]);
      }
      case 'idx': {
        const o = ev(n.o, env), k = ev(n.k, env);
        if (o == null || typeof o !== 'object') throw new Error('Cannot look up [' + k + '] on a non-table value');
        if (isArr(o) && typeof k === 'number') return o[k];
        return umap(k, kk => (Object.prototype.hasOwnProperty.call(o, kk) ? o[kk] : NaN));
      }
      case 'call': {
        const f = FN[n.f]; if (!f) throw new Error('Unknown function "' + n.f + '()"');
        const args = n.a.map(a => ev(a, env));
        if (n.f === 'count' && args.length === 0) { const c = env('__n'); return c === undefined ? 1 : c; }
        return f(...args);
      }
    }
    throw new Error('Bad expression');
  }
  function compile(src, label) {
    let ast;
    try { ast = parse(src); } catch (e) { throw new Error((label ? label + ': ' : '') + e.message); }
    return env => {
      if (!ast) return undefined;
      try { return ev(ast, env); } catch (e) { throw new Error((label ? label + ': ' : '') + e.message); }
    };
  }

  // ---------- params ----------
  function parseParams(list) {
    const out = {};
    for (const p of list || []) {
      if (!p.name) continue;
      const v = String(p.value == null ? '' : p.value).trim();
      let val;
      if (/^[\[{]/.test(v)) { try { val = JSON.parse(v); } catch (e) { throw new Error('Assumption "' + p.name + '": not valid JSON (' + e.message + ')'); } }
      else if (v !== '' && !isNaN(+v)) val = +v;
      else val = v;
      out[ident(p.name)] = val;
    }
    return out;
  }

  // ---------- data store ----------
  // store = { cols:[{name,id,type,values}], n }
  function buildStore(header, rows) { const b = storeBuilder(header); for (const r of rows) b.add(r); return b.finish(); }
  function storeBuilder(header) {
    const ids = {}; const cols = header.map(h => { let id = ident(h), k = 2; while (ids[id]) id = ident(h) + '_' + k++; ids[id] = 1; return { name: h, id, values: [] }; });
    const intern = new Map(); let n = 0;
    return {
      add(r) { if (r.length === 1 && r[0] === '') return; for (let j = 0; j < cols.length; j++) cols[j].values.push(r[j] == null ? '' : r[j]); n++; },
      get n() { return n; },
      finish() { return finalize(cols, intern, n); },
    };
  }
  function finalize(cols, intern, n) {
    for (const c of cols) {
      let nums = 0, nonEmpty = 0;
      const v = c.values, lim = Math.min(v.length, 5000);
      for (let i = 0; i < lim; i++) { const x = v[i]; if (x === '' || x == null) continue; nonEmpty++; if (!isNaN(+x)) nums++; }
      c.type = nonEmpty && nums / nonEmpty > 0.98 ? 'number' : 'text';
      if (c.type === 'number') { for (let i = 0; i < v.length; i++) v[i] = v[i] === '' || v[i] == null ? NaN : +v[i]; }
      else { for (let i = 0; i < v.length; i++) { const x = v[i] == null ? '' : String(v[i]); let s = intern.get(x); if (s === undefined) { intern.set(x, x); s = x; } v[i] = s; } }
    }
    return { cols, n };
  }

  // ---------- prepare: filter, group, aggregate, derive ----------
  const AGG = {
    sum: v => { let s = 0; for (const x of v) if (!isNaN(x)) s += x; return s; },
    mean: v => { let s = 0, k = 0; for (const x of v) if (!isNaN(x)) { s += x; k++; } return k ? s / k : NaN; },
    min: v => { let m = Infinity; for (const x of v) if (x < m) m = x; return m; },
    max: v => { let m = -Infinity; for (const x of v) if (x > m) m = x; return m; },
    count: v => v.length,
    distinct: v => new Set(v).size,
    first: v => v[0],
  };
  function prepare(store, spec, params) {
    const colById = {}; for (const c of store.cols) colById[c.id] = c;
    let idx = [];
    const f = compile(spec.filter, 'Row filter');
    if (spec.filter && String(spec.filter).trim()) {
      let i = 0; const env = k => (colById[k] ? colById[k].values[i] : params[k]);
      for (i = 0; i < store.n; i++) if (f(env)) idx.push(i);
    } else idx = Array.from({ length: store.n }, (_, i) => i);

    const gb = (spec.groupBy || []).filter(Boolean);
    for (const g of gb) if (!colById[g]) throw new Error('Group-by column "' + g + '" not found');
    const aggs = (spec.aggs || []).filter(a => a.name && a.col);
    for (const a of aggs) { if (!colById[a.col] && a.fn !== 'count') throw new Error('Summary "' + a.name + '": column "' + a.col + '" not found'); if (!AGG[a.fn]) throw new Error('Summary "' + a.name + '": unknown function ' + a.fn); }

    let fields, rows;
    if (!gb.length && !aggs.length) {
      if (idx.length > 50000) throw new Error('That would make ' + idx.length.toLocaleString() + ' decision variables. Group the data (step 3a) to get a model of manageable size.');
      fields = store.cols.map(c => c.id);
      rows = idx.map(i => { const o = {}; for (const c of store.cols) o[c.id] = c.values[i]; return o; });
    } else {
      const groups = new Map();
      const gcols = gb.map(g => colById[g].values);
      for (const i of idx) {
        const key = gcols.map(v => v[i]).join('\u0001');
        let g = groups.get(key); if (!g) { g = []; groups.set(key, g); } g.push(i);
      }
      fields = gb.concat(aggs.map(a => ident(a.name)));
      rows = [];
      for (const g of groups.values()) {
        const o = {}; gb.forEach((c, j) => { o[c] = gcols[j][g[0]]; });
        for (const a of aggs) { const vals = a.fn === 'count' ? g : g.map(i => colById[a.col].values[i]); o[ident(a.name)] = AGG[a.fn](vals); }
        rows.push(o);
      }
      rows.sort((a, b) => { for (const c of gb) { if (a[c] < b[c]) return -1; if (a[c] > b[c]) return 1; } return 0; });
    }
    for (const d of spec.derived || []) {
      if (!d.name) continue;
      const id = ident(d.name), fn = compile(d.expr, 'Calculated field "' + d.name + '"');
      for (const r of rows) r[id] = fn(k => (k in r ? r[k] : params[k]));
      if (!fields.includes(id)) fields.push(id);
    }
    return { fields, rows, groupBy: gb, sourceRows: idx.length };
  }

  // ---------- model -> LP ----------
  function fmt(x) {
    if (!isFinite(x)) return x > 0 ? 'inf' : '-inf';
    let s = String(+x.toPrecision(12));
    return s;
  }
  function rowEnv(r, params) { return k => (k in r ? r[k] : params[k]); }
  function aggEnv(rows, params) {
    const cache = {};
    return k => {
      if (k === '__n' || k === 'n') return rows.length;
      if (cache[k]) return cache[k];
      if (rows.length && k in rows[0]) return (cache[k] = rows.map(r => r[k]));
      return params[k];
    };
  }
  function groupRows(rows, ids, by) {
    if (!by || !by.length) return [{ label: '', members: ids }];
    const m = new Map();
    for (const i of ids) { const key = by.map(b => rows[i][b]).join(' · '); if (!m.has(key)) m.set(key, []); m.get(key).push(i); }
    return [...m.entries()].map(([label, members]) => ({ label, members }));
  }
  function buildModel(table, params, model) {
    const rows = table.rows, N = rows.length;
    if (!N) throw new Error('The model table is empty. Check the row filter in step 3a.');
    const vt = model.varType || 'continuous';
    const lbF = compile(model.lb, 'Lower bound'), ubF = compile(model.ub, 'Upper bound');
    const lb = new Array(N), ub = new Array(N);
    for (let i = 0; i < N; i++) {
      const env = rowEnv(rows[i], params);
      let l = model.lb && String(model.lb).trim() ? num(lbF(env)) : 0;
      let u = model.ub && String(model.ub).trim() ? num(ubF(env)) : Infinity;
      if (vt === 'binary') { l = Math.max(0, isNaN(l) ? 0 : l); u = Math.min(1, isNaN(u) ? 1 : u); }
      if (isNaN(l)) throw new Error('Lower bound is not a number for row ' + (i + 1));
      if (isNaN(u)) throw new Error('Upper bound is not a number for row ' + (i + 1));
      if (l > u + 1e-9) throw new Error('Row ' + (i + 1) + ': lower bound ' + l + ' is above upper bound ' + u);
      lb[i] = l; ub[i] = u;
    }
    const objF = compile(model.objective, 'Objective');
    const obj = rows.map((r, i) => { const v = num(objF(rowEnv(r, params))); if (isNaN(v)) throw new Error('Objective coefficient is not a number for row ' + (i + 1) + ' (' + labelOf(table, r) + ')'); return v; });

    const cons = []; // {name, label, sense, rhs, terms:[[i,coef]], srcIdx}
    (model.constraints || []).forEach((c, ci) => {
      if (c.enabled === false) return;
      const tag = 'Constraint "' + (c.name || ci + 1) + '"';
      const fF = compile(c.filter, tag + ' filter'), cF = compile(c.coef, tag + ' coefficient'), rF = compile(c.rhs, tag + ' right-hand side');
      let ids = [];
      for (let i = 0; i < N; i++) if (!c.filter || !String(c.filter).trim() || fF(rowEnv(rows[i], params))) ids.push(i);
      const by = (c.forEach || []).filter(Boolean);
      for (const g of groupRows(rows, ids, by)) {
        const terms = [];
        for (const i of g.members) {
          const v = num(cF(rowEnv(rows[i], params)));
          if (isNaN(v)) throw new Error(tag + ': coefficient is not a number for ' + labelOf(table, rows[i]));
          if (v !== 0) terms.push([i, v]);
        }
        const rhs = num(rF(aggEnv(g.members.map(i => rows[i]), params)));
        if (isNaN(rhs)) throw new Error(tag + (g.label ? ' [' + g.label + ']' : '') + ': right-hand side is not a number');
        cons.push({ name: c.name || 'c' + (ci + 1), label: g.label, sense: c.sense || '<=', rhs, terms, src: ci });
      }
    });

    // LP text (CPLEX LP format)
    const L = [];
    L.push(model.sense === 'max' ? 'Maximize' : 'Minimize');
    L.push(' obj: ' + linear(obj.map((v, i) => [i, v])));
    L.push('Subject To');
    cons.forEach((c, k) => {
      const lhs = c.terms.length ? linear(c.terms) : '0 x1';
      const s = c.sense === '=' || c.sense === '==' ? '=' : c.sense;
      L.push(' r' + (k + 1) + ': ' + lhs + ' ' + s + ' ' + fmt(c.rhs));
    });
    L.push('Bounds');
    for (let i = 0; i < N; i++) {
      const l = lb[i], u = ub[i];
      if (l === -Infinity && u === Infinity) L.push(' x' + (i + 1) + ' free');
      else L.push(' ' + fmt(l) + ' <= x' + (i + 1) + ' <= ' + fmt(u));
    }
    if (vt === 'integer') L.push('General', wrap(rows.map((_, i) => 'x' + (i + 1))));
    if (vt === 'binary') L.push('Binary', wrap(rows.map((_, i) => 'x' + (i + 1))));
    L.push('End');
    return { lp: L.join('\n'), cons, obj, lb, ub, N, isMip: vt !== 'continuous', sense: model.sense };

    function linear(terms) {
      const parts = [];
      terms.forEach(([i, v], k) => {
        const sign = v < 0 ? '-' : '+';
        const a = Math.abs(v);
        parts.push((k === 0 ? (v < 0 ? '- ' : '') : sign + ' ') + fmt(a) + ' x' + (i + 1));
      });
      if (!parts.length) return '0 x1';
      return wrap(parts);
    }
    function wrap(parts) { const out = []; for (let i = 0; i < parts.length; i += 8) out.push(parts.slice(i, i + 8).join(' ')); return out.join('\n  '); }
  }
  function labelOf(table, r) {
    if (table.groupBy && table.groupBy.length) return table.groupBy.map(g => r[g]).join(' · ');
    return 'row';
  }

  function readSolution(built, sol) {
    const N = built.N;
    const x = new Array(N).fill(NaN), rc = new Array(N).fill(NaN);
    const ok = sol.Status === 'Optimal';
    for (let i = 0; ok && i < N; i++) { const c = sol.Columns && sol.Columns['x' + (i + 1)]; if (c) { x[i] = c.Primal; rc[i] = c.Dual == null ? NaN : c.Dual; } }
    const rows = (ok ? sol.Rows || [] : []).map((r, k) => {
      const c = built.cons[k];
      const lhs = r.Primal;
      const slack = c.sense === '<=' ? c.rhs - lhs : c.sense === '>=' ? lhs - c.rhs : Math.abs(lhs - c.rhs);
      const binding = Math.abs(slack) <= 1e-6 * Math.max(1, Math.abs(c.rhs));
      return { name: c.name, label: c.label, sense: c.sense, rhs: c.rhs, lhs, slack, binding, dual: r.Dual == null ? NaN : r.Dual, src: c.src };
    });
    return { status: sol.Status, objective: sol.ObjectiveValue, x, rc, rows };
  }

  // Fallback for browsers that refuse WebAssembly: javascript-lp-solver model + HiGHS-shaped result
  function solveWithJsLP(built, solver) {
    const m = { optimize: 'obj', opType: built.sense === 'max' ? 'max' : 'min', constraints: {}, variables: {}, ints: {}, options: { timeout: 8000, tolerance: 0.005 } };
    for (let i = 0; i < built.N; i++) {
      const v = { obj: built.obj[i] }; m.variables['x' + (i + 1)] = v;
      if (built.ub[i] !== Infinity) { m.constraints['ub' + i] = { max: built.ub[i] }; v['ub' + i] = 1; }
      if (built.lb[i] !== 0) { m.constraints['lb' + i] = { min: built.lb[i] }; v['lb' + i] = 1; }
      if (built.isMip) m.ints['x' + (i + 1)] = 1;
    }
    built.cons.forEach((c, k) => {
      const key = 'r' + (k + 1);
      m.constraints[key] = c.sense === '<=' ? { max: c.rhs } : c.sense === '>=' ? { min: c.rhs } : { equal: c.rhs };
      for (const [i, a] of c.terms) m.variables['x' + (i + 1)][key] = (m.variables['x' + (i + 1)][key] || 0) + a;
    });
    const r = solver.Solve(m);
    const ok = !!r.feasible;
    const Columns = {};
    for (let i = 0; i < built.N; i++) Columns['x' + (i + 1)] = { Primal: r['x' + (i + 1)] || 0, Dual: NaN };
    const Rows = built.cons.map(c => ({ Primal: c.terms.reduce((s, [i, a]) => s + a * Columns['x' + (i + 1)].Primal, 0), Dual: NaN }));
    let obj = 0; for (let i = 0; i < built.N; i++) obj += built.obj[i] * Columns['x' + (i + 1)].Primal;
    return { Status: ok ? (r.bounded === false ? 'Unbounded' : 'Optimal') : 'Infeasible', ObjectiveValue: obj, Columns, Rows };
  }

  const api = { ident, parse, compile, parseParams, buildStore, storeBuilder, prepare, buildModel, readSolution, labelOf, solveWithJsLP, FN };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.OptEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
