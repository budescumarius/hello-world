'use strict';
/* Bibliothèque, fiches techniques, devis, factures, paiements et commandes. */

// ---------------------------------------------------------------- Bibliothèque
const LIB_KINDS = { ...TYPES, ouvrage: 'Ouvrage (composé)' };

async function editArticle(a, preset = {}) {
  const [all, contacts, fiches] = await Promise.all([db.list('article'), db.list('contact'), db.list('fiche')]);
  const d = a ? JSON.parse(JSON.stringify(a.data)) : { kind: 'mat', unit: 'u', margin: 25, vat: defVat(), components: [], ...preset };
  if (!a && !d.lot) d.lot = guessLot(`${d.name || ''} ${d.category || ''}`); // nouvel article : lot proposé d'après la désignation
  d.components = d.components || [];
  const cats = [...new Set(all.map((x) => x.data.category).filter(Boolean))];
  const m = modal(`${mhead(a ? 'Article de bibliothèque' : 'Nouvel article')}<form class="m-body">
    ${fieldsGrid([
      { name: 'name', label: 'Désignation', required: true, cls: 'full' },
      { name: 'kind', label: 'Type', type: 'select', options: optsOf(LIB_KINDS) },
      { name: 'code', label: 'Code' },
      { name: 'lot', label: 'Catégorie (lot)', type: 'select', options: [['', 'Non classé'], ...Object.entries(LOTS)] },
      { name: 'category', label: 'Sous-catégorie libre (facultatif)', list: 'cats' },
      { name: 'unit', label: 'Unité', units: true },
      { name: 'desc', label: 'Description détaillée (reprise dans le devis)', type: 'textarea', cls: 'full' },
      { name: 'supplierId', label: 'Fournisseur / sous-traitant', type: 'contact', contacts, kinds: ['fournisseur', 'soustraitant'], allowNew: false },
      { name: 'ficheId', label: 'Fiche technique', type: 'select', options: [['', '—'], ...fiches.map((f) => [f.id, f.data.title])] },
    ], d)}
    <div class="ouv" ${d.kind === 'ouvrage' ? '' : 'hidden'}><div class="section-t">Composition de l'ouvrage (pour 1 <span data-ou>${esc(d.unit || 'u')}</span>)</div>
      <div class="comp-head muted sm"><span>Composant</span><span>Qté</span><span>Pertes %</span><span></span><span class="r">Coût</span><span></span></div><div class="comp"></div>
      <button type="button" class="btn sm" data-addc>${I.plus} Ajouter un matériau / composant</button>
      <div class="ouv-mo"><label>Main d'œuvre <input data-mo inputmode="decimal" value="${esc(d.moHours || '')}" placeholder="0"> h par ${esc(d.unit || 'u')}</label>
        <span>× <a href="#" data-rate>${moRate() ? `${money(moRate())}/h` : 'définir le coût horaire'}</a></span><b data-mocost></b></div></div>
    ${fieldsGrid([
      { name: 'cost', label: 'Déboursé unitaire HT', type: 'money', hint: 'Coût d\'achat ou de revient' },
      { name: 'margin', label: 'Marge %', type: 'percent' },
      { name: 'price', label: 'Prix de vente HT', type: 'money' },
      { name: 'vat', label: 'TVA', type: 'select', options: vatOptions(d.vat) },
    ], d)}
    ${isChef() ? '' : `<div class="section-t">Prix d'achat payés (factures fournisseurs)</div><div class="ph-list" data-bp><div class="muted sm">Recherche…</div></div>`}
    <datalist id="cats">${cats.map((x) => `<option value="${esc(x)}">`).join('')}</datalist><datalist id="units">${UNITS.map((u) => `<option value="${u}">`).join('')}</datalist>
  </form><div class="m-foot">${a ? `<button class="btn danger ghost" data-del>${I.trash} Supprimer</button>` : ''}<span class="grow"></span><button class="btn" data-close>Annuler</button><button class="btn primary" data-save>Enregistrer</button></div>`, { wide: true });
  const f = $('form', m.el); const E = f.elements;
  const others = all.filter((x) => !a || x.id !== a.id);
  const recalc = (from) => {
    // ouvrage avec composants : déboursé calculé ; sans composant, on le tape soi-même
    const auto = E.kind.value === 'ouvrage' && ((d.components || []).length > 0 || num(d.moHours) > 0);
    if (auto) E.cost.value = r2(articleCost({ data: { kind: 'ouvrage', components: d.components, moHours: d.moHours } }, others).cost);
    $('[data-mocost]', m.el).textContent = num(d.moHours) ? money(num(d.moHours) * moRate()) : '';
    E.cost.readOnly = auto;
    const hint = E.cost.closest('.field').querySelector('small');
    if (hint) hint.textContent = auto ? 'Calculé depuis la composition de l\'ouvrage' : 'Coût d\'achat ou de revient';
    const cost = num(E.cost.value);
    if (from === 'price') E.margin.value = cost > 0 ? r2((num(E.price.value) / cost - 1) * 100) : '';
    else if (cost > 0) E.price.value = r2(cost * (1 + num(E.margin.value) / 100));
  };
  // composants : recherche dans la bibliothèque (liste proposée pendant la frappe)
  const artLabel = (x) => `${x.data.code ? x.data.code + ' · ' : ''}${x.data.name} (${x.data.unit || 'u'} · ${money(articleCost(x, others).cost)})`;
  const pickable = others.filter((x) => x.data.kind !== 'ouvrage');
  m.el.insertAdjacentHTML('beforeend', `<datalist id="artlist">${pickable.map((x) => `<option value="${esc(artLabel(x))}">`).join('')}</datalist>`);
  const drawComp = () => {
    $('.comp', m.el).innerHTML = d.components.map((c, i) => {
      const s = others.find((x) => x.id === +c.articleId);
      return `<div class="comp-row"><input data-ca="${i}" list="artlist" value="${esc(s ? artLabel(s) : '')}" placeholder="Tapez pour chercher (nom, code)…" class="comp-q">
        <input data-cq="${i}" inputmode="decimal" value="${esc(c.qty)}" title="Quantité"><input data-cl="${i}" inputmode="decimal" value="${esc(c.loss || '')}" placeholder="0" title="Pertes / chutes en %"><span class="muted">${esc(s ? s.data.unit : '')}</span><b class="r">${s ? money(articleCost(s, others).cost * num(c.qty) * (1 + num(c.loss) / 100)) : ''}</b><button type="button" class="icon-btn sm" data-cd="${i}">✕</button></div>`;
    }).join('') || '<div class="muted sm">Ajoutez les matériaux (avec leurs pertes) et les heures de main d\'œuvre pour 1 unité : le déboursé se calcule tout seul.</div>';
    $$('[data-ca]', m.el).forEach((s) => { s.onchange = () => {
      const c = d.components[+s.dataset.ca]; const x = pickable.find((y) => artLabel(y) === s.value.trim());
      if (!x) { if (s.value.trim()) toast('Choisissez un article de la liste', 2500); return; }
      if (+c.articleId === x.id) return;
      c.articleId = x.id; setTimeout(() => { drawComp(); recalc(); }); // redessin après l'événement (le champ peut perdre le focus pendant ce temps)
    }; });
    // quantité / pertes : coût de la ligne mis à jour sur place (pas de redessin : le curseur reste dans le champ)
    const rowCost = (i, inp) => { const c = d.components[i]; const sa = others.find((x) => x.id === +c.articleId); const bc = inp.closest('.comp-row').querySelector('b.r'); if (bc) bc.textContent = sa ? money(articleCost(sa, others).cost * num(c.qty) * (1 + num(c.loss) / 100)) : ''; };
    $$('[data-cq]', m.el).forEach((s) => { s.oninput = () => { d.components[+s.dataset.cq].qty = num(s.value); rowCost(+s.dataset.cq, s); recalc(); }; });
    $$('[data-cl]', m.el).forEach((s) => { s.oninput = () => { d.components[+s.dataset.cl].loss = num(s.value); rowCost(+s.dataset.cl, s); recalc(); }; });
    $$('[data-cd]', m.el).forEach((s) => { s.onclick = () => { d.components.splice(+s.dataset.cd, 1); drawComp(); recalc(); }; });
  };
  E.kind.onchange = () => { $('.ouv', m.el).hidden = E.kind.value !== 'ouvrage'; recalc(); };
  E.cost.oninput = () => recalc('cost'); E.margin.oninput = () => recalc('margin'); E.price.oninput = () => recalc('price');
  $('[data-addc]', m.el).onclick = () => { d.components.push({ articleId: '', qty: 1 }); drawComp(); };
  $('[data-mo]', m.el).oninput = (ev) => { d.moHours = num(ev.target.value); recalc(); };
  E.unit.addEventListener('input', () => { $('[data-ou]', m.el).textContent = E.unit.value || 'u'; });
  $('[data-rate]', m.el).onclick = async (ev) => {
    ev.preventDefault();
    const v = await ask('Coût horaire de la main d\'œuvre', [{ name: 'rate', label: 'Déboursé par heure (salaire chargé, €/h)', type: 'money', required: true }], { rate: moRate() || '' });
    if (!v) return;
    const co = { ...(S.settings.company || {}), moRate: num(v.rate) }; delete co.logo;
    await api('PUT', 'settings', { company: co }); S.settings.company = co;
    ev.target.textContent = `${money(moRate())}/h`; recalc(); toast('Coût horaire enregistré pour tous les ouvrages', 2500);
  };
  drawComp(); if (d.kind === 'ouvrage') recalc();
  // prix d'achat des factures qui ressemblent à la désignation : repris comme déboursé en un clic
  const bpBox = $('[data-bp]', m.el);
  const bpLoad = async () => {
    if (!bpBox) return;
    const qn = (E.name.value || '').trim();
    if (qn.length < 3) { bpBox.innerHTML = '<div class="muted sm">Tapez la désignation : les prix payés pour ce produit s\'affichent ici.</div>'; return; }
    try {
      const r = await api('GET', `buyprices&limit=8&q=${encodeURIComponent(qn.split(/\s+/).slice(0, 4).join(' '))}`);
      bpBox.innerHTML = r.rows.length ? r.rows.map((h) => { const sp = byId(contacts, h.supplier_id); return `<div><span>${fmtDate(h.d)}${sp ? ` · ${esc(contactName(sp))}` : ''} · ${esc(h.name)}${h.unit ? ` <small class="muted">(${esc(h.unit)})</small>` : ''}</span><button type="button" class="btn sm ghost" data-bpuse="${h.price}" title="Reprendre comme déboursé">Utiliser</button><b>${money(h.price)}</b></div>`; }).join('')
        + (r.total > r.rows.length ? `<div class="muted sm">${r.total} prix trouvés – <a href="#/buyprices?q=${encodeURIComponent(qn)}" data-close>tout voir</a></div>` : '')
        : '<div class="muted sm">Aucun prix d\'achat trouvé pour cette désignation.</div>';
      $$('[data-bpuse]', bpBox).forEach((x) => { x.onclick = () => { if (E.cost.readOnly) return toast('Déboursé calculé depuis la composition de l\'ouvrage', 3000); E.cost.value = x.dataset.bpuse; recalc('cost'); toast('Déboursé repris', 1500); }; });
    } catch (err) { bpBox.innerHTML = ''; }
  };
  let bpT = null; E.name.addEventListener('input', () => { clearTimeout(bpT); bpT = setTimeout(bpLoad, 400); }); bpLoad();
  if (E.cost.value && !E.price.value) recalc('cost');
  $('[data-save]', m.el).onclick = async () => {
    const fields = [{ name: 'name' }, { name: 'kind' }, { name: 'code' }, { name: 'lot' }, { name: 'category' }, { name: 'unit' }, { name: 'desc' }, { name: 'supplierId', type: 'contact' }, { name: 'ficheId' }, { name: 'cost', type: 'money' }, { name: 'margin', type: 'percent' }, { name: 'price', type: 'money' }, { name: 'vat', type: 'number' }];
    const v = readFields(f, fields);
    if (!v.name) return toast('Indiquez la désignation');
    const it = a || { data: {} };
    it.data = { ...it.data, ...v, components: v.kind === 'ouvrage' ? d.components.filter((c) => c.articleId) : [], moHours: v.kind === 'ouvrage' ? num(d.moHours) : 0, priceMode: 'margin', manual: true };
    delete it.data.auto; // article créé autrefois depuis une facture, revu et enregistré à la main : il est à vous
    await persist('article', it); m.close(); toast('Article enregistré');
    if (location.hash.startsWith('#/library')) render();
  };
  if (a) $('[data-del]', m.el).onclick = async () => { if (confirm('Supprimer cet article ?')) { await db.del('article', a.id); m.close(); render(); } };
}

// évolution du dernier prix d'achat par rapport au précédent
function priceTrend(a) {
  const o = num(a.data.prevCost); const n = num(a.data.cost);
  if (!(o > 0) || !a.data.buy || Math.abs(n / o - 1) < 0.005) return '';
  const p = (n / o - 1) * 100;
  return ` <small class="trend ${p > 0 ? 'up' : 'down'}" title="Avant : ${money(o)}">${p > 0 ? '▲ +' : '▼ '}${fnum(p, 1)} %</small>`;
}
route('library', async () => {
  const [all, contacts] = await Promise.all([db.list('article'), db.list('contact')]);
  const page = layout({ active: 'library', icon: 'book', title: 'Bibliothèque',
    actions: `${all.some((a) => !LOTS[a.data.lot]) ? '<button class="btn" data-act="autolot" title="Proposer une catégorie aux articles non classés, d\'après leur désignation">Classer</button>' : ''}${isChef() ? '' : '<a class="btn" href="#/buyprices" title="Prix payés sur les factures fournisseurs : recherche par produit">Prix d\'achat</a>'}${libAdmin() ? '<button class="btn" data-act="clean">Ranger</button>' : ''}<button class="btn" data-act="imp">Importer Excel / CSV</button><button class="btn" data-act="exp">Exporter CSV</button><button class="btn" data-act="bulk">Indexer les prix</button><button class="btn primary" data-act="new">${I.plus} Nouvel article</button>` });
  // articles créés automatiquement (factures d'achat, devis acceptés) avant la v191 : proposés au rangement
  const usedIds = new Set(all.flatMap((a) => (a.data.components || []).map((c) => +c.articleId))); // composants d'un ouvrage : gardés
  const autoN = all.filter((a) => !a.data.manual && !usedIds.has(a.id) && (a.data.auto || (a.data.fromQuote && a.data.kind !== 'ouvrage'))).length;
  dataTable(page, {
    rows: all, state: ui.tbl_lib || (ui.tbl_lib = {}),
    search: (a) => [a.data.code, a.data.name, a.data.category, LOTS[a.data.lot] || ''].join(' '),
    // 5 grandes catégories (lots) + non classés + ouvrages composés
    filters: { def: '', options: [['', 'Tout'], ...Object.entries(LOTS).map(([k, l]) => [k, `${l} (${all.filter((a) => a.data.lot === k).length})`, LOT_COLORS[k]]), ['none', `Non classé (${all.filter((a) => !LOTS[a.data.lot]).length})`, '#adb5bd'], ['ouvrage', 'Ouvrages', TYPE_COLORS.ouvrage]],
      match: (a, f) => (f === 'none' ? !LOTS[a.data.lot] : f === 'ouvrage' ? a.data.kind === 'ouvrage' : a.data.lot === f) },
    select: { actions: (picked) => [
      ...Object.entries(LOTS).map(([k, l]) => ({ label: `Classer dans « ${l} »`, run: async () => { for (const a of picked) { a.data.lot = k; await persist('article', a, { silent: true }); } toast(`${picked.length} article(s) classé(s) dans ${l}`); render(); } })),
      { label: 'Retirer la catégorie', run: async () => { for (const a of picked) { delete a.data.lot; await persist('article', a, { silent: true }); } render(); } },
    ] },
    columns: [
      { l: 'Code', v: (a) => esc(a.data.code || '') },
      { l: 'Catégorie', v: (a) => (LOTS[a.data.lot] ? `<i class="tdot" style="--c:${LOT_COLORS[a.data.lot]}"></i>${esc(LOTS[a.data.lot])}` : '<span class="muted">Non classé</span>'), sort: (a) => (LOTS[a.data.lot] ? Object.keys(LOTS).indexOf(a.data.lot) : 9) },
      { l: 'Désignation', v: (a) => `<i class="tdot" style="--c:${TYPE_COLORS[a.data.kind] || '#999'}"></i><b>${esc(a.data.name)}</b>${a.data.kind === 'ouvrage' ? ` <small class="muted">(${(a.data.components || []).length} composants)</small>` : ''}`, sort: (a) => a.data.name.toLowerCase() },
      { l: 'Sous-cat.', v: (a) => `<small class="muted">${esc(a.data.category || '')}</small>` },
      { l: 'Unité', v: (a) => esc(a.data.unit || '') },
      { l: 'Déboursé', cls: 'r', v: (a) => `${money(articleCost(a, all).cost)}${priceTrend(a)}`, sort: (a) => articleCost(a, all).cost },
      { l: 'Dernier achat', v: (a) => (a.data.buy ? `<small>${fmtDate(a.data.buy.d)}${a.data.buy.s && byId(contacts, a.data.buy.s) ? ` · ${esc(byId(contacts, a.data.buy.s).data.company || byId(contacts, a.data.buy.s).data.name || '')}` : ''}</small>` : ''), sort: (a) => (a.data.buy ? a.data.buy.d : '') },
      { l: 'Marge', cls: 'r', v: (a) => `${fnum(num(a.data.margin), 1)} %` },
      { l: 'Prix HT', cls: 'r', v: (a) => `<b>${money(articlePrice(a, all))}</b>`, sort: (a) => articlePrice(a, all) },
    ],
    onRow: (a) => editArticle(a),
    empty: 'Bibliothèque vide – créez vos articles et ouvrages ou importez un fichier CSV',
  });
  if (autoN && libAdmin()) page.insertAdjacentHTML('afterbegin', `<div class="hint-box" data-libauto><div class="grow"><b>${autoN} article(s) de la bibliothèque ont été créés automatiquement</b> (lignes des factures d'achat, postes des devis acceptés). La bibliothèque est maintenant celle que vous créez vous-même : les prix payés aux fournisseurs se trouvent dans <a href="#/buyprices">Prix d'achat</a>.</div><button class="btn sm primary" data-act="clean2">Ranger la bibliothèque</button></div>`);
  $('[data-act=new]').onclick = () => editArticle();
  $$('[data-act=clean],[data-act=clean2]').forEach((b) => { b.onclick = () => libCleanup(); });
  const ag = $('[data-act=autolot]'); if (ag) ag.onclick = () => libAutoLots(all);
  $('[data-act=exp]').onclick = () => downloadCSV('bibliotheque.csv', [['Code', 'Designation', 'Type', 'Categorie', 'Unite', 'Debourse', 'Marge', 'Prix', 'TVA', 'Description'],
    ...all.map((a) => [a.data.code, a.data.name, a.data.kind, a.data.category, a.data.unit, fnum(articleCost(a, all).cost, 4), fnum(num(a.data.margin)), fnum(articlePrice(a, all)), fnum(num(a.data.vat)), a.data.desc])]);
  $('[data-act=imp]').onclick = () => importLibrary(all);
  $('[data-act=bulk]').onclick = async () => {
    const v = await ask('Indexer les prix', [{ name: 'pct', label: 'Variation des déboursés en % (ex. 3 ou -2)', type: 'percent', required: true }, { name: 'kind', label: 'Types concernés', type: 'select', options: [['', 'Tous'], ...optsOf(TYPES)] }]);
    if (!v || !num(v.pct)) return;
    let n = 0;
    for (const a of all) { if (a.data.kind === 'ouvrage' || (v.kind && a.data.kind !== v.kind)) continue; a.data.cost = r2(num(a.data.cost) * (1 + num(v.pct) / 100) * 1e4) / 1e4; await persist('article', a, { silent: true }); n++; }
    toast(`${n} articles indexés`); render();
  };
});

// Classer les articles non classés : catégorie proposée d'après la désignation, revue avant d'enregistrer
async function libAutoLots(all) {
  const todo = all.filter((a) => !LOTS[a.data.lot]).map((a) => ({ a, k: guessLot(`${a.data.name} ${a.data.category || ''} ${a.data.desc || ''}`) }));
  const found = todo.filter((x) => x.k);
  if (!found.length) return toast('Aucune catégorie évidente : classez-les en les cochant (« Classer dans… »)', 4000);
  const m = modal(`${mhead('Classer les articles')}<div class="m-body"><p>${found.length} article(s) sur ${todo.length} non classé(s) ont une catégorie évidente d'après leur désignation. Décochez ceux qui ne conviennent pas ; les autres restent « Non classé ».</p>
    <table class="dt"><thead><tr><th></th><th>Article</th><th>Catégorie proposée</th></tr></thead><tbody>${found.map((x, i) => `<tr><td><input type="checkbox" data-al="${i}" checked></td><td>${esc(x.a.data.name)}</td><td><select data-ak="${i}">${Object.entries(LOTS).map(([k, l]) => `<option value="${k}" ${k === x.k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></div>
    <div class="m-foot"><span class="grow"></span><button class="btn" data-close>Annuler</button><button class="btn primary" data-ok>Classer</button></div>`, { wide: true });
  $('[data-ok]', m.el).onclick = async (ev) => {
    ev.target.disabled = true; let n = 0;
    for (const [i, x] of found.entries()) { if (!$(`[data-al="${i}"]`, m.el).checked) continue; x.a.data.lot = $(`[data-ak="${i}"]`, m.el).value; await persist('article', x.a, { silent: true }); n++; }
    m.close(); toast(`${n} article(s) classé(s)`); render();
  };
}

// Ranger la bibliothèque : les articles créés automatiquement sont mis de côté (récupérables), leurs prix payés gardés
// dans les « Prix d'achat ». Ceux qui servent dans un ouvrage, et ceux que vous avez revus vous-même, restent.
const libAdmin = () => !!(S.me && (S.me.role === 'admin' || S.me.super));
async function libCleanup() {
  const n = await api('GET', 'buyprices/cleanup');
  const m = modal(`${mhead('Ranger la bibliothèque')}<div class="m-body">
    <p>Votre bibliothèque compte <b>${n.total}</b> article(s).</p>
    <label class="lib-opt"><input type="checkbox" data-c="auto" ${n.auto ? 'checked' : 'disabled'}> <span><b>${n.auto}</b> article(s) créé(s) automatiquement depuis les factures d'achat<br><small class="muted">Leurs prix payés (${n.hist}) sont gardés dans « Prix d'achat », où vous pouvez les rechercher.</small></span></label>
    <label class="lib-opt"><input type="checkbox" data-c="quotes" ${n.quote ? '' : 'disabled'}> <span><b>${n.quote}</b> article(s) repris des postes de vos devis<br><small class="muted">Ajoutés automatiquement quand un devis était accepté (ou, avant cette version, par « Ajouter les postes à ma bibliothèque »). Vos devis gardent leurs prix, et ces prix restent proposés pendant la frappe d'une ligne de devis.</small></span></label>
    ${n.kept ? `<p class="muted sm">${n.kept} article(s) automatique(s) utilisé(s) dans vos ouvrages restent dans la bibliothèque.</p>` : ''}
    <p class="muted sm">Les articles que vous avez créés ou modifiés vous-même restent. Les articles rangés ne sont pas supprimés : « Annuler le rangement » les remet dans la bibliothèque.</p>
    ${n.archived ? `<p><button class="btn sm" data-restore>Annuler le rangement (${n.archived} article(s) mis de côté)</button></p>` : ''}
  </div><div class="m-foot"><span class="grow"></span><button class="btn" data-close>Fermer</button><button class="btn primary" data-go ${n.auto || n.quote ? '' : 'disabled'}>Ranger</button></div>`);
  $('[data-go]', m.el).onclick = async (ev) => {
    const auto = $('[data-c=auto]', m.el).checked; const quotes = $('[data-c=quotes]', m.el).checked;
    if (!auto && !quotes) return toast('Cochez ce qu\'il faut ranger', 2500);
    ev.target.disabled = true; ev.target.textContent = 'Rangement…';
    try {
      const r = await api('POST', 'buyprices/cleanup', { quotes, auto });
      m.close(); toast(`Bibliothèque rangée : ${r.moved} article(s) mis de côté${r.hist ? `, ${r.hist} prix payé(s) gardé(s) dans Prix d'achat` : ''}`, 6000); render();
    } catch (err) { ev.target.disabled = false; ev.target.textContent = 'Ranger'; toast(err.message, 5000); }
  };
  const rs = $('[data-restore]', m.el); if (rs) rs.onclick = async () => {
    if (!confirm(`Remettre les ${n.archived} article(s) mis de côté dans la bibliothèque ?`)) return;
    const r = await api('POST', 'buyprices/restore', {}); m.close(); toast(`${r.restored} article(s) remis dans la bibliothèque`, 4000); render();
  };
}

function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split('\n')[0];
  const delim = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cur); cur = ''; } else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; } else if (ch !== '\r') cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}
const normKey = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
async function importLibrary(existing) {
  const [file] = await pickFile('.csv,text/csv,.xlsx,.xls,.ods');
  if (!file) return;
  try {
    const bytes = await readBytes(file);
    const rows = /\.csv$/i.test(file.name) ? parseCSV(new TextDecoder().decode(bytes)) : Object.values(await readSheets(file, bytes))[0].map((r) => r.map((c) => String(c ?? '')));
    const h = rows[0].map(normKey);
    const col = (...n) => h.findIndex((x) => n.includes(x));
    const ix = { code: col('code', 'ref', 'reference'), name: col('designation', 'nom', 'libelle', 'name'), kind: col('type'), category: col('categorie', 'famille'), unit: col('unite', 'unit', 'u'),
      cost: col('debourse', 'cout', 'cost', 'prixachat'), margin: col('marge', 'margin'), price: col('prix', 'prixvente', 'pu', 'price'), vat: col('tva', 'vat'), desc: col('description', 'desc') };
    if (ix.name < 0) throw new Error('Colonne « Designation » introuvable');
    let n = 0;
    for (const r of rows.slice(1)) {
      const g = (k) => (ix[k] >= 0 ? (r[ix[k]] || '').trim() : '');
      if (!g('name')) continue;
      const kraw = normKey(g('kind'));
      const kind = Object.keys(LIB_KINDS).find((k) => k === kraw || normKey(LIB_KINDS[k]).startsWith(kraw) && kraw) || 'mat';
      const v = { code: g('code'), name: g('name'), kind: kind === 'ouvrage' ? 'mat' : kind, category: g('category'), unit: g('unit') || 'u', cost: num(g('cost')), margin: num(g('margin')), vat: g('vat') === '' ? defVat() : num(g('vat')), desc: g('desc') };
      if (!v.cost && num(g('price'))) { v.cost = num(g('price')); v.margin = 0; } else if (v.cost && !g('margin') && num(g('price'))) v.margin = r2((num(g('price')) / v.cost - 1) * 100);
      const same = existing.find((a) => (v.code && a.data.code === v.code) || (!v.code && a.data.name === v.name));
      const it = same || { data: {} };
      it.data = { ...it.data, ...v };
      await persist('article', it, { silent: true }); n++;
    }
    toast(`${n} articles importés`); render();
  } catch (e) { toast('Import impossible : ' + e.message, 5000); }
}

// ---------------------------------------------------------------- Fiches techniques
async function editFiche(f) {
  const d = f ? f.data : {};
  let fileId = d.fileId; let fileName = d.fileName;
  formModal({
    title: f ? 'Fiche technique' : 'Nouvelle fiche technique', values: d,
    fields: [
      { name: 'title', label: 'Titre', required: true, cls: 'full' },
      { name: 'brand', label: 'Marque / fabricant' }, { name: 'category', label: 'Catégorie' },
      { name: 'notes', label: 'Notes', type: 'textarea', cls: 'full' },
      { name: 'file', type: 'html', cls: 'full', html: `<span class="lbl">Document (PDF, image)</span><div class="file-pick"><span data-fn>${fileName ? `<a href="${fileUrl(fileId)}" target="_blank">${esc(fileName)}</a>` : '<span class="muted">Aucun fichier</span>'}</span><button type="button" class="btn sm" data-up>${I.file} Choisir un fichier</button></div>` },
    ],
    after: (form) => {
      $('[data-up]', form).onclick = async () => {
        const [file] = await pickFile('application/pdf,image/*');
        if (!file) return;
        toast('Envoi…', 10000);
        const r = await upload(file); fileId = r.id; fileName = r.name;
        $('[data-fn]', form).innerHTML = `<a href="${fileUrl(fileId)}" target="_blank">${esc(fileName)}</a>`; toast('Fichier envoyé');
      };
    },
    async onSave(v) { const it = f || { data: {} }; it.data = { ...it.data, ...v, fileId, fileName }; await persist('fiche', it); render(); },
    onDelete: f ? async () => { await delFile(d.fileId); await db.del('fiche', f.id); render(); } : null,
  });
}
route('fiches', async (sub) => {
  if (sub === 'dossiers') return viewDossiers();
  const list = await db.list('fiche');
  const page = layout({ active: 'fiches', icon: 'fiche', title: 'Fiches techniques', actions: `<button class="btn primary" data-act="new">${I.plus} Nouvelle fiche</button>` });
  dataTable(page, {
    rows: list, state: ui.tbl_fiche || (ui.tbl_fiche = {}),
    search: (f) => [f.data.title, f.data.brand, f.data.category].join(' '),
    columns: [
      { l: 'Titre', v: (f) => `<b>${esc(f.data.title)}</b>` }, { l: 'Marque', v: (f) => esc(f.data.brand || '') }, { l: 'Catégorie', v: (f) => esc(f.data.category || '') },
      { l: 'Document', v: (f) => (f.data.fileId ? `<a href="${fileUrl(f.data.fileId)}" target="_blank">${I.file} ${esc(f.data.fileName)}</a>` : '') },
    ],
    onRow: (f) => editFiche(f), empty: 'Aucune fiche technique',
  });
  $('[data-act=new]').onclick = () => editFiche();
});
async function viewDossiers() {
  const [dossiers, projects, fiches] = await Promise.all([db.list('dossier'), db.list('project'), db.list('fiche')]);
  const page = layout({ active: 'fiches', icon: 'fiche', title: 'Dossiers de fin de chantier', actions: `<button class="btn primary" data-act="new">${I.plus} Nouveau dossier</button>` });
  const edit = (x) => formModal({
    title: x ? 'Dossier de fin de chantier' : 'Nouveau dossier', values: x ? x.data : { date: today() }, wide: true,
    fields: [
      { name: 'title', label: 'Titre', required: true, cls: 'full', placeholder: 'ex. Dossier d\'intervention ultérieure' },
      { name: 'projectId', label: 'Chantier', type: 'select', options: [['', '—'], ...projects.map((p) => [p.id, p.data.name])] }, { name: 'date', label: 'Date', type: 'date' },
      { name: 'ficheIds', label: 'Fiches techniques incluses', type: 'multi', options: fiches.map((f) => [f.id, f.data.title]), cls: 'full' },
      { name: 'notes', label: 'Introduction / remarques', type: 'textarea', cls: 'full' },
    ],
    async onSave(v) { const it = x || { data: {} }; it.data = { ...it.data, ...v }; await persist('dossier', it); render(); },
    onDelete: x ? async () => { await db.del('dossier', x.id); render(); } : null,
  });
  dataTable(page, {
    rows: dossiers,
    columns: [{ l: 'Titre', v: (x) => `<b>${esc(x.data.title)}</b>` }, { l: 'Chantier', v: (x) => esc((byId(projects, x.data.projectId) || { data: {} }).data.name || '') }, { l: 'Date', v: (x) => fmtDate(x.data.date) },
      { l: 'Fiches', v: (x) => (x.data.ficheIds || []).length }, { l: '', v: (x) => `<a class="btn sm" href="#/dossier/${x.id}">${I.print} Ouvrir</a>` }],
    onRow: edit, empty: 'Aucun dossier',
  });
  $('[data-act=new]').onclick = () => edit();
}
route('dossier', async (id) => {
  const x = await db.get('dossier', +id);
  const [fiches, project] = await Promise.all([db.list('fiche'), x.data.projectId ? db.get('project', +x.data.projectId).catch(() => null) : null]);
  const co = company();
  const list = (x.data.ficheIds || []).map((fid) => byId(fiches, fid)).filter(Boolean);
  printPage(x.data.title, `<div class="doc"><div class="d-head"><div class="d-from">${co.logoId ? `<img class="d-logo" src="${fileUrl(co.logoId)}">` : ''}<b class="d-co">${esc(co.name || '')}</b></div><div class="d-meta"><h1>${esc(x.data.title)}</h1><div>${fmtDate(x.data.date)}</div></div></div>
    ${project ? `<p><b>Chantier :</b> ${esc(project.data.name)} – ${esc([project.data.address, project.data.city].filter(Boolean).join(', '))}</p>` : ''}${x.data.notes ? `<p class="pre">${esc(x.data.notes)}</p>` : ''}
    <table class="d-lines"><thead><tr><th>#</th><th>Fiche technique</th><th>Marque</th><th>Document</th></tr></thead><tbody>${list.map((f, i) => `<tr><td>${i + 1}</td><td>${esc(f.data.title)}</td><td>${esc(f.data.brand || '')}</td><td>${f.data.fileId ? `<a href="${fileUrl(f.data.fileId)}" target="_blank">${esc(f.data.fileName)}</a>` : ''}</td></tr>`).join('')}</tbody></table></div>`, '#/fiches/dossiers');
});

// ---------------------------------------------------------------- Devis
async function newQuote(preset = {}) {
  const co = company();
  // responsable : un estimatif (le bureau le vérifie puis en fait un devis)
  if (isChef()) preset = { ...preset, estimate: true, estStatus: 'brouillon' };
  const it = await persist('quote', { project_id: preset.projectId || null, data: { status: 'brouillon', date: today(), valid: addDays(today(), num(co.quoteValidity) || 30), ownerId: S.me.id, lines: [], discount: 0, reverse: false, notes: co.quoteNotes || '', ...preset } });
  go(`#/quote/${it.id}`);
}

route('quotes', async () => {
  const [all, contacts, projects] = await Promise.all([db.list('quote', { estimate: true, lite: true }), db.list('contact'), db.list('project')]);
  const quotes = all.filter((q) => !q.data.estimate); const ests = all.filter((q) => q.data.estimate);
  const sum = (s) => quotes.filter((q) => q.data.status === s).reduce((a, q) => a + totals(q.data).base, 0);
  const page = layout({ active: 'quotes', icon: 'calc', title: isChef() ? 'Estimatifs' : 'Devis', sub: isChef() ? 'Vous chiffrez, le bureau vérifie et en fait un devis pour le client' : '',
    actions: `<button class="btn" data-act="xls">${I.file} ${isChef() ? 'Depuis' : 'Devis depuis'} Excel / PDF</button><button class="btn primary" data-act="new">${I.plus} ${isChef() ? 'Nouvel estimatif' : 'Nouveau devis'}</button>` });
  $('[data-act=xls]').onclick = () => quoteFromExcel();
  page.innerHTML = `<div class="kpis">${kpi('À envoyer', money(sum('brouillon')), { sub: `${quotes.filter((q) => q.data.status === 'brouillon').length} devis` })}${kpi('En cours (envoyés)', money(sum('envoye')), { sub: `${quotes.filter((q) => q.data.status === 'envoye').length} devis` })}
    ${kpi('Acceptés', money(sum('accepte')), { cls: 'good', sub: `${quotes.filter((q) => q.data.status === 'accepte').length} devis` })}${kpi('Taux de transformation', `${quotes.filter((q) => ['accepte', 'refuse'].includes(q.data.status)).length ? Math.round(quotes.filter((q) => q.data.status === 'accepte').length / quotes.filter((q) => ['accepte', 'refuse'].includes(q.data.status)).length * 100) : 0} %`)}</div><div id="tbl"></div>`;
  dataTable($('#tbl'), {
    rows: all, state: isChef() ? (ui.tbl_quotes_c || (ui.tbl_quotes_c = { f: 'est' })) : ui.tbl_quotes || (ui.tbl_quotes = {}), select: { actions: (p) => multiActions('quote', p) },
    search: (q) => [q.number, q.data.title, contactName(byId(contacts, q.data.clientId)), (byId(projects, q.project_id) || { data: {} }).data.name].join(' '),
    filters: { def: isChef() ? 'est' : '', options: [['', 'Tous'], ['est', `Estimatifs${ests.filter((q) => q.data.estStatus === 'soumis').length && !isChef() ? ` (${ests.filter((q) => q.data.estStatus === 'soumis').length} à vérifier)` : ''}`, '#0b7285'], ...Object.entries(QST).map(([k, [l, c]]) => [k, l, c])], match: (q, f) => (f === 'est' ? !!q.data.estimate : !q.data.estimate && q.data.status === f) },
    columns: [
      { l: 'N°', v: (q) => `<b>${esc(q.number)}</b>${q.data.estimate ? '<br><small class="badge-av">Estimatif</small>' : ''}`, sort: (q) => q.number },
      { l: 'Objet', v: (q) => `${q.data.avenantOf ? `<small class="badge-av">Avenant ${esc(q.data.avenantNo)} · ${esc(q.data.parentNumber || '')}</small> ` : ''}${esc(q.data.title || '')}` },
      { l: 'Client', v: (q) => esc(contactName(byId(contacts, q.data.clientId))) },
      { l: 'Chantier', v: (q) => esc((byId(projects, q.project_id) || { data: {} }).data.name || '') },
      { l: 'Date', v: (q) => fmtDate(q.data.date), sort: (q) => q.data.date },
      { l: 'Statut', v: (q) => (q.data.estimate ? st(EST_ST, q.data.estStatus || 'brouillon') : st(QST, q.data.status)) },
      { l: '', v: (q) => avatar(+q.data.ownerId || q.created_by) },
      { l: 'Total HT', cls: 'r', v: (q) => `<b>${money(totals(q.data).base)}</b>`, sort: (q) => totals(q.data).base },
    ],
    onRow: (q) => go(`#/quote/${q.id}`), empty: 'Aucun devis',
    footer: (l) => `<tr><td colspan="7">Total</td><td class="r"><b>${money(l.reduce((a, q) => a + totals(q.data).base, 0))}</b></td></tr>`,
  });
  $('[data-act=new]').onclick = () => newQuote();
});

async function quoteHead(q, contacts, projects, onSaved) {
  formModal({
    title: `${q.data.estimate ? 'Estimatif' : 'Devis'} ${q.number}`, wide: true, values: { ...q.data, project_id: q.project_id },
    fields: [
      { name: 'title', label: 'Objet du devis', cls: 'full', required: true },
      { name: 'clientId', label: 'Client', type: 'contact', contacts, kinds: ['client', 'prospect', 'architecte', 'autre'] },
      { name: 'project_id', label: 'Chantier', type: 'select', options: [['', '— aucun (créé à l\'acceptation) —'], ...projects.map((p) => [p.id, `${p.number} · ${p.data.name}`])] },
      { name: 'date', label: 'Date', type: 'date' }, { name: 'valid', label: 'Valable jusqu\'au', type: 'date' },
      { name: 'ownerId', label: 'Responsable', type: 'user' }, { name: 'ref', label: 'Votre référence' },
      ...(q.data.discountMode === 'amt' ? [] : [{ name: 'discount', label: 'Remise globale % (ou bouton « ％ Remise » sous les lignes : % ou montant)', type: 'percent' }]),
      { name: 'reverse', label: 'Autoliquidation (TVA due par le client assujetti)', type: 'check' },
      { name: 'siteAddress', label: 'Adresse du chantier', cls: 'full' },
      { name: 'intro', label: 'Texte d\'introduction', type: 'textarea', cls: 'full' },
      { name: 'notes', label: 'Conditions / mentions en bas du devis', type: 'textarea', cls: 'full' },
    ],
    async onSave(v) {
      await resolveContact(v, 'clientId', 'client');
      q.project_id = v.project_id ? +v.project_id : null; delete v.project_id;
      Object.assign(q.data, v, q.data.discountMode === 'amt' ? {} : { discount: num(v.discount) });
      await persist('quote', q); onSaved();
    },
  });
}

const EST_ST = { brouillon: ['Estimatif en préparation', '#868e96'], soumis: ['À vérifier par le bureau', '#3b5bdb'], a_revoir: ['À revoir', '#e8590c'] };
// Estimatif → vrai devis (numéro DEV, statut « À envoyer ») : le responsable est prévenu
async function estimateToQuote(q) {
  if (!confirm(`Transformer l'estimatif ${q.number} en devis ?\n\nIl reçoit un numéro de devis. Vérifiez les prix, la marge et les conditions avant de l'envoyer au client.`)) return;
  const r = await api('POST', 'number/quote'); const d = q.data;
  d.fromEstimate = { number: q.number, by: q.created_by, at: today() };
  ['estimate', 'estStatus', 'estNote', 'estSentAt', 'estTotal'].forEach((k) => delete d[k]);
  Object.assign(d, { status: 'brouillon', date: today(), valid: addDays(today(), num(company().quoteValidity) || 30) });
  q.number = r.number; await persist('quote', q); toast(`Devis ${q.number} créé depuis l'estimatif`, 4000); render();
}
function estBanner(q) {
  const d = q.data; const s = d.estStatus || 'brouillon';
  if (isChef()) return `<div class="hint-box est-box"><div class="grow"><b>Estimatif ${st(EST_ST, s)}</b>
      <div>${s === 'soumis' ? `Envoyé au bureau le ${fmtDate(d.estSentAt)}. Il va le vérifier et en faire un devis pour le client.` : 'Chiffrez les postes. Quand c\'est prêt, envoyez-le au bureau : il le vérifie et en fait un devis.'}</div>
      ${s === 'a_revoir' && d.estNote ? `<div class="est-note"><b>Remarque du bureau :</b> ${esc(d.estNote)}</div>` : ''}</div>
    ${s === 'soumis' ? '<button class="btn" data-est="back">Reprendre pour modifier</button>' : '<button class="btn primary" data-est="send">Envoyer au bureau pour vérification</button>'}</div>`;
  return `<div class="hint-box est-box"><div class="grow"><b>Estimatif préparé par ${esc(userName(q.created_by))}</b> ${st(EST_ST, s)}
      <div>Vérifiez les quantités, les prix et la marge, puis transformez-le en devis pour l'envoyer au client.</div>${d.estNote ? `<div class="est-note">Votre dernière remarque : ${esc(d.estNote)}</div>` : ''}</div>
    <button class="btn" data-est="review">Renvoyer avec une remarque</button><button class="btn primary" data-est="convert">Transformer en devis</button></div>`;
}
route('quote', async (id) => {
  const q = await db.get('quote', +id);
  // responsable : les vrais devis en lecture (PDF), ses estimatifs en modification
  if (isChef() && !q.data.estimate) { location.replace(`#/print/quote/${q.id}`); return; }
  // résumés seulement (grosses firmes : pas toutes les factures et tous les devis complets pour ouvrir un devis)
  const [contacts, projects, invoices, quotes] = await Promise.all([db.list('contact'), db.list('project'), db.list('invoice', { lite: true }), db.list('quote', { lite: true })]);
  const d = q.data;
  const parent = d.avenantOf ? quotes.find((x) => x.id === +d.avenantOf) : null; const avs = d.avenantOf ? [] : avenantsOf(q, quotes);
  const c = byId(contacts, d.clientId);
  const pr = byId(projects, q.project_id);
  const save = debounce(async () => { try { await persist('quote', q, { silent: true }); $('[data-saved]').textContent = 'Enregistré'; } catch (e) { toast('Erreur : ' + e.message); } }, 800);
  const page = layout({ active: 'quotes', icon: 'calc', title: d.estimate ? `Estimatif ${q.number}` : d.avenantOf ? `Avenant n° ${d.avenantNo} · ${q.number}` : `Devis ${q.number}`, back: parent ? `#/quote/${parent.id}` : pr ? `#/project/${pr.id}/quotes` : '#/quotes',
    sub: `${d.estimate ? st(EST_ST, d.estStatus || 'brouillon') : st(QST, d.status)}${d.fromEstimate ? ` <small class="muted">depuis l'estimatif ${esc(d.fromEstimate.number)} de ${esc(userName(+d.fromEstimate.by))}</small>` : ''}${parent ? ` <a class="muted" href="#/quote/${parent.id}">au devis ${esc(parent.number)}</a>` : ''} <span class="muted" data-saved></span>`,
    actions: `<a class="btn" href="#/print/quote/${q.id}">${I.print} PDF</a><button class="btn" data-act="more">${I.more} Actions</button>` });
  const inv = invoices.filter((i) => invOfQuotes(i, [q.id]));
  page.innerHTML = `<div class="card doc-head" data-act="head">
      <div><small class="muted">Objet</small><b>${esc(d.title || '—')}</b></div>
      <div><small class="muted">Client</small><b>${c ? `<a href="#/contact/${c.id}">${esc(contactName(c))}</a>` : '<span class="late">À définir</span>'}</b></div>
      <div><small class="muted">Chantier</small><b>${pr ? `<a href="#/project/${pr.id}">${esc(pr.data.name)}</a>` : '—'}</b></div>
      <div><small class="muted">Date · validité</small><b>${fmtDate(d.date)} → ${fmtDate(d.valid)}</b></div>
      <div><small class="muted">Responsable</small><b>${esc(userName(+d.ownerId))}</b></div>
      <button class="btn sm">${I.edit} Modifier</button></div>
    ${d.estimate ? estBanner(q) : ''}<div class="status-bar" ${d.estimate ? 'hidden' : ''}>${Object.entries(QST).map(([k, [l, col]]) => `<button class="${d.status === k ? 'on' : ''}" data-st="${k}" style="--c:${col}">${l}</button>`).join('')}</div>
    ${parent ? `<div class="hint-box">Avenant n° ${esc(d.avenantNo)} au devis <a href="#/quote/${parent.id}">${esc(parent.number)}</a> : postes en plus (ou en moins avec une quantité ou un prix négatif). Une fois <b>accepté</b>, il s'ajoute au marché : les états d'avancement et la facture de solde du devis principal l'incluent.${d.status === 'accepte' ? ` <button class="btn sm primary" data-goea>Faire l'état d'avancement du devis ${esc(parent.number)}</button>` : ''}</div>` : ''}
    <div id="lines"></div>
    ${avs.length ? (() => { const acc = avs.filter((x) => x.data.status === 'accepte'); const tq = totals(d).base; const ta = acc.reduce((t, x) => t + totals(x.data).base, 0);
      return `<div class="card"><div class="card-h"><h3>Avenants</h3><span class="grow"></span><button class="btn sm" data-newav>${I.plus} Nouvel avenant</button></div><div class="rows">${avs.map((x) => `<a class="row" href="#/quote/${x.id}"><span class="grow"><b>Avenant n° ${esc(x.data.avenantNo)}</b> · ${esc(x.data.title || '')}<small class="muted"> ${esc(x.number)}</small></span>${st(QST, x.data.status)}<b>${money(totals(x.data).base)}</b></a>`).join('')}</div>
        <div class="totals"><div class="tr"><span>Devis initial HT</span><b>${money(tq)}</b></div><div class="tr"><span>Avenants acceptés HT (${acc.length})</span><b>${money(ta)}</b></div><div class="tr big"><span>Marché total HT</span><span>${money(tq + ta)}</span></div></div></div>`; })() : ''}
    <div class="cols-2"><div>${d.status === 'accepte' && pr && !isSimple() ? `<div class="hint-box">Déclaration de travaux (30bis) et Checkin@Work : sur la page du chantier. <a href="#/project/${pr.id}">Ouvrir le chantier ${esc(pr.number)}</a></div>` : ''}${inv.length ? `<div class="card"><div class="card-h"><h3>Factures liées</h3></div><div class="rows">${inv.map((i) => { const s = invState(i); return `<a class="row" href="#/invoice/${i.id}"><span class="grow"><b>${esc(i.number || 'Brouillon')}</b> · ${esc(IKIND[i.data.kind])}</span>${st(IST, s.s)}<b>${money(s.t.base)}</b></a>`; }).join('')}</div></div>` : ''}</div><div id="tot"></div></div>`;
  const drawTot = () => { $('#tot').innerHTML = totalsBox(totals(d), d, true); };
  linesEditor($('#lines'), d, { showCost: true, selfQuote: q.id, onChange: () => { drawTot(); $('[data-saved]').textContent = 'Modification…'; save(); } });
  drawTot();
  $('[data-act=head]').onclick = (e) => { if (!e.target.closest('a')) quoteHead(q, contacts, projects, render); };
  const nav = $('[data-newav]'); if (nav) nav.onclick = async () => { await save.flush(); createAvenant(q); };
  const gea = $('[data-goea]'); if (gea) gea.onclick = async () => { await save.flush(); const prev = (await db.list('invoice', { all: true })).filter((i) => invOfQuotes(i, [parent.id])); progressInvoice(parent, prev, { project_id: parent.project_id, data: { quoteId: parent.id, clientId: parent.data.clientId, reverse: !!parent.data.reverse, title: parent.data.title } }); };
  $$('[data-st]').forEach((b) => {
    b.onclick = async () => {
      await save.flush();
      d.status = b.dataset.st;
      if (d.status === 'envoye' && !d.sentAt) d.sentAt = today();
      if (d.status === 'accepte') d.acceptedAt = today();
      await persist('quote', q);
      if (d.status === 'accepte') {
        if (d.opportunityId) { try { const o = await db.get('opportunity', +d.opportunityId); o.data.stage = 'gagne'; o.data.wonAt = today(); await persist('opportunity', o); } catch (e) { /* opportunité supprimée */ } }
        if (!q.project_id && confirm('Devis accepté !\n\nCréer le chantier correspondant maintenant ?')) return createProjectFromQuote(q);
      }
      render();
    };
  });
  $$('[data-est]').forEach((b) => { b.onclick = async () => {
    await save.flush(); const a = b.dataset.est;
    if (a === 'convert') return estimateToQuote(q);
    if (a === 'review') { const v = await ask('Renvoyer l\'estimatif au responsable', [{ name: 'note', label: 'Ce qu\'il doit revoir', type: 'textarea', required: true }], { note: d.estNote || '' }); if (!v) return; Object.assign(d, { estStatus: 'a_revoir', estNote: v.note }); }
    if (a === 'send') { if (!d.lines.some((l) => l.kind === 'item')) return toast('Ajoutez au moins un poste', 3000); Object.assign(d, { estStatus: 'soumis', estSentAt: today(), estTotal: totals(d).base }); }
    if (a === 'back') d.estStatus = 'brouillon';
    await persist('quote', q); toast(a === 'send' ? 'Estimatif envoyé au bureau ✓' : a === 'review' ? 'Renvoyé au responsable' : 'Vous pouvez le modifier', 3000); render();
  }; });
  if (d.estimate) {
    $('[data-act=more]').onclick = () => menuSheet(`Estimatif ${q.number}`, [
      { label: 'Modifier l\'en-tête (objet, client, projet)', icon: 'edit', run: () => quoteHead(q, contacts, projects, render) },
      ...(!isChef() ? [{ label: 'Transformer en devis', icon: 'calc', primary: true, run: async () => { await save.flush(); estimateToQuote(q); } }] : []),
      { label: 'PDF', icon: 'print', run: () => go(`#/print/quote/${q.id}`) },
      { sep: true },
      { label: 'Supprimer l\'estimatif', danger: true, icon: 'trash', run: async () => { if (confirm(`Supprimer l'estimatif ${q.number} ?`)) { await db.del('quote', q.id); go('#/quotes'); } } },
    ]);
    cleanupView = () => save.flush(); return;
  }
  $('[data-act=more]').onclick = () => menuSheet(`Devis ${q.number}`, [
    { label: 'Modifier l\'en-tête', icon: 'edit', run: () => quoteHead(q, contacts, projects, render) },
    { label: 'Créer une facture…', icon: 'coins', run: async () => { await save.flush(); invoiceFromQuote(q); } },
    ...(isSimple() ? [] : [{ label: 'Créer les commandes fournisseurs / sous-traitants', icon: 'truck', run: async () => { await save.flush(); ordersFromQuote(q); } },
      { label: 'Sous-traiter des postes (proposition de prix)', icon: 'truck', run: async () => { await save.flush(); subcontractFromQuote(q.project_id, q); } }]),
    ...(!q.project_id ? [{ label: 'Créer le chantier', icon: 'crane', run: async () => { await save.flush(); createProjectFromQuote(q); } }] : []),
    { label: 'Envoyer par email', icon: 'mail', run: () => go(`#/print/quote/${q.id}?mail=1`) },
    { label: 'Dupliquer (nouvelle version)', icon: 'copy', run: async () => { await save.flush(); const n = await persist('quote', { project_id: q.project_id, data: { ...JSON.parse(JSON.stringify(d)), status: 'brouillon', date: today(), valid: addDays(today(), num(company().quoteValidity) || 30), acceptedAt: null, sentAt: null, title: d.title } }); go(`#/quote/${n.id}`); } },
    ...(!isSimple() && (d.status === 'accepte' || d.avenantOf) ? [{ label: d.avenantOf ? 'Créer un autre avenant au même devis' : 'Créer un avenant (travaux en plus / en moins)', icon: 'plus', run: async () => { await save.flush(); createAvenant(q); } }] : []),
    { label: 'Ajouter les postes à ma bibliothèque', icon: 'book', run: async () => { await save.flush(); quoteToLibrary(q); } },
    { sep: true },
    { label: 'Supprimer le devis', danger: true, icon: 'trash', run: async () => { if (confirm(`Supprimer le devis ${q.number} ?`)) { await db.del('quote', q.id); go('#/quotes'); } } },
  ]);
  cleanupView = () => save.flush();
});

// Postes d'un devis → articles de la bibliothèque (réutilisables dans les prochains devis) ; un poste déjà présent (même nom et unité) est mis à jour
// auto : devis accepté → ses postes (prix de vente) alimentent la bibliothèque sans question
async function quoteToLibrary(q, { auto = false, quiet = false } = {}) {
  q = await fullOf('quote', q);
  const d = q.data; const disc = discPct(d) / 100;
  const items = d.lines.filter((l) => l.kind === 'item' && !l.option && !l.deduction && String(l.desc || '').trim() && num(l.price) > 0);
  if (!items.length) { if (!auto) toast('Aucun poste chiffré dans ce devis', 3000); return { c: 0, u: 0 }; }
  const v = auto ? { category: d.title || q.number, update: true } : await ask(`Ajouter ${items.length} poste(s) à la bibliothèque`, [
    { name: 'category', label: 'Catégorie', hint: 'Pour les retrouver (ex. Peinture, Rénovation…)' },
    { name: 'update', label: 'Mettre à jour les postes déjà présents (même désignation et unité)', type: 'check' },
  ], { category: d.title || q.number, update: true });
  if (!v) return { c: 0, u: 0 };
  const all = await db.list('article'); let c = 0; let u = 0;
  if (!quiet) toast('Enregistrement…', 20000);
  // sous-ligne d'un poste (« niveau 1 », « Niv.0 : », « Bois ») : nommée d'après le poste principal qui la précède
  let parent = '';
  const parentOf = new Map();
  for (const l of d.lines) {
    if (l.kind === 'title') { parent = ''; continue; }
    if (l.kind !== 'item') continue;
    const first = String(l.desc || '').split('\n')[0].trim();
    const short = first.length < 16 || /:\s*$/.test(first) || /^(niv(eau)?\.?\s*[-+\d]|[-–•])/i.test(first);
    if (short && parent) parentOf.set(l, `${parent} – ${first.replace(/\s*:\s*$/, '')}`);
    else if (!short) parent = first.replace(/\s*[–-]\s*niv(eau)?\.?\s*[-+]?\d.*$/i, ''); // « … – niveau 0 » : la base sert aux sous-lignes « niveau 1 »
  }
  for (const l of items) {
    const [name0, ...rest] = String(l.desc).split('\n'); const name = parentOf.get(l) || name0; const price = r2(num(l.price) * (1 - disc));
    const kind = TYPES[l.type] ? l.type : 'divers';
    const same = all.find((a) => normKey(a.data.name) === normKey(name) && (a.data.unit || 'u') === (l.unit || 'u'))
      // ancien nom trop court (« Niv.0 : ») enregistré depuis ce devis avant la v100 : renommé au lieu d'un doublon
      || (name !== name0 ? all.find((a) => a.data.fromQuote === q.number && normKey(a.data.name) === normKey(name0) && (a.data.unit || 'u') === (l.unit || 'u')) : null);
    // un devis plus ancien ne remplace pas le prix d'un devis plus récent
    if (same && same.data.quoteDate && d.date && same.data.quoteDate > d.date) continue;
    // déboursé : celui de la ligne, sinon celui déjà connu (prix d'achat appris des factures) – jamais effacé
    const cost = num(l.cost) > 0 ? num(l.cost) : same ? num(same.data.cost) : 0;
    // déjà présent : mis à jour si demandé, sauf un ouvrage calculé (composants / heures), qui garde sa composition
    if (same && (!v.update || (same.data.kind === 'ouvrage' && ((same.data.components || []).length || num(same.data.moHours))))) continue;
    const it = same || { data: {} }; const before = JSON.stringify(it.data);
    // sans déboursé connu : prix de vente fixe ; sinon déboursé + marge
    it.data = { ...it.data, name: name.trim(), desc: rest.join('\n').trim(), unit: l.unit || 'u', kind: same ? same.data.kind : kind, category: it.data.category || v.category, vat: num(l.vat),
      ...(cost > 0 ? { cost, margin: r2((price / cost - 1) * 100), price, priceMode: 'margin' } : { cost: 0, margin: 0, price, priceMode: 'fixed' }), fromQuote: q.number, quoteDate: d.date || today(), manual: true };
    if (same && JSON.stringify(it.data) === before) continue; // rien de changé : pas d'enregistrement (relecture rapide)
    await persist('article', it, { silent: true }); if (same) u++; else { c++; all.push(it); }
  }
  if (!quiet) toast(`Bibliothèque : ${c} poste(s) ajouté(s)${u ? `, ${u} mis à jour` : ''}`, 5000);
  return { c, u };
}

async function createProjectFromQuote(q) {
  q = await fullOf('quote', q);
  const t = totals(q.data);
  const p = await persist('project', { data: { name: q.data.title || `Chantier ${q.number}`, clientId: q.data.clientId, address: q.data.siteAddress || '', status: 'preparation', managerId: q.data.ownerId || S.me.id, start: today(), color: '#3b5bdb', budget: t.base } });
  q.project_id = p.id;
  await persist('quote', q);
  toast(`Chantier ${p.number} créé`);
  go(`#/project/${p.id}`);
}

// ---------------------------------------------------------------- Factures
const structComm = (n) => {
  const digits = String(n).replace(/\D/g, '').slice(-10).padStart(10, '0');
  const chk = (Number(BigInt(digits) % 97n) || 97).toString().padStart(2, '0');
  const s = digits + chk;
  return `+++${s.slice(0, 3)}/${s.slice(3, 7)}/${s.slice(7)}+++`;
};
async function newInvoice(preset) {
  const co = company();
  // facture faite pour une demande d'un responsable (Pilotage → Demandes de facture)
  if (S.billreqPending) { preset = { ...preset, data: { billreqId: S.billreqPending, ...(preset.data || {}) } }; S.billreqPending = null; }
  const it = await persist('invoice', { project_id: preset.project_id || null, data: { kind: 'facture', status: 'brouillon', date: today(), due: addDays(today(), num(co.paymentDays) || 30), payDays: num(co.paymentDays) || 30, defaultVat: defVat(), ownerId: S.me.id, billSame: true, lines: [], payments: [], discount: 0, reverse: false, notes: co.invoiceNotes || '', ...preset.data } });
  go(`#/invoice/${it.id}`);
}
// lignes d'une facture d'acompte : en % du devis, ou montant HTVA fixe (réparti au prorata des taux de TVA du devis)
function acompteLines(q, { pct, amount }) {
  const qt = totals(q.data); const many = qt.vats.length > 1; const tot = qt.base || 1;
  const p = amount != null ? amount / tot * 100 : num(pct);
  const lines = qt.vats.map((x) => ({ id: lid(), kind: 'item', desc: `${amount != null ? `Acompte de ${money(amount)} HTVA` : `Acompte de ${fnum(p)} %`} sur devis ${q.number}${amount != null ? ` (${fnum(p, 1)} % du devis)` : ''}${many ? ` (TVA ${fnum(x.rate)} %)` : ''}`,
    unit: 'forfait', qty: 1, price: r2(x.base * p / 100), vat: x.rate, type: 'divers' }));
  // montant fixe : les arrondis de la répartition reportés sur la dernière ligne (total exact)
  if (amount != null && lines.length) { const diff = r2(amount - lines.reduce((t, l) => t + l.price, 0)); lines[lines.length - 1].price = r2(lines[lines.length - 1].price + diff); }
  if (!qt.vats.length) lines.push({ id: lid(), kind: 'item', desc: `Acompte sur devis ${q.number}`, unit: 'forfait', qty: 1, price: r2(amount || 0), vat: defVat(), type: 'divers' });
  return lines;
}
async function invoiceFromQuote(q) {
  if (q.data && q.data._lite) { const direct = q._direct; q = await fullOf('quote', q); if (direct) q = { ...q, _direct: true }; }
  // avenant : facturé seul, ou inclus dans les états d'avancement / le solde du devis principal
  if (q.data.avenantOf && !q._direct) {
    const main = await db.get('quote', +q.data.avenantOf).catch(() => null);
    if (main) return menuSheet(`Avenant n° ${q.data.avenantNo} (${money(totals(q.data).base)} HT)`, [
      { label: `Dans les états d'avancement / le solde du devis ${main.number} (conseillé)`, primary: true, run: () => { if (q.data.status !== 'accepte') return toast('Marquez d\'abord l\'avenant comme accepté', 4000); invoiceFromQuote(main); } },
      { label: 'Facturer cet avenant à part', run: () => invoiceFromQuote({ ...q, _direct: true }) },
    ]);
  }
  const prev = (await db.list('invoice', { all: true })).filter((i) => invOfQuotes(i, [q.id]));
  const d = q.data; const disc = discPct(d) / 100; const qt = totals(d);
  const base = { project_id: q.project_id, data: { quoteId: q.id, clientId: d.clientId, reverse: !!d.reverse, title: d.title } };
  const many = qt.vats.length > 1;
  const prevBase = (list) => { const m = {}; for (const i of list) for (const [rate, v] of Object.entries(invBaseFor(i, q.id))) m[rate] = r2((m[rate] || 0) + v); return m; };
  const disco = (l) => (l.kind === 'item' ? { ...l, id: lid(), price: r2(num(l.price) * (1 - disc)) } : { ...l, id: lid() });
  const mk = (data) => newInvoice({ ...base, data: { ...base.data, ...data } });
  menuSheet(`Facturer le devis ${q.number}${prev.length ? ` (${prev.length} facture(s) existante(s))` : ''}`, [
    { label: `Facture totale (${money(qt.base)} HT)`, run: () => mk({ kind: 'facture', discount: num(d.discount), discountMode: d.discountMode, discountAmt: d.discountAmt, lines: d.lines.filter((l) => !l.option).map((l) => ({ ...l, id: lid() })) }) },
    { label: "Facture d'acompte (%)", run: async () => {
      const v = await ask("Facture d'acompte", [{ name: 'pct', label: 'Pourcentage du devis', type: 'percent', required: true }], { pct: 30 });
      if (!v) return;
      mk({ kind: 'acompte', lines: qt.vats.map((x) => ({ id: lid(), kind: 'item', desc: `Acompte de ${fnum(num(v.pct))} % sur devis ${q.number}${many ? ` (TVA ${fnum(x.rate)} %)` : ''}`, unit: 'forfait', qty: 1, price: r2(x.base * num(v.pct) / 100), vat: x.rate, type: 'divers' })) });
    } },
    { label: "Facture d'acompte (montant HTVA)", run: async () => {
      const v = await ask("Facture d'acompte", [{ name: 'amount', label: `Montant de l'acompte HTVA (devis : ${money(qt.base)} HT)`, type: 'money', required: true }]);
      if (!v || !(num(v.amount) > 0)) return;
      if (num(v.amount) > qt.base + 0.005 && !confirm(`L'acompte (${money(num(v.amount))}) dépasse le montant du devis (${money(qt.base)} HT). Continuer ?`)) return;
      mk({ kind: 'acompte', lines: acompteLines(q, { amount: num(v.amount) }) });
    } },
    { label: "Facture d'avancement (état des travaux)", run: () => progressInvoice(q, prev, base) },
    { label: `Pro forma du devis total (${money(qt.base)} HT) – sans valeur fiscale`, run: () => mk({ kind: 'proforma', proformaKind: 'facture', discount: num(d.discount), discountMode: d.discountMode, discountAmt: d.discountAmt, lines: d.lines.filter((l) => !l.option).map((l) => ({ ...l, id: lid() })) }) },
    { label: "Pro forma d'acompte (% ou montant HTVA) – sans valeur fiscale", run: async () => {
      const v = await ask("Pro forma d'acompte", [{ name: 'pct', label: 'Pourcentage du devis (laisser vide si montant)', type: 'percent' }, { name: 'amount', label: `ou montant HTVA (devis : ${money(qt.base)} HT)`, type: 'money' }], { pct: 30 });
      if (!v || !(num(v.pct) > 0 || num(v.amount) > 0)) return;
      mk({ kind: 'proforma', proformaKind: 'acompte', lines: acompteLines(q, num(v.amount) > 0 ? { amount: num(v.amount) } : { pct: num(v.pct) }) });
    } },
    { label: 'Reprendre des factures déjà émises (autre logiciel)…', run: () => historyFromOtherApp(q, prev, base) },
    { label: 'Facture de solde (reste à facturer)', run: async () => {
      const pb = prevBase(prev);
      // devis + avenants acceptés (sauf ceux déjà facturés à part), chacun avec sa remise
      const lines = (await marketLines(q, { separatelyBilled: false })).map(({ _disc, avenant, ...l }) => (l.kind === 'item' ? { ...l, id: lid(), price: r2(num(l.price) * (1 - num(_disc))) } : { ...l, id: lid() }));
      for (const [rate, b] of Object.entries(pb)) if (Math.abs(b) > 0.005) lines.push({ id: lid(), kind: 'item', deduction: 'previous', desc: `Déjà facturé (${prev.map((i) => i.number || 'brouillon').join(', ')})${many ? ` – TVA ${fnum(+rate)} %` : ''}`, unit: 'forfait', qty: 1, price: -b, vat: +rate, type: 'divers' });
      mk({ kind: 'finale', lines });
    } },
  ]);
}
// ---------------------------------------------------------------- Reprise d'un chantier commencé dans un autre logiciel
// Acomptes et états d'avancement déjà facturés : encodés avec leur numéro d'origine (factures « reprises »), pour que
// le prochain état reparte du bon cumul et que l'acompte déjà déduit soit pris en compte.
async function historyFromOtherApp(q, prev, base) {
  q = await fullOf('quote', q); prev = await fullList('invoice', prev);
  const d = q.data; const disc = discPct(d) / 100; const rate0 = (totals(d).vats[0] || { rate: defVat() }).rate;
  const src = d.lines.filter((l) => l.kind === 'title' || (l.kind === 'item' && !l.option));
  const rows = src.map((l) => (l.kind === 'title' ? { lineId: l.id, kind: 'title', level: tlevel(l), desc: l.desc, ...(l.no ? { no: l.no } : {}) }
    : { lineId: l.id, kind: 'item', desc: l.desc, ...(l.no ? { no: l.no } : {}), unit: l.unit, vat: num(l.vat), type: l.type, qty: num(l.qty), price: r2(num(l.price) * (1 - disc)), prev: 0, cum: 0 }));
  const nos = numbering(rows); const amt = (r, pct) => r2(r.qty * r.price * pct / 100);
  const acs = [{ number: '', date: '', ht: '', rate: rate0, paid: true }];
  const m = modal(`${mhead(`Reprise de la facturation – devis ${q.number}`)}<div class="m-body">
    <p class="muted">Pour un chantier commencé dans un autre logiciel : encodez ce qui est <b>déjà facturé</b>. Ces factures gardent leur numéro d'origine, ne sont renvoyées ni au client ni au comptable, et la suite (prochain état d'avancement, déduction de l'acompte, solde) en tient compte.${prev.length ? ` <b>Ce devis a déjà ${prev.length} facture(s) dans BâtiPro.</b>` : ''}</p>
    <div class="section-t">1. Factures d'acompte déjà émises</div><div data-acs></div><button type="button" class="btn sm" data-addac>${I.plus} Ajouter un acompte</button>
    <div class="section-t">2. Factures simples déjà émises (travaux, solde, suppléments…)</div><div data-fs></div><button type="button" class="btn sm" data-addfs>${I.plus} Ajouter une facture</button>
    <div class="section-t">3. États d'avancement déjà facturés</div>
    <label class="chk"><input type="checkbox" data-hasea>&nbsp;Il y a déjà des états d'avancement</label>
    <div data-ea hidden><div class="grid-form">${fieldHTML({ name: 'eano', label: 'N° du dernier état (ex. 2 pour EA2)', type: 'number' }, 2)}${fieldHTML({ name: 'eanum', label: 'Numéros des factures (ex. 2026-012, 2026-019)' }, '')}
      ${fieldHTML({ name: 'eadate', label: 'Date du dernier état', type: 'date' }, '')}${fieldHTML({ name: 'eaded', label: 'Acompte déjà déduit sur ces états (HT)', type: 'money' }, '')}</div>
      <p class="muted sm">Avancement <b>cumulé</b> à la fin du dernier état (ex. EA1 15 % + EA2 10 % → 25 %). Sur un chapitre, le % s'applique à toutes ses lignes.</p>
      <div class="btns"><label class="pg-chap">Tout le devis <input class="pct" data-allp inputmode="decimal" placeholder="—"><em>%</em></label></div>
      <div class="pg-list">${rows.map((r, i) => (r.kind === 'title'
    ? `<div class="pg-sec ${r.level === 2 ? 'lv2' : ''}" ${String(r.desc || '').trim() ? '' : 'hidden'}><span class="pg-no">${esc(String(nos[i]).replace(/(\.0)+$/, ''))}</span><b class="pg-t">${esc(r.desc)}</b><label class="pg-chap"><input class="pct" data-ch="${i}" inputmode="decimal" placeholder="—"><em>%</em></label><b class="pg-amt" data-ct="${i}"></b></div>`
    : `<div class="pg-row" data-r="${i}"><div class="pg-desc"><span class="pg-no">${esc(String(nos[i]).replace(/(\.0)+$/, ''))}</span><span class="pg-d">${esc(r.desc.split('\n')[0])}</span></div>
        <div class="pg-in"><span class="pg-cum"><small>Marché</small><b>${money(amt(r, 100))}</b></span><label><span>Cumul facturé</span><input class="pct" data-p="${i}" inputmode="decimal" value="0"><em>%</em></label><span class="pg-per"><small>Montant cumulé</small><b data-per="${i}"></b></span></div></div>`)).join('')}</div>
      <div class="totals"><div class="tr big"><span>Total HT déjà facturé en états</span><span data-t1></span></div><div class="tr int"><span>Avancement global</span><span data-t2></span></div></div></div>
    </div><div class="m-foot"><span class="grow"></span><button class="btn" data-close>Annuler</button><button class="btn primary" data-ok>Enregistrer la reprise</button></div>`, { wide: true });
  const drawAcs = () => {
    $('[data-acs]', m.el).innerHTML = acs.map((a, i) => `<div class="grid-form hist-ac" data-ac="${i}">${fieldHTML({ name: 'number', label: 'N° de facture' }, a.number)}${fieldHTML({ name: 'date', label: 'Date', type: 'date' }, a.date)}
      ${fieldHTML({ name: 'ht', label: 'Montant HT', type: 'money' }, a.ht)}${fieldHTML({ name: 'rate', label: 'TVA', type: 'select', options: vatOptions(a.rate) }, a.rate)}${fieldHTML({ name: 'paid', label: 'Payée', type: 'check' }, a.paid)}</div>`).join('');
    $$('[data-ac]', m.el).forEach((row) => { const a = acs[+row.dataset.ac]; $$('input,select', row).forEach((inp) => { inp.oninput = inp.onchange = () => { a[inp.name] = inp.type === 'checkbox' ? inp.checked : inp.value; }; }); });
  };
  drawAcs();
  // factures simples déjà émises : n°, date, objet, montant HT, TVA, payée
  const fs = [];
  const drawFs = () => {
    $('[data-fs]', m.el).innerHTML = fs.map((a, i) => `<div class="grid-form hist-ac" data-fsi="${i}">${fieldHTML({ name: 'number', label: 'N° de facture' }, a.number)}${fieldHTML({ name: 'date', label: 'Date', type: 'date' }, a.date)}
      ${fieldHTML({ name: 'desc', label: 'Objet (facultatif)' }, a.desc)}${fieldHTML({ name: 'ht', label: 'Montant HT', type: 'money' }, a.ht)}${fieldHTML({ name: 'rate', label: 'TVA', type: 'select', options: vatOptions(a.rate) }, a.rate)}${fieldHTML({ name: 'paid', label: 'Payée', type: 'check' }, a.paid)}</div>`).join('');
    $$('[data-fsi]', m.el).forEach((row) => { const a = fs[+row.dataset.fsi]; $$('input,select', row).forEach((inp) => { inp.oninput = inp.onchange = () => { a[inp.name] = inp.type === 'checkbox' ? inp.checked : inp.value; }; }); });
  };
  $('[data-addfs]', m.el).onclick = () => { fs.push({ number: '', date: '', desc: '', ht: '', rate: rate0, paid: true }); drawFs(); };
  $('[data-addac]', m.el).onclick = () => { acs.push({ number: '', date: '', ht: '', rate: rate0, paid: true }); drawAcs(); };
  const items = rows.filter((r) => r.kind === 'item');
  const upd = () => {
    rows.forEach((r, i) => { if (r.kind === 'item') $(`[data-per="${i}"]`, m.el).textContent = money(amt(r, r.cum)); });
    rows.forEach((r, i) => { if (r.kind === 'title') $(`[data-ct="${i}"]`, m.el).textContent = money(rows.slice(i + 1, blockEnd(rows, i)).filter((x) => x.kind === 'item').reduce((a, x) => a + amt(x, x.cum), 0)); });
    const market = items.reduce((a, r) => a + amt(r, 100), 0); const cum = items.reduce((a, r) => a + amt(r, r.cum), 0);
    $('[data-t1]', m.el).textContent = money(cum); $('[data-t2]', m.el).textContent = `${fnum(market ? cum / market * 100 : 0, 1)} %`;
  };
  const setP = (i, v) => { rows[i].cum = Math.min(100, Math.max(0, num(v))); $(`[data-p="${i}"]`, m.el).value = r2(rows[i].cum); };
  $$('[data-p]', m.el).forEach((inp) => { inp.oninput = () => { rows[+inp.dataset.p].cum = Math.min(100, Math.max(0, num(inp.value))); upd(); }; });
  $$('[data-ch]', m.el).forEach((inp) => { inp.onchange = () => { if (inp.value.trim() === '') return; const i = +inp.dataset.ch; rows.slice(i + 1, blockEnd(rows, i)).forEach((r, k) => { if (r.kind === 'item') setP(i + 1 + k, inp.value); }); upd(); }; });
  $('[data-allp]', m.el).onchange = (e) => { if (e.target.value.trim() === '') return; rows.forEach((r, i) => { if (r.kind === 'item') setP(i, e.target.value); }); upd(); };
  $('[data-hasea]', m.el).onchange = (e) => { $('[data-ea]', m.el).hidden = !e.target.checked; };
  upd();
  $('[data-ok]', m.el).onclick = async () => {
    const hasEa = $('[data-hasea]', m.el).checked;
    const okAcs = acs.filter((a) => num(a.ht));
    if (okAcs.some((a) => !a.number || !a.date)) return toast('Indiquez le numéro et la date de chaque acompte', 4000);
    if (hasEa && !items.some((r) => r.cum > 0)) return toast('Encodez l\'avancement cumulé (ou décochez « états d\'avancement »)', 4000);
    if (hasEa && !$('[name=eadate]', m.el).value) return toast('Indiquez la date du dernier état', 4000);
    const okFs = fs.filter((a) => num(a.ht));
    if (okFs.some((a) => !a.number || !a.date)) return toast('Indiquez le numéro et la date de chaque facture', 4000);
    if (!okAcs.length && !okFs.length && !hasEa) return toast('Rien à reprendre', 3000);
    const mk = async (data, number) => {
      const it = await persist('invoice', { project_id: base.project_id || null, data: { status: 'emise', external: true, ownerId: S.me.id, billSame: true, payments: [], discount: 0, reverse: !!d.reverse, defaultVat: rate0, notes: '', ...base.data, ...data } });
      it.number = number; await persist('invoice', it, { silent: true }); return it;
    };
    for (const a of okAcs) {
      const ht = r2(num(a.ht)); const ttc = r2(ht * (1 + (d.reverse ? 0 : num(a.rate)) / 100));
      await mk({ kind: 'acompte', date: a.date, due: a.date, emittedAt: a.date, payDays: 0, title: `Acompte – ${d.title || q.number}`,
        lines: [{ id: lid(), kind: 'item', desc: `Acompte sur devis ${q.number} (facture ${a.number}, reprise de l'ancien logiciel)`, unit: 'forfait', qty: 1, price: ht, vat: num(a.rate), type: 'divers' }],
        payments: a.paid ? [{ date: a.date, amount: ttc, method: 'Virement', note: 'Reprise' }] : [] }, a.number);
    }
    for (const a of okFs) {
      const ht = r2(num(a.ht)); const ttc = r2(ht * (1 + (d.reverse ? 0 : num(a.rate)) / 100));
      await mk({ kind: 'facture', date: a.date, due: a.date, emittedAt: a.date, payDays: 0, title: a.desc || d.title || q.number,
        lines: [{ id: lid(), kind: 'item', desc: `${a.desc || `Travaux – devis ${q.number}`} (facture ${a.number}, reprise de l'ancien logiciel)`, unit: 'forfait', qty: 1, price: ht, vat: num(a.rate), type: 'divers' }],
        payments: a.paid ? [{ date: a.date, amount: ttc, method: 'Virement', note: 'Reprise' }] : [] }, a.number);
    }
    if (hasEa) {
      const no = Math.max(1, num($('[name=eano]', m.el).value) || 1); const date = $('[name=eadate]', m.el).value; const ded = r2(num($('[name=eaded]', m.el).value));
      const lines = []; let pending = [];
      rows.forEach((r) => {
        if (r.kind === 'title') { pending = pending.filter((x) => tlevel(x) < r.level); pending.push({ id: lid(), kind: 'title', level: r.level === 2 ? 2 : undefined, desc: r.desc }); return; }
        if (!r.cum) return; lines.push(...pending); pending = [];
        lines.push({ id: lid(), kind: 'item', srcId: r.lineId, desc: r.desc, unit: r.unit, qty: Math.round(r.qty * r.cum / 100 * 10000) / 10000, price: r.price, vat: r.vat, type: r.type });
      });
      if (ded > 0) lines.push({ id: lid(), kind: 'item', deduction: 'acompte', desc: 'Déduction acompte (états repris)', unit: 'forfait', qty: 1, price: -ded, vat: rate0, type: 'divers' });
      await mk({ kind: 'situation', situationNo: no, ref: `EA${no}`, date, due: date, emittedAt: date, payDays: 0, title: d.title || q.number, progressRows: rows.map((r) => ({ ...r })), lines,
        docNote: `États d'avancement 1 à ${no} repris de l'ancien logiciel`, ea: { status: 'approuve' } }, $('[name=eanum]', m.el).value.trim() || `EA1-${no} (reprise)`);
    }
    m.close(); toast('Reprise enregistrée : le prochain état d\'avancement partira de ce cumul', 5000); render();
  };
}

// ---------------------------------------------------------------- États d'avancement
// Devis d'une facture : un seul (quoteId) ou plusieurs (état d'avancement regroupant plusieurs devis : quoteIds)
const invQuoteIds = (i) => ((i.data.quoteIds || []).length ? i.data.quoteIds.map(Number) : i.data.quoteId ? [+i.data.quoteId] : []);
const invOfQuotes = (i, ids) => invQuoteIds(i).some((x) => ids.map(Number).includes(x));
// clé d'une ligne dans un état : son id dans un état d'un seul devis, « devis:ligne » dans un état qui en regroupe plusieurs
const eaKey = (inv, qid, raw) => (invQuoteIds(inv).length > 1 ? `${qid}:${raw}` : raw);
// Pourcentage cumulé déjà facturé pour une ligne `raw` du devis `qid` (hors facture `exceptId`), états d'un ou de plusieurs devis
function prevProgress(list, raw, exceptId, qid) {
  let m = 0;
  for (const i of list) {
    if (i.id === exceptId || i.data.kind !== 'situation') continue;
    if (qid && invQuoteIds(i).length && !invQuoteIds(i).includes(+qid)) continue;
    const key = qid ? eaKey(i, qid, raw) : raw;
    const r = (i.data.progressRows || []).find((x) => x.lineId === key);
    m = Math.max(m, r ? num(r.cum) : num((i.data.progress || {})[key]));
  }
  return m;
}
// Part d'une facture qui revient au devis `qid` (état regroupant plusieurs devis : ses postes + sa part des déductions), HT par taux
function invBaseFor(i, qid) {
  const ids = invQuoteIds(i);
  if (ids.length <= 1) { const m = {}; for (const v of totals(i.data).vats) m[v.rate] = r2((m[v.rate] || 0) + v.base); return m; }
  const own = (l) => String(l.srcId || '').startsWith(`${qid}:`);
  const items = (i.data.lines || []).filter((l) => l.kind === 'item');
  const gross = (ls) => ls.reduce((a, l) => a + r2(num(l.qty) * num(l.price)), 0);
  const work = items.filter((l) => l.srcId); const all = gross(work); const mine = gross(work.filter(own));
  const share = all ? mine / all : 0; const m = {};
  for (const l of items) { const v = r2(num(l.qty) * num(l.price)) * (l.srcId ? (own(l) ? 1 : 0) : share); m[num(l.vat)] = r2((m[num(l.vat)] || 0) + v); }
  return m;
}
// ---------------------------------------------------------------- Avenants (travaux en plus ou en moins après l'acceptation du devis)
// Un avenant est un devis lié (avenantOf = devis principal), numéroté 1, 2, 3… ; une fois accepté, ses postes s'ajoutent
// au marché : états d'avancement, facture de solde et récapitulatif du devis principal en tiennent compte.
const avenantsOf = (q, quotes) => quotes.filter((x) => +x.data.avenantOf === q.id).sort((a, b) => num(a.data.avenantNo) - num(b.data.avenantNo));
async function marketLines(q, { separatelyBilled = true } = {}) {
  q = await fullOf('quote', q);
  const d = q.data; const out = [];
  d.lines.forEach((l) => { if (l.kind === 'title' || (l.kind === 'item' && !l.option)) out.push({ ...l, _disc: discPct(d) / 100 }); });
  if (d.avenantOf) return out;
  const [quotes, invoices] = await Promise.all([db.list('quote', { lite: true }), separatelyBilled ? [] : db.list('invoice', { lite: true })]);
  for (const avLite of avenantsOf(q, quotes).filter((x) => x.data.status === 'accepte')) {
    if (!separatelyBilled && invoices.some((i) => +i.data.quoteId === avLite.id)) continue; // avenant déjà facturé à part
    const av = await db.get('quote', avLite.id); // ses lignes
    out.push({ id: `av${av.id}`, kind: 'title', desc: `Avenant n° ${av.data.avenantNo} – ${av.data.title || av.number}`, avenant: av.id });
    av.data.lines.forEach((l) => { if (l.kind === 'title') out.push({ ...l, level: 2, avenant: av.id }); else if (l.kind === 'item' && !l.option) out.push({ ...l, _disc: discPct(av.data) / 100, avenant: av.id }); });
  }
  return out;
}
async function createAvenant(q) {
  q = await fullOf('quote', q);
  const quotes = await db.list('quote');
  const main = q.data.avenantOf ? quotes.find((x) => x.id === +q.data.avenantOf) || q : q;
  const no = Math.max(0, ...avenantsOf(main, quotes).map((x) => num(x.data.avenantNo))) + 1;
  const v = await ask(`Avenant n° ${no} au devis ${main.number}`, [
    { name: 'title', label: 'Objet de l\'avenant', required: true, placeholder: 'ex. Travaux supplémentaires salle de bain' },
  ], { title: '' });
  if (!v) return;
  const d = main.data;
  newQuote({ projectId: main.project_id, clientId: d.clientId, title: v.title, siteAddress: d.siteAddress, reverse: !!d.reverse, discount: 0, avenantOf: main.id, avenantNo: no, parentNumber: main.number,
    intro: `Avenant n° ${no} au devis ${main.number}${d.title ? ` « ${d.title} »` : ''}. Travaux en plus (ou en moins : quantité ou prix négatif) par rapport au devis accepté.` });
}
// Acomptes du devis et montants déjà déduits par taux (hors facture `exceptId`)
function acompteState(list, exceptId) {
  const adv = {}; const done = {};
  for (const i of list) {
    if (i.id === exceptId) continue;
    if (i.data.kind === 'acompte') for (const v of totals(i.data).vats) adv[v.rate] = r2((adv[v.rate] || 0) + v.base);
    if (i.data.kind === 'situation') for (const l of i.data.lines || []) if (l.kind === 'item' && l.deduction === 'acompte') done[num(l.vat)] = r2((done[num(l.vat)] || 0) - r2(num(l.qty) * num(l.price)));
  }
  return { adv, done, advTotal: r2(Object.values(adv).reduce((a, v) => a + v, 0)), doneTotal: r2(Object.values(done).reduce((a, v) => a + v, 0)) };
}

// existing : facture d'avancement en brouillon à modifier
// extraQuotes : autres devis acceptés du chantier facturés dans le même état d'avancement (un chapitre par devis)
async function progressInvoice(q, prev, base, existing, extraQuotes = []) {
  q = await fullOf('quote', q); prev = await fullList('invoice', prev); if (existing) existing = await fullOf('invoice', existing);
  const d = q.data;
  let qs = [q];
  if (existing && (existing.data.quoteIds || []).length > 1) qs = await Promise.all(existing.data.quoteIds.map((x) => (+x === q.id ? q : db.get('quote', +x))));
  else if (extraQuotes.length) qs = [q, ...(await Promise.all(extraQuotes.map((x) => fullOf('quote', x))))];
  const multi = qs.length > 1;
  // marché = devis + avenants acceptés (chaque avenant : un chapitre « Avenant n° … », sa remise propre) ; plusieurs devis : un chapitre par devis
  const src = [];
  for (const qq of qs) {
    const ls = await marketLines(qq);
    if (!multi) { ls.forEach((l) => src.push({ ...l, _q: qq.id, _raw: l.id })); continue; }
    src.push({ id: `q${qq.id}`, kind: 'title', desc: `Devis ${qq.number || ''}${qq.data.title ? ` – ${qq.data.title}` : ''}`, _q: qq.id, _raw: `q${qq.id}`, _head: true });
    ls.forEach((l) => src.push({ ...l, ...(l.kind === 'title' ? { level: 2 } : {}), _q: qq.id, _raw: l.id, id: `${qq.id}:${l.id}` }));
  }
  const old = existing ? existing.data.progressRows || [] : [];
  // dernier mode de saisie de chaque ligne (en % ou en quantité) : repris d'un état à l'autre
  const lastMode = (qid, raw) => { const sits = prev.filter((i) => i.data.kind === 'situation' && (!existing || i.id !== existing.id) && (!invQuoteIds(i).length || invQuoteIds(i).includes(+qid))).sort((a, b) => num(b.data.situationNo) - num(a.data.situationNo)); for (const i of sits) { const r = (i.data.progressRows || []).find((x) => x.lineId === eaKey(i, qid, raw)); if (r && r.mode) return r.mode; } return 'pct'; };
  const rows = src.map((l) => (l.kind === 'title' ? { lineId: l.id, kind: 'title', level: l._head ? 1 : tlevel(l), desc: l.desc, ...(l.no && !multi ? { no: l.no } : {}), ...(l.avenant ? { avenant: l.avenant } : {}), ...(multi ? { quoteId: l._q } : {}) } : {
    lineId: l.id, kind: 'item', desc: l.desc, ...(l.no && !multi ? { no: l.no } : {}), unit: l.unit, vat: num(l.vat), type: l.type, qty: num(l.qty), price: r2(num(l.price) * (1 - num(l._disc))),
    prev: prevProgress(prev, l._raw, existing && existing.id, l._q), ...(l.avenant ? { avenant: l.avenant } : {}), ...(multi ? { quoteId: l._q } : {}), _q: l._q, _raw: l._raw,
  }));
  rows.forEach((r) => { if (r.kind === 'item') { const o = old.find((x) => x.lineId === r.lineId); r.cum = o ? num(o.cum) : r.prev; r.mode = o && o.mode ? o.mode : lastMode(r._q, r._raw); } });
  // numéro suivant (un état repris d'un autre logiciel peut porter le n° 2, 3…)
  const n = existing ? existing.data.situationNo : Math.max(0, ...prev.filter((i) => i.data.kind === 'situation').map((i) => num(i.data.situationNo) || 1)) + 1;
  const ac = acompteState(prev, existing && existing.id);
  const nos = numbering(rows);
  // avenants : inclus (acceptés) ou en attente d'acceptation
  const avAll = d.avenantOf ? [] : avenantsOf(q, await db.list('quote'));
  const avWait = avAll.filter((x) => x.data.status !== 'accepte' && !['refuse', 'annule'].includes(x.data.status));
  const avIn = avAll.filter((x) => x.data.status === 'accepte');
  const avInfo = avAll.length ? `<p class="muted sm">${avIn.length ? `Avenants inclus : ${avIn.map((x) => `n° ${esc(x.data.avenantNo)} (${money(totals(x.data).base)})`).join(', ')}.` : ''}${avWait.length ? ` <span class="late">Pas encore accepté${avWait.length > 1 ? 's' : ''}, donc pas inclus : ${avWait.map((x) => `<a href="#/quote/${x.id}" data-close>avenant n° ${esc(x.data.avenantNo)}</a>`).join(', ')}.</span>` : ''}</p>` : '';
  const amt = (r, pct) => r2(r.qty * r.price * pct / 100);
  const m = modal(`${mhead(`État d'avancement n° ${n} (EA${n}) – ${multi ? `devis ${qs.map((x) => x.number).join(' + ')}` : `devis ${q.number}`}`)}<div class="m-body">
    ${multi ? `<div class="hint-box">Un seul état d'avancement pour <b>${qs.length} devis</b> (un chapitre par devis) : marché total ${money(qs.reduce((a, x) => a + totals(x.data).base, 0))} HT. Chaque devis garde son propre cumul.</div>` : ''}
    <p class="muted">Encodez ce que vous avez <b>avancé depuis l'état précédent</b> (en % ou en quantité) : le cumul total et ce qui reste se calculent tout seuls. Ex. : EA1 15 % → cumul 15 %, reste 85 % ; EA2 + 10 % → cumul 25 %, reste 75 %. Sur un chapitre, le % s'applique à toutes ses lignes.</p>
    <div class="btns"><button class="btn sm" data-all="100">Tout terminer (cumul 100 %)</button><button class="btn sm" data-all="prev">Tout à 0 % pour cet état</button>${d.avenantOf || multi ? '' : `<span class="grow"></span><button class="btn sm" data-addav>${I.plus} Ajouter un avenant</button>`}</div>
    ${avInfo}
    <div class="pg-list">
    ${rows.map((r, i) => (r.kind === 'title'
    ? `<div class="pg-sec ${r.level === 2 ? 'lv2' : ''}" ${String(r.desc || '').trim() ? '' : 'hidden'}><span class="pg-no">${esc(String(nos[i]).replace(/(\.0)+$/, ''))}</span><b class="pg-t">${esc(r.desc)}</b><label class="pg-chap" title="Avancement de cet état, appliqué à tout le chapitre"><input class="pct" data-ch="${i}" inputmode="decimal" placeholder="—"><em>%</em></label><b class="pg-amt" data-ct="${i}"></b></div>`
    : `<div class="pg-row" data-r="${i}">
        <div class="pg-desc"><span class="pg-no">${esc(String(nos[i]).replace(/(\.0)+$/, ''))}</span><span class="pg-d" title="${esc(r.desc)}">${esc(r.desc.split('\n')[0])}</span></div>
        <div class="pg-meta"><span>Prévu <b>${fnum(r.qty, 3)} ${esc(r.unit || '')}</b></span><span>PU <b>${money(r.price)}</b></span><span>Marché <b>${money(amt(r, 100))}</b></span><span>Déjà fait (états précédents) <b>${fnum(r.prev, 1)} %</b></span></div>
        <div class="pg-in"><label><span>Cet état +</span><input class="pct" data-p="${i}" inputmode="decimal" value="${r2(r.cum - r.prev)}"><em>%</em></label><label><span>ou</span><input class="pct" data-q="${i}" inputmode="decimal" value="${r2(r.qty * (r.cum - r.prev) / 100)}"><em>${esc(r.unit || 'qté')}</em></label>
          <span class="pg-cum"><small>Cumul total</small><b data-cum="${i}"></b></span><span class="pg-cum"><small>Reste</small><b data-rest="${i}"></b></span><span class="pg-per"><small>Montant cet état</small><b data-per="${i}"></b></span></div>
      </div>`)).join('')}
    </div>
    ${ac.advTotal ? `<div class="card flat"><b>Acomptes facturés : ${money(ac.advTotal)} HT</b> · déjà déduits ${money(ac.doneTotal)} · reste ${money(ac.advTotal - ac.doneTotal)}
      <div class="grid-form" style="margin-top:8px">${fieldHTML({ name: 'dmode', label: 'Déduction de l\'acompte', type: 'select', options: [['prorata', 'Au prorata de l\'avancement (recommandé)'], ['pct', 'Pourcentage de cet état (je choisis le %)'], ['manual', 'Montant libre HT'], ['none', 'Pas de déduction sur cet état']] }, existing ? existing.data.deductMode || 'prorata' : 'prorata')}${fieldHTML({ name: 'damount', label: 'Montant HT à déduire', type: 'money' }, existing ? existing.data.deductAmount || '' : '')}${fieldHTML({ name: 'dpct', label: '% de cet état à déduire', type: 'percent' }, existing && existing.data.deductPct != null ? existing.data.deductPct : 30)}</div></div>` : ''}
    <div class="totals"><div class="tr"><span>Sous-total n°1 (travaux de cet état)</span><b data-t1></b></div>${ac.advTotal ? '<div class="tr"><span>Déduction acompte</span><b data-t2></b></div>' : ''}<div class="tr big"><span>Sous-total n°2 (HT facturé)</span><span data-t3></span></div><div class="tr int"><span>Avancement global cumulé</span><span data-t4></span></div></div></div>
    <div class="m-foot"><span class="grow"></span><button class="btn" data-close>Annuler</button><button class="btn primary" data-ok>${existing ? 'Mettre à jour la facture' : 'Créer la facture'}</button></div>`, { wide: true });
  const items = rows.filter((r) => r.kind === 'item');
  const clamp = (x) => Math.min(100, Math.max(0, x));
  const deduction = () => {
    if (!ac.advTotal) return {};
    const mode = $('[name=dmode]', m.el).value;
    $('[name=damount]', m.el).closest('.field').hidden = mode !== 'manual';
    $('[name=dpct]', m.el).closest('.field').hidden = mode !== 'pct';
    const remain = {}; for (const [rate, v] of Object.entries(ac.adv)) remain[rate] = r2(v - (ac.done[rate] || 0));
    const out = {};
    if (mode === 'none') return out;
    const period = {}; const market = {};
    for (const r of items) { period[r.vat] = (period[r.vat] || 0) + amt(r, r.cum - r.prev); market[r.vat] = (market[r.vat] || 0) + amt(r, 100); }
    const allDone = items.every((r) => r.cum >= 100);
    // % choisi du montant de cet état (par taux de TVA), sans dépasser l'acompte restant
    if (mode === 'pct') {
      const pc = Math.max(0, num($('[name=dpct]', m.el).value)) / 100;
      for (const [rate, v] of Object.entries(remain)) if (v > 0) out[rate] = r2(Math.min(v, Math.max(0, (period[rate] || 0) * pc)));
      return out;
    }
    if (mode === 'manual') {
      const want = num($('[name=damount]', m.el).value); const totRemain = Object.values(remain).reduce((a, v) => a + Math.max(0, v), 0);
      for (const [rate, v] of Object.entries(remain)) if (v > 0 && totRemain) out[rate] = r2(Math.min(v, want * v / totRemain));
      return out;
    }
    for (const [rate, v] of Object.entries(remain)) {
      if (v <= 0) continue;
      out[rate] = allDone ? v : r2(Math.min(v, Math.max(0, ac.adv[rate] * (period[rate] || 0) / (market[rate] || 1))));
    }
    return out;
  };
  const upd = () => {
    let t1 = 0;
    rows.forEach((r, i) => {
      if (r.kind !== 'item') return;
      const p = amt(r, r.cum - r.prev); t1 += p;
      $(`[data-per="${i}"]`, m.el).textContent = money(p);
      $(`[data-cum="${i}"]`, m.el).textContent = `${fnum(r.cum, 1)} %`; $(`[data-rest="${i}"]`, m.el).textContent = `${fnum(100 - r.cum, 1)} %`;
      $(`[data-r="${i}"]`, m.el).classList.toggle('neg', r.cum < r.prev);
    });
    rows.forEach((r, i) => { if (r.kind === 'title') { const end = blockEnd(rows, i); $(`[data-ct="${i}"]`, m.el).textContent = money(rows.slice(i + 1, end).filter((x) => x.kind === 'item').reduce((a, x) => a + amt(x, x.cum - x.prev), 0)); } });
    const ded = Object.values(deduction()).reduce((a, v) => a + v, 0);
    const market = items.reduce((a, r) => a + amt(r, 100), 0); const cum = items.reduce((a, r) => a + amt(r, r.cum), 0);
    $('[data-t1]', m.el).textContent = money(t1);
    if ($('[data-t2]', m.el)) $('[data-t2]', m.el).textContent = money(-ded);
    $('[data-t3]', m.el).textContent = money(t1 - ded);
    $('[data-t4]', m.el).textContent = `${fnum(market ? (cum / market) * 100 : 0, 1)} % – ${money(cum)} / ${money(market)}`;
  };
  // saisie de l'avancement de cet état (différence) ; le cumul = états précédents + cet état, jamais au-delà de 100 %
  const setRow = (i, cum) => { const r = rows[i]; r.cum = clamp(cum); $(`[data-p="${i}"]`, m.el).value = r2(r.cum - r.prev); $(`[data-q="${i}"]`, m.el).value = r2(r.qty * (r.cum - r.prev) / 100); };
  $$('[data-p]', m.el).forEach((inp) => { inp.oninput = () => { const r = rows[+inp.dataset.p]; r.mode = 'pct'; r.cum = clamp(r.prev + num(inp.value)); $(`[data-q="${inp.dataset.p}"]`, m.el).value = r2(r.qty * (r.cum - r.prev) / 100); upd(); }; inp.onblur = () => setRow(+inp.dataset.p, rows[+inp.dataset.p].cum); });
  $$('[data-q]', m.el).forEach((inp) => { inp.oninput = () => { const r = rows[+inp.dataset.q]; r.mode = 'qty'; r.cum = r.qty ? clamp(r.prev + num(inp.value) / r.qty * 100) : r.prev; $(`[data-p="${inp.dataset.q}"]`, m.el).value = r2(r.cum - r.prev); upd(); }; inp.onblur = () => setRow(+inp.dataset.q, rows[+inp.dataset.q].cum); });
  $$('[data-ch]', m.el).forEach((inp) => {
    inp.onchange = () => {
      if (inp.value.trim() === '') return;
      const i = +inp.dataset.ch; const v = clamp(num(inp.value));
      rows.slice(i + 1, blockEnd(rows, i)).forEach((r, k) => { if (r.kind === 'item') { r.mode = 'pct'; setRow(i + 1 + k, r.prev + v); } });
      upd();
    };
  });
  // nouvel avenant depuis l'état : on le crée (postes, puis « Accepté ») et on revient faire l'état, qui l'inclura
  const addAv = $('[data-addav]', m.el); if (addAv) addAv.onclick = () => { m.close(); toast('Remplissez l\'avenant puis marquez-le « Accepté » : le prochain état d\'avancement l\'inclura', 6000); createAvenant(q); };
  $$('[data-all]', m.el).forEach((b) => { b.onclick = () => { rows.forEach((r, i) => { if (r.kind === 'item') setRow(i, b.dataset.all === 'prev' ? r.prev : 100); }); upd(); }; });
  ['dmode', 'damount', 'dpct'].forEach((k) => { const e = $(`[name=${k}]`, m.el); if (e) e.addEventListener(k === 'dmode' ? 'change' : 'input', upd); });
  upd();
  $('[data-ok]', m.el).onclick = async () => {
    const lines = []; let pending = [];
    rows.forEach((r) => {
      if (r.kind === 'title') { pending = pending.filter((x) => tlevel(x) < r.level); pending.push({ id: lid(), kind: 'title', level: r.level === 2 ? 2 : undefined, desc: r.desc }); return; }
      const delta = r.cum - r.prev;
      if (Math.abs(delta) < 1e-6) return;
      lines.push(...pending); pending = [];
      lines.push({ id: lid(), kind: 'item', srcId: r.lineId, desc: r.desc, unit: r.unit, qty: Math.round(r.qty * delta / 100 * 10000) / 10000, price: r.price, vat: r.vat, type: r.type });
    });
    if (!lines.some((l) => l.kind === 'item')) return toast('Aucun avancement nouveau à facturer');
    // lignes ajoutées à la main sur l'état (Encodage → Lignes supplémentaires) : gardées
    if (existing) { lines.push(...(existing.data.lines || []).filter((l) => l.extra).map((l) => ({ ...l }))); eaRefundUpdate(lines); }
    const ded = deduction();
    const dedLines = Object.entries(ded).filter(([, v]) => v > 0).map(([rate, v]) => ({ id: lid(), kind: 'item', deduction: 'acompte', desc: `Déduction acompte${Object.keys(ded).length > 1 ? ` (TVA ${fnum(+rate)} %)` : ''}`, unit: 'forfait', qty: 1, price: -v, vat: +rate, type: 'divers' }));
    lines.push(...dedLines);
    const dedNow = dedLines.reduce((a, l) => a - l.price, 0);
    const restPct = ac.advTotal ? Math.max(0, Math.round(((ac.advTotal - ac.doneTotal - dedNow) / ac.advTotal) * 100)) : 0;
    const extra = {
      kind: 'situation', situationNo: n, ref: `EA${n}`, progressRows: rows.map(({ _q, _raw, ...r }) => ({ ...r })), lines, ...(multi ? { quoteIds: qs.map((x) => x.id), quoteId: q.id } : {}), ...(!existing && ui.eaOrient ? { orient: ui.eaOrient } : {}),
      deductMode: ac.advTotal ? $('[name=dmode]', m.el).value : null, deductAmount: ac.advTotal ? num($('[name=damount]', m.el).value) : null, deductPct: ac.advTotal ? num($('[name=dpct]', m.el).value) : null,
      docNote: ac.advTotal ? `Acompte - reste à déduire ${restPct}%` : (existing ? existing.data.docNote : ''),
      // un état modifié après l'envoi doit être renvoyé au client pour approbation
      ea: existing && existing.data.ea ? { ...existing.data.ea, ...(['envoye', 'approuve'].includes(existing.data.ea.status) ? { status: 'brouillon', modifiedAt: today() } : {}) } : { status: 'brouillon' },
    };
    m.close();
    if (existing) { Object.assign(existing.data, extra); await persist('invoice', existing); toast('État d\'avancement mis à jour'); render(); } else newInvoice({ ...base, data: { ...base.data, ...extra } });
  };
}

route('payments', async () => {
  const [invoices, contacts] = await Promise.all([db.list('invoice', { lite: true }), db.list('contact')]);
  const rows = [];
  for (const i of invoices) for (const p of i.data.payments || []) rows.push({ i, p });
  const page = layout({ active: 'finances', icon: 'coins', title: 'Paiements reçus' });
  const y = String(new Date().getFullYear());
  page.innerHTML = `<div class="kpis">${kpi(`Encaissé ${y}`, money(rows.filter((r) => (r.p.date || '').startsWith(y)).reduce((a, r) => a + num(r.p.amount), 0)), { cls: 'good' })}${kpi('Ce mois-ci', money(rows.filter((r) => (r.p.date || '').startsWith(today().slice(0, 7))).reduce((a, r) => a + num(r.p.amount), 0)))}</div><div id="tbl"></div>`;
  dataTable($('#tbl'), {
    rows, state: { sort: -1 }, search: (r) => [r.i.number, contactName(byId(contacts, r.i.data.clientId)), r.p.method].join(' '),
    columns: [{ l: 'Date', v: (r) => fmtDate(r.p.date), sort: (r) => r.p.date }, { l: 'Facture', v: (r) => `<a href="#/invoice/${r.i.id}">${esc(r.i.number || '')}</a>` },
      { l: 'Client', v: (r) => esc(contactName(byId(contacts, r.i.data.clientId))) }, { l: 'Mode', v: (r) => esc(r.p.method || '') }, { l: 'Montant', cls: 'r', v: (r) => `<b>${money(r.p.amount)}</b>`, sort: (r) => num(r.p.amount) },
      { l: 'Reste à encaisser (facture)', cls: 'r', v: (r) => invRestHtml(r.i), sort: (r) => (invHasRest(r.i) ? invState(r.i).rest : -1) }],
    empty: 'Aucun paiement enregistré',
  });
});

// ---------------------------------------------------------------- Commandes
async function newOrder(preset = {}) {
  const it = await persist('order', { project_id: preset.project_id || null, data: { kind: 'fournisseur', status: 'brouillon', date: today(), lines: [], ...preset, project_id: undefined } });
  go(`#/order/${it.id}`);
}
async function ordersFromQuote(q) {
  q = await fullOf('quote', q);
  const [contacts, articles] = await Promise.all([db.list('contact'), db.list('article')]);
  const sups = contacts.filter((c) => ['fournisseur', 'soustraitant'].includes(c.data.kind));
  if (!sups.length) return toast('Ajoutez d\'abord vos fournisseurs et sous-traitants dans Contacts', 4000);
  const lines = q.data.lines.filter((l) => l.kind === 'item' && !l.option && ['mat', 'materiel', 'st', 'ouvrage'].includes(l.type));
  if (!lines.length) return toast('Aucune ligne de type matériaux, matériel ou sous-traitance dans ce devis', 4000);
  const defSup = (l) => l.supplierId || (byId(articles, l.articleId) || { data: {} }).data.supplierId || '';
  const m = modal(`${mhead(`Commandes depuis le devis ${q.number}`)}<div class="m-body"><p class="muted">Cochez les lignes à commander et choisissez le fournisseur ou sous-traitant. Une commande est créée par fournisseur, au prix de déboursé.</p>
    <table class="dt"><thead><tr><th></th><th>Désignation</th><th class="r">Qté</th><th>Fournisseur</th></tr></thead><tbody>
    ${lines.map((l, i) => `<tr><td><input type="checkbox" data-c="${i}" checked></td><td>${esc(l.desc.split('\n')[0])}<br><small class="muted">${esc(TYPES[l.type] || 'Ouvrage')} · déboursé ${money(l.cost)}</small></td><td class="r">${fnum(num(l.qty), 3)} ${esc(l.unit)}</td>
      <td><select data-s="${i}"><option value="">—</option>${sups.map((s) => `<option value="${s.id}" ${s.id === +defSup(l) ? 'selected' : ''}>${esc(contactName(s))}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></div>
    <div class="m-foot"><span class="grow"></span><button class="btn" data-close>Annuler</button><button class="btn primary" data-ok>Créer les commandes</button></div>`, { wide: true });
  $('[data-ok]', m.el).onclick = async () => {
    const groups = new Map();
    lines.forEach((l, i) => {
      if (!$(`[data-c="${i}"]`, m.el).checked) return;
      const sid = +$(`[data-s="${i}"]`, m.el).value; if (!sid) return;
      if (!groups.has(sid)) groups.set(sid, []);
      groups.get(sid).push({ id: lid(), kind: 'item', desc: l.desc, unit: l.unit, qty: l.qty, price: num(l.cost), vat: l.vat, type: l.type });
    });
    if (!groups.size) return toast('Choisissez au moins un fournisseur');
    let n = 0;
    for (const [sid, ls] of groups) {
      const sup = byId(sups, sid);
      await persist('order', { project_id: q.project_id, data: { kind: sup.data.kind === 'soustraitant' ? 'soustraitant' : 'fournisseur', supplierId: sid, status: 'brouillon', date: today(), quoteId: q.id, lines: ls } });
      n++;
    }
    m.close(); toast(`${n} commande(s) créée(s)`);
    go(q.project_id ? `#/project/${q.project_id}/orders` : '#/orders/fournisseur');
  };
}

// ---------------------------------------------------------------- Sous-traitance : proposition de prix -> bon de commande -> factures d'avancement
async function subcontractFromQuote(projectId, quote) {
  let quotes = quote ? [await fullOf('quote', quote)] : (await db.list('quote', { project: projectId })).filter((q) => q.data.status !== 'refuse');
  if (!quote) { const acc = quotes.filter((q) => q.data.status === 'accepte'); if (acc.length) quotes = acc; }
  if (!quotes.length) return toast('Aucun devis sur ce chantier', 4000);
  const contacts = await db.list('contact');
  const subs = contacts.filter((c) => c.data.kind === 'soustraitant');
  if (!subs.length) return toast('Ajoutez d\'abord le sous-traitant dans Contacts (type « Sous-traitant »)', 4500);
  let q = await fullOf('quote', quotes[0]);
  const items = () => (q.data.lines || []).filter((l) => l.kind === 'item' && !l.option);
  const m = modal(`${mhead('Sous-traiter des postes du devis')}<div class="m-body">
    <p class="muted">Cochez les postes à confier au sous-traitant et indiquez <b>votre prix proposé</b>. Il reçoit une proposition de prix ; s'il l'accepte, elle devient automatiquement un bon de commande, sur lequel il vous facture selon l'avancement.</p>
    <div class="form-grid">
      <label class="field"><span>Devis client</span><select data-q>${quotes.map((x) => `<option value="${x.id}">${esc(x.number || '')} · ${esc(x.data.title || '')} (${money(totals(x.data).base)} HT)</option>`).join('')}</select></label>
      <label class="field"><span>Sous-traitant *</span><select data-sub><option value="">—</option>${subs.map((s) => `<option value="${s.id}">${esc(contactName(s))}</option>`).join('')}</select></label>
      <label class="field"><span>Prix proposé = % du prix client</span><span style="display:flex;gap:6px;align-items:center"><input data-pct inputmode="decimal" class="r" value="80" style="max-width:90px"><button type="button" class="btn sm" data-apply>Appliquer aux postes cochés</button></span></label>
    </div>
    <div data-tbl></div></div>
    <div class="m-foot"><span data-sum class="muted"></span><span class="grow"></span><button class="btn" data-close>Annuler</button><button class="btn primary" data-ok>Créer la proposition de prix</button></div>`, { wide: true });
  const pctOf = () => num($('[data-pct]', m.el).value);
  const draw = () => {
    const ls = items();
    $('[data-tbl]', m.el).innerHTML = ls.length ? `<table class="dt sub-tbl"><thead><tr><th><input type="checkbox" data-all></th><th>Poste</th><th class="r">Qté</th><th class="r">PU client</th><th class="r">PU proposé</th><th class="r">Total proposé</th></tr></thead><tbody>
      ${ls.map((l, i) => `<tr><td><input type="checkbox" data-c="${i}"></td><td>${esc(String(l.desc || '').split('\n')[0])}${l.type ? `<br><small class="muted">${esc(TYPES[l.type] || 'Ouvrage')}</small>` : ''}</td>
        <td class="r">${fnum(num(l.qty), 3)} ${esc(l.unit || '')}</td><td class="r">${money(num(l.price))}</td>
        <td class="r"><input data-p="${i}" inputmode="decimal" class="r" style="max-width:110px" value="${famt(r2(num(l.price) * pctOf() / 100))}"></td><td class="r" data-t="${i}"></td></tr>`).join('')}</tbody></table>`
      : '<p class="muted">Ce devis n\'a aucun poste.</p>';
    const all = $('[data-all]', m.el); if (all) all.onchange = () => { $$('[data-c]', m.el).forEach((c) => { c.checked = all.checked; }); calc(); };
    $$('[data-c],[data-p]', m.el).forEach((x) => { x.oninput = calc; x.onchange = calc; });
    calc();
  };
  const calc = () => {
    const ls = items(); let cli = 0; let prop = 0; let n = 0;
    ls.forEach((l, i) => {
      const t = r2(num(l.qty) * num($(`[data-p="${i}"]`, m.el).value));
      $(`[data-t="${i}"]`, m.el).textContent = money(t);
      if ($(`[data-c="${i}"]`, m.el).checked) { n++; prop += t; cli += r2(num(l.qty) * num(l.price)); }
    });
    $('[data-sum]', m.el).innerHTML = n ? `${n} poste(s) · client ${money(cli)} HT · proposé <b>${money(prop)}</b> HT · marge <b>${money(cli - prop)}</b>${cli ? ` (${fnum((cli - prop) / cli * 100, 1)} %)` : ''}` : 'Aucun poste coché';
  };
  $('[data-q]', m.el).onchange = async (e) => { q = await fullOf('quote', quotes.find((x) => x.id === +e.target.value)); draw(); };
  $('[data-apply]', m.el).onclick = () => { items().forEach((l, i) => { if ($(`[data-c="${i}"]`, m.el).checked) $(`[data-p="${i}"]`, m.el).value = famt(r2(num(l.price) * pctOf() / 100)); }); calc(); };
  $('[data-ok]', m.el).onclick = async () => {
    const sid = +$('[data-sub]', m.el).value; if (!sid) return toast('Choisissez le sous-traitant');
    const lines = []; items().forEach((l, i) => {
      if (!$(`[data-c="${i}"]`, m.el).checked) return;
      lines.push({ id: lid(), kind: 'item', desc: l.desc, unit: l.unit, qty: l.qty, price: r2(num($(`[data-p="${i}"]`, m.el).value)), vat: l.vat, type: 'st', srcLineId: l.id, clientPrice: num(l.price) });
    });
    if (!lines.length) return toast('Cochez au moins un poste');
    const it = await persist('order', { project_id: q.project_id || projectId || null, data: { kind: 'soustraitant', supplierId: sid, status: 'proposition', date: today(), quoteId: q.id, lines, history: [{ t: new Date().toISOString(), by: S.me.id, text: `Proposition de prix créée depuis le devis ${q.number || ''}` }] } });
    m.close(); toast('Proposition de prix créée : envoyez-la au sous-traitant', 4000);
    go(`#/order/${it.id}`);
  };
  draw();
}
const subProgOf = (exps) => { const p = {}; exps.forEach((e) => Object.entries(e.data.orderProg || {}).forEach(([k, v]) => { p[k] = Math.max(p[k] || 0, num(v)); })); return p; };
const subLineTot = (l) => r2(num(l.qty) * num(l.price));
async function subProgressCard(el, it, refresh) {
  const d = it.data; const tot = totals(d).base;
  const exps = (await db.list('expense')).filter((e) => +e.data.orderId === it.id && !e.data.refused).sort((a, b) => String(a.data.date || '').localeCompare(String(b.data.date || '')));
  const done = r2(exps.reduce((a, e) => a + num(e.data.amount), 0)); const prog = subProgOf(exps);
  const pct = tot ? Math.min(100, done / tot * 100) : 0; const rest = r2(tot - done);
  const items = (d.lines || []).filter((l) => l.kind === 'item');
  el.innerHTML = `<div class="card-h"><h3>Avancement et factures du sous-traitant</h3><span class="grow"></span><button class="btn primary sm" data-prog>${I.plus} Facture d'avancement…</button></div>
    <div class="kpis inner">${kpi('Bon de commande HT', money(tot))}${kpi('Déjà facturé HT', money(done), { sub: `${fnum(pct, 1)} %` })}${kpi('Reste à facturer HT', money(rest), { cls: rest < -0.01 ? 'late' : '' })}</div>
    <div class="progress" style="height:8px;background:#e9ecef;border-radius:6px;margin:8px 0 12px"><i style="display:block;height:100%;width:${fnum(pct, 1).replace(',', '.')}%;background:#0c8599;border-radius:6px"></i></div>
    ${rest < -0.01 ? `<div class="hint-box warn">⚠ Le sous-traitant a facturé ${money(-rest)} de plus que le bon de commande.</div>` : ''}
    <table class="dt"><thead><tr><th>Poste</th><th class="r">Total HT</th><th class="r">Avancement facturé</th></tr></thead><tbody>
    ${items.map((l) => `<tr><td>${esc(String(l.desc || '').split('\n')[0])}</td><td class="r">${money(subLineTot(l))}</td><td class="r">${fnum(prog[l.id] || 0, 1)} %</td></tr>`).join('')}</tbody></table>
    ${exps.length ? `<div class="section-t" style="margin-top:12px">Factures reçues</div><table class="dt"><thead><tr><th>Facture</th><th>Date</th><th>Libellé</th><th class="r">HT</th></tr></thead><tbody>
      ${exps.map((e) => `<tr class="click" data-exp="${e.id}"><td><b>${esc(e.data.ref || '—')}</b></td><td>${fmtDate(e.data.date)}</td><td>${esc(e.data.desc || '')}</td><td class="r">${money(e.data.amount)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Aucune facture du sous-traitant pour l\'instant.</p>'}`;
  $$('[data-exp]', el).forEach((r) => { r.onclick = () => go(`#/purchase/${r.dataset.exp}`); });
  $('[data-prog]', el).onclick = () => subProgressModal(it, exps, prog);
  // entièrement facturé : la commande passe en « Facturée »
  if (tot > 0 && rest <= 0.01 && ['confirmee', 'livree'].includes(d.status)) { d.status = 'facturee'; await persist('order', it, { silent: true }); refresh(); }
}
function subProgressModal(it, exps, prog) {
  const d = it.data; const items = (d.lines || []).filter((l) => l.kind === 'item');
  const n = exps.length + 1;
  const m = modal(`${mhead(`Facture d'avancement n° ${n} – ${it.number || ''}`)}<div class="m-body">
    <p class="muted">Indiquez l'avancement <b>cumulé</b> de chaque poste (en %). Le montant de cette facture = avancement de la période × total du poste.</p>
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px"><span>Tous les postes à</span><input data-gl inputmode="decimal" class="r" style="max-width:80px" placeholder="%"><button type="button" class="btn sm" data-glok>Appliquer</button></div>
    <table class="dt"><thead><tr><th>Poste</th><th class="r">Total HT</th><th class="r">Déjà facturé</th><th class="r">Cumul %</th><th class="r">Cette facture</th></tr></thead><tbody>
    ${items.map((l, i) => `<tr><td>${esc(String(l.desc || '').split('\n')[0])}</td><td class="r">${money(subLineTot(l))}</td><td class="r">${fnum(prog[l.id] || 0, 1)} %</td>
      <td class="r"><input data-pc="${i}" inputmode="decimal" class="r" style="max-width:80px" value="${fnum(prog[l.id] || 0, 1)}"></td><td class="r" data-am="${i}"></td></tr>`).join('')}</tbody></table></div>
    <div class="m-foot"><span data-sum></span><span class="grow"></span><button class="btn" data-close>Annuler</button><button class="btn primary" data-ok>Enregistrer la facture…</button></div>`, { wide: true });
  const read = () => items.map((l, i) => { const v = Math.max(0, Math.min(100, num($(`[data-pc="${i}"]`, m.el).value))); return { l, v, amt: r2(subLineTot(l) * (v - (prog[l.id] || 0)) / 100) }; });
  const calc = () => { const r = read(); r.forEach((x, i) => { $(`[data-am="${i}"]`, m.el).textContent = money(x.amt); }); $('[data-sum]', m.el).innerHTML = `Montant de cette facture : <b>${money(r.reduce((a, x) => a + x.amt, 0))}</b> HT`; };
  $$('[data-pc]', m.el).forEach((x) => { x.oninput = calc; });
  $('[data-glok]', m.el).onclick = () => { const g = $('[data-gl]', m.el).value; $$('[data-pc]', m.el).forEach((x, i) => { x.value = fnum(Math.max(num(g), prog[items[i].id] || 0), 1); }); calc(); };
  $('[data-ok]', m.el).onclick = () => {
    const r = read(); const amt = r2(r.reduce((a, x) => a + x.amt, 0));
    if (r.some((x) => x.v < (prog[x.l.id] || 0) - 0.001)) return toast('L\'avancement cumulé ne peut pas être inférieur au déjà facturé (sinon, enregistrez une note de crédit)', 5000);
    if (amt <= 0) return toast('Aucun avancement depuis la dernière facture');
    m.close();
    editExpense(null, { project_id: it.project_id, supplierId: d.supplierId, orderId: it.id, orderSitNo: n, orderProg: Object.fromEntries(r.map((x) => [x.l.id, x.v])), amount: amt, category: 'st', desc: `Avancement n° ${n} – commande ${it.number || ''}` });
  };
  calc();
}

// ---------------------------------------------------------------- Commandes reçues d'une autre firme BâtiPro (nous sommes le sous-traitant)
const RCV_ST = { ouvert: ['À répondre', '#e8590c'], accepte: ['Acceptée', '#2f9e44'], refuse: ['Refusée', '#e03131'], annule: ['Retirée', '#adb5bd'] };
const rcvWhat = (s) => (s.proposal ? 'Proposition de prix' : 'Bon de commande');
route('received', async (id) => {
  if (id) return receivedPage(+id);
  const rows = await api('GET', 'share/inbox');
  const page = layout({ active: 'orders', icon: 'truck', title: 'Commandes reçues', sub: 'Propositions de prix et bons de commande envoyés par vos donneurs d\'ordre qui utilisent BâtiPro' });
  dataTable(page, {
    rows, state: ui.tbl_rcv || (ui.tbl_rcv = {}),
    search: (r) => [r.snap.number, r.snap.from && r.snap.from.name, r.snap.project && r.snap.project.name].join(' '),
    filters: { def: '', options: [['', 'Toutes'], ...Object.entries(RCV_ST).map(([k, [l, c]]) => [k, l, c])], match: (r, f) => r.state === f },
    columns: [
      { l: 'Reçue le', v: (r) => fmtDate(String(r.sent_at || '').slice(0, 10)), sort: (r) => r.sent_at },
      { l: 'Donneur d\'ordre', v: (r) => `<b>${esc((r.snap.from || {}).name || '')}</b>` },
      { l: 'Document', v: (r) => `${esc(rcvWhat(r.snap))} ${esc(r.snap.number || '')}` },
      { l: 'Chantier', v: (r) => esc((r.snap.project || {}).name || '') },
      { l: 'Statut', v: (r) => badge(...RCV_ST[r.state]) + (r.linked_quote ? ' <small class="muted">· devis créé</small>' : '') },
      { l: 'Total HTVA', cls: 'r', v: (r) => `<b>${money(r.snap.base)}</b>`, sort: (r) => r.snap.base },
    ],
    onRow: (r) => go(`#/received/${r.id}`), empty: 'Aucune commande reçue. Quand un donneur d\'ordre qui utilise BâtiPro vous envoie une proposition de prix ou un bon de commande, il apparaît ici.',
  });
});
async function receivedPage(id) {
  const r = await api('GET', `share/inbox/${id}`); const s = r.snap; const f = s.from || {}; const p = s.project;
  const page = layout({ active: 'orders', icon: 'truck', title: `${rcvWhat(s)} ${s.number || ''}`, back: '#/received', sub: `${badge(...RCV_ST[r.state])} <span class="muted">de ${esc(f.name || '')}</span>` });
  page.innerHTML = `<div class="card doc-head">
      <div><small class="muted">Donneur d'ordre</small><b>${esc(f.name || '')}</b><small class="muted">${esc([f.vat && `TVA ${f.vat}`, f.email, f.phone].filter(Boolean).join(' · '))}</small></div>
      <div><small class="muted">Chantier</small><b>${p ? esc(p.name || '') : '—'}</b><small class="muted">${p ? esc([p.address, [p.zip, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')) : ''}</small></div>
      <div><small class="muted">Date · début souhaité</small><b>${fmtDate(s.date)} → ${fmtDate(s.deliveryDate) || '—'}</b></div></div>
    ${s.notes ? `<div class="card"><b>Remarques</b><p>${esc(s.notes).replace(/\n/g, '<br>')}</p></div>` : ''}
    <div class="card"><table class="dt"><thead><tr><th>Description</th><th class="r">Qté</th><th class="r">PU HTVA</th><th class="r">Total HTVA</th></tr></thead><tbody>
      ${(s.lines || []).map((l) => (l.kind !== 'item' ? `<tr><td colspan="4"><b>${esc(l.desc)}</b></td></tr>` : `<tr><td>${esc(l.desc).replace(/\n/g, '<br>')}</td><td class="r">${fnum(num(l.qty), 3)} ${esc(l.unit || '')}</td><td class="r">${money(l.price)}</td><td class="r">${money(l.total)}</td></tr>`)).join('')}
      <tr><td colspan="3"><b>Total HTVA</b></td><td class="r"><b>${money(s.base)}</b></td></tr></tbody></table></div>
    <section class="card" data-rcv></section>`;
  const box = $('[data-rcv]', page);
  if (r.state === 'ouvert') {
    box.innerHTML = `<div class="card-h"><h3>Votre réponse</h3></div><p class="muted">${s.proposal ? 'En acceptant, cette proposition de prix devient le bon de commande.' : 'Confirmez ou refusez ce bon de commande.'} ${esc(f.name || 'Le donneur d\'ordre')} est prévenu immédiatement.</p>
      <label class="field full"><span>Remarque (facultatif)</span><textarea data-note rows="2" placeholder="ex. date de début possible, conditions…"></textarea></label>
      <div class="toolbar"><button class="btn primary" data-acc>✓ Accepter</button><button class="btn" data-ref>✕ Refuser</button></div>`;
    const answer = async (ok) => {
      if (!ok && !confirm('Refuser cette commande ?')) return;
      try { const x = await api('POST', `share/inbox/${id}/answer`, { accept: ok, name: S.me.name, note: $('[data-note]', box).value }); toast(x.result === 'accepte' ? 'Acceptée : rattachez-la maintenant à un chantier' : x.result === 'refuse' ? 'Refusée' : 'Cette commande a déjà reçu une réponse', 4000); render(); } catch (e) { toast(e.message, 5000); }
    };
    $('[data-acc]', box).onclick = () => answer(true); $('[data-ref]', box).onclick = () => answer(false);
  } else if (r.state === 'accepte') {
    if (r.linked_quote) {
      box.innerHTML = `<div class="card-h"><h3>Suivi chez vous</h3></div><p>Acceptée${r.answer_name ? ` par ${esc(r.answer_name)}` : ''}. Elle est reprise dans votre devis accepté : facturez selon l'avancement avec les <b>états d'avancement</b>.</p>
        <div class="toolbar"><a class="btn" href="#/quote/${r.linked_quote}">Ouvrir le devis</a>${r.linked_project ? `<a class="btn" href="#/project/${r.linked_project}">Ouvrir le chantier</a><button class="btn primary" data-ea>${I.plus} État d'avancement</button>` : ''}</div>`;
      const ea = $('[data-ea]', box); if (ea) ea.onclick = () => newProgress(r.linked_project);
    } else {
      const projects = (await db.list('project')).filter((x) => !['termine', 'annule'].includes(x.data.status));
      box.innerHTML = `<div class="card-h"><h3>Rattacher à un chantier</h3></div><p class="muted">Un devis accepté est créé chez vous avec ces postes et ces prix (client : ${esc(f.name || '')}). Vous facturez ensuite selon l'avancement, avec les états d'avancement habituels.</p>
        <div class="form-grid"><label class="field"><span>Chantier</span><select data-pj><option value="">➕ Créer un nouveau chantier${p && p.name ? ` « ${esc(p.name)} »` : ''}</option>${projects.map((x) => `<option value="${x.id}">${esc(x.number || '')} · ${esc(x.data.name || '')}</option>`).join('')}</select></label></div>
        <div class="toolbar"><button class="btn primary" data-link>Créer le devis accepté</button></div>`;
      $('[data-link]', box).onclick = async (e) => { e.target.disabled = true; try { await receivedToQuote(r, +$('[data-pj]', box).value || null); } catch (err) { e.target.disabled = false; toast(err.message, 5000); } };
    }
  } else box.innerHTML = `<p class="muted">${r.state === 'refuse' ? `Refusée${r.answer_name ? ` par ${esc(r.answer_name)}` : ''}${r.answered_at ? ` le ${fmtDate(String(r.answered_at).slice(0, 10))}` : ''}.` : 'Cette demande a été retirée par le donneur d\'ordre.'}</p>`;
}
async function receivedToQuote(r, projectId) {
  const s = r.snap; const f = s.from || {}; const p = s.project || {};
  const dig = (v) => String(v || '').replace(/\D/g, '').replace(/^(\d{9})$/, '0$1');
  const contacts = await db.list('contact');
  let cli = contacts.find((c) => f.vat && dig(c.data.vat) && dig(c.data.vat) === dig(f.vat)) || contacts.find((c) => f.name && (c.data.company || '').trim().toLowerCase() === f.name.trim().toLowerCase());
  if (!cli) cli = await persist('contact', { data: { kind: 'client', company: f.name || 'Donneur d\'ordre', vat: f.vat || '', address: f.street || '', zip: f.zip || '', city: f.city || '', email: f.email || '', phone: f.phone || '', country: f.country || '' } });
  if (!projectId) {
    const pr = await persist('project', { data: { name: p.name || `Sous-traitance ${f.name || ''}`.trim(), status: 'preparation', clientId: cli.id, address: p.address || '', zip: p.zip || '', city: p.city || '' } });
    projectId = pr.id;
  }
  // sous-traitance entre entreprises belges assujetties : autoliquidation (TVA due par le donneur d'ordre)
  const reverse = /^BE/i.test(String(f.vat || '').trim()) && /^BE/i.test(String(company().vat || '').trim());
  const q = await persist('quote', { project_id: projectId, data: {
    clientId: cli.id, status: 'accepte', acceptedAt: today(), date: today(), title: `${rcvWhat(s)} ${s.number || ''} – ${f.name || ''}`.trim(), clientRef: s.number || '', reverse,
    fromShare: r.id, siteAddress: [p.address, [p.zip, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', '),
    lines: (s.lines || []).map((l) => (l.kind === 'item' ? { id: lid(), kind: 'item', desc: l.desc, unit: l.unit, qty: l.qty, price: l.price, vat: reverse ? 0 : defVat() } : { id: lid(), kind: 'title', desc: l.desc })),
  } });
  await api('POST', `share/inbox/${r.id}/link`, { quoteId: q.id, projectId });
  toast(`Devis ${q.number || ''} accepté créé${reverse ? ' (autoliquidation)' : ''} : facturez selon l'avancement`, 5000);
  go(`#/quote/${q.id}`);
}

route('orders', async (kind = 'fournisseur') => {
  const [orders, contacts, projects] = await Promise.all([db.list('order'), db.list('contact'), db.list('project')]);
  const rows = orders.filter((o) => (o.data.kind || 'fournisseur') === kind);
  const page = layout({ active: 'orders', icon: 'truck', title: kind === 'soustraitant' ? 'Commandes sous-traitants' : 'Commandes fournisseurs', actions: `<button class="btn primary" data-act="new">${I.plus} Nouvelle commande</button>` });
  dataTable(page, {
    rows, state: ui.tbl_ord || (ui.tbl_ord = {}), select: { actions: (p) => multiActions('order', p) },
    search: (o) => [o.number, contactName(byId(contacts, o.data.supplierId)), (byId(projects, o.project_id) || { data: {} }).data.name].join(' '),
    filters: { def: '', options: [['', 'Toutes'], ...Object.entries(OST).map(([k, [l, c]]) => [k, l, c])], match: (o, f) => o.data.status === f },
    columns: [
      { l: 'N°', v: (o) => `<b>${esc(o.number)}</b>` }, { l: 'Fournisseur', v: (o) => esc(contactName(byId(contacts, o.data.supplierId))) },
      { l: 'Chantier', v: (o) => esc((byId(projects, o.project_id) || { data: {} }).data.name || '') }, { l: 'Date', v: (o) => fmtDate(o.data.date), sort: (o) => o.data.date },
      { l: 'Livraison', v: (o) => fmtDate(o.data.deliveryDate) }, { l: 'Statut', v: (o) => st(OST, o.data.status) }, { l: 'Total HT', cls: 'r', v: (o) => `<b>${money(totals(o.data).base)}</b>`, sort: (o) => totals(o.data).base },
    ],
    onRow: (o) => go(`#/order/${o.id}`), empty: 'Aucune commande',
  });
  $('[data-act=new]').onclick = () => newOrder({ kind });
});

route('order', async (id) => {
  const it = await db.get('order', +id);
  const [contacts, projects] = await Promise.all([db.list('contact'), db.list('project')]);
  const d = it.data;
  const sup = byId(contacts, d.supplierId); const pr = byId(projects, it.project_id);
  const isProp = d.kind === 'soustraitant' && d.status === 'proposition';
  const cliTot = r2((d.lines || []).reduce((a, l) => a + (l.clientPrice !== undefined ? num(l.qty) * num(l.clientPrice) : 0), 0));
  const showProg = d.kind === 'soustraitant' && ['confirmee', 'livree', 'facturee'].includes(d.status);
  const save = debounce(async () => { try { await persist('order', it, { silent: true }); $('[data-saved]').textContent = 'Enregistré'; } catch (e) { toast('Erreur : ' + e.message); } }, 800);
  const page = layout({ active: 'orders', icon: 'truck', title: `${isProp ? 'Proposition de prix' : 'Commande'} ${it.number}`, back: pr ? `#/project/${pr.id}/orders` : `#/orders/${d.kind || 'fournisseur'}`,
    sub: `${st(OST, d.status)} <span class="muted" data-saved></span>`, actions: `<a class="btn" href="#/print/order/${it.id}">${I.print} PDF</a><button class="btn" data-act="more">${I.more} Actions</button>` });
  page.innerHTML = `<div class="card doc-head" data-act="head">
      <div><small class="muted">${d.kind === 'soustraitant' ? 'Sous-traitant' : 'Fournisseur'}</small><b>${sup ? `<a href="#/contact/${sup.id}">${esc(contactName(sup))}</a>` : '<span class="late">À définir</span>'}</b></div>
      <div><small class="muted">Chantier</small><b>${pr ? `<a href="#/project/${pr.id}">${esc(pr.data.name)}</a>` : '—'}</b></div>
      <div><small class="muted">Date · livraison</small><b>${fmtDate(d.date)} → ${fmtDate(d.deliveryDate) || '—'}</b></div>
      <button class="btn sm">${I.edit} Modifier</button></div>
    ${isProp ? `<div class="hint-box warn"><span><b>Proposition de prix au sous-traitant</b> – total proposé ${money(totals(d).base)} HT${cliTot ? ` · prix client ${money(cliTot)} HT · marge ${money(cliTot - totals(d).base)}` : ''}. Envoyez-la ; quand le sous-traitant l'accepte, elle devient automatiquement le bon de commande.</span><span class="grow"></span>
      <button class="btn sm" data-sendprop>${I.mail} Envoyer la proposition</button><button class="btn sm primary" data-accept>✓ Acceptée → bon de commande</button><button class="btn sm" data-refuse>✕ Refusée</button></div>` : ''}
    ${d.answer ? `<div class="hint-box ${d.answer.ok ? '' : 'warn'}" data-answer>${d.answer.ok ? '✓ Acceptée' : '✕ Refusée'} par <b>${esc(d.answer.name || 'le sous-traitant')}</b> le ${fmtDate(String(d.answer.t || '').slice(0, 10))} ${d.answer.via === 'app' ? 'dans son application BâtiPro' : 'via le lien de l\'e-mail'}${d.answer.note ? ` – « ${esc(d.answer.note)} »` : ''}${d.answer.ok && d.kind === 'soustraitant' ? ' : c\'est maintenant le bon de commande.' : ''}</div>`
      : d.kind === 'soustraitant' && d.acceptedAt ? `<div class="hint-box">Proposition acceptée par le sous-traitant le ${fmtDate(d.acceptedAt)} : bon de commande.</div>` : ''}
    <div class="status-bar">${Object.entries(OST).filter(([k]) => d.kind === 'soustraitant' || !SUB_ONLY_ST.includes(k) || d.status === k).map(([k, [l, col]]) => `<button class="${d.status === k ? 'on' : ''}" data-st="${k}" style="--c:${col}">${l}</button>`).join('')}</div>
    <div id="lines"></div><div class="cols-2"><div></div><div id="tot"></div></div>
    ${showProg ? '<section class="card" data-subprog></section>' : ''}`;
  if (showProg) subProgressCard($('[data-subprog]'), it, render);
  const sendProp = $('[data-sendprop]'); if (sendProp) sendProp.onclick = async () => { await save.flush(); go(`#/print/order/${it.id}?mail=1`); };
  const acc = $('[data-accept]'); if (acc) acc.onclick = async () => {
    if (!d.supplierId) return toast('Choisissez d\'abord le sous-traitant');
    await save.flush(); d.status = 'confirmee'; d.acceptedAt = today();
    d.history = [...(d.history || []), { t: new Date().toISOString(), by: S.me.id, text: 'Proposition acceptée : bon de commande' }];
    await persist('order', it); toast('Proposition acceptée : c\'est maintenant un bon de commande', 4000); render();
  };
  const ref = $('[data-refuse]'); if (ref) ref.onclick = async () => { if (!confirm('Le sous-traitant a refusé cette proposition ?')) return; await save.flush(); d.status = 'refusee'; await persist('order', it); render(); };
  const drawTot = () => { $('#tot').innerHTML = totalsBox(totals(d), d, false); };
  linesEditor($('#lines'), d, { showCost: false, onChange: () => { drawTot(); $('[data-saved]').textContent = 'Modification…'; save(); } });
  drawTot();
  const head = () => formModal({
    title: 'Commande', wide: true, values: { ...d, project_id: it.project_id },
    fields: [
      { name: 'kind', label: 'Type', type: 'select', options: [['fournisseur', 'Fournisseur'], ['soustraitant', 'Sous-traitant']] },
      { name: 'supplierId', label: 'Fournisseur / sous-traitant', type: 'contact', contacts, kinds: ['fournisseur', 'soustraitant'] },
      { name: 'project_id', label: 'Chantier', type: 'select', options: [['', '—'], ...projects.map((p) => [p.id, `${p.number} · ${p.data.name}`])] },
      { name: 'date', label: 'Date', type: 'date' }, { name: 'deliveryDate', label: 'Livraison souhaitée', type: 'date' }, { name: 'ref', label: 'Référence' },
      { name: 'notes', label: 'Remarques (livraison, accès…)', type: 'textarea', cls: 'full' },
    ],
    async onSave(v) { await resolveContact(v, 'supplierId', v.kind); it.project_id = v.project_id ? +v.project_id : null; delete v.project_id; Object.assign(d, v); await persist('order', it); render(); },
  });
  $('[data-act=head]').onclick = (e) => { if (!e.target.closest('a')) head(); };
  $$('[data-st]').forEach((b) => { b.onclick = async () => { await save.flush(); d.status = b.dataset.st; await persist('order', it); render(); }; });
  $('[data-act=more]').onclick = () => menuSheet('Commande', [
    { label: isProp ? 'Envoyer la proposition par email' : 'Envoyer par email', icon: 'mail', run: () => go(`#/print/order/${it.id}?mail=1`) },
    ...(showProg ? [{ label: 'Enregistrer une facture d\'avancement du sous-traitant', icon: 'coins', run: async () => { const exps = (await db.list('expense')).filter((e) => +e.data.orderId === it.id && !e.data.refused); subProgressModal(it, exps, subProgOf(exps)); } }] : []),
    { label: 'Enregistrer la facture fournisseur (achat)', icon: 'coins', run: () => editExpense(null, { project_id: it.project_id, supplierId: d.supplierId, orderId: it.id, amount: totals(d).base, category: d.kind === 'soustraitant' ? 'st' : 'mat', desc: `Commande ${it.number}` }) },
    { sep: true },
    { label: 'Supprimer', danger: true, icon: 'trash', run: async () => { if (confirm('Supprimer cette commande ?')) { await db.del('order', it.id); go(pr ? `#/project/${pr.id}/orders` : '#/orders/fournisseur'); } } },
  ]);
  cleanupView = () => save.flush();
});

// ---------------------------------------------------------------- États d'avancement (liste générale et par chantier)
async function newProgress(projectId) {
  const quotes = (await db.list('quote', projectId ? { project: projectId, lite: true } : { lite: true })).filter((q) => q.data.status === 'accepte' && (!projectId || +q.project_id === +projectId));
  if (!quotes.length) return toast(projectId ? 'Aucun devis accepté sur ce chantier' : 'Aucun devis accepté : l\'état d\'avancement se fait sur un devis accepté', 4500);
  const start = async (q, more = []) => {
    const ids = [q.id, ...more.map((x) => x.id)];
    // factures du chantier (complètes, sans limite de date) : les cumuls des états précédents
    const prev = (await db.list('invoice', q.project_id ? { project: q.project_id } : { all: true })).filter((i) => invOfQuotes(i, ids));
    const title = more.length ? (byId(await db.list('project'), q.project_id) || { data: {} }).data.name || q.data.title : q.data.title;
    progressInvoice(q, prev, { project_id: q.project_id, data: { quoteId: q.id, clientId: q.data.clientId, reverse: !!q.data.reverse, title } }, null, more);
  };
  if (quotes.length === 1) return start(quotes[0]);
  // un avenant accepté est déjà compris dans l'état de son devis
  const list = quotes.filter((q) => !q.data.avenantOf || !quotes.some((x) => x.id === +q.data.avenantOf));
  if (list.length === 1) return start(list[0]);
  const m = modal(`${mhead('État d\'avancement : quels devis ?')}<div class="m-body"><p class="muted">Cochez un ou <b>plusieurs devis acceptés</b> : ils seront facturés dans <b>un seul état d'avancement</b> (un chapitre par devis, chaque devis garde son propre cumul). Les avenants acceptés sont compris dans leur devis.</p>
    <div class="rows">${list.map((q, i) => `<label class="row chk"><input type="checkbox" data-q="${i}" ${i === 0 ? 'checked' : ''}><span class="grow"><b>${esc(q.number || '')}</b> · ${esc(q.data.title || '')}${q.data.avenantOf ? ' <small class="badge-av">Avenant</small>' : ''}</span><b>${money(totals(q.data).base)} HT</b></label>`).join('')}</div>
    <div class="btns"><button type="button" class="btn sm" data-allq>Tout cocher</button></div></div>
    <div class="m-foot"><span data-qsum class="muted"></span><span class="grow"></span><button class="btn" data-close>Annuler</button><button class="btn primary" data-ok>Créer l'état d'avancement</button></div>`);
  const picked = () => list.filter((q, i) => $(`[data-q="${i}"]`, m.el).checked);
  const sum = () => { const p = picked(); $('[data-qsum]', m.el).textContent = p.length ? `${p.length} devis · marché ${money(p.reduce((a, q) => a + totals(q.data).base, 0))} HT` : 'Aucun devis coché'; };
  $$('[data-q]', m.el).forEach((c) => { c.onchange = sum; });
  $('[data-allq]', m.el).onclick = () => { $$('[data-q]', m.el).forEach((c) => { c.checked = true; }); sum(); };
  $('[data-ok]', m.el).onclick = () => {
    const p = picked(); if (!p.length) return toast('Cochez au moins un devis');
    if (new Set(p.map((q) => +q.data.clientId || 0)).size > 1) return toast('Ces devis ont des clients différents : un état d\'avancement est adressé à un seul client', 5000);
    if (new Set(p.map((q) => !!q.data.reverse)).size > 1) return toast('Ces devis n\'ont pas le même régime de TVA (autoliquidation) : faites un état par devis', 5000);
    m.close(); start(p[0], p.slice(1));
  };
  sum();
}
async function progressList(el, projectId) {
  // listes allégées (sans les lignes) : la liste n'affiche que totaux et statuts ; le document complet s'ouvre au clic
  const [invoices, contacts, projects, quotes] = await Promise.all([db.list('invoice', projectId ? { project: projectId, lite: true } : { lite: true }), db.list('contact'), db.list('project'), db.list('quote', { lite: true })]);
  const rows = invoices.filter((i) => i.data.kind === 'situation');
  const toolbar = `<button class="btn primary" data-act="nea">${I.plus} Nouvel état d'avancement</button>`;
  const stOf = (i) => (isEA(i) ? invDisp(i).k : 'facture');
  dataTable(el, {
    rows, state: ui[`tbl_ea${projectId ? 'p' : ''}`] || (ui[`tbl_ea${projectId ? 'p' : ''}`] = { sort: -2 }), toolbar,
    search: (i) => [i.data.ref, i.number, contactName(byId(contacts, i.data.clientId)), (byId(projects, i.project_id) || { data: {} }).data.name, invQuoteIds(i).map((x) => (byId(quotes, x) || {}).number).join(' ')].join(' '),
    filters: { def: '', options: [['', 'Tous'], ['ea_brouillon', 'À envoyer', '#868e96'], ['ea_envoye', 'À approuver', '#3b5bdb'], ['ea_late', 'Délai passé', '#e8590c'], ['ea_approuve', 'À facturer', '#2f9e44'], ['ea_conteste', 'Contestés', '#e5484d'], ['facture', 'Facturés', '#1c2550']], match: (i, f) => stOf(i) === f },
    columns: [
      { l: 'État', v: (i) => `<b>EA${esc(String(i.data.situationNo || ''))}</b>`, sort: (i) => num(i.data.situationNo) },
      { l: 'Date', v: (i) => fmtDate(i.data.date), sort: (i) => i.data.date },
      ...(projectId ? [] : [{ l: 'Chantier', v: (i) => esc((byId(projects, i.project_id) || { data: {} }).data.name || '') }]),
      { l: 'Devis', v: (i) => esc(invQuoteIds(i).map((x) => (byId(quotes, x) || {}).number || '').filter(Boolean).join(' + ')) },
      { l: 'Client', v: (i) => esc(contactName(byId(contacts, i.data.clientId))) },
      { l: 'Cette période HT', cls: 'r', v: (i) => `<b>${money(totals(i.data).base)}</b>`, sort: (i) => totals(i.data).base },
      { l: 'Statut', v: (i) => (isEA(i) ? invDispHtml(i) : `<span class="pst">${badge('Facturé', '#1c2550')}<small class="muted">${esc(i.number || '')}</small></span>`) },
    ],
    onRow: (i) => go(`#/invoice/${i.id}`), empty: 'Aucun état d\'avancement',
    footer: (l) => `<tr><td colspan="${projectId ? 4 : 5}">Total</td><td class="r"><b>${money(l.reduce((a, i) => a + totals(i.data).base, 0))}</b></td><td></td></tr>`,
  });
  $('[data-act=nea]', el).onclick = () => newProgress(projectId);
}
route('progress', async () => {
  const page = layout({ active: 'finances', icon: 'percent', title: 'États d\'avancement', sub: 'Envoyés au client pour approbation, puis facturés' });
  await progressList(page, null);
});
