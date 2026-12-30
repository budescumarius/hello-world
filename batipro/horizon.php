<?php
// Grosses firmes, des années d'historique : les listes générales (factures, devis, achats, commandes, heures) ne chargent plus
// tout l'historique dans le navigateur. Elles reçoivent :
//   - les documents datés depuis le 1er janvier de l'année précédente (exercice en cours + exercice précédent),
//   - tout ce qui est encore ouvert, quelle que soit sa date (facture non encaissée, achat non payé, devis en attente, commande en cours),
//   - tout ce qui appartient à un chantier en cours (états d'avancement, cumuls, rentabilité restent complets).
// Le reste (vieux documents clôturés) est chargé à la demande (« Tout l'historique »), et toujours pour les statistiques
// et les exports comptables. Rien n'est supprimé ni modifié dans les documents eux-mêmes.
// Deux colonnes indexées tenues à jour à chaque enregistrement : dt (date du document) et op (1 = ouvert).
declare(strict_types=1);

const HZ_TYPES = ['invoice', 'quote', 'expense', 'order', 'timesheet'];
const HZ_ALL = ['invoice', 'quote', 'expense', 'order', 'timesheet', 'project'];

function hz_r2($x): float { return round((float)$x, 2); }
function hz_paid(array $d): float { $s = 0.0; foreach ((array)($d['payments'] ?? []) as $p) if (is_array($p)) $s += (float)($p['amount'] ?? 0); return $s; }
// [date, ouvert] d'un document
function hz_meta(string $type, $d): array {
    if (!in_array($type, HZ_ALL, true) || !is_array($d)) return [null, null];
    $dt = preg_match('/^\d{4}-\d{2}-\d{2}/', (string)($d['date'] ?? ''), $m) ? $m[0] : null;
    $st = (string)($d['status'] ?? '');
    switch ($type) {
        case 'project': return [null, in_array($st, ['termine', 'annule'], true) ? 0 : 1];
        case 'quote': return [$dt, in_array($st, ['accepte', 'refuse', 'annule', 'perdu', 'expire'], true) ? 0 : 1];
        case 'order': return [$dt, in_array($st, ['livree', 'facturee', 'refusee', 'annulee'], true) ? 0 : 1];
        case 'timesheet': return [$dt, 0];
        case 'invoice':
            if ($st !== 'emise') return [$dt, 1]; // brouillon, proforma : à traiter
            $tot = (float)($d['_sum']['total'] ?? -1);
            if ($tot < 0) return [$dt, 1]; // total inconnu : gardé visible
            return [$dt, abs($tot - hz_paid($d)) > 0.009 ? 1 : 0];
        case 'expense':
            if (!empty($d['refused'])) return [$dt, 0];
            if (($d['status'] ?? '') === 'avalider' || !empty($d['toCheck'])) return [$dt, 1];
            $ttc = isset($d['ttc']) && $d['ttc'] !== '' ? (float)$d['ttc'] : (float)($d['amount'] ?? 0) * (1 + (float)($d['vat'] ?? 21) / 100);
            if (!empty($d['paid']) && empty($d['payments'])) return [$dt, 0];
            return [$dt, abs(hz_r2($ttc) - hz_paid($d)) > 0.009 ? 1 : 0];
    }
    return [null, null];
}
// colonnes + index (une fois)
function hz_schema(): void {
    $f = __DIR__ . '/uploads/.db-hz2';
    if (is_file($f)) return;
    foreach (['ALTER TABLE items ADD dt DATE NULL, ADD op TINYINT NULL', 'ALTER TABLE items ADD KEY hz (company_id, type, dt)', 'ALTER TABLE items ADD KEY hzop (op)'] as $sql) { try { db()->exec($sql); } catch (Throwable $e) { /* déjà là */ } }
    @file_put_contents($f, '1');
}
// remplissage des colonnes pour les documents existants (et ceux modifiés hors de l'API) : par lots, quelques secondes à la fois
function hz_backfill(float $budget = 4.0): bool {
    hz_schema();
    // une fois tout rempli : seulement les documents modifiés hors de l'API, au plus tous les quarts d'heure
    $sf = __DIR__ . '/uploads/.db-hz-scan';
    if (is_file(__DIR__ . '/uploads/.db-hz-done')) { if (is_file($sf) && time() - filemtime($sf) < 900) return true; @touch($sf); }
    $t0 = microtime(true); $in = "'" . implode("','", HZ_ALL) . "'";
    $cf = __DIR__ . '/uploads/.db-hz-cursor'; $cur = is_file($cf) ? (int)file_get_contents($cf) : 0;
    $st = db()->prepare('UPDATE items SET dt = ?, op = ? WHERE id = ?');
    while (true) {
        // premier passage : dans l'ordre des identifiants (reprend où il s'était arrêté) ; ensuite les documents modifiés hors de l'API
        $rows = $cur >= 0 ? q("SELECT id, type, data FROM items WHERE id > ? AND type IN ($in) AND op IS NULL ORDER BY id LIMIT 2000", [$cur])->fetchAll()
            : q("SELECT id, type, data FROM items WHERE op IS NULL AND type IN ($in) LIMIT 500")->fetchAll();
        if (!$rows) { if ($cur >= 0) { $cur = -1; @file_put_contents($cf, '-1'); continue; } return true; }
        db()->beginTransaction();
        foreach ($rows as $r) { [$dt, $op] = hz_meta($r['type'], json_decode((string)$r['data'], true)); $st->execute([$dt, $op ?? 0, $r['id']]); }
        db()->commit();
        if ($cur >= 0) { $cur = (int)end($rows)['id']; @file_put_contents($cf, (string)$cur); }
        if (microtime(true) - $t0 >= $budget) return false;
    }
}
// prêt quand toutes les lignes ont leurs colonnes (sinon les listes restent complètes, comme avant)
function hz_ready(): bool {
    static $ok = null; if ($ok !== null) return $ok;
    hz_schema();
    $f = __DIR__ . '/uploads/.db-hz-done';
    if (is_file($f)) return $ok = true;
    $in = "'" . implode("','", HZ_ALL) . "'";
    $cf = __DIR__ . '/uploads/.db-hz-cursor';
    if (is_file($cf) && (int)file_get_contents($cf) < 0 && !q("SELECT 1 FROM items WHERE op IS NULL AND type IN ($in) LIMIT 1")->fetch()) { @file_put_contents($f, '1'); return $ok = true; }
    if (!is_file($cf) && !q("SELECT 1 FROM items WHERE type IN ($in) LIMIT 1")->fetch()) { @file_put_contents($f, '1'); return $ok = true; } // base neuve
    return $ok = false;
}
// début de la période chargée par défaut : 1er janvier de l'année précédente
function hz_from(): string { return ((int)date('Y') - 1) . '-01-01'; }
// filtre SQL ajouté aux listes générales d'un type à historique
function hz_cond(): string {
    return "(op IS NULL OR op = 1 OR dt IS NULL OR dt >= '" . hz_from() . "' OR project_id IN (SELECT hp.id FROM items hp WHERE hp.company_id = " . (int)cid() . " AND hp.type = 'project' AND (hp.op IS NULL OR hp.op = 1)))";
}
