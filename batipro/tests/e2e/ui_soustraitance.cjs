// Sous-traitance : postes du devis client -> proposition de prix au sous-traitant (prix modifiés) -> acceptée = bon de commande
// -> factures d'avancement du sous-traitant sur ce bon de commande. Données 100 % fictives.
const { chromium } = require('playwright');
const BASE = process.env.BP_URL || 'http://127.0.0.1:8081';
(async () => {
  let failed = 0; const check = (l, ok, d) => { console.log(`  ${ok ? '✔' : '✘'} ${l}${d ? ` – ${d}` : ''}`); if (!ok) failed++; };
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1400, height: 900 }, bypassCSP: true })).newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(BASE + '/'); await p.fill('input[name=email]', 'admin@test.madibu.local'); await p.fill('input[name=password]', 'Admin-Test-2026'); await p.click('button[type=submit]');
  await p.waitForFunction('typeof S !== "undefined" && S.ready', null, { timeout: 30000 });
  const ids = await p.evaluate(async () => {
    const cli = await persist('contact', { data: { kind: 'client', company: 'Client Fictif ST SA' } });
    const sub = await persist('contact', { data: { kind: 'soustraitant', company: 'Carrelage Fictif SRL', email: 'carrelage@example.invalid' } });
    const pr = await persist('project', { data: { name: 'Chantier sous-traitance (fictif)', status: 'encours', clientId: cli.id } });
    const q = await persist('quote', { project_id: pr.id, data: { clientId: cli.id, status: 'accepte', title: 'Rénovation fictive', date: today(), lines: [
      { id: 'l1', kind: 'item', desc: 'Carrelage sol', unit: 'm²', qty: 10, price: 100, vat: 21, type: 'st' },
      { id: 'l2', kind: 'item', desc: 'Plinthes', unit: 'm', qty: 4, price: 50, vat: 21, type: 'st' },
      { id: 'l3', kind: 'item', desc: 'Peinture (non sous-traitée)', unit: 'm²', qty: 1, price: 300, vat: 21, type: 'mo' }] } });
    return { pid: pr.id, sub: sub.id, q: q.id };
  });
  await p.goto(`${BASE}/#/project/${ids.pid}/orders`); await p.waitForSelector('[data-act=sub]');
  await p.click('[data-act=sub]'); await p.waitForSelector('.modal [data-tbl] table');
  await p.selectOption('.modal [data-sub]', String(ids.sub));
  await p.check('.modal [data-c="0"]'); await p.check('.modal [data-c="1"]');
  await p.fill('.modal [data-pct]', '70'); await p.click('.modal [data-apply]');
  const p0 = await p.inputValue('.modal [data-p="0"]'); const p2 = await p.inputValue('.modal [data-p="2"]');
  check('prix proposé = 70 % du prix client sur les postes cochés seulement', p0.replace(/\s/g, '') === '70,00' && p2.replace(/\s/g, '') === '240,00', `${p0} / ${p2}`);
  await p.fill('.modal [data-p="1"]', '45'); await p.waitForTimeout(100);
  const sum = await p.textContent('.modal [data-sum]');
  check('total proposé et marge calculés (client 1 200 – proposé 880 = 320)', /880,00/.test(sum) && /320,00/.test(sum), sum.replace(/\s+/g, ' '));
  await p.click('.modal [data-ok]'); await p.waitForURL(/#\/order\/\d+/); await p.waitForSelector('[data-accept]');
  const oid = +p.url().match(/order\/(\d+)/)[1];
  let o = await p.evaluate((id) => db.get('order', id), oid);
  check('proposition créée : sous-traitant, statut « proposition », 2 postes à prix modifiés', o.data.kind === 'soustraitant' && o.data.status === 'proposition' && o.data.lines.length === 2 && o.data.lines[1].price === 45 && o.data.lines[0].srcLineId === 'l1' && +o.data.supplierId === ids.sub);
  check('page : « Proposition de prix » et marge affichée', /Proposition de prix/.test(await p.textContent('h1')) && /marge 320,00/.test((await p.textContent('.hint-box.warn')).replace(/\s/g, ' ').replace(/ /g, ' ')));
  const lbl = await p.evaluate((d) => docLabel('order', d, { orderTitle: 'Bon de commande' }), o.data);
  check('document envoyé titré « Proposition de prix – sous-traitance »', lbl === 'Proposition de prix – sous-traitance', lbl);
  await p.click('[data-accept]'); await p.waitForSelector('[data-subprog] [data-prog]');
  o = await p.evaluate((id) => db.get('order', id), oid);
  check('acceptée : devient automatiquement un bon de commande (confirmée)', o.data.status === 'confirmee' && !!o.data.acceptedAt && lbl !== (await p.evaluate((d) => docLabel('order', d, { orderTitle: 'Bon de commande' }), o.data)));
  // facture d'avancement n° 1 : 50 % partout -> 440 HT
  await p.click('[data-subprog] [data-prog]'); await p.waitForSelector('.modal [data-gl]');
  await p.fill('.modal [data-gl]', '50'); await p.click('.modal [data-glok]');
  check('avancement 50 % = 440,00 HT', /440,00/.test(await p.textContent('.modal [data-sum]')));
  await p.click('.modal [data-ok]'); await p.waitForURL(/#\/purchase\/new/); await p.waitForSelector('[data-orderlink]');
  check('facture d\'achat préremplie, liée au bon de commande (avancement n° 1)', /avancement n° 1/.test(await p.textContent('[data-orderlink]')) && /Avancement n° 1/.test(await p.inputValue('[name=desc]')));
  // facture enregistrée (montant HT 440, autoliquidation)
  const e1 = await p.evaluate(async ([oid, sub, pid]) => (await persist('expense', { project_id: pid, data: { ref: 'CF-1', date: today(), supplierId: sub, category: 'st', amount: 440, vat: 0, ttc: 440, vatLines: [{ rate: 0, amount: 0 }], status: 'validee', orderId: oid, orderSitNo: 1, orderProg: { [(await db.get('order', oid)).data.lines[0].id]: 50, [(await db.get('order', oid)).data.lines[1].id]: 50 } } })).id, [oid, ids.sub, ids.pid]);
  await p.goto(`${BASE}/#/order/${oid}`); await p.waitForSelector('[data-subprog] [data-exp]');
  const card = (await p.textContent('[data-subprog]')).replace(/\s/g, ' ');
  check('carte d\'avancement : déjà facturé 440, reste 440, 50 %', /Déjà facturé HT\s*440,00/.test(card.replace(/ /g, ' ')) && /Reste à facturer HT\s*440,00/.test(card.replace(/ /g, ' ')) && /CF-1/.test(card), card.slice(0, 300));
  // facture n° 2 : le déjà facturé est repris, on monte à 100 % -> 440
  await p.click('[data-subprog] [data-prog]'); await p.waitForSelector('.modal [data-pc="0"]');
  check('n° 2 : avancement précédent repris (50 %)', /^50/.test(await p.inputValue('.modal [data-pc="0"]')) && /n° 2/.test(await p.textContent('.modal')));
  await p.fill('.modal [data-pc="0"]', '30'); await p.click('.modal [data-ok]'); await p.waitForTimeout(300);
  check('refus d\'un cumul inférieur au déjà facturé', !!(await p.$('.modal [data-pc="0"]')));
  await p.fill('.modal [data-gl]', '100'); await p.click('.modal [data-glok]');
  check('n° 2 à 100 % = 440,00 HT (le reste)', /440,00/.test(await p.textContent('.modal [data-sum]')));
  await p.click('.modal [data-close]');
  await p.evaluate(async ([oid, sub, pid]) => { const o = await db.get('order', oid); await persist('expense', { project_id: pid, data: { ref: 'CF-2', date: today(), supplierId: sub, category: 'st', amount: 440, vat: 0, ttc: 440, vatLines: [{ rate: 0, amount: 0 }], status: 'validee', orderId: oid, orderSitNo: 2, orderProg: Object.fromEntries(o.data.lines.map((l) => [l.id, 100])) } }); }, [oid, ids.sub, ids.pid]);
  await p.evaluate(() => render()); await p.waitForTimeout(1500);
  o = await p.evaluate((id) => db.get('order', id), oid);
  check('entièrement facturé : la commande passe en « Facturée »', o.data.status === 'facturee', o.data.status);
  // commande fournisseur classique : pas de statut « Proposition » proposé
  await p.evaluate(async (pid) => { const x = await persist('order', { project_id: pid, data: { kind: 'fournisseur', status: 'brouillon', date: today(), lines: [] } }); go(`#/order/${x.id}`); return x.id; }, ids.pid).then((id) => p.waitForURL(new RegExp(`#/order/${id}$`)));
  await p.waitForTimeout(800); await p.waitForSelector('.status-bar');
  check('commande fournisseur : pas de statut « Proposition » / « Refusée »', !(await p.$('.status-bar [data-st=proposition]')) && !(await p.$('.status-bar [data-st=refusee]')));
  check('aucune erreur JavaScript', !errs.length, errs.join(' | '));
  await b.close();
  console.log(failed ? `\n${failed} échec(s)` : '\nSous-traitance : tout est OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
