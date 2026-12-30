<?php
// Prix d'achat : chaque ligne des factures fournisseurs (désignation, référence, unité, quantité, prix unitaire net)
// est gardée dans sa propre table, consultable par recherche (« combien m'a coûté ce produit, chez qui, quand ? »).
// La bibliothèque de prix reste celle que l'on crée soi-même : les factures n'y ajoutent plus d'articles.
// Table séparée et indexée : la bibliothèque et les devis ne chargent plus des milliers de lignes d'achat.
declare(strict_types=1);

function bp_table(): void {
    static $done = false; if ($done) return; $done = true;
    db()->exec("CREATE TABLE IF NOT EXISTS buy_prices (id INT AUTO_INCREMENT PRIMARY KEY, company_id INT NOT NULL, expense_id INT NULL, supplier_id INT NULL,
        d DATE NULL, ref VARCHAR(80) NOT NULL DEFAULT '', name VARCHAR(255) NOT NULL, norm VARCHAR(255) NOT NULL, unit VARCHAR(20) NOT NULL DEFAULT '',
        qty DECIMAL(14,4) NULL, price DECIMAL(14,4) NOT NULL, src VARCHAR(4) NOT NULL DEFAULT 'inv', created_at DATETIME NOT NULL,
        KEY co_d (company_id, d), KEY co_exp (company_id, expense_id), KEY co_sup (company_id, supplier_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
}
// minuscules sans accents, mots séparés par une espace (recherche « peinture blanche » = « PEINTURE Blanche mat »)
function bp_norm(string $s): string {
    $s = mb_strtolower($s, 'UTF-8');
    $s = strtr($s, ['à' => 'a', 'â' => 'a', 'ä' => 'a', 'á' => 'a', 'ã' => 'a', 'å' => 'a', 'ç' => 'c', 'é' => 'e', 'è' => 'e', 'ê' => 'e', 'ë' => 'e', 'í' => 'i', 'ì' => 'i', 'î' => 'i', 'ï' => 'i',
        'ñ' => 'n', 'ó' => 'o', 'ò' => 'o', 'ô' => 'o', 'ö' => 'o', 'õ' => 'o', 'ú' => 'u', 'ù' => 'u', 'û' => 'u', 'ü' => 'u', 'ý' => 'y', 'ÿ' => 'y', 'œ' => 'oe', 'æ' => 'ae', 'ß' => 'ss',
        'ă' => 'a', 'ș' => 's', 'ş' => 's', 'ț' => 't', 'ţ' => 't', '²' => '2', '³' => '3', 'ø' => 'o']);
    return trim(preg_replace('/[^a-z0-9]+/', ' ', $s));
}
function bp_date($v): ?string { $v = (string)$v; return preg_match('/^\d{4}-\d{2}-\d{2}$/', $v) ? $v : null; }
function bp_insert(array $x, ?int $expense, ?int $supplier, ?string $d, string $src): bool {
    $name = trim(preg_split('/\R/', (string)($x['name'] ?? ''))[0] ?? '');
    $price = round((float)($x['price'] ?? 0), 4);
    if (mb_strlen($name) < 2 || $price <= 0) return false;
    $qty = isset($x['qty']) && is_numeric($x['qty']) ? round((float)$x['qty'], 4) : null;
    q('INSERT INTO buy_prices (company_id, expense_id, supplier_id, d, ref, name, norm, unit, qty, price, src, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      [cid(), $expense, $supplier ?: null, $d, mb_substr(trim((string)($x['ref'] ?? '')), 0, 80), mb_substr($name, 0, 255), mb_substr(bp_norm($name), 0, 255),
       mb_substr(trim((string)($x['unit'] ?? '')), 0, 20), $qty, $price, $src, now()]);
    return true;
}
// facture supprimée (ou chantier supprimé avec ses factures) : ses prix d'achat partent avec elle
function bp_forget_expense(int $id): void {
    try { bp_table(); q('DELETE FROM buy_prices WHERE company_id = ? AND expense_id = ?', [cid(), $id]); } catch (Throwable $e) { /* table absente */ }
}
function bp_forget_orphans(): void {
    try { bp_table(); q("DELETE b FROM buy_prices b LEFT JOIN items i ON i.id = b.expense_id AND i.type = 'expense' WHERE b.company_id = ? AND b.expense_id IS NOT NULL AND i.id IS NULL", [cid()]); } catch (Throwable $e) { /* table absente */ }
}
// articles de la bibliothèque utilisés comme composants d'un ouvrage : jamais retirés
function bp_used_ids(): array {
    $used = [];
    foreach (q("SELECT data FROM items WHERE company_id = ? AND type = 'article' AND data LIKE '%\"components\":[{%'", [cid()])->fetchAll() as $r) {
        foreach ((json_decode((string)$r['data'], true) ?: [])['components'] ?? [] as $c) if (!empty($c['articleId'])) $used[(int)$c['articleId']] = true;
    }
    return $used;
}
// articles créés tout seuls : depuis une facture d'achat (auto) ou depuis un devis accepté / ajouté depuis un devis (fromQuote)
function bp_scan(callable $fn): void {
    $last = 0;
    while (true) {
        $rows = q("SELECT id, data FROM items WHERE company_id = ? AND type = 'article' AND id > ? ORDER BY id LIMIT 300", [cid(), $last])->fetchAll();
        if (!$rows) break;
        foreach ($rows as $r) { $last = (int)$r['id']; $fn((int)$r['id'], json_decode((string)$r['data'], true) ?: []); }
    }
}
function bp_cleanup_counts(): array {
    $used = bp_used_ids(); $n = ['total' => 0, 'auto' => 0, 'quote' => 0, 'kept' => 0, 'hist' => 0];
    bp_scan(function (int $id, array $d) use ($used, &$n) {
        $n['total']++;
        $auto = !empty($d['auto']) && empty($d['manual']); $quote = !$auto && empty($d['manual']) && !empty($d['fromQuote']) && ($d['kind'] ?? '') !== 'ouvrage';
        if (($auto || $quote) && isset($used[$id])) { $n['kept']++; return; }
        if ($auto) { $n['auto']++; $n['hist'] += count((array)($d['priceHist'] ?? [])) ?: 1; }
        elseif ($quote) $n['quote']++;
    });
    $n['archived'] = (int)q("SELECT COUNT(*) FROM items WHERE company_id = ? AND type = 'article_arch'", [cid()])->fetchColumn();
    return $n;
}

function bp_route(string $method, array $seg): void {
    $me = require_staff();
    if (is_chef($me)) fail(403, 'Les prix d\'achat sont réservés au bureau.');
    bp_table();
    $act = $seg[1] ?? '';

    // recherche : mots de la désignation ou référence, fournisseur, période
    if ($method === 'GET' && $act === '') {
        $sql = 'SELECT id, expense_id, supplier_id, d, ref, name, unit, qty, price FROM buy_prices WHERE company_id = ?'; $args = [cid()];
        $words = array_slice(array_filter(explode(' ', bp_norm((string)($_GET['q'] ?? '')))), 0, 6);
        foreach ($words as $w) { $sql .= ' AND (norm LIKE ? OR ref LIKE ?)'; $args[] = '%' . $w . '%'; $args[] = $w . '%'; }
        if (!empty($_GET['supplier'])) { $sql .= ' AND supplier_id = ?'; $args[] = (int)$_GET['supplier']; }
        if ($f = bp_date($_GET['from'] ?? '')) { $sql .= ' AND d >= ?'; $args[] = $f; }
        if ($t = bp_date($_GET['to'] ?? '')) { $sql .= ' AND d <= ?'; $args[] = $t; }
        $total = (int)q('SELECT COUNT(*) FROM (' . $sql . ') x', $args)->fetchColumn();
        $limit = max(1, min(500, (int)($_GET['limit'] ?? 200)));
        $rows = q($sql . " ORDER BY d DESC, id DESC LIMIT $limit", $args)->fetchAll();
        foreach ($rows as &$r) { foreach (['id', 'expense_id', 'supplier_id'] as $k) $r[$k] = $r[$k] === null ? null : (int)$r[$k]; $r['qty'] = $r['qty'] === null ? null : (float)$r['qty']; $r['price'] = (float)$r['price']; }
        out(['rows' => $rows, 'total' => $total, 'all' => (int)q('SELECT COUNT(*) FROM buy_prices WHERE company_id = ?', [cid()])->fetchColumn()]);
    }
    // lignes d'une facture d'achat (remplacées à chaque validation : jamais en double)
    if ($method === 'PUT' && $act === 'expense' && ($id = (int)($seg[2] ?? 0))) {
        $cur = q("SELECT id, data FROM items WHERE id = ? AND type = 'expense' AND company_id = ?", [$id, cid()])->fetch();
        if (!$cur) fail(404, 'Facture d\'achat introuvable (supprimée ?)');
        $b = body(); $items = is_array($b['items'] ?? null) ? array_slice($b['items'], 0, 2000) : [];
        $ed = json_decode((string)$cur['data'], true) ?: [];
        $sup = (int)($ed['supplierId'] ?? 0) ?: null; $d = bp_date($ed['date'] ?? '') ?? date('Y-m-d');
        db()->beginTransaction();
        q('DELETE FROM buy_prices WHERE company_id = ? AND expense_id = ?', [cid(), $id]);
        $n = 0; foreach ($items as $x) if (is_array($x) && bp_insert($x, $id, $sup, $d, 'inv')) $n++;
        // facture marquée comme lue (même sans ligne lisible : PDF scanné), sans changer sa version (pas de conflit d'édition)
        $ed['bpDone'] = date('Y-m-d');
        q('UPDATE items SET data = ? WHERE id = ?', [json_encode($ed, JSON_UNESCAPED_UNICODE), $id]);
        db()->commit();
        out(['ok' => true, 'n' => $n]);
    }
    // nettoyage de la bibliothèque : combien d'articles ont été créés automatiquement
    if ($method === 'GET' && $act === 'cleanup') out(bp_cleanup_counts());
    // articles automatiques → mis de côté (récupérables), leurs prix payés gardés dans les prix d'achat
    if ($method === 'POST' && $act === 'cleanup') {
        if ($me['role'] !== 'admin' && empty($me['super'])) fail(403, 'Réservé aux administrateurs.');
        @set_time_limit(0);
        $b = body(); $withQuotes = !empty($b['quotes']); $withAuto = !array_key_exists('auto', $b) || !empty($b['auto']);
        $used = bp_used_ids(); $todo = [];
        bp_scan(function (int $id, array $d) use ($used, $withQuotes, $withAuto, &$todo) {
            if (isset($used[$id])) return;
            $auto = !empty($d['auto']) && empty($d['manual']); $quote = !$auto && empty($d['manual']) && !empty($d['fromQuote']) && ($d['kind'] ?? '') !== 'ouvrage';
            if (($withAuto && $auto) || ($withQuotes && $quote)) $todo[$id] = $auto ? $d : null;
        });
        $moved = 0; $hist = 0;
        foreach (array_chunk($todo, 200, true) as $chunk) {
            db()->beginTransaction();
            foreach ($chunk as $id => $d) {
                if ($d !== null) {
                    $hs = (array)($d['priceHist'] ?? []);
                    if (!$hs && !empty($d['buy'])) $hs = [$d['buy']];
                    foreach ($hs as $h) {
                        if (!is_array($h)) continue;
                        $eid = (int)($h['e'] ?? 0) ?: null;
                        // facture déjà relue dans les prix d'achat : pas de double
                        if ($eid && q("SELECT 1 FROM buy_prices WHERE company_id = ? AND expense_id = ? AND src = 'inv' LIMIT 1", [cid(), $eid])->fetch()) continue;
                        if (bp_insert(['name' => $d['name'] ?? '', 'ref' => $d['supplierRef'] ?? ($d['code'] ?? ''), 'unit' => $d['unit'] ?? '', 'price' => $h['p'] ?? 0], $eid, (int)($h['s'] ?? 0) ?: null, bp_date($h['d'] ?? ''), 'lib')) $hist++;
                    }
                }
                q("UPDATE items SET type = 'article_arch' WHERE id = ? AND company_id = ? AND type = 'article'", [$id, cid()]);
                $moved++;
            }
            db()->commit();
        }
        log_activity($me['id'], 'update', 'article', 0, null, "Bibliothèque nettoyée : $moved article(s) automatique(s) mis de côté");
        out(['ok' => true, 'moved' => $moved, 'hist' => $hist] + bp_cleanup_counts());
    }
    // annuler le nettoyage : les articles mis de côté reviennent dans la bibliothèque
    if ($method === 'POST' && $act === 'restore') {
        if ($me['role'] !== 'admin' && empty($me['super'])) fail(403, 'Réservé aux administrateurs.');
        db()->beginTransaction();
        $n = q("UPDATE items SET type = 'article' WHERE company_id = ? AND type = 'article_arch'", [cid()])->rowCount();
        q("DELETE FROM buy_prices WHERE company_id = ? AND src = 'lib'", [cid()]);
        db()->commit();
        out(['ok' => true, 'restored' => $n]);
    }
    fail(404, 'Route inconnue');
}
