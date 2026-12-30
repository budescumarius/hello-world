// Gros volumes : les listes ne chargent que l'année en cours + la précédente + tout ce qui est encore ouvert
// (« horizon »), « Tout l'historique » à la demande ; factures d'achat sans leurs lignes dans les listes ;
// bibliothèque rangée en 5 catégories. Données 100 % fictives.
const { chromium } = require('playwright');
const BASE = process.env.BP_URL || 'http://127.0.0.1:8081';
(async () => {
  let failed = 0; const check = (l, ok, d) => { console.log(`  ${ok ? '✔' : '✘'} ${l}${d ? ` – ${d}` : ''}`); if (!ok) failed++; };
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1400, height: 900 }, bypassCSP: true })).newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.goto(BASE + '/'); await p.fill('input[name=email]', 'admin@test.madibu.local'); await p.fill('input[name=password]', 'Admin-Test-2026'); await p.click('button[type=submit]');
  await p.waitForFunction('typeof S !== "undefined" && S.ready', null, { timeout: 30000 });
  const hz = await p.evaluate(() => S.horizon);
  check('horizon connu (1er janvier de l\'an dernier)', /^\d{4}-01-01$/.test(hz || ''), hz);
  const ids = await p.evaluate(async () => {
    const cl = await persist('contact', { data: { kind: 'client', company: 'Client Fictif Volume' } });
    const line = { id: 'l1', kind: 'item', desc: 'Travaux fictifs', qty: 1, unit: 'u', price: 1000, vat: 21 };
    // facture ancienne payée (hors horizon), facture ancienne impayée (reste visible), facture récente
    const old = await persist('invoice', { data: { clientId: cl.id, date: '2015-03-10', status: 'emise', lines: [line], payments: [{ date: '2015-04-01', amount: 1210 }] } });
    const due = await persist('invoice', { data: { clientId: cl.id, date: '2015-05-10', status: 'emise', lines: [line], payments: [] } });
    const now = await persist('invoice', { data: { clientId: cl.id, date: today(), status: 'emise', lines: [line], payments: [] } });
    const sup = await persist('contact', { data: { kind: 'fournisseur', company: 'Fournisseur Fictif Volume' } });
    const e = await persist('expense', { data: { supplierId: sup.id, date: today(), ref: 'FV-1', status: 'validee', amount: 50, items: [{ name: 'Sac fictif', qty: 2, price: 25 }] } });
    return { old: old.id, due: due.id, now: now.id, e: e.id };
  });
  const seen = await p.evaluate(async () => { dbcClear(); return (await db.list('invoice', { lite: true })).map((i) => i.id); });
  check('liste : facture ancienne soldée masquée', !seen.includes(ids.old));
  check('liste : facture ancienne impayée toujours visible', seen.includes(ids.due));
  check('liste : facture récente visible', seen.includes(ids.now));
  const all = await p.evaluate(async () => { dbcClear(); return (await db.list('invoice', { lite: true, all: true })).map((i) => i.id); });
  check('« Tout l\'historique » : facture ancienne retrouvée', all.includes(ids.old));
  const one = await p.evaluate((id) => db.get('invoice', id).then((x) => x && x.id), ids.old);
  check('facture ancienne ouverte directement', one === ids.old);
  // bandeau d'historique sur la liste des factures, bascule « Tout l'historique »
  await p.goto(`${BASE}/#/invoices`); await p.waitForSelector('[data-histall]', { timeout: 15000 });
  await p.click('[data-histall]'); await p.waitForTimeout(1500);
  const on = await p.evaluate(() => S.histAll);
  check('bandeau : « Tout l\'historique » activé', on === true);
  await p.click('[data-histall]'); await p.waitForTimeout(800);
  // factures d'achat : la liste est allégée, la fiche est complète
  const ex = await p.evaluate(async (id) => { dbcClear(); const l = await db.list('expense', { lite: true }); const x = l.find((e) => e.id === id); const f = await db.get('expense', id); return { lite: !!(x && x.data._lite && !x.data.items), n: x && x.data._items, full: (f.data.items || []).length, amount: x && x.data.amount }; }, ids.e);
  check('achat en liste : sans ses lignes, montant présent', ex.lite && ex.n === 1 && +ex.amount === 50, JSON.stringify(ex));
  check('achat ouvert : lignes complètes', ex.full === 1);
  // bibliothèque : 5 catégories, catégorie devinée, filtre, classement groupé
  const lib = await p.evaluate(async () => {
    const a = await persist('article', { data: { name: 'Béton fictif C25/30', kind: 'mat', unit: 'm³', cost: 100, manual: true, lot: guessLot('Béton fictif C25/30') } });
    const b2 = await persist('article', { data: { name: 'Câble électrique fictif 3G2,5', kind: 'mat', unit: 'm', cost: 1, manual: true } });
    return { a: a.id, b: b2.id, lots: Object.keys(LOTS).length, g1: guessLot('Tuile fictive'), g2: guessLot('Peinture fictive mate'), g3: guessLot('Pavé fictif allée') };
  });
  check('5 catégories', lib.lots === 5);
  check('catégorie devinée : tuile → toiture, peinture → finitions, pavé → extérieurs', lib.g1 === 'tf' && lib.g2 === 'fin' && lib.g3 === 'ext', `${lib.g1} ${lib.g2} ${lib.g3}`);
  await p.goto(`${BASE}/#/library`); await p.waitForSelector('text=Gros œuvre', { timeout: 15000 });
  await p.click('.chip:has-text("Gros œuvre")'); await p.waitForTimeout(500);
  const rows = await p.$$eval('table tbody tr', (r) => r.map((x) => x.textContent));
  check('filtre « Gros œuvre » : le béton seulement', rows.some((t) => /Béton fictif/.test(t)) && !rows.some((t) => /Câble électrique/.test(t)), `${rows.length} ligne(s)`);
  await p.click('text=Classer'); await p.waitForSelector('.modal', { timeout: 5000 });
  const prop = await p.textContent('.modal');
  check('« Classer » propose Techniques pour le câble', /Câble électrique fictif/.test(prop));
  await p.click('.modal button.primary'); await p.waitForTimeout(1500);
  const lotB = await p.evaluate((id) => { dbcClear(); return db.get('article', id).then((x) => x.data.lot); }, lib.b);
  check('câble classé en Techniques', lotB === 'tech', lotB);
  // statistiques : la page s'ouvre (regroupement par chantier)
  await p.goto(`${BASE}/#/stats`); await p.waitForSelector('#ptbl', { timeout: 30000 });
  check('statistiques affichées', true);
  check('aucune erreur JavaScript', errs.length === 0, errs.join(' | '));
  await b.close();
  console.log(failed ? `✘ ${failed} échec(s)` : '✔ volume / horizon / catégories OK');
  process.exit(failed ? 1 : 0);
})();
