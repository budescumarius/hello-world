// Commande envoyée au sous-traitant : lien « accepter / refuser » dans l'e-mail (sans compte) et, si le sous-traitant utilise
// BâtiPro sur la même plateforme, commande reçue directement dans son application -> acceptée -> devis accepté sur un chantier.
// Données 100 % fictives.
const { chromium } = require('playwright');
const BASE = process.env.BP_URL || 'http://127.0.0.1:8081';
const login = async (p, email, pass) => {
  await p.goto(BASE + '/'); await p.fill('input[name=email]', email); await p.fill('input[name=password]', pass); await p.click('button[type=submit]');
  await p.waitForFunction('typeof S !== "undefined" && S.ready', null, { timeout: 30000 });
};
(async () => {
  let failed = 0; const check = (l, ok, d) => { console.log(`  ${ok ? '✔' : '✘'} ${l}${d ? ` – ${d}` : ''}`); if (!ok) failed++; };
  const b = await chromium.launch();
  const ctxA = await b.newContext({ viewport: { width: 1400, height: 900 }, bypassCSP: true }); const a = await ctxA.newPage();
  const errs = []; a.on('pageerror', (e) => errs.push(e.message)); a.on('dialog', (d) => d.accept());
  await login(a, 'admin@test.madibu.local', 'Admin-Test-2026');
  const ids = await a.evaluate(async () => {
    try { await api('POST', 'platform/companies', { name: 'Toiture Fictive BatiPro SRL', email: 'st-fictif@test.madibu.local', password: 'StFictif-2026!', vat: 'BE0999888777', city: 'Namur' }); } catch (e) { /* déjà créée */ }
    const ext = await persist('contact', { data: { kind: 'soustraitant', company: 'Maçonnerie Externe Fictive', email: 'macon@example.invalid' } });
    const bp = await persist('contact', { data: { kind: 'soustraitant', company: 'Toiture Fictive BatiPro SRL', vat: 'BE 0999.888.777', email: 'toiture@example.invalid' } });
    const pr = await persist('project', { data: { name: 'Villa fictive partage', status: 'encours', address: 'Rue Fictive 1', zip: '1000', city: 'Bruxelles' } });
    const line = (desc) => ({ id: lid(), kind: 'item', desc, unit: 'm²', qty: 10, price: 70, vat: 21, type: 'st', clientPrice: 123.45, srcLineId: 'x' });
    const o1 = await persist('order', { project_id: pr.id, data: { kind: 'soustraitant', supplierId: ext.id, status: 'proposition', date: today(), lines: [line('Maçonnerie fictive')] } });
    const o2 = await persist('order', { project_id: pr.id, data: { kind: 'soustraitant', supplierId: bp.id, status: 'proposition', date: today(), lines: [{ id: lid(), kind: 'title', desc: 'Toiture' }, line('Couverture fictive')] } });
    return { o1: o1.id, o2: o2.id, n2: o2.number };
  });
  // e-mail : le lien est dans le message
  await a.goto(`${BASE}/#/print/order/${ids.o1}?mail=1`); await a.waitForSelector('.modal textarea[name=body]', { timeout: 20000 });
  const body = await a.inputValue('.modal textarea[name=body]');
  check('e-mail : lien pour accepter ou refuser en un clic', /accepter ou refuser cette proposition en un clic :\nhttp\S+reponse\.php\?t=[a-f0-9]{48}/.test(body) && /Cordialement/.test(body.split('reponse.php')[1]), body.split('\n').slice(-6).join(' | '));
  const sh1 = await a.evaluate(async (id) => { const s = await api('POST', `share/order/${id}`); await api('POST', `share/${s.id}/sent`); return s; }, ids.o1);
  check('sous-traitant sans BâtiPro : pas de livraison dans une application', sh1.batipro === null);
  // page publique (sans compte)
  const pub = await (await b.newContext()).newPage();
  await pub.goto(sh1.url); const txt = await pub.textContent('body');
  check('page publique : proposition, chantier, total ; jamais le prix client', /Proposition de prix/.test(txt) && /Villa fictive partage/.test(txt) && /700,00/.test(txt) && !/123,45/.test(txt));
  await pub.click('button[value=accept]'); // nom obligatoire
  check('nom obligatoire pour répondre', await pub.$eval('input[name=name]', (e) => !e.checkValidity()));
  await pub.fill('input[name=name]', 'Jean Fictif'); await pub.fill('textarea[name=note]', 'Début possible lundi');
  await pub.click('button[value=accept]'); await pub.waitForSelector('.st.a');
  check('acceptée en ligne : confirmation affichée, plus de formulaire', /Acceptée par Jean Fictif/.test(await pub.textContent('.st.a')) && !(await pub.$('form')));
  let o1 = await a.evaluate((id) => db.get('order', id), ids.o1);
  check('chez le donneur d\'ordre : statut « confirmée » automatiquement, réponse notée', o1.data.status === 'confirmee' && o1.data.answer.name === 'Jean Fictif' && o1.data.answer.via === 'lien' && o1.data.answer.note === 'Début possible lundi');
  await a.goto(`${BASE}/#/order/${ids.o1}`); await a.waitForSelector('[data-answer]');
  check('page commande : « Acceptée par Jean Fictif via le lien »', /Acceptée par Jean Fictif .*via le lien/.test((await a.textContent('[data-answer]')).replace(/\s+/g, ' ')));
  const nt = await a.evaluate(async () => (await api('GET', 'notifs')).items || (await api('GET', 'notifs')));
  check('donneur d\'ordre prévenu (notification)', JSON.stringify(nt).includes('ACCEPTÉE par Jean Fictif'));
  const bad = await (await b.newContext()).newPage(); await bad.goto(`${BASE}/reponse.php?t=${'0'.repeat(48)}`);
  check('lien inventé : refusé', /Lien invalide/.test(await bad.textContent('body')));
  // sous-traitant qui utilise BâtiPro
  const sh2 = await a.evaluate(async (id) => { const s = await api('POST', `share/order/${id}`); await api('POST', `share/${s.id}/sent`); return s; }, ids.o2);
  check('sous-traitant sur BâtiPro reconnu (n° de TVA)', sh2.batipro && sh2.batipro.name === 'Toiture Fictive BatiPro SRL', JSON.stringify(sh2.batipro));
  const ctxB = await b.newContext({ viewport: { width: 1400, height: 900 }, bypassCSP: true }); const s = await ctxB.newPage(); s.on('pageerror', (e) => errs.push('B: ' + e.message)); s.on('dialog', (d) => d.accept());
  await login(s, 'st-fictif@test.madibu.local', 'StFictif-2026!');
  const inbox = await s.evaluate(() => api('GET', 'share/inbox'));
  check('commande reçue dans son application, sans prix client', inbox.length === 1 && inbox[0].snap.number === ids.n2 && !JSON.stringify(inbox).includes('clientPrice') && !JSON.stringify(inbox).includes('123.45'));
  const other = await s.evaluate(async (id) => { try { await api('GET', `share/inbox/${id}`); return 'vu'; } catch (e) { return e.status || e.message; } }, sh1.id);
  check('il ne voit pas les commandes envoyées à d\'autres', other !== 'vu', String(other));
  await s.goto(`${BASE}/#/received`); await s.waitForSelector('.dt tbody tr');
  check('liste « Commandes reçues » : à répondre', /À répondre/.test(await s.textContent('.dt tbody')));
  await s.goto(`${BASE}/#/received/${inbox[0].id}`); await s.waitForSelector('[data-acc]');
  await s.fill('[data-note]', 'OK pour nous'); await s.click('[data-acc]'); await s.waitForSelector('[data-link]');
  const o2 = await a.evaluate((id) => db.get('order', id), ids.o2);
  check('acceptée dans son application -> confirmée chez le donneur d\'ordre', o2.data.status === 'confirmee' && o2.data.answer.via === 'app' && o2.data.answer.note === 'OK pour nous');
  await s.click('[data-link]'); await s.waitForURL(/#\/quote\/\d+/);
  const q = await s.evaluate(async () => { const id = +location.hash.match(/quote\/(\d+)/)[1]; const q = await db.get('quote', id); const pr = await db.get('project', q.project_id); const c = await db.get('contact', q.data.clientId); return { st: q.data.status, lines: q.data.lines, rev: q.data.reverse, pr: pr.data.name, city: pr.data.city, cli: c.data.company }; });
  check('devis accepté créé sur un nouveau chantier, client = donneur d\'ordre, postes et prix repris', q.st === 'accepte' && q.pr === 'Villa fictive partage' && q.city === 'Bruxelles' && q.cli === 'MADIBU TEST' && q.lines.length === 2 && q.lines[1].price === 70 && q.lines[0].kind === 'title', JSON.stringify(q).slice(0, 200));
  await s.goto(`${BASE}/#/received/${inbox[0].id}`); await s.waitForSelector('[data-ea]');
  check('ensuite : « État d\'avancement » depuis la commande reçue', !!(await s.$('[data-ea]')));
  await s.click('[data-ea]'); await s.waitForTimeout(2500);
  const eaTxt = (await s.textContent('body')).replace(/\s+/g, ' ');
  check('l\'état d\'avancement s\'ouvre sur le devis repris (Couverture fictive)', /Couverture fictive/.test(eaTxt) && /avancement/i.test(eaTxt), s.url());
  const again = await s.evaluate(async (id) => (await api('POST', `share/inbox/${id}/answer`, { accept: false })).result, inbox[0].id);
  check('pas de seconde réponse (déjà acceptée)', again === 'accepte');
  check('aucune erreur JavaScript', !errs.length, errs.join(' | '));
  await b.close();
  console.log(failed ? `\n${failed} échec(s)` : '\nPartage des commandes : tout est OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
