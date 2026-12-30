// Test de volume : temps d'ouverture de chaque page et données téléchargées (base remplie par seed.php, données fictives).
// Usage : node tests/perf/measure.cjs [pages séparées par des virgules]
const { chromium } = require('playwright');
const BASE = process.env.BP_URL || 'http://127.0.0.1:8081';
const LIMIT = +(process.env.LIMIT || 90000);
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, bypassCSP: true });
  const p = await ctx.newPage();
  let calls = [];
  p.on('requestfinished', async (r) => {
    if (!r.url().includes('api.php')) return;
    const t = r.timing(); let size = 0;
    try { size = (await r.sizes()).responseBodySize; } catch (e) { /* */ }
    calls.push({ u: decodeURIComponent(r.url().split('r=')[1] || ''), ms: Math.round(t.responseEnd), kb: Math.round(size / 1024) });
  });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  let t0 = Date.now();
  await p.goto(BASE + '/'); await p.fill('input[name=email]', 'admin@test.madibu.local'); await p.fill('input[name=password]', 'Admin-Test-2026');
  calls = []; t0 = Date.now(); await p.click('button[type=submit]');
  await p.waitForFunction('typeof S !== "undefined" && S.ready', null, { timeout: LIMIT });
  const ids = await p.evaluate(async () => { const r = await api('GET', 'items/project&last=1'); const q = await api('GET', 'items/quote&last=1&lite=1'); const i = await api('GET', 'items/invoice&last=1&lite=1'); return { p: r[0].id, q: q[0].id, i: i[0].id }; });
  const routes = (process.argv[2] || ['dashboard', 'quotes', `quote/${ids.q}`, 'invoices', `invoice/${ids.i}`, 'progress', 'payments', 'expenses', 'buyprices', 'orders/fournisseur', 'projects', `project/${ids.p}`, 'contacts/client', 'library', 'crew', 'hr/timesheets', 'planning/projects', 'tasks', 'stats', 'export', 'pilotage/vue'].join(',')).split(',');
  const res = [{ page: 'connexion', ms: Date.now() - t0, kb: calls.reduce((a, c) => a + c.kb, 0), n: calls.length, slow: calls.sort((a, c) => c.ms - a.ms).slice(0, 2) }];
  console.log(`connexion : ${res[0].ms} ms`);
  for (const r of routes) {
    calls = []; errs.length = 0; t0 = Date.now(); let to = false;
    // ouverture à froid (comme le matin) : page rechargée, aucune liste en mémoire
    await p.goto('about:blank'); calls = []; t0 = Date.now();
    await p.goto(`${BASE}/#/${r}`);
    try {
      await p.waitForFunction('typeof S !== "undefined" && S.ready', null, { timeout: LIMIT });
      await p.waitForLoadState('networkidle', { timeout: LIMIT });
      await p.waitForFunction(() => !document.querySelector('.spinner,.loading'), null, { timeout: LIMIT });
    } catch (e) { to = true; }
    const ms = Date.now() - t0; const heap = await p.evaluate(() => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0)).catch(() => 0);
    const row = { page: r, ms, timeout: to, kb: calls.reduce((a, c) => a + c.kb, 0), n: calls.length, heap, slow: [...calls].sort((a, c) => c.ms - a.ms).slice(0, 3), err: errs.slice(0, 2) };
    res.push(row);
    process.stdout.write('');console.log(`${r.padEnd(22)} ${String(ms).padStart(7)} ms ${to ? 'TIMEOUT ' : ''}${String(row.kb).padStart(8)} Ko  ${row.n} appels  mémoire ${heap} Mo  | ${row.slow.map((c) => `${c.u.slice(0, 40)} ${c.ms}ms ${c.kb}Ko`).join(' ; ')}${row.err.length ? ' | ERREUR ' + row.err.join(' / ') : ''}`);
    // page suivante depuis une page « propre » (le cache de 30 s des listes reste, comme en vrai)
  }
  require('fs').writeFileSync(process.env.OUT || '/tmp/perf.json', JSON.stringify(res, null, 1));
  await b.close();
})();
