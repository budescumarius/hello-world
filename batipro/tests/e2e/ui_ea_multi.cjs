// État d'avancement regroupant PLUSIEURS devis acceptés du même chantier : un chapitre par devis, chaque devis garde son cumul
// (aussi quand deux devis ont les mêmes identifiants de lignes, ex. devis dupliqué), solde d'un devis = sa part seulement.
// Données 100 % fictives.
const { chromium } = require('playwright');
const BASE = process.env.BP_URL || 'http://127.0.0.1:8081';
(async () => {
  let failed = 0; const check = (l, ok, d) => { console.log(`  ${ok ? '✔' : '✘'} ${l}${d ? ` – ${d}` : ''}`); if (!ok) failed++; };
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1400, height: 900 }, bypassCSP: true })).newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.goto(BASE + '/'); await p.fill('input[name=email]', 'admin@test.madibu.local'); await p.fill('input[name=password]', 'Admin-Test-2026'); await p.click('button[type=submit]');
  await p.waitForFunction('typeof S !== "undefined" && S.ready', null, { timeout: 30000 });
  const ids = await p.evaluate(async () => {
    const cli = await persist('contact', { data: { kind: 'client', company: 'Client Multi-devis Fictif' } });
    const pr = await persist('project', { data: { name: 'Transformation fictive multi-devis', status: 'encours', clientId: cli.id } });
    const L = (id, desc, qty, price) => ({ id, kind: 'item', desc, unit: 'm²', qty, price, vat: 21, type: 'mo' });
    const q1 = await persist('quote', { project_id: pr.id, data: { clientId: cli.id, status: 'accepte', title: 'Gros œuvre', date: today(), lines: [{ id: 't1', kind: 'title', desc: 'Maçonnerie' }, L('x1', 'Murs fictifs', 10, 100)] } });
    const q2 = await persist('quote', { project_id: pr.id, data: { clientId: cli.id, status: 'accepte', title: 'Finitions', date: today(), lines: [{ id: 't1', kind: 'title', desc: 'Peinture' }, L('x1', 'Peinture fictive', 5, 200)] } });
    const q3 = await persist('quote', { project_id: pr.id, data: { clientId: cli.id, status: 'accepte', title: 'Électricité', date: today(), lines: [L('e1', 'Prises fictives', 4, 50)] } });
    // EA1 déjà émis sur le seul devis 1 : 50 %
    await persist('invoice', { project_id: pr.id, data: { kind: 'situation', status: 'emise', situationNo: 1, ref: 'EA1', quoteId: q1.id, clientId: cli.id, date: today(),
      progressRows: [{ lineId: 't1', kind: 'title', level: 1, desc: 'Maçonnerie' }, { lineId: 'x1', kind: 'item', desc: 'Murs fictifs', unit: 'm²', qty: 10, price: 100, vat: 21, prev: 0, cum: 50 }],
      lines: [{ id: 'a', kind: 'item', srcId: 'x1', desc: 'Murs fictifs', unit: 'm²', qty: 5, price: 100, vat: 21 }] } });
    return { pid: pr.id, q1: q1.id, q2: q2.id, q3: q3.id, n1: q1.number, n2: q2.number };
  });
  await p.goto(`${BASE}/#/project/${ids.pid}/progress`); await p.waitForSelector('[data-act=nea]');
  await p.click('[data-act=nea]'); await p.waitForSelector('.modal [data-q="0"]');
  const nq = (await p.$$('.modal [data-q]')).length;
  check('choix : les 3 devis acceptés du chantier, cases à cocher', nq === 3, String(nq));
  // devis 1 + devis 2
  const labels = await p.$$eval('.modal label.row', (l) => l.map((x) => x.textContent));
  const idx = (n) => labels.findIndex((t) => t.includes(n));
  for (const n of [ids.n1, ids.n2]) await p.check(`.modal [data-q="${idx(n)}"]`);
  const N = (t) => String(t).replace(/[\s\u00a0\u202f]+/g, ' ');
  check('total du marché coché affiché (1 000 + 1 000)', /2 devis · marché 2 000,00/.test(N(await p.textContent('.modal [data-qsum]'))), await p.textContent('.modal [data-qsum]'));
  await p.click('.modal [data-ok]'); await p.waitForSelector('.modal [data-all="100"]');
  const head = N(await p.$$eval('.modal', (l) => l[l.length - 1].textContent));
  check('un seul état : EA2, un chapitre par devis', /EA2/.test(head) && head.includes(`Devis ${ids.n1} – Gros œuvre`) && head.includes(`Devis ${ids.n2} – Finitions`) && /Un seul état d'avancement pour 2 devis/.test(head), head.slice(0, 260));
  const prevs = await p.$$eval('.modal .pg-row', (rs) => rs.map((r) => r.textContent.replace(/\s+/g, ' ')));
  check('cumul propre à chaque devis (même id de ligne) : devis 1 déjà 50 %, devis 2 à 0 %', /Déjà fait \(états précédents\) 50 %/.test(N(prevs[0])) && /Déjà fait \(états précédents\) 0 %/.test(N(prevs[1])), prevs.join(' | ').slice(0, 300));
  await p.click('.modal [data-all="100"]');
  check('tout terminer : 500 (reste devis 1) + 1 000 (devis 2) = 1 500', /1.500,00/.test((await p.textContent('.modal [data-t1]')).replace(/\s/g, '.')), await p.textContent('.modal [data-t1]'));
  await p.click('.modal [data-ok]'); await p.waitForURL(/#\/invoice\/\d+/);
  const r = await p.evaluate(async (ids) => {
    const id = +location.hash.match(/invoice\/(\d+)/)[1]; const inv = await db.get('invoice', id); const all = await db.list('invoice');
    return { qids: inv.data.quoteIds, q: inv.data.quoteId, base: totals(inv.data).base, src: inv.data.lines.filter((l) => l.kind === 'item').map((l) => l.srcId),
      p1: prevProgress(all, 'x1', null, ids.q1), p2: prevProgress(all, 'x1', null, ids.q2), part1: invBaseFor(inv, ids.q1)['21'], part2: invBaseFor(inv, ids.q2)['21'] };
  }, ids);
  check('facture : quoteIds des 2 devis, 1 500 HT, lignes repérées « devis:ligne »', JSON.stringify(r.qids) === JSON.stringify([ids.q1, ids.q2]) && r.base === 1500 && r.src.join() === `${ids.q1}:x1,${ids.q2}:x1`, JSON.stringify(r));
  check('après cet état : devis 1 et devis 2 à 100 % chacun', r.p1 === 100 && r.p2 === 100);
  check('part de chaque devis dans l\'état (pour son solde) : 500 / 1 000', r.part1 === 500 && r.part2 === 1000, `${r.part1} / ${r.part2}`);
  // état suivant sur le seul devis 2 : repart de 100 %
  const single = await p.evaluate(async (ids) => { const q2 = await db.get('quote', ids.q2); const prev = (await db.list('invoice')).filter((i) => invOfQuotes(i, [q2.id])); return prev.length; }, ids);
  check('le devis 2 voit l\'état regroupé dans ses factures', single === 1);
  await p.goto(`${BASE}/#/project/${ids.pid}/progress`); await p.waitForSelector('.dt tbody tr');
  check('liste des états : colonne Devis « n1 + n2 »', (await p.textContent('.dt tbody')).includes(`${ids.n1} + ${ids.n2}`));
  check('aucune erreur JavaScript', !errs.length, errs.join(' | '));
  await b.close();
  console.log(failed ? `\n${failed} échec(s)` : '\nÉtat d\'avancement multi-devis : tout est OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
