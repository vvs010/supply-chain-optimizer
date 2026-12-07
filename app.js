(() => {
  const E = window.OptEngine;
  const TPL = window.OPT_TEMPLATES;
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = o => JSON.parse(JSON.stringify(o));
  const BLANK = {
    id: 'blank',
    title: 'Blank model',
    blurb: 'Start empty and build any LP or integer model on your own data.',
    prep: { filter: '', groupBy: [], aggs: [], derived: [] },
    params: [],
    model: { sense: 'max', varType: 'continuous', varLabel: 'Decision', objective: '', lb: '0', ub: '', constraints: [] },
    compare: ''
  };
  const ALL = TPL.concat([BLANK]);

  let store = null, dataName = '', dataVer = 0, state = null, tplId = '', table = null, tableKey = '', built = null, last = null;
  let solver = null, solverKind = '', lastFocus = null, activeResTab = 'plan';

  // ---------- Responsive Table Labels ----------
  new MutationObserver(() => {
    for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
      let i = 0, p = c;
      while ((p = p.previousElementSibling)) i += p.colSpan;
      c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || '';
    }
  }).observe(document, { childList: true, subtree: true });

  // ---------- Theme Toggle ----------
  const root = document.documentElement;
  const savedTheme = localStorage.getItem('scopt-theme');
  if (savedTheme) root.dataset.theme = savedTheme;

  function updateThemeBtn() {
    const dark = root.dataset.theme === 'dark' || (!root.dataset.theme && window.matchMedia('(prefers-color-scheme: dark)').matches);
    $('themeToggle').textContent = dark ? '☀ Light' : '☾ Dark';
  }
  updateThemeBtn();

  $('themeToggle').addEventListener('click', () => {
    const isDark = root.dataset.theme === 'dark' || (!root.dataset.theme && window.matchMedia('(prefers-color-scheme: dark)').matches);
    root.dataset.theme = isDark ? 'light' : 'dark';
    localStorage.setItem('scopt-theme', root.dataset.theme);
    updateThemeBtn();
  });

  // ---------- Pudding.cool Scrollytelling & Chapter Scroll-Spy ----------
  const beatCaptions = {
    '1': ['Live Visual Stage · Chapter 01', 'Auditing your CSV cargo: checking missing values and row counts before modelling.'],
    '2': ['Live Visual Stage · Chapter 01b', 'Click any yellow column token on the left to drop it straight into your formulas.'],
    '3': ['Live Visual Stage · Chapter 02', 'Filtering out cancelled orders to isolate true delivery delays and profit margins.'],
    '4': ['Live Visual Stage · Chapter 02b', 'Comparing shipping tiers: spot which mode drives the highest late-delivery risk.']
  };

  const steps = [...document.querySelectorAll('.scrolly-step')];
  const beatObs = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (e.isIntersecting) {
        steps.forEach(s => s.classList.toggle('is-current', s === e.target));
        const b = e.target.dataset.beat;
        if (beatCaptions[b]) {
          $('scrollyChapterTag').textContent = beatCaptions[b][0];
          $('scrollyCaption').textContent = beatCaptions[b][1];
        }
      }
    }
  }, { rootMargin: '-25% 0px -45% 0px' });
  steps.forEach(s => beatObs.observe(s));

  const navLinks = [...document.querySelectorAll('.nav a')];
  const sections = navLinks.map(a => document.querySelector(a.getAttribute('href'))).filter(Boolean);
  const navObs = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (e.isIntersecting) {
        navLinks.forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + e.target.id));
      }
    }
  }, { rootMargin: '-20% 0px -65% 0px' });
  sections.forEach(s => navObs.observe(s));

  // ---------- Results Tabs ----------
  function setResTab(tab) {
    activeResTab = tab;
    document.querySelectorAll('[data-rtab]').forEach(b => b.setAttribute('aria-selected', b.dataset.rtab === tab));
    $('rPlan').hidden = tab !== 'plan';
    $('rCons').hidden = tab !== 'cons';
    $('rVars').hidden = tab !== 'vars';
  }
  document.querySelectorAll('[data-rtab]').forEach(b => b.addEventListener('click', () => setResTab(b.dataset.rtab)));

  // ---------- Number Formatting ----------
  const nf = (v, d) => {
    if (v == null || isNaN(v)) return '—';
    if (!isFinite(v)) return v > 0 ? '∞' : '−∞';
    const a = Math.abs(v);
    const dd = d != null ? d : a >= 1000 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3;
    return v.toLocaleString(undefined, { maximumFractionDigits: dd, minimumFractionDigits: 0 }).replace('-', '−');
  };
  const big = v => {
    if (v == null || isNaN(v)) return '—';
    const a = Math.abs(v);
    if (a >= 1e9) return nf(v / 1e9, 2) + 'B';
    if (a >= 1e6) return nf(v / 1e6, 2) + 'M';
    if (a >= 1e4) return nf(v / 1e3, 1) + 'k';
    return nf(v);
  };

  // ---------- Solver Initialization ----------
  async function loadSolver() {
    try {
      if (typeof Module !== 'function') throw new Error('HiGHS script missing');
      const h = await Module({ locateFile: f => 'https://cdn.jsdelivr.net/npm/highs@1.16.0/build/' + f });
      h.solve('Maximize\n obj: x1\nSubject To\n c1: x1 <= 1\nEnd', {});
      solver = lp => h.solve(lp, { time_limit: 60, mip_rel_gap: 1e-4 });
      solverKind = 'HiGHS (WebAssembly)';
    } catch (e) {
      await new Promise((ok, no) => {
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/javascript-lp-solver@0.4.24/prod/solver.js';
        s.onload = ok;
        s.onerror = no;
        document.body.appendChild(s);
      }).catch(() => {});
      if (window.solver && window.solver.Solve) {
        const js = window.solver;
        solver = (lp, b) => E.solveWithJsLP(b, js);
        solverKind = 'javascript-lp-solver (backup: WebAssembly blocked; integer models stop after 8 s)';
      } else {
        solverKind = 'none';
      }
    }
    $('solverNote').textContent = 'Solver: ' + solverKind + '. Assumptions are labelled inputs, so results are scenarios, not actual savings.';
  }

  // ---------- Data Loading ----------
  function setInfo(html) { $('dataInfo').innerHTML = html; }
  function progress(f) {
    const b = $('pbar');
    b.hidden = f == null;
    if (f != null) b.firstElementChild.style.width = Math.round(f * 100) + '%';
  }
  async function detectEncoding(file) {
    try {
      const buf = await file.slice(0, 2 << 20).arrayBuffer();
      new TextDecoder('utf-8', { fatal: true }).decode(buf, { stream: true });
      return 'UTF-8';
    } catch (e) {
      return 'ISO-8859-1';
    }
  }
  function parseInto(src, opts) {
    return new Promise((resolve, reject) => {
      let b = null;
      const total = opts.size || 0;
      Papa.parse(src, Object.assign({
        skipEmptyLines: true,
        chunkSize: 4 << 20,
        chunk(res) {
          const rows = res.data;
          if (!b) b = E.storeBuilder(rows.shift());
          for (const r of rows) b.add(r);
          if (total) progress(Math.min(1, res.meta.cursor / total));
          setInfo('Reading… ' + b.n.toLocaleString() + ' rows');
        },
        complete() {
          if (!b) return reject(new Error('The file is empty.'));
          resolve(b.finish());
        },
        error(e) { reject(e); }
      }, opts.papa || {}));
    });
  }
  async function loadFile(file) {
    if (!file) return;
    progress(0);
    setInfo('Reading ' + esc(file.name) + '…');
    try {
      const encoding = await detectEncoding(file);
      const s = await parseInto(file, { size: file.size, papa: { encoding } });
      useStore(s, file.name + (encoding !== 'UTF-8' ? ' (Latin-1 text)' : ''));
    } catch (e) {
      progress(null);
      setInfo('<span style="color:var(--bad)">Could not read that file: ' + esc(e.message || e) + '</span>');
    }
  }
  async function loadSample() {
    try {
      const r = await fetch('sample.csv');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const txt = await r.text();
      const s = await parseInto(txt, {});
      useStore(s, 'Sample: 12,000 random rows of the DataCo dataset', true);
    } catch (e) {
      setInfo('Upload a CSV to begin. (The sample could not load: ' + esc(e.message) + ')');
    }
  }
  function useStore(s, name, isSample) {
    store = s;
    dataName = name;
    dataVer++;
    tableKey = '';
    progress(null);
    setInfo('<b>' + esc(name) + '</b><br><span class="mute">' + s.n.toLocaleString() + ' rows · ' + s.cols.length + ' columns' + (isSample ? ' · upload the full 180k-row file for real figures' : '') + '</span>');
    dq = null;
    $('colList').innerHTML = '<p class="small mute" style="padding:12px">Profiling columns…</p>';
    setTimeout(() => { dq = profile(s); renderDQ(); setupExplore(); }, 30);
    renderPrep();
    schedule(0);
  }

  // ---------- State & Templates ----------
  function applyTemplate(id) {
    const t = ALL.find(x => x.id === id) || ALL[0];
    tplId = t.id;
    state = { prep: clone(t.prep), params: clone(t.params), model: clone(t.model), compare: t.compare || '' };
    tableKey = '';
    renderAll();
    schedule(0);
  }
  function renderTemplates() {
    $('tpls').innerHTML = ALL.map(t => '<button class="tpl" data-tpl="' + t.id + '" aria-pressed="' + (t.id === tplId) + '"><b>' + esc(t.title) + '</b><span>' + esc(t.blurb) + '</span></button>').join('');
  }
  function setPath(path, val) {
    const ks = path.split('.');
    let o = state;
    for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]];
    o[ks[ks.length - 1]] = val;
  }
  function getPath(path) {
    return path.split('.').reduce((o, k) => (o == null ? o : o[k]), state);
  }
  function bindInputs(rootEl) {
    rootEl.querySelectorAll('[data-k]').forEach(el => {
      const v = getPath(el.dataset.k);
      if (el.type === 'checkbox') el.checked = v !== false;
      else el.value = v == null ? '' : v;
    });
  }

  const colOpts = (sel, numericOnly) => (store ? store.cols : [])
    .filter(c => !numericOnly || c.type === 'number')
    .map(c => '<option value="' + esc(c.id) + '"' + (c.id === sel ? ' selected' : '') + '>' + esc(c.id) + '</option>')
    .join('');

  function chipList(items, rmAct, extra, addAttr, options) {
    return items.map((g, i) => '<span class="chip">' + esc(g) + '<button aria-label="Remove ' + esc(g) + '" data-act="' + rmAct + '" data-i="' + i + '"' + extra + '>×</button></span>').join('') +
      '<select aria-label="Add" ' + addAttr + '><option value="">+ add…</option>' + options + '</select>';
  }

  function renderPrep() {
    if (!state) return;
    const p = state.prep;
    $('gbChips').innerHTML = chipList(p.groupBy, 'rm-gb', '', 'data-add="gb"', (store ? store.cols : []).filter(c => !p.groupBy.includes(c.id)).map(c => '<option value="' + esc(c.id) + '">' + esc(c.id) + '</option>').join(''));
    $('aggs').innerHTML = p.aggs.map((a, i) => '<div class="r-agg"><input aria-label="Summary name" data-k="prep.aggs.' + i + '.name" placeholder="name"><select aria-label="Function" data-k="prep.aggs.' + i + '.fn">' + ['sum', 'mean', 'min', 'max', 'count', 'distinct', 'first'].map(f => '<option>' + f + '</option>').join('') + '</select><select aria-label="Column" data-k="prep.aggs.' + i + '.col">' + (store && !store.cols.some(c => c.id === a.col) ? '<option value="' + esc(a.col) + '">' + esc(a.col) + ' (missing)</option>' : '') + colOpts(a.col) + '</select><button class="x" aria-label="Remove summary" data-act="rm-agg" data-i="' + i + '">×</button></div>').join('') || '<p class="hint">No summaries: each raw row becomes a variable.</p>';
    $('ders').innerHTML = p.derived.map((d, i) => '<div class="r-der"><input aria-label="Field name" data-k="prep.derived.' + i + '.name" placeholder="name"><input aria-label="Formula" class="ex" data-k="prep.derived.' + i + '.expr" placeholder="profit / units" spellcheck="false"><button class="x" aria-label="Remove field" data-act="rm-der" data-i="' + i + '">×</button></div>').join('');
    bindInputs($('builder'));
  }

  function renderParams() {
    $('pars').innerHTML = state.params.map((p, i) => '<div class="r-par"><input aria-label="Assumption name" data-k="params.' + i + '.name" placeholder="name"><input aria-label="Value" class="ex" data-k="params.' + i + '.value" placeholder="10" spellcheck="false"><input aria-label="What it means" data-k="params.' + i + '.note" placeholder="what it means, units, source"><button class="x" aria-label="Remove assumption" data-act="rm-par" data-i="' + i + '">×</button></div>').join('') || '<p class="hint">None yet.</p>';
    bindInputs($('pars'));
  }

  function groupFields() {
    if (!table) return state.prep.groupBy.slice();
    return table.fields.filter(f => table.rows.length && typeof table.rows[0][f] === 'string');
  }

  function renderCons() {
    const gf = groupFields();
    $('cons').innerHTML = state.model.constraints.map((c, i) => '<div class="con-card" style="' + (c.enabled === false ? 'opacity:.55' : '') + '">' +
      '<div style="display:flex;gap:8px;align-items:center"><input type="checkbox" aria-label="Use this constraint" data-k="model.constraints.' + i + '.enabled" style="width:20px;min-height:20px;flex:none"><input aria-label="Constraint name" data-k="model.constraints.' + i + '.name" placeholder="Constraint name" style="font-weight:600"><button class="x" aria-label="Duplicate" title="Duplicate" data-act="dup-con" data-i="' + i + '" style="font-size:16px">⧉</button><button class="x" aria-label="Remove constraint" data-act="rm-con" data-i="' + i + '">×</button></div>' +
      '<span class="lbl">For each</span><div class="chips">' + chipList(c.forEach || [], 'rm-fe', ' data-c="' + i + '"', 'data-add="fe" data-c="' + i + '"', gf.filter(f => !(c.forEach || []).includes(f)).map(f => '<option>' + esc(f) + '</option>').join('')) + (c.forEach && c.forEach.length ? '' : '<span class="tiny mute">one constraint over all rows</span>') + '</div>' +
      '<div class="cgrid">' +
      '<div><label class="lbl">Only rows where</label><input class="ex" data-k="model.constraints.' + i + '.filter" placeholder="all rows" spellcheck="false"></div>' +
      '<div><label class="lbl">Coefficient × x</label><input class="ex" data-k="model.constraints.' + i + '.coef" placeholder="1" spellcheck="false"></div>' +
      '<div><label class="lbl">Sign</label><select data-k="model.constraints.' + i + '.sense"><option value="<=">≤</option><option value=">=">≥</option><option value="=">=</option></select></div>' +
      '<div><label class="lbl">Right-hand side</label><input class="ex" data-k="model.constraints.' + i + '.rhs" placeholder="sum(units)" spellcheck="false"></div></div></div>').join('') || '<p class="hint">No constraints. Bounds alone still apply.</p>';
    bindInputs($('cons'));
  }

  function renderFieldChips() {
    const f = table ? table.fields : [];
    const ps = state.params.filter(p => p.name).map(p => E.ident(p.name));
    $('fieldChips').innerHTML = f.map(x => '<button class="chip" style="cursor:pointer;padding-right:10px" data-ins="' + esc(x) + '">' + esc(x) + '</button>').join('') +
      ps.map(x => '<button class="chip" style="cursor:pointer;padding-right:10px;border-style:dashed;border-color:var(--cob)" data-ins="' + esc(x) + '" title="Assumption">' + esc(x) + '</button>').join('') ||
      '<span class="tiny mute">Fields appear once the table is built.</span>';
  }

  function renderAll() {
    renderTemplates();
    renderPrep();
    renderParams();
    renderCons();
    bindInputs($('builder'));
    renderFieldChips();
  }

  // ---------- Solver Execution Pipeline ----------
  let timer = 0, exT = 0;
  function schedule(ms) {
    clearTimeout(timer);
    setPill('busy', 'Working…');
    timer = setTimeout(run, ms == null ? 450 : ms);
    save();
  }
  function setPill(s, t) {
    $('pill').dataset.s = s;
    $('pillTxt').textContent = t;
    $('dockTxt').textContent = t;
  }

  function run() {
    if (!state) return;
    if (!store) { setPill('busy', 'Waiting for data'); return; }
    const msg = $('rMsg');
    msg.innerHTML = '';
    let params;
    try {
      params = E.parseParams(state.params);
      const key = dataVer + '|' + JSON.stringify(state.prep) + '|' + JSON.stringify(params);
      if (key !== tableKey) {
        const before = table ? table.fields.join() : '';
        table = E.prepare(store, state.prep, params);
        tableKey = key;
        renderPreview();
        if (table.fields.join() !== before) { renderCons(); renderFieldChips(); }
      }
    } catch (e) {
      return fail(e.message, 'Model table');
    }

    renderFormulation();
    if (!String(state.model.objective || '').trim()) {
      return fail('Write an objective in step 3c: the amount each row adds per unit of x (for example its profit or cost).', 'Objective');
    }
    try {
      built = E.buildModel(table, params, state.model);
    } catch (e) {
      return fail(e.message, 'Model');
    }

    $('lpTxt').textContent = built.lp.length > 200000 ? built.lp.slice(0, 200000) + '\n… (shortened for display; Copy gives all of it)' : built.lp;
    if (!solver) { setPill('busy', 'Solver loading…'); setTimeout(run, 500); return; }

    const t0 = performance.now();
    let sol;
    try {
      sol = solver(built.lp, built);
    } catch (e) {
      return fail('The solver stopped: ' + (e.message || e) + '. Check for very large or invalid numbers.', 'Solver');
    }
    const ms = performance.now() - t0;
    last = { res: E.readSolution(built, sol), ms, params };
    renderResults();
    if (last.res.status !== 'Optimal') diagnose(params);
  }

  function fail(text, where) {
    setPill('bad', where + ' needs attention');
    $('rStatus').textContent = where + ' · not solved';
    $('rObj').textContent = '—';
    $('rObjLbl').textContent = '';
    $('rMsg').innerHTML = '<div class="err">' + esc(text) + '</div>';
    $('rPlan').innerHTML = $('rCons').innerHTML = $('rVars').innerHTML = '';
    ['kN', 'kC', 'kB', 'kT'].forEach(k => $(k).textContent = '—');
    last = null;
    renderRec();
  }

  function renderPreview() {
    const rows = table.rows.slice(0, 40), f = table.fields;
    $('tblMeta').textContent = table.rows.length.toLocaleString() + ' rows → ' + table.rows.length.toLocaleString() + ' variables';
    $('prev').innerHTML = '<table><thead><tr>' + f.map(x => '<th class="' + (typeof (rows[0] || {})[x] === 'number' ? 'n' : '') + '">' + esc(x) + '</th>').join('') + '</tr></thead><tbody>' + rows.map(r => '<tr>' + f.map(x => typeof r[x] === 'number' ? '<td class="n">' + nf(r[x]) + '</td>' : '<td>' + esc(r[x]) + '</td>').join('') + '</tr>').join('') + '</tbody></table>' + (table.rows.length > 40 ? '<p class="tiny mute" style="padding:6px 10px;margin:0">First 40 of ' + table.rows.length.toLocaleString() + ' rows</p>' : '');
  }

  function renderFormulation() {
    const m = state.model, vt = { continuous: 'continuous, ', integer: 'whole numbers, ', binary: '0 or 1' }[m.varType] || '';
    const ex = s => '<code>' + esc(s || '?') + '</code>';
    const L = [];
    L.push('<p><b>Decision:</b> x<sub>i</sub> = ' + esc(m.varLabel || 'decision') + ' for each row i of the model table (' + (table ? table.rows.length.toLocaleString() : '?') + ' rows' + (table && table.groupBy.length ? ', one per ' + esc(table.groupBy.join(' × ')) : '') + ').</p>');
    L.push('<p><b>' + (m.sense === 'max' ? 'Maximise' : 'Minimise') + '</b> Σ<sub>i</sub> ( ' + ex(m.objective) + ' )<sub>i</sub> · x<sub>i</sub></p>');
    L.push('<p><b>Subject to</b></p><ul style="margin:0;padding-left:18px">');
    for (const c of m.constraints) {
      if (c.enabled !== false) {
        L.push('<li>' + esc(c.name || 'constraint') + ': ' + (c.forEach && c.forEach.length ? 'for each ' + esc(c.forEach.join(' × ')) + ', ' : '') + 'Σ<sub>i' + (c.filter ? ' where ' + esc(c.filter) : '') + '</sub> ' + ex(c.coef || '1') + ' · x<sub>i</sub> ' + esc({ '<=': '≤', '>=': '≥', '=': '=' }[c.sense] || c.sense) + ' ' + ex(c.rhs) + '</li>');
      }
    }
    L.push('<li>Bounds: ' + ex(m.lb || '0') + ' ≤ x<sub>i</sub> ≤ ' + ex(m.ub || '∞') + (vt ? '; x<sub>i</sub> ' + vt.replace(/, $/, '') : '') + '</li></ul>');
    const ps = state.params.filter(p => p.name);
    if (ps.length) {
      L.push('<p style="margin-top:8px"><b>Assumed inputs:</b> ' + ps.map(p => esc(p.name) + ' = ' + ex(p.value) + (p.note ? ' (' + esc(p.note) + ')' : '')).join('; ') + '</p>');
    }
    $('formul').innerHTML = L.join('');
  }

  function label(r) {
    return table.groupBy.length ? table.groupBy.map(g => r[g]).join(' · ') : 'Row ' + (table.rows.indexOf(r) + 1);
  }

  function renderResults() {
    const { res, ms } = last, m = state.model, ok = res.status === 'Optimal';
    const nBind = res.rows.filter(r => r.binding).length;
    setPill(ok ? 'ok' : 'bad', ok ? 'Optimal · ' + big(res.objective) : res.status);
    $('rStatus').textContent = ok ? 'Optimal solution found' : 'No solution: ' + res.status;
    $('rObj').textContent = ok ? nf(res.objective, 0) : '—';
    $('rObjLbl').textContent = ok ? (m.sense === 'max' ? 'Maximised' : 'Minimised') + ': Σ (' + m.objective + ') × x' : '';
    $('kN').textContent = built.N.toLocaleString();
    $('kC').textContent = built.cons.length.toLocaleString();
    $('kB').textContent = ok ? nBind : '—';
    $('kT').textContent = ms < 1000 ? Math.round(ms) + ' ms' : nf(ms / 1000, 1) + ' s';

    document.querySelector('[data-rtab="cons"]').textContent = 'Constraints (' + built.cons.length + ')';
    document.querySelector('[data-rtab="vars"]').textContent = 'Decisions (' + built.N + ')';

    if (!ok) {
      $('rPlan').innerHTML = $('rCons').innerHTML = $('rVars').innerHTML = '';
      renderRec();
      return;
    }

    const numF = table.fields.filter(f => typeof table.rows[0][f] === 'number');
    if (state.compare && !numF.includes(state.compare)) state.compare = '';
    const cmp = state.compare;
    const idx = table.rows.map((_, i) => i).filter(i => Math.abs(res.x[i]) > 1e-9 || (cmp && Math.abs(table.rows[i][cmp]) > 1e-9));
    idx.sort((a, b) => res.x[b] - res.x[a]);
    const shown = idx.slice(0, 30);
    const mx = Math.max(1e-9, ...shown.map(i => Math.max(Math.abs(res.x[i]), cmp ? Math.abs(table.rows[i][cmp]) : 0)));
    const nz = res.x.filter(v => Math.abs(v) > 1e-9).length;

    $('rPlan').innerHTML = '<div class="secH"><h3>Allocation plan</h3><label class="small" style="display:flex;gap:6px;align-items:center">Compare with<select data-cmp style="width:auto;min-height:34px;font-size:13.5px;padding:3px 8px"><option value="">nothing</option>' + numF.map(f => '<option' + (f === cmp ? ' selected' : '') + '>' + esc(f) + '</option>').join('') + '</select></label></div>' +
      '<p class="small mute" style="margin:0 0 8px">' + nz.toLocaleString() + ' of ' + built.N.toLocaleString() + ' rows receive a non-zero ' + esc((m.varLabel || 'x').toLowerCase()) + '.' + (idx.length > 30 ? ' Showing top 30.' : '') + '</p>' +
      '<div class="legend"><span><i class="sw"></i>' + esc(m.varLabel || 'Solution') + '</span>' + (cmp ? '<span><i class="tk"></i>' + esc(cmp) + ' (history)</span>' : '') + '</div>' +
      '<div class="bars">' + shown.map(i => {
        const r = table.rows[i], v = res.x[i], h = cmp ? r[cmp] : null;
        const w = Math.max(0, v) / mx * 100;
        return '<div class="brow" title="' + esc(label(r)) + ': ' + nf(v) + (cmp ? ' vs ' + nf(h) + ' ' + esc(cmp) : '') + '"><span class="nm">' + esc(label(r)) + '</span><span class="track"><span class="b" style="width:' + w + '%"></span>' + (cmp ? '<span class="h" style="left:calc(' + Math.max(0, h) / mx * 100 + '% - 1px)"></span>' : '') + '</span><span class="v">' + nf(v) + '</span></div>';
      }).join('') + '</div>';

    const lp = !built.isMip && res.rows.some(r => !isNaN(r.dual));
    $('rCons').innerHTML = '<div class="secH"><h3>Constraint status</h3><button class="btn sm" data-act="copy-cons">Copy CSV</button></div><p class="small mute" style="margin:0 0 8px">' + (lp ? 'Shadow price = objective change per +1 unit increase in the limit.' : 'Integer models have no shadow prices. Switch to continuous to inspect them.') + '</p>' +
      '<div class="scroll" style="max-height:460px;overflow:auto"><table class="stack"><thead><tr><th>Constraint</th><th class="n">Used</th><th></th><th class="n">Limit</th><th class="n">Slack</th><th>Status</th>' + (lp ? '<th class="n">Shadow price</th>' : '') + '</tr></thead><tbody>' +
      res.rows.slice(0, 300).map(r => '<tr><td>' + esc(r.name) + (r.label ? ' <span class="mute">· ' + esc(r.label) + '</span>' : '') + '</td><td class="n">' + nf(r.lhs) + '</td><td>' + esc({ '<=': '≤', '>=': '≥', '=': '=' }[r.sense]) + '</td><td class="n">' + nf(r.rhs) + '</td><td class="n">' + nf(r.slack) + '</td><td>' + (r.binding ? '<span class="bd on">Binding</span>' : '<span class="bd off">Slack</span>') + '</td>' + (lp ? '<td class="n">' + nf(r.dual) + '</td>' : '') + '</tr>').join('') + '</tbody></table></div>' + (res.rows.length > 300 ? '<p class="tiny mute">First 300 of ' + res.rows.length + '. Copy gets all.</p>' : '');

    renderVars();
    setResTab(activeResTab);
    renderRec();
  }

  function renderVars(q) {
    const { res } = last, cmp = state.compare, m = state.model;
    q = q == null ? ($('vq') ? $('vq').value : '') : q;
    const keys = table.groupBy.length ? table.groupBy : table.fields.slice(0, 3);
    let idx = table.rows.map((_, i) => i);
    if (q) {
      const ql = q.toLowerCase();
      idx = idx.filter(i => keys.some(k => String(table.rows[i][k]).toLowerCase().includes(ql)));
    }
    const lp = !built.isMip;
    const head = '<div class="secH"><h3>Every decision</h3><div style="display:flex;gap:6px"><input id="vq" placeholder="Filter rows…" value="' + esc(q) + '" style="width:150px;min-height:34px;font-size:13.5px;padding:3px 8px"><button class="btn sm" data-act="copy-vars">Copy CSV</button></div></div>';
    const body = '<div class="scroll" style="max-height:460px;overflow:auto"><table class="stack"><thead><tr>' + keys.map(k => '<th>' + esc(k) + '</th>').join('') + '<th class="n">' + esc(m.varLabel || 'x') + '</th>' + (cmp ? '<th class="n">' + esc(cmp) + '</th><th class="n">Change</th>' : '') + '<th class="n">Obj coef.</th>' + (lp ? '<th class="n">Reduced cost</th>' : '') + '</tr></thead><tbody>' +
      idx.slice(0, 200).map(i => {
        const r = table.rows[i];
        return '<tr>' + keys.map(k => '<td>' + (typeof r[k] === 'number' ? nf(r[k]) : esc(r[k])) + '</td>').join('') + '<td class="n"><b>' + nf(res.x[i]) + '</b></td>' + (cmp ? '<td class="n">' + nf(r[cmp]) + '</td><td class="n">' + (r[cmp] ? (res.x[i] >= r[cmp] ? '+' : '') + nf((res.x[i] - r[cmp]) / Math.abs(r[cmp]) * 100, 0) + '%' : '—') + '</td>' : '') + '<td class="n">' + nf(built.obj[i]) + '</td>' + (lp ? '<td class="n">' + nf(res.rc[i]) + '</td>' : '') + '</tr>';
      }).join('') + '</tbody></table></div>' + (idx.length > 200 ? '<p class="tiny mute">First 200 of ' + idx.length.toLocaleString() + '. Filter or copy CSV for all.</p>' : '');
    const host = $('rVars');
    if (!$('vq')) host.innerHTML = head + '<div id="vbody"></div>';
    $('vbody').innerHTML = body;
  }

  function diagnose(params) {
    const res = last.res;
    if (res.status !== 'Infeasible') {
      $('rMsg').innerHTML = '<div class="err">The solver reports “' + esc(res.status) + '”.' + (res.status === 'Unbounded' ? ' The objective can improve forever: add an upper bound or a capacity constraint.' : '') + '</div>';
      return;
    }
    const culprits = [];
    const cs = state.model.constraints;
    cs.forEach((c, k) => {
      if (c.enabled === false) return;
      const m2 = clone(state.model);
      m2.constraints[k].enabled = false;
      try {
        const b = E.buildModel(table, params, m2);
        const s = solver(b.lp, b);
        if (s.Status === 'Optimal') culprits.push(c.name || 'constraint ' + (k + 1));
      } catch (e) {}
    });
    let bounds = false;
    if (!culprits.length) {
      try {
        const m3 = clone(state.model);
        m3.constraints = [];
        const b = E.buildModel(table, params, m3);
        bounds = solver(b.lp, b).Status !== 'Optimal';
      } catch (e) {}
    }
    $('rMsg').innerHTML = '<div class="err"><b>No plan satisfies every constraint.</b>\n' + (culprits.length ? 'Switching off any one of these makes it solvable, so loosen one of them or the assumption it uses: ' + culprits.map(esc).join(', ') + '.' : bounds ? 'Even with no constraints the bounds conflict. Check the lower and upper bounds.' : 'No single constraint is to blame; two or more clash together. Try loosening them one at a time.') + '</div>';
  }

  // ---------- Stage 1: Data Quality ----------
  let dq = null;
  function profile(s) {
    return s.cols.map(c => {
      const v = c.values;
      let miss = 0, mn = Infinity, mx = -Infinity, sum = 0, cnt = 0;
      const u = new Set();
      for (let i = 0; i < v.length; i++) {
        const x = v[i];
        if (c.type === 'number') {
          if (isNaN(x)) { miss++; continue; }
          if (x < mn) mn = x;
          if (x > mx) mx = x;
          sum += x;
          cnt++;
        } else if (x === '') {
          miss++;
          continue;
        }
        if (u.size <= 100000) u.add(x);
      }
      return { id: c.id, name: c.name, type: c.type, miss, uniq: u.size, uniqCapped: u.size > 100000, min: mn, max: mx, mean: cnt ? sum / cnt : NaN, ex: v.find(x => x !== '' && !(typeof x === 'number' && isNaN(x))) };
    });
  }

  function renderDQ() {
    const n = store.n;
    $('colList').innerHTML = '<table class="stack"><thead><tr><th>Column</th><th>Token</th><th>Type</th><th class="n">Missing</th><th class="n">Distinct</th><th>Range or example</th></tr></thead><tbody>' + dq.map(d =>
      '<tr><td>' + esc(d.name) + '</td><td><button class="btn ghost sm mono" data-ins="' + esc(d.id) + '">' + esc(d.id) + '</button></td><td class="mute">' + d.type + '</td><td class="n"' + (d.miss / n > 0.2 ? ' style="color:var(--bad)"' : '') + '>' + (d.miss ? nf(d.miss / n * 100, 1) + '%' : '0') + '</td><td class="n">' + (d.uniqCapped ? '100k+' : d.uniq.toLocaleString()) + '</td><td class="mute">' + (d.type === 'number' && isFinite(d.min) ? nf(d.min) + ' to ' + nf(d.max) : esc(String(d.ex == null ? '' : d.ex).slice(0, 28))) + '</td></tr>'
    ).join('') + '</tbody></table>';

    const notes = [];
    const empty = dq.filter(d => d.miss === n);
    const sparse = dq.filter(d => d.miss / n > 0.2 && d.miss < n);
    const consts = dq.filter(d => d.uniq === 1 && d.miss < n);
    const ids = dq.filter(d => d.uniq >= n * 0.95 && d.type === 'text');
    if (empty.length) notes.push('<b>' + empty.length + ' empty column' + (empty.length > 1 ? 's' : '') + '</b> (' + empty.map(d => esc(d.id)).join(', ') + '): ignore them.');
    if (sparse.length) notes.push('<b>Mostly missing:</b> ' + sparse.map(d => esc(d.id) + ' (' + nf(d.miss / n * 100, 0) + '%)').join(', ') + '. Avoid in formulas, or wrap in <code>coalesce(x, 0)</code>.');
    if (consts.length) notes.push('<b>Constant value:</b> ' + consts.map(d => esc(d.id)).join(', ') + '. Carries no variation.');
    if (ids.length) notes.push('<b>High-cardinality text</b> (IDs, names, addresses): ' + ids.slice(0, 6).map(d => esc(d.id)).join(', ') + (ids.length > 6 ? '…' : '') + '. Avoid grouping by these.');
    const st = dq.find(d => d.id === 'Order_Status');
    if (st) {
      const v = store.cols.find(c => c.id === 'Order_Status').values;
      let bad = 0;
      for (const x of v) if (x === 'CANCELED' || x === 'SUSPECTED_FRAUD') bad++;
      notes.push('<b>' + nf(bad / n * 100, 1) + '% of order lines</b> are cancelled or suspected fraud. Templates filter these out.');
    }
    $('dqNotes').innerHTML = notes.length ? '<div class="speech-bubble"><b style="color:var(--coral)">Inspector Notes:</b><ul style="margin:6px 0 0;padding-left:18px">' + notes.map(x => '<li style="margin:4px 0">' + x + '</li>').join('') + '</ul></div>' : '<p class="mute">No empty, constant or mostly-missing columns.</p>';
  }

  // ---------- Stage 2: Explore ----------
  const col = id => store && store.cols.find(c => c.id === id);
  const isBin = id => { const d = dq && dq.find(x => x.id === id); return d && d.type === 'number' && d.min === 0 && d.max === 1 && d.uniq <= 2; };
  let exIdx = null;

  function exFilter() {
    const f = $('exF').value.trim();
    exIdx = null;
    $('exF').style.borderColor = '';
    if (!f) return;
    try {
      const fn = E.compile(f, 'Filter');
      const by = {};
      store.cols.forEach(c => by[c.id] = c.values);
      let i = 0;
      const env = k => (by[k] ? by[k][i] : undefined);
      const out = [];
      for (i = 0; i < store.n; i++) if (fn(env)) out.push(i);
      exIdx = out;
    } catch (e) {
      $('exF').style.borderColor = 'var(--bad)';
      $('tiles').innerHTML = '<div class="err">' + esc(e.message) + '</div>';
      exIdx = [];
    }
  }
  function each(fn) {
    if (exIdx) for (const i of exIdx) fn(i);
    else for (let i = 0; i < store.n; i++) fn(i);
  }
  const money = v => (v < 0 ? '−' : '') + '$' + big(Math.abs(v));

  function setupExplore() {
    const dims = dq.filter(d => d.type === 'text' && d.uniq >= 2 && d.uniq <= 60);
    const nums = dq.filter(d => d.type === 'number' && d.miss < store.n && d.uniq > 1);
    const pick = (list, pref) => (list.find(d => d.id === pref) || list[0] || {}).id || '';
    $('exD').innerHTML = dims.map(d => '<option value="' + esc(d.id) + '">' + esc(d.id) + ' (' + d.uniq + ')</option>').join('') || '<option value="">no suitable text column</option>';
    $('exM').innerHTML = nums.map(d => '<option value="' + esc(d.id) + '">' + esc(d.id) + '</option>').join('');
    $('exH').innerHTML = nums.map(d => '<option value="' + esc(d.id) + '">' + esc(d.id) + '</option>').join('');
    $('exD').value = pick(dims, 'Shipping_Mode');
    $('exM').value = pick(nums, 'Late_delivery_risk');
    $('exH').value = pick(nums, 'Days_for_shipping_real');
    $('exS').value = 'mean';
    renderExplore();
  }

  function renderExplore() {
    if (!store || !dq) return;
    exFilter();
    if (exIdx && !exIdx.length && $('exF').style.borderColor) return;
    const n = exIdx ? exIdx.length : store.n, t = [];
    t.push(['Order lines', n.toLocaleString(), exIdx ? nf(n / store.n * 100, 1) + '% of all rows' : store.cols.length + ' columns']);
    const S = col('Sales'), P = col('Order_Profit_Per_Order'), L = col('Late_delivery_risk'), R = col('Days_for_shipping_real'), D = col('Days_for_shipment_scheduled'), Q = col('Order_Item_Quantity');
    if (S) {
      let s = 0, p = 0;
      each(i => { s += S.values[i] || 0; if (P) p += P.values[i] || 0; });
      t.push(['Sales', money(s), Q ? (() => { let q = 0; each(i => q += Q.values[i] || 0); return q.toLocaleString() + ' units'; })() : '']);
      if (P) t.push(['Profit', money(p), nf(p / s * 100, 1) + '% margin']);
    }
    if (L) { let l = 0; each(i => l += L.values[i] || 0); t.push(['Delivered late', nf(l / n * 100, 1) + '%', 'of order lines']); }
    if (R && D) { let r = 0, d = 0; each(i => { r += R.values[i] || 0; d += D.values[i] || 0; }); t.push(['Average delay', (r - d >= 0 ? '+' : '') + nf((r - d) / n, 2) + ' days', nf(r / n, 2) + ' actual vs ' + nf(d / n, 2) + ' planned']); }
    if (t.length < 3) {
      dq.filter(d => d.type === 'number' && d.uniq > 1).slice(0, 4 - t.length).forEach(d => {
        const c = col(d.id);
        let s = 0, k = 0;
        each(i => { const x = c.values[i]; if (!isNaN(x)) { s += x; k++; } });
        t.push(['Average ' + d.id, nf(s / k), 'over ' + k.toLocaleString() + ' rows']);
      });
    }
    $('tiles').innerHTML = t.map(x => '<div class="tile"><div class="t">' + esc(x[0]) + '</div><div class="v">' + esc(x[1]) + '</div><div class="s">' + esc(x[2]) + '</div></div>').join('');

    const dc = col($('exD').value), mc = col($('exM').value), st = $('exS').value;
    $('exM').disabled = st === 'count';
    if (dc) {
      const g = new Map();
      each(i => {
        const k = dc.values[i];
        let o = g.get(k);
        if (!o) g.set(k, o = { s: 0, c: 0, n: 0 });
        o.n++;
        if (mc && st !== 'count') {
          const x = mc.values[i];
          if (!isNaN(x)) { o.s += x; o.c++; }
        }
      });
      const pct = st === 'mean' && mc && isBin(mc.id);
      const rows = [...g.entries()].map(([k, o]) => ({ k, v: st === 'count' ? o.n : st === 'sum' ? o.s : o.c ? o.s / o.c : NaN, n: o.n })).filter(r => !isNaN(r.v)).sort((a, b) => b.v - a.v);
      const fmt = v => (pct ? nf(v * 100, 1) + '%' : st === 'count' ? v.toLocaleString() : nf(v));
      const mx = Math.max(1e-12, ...rows.map(r => Math.abs(r.v)));
      const what = st === 'count' ? 'order lines' : (st === 'mean' ? (pct ? 'share with ' : 'average ') : 'total ') + mc.id;
      $('exBars').innerHTML = '<div class="tiny mute" style="margin-bottom:4px">' + esc(what[0].toUpperCase() + what.slice(1)) + ' by ' + esc(dc.id) + (rows.length > 20 ? ' · top 20 of ' + rows.length : '') + '</div>' +
        rows.slice(0, 20).map(r => '<div class="brow" title="' + esc(r.k) + ': ' + fmt(r.v) + ' · ' + r.n.toLocaleString() + ' rows"><span class="nm">' + esc(r.k || '(blank)') + '</span><span class="track"><span class="b" style="width:' + Math.max(0, r.v) / mx * 100 + '%"></span></span><span class="v">' + fmt(r.v) + '</span></div>').join('');
      let ins = '';
      if (rows.length >= 2) {
        const hi = rows[0], lo = rows[rows.length - 1];
        ins = '<b>' + esc(hi.k) + '</b> is highest at ' + fmt(hi.v) + ' and <b>' + esc(lo.k) + '</b> lowest at ' + fmt(lo.v) + (lo.v > 0 ? ', a ' + nf(hi.v / lo.v, 1) + '× gap.' : '.');
        if (st !== 'count') {
          const big1 = [...rows].sort((a, b) => b.n - a.n)[0];
          ins += ' The largest group, ' + esc(big1.k) + ' (' + nf(big1.n / n * 100, 0) + '% of rows), sits at ' + fmt(big1.v) + '.';
        }
      }
      $('exIns').innerHTML = ins ? '<p class="insight">' + ins + '</p>' : '';
    }

    const hc = col($('exH').value), dd = hc && dq.find(d => d.id === hc.id);
    if (hc) {
      const vals = [];
      each(i => { const x = hc.values[i]; if (!isNaN(x)) vals.push(x); });
      vals.sort((a, b) => a - b);
      const q = p => vals[Math.min(vals.length - 1, Math.floor(p * (vals.length - 1)))];
      let bins = [], labels;
      if (dd.uniq <= 30) {
        const m = new Map();
        for (const x of vals) m.set(x, (m.get(x) || 0) + 1);
        bins = [...m.entries()].sort((a, b) => a[0] - b[0]).map(([k, c]) => ({ lo: k, hi: k, c }));
        labels = [nf(bins[0].lo), nf(bins[bins.length - 1].lo)];
      } else {
        const lo = q(0.01), hi = q(0.99), B = 24, w = (hi - lo) / B || 1;
        bins = Array.from({ length: B }, (_, k) => ({ lo: lo + k * w, hi: lo + (k + 1) * w, c: 0 }));
        for (const x of vals) {
          const k = Math.min(B - 1, Math.max(0, Math.floor((x - lo) / w)));
          bins[k].c++;
        }
        labels = [nf(lo) + (q(0) < lo ? ' (and below)' : ''), nf(hi) + (q(1) > hi ? ' (and above)' : '')];
      }
      const mxc = Math.max(1, ...bins.map(b => b.c));
      $('exHist').innerHTML = bins.map(b => '<span style="height:' + b.c / mxc * 100 + '%" title="' + (b.lo === b.hi ? nf(b.lo) : nf(b.lo) + ' to ' + nf(b.hi)) + ': ' + b.c.toLocaleString() + ' rows (' + nf(b.c / vals.length * 100, 1) + '%)"></span>').join('');
      $('exHist').setAttribute('aria-label', 'Distribution of ' + hc.id);
      $('exHax').innerHTML = dd.uniq <= 14 ? bins.map(b => '<span style="flex:1 1 0;text-align:center">' + nf(b.lo) + '</span>').join('') : '<span>' + esc(labels[0]) + '</span><span>' + esc(labels[1]) + '</span>';
      $('exHax').style.gap = '2px';
      const mean = vals.reduce((s, x) => s + x, 0) / vals.length;
      $('exHins').innerHTML = vals.length ? '<p class="insight">Average ' + nf(mean) + ', median ' + nf(q(0.5)) + '. The middle half of rows lies between ' + nf(q(0.25)) + ' and ' + nf(q(0.75)) + '.' + (dd.miss ? ' ' + dd.miss.toLocaleString() + ' rows are blank.' : '') + '</p>' : '';
    }
  }

  // ---------- Stage 4: Recommendations ----------
  function measuresOf(tbl, x, cmp) {
    const f = state.prep.aggs.filter(a => a.fn === 'mean').map(a => E.ident(a.name)).concat(state.prep.derived.map(d => E.ident(d.name)));
    return [...new Set(f)].filter(k => tbl.rows.length && typeof tbl.rows[0][k] === 'number' && k !== cmp).map(k => {
      let sx = 0, sw = 0, hx = 0, hw = 0;
      tbl.rows.forEach((r, i) => {
        const v = r[k];
        if (!isFinite(v)) return;
        if (x[i] > 0) { sx += x[i] * v; sw += x[i]; }
        if (cmp && r[cmp] > 0) { hx += r[cmp] * v; hw += r[cmp]; }
      });
      return { k, plan: sw ? sx / sw : NaN, hist: hw ? hx / hw : NaN };
    });
  }

  const pctCh = (a, b) => (b ? (a - b) / Math.abs(b) * 100 : NaN);
  const chg = (a, b) => {
    const p = pctCh(a, b);
    return isNaN(p) ? '' : ' (' + (p >= 0 ? '+' : '−') + nf(Math.abs(p), Math.abs(p) < 1 ? 2 : Math.abs(p) < 10 ? 1 : 0) + '%)';
  };
  function paramsIn(text) {
    const ids = new Set((String(text || '').match(/[A-Za-z_][A-Za-z0-9_]*/g) || []));
    return state.params.filter(p => p.name && ids.has(E.ident(p.name)));
  }

  function renderRec() {
    const box = $('rec');
    if (!last || last.res.status !== 'Optimal') {
      box.innerHTML = last ? '<div class="err">No recommendation: the model has no solution (' + esc(last.res.status) + '). Fix it in Chapter 3; the message there says which constraint to loosen.</div>' : '<p class="mute">Solve a model in Chapter 3 to see recommendations.</p>';
      renderSweepOpts();
      return;
    }
    const { res } = last, m = state.model, cmp = state.compare, x = res.x, vl = (m.varLabel || 'x').toLowerCase();
    const H = [];
    let lead = 'The best plan ' + (m.sense === 'max' ? 'reaches ' : 'brings the objective down to ') + '<b>' + nf(res.objective, 0) + '</b>.';
    let histObj = NaN;
    if (cmp) {
      histObj = table.rows.reduce((s, r, i) => s + built.obj[i] * (r[cmp] || 0), 0);
      const better = m.sense === 'max' ? res.objective - histObj : histObj - res.objective;
      const hx = table.rows.map(r => r[cmp] || 0);
      const broken = [...new Set(built.cons.filter(c => {
        const l = c.terms.reduce((s2, [i, a]) => s2 + a * hx[i], 0);
        const tol = 1e-6 * Math.max(1, Math.abs(c.rhs));
        return c.sense === '<=' ? l > c.rhs + tol : c.sense === '>=' ? l < c.rhs - tol : Math.abs(l - c.rhs) > tol;
      }).map(c => c.name))];
      const outB = hx.some((v, i) => v < built.lb[i] - 1e-9 || v > built.ub[i] + 1e-9);
      if (broken.length || outB) {
        lead += ' The current pattern (' + esc(cmp) + ') scores ' + nf(histObj, 0) + ', but it breaks ' + (broken.length ? 'these constraints: ' + broken.map(esc).join(', ') : 'the bounds') + (broken.length && outB ? ' and the bounds' : '') + ', so it isn’t allowed under these assumptions. The plan is the best one that fits' + (better < 0 ? '; meeting the limits costs ' + nf(-better, 0) + chg(res.objective, histObj) + '.' : ', and still beats it by ' + nf(better, 0) + '.');
        H.push('<p class="lead">' + lead + '</p>');
        histObj = NaN;
      } else {
        lead += ' Keeping the current pattern (' + esc(cmp) + ') would score ' + nf(histObj, 0) + ' on the same assumptions, so the plan is <b>' + nf(Math.abs(better), 0) + (better >= 0 ? ' better' : ' worse') + chg(res.objective, histObj).replace(/[()]/g, '').replace(/^ /, ' (') + (isNaN(pctCh(res.objective, histObj)) ? '' : ')') + '</b>.';
      }
    }
    if (!H.length) H.push('<p class="lead">' + lead + '</p>');

    if (built.isMip && m.varType === 'binary') {
      const yes = table.rows.filter((_, i) => x[i] > 0.5).map(label);
      const no = table.rows.filter((_, i) => !(x[i] > 0.5)).map(label);
      H.push('<h3>Decision</h3><p><b>Choose (' + yes.length + '):</b> ' + yes.map(esc).join(', ') + '.</p>' + (no.length ? '<p><b>Drop (' + no.length + '):</b> ' + no.map(esc).join(', ') + '.</p>' : ''));
    }

    const dims = table.groupBy.filter(g => new Set(table.rows.map(r => r[g])).size <= 15);
    const moves = [];
    if (!(m.varType === 'binary')) {
      dims.forEach(g => {
        const agg = new Map();
        table.rows.forEach((r, i) => {
          const k = r[g];
          const o = agg.get(k) || { p: 0, h: 0 };
          o.p += x[i] || 0;
          o.h += cmp ? r[cmp] || 0 : 0;
          agg.set(k, o);
        });
        const rows = [...agg.entries()].sort((a, b) => (b[1].h || b[1].p) - (a[1].h || a[1].p));
        const tp = rows.reduce((s, r) => s + r[1].p, 0);
        const th = rows.reduce((s, r) => s + r[1].h, 0);
        rows.forEach(([k, o]) => moves.push({ g, k, p: o.p, h: o.h, d: o.p - o.h }));
        H.push('<h3>Plan by ' + esc(g) + '</h3><div class="apple-glass" style="padding:6px 12px;margin-top:8px"><div class="scroll"><table class="stack"><thead><tr><th>' + esc(g) + '</th><th class="n">Plan</th><th class="n">Share</th>' + (cmp ? '<th class="n">Now (' + esc(cmp) + ')</th><th class="n">Change</th>' : '') + '</tr></thead><tbody>' + rows.map(([k, o]) => '<tr><td>' + esc(k) + '</td><td class="n">' + nf(o.p) + '</td><td class="n">' + nf(tp ? o.p / tp * 100 : 0, 1) + '%</td>' + (cmp ? '<td class="n">' + nf(o.h) + '</td><td class="n ' + (o.p >= o.h ? 'up' : 'dn') + '">' + (o.h ? (o.p >= o.h ? '+' : '−') + nf(Math.abs(pctCh(o.p, o.h)), 0) + '%' : (o.p ? 'new' : '—')) + '</td>' : '') + '</tr>').join('') + '<tr><td><b>Total</b></td><td class="n"><b>' + nf(tp) + '</b></td><td class="n">100%</td>' + (cmp ? '<td class="n"><b>' + nf(th) + '</b></td><td class="n">' + (th ? chg(tp, th).replace(/[() ]/g, '') : '') + '</td>' : '') + '</tr></tbody></table></div></div>');
      });
    }

    const acts = [];
    if (cmp && moves.length) {
      moves.filter(mv => Math.abs(mv.d) > 1e-6 && Math.abs(mv.d) >= 0.02 * Math.max(1, Math.max(...moves.map(z => Math.abs(z.h)))))
        .sort((a, b) => Math.abs(b.d) - Math.abs(a.d))
        .slice(0, 5)
        .forEach(mv => {
          acts.push((mv.d > 0 ? '<b>Increase</b> ' : mv.p < 1e-6 ? '<b>Stop</b> ' : '<b>Reduce</b> ') + esc(mv.g) + ' = ' + esc(mv.k) + ': ' + nf(mv.h) + ' → ' + nf(mv.p) + ' ' + esc(vl) + (mv.h ? chg(mv.p, mv.h) : '') + '.');
        });
    }
    const zero = table.rows.filter((_, i) => !(x[i] > 1e-9)).length;
    if (!acts.length && m.varType !== 'binary') {
      acts.push('The plan uses ' + (table.rows.length - zero) + ' of ' + table.rows.length + ' options; ' + zero + ' get nothing.');
    }
    if (acts.length) {
      H.splice(1, 0, '<div class="action-box"><h3>What to change</h3><ol>' + acts.map(a => '<li>' + a + '</li>').join('') + '</ol></div>');
    }

    const ms = measuresOf(table, x, cmp).filter(q => isFinite(q.plan));
    if (ms.length) {
      H.push('<h3>Effect on per-unit measures</h3><p class="hint" style="margin:0 0 6px">Averages weighted by ' + esc(vl) + (cmp ? ', plan vs now' : '') + '.</p><ul>' + ms.map(q => {
        const p = isBin(q.k) || /rate|share|risk/i.test(q.k);
        const f = v => (p && v <= 1 && v >= 0 ? nf(v * 100, 1) + '%' : nf(v));
        return '<li><code>' + esc(q.k) + '</code>: ' + (cmp && isFinite(q.hist) ? f(q.hist) + ' → <b>' + f(q.plan) + '</b>' + chg(q.plan, q.hist) : '<b>' + f(q.plan) + '</b>') + '</li>';
      }).join('') + '</ul>');
    }

    const fam = new Map();
    res.rows.forEach(r => {
      const o = fam.get(r.src) || { name: r.name, rows: [] };
      o.rows.push(r);
      fam.set(r.src, o);
    });
    const lim = [], slack = [];
    for (const [ci, f] of fam) {
      const c = m.constraints[ci];
      const b = f.rows.filter(r => r.binding || (built.isMip && Math.abs(r.slack) <= 1e-3 * Math.max(1, Math.abs(r.rhs))));
      const rel = paramsIn((c.rhs || '') + ' ' + (c.coef || '') + ' ' + (c.filter || ''));
      const relTxt = rel.length ? ' It depends on ' + rel.map(p => '<code>' + esc(p.name) + '</code> = ' + esc(p.value) + ' <span class="tag">assumed</span>').join(', ') + '.' : '';
      if (!b.length) { slack.push(esc(f.name)); continue; }
      let s = '<b>' + esc(f.name) + '</b>' + (f.rows.length > 1 ? ' is tight in ' + b.length + ' of ' + f.rows.length + ' groups' + (b.length <= 4 ? ' (' + b.map(r => esc(r.label)).join(', ') + ')' : '') : ' is tight') + '.';
      if (c.sense === '=') {
        s += ' It is a fixed requirement.';
      } else if (!built.isMip) {
        const top = b.filter(r => isFinite(r.dual)).sort((p, q) => Math.abs(q.dual) - Math.abs(p.dual))[0];
        if (top && Math.abs(top.dual) > 1e-9) {
          const good = m.sense === 'max' ? top.dual > 0 : top.dual < 0;
          s += ' Raising its limit' + (top.label ? ' for ' + esc(top.label) : '') + ' by 1 would ' + (good ? 'improve' : 'worsen') + ' the objective by <b>' + nf(Math.abs(top.dual)) + '</b>: what one more unit of this limit is worth.';
        }
      } else {
        s += ' Loosen it and re-solve to see what it costs you.';
      }
      lim.push({ s: s + relTxt, w: built.isMip ? b.length : Math.max(0, ...b.map(r => Math.abs(r.dual) || 0)) });
    }
    if (lim.length || slack.length) {
      H.push('<h3>What limits the plan</h3>' + (lim.length ? '<ul>' + lim.sort((a, b) => b.w - a.w).map(l => '<li>' + l.s + '</li>').join('') + '</ul>' : '<p>No constraint is tight: the bounds on each row decide the plan.</p>') + (slack.length ? '<p class="small mute">Not binding at these settings: ' + slack.join(', ') + '. Tightening them a little costs nothing.</p>' : ''));
    }

    const cav = [];
    const ap = state.params.filter(p => p.name);
    if (ap.length) cav.push('Assumed inputs, not in the data: ' + ap.map(p => '<code>' + esc(p.name) + '</code> = ' + esc(p.value) + (p.note ? ' (' + esc(p.note) + ')' : '')).join('; ') + '. Test the key ones with the sensitivity sweep.');
    if (/^Sample/.test(dataName)) cav.push('This runs on a 12,000-row sample. Upload the full dataset before quoting figures.');
    if (cmp) cav.push('“Now” is the historical ' + esc(cmp) + ' from the data, scored with the same assumed costs.');
    if (built.isMip) cav.push('Whole-number or yes/no models have no shadow prices; use scenarios to price a change.');
    cav.push('These are teaching scenarios, not actual company savings.');
    H.push('<h3>Caveats</h3><ul class="small">' + cav.map(c => '<li>' + c + '</li>').join('') + '</ul>');
    box.innerHTML = H.join('');
    renderSweepOpts();
  }

  // ---------- Scenarios ----------
  let scen = [];
  try { scen = JSON.parse(localStorage.getItem('scopt-scen') || '[]'); } catch (e) {}

  function renderScen() {
    if (!scen.length) { $('scen').innerHTML = '<p class="small mute">No saved scenarios yet.</p>'; return; }
    const base = scen[0], keys = [...new Set(scen.flatMap(s => s.ms.map(q => q.k)))].slice(0, 3);
    const diff = s => Object.keys(s.params).filter(k => String(s.params[k]) !== String(base.params[k])).map(k => k + ' = ' + s.params[k]).join(', ') || (s === base ? 'baseline' : 'same assumptions');
    $('scen').innerHTML = '<div class="scroll"><table class="stack"><thead><tr><th>Scenario</th><th>Changed</th><th class="n">Objective</th><th class="n">vs first</th>' + keys.map(k => '<th class="n">' + esc(k) + '</th>').join('') + '<th></th></tr></thead><tbody>' + scen.map((s, i) => '<tr><td><b>' + esc(s.name) + '</b></td><td class="small">' + esc(diff(s)) + '</td><td class="n">' + (s.status === 'Optimal' ? nf(s.obj, 0) : esc(s.status)) + '</td><td class="n">' + (i && s.status === 'Optimal' && base.status === 'Optimal' ? chg(s.obj, base.obj).replace(/[() ]/g, '') : '') + '</td>' + keys.map(k => { const q = s.ms.find(z => z.k === k); return '<td class="n">' + (q ? nf(q.plan, 3) : '') + '</td>'; }).join('') + '<td><button class="x" style="width:32px;height:32px" aria-label="Delete scenario" data-act="rm-scen" data-i="' + i + '">×</button></td></tr>').join('') + '</tbody></table></div>';
  }

  function saveScen() {
    if (!last) return;
    const nm = $('scName').value.trim() || 'Scenario ' + (scen.length + 1);
    const params = {};
    state.params.forEach(p => { if (p.name) params[p.name] = p.value; });
    scen.push({
      name: nm,
      status: last.res.status,
      obj: last.res.objective,
      params,
      ms: last.res.status === 'Optimal' ? measuresOf(table, last.res.x, '').map(q => ({ k: q.k, plan: q.plan })) : []
    });
    $('scName').value = '';
    try { localStorage.setItem('scopt-scen', JSON.stringify(scen)); } catch (e) {}
    renderScen();
  }

  // ---------- Sensitivity Sweep ----------
  function renderSweepOpts() {
    const sel = $('swP'), cur = sel.value;
    const ps = state.params.filter(p => p.name && String(p.value).trim() !== '' && isFinite(+p.value));
    const sig = ps.map(p => p.name).join('|');
    if (sel.dataset.sig === sig) return;
    sel.dataset.sig = sig;
    $('sweep').innerHTML = '';
    sel.innerHTML = ps.map(p => '<option>' + esc(p.name) + '</option>').join('') || '<option value="">no numeric assumptions</option>';
    if (ps.some(p => p.name === cur)) sel.value = cur;
    swDefaults();
  }

  function swDefaults() {
    const p = state.params.find(q => q.name === $('swP').value);
    if (!p) return;
    const v = +p.value;
    $('swA').value = v ? +(v * 0.5).toPrecision(3) : 0;
    $('swB').value = v ? +(v * 1.5).toPrecision(3) : 1;
  }

  async function runSweep(btn) {
    const pn = $('swP').value, a = +$('swA').value, b = +$('swB').value, k = Math.max(2, Math.min(25, Math.round(+$('swN').value) || 7));
    const out = $('sweep');
    if (!pn || !isFinite(a) || !isFinite(b) || !store || !solver) {
      out.innerHTML = '<p class="small" style="color:var(--bad)">Pick a numeric assumption and a valid range.</p>';
      return;
    }
    btn.disabled = true;
    const pts = [];
    for (let j = 0; j < k; j++) {
      const v = +(a + (b - a) * j / (k - 1)).toPrecision(6);
      out.innerHTML = '<p class="small mute">Solving ' + (j + 1) + ' of ' + k + '…</p>';
      await new Promise(r => setTimeout(r, 0));
      try {
        const arr = state.params.map(p => (p.name === pn ? Object.assign({}, p, { value: String(v) }) : p));
        const params = E.parseParams(arr);
        const tb = E.prepare(store, state.prep, params);
        const bm = E.buildModel(tb, params, state.model);
        const s = solver(bm.lp, bm);
        pts.push({ v, st: s.Status, obj: s.Status === 'Optimal' ? s.ObjectiveValue : NaN });
      } catch (e) {
        pts.push({ v, st: 'Error: ' + e.message, obj: NaN });
      }
    }
    btn.disabled = false;
    const ok = pts.filter(p => isFinite(p.obj)), lo = Math.min(...ok.map(p => p.obj)), hi = Math.max(...ok.map(p => p.obj));
    const curV = +(state.params.find(p => p.name === pn) || {}).value;
    let ins = '';
    if (ok.length >= 2) {
      const f = ok[0], l = ok[ok.length - 1];
      ins = 'Moving <code>' + esc(pn) + '</code> from ' + nf(f.v) + ' to ' + nf(l.v) + ' changes the best objective from ' + nf(f.obj, 0) + ' to ' + nf(l.obj, 0) + chg(l.obj, f.obj) + '.';
      const flat = Math.abs(hi - lo) <= 1e-6 * Math.max(1, Math.abs(hi));
      if (flat) ins += ' The plan doesn’t react to this assumption in that range.';
    }
    const inf = pts.filter(p => !isFinite(p.obj));
    if (inf.length) ins += ' No solution at ' + inf.map(p => nf(p.v)).join(', ') + '.';
    out.innerHTML = '<div class="tiny mute">Best objective at each value of ' + esc(pn) + ' · ' + (state.model.sense === 'max' ? 'higher is better' : 'lower is better') + '</div><div class="bars" style="margin-top:6px">' + pts.map(p => '<div class="brow" style="grid-template-columns:5em minmax(0,1fr) 6.5em' + (Math.abs(p.v - curV) < 1e-9 ? ';font-weight:700' : '') + '"><span class="nm">' + nf(p.v) + (Math.abs(p.v - curV) < 1e-9 ? ' ●' : '') + '</span><span class="track">' + (isFinite(p.obj) ? '<span class="b" style="width:' + (hi > lo ? 8 + (p.obj - lo) / (hi - lo) * 92 : 60) + '%"></span>' : '') + '</span><span class="v">' + (isFinite(p.obj) ? big(p.obj) : '<span style="color:var(--bad)">' + esc(p.st.split(':')[0]) + '</span>') + '</span></div>').join('') + '</div>' + (ins ? '<p class="insight">' + ins + '</p>' : '') + '<p class="tiny mute">Bars start at the lowest value in the sweep (' + big(lo) + '), so differences look larger than they are. ● marks the current value.</p>';
  }

  // ---------- Persistence & Clipboard Helpers ----------
  function save() {
    try { localStorage.setItem('scopt-model', JSON.stringify({ tplId, state })); } catch (e) {}
  }
  function stored() {
    try { return JSON.parse(localStorage.getItem('scopt-model') || 'null'); } catch (e) { return null; }
  }
  function loadState(obj) {
    if (!obj || !obj.prep || !obj.model) throw new Error('That isn’t a model from this tool.');
    state = {
      prep: Object.assign({ filter: '', groupBy: [], aggs: [], derived: [] }, obj.prep),
      params: obj.params || [],
      model: Object.assign(clone(BLANK.model), obj.model),
      compare: obj.compare || ''
    };
    tplId = '';
    tableKey = '';
    renderAll();
    schedule(0);
  }

  const toCSV = rows => rows.map(r => r.map(v => {
    const s = v == null || (typeof v === 'number' && isNaN(v)) ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\n');

  async function copy(text, btn) {
    try {
      if (!navigator.clipboard) throw new Error('Clipboard API unavailable');
      await navigator.clipboard.writeText(text);
      flash(btn, 'Copied');
    } catch (e) {
      // Fallback for file:// or restricted browser contexts
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) { flash(btn, 'Copied'); return; }

      // Manual copy modal if both APIs are blocked
      $('dlg').querySelector('h3').textContent = 'Copy text';
      $('dlg').querySelector('p').textContent = 'Automatic copying is blocked here. Press Ctrl+C (or Cmd+C) to copy:';
      $('dlg').querySelector('[data-act="load-model"]').hidden = true;
      $('dlgTxt').value = text;
      $('dlgErr').textContent = '';
      $('dlg').showModal();
      $('dlgTxt').select();
    }
  }

  function flash(btn, t) {
    if (!btn) return;
    const o = btn.textContent;
    btn.textContent = t;
    setTimeout(() => btn.textContent = o, 1200);
  }

  // ---------- Event Listeners ----------
  document.addEventListener('focusin', e => {
    if (e.target.matches && e.target.matches('input.ex,input[data-k]')) lastFocus = e.target;
  });

  document.addEventListener('input', e => {
    const el = e.target;
    if (el.id === 'vq') { renderVars(el.value); return; }
    if (el.id === 'exF') { clearTimeout(exT); exT = setTimeout(renderExplore, 500); return; }
    if (['scName', 'swA', 'swB', 'swN'].includes(el.id)) return;
    if (el.dataset && el.dataset.k && el.tagName === 'INPUT' && el.type !== 'checkbox') {
      setPath(el.dataset.k, el.value);
      if (el.dataset.k.startsWith('params.') && el.dataset.k.endsWith('.name')) renderFieldChips();
      schedule();
    }
  });

  document.addEventListener('change', e => {
    const el = e.target;
    if (el.id === 'file') { loadFile(el.files[0]); el.value = ''; return; }
    if (el.hasAttribute('data-cmp')) { state.compare = el.value; renderResults(); save(); return; }
    if (['exD', 'exS', 'exM', 'exH'].includes(el.id)) { renderExplore(); return; }
    if (el.id === 'swP') { swDefaults(); return; }
    if (el.dataset.add === 'gb' && el.value) { state.prep.groupBy.push(el.value); renderPrep(); schedule(); return; }
    if (el.dataset.add === 'fe' && el.value) {
      const c = state.model.constraints[+el.dataset.c];
      (c.forEach = c.forEach || []).push(el.value);
      renderCons();
      schedule();
      return;
    }
    if (el.dataset.k) {
      setPath(el.dataset.k, el.type === 'checkbox' ? el.checked : el.value);
      if (el.type === 'checkbox') renderCons();
      schedule();
    }
  });

  document.addEventListener('click', e => {
    const t = e.target.closest('[data-tpl],[data-act],[data-ins]');
    if (!t) return;
    if (t.dataset.tpl) { applyTemplate(t.dataset.tpl); return; }
    if (t.dataset.ins) {
      const el = lastFocus;
      if (!el || !document.body.contains(el)) return;
      const s = el.selectionStart ?? el.value.length, en = el.selectionEnd ?? s;
      el.value = el.value.slice(0, s) + t.dataset.ins + el.value.slice(en);
      el.focus();
      el.setSelectionRange(s + t.dataset.ins.length, s + t.dataset.ins.length);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }

    const a = t.dataset.act, i = +t.dataset.i, M = state && state.model, P = state && state.prep;
    if (a === 'rm-gb') { P.groupBy.splice(i, 1); renderPrep(); schedule(); }
    else if (a === 'add-agg') { P.aggs.push({ name: 'new_' + (P.aggs.length + 1), fn: 'sum', col: store ? (store.cols.find(c => c.type === 'number') || store.cols[0]).id : '' }); renderPrep(); schedule(); }
    else if (a === 'rm-agg') { P.aggs.splice(i, 1); renderPrep(); schedule(); }
    else if (a === 'add-der') { P.derived.push({ name: 'field_' + (P.derived.length + 1), expr: '' }); renderPrep(); }
    else if (a === 'rm-der') { P.derived.splice(i, 1); renderPrep(); schedule(); }
    else if (a === 'add-par') { state.params.push({ name: 'assumption_' + (state.params.length + 1), value: '0', note: '' }); renderParams(); renderFieldChips(); }
    else if (a === 'rm-par') { state.params.splice(i, 1); renderParams(); renderFieldChips(); schedule(); }
    else if (a === 'add-con') { M.constraints.push({ name: 'Constraint ' + (M.constraints.length + 1), forEach: [], filter: '', coef: '1', sense: '<=', rhs: '' }); renderCons(); }
    else if (a === 'dup-con') { M.constraints.splice(i + 1, 0, Object.assign(clone(M.constraints[i]), { name: M.constraints[i].name + ' (copy)' })); renderCons(); schedule(); }
    else if (a === 'rm-con') { M.constraints.splice(i, 1); renderCons(); schedule(); }
    else if (a === 'rm-fe') { M.constraints[+t.dataset.c].forEach.splice(i, 1); renderCons(); schedule(); }
    else if (a === 'copy-lp') copy(built ? built.lp : '', t);
    else if (a === 'copy-model') copy(JSON.stringify(state, null, 1), t);
    else if (a === 'open-load') {
      $('dlg').querySelector('h3').textContent = 'Paste a model';
      $('dlg').querySelector('p').textContent = 'Paste JSON copied with “Copy model”.';
      $('dlg').querySelector('[data-act="load-model"]').hidden = false;
      $('dlgTxt').value = '';
      $('dlgErr').textContent = '';
      $('dlg').showModal();
    }
    else if (a === 'close-dlg') $('dlg').close();
    else if (a === 'load-model') { try { loadState(JSON.parse($('dlgTxt').value)); $('dlg').close(); } catch (err) { $('dlgErr').textContent = err.message; } }
    else if (a === 'restore') { const s = stored(); if (s) { loadState(s.state); tplId = s.tplId || ''; renderTemplates(); } }
    else if (a === 'copy-rec') copy($('rec').innerText, t);
    else if (a === 'save-scen') saveScen();
    else if (a === 'rm-scen') { scen.splice(i, 1); try { localStorage.setItem('scopt-scen', JSON.stringify(scen)); } catch (e) {} renderScen(); }
    else if (a === 'sweep') runSweep(t);
    else if (a === 'to-res') $('results').scrollIntoView({ behavior: 'smooth' });
    else if (a === 'copy-cons' && last) copy(toCSV([['constraint', 'group', 'used', 'sign', 'limit', 'slack', 'binding', 'shadow_price']].concat(last.res.rows.map(r => [r.name, r.label, r.lhs, r.sense, r.rhs, r.slack, r.binding ? 'yes' : 'no', r.dual]))), t);
    else if (a === 'copy-vars' && last) copy(toCSV([table.fields.concat([state.model.varLabel || 'x', 'objective_coef', 'reduced_cost'])].concat(table.rows.map((r, k) => table.fields.map(f => r[f]).concat([last.res.x[k], built.obj[k], last.res.rc[k]])))), t);
  });

  const drop = $('drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) loadFile(f); });

  // ---------- Bootstrap ----------
  if (stored()) $('restoreBtn').hidden = false;
  renderScen();
  applyTemplate(TPL[0].id);
  loadSolver().then(() => schedule(0));
  loadSample();
})();