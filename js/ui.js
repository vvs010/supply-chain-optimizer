const $ = id => document.getElementById(id);

export function initUI(onTabChange) {
  // 1. Mobile stacked-table cell labels
  new MutationObserver(() => {
    for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
      let i = 0, p = c;
      while ((p = p.previousElementSibling)) i += p.colSpan;
      c.dataset.l = c.closest('table')?.rows[0]?.cells[i]?.textContent || '';
    }
  }).observe(document, { childList: true, subtree: true });

  // 2. Light / Dark theme toggle
  const root = document.documentElement;
  const savedTheme = localStorage.getItem('scopt-theme');
  if (savedTheme) root.dataset.theme = savedTheme;

  function updateThemeBtn() {
    const dark = root.dataset.theme === 'dark' ||
      (!root.dataset.theme && window.matchMedia('(prefers-color-scheme: dark)').matches);
    $('themeToggle').textContent = dark ? '☀ Light' : '☾ Dark';
  }
  updateThemeBtn();

  $('themeToggle').addEventListener('click', () => {
    const isDark = root.dataset.theme === 'dark' ||
      (!root.dataset.theme && window.matchMedia('(prefers-color-scheme: dark)').matches);
    root.dataset.theme = isDark ? 'light' : 'dark';
    localStorage.setItem('scopt-theme', root.dataset.theme);
    updateThemeBtn();
  });

  // 3. Pudding.cool scrollytelling beat observer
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

  // 4. Sticky chapter bar scroll-spy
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

  // 5. Results panel tabs
  document.querySelectorAll('[data-rtab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.rtab;
      setResTab(tab);
      if (onTabChange) onTabChange(tab);
    });
  });
}

export function setResTab(tab) {
  document.querySelectorAll('[data-rtab]').forEach(b => b.setAttribute('aria-selected', b.dataset.rtab === tab));
  $('rPlan').hidden = tab !== 'plan';
  $('rCons').hidden = tab !== 'cons';
  $('rVars').hidden = tab !== 'vars';
}

export function flash(btn, text) {
  if (!btn) return;
  const orig = btn.textContent;
  btn.textContent = text;
  setTimeout(() => { btn.textContent = orig; }, 1200);
}

export async function copyText(text, btn) {
  try {
    if (!navigator.clipboard) throw new Error('Clipboard API unavailable');
    await navigator.clipboard.writeText(text);
    flash(btn, 'Copied');
  } catch (e) {
    // Fallback for local file:// or restricted browser contexts
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (ok) { flash(btn, 'Copied'); return; }

    // Manual copy modal if both methods are blocked
    const dlg = $('dlg');
    dlg.querySelector('h3').textContent = 'Copy text';
    dlg.querySelector('p').textContent = 'Automatic copying is blocked here. Press Ctrl+C (or Cmd+C) to copy:';
    dlg.querySelector('[data-act="load-model"]').hidden = true;
    $('dlgTxt').value = text;
    $('dlgErr').textContent = '';
    dlg.showModal();
    $('dlgTxt').select();
  }
}

export function openPasteDialog() {
  const dlg = $('dlg');
  dlg.querySelector('h3').textContent = 'Paste a model';
  dlg.querySelector('p').textContent = 'Paste JSON copied with “Copy model”.';
  dlg.querySelector('[data-act="load-model"]').hidden = false;
  $('dlgTxt').value = '';
  $('dlgErr').textContent = '';
  dlg.showModal();
}