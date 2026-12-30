// Prix d'achat séparés de la bibliothèque : une facture fournisseur validée ne crée plus d'article, ses lignes vont dans
// « Prix d'achat » (recherche serveur) ; rangement des anciens articles automatiques (récupérables) ; reprise d'un prix
// comme déboursé d'un article créé à la main. Données 100 % fictives.
const { chromium } = require('playwright');
const BASE = process.env.BP_URL || 'http://127.0.0.1:8081';
(async () => {
  let failed = 0; const check = (l, ok, d) => { console.log(`  ${ok ? '✔' : '✘'} ${l}${d ? ` – ${d}` : ''}`); if (!ok) failed++; };
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1400, height: 900 }, bypassCSP: true })).newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.goto(BASE + '/'); await p.fill('input[name=email]', 'admin@test.madibu.local'); await p.fill('input[name=password]', 'Admin-Test-2026'); await p.click('button[type=submit]');
  await p.waitForFunction('typeof S !== "undefined" && S.ready', null, { timeout: 30000 });
  const N = (t) => String(t).replace(/[\s\u00a0\u202f]+/g, ' ');
  const ids = await p.evaluate(async () => {
    const sup = await persist('contact', { data: { kind: 'fournisseur', company: 'Négoce Fictif Zèbre' } });
    const sup2 = await persist('contact', { data: { kind: 'fournisseur', company: 'Dépôt Fictif Okapi' } });
    // anciens articles créés automatiquement (avant la v191) : un depuis facture, un utilisé dans un ouvrage, un depuis devis, un manuel
    const h = { d: '2026-03-02', p: 12.5, s: sup.id, e: null };
    const a1 = await persist('article', { data: { name: 'Colle carrelage fictive Zèbre', kind: 'mat', unit: 'sac', cost: 12.5, auto: true, supplierId: sup.id, supplierRef: 'ZB-77', buy: h, priceHist: [h, { ...h, d: '2026-01-10', p: 11.9 }] } });
    const a2 = await persist('article', { data: { name: 'Vis inox fictive', kind: 'mat', unit: 'bte', cost: 8, auto: true, priceHist: [{ d: '2026-02-01', p: 8, s: sup.id }] } });
    await persist('article', { data: { name: 'Ouvrage fictif fixation', kind: 'ouvrage', unit: 'u', components: [{ articleId: a2.id, qty: 1 }] } });
    await persist('article', { data: { name: 'Pose fictive de plinthes', kind: 'mo', unit: 'ml', price: 9, fromQuote: 'D-FICT-1' } });
    await persist('article', { data: { name: 'Mon article manuel fictif', kind: 'mat', unit: 'u', cost: 3, manual: true } });
    // facture d'achat validée avec 2 lignes : passe par l'enregistrement normal
    const e = await persist('expense', { data: { supplierId: sup2.id, date: '2026-11-20', ref: 'FA-FICT-1', status: 'avalider', amount: 150, vat: 21,
      items: [{ name: 'Plaque de plâtre fictive BA13', ref: 'OK-13', unit: 'pce', qty: 10, price: 6.4 }, { name: 'Rail métallique fictif', unit: 'm', qty: 30, price: 1.2 }] } });
    return { sup: sup.id, sup2: sup2.id, a1: a1.id, a2: a2.id, e: e.id };
  });
  const before = await p.evaluate(() => db.list('article').then((l) => l.length));
  const r1 = await p.evaluate(async (id) => { const e = await db.get('expense', id); return learnPrices(e, { quiet: true }); }, ids.e);
  const after = await p.evaluate(() => db.list('article').then((l) => l.length));
  check('facture validée : 2 lignes dans les prix d\'achat, aucun article ajouté à la bibliothèque', r1.n === 2 && after === before, `${r1.n} / ${before}→${after}`);
  const again = await p.evaluate(async (id) => { const e = await db.get('expense', id); await learnPrices(e, { quiet: true }); return api('GET', 'buyprices&limit=500'); }, ids.e);
  check('facture relue : pas de doublon', again.rows.filter((x) => x.expense_id === ids.e).length === 2, JSON.stringify(again.rows.map((x) => x.name)));
  const flag = await p.evaluate(async (id) => (await db.get('expense', id)).data.bpDone, ids.e);
  check('facture marquée comme lue (sans changer sa version)', !!flag);
  // page Prix d'achat : recherche sans accents, sur plusieurs mots
  await p.goto(`${BASE}/#/buyprices`); await p.waitForSelector('[data-q]');
  await p.fill('[data-q]', 'platre ba13'); await p.waitForFunction(() => { const r = [...document.querySelectorAll('[data-tbl] tbody tr')]; return r.length >= 1 && r.every((x) => /BA13/.test(x.textContent)) && /Dernier prix/.test(document.querySelector('[data-sum]').textContent); }, null, { timeout: 8000 });
  const sum = N(await p.textContent('[data-sum]'));
  check('recherche « platre ba13 » : dernier prix 6,40 chez Dépôt Fictif Okapi', /Dernier prix payé ?6,40/.test(sum) && /Okapi/.test(sum), sum.slice(0, 200));
  // + Bibliothèque : article prérempli, enregistré à la main
  await p.click('[data-tolib]'); await p.waitForSelector('.modal input[name=name]');
  check('« + Bibliothèque » : désignation et déboursé repris', (await p.inputValue('.modal input[name=name]')).includes('BA13') && /6[.,]4/.test(await p.inputValue('.modal input[name=cost]')));
  await p.click('.modal [data-save]'); await p.waitForTimeout(600);
  const art = await p.evaluate(() => db.list('article').then((l) => l.find((a) => /BA13/.test(a.data.name))));
  check('article créé à la main : marqué « manuel »', art && art.data.manual === true && art.data.supplierId > 0, JSON.stringify(art && art.data).slice(0, 200));
  // bibliothèque : bandeau + rangement
  await p.goto(`${BASE}/#/library`); await p.waitForSelector('[data-libauto]');
  check('bibliothèque : bandeau « créés automatiquement » (2 articles : le composant d’ouvrage n’est pas compté)', /2 article\(s\)/.test(await p.textContent('[data-libauto]')), await p.textContent('[data-libauto]'));
  await p.click('[data-act=clean2]'); await p.waitForSelector('.modal [data-go]');
  const mt = N(await p.$$eval('.modal', (l) => l[l.length - 1].textContent));
  check('rangement : 1 depuis factures (2 prix), 1 depuis devis, 1 gardé (utilisé dans un ouvrage)', /1 article\(s\) créé\(s\) automatiquement/.test(mt) && /\(2\)/.test(mt) && /1 article\(s\) repris des postes/.test(mt) && /1 article\(s\) automatique\(s\) utilisé\(s\)/.test(mt), mt.slice(0, 400));
  await p.check('.modal [data-c=quotes]'); await p.click('.modal [data-go]');
  await p.waitForFunction(() => !document.querySelector('[data-libauto]') && document.querySelector('.dt tbody'), null, { timeout: 8000 });
  const names = await p.evaluate(() => db.list('article').then((l) => l.map((a) => a.data.name)));
  check('après rangement : restent l\'ouvrage, son composant, l\'article manuel et le nouvel article', names.length === 4 && names.includes('Vis inox fictive') && names.includes('Mon article manuel fictif') && !names.includes('Colle carrelage fictive Zèbre') && !names.includes('Pose fictive de plinthes'), names.join(' | '));
  const kept = await p.evaluate(() => api('GET', 'buyprices&q=colle zebre'));
  check('prix payés de l\'article rangé gardés dans les prix d\'achat (2)', kept.rows.length === 2 && kept.rows[0].price === 12.5 && kept.rows[0].ref === 'ZB-77', JSON.stringify(kept.rows));
  // article : prix d'achat proposés pendant la frappe, « Utiliser » remplit le déboursé
  await p.click('[data-act=new]'); await p.waitForSelector('.modal input[name=name]');
  await p.fill('.modal input[name=name]', 'Rail métallique'); await p.waitForSelector('.modal [data-bpuse]', { timeout: 8000 });
  await p.click('.modal [data-bpuse]');
  check('nouvel article : prix d\'achat trouvé, « Utiliser » → déboursé 1,20', /1[.,]2/.test(await p.inputValue('.modal input[name=cost]')), await p.inputValue('.modal input[name=cost]'));
  await p.click('.modal [data-close]');
  // annuler le rangement
  await p.click('[data-act=clean]'); await p.waitForSelector('.modal [data-restore]'); await p.click('.modal [data-restore]'); await p.waitForTimeout(800);
  const back = await p.evaluate(() => db.list('article').then((l) => l.length));
  const kept2 = await p.evaluate(() => api('GET', 'buyprices&q=colle zebre'));
  check('annuler le rangement : les 2 articles reviennent, sans prix en double', back === 6 && kept2.rows.length === 0, `${back} / ${kept2.rows.length}`);
  // facture supprimée : ses prix d'achat partent avec elle
  const gone = await p.evaluate(async (id) => { await db.del('expense', id); return api('GET', 'buyprices&q=platre'); }, ids.e);
  check('facture supprimée : ses lignes retirées des prix d\'achat', gone.rows.length === 0, JSON.stringify(gone.rows));
  check('aucune erreur JavaScript', !errs.length, errs.join(' | '));
  await b.close();
  console.log(failed ? `\n${failed} échec(s)` : '\nPrix d\'achat et bibliothèque : tout est OK');
  process.exit(failed ? 1 : 0);
})();
