<?php
// Proposition de prix / bon de commande envoyé à un sous-traitant :
//  - lien personnel dans l'e-mail : il accepte ou refuse en ligne (sans compte) et la commande se met à jour automatiquement ;
//  - s'il utilise lui aussi BâtiPro (même plateforme), la commande apparaît dans son application (« Commandes reçues ») :
//    il l'accepte, la rattache à un chantier (nouveau ou existant) et facture ensuite selon l'avancement.
// Le sous-traitant ne voit que ce qui lui a été envoyé (copie figée à l'envoi) : jamais vos prix client ni vos autres données.
declare(strict_types=1);

const SHARE_DAYS = 120; // durée de validité du lien

function share_table(): void {
    static $done = false; if ($done) return; $done = true;
    db()->exec("CREATE TABLE IF NOT EXISTS shares (id INT AUTO_INCREMENT PRIMARY KEY, token_hash CHAR(64) NOT NULL, company_id INT NOT NULL, item_id INT NOT NULL,
        target_company_id INT NULL, snap LONGTEXT NOT NULL, sent_at DATETIME NULL, created_by INT NULL, created_at DATETIME NOT NULL, expires_at DATETIME NOT NULL,
        answer VARCHAR(10) NULL, answer_name VARCHAR(190) NULL, answer_note VARCHAR(1000) NULL, answered_at DATETIME NULL, linked_quote INT NULL, linked_project INT NULL,
        UNIQUE KEY tok (token_hash), KEY item (company_id, item_id), KEY target (target_company_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
}
function share_base(): string {
    $https = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
    $dir = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/')), '/');
    return ($https ? 'https://' : 'http://') . ($_SERVER['HTTP_HOST'] ?? 'localhost') . $dir . '/';
}
function share_digits(string $v): string { $d = preg_replace('/\D/', '', $v); return strlen($d) === 9 ? '0' . $d : $d; }
// Le sous-traitant a-t-il un compte BâtiPro sur cette plateforme ? (même n° de TVA / d'entreprise, ou même e-mail qu'un utilisateur)
function share_target(array $contact): ?int {
    $vat = share_digits((string)($contact['vat'] ?? ''));
    if (strlen($vat) >= 8) {
        foreach (q("SELECT s.company_id, s.v FROM settings s JOIN companies c ON c.id = s.company_id AND c.active = 1 WHERE s.k = 'company' AND s.company_id <> ?", [cid()])->fetchAll() as $r) {
            $co = json_decode((string)$r['v'], true) ?: [];
            if (share_digits((string)($co['vat'] ?? '')) === $vat || share_digits((string)($co['enterprise'] ?? '')) === $vat) return (int)$r['company_id'];
        }
    }
    $mail = strtolower(trim((string)($contact['email'] ?? '')));
    if ($mail !== '') {
        $r = q('SELECT u.company_id FROM users u JOIN companies c ON c.id = u.company_id AND c.active = 1 WHERE LOWER(u.email) = ? AND u.active = 1 AND u.company_id <> ?', [$mail, cid()])->fetch();
        if ($r) return (int)$r['company_id'];
    }
    return null;
}
function share_item(int $cid, int $id): ?array {
    $r = q("SELECT * FROM items WHERE id = ? AND type = 'order' AND company_id = ?", [$id, $cid])->fetch();
    return $r ?: null;
}
// Ce que le sous-traitant reçoit : la commande telle qu'envoyée, sans prix client ni lien interne
function share_snapshot(array $row): array {
    $d = json_decode((string)$row['data'], true) ?: [];
    $co = setting('company', []) ?: [];
    $pr = $row['project_id'] ? q("SELECT data FROM items WHERE id = ? AND type = 'project' AND company_id = ?", [(int)$row['project_id'], cid()])->fetch() : null;
    $p = $pr ? (json_decode((string)$pr['data'], true) ?: []) : [];
    $lines = []; $base = 0.0;
    foreach ((array)($d['lines'] ?? []) as $l) {
        if (!is_array($l)) continue;
        $k = (string)($l['kind'] ?? 'item');
        if ($k === 'item') {
            $t = round((float)($l['qty'] ?? 0) * (float)($l['price'] ?? 0), 2); $base += $t;
            $lines[] = ['id' => (string)($l['id'] ?? ''), 'kind' => 'item', 'desc' => (string)($l['desc'] ?? ''), 'unit' => (string)($l['unit'] ?? ''), 'qty' => (float)($l['qty'] ?? 0), 'price' => (float)($l['price'] ?? 0), 'total' => $t];
        } elseif (in_array($k, ['chapter', 'title', 'text', 'note'], true)) $lines[] = ['kind' => $k, 'desc' => (string)($l['desc'] ?? $l['title'] ?? '')];
    }
    return [
        'from' => ['name' => (string)($co['name'] ?? ''), 'vat' => (string)($co['vat'] ?? ''), 'street' => (string)($co['street'] ?? ''), 'zip' => (string)($co['zip'] ?? ''), 'city' => (string)($co['city'] ?? ''),
                   'email' => (string)($co['email'] ?? ''), 'phone' => (string)($co['phone'] ?? ''), 'country' => (string)($co['country'] ?? '')],
        'number' => (string)($row['number'] ?? ''), 'date' => (string)($d['date'] ?? ''), 'deliveryDate' => (string)($d['deliveryDate'] ?? ''), 'kind' => (string)($d['kind'] ?? 'fournisseur'),
        'proposal' => ($d['status'] ?? '') === 'proposition', 'notes' => (string)($d['notes'] ?? ''), 'ref' => (string)($d['ref'] ?? ''),
        'project' => $p ? ['name' => (string)($p['name'] ?? ''), 'address' => (string)($p['address'] ?? ''), 'zip' => (string)($p['zip'] ?? ''), 'city' => (string)($p['city'] ?? '')] : null,
        'lines' => $lines, 'base' => round($base, 2),
    ];
}
// statut actuel de la commande chez l'expéditeur : 'ouvert', 'accepte', 'refuse' ou 'annule'
function share_state(array $sh): string {
    $row = share_item((int)$sh['company_id'], (int)$sh['item_id']);
    if (!$row) return 'annule';
    $st = (string)((json_decode((string)$row['data'], true) ?: [])['status'] ?? '');
    if (in_array($st, ['proposition', 'brouillon', 'envoyee'], true)) return 'ouvert';
    if ($st === 'refusee') return 'refuse';
    if ($st === 'annulee') return 'annule';
    return 'accepte';
}
// Réponse du sous-traitant (lien public ou son application) : la commande de l'expéditeur se met à jour, l'expéditeur est prévenu
function share_answer(array $sh, bool $accept, string $name, string $note, string $via): string {
    $state = share_state($sh);
    if ($state !== 'ouvert') return $state;
    $sender = (int)$sh['company_id']; $prev = $GLOBALS['BP_CID'] ?? null; $GLOBALS['BP_CID'] = $sender;
    try {
        $row = share_item($sender, (int)$sh['item_id']);
        $d = json_decode((string)$row['data'], true) ?: [];
        $name = mb_substr(trim($name), 0, 190); $note = mb_substr(trim($note), 0, 1000);
        $d['status'] = $accept ? 'confirmee' : 'refusee';
        if ($accept) $d['acceptedAt'] = date('Y-m-d'); else $d['refusedAt'] = date('Y-m-d');
        $d['answer'] = ['ok' => $accept, 'name' => $name, 'note' => $note, 'via' => $via, 't' => date('c')];
        $who = $name !== '' ? $name : 'le sous-traitant';
        $d['history'] = array_merge((array)($d['history'] ?? []), [['t' => date('c'), 'by' => null, 'text' => ($accept ? 'Acceptée' : 'Refusée') . " par $who (" . ($via === 'app' ? 'dans son application BâtiPro' : 'lien de l\'e-mail') . ')' . ($note !== '' ? " : $note" : '')]]);
        hz_schema();
        q('UPDATE items SET data = ?, lite = ?, op = NULL, version = version + 1, updated_at = ? WHERE id = ?', [json_encode($d, JSON_UNESCAPED_UNICODE), lite_json('order', $d), now(), (int)$row['id']]);
        q('UPDATE shares SET answer = ?, answer_name = ?, answer_note = ?, answered_at = ? WHERE company_id = ? AND item_id = ?', [$accept ? 'accepte' : 'refuse', $name, $note, now(), $sender, (int)$sh['item_id']]);
        log_activity(null, 'update', 'order', (int)$row['id'], $row['project_id'] !== null ? (int)$row['project_id'] : null, (string)$row['number']);
        $snap = json_decode((string)$sh['snap'], true) ?: [];
        $what = ($snap['proposal'] ?? false) ? 'Proposition de prix' : 'Commande';
        $uids = office_ids($row['project_id'] !== null ? (int)$row['project_id'] : null); if ($row['created_by']) $uids[] = (int)$row['created_by'];
        notify($uids, 'order', "$what {$row['number']} " . ($accept ? 'ACCEPTÉE' : 'REFUSÉE') . " par $who",
            ($accept ? ($snap['proposal'] ?? false ? 'Elle vaut maintenant bon de commande.' : 'Commande confirmée.') : 'Le sous-traitant a refusé.') . ($note !== '' ? "\nRemarque : $note" : ''), '#/order/' . (int)$row['id'], true);
    } finally { $GLOBALS['BP_CID'] = $prev; }
    return $accept ? 'accepte' : 'refuse';
}
function share_by_token(string $t): ?array {
    if (!preg_match('/^[a-f0-9]{48}$/', $t)) return null;
    share_table();
    $sh = q('SELECT * FROM shares WHERE token_hash = ?', [hash('sha256', $t)])->fetch();
    return $sh ?: null;
}
function share_inbox_out(array $sh): array {
    return ['id' => (int)$sh['id'], 'snap' => json_decode((string)$sh['snap'], true) ?: [], 'sent_at' => $sh['sent_at'], 'state' => share_state($sh),
        'answer_name' => $sh['answer_name'], 'answer_note' => $sh['answer_note'], 'answered_at' => $sh['answered_at'], 'linked_quote' => $sh['linked_quote'] !== null ? (int)$sh['linked_quote'] : null,
        'linked_project' => $sh['linked_project'] !== null ? (int)$sh['linked_project'] : null];
}

// Routes de l'application (connecté) : share/order/{id} (créer le lien), share/{id}/sent, share/inbox, share/inbox/{id}[/answer|/link]
function share_route(string $method, array $seg): void {
    $me = require_staff(); share_table();
    $a = $seg[1] ?? '';
    if ($a === 'order' && $method === 'POST') {
        $row = share_item(cid(), (int)($seg[2] ?? 0)); if (!$row) fail(404, 'Commande introuvable');
        $d = json_decode((string)$row['data'], true) ?: [];
        $c = !empty($d['supplierId']) ? q("SELECT data FROM items WHERE id = ? AND type = 'contact' AND company_id = ?", [(int)$d['supplierId'], cid()])->fetch() : null;
        $target = $c ? share_target(json_decode((string)$c['data'], true) ?: []) : null;
        $tok = bin2hex(random_bytes(24));
        q('INSERT INTO shares (token_hash, company_id, item_id, target_company_id, snap, created_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)',
          [hash('sha256', $tok), cid(), (int)$row['id'], $target, json_encode(share_snapshot($row), JSON_UNESCAPED_UNICODE), $me['id'], now(), date('Y-m-d H:i:s', time() + SHARE_DAYS * 86400)]);
        $sid = (int)db()->lastInsertId();
        $tname = $target ? (string)((setting('company', [], $target) ?: [])['name'] ?? '') : '';
        out(['id' => $sid, 'url' => share_base() . 'reponse.php?t=' . $tok, 'batipro' => $target ? ['name' => $tname] : null]);
    }
    if ($a !== 'inbox' && ctype_digit($a) && ($seg[2] ?? '') === 'sent' && $method === 'POST') {
        $sh = q('SELECT * FROM shares WHERE id = ? AND company_id = ?', [(int)$a, cid()])->fetch(); if (!$sh) fail(404, 'Lien introuvable');
        if ($sh['sent_at'] === null) {
            q('UPDATE shares SET sent_at = ? WHERE id = ?', [now(), (int)$sh['id']]);
            if ($sh['target_company_id']) { // le sous-traitant utilise BâtiPro : prévenu dans son application
                $snap = json_decode((string)$sh['snap'], true) ?: []; $from = (string)($snap['from']['name'] ?? '');
                $prev = $GLOBALS['BP_CID'] ?? null; $GLOBALS['BP_CID'] = (int)$sh['target_company_id'];
                try { notify(office_ids(), 'order', (($snap['proposal'] ?? false) ? 'Proposition de prix reçue' : 'Bon de commande reçu') . ($from !== '' ? " de $from" : ''),
                    ($snap['number'] ?? '') . ' · ' . number_format((float)($snap['base'] ?? 0), 2, ',', '.') . ' € HTVA' . (!empty($snap['project']['name']) ? ' · chantier ' . $snap['project']['name'] : ''), '#/received/' . (int)$sh['id'], true); }
                finally { $GLOBALS['BP_CID'] = $prev; }
            }
        }
        out(['ok' => true]);
    }
    if ($a === 'inbox') {
        $id = (int)($seg[2] ?? 0);
        if ($method === 'GET' && !$id) {
            // une ligne par commande reçue (le dernier envoi)
            $rows = q('SELECT s.* FROM shares s JOIN (SELECT MAX(id) id FROM shares WHERE target_company_id = ? AND sent_at IS NOT NULL GROUP BY company_id, item_id) x ON x.id = s.id ORDER BY s.id DESC', [cid()])->fetchAll();
            out(array_map('share_inbox_out', $rows));
        }
        $sh = q('SELECT * FROM shares WHERE id = ? AND target_company_id = ? AND sent_at IS NOT NULL', [$id, cid()])->fetch();
        if (!$sh) fail(404, 'Commande reçue introuvable');
        if ($method === 'GET') out(share_inbox_out($sh));
        if ($method === 'POST' && ($seg[3] ?? '') === 'answer') {
            $b = body(); $st = share_answer($sh, !empty($b['accept']), (string)($b['name'] ?? $me['name']), (string)($b['note'] ?? ''), 'app');
            out(share_inbox_out(q('SELECT * FROM shares WHERE id = ?', [$id])->fetch()) + ['result' => $st]);
        }
        if ($method === 'POST' && ($seg[3] ?? '') === 'link') {
            $b = body(); $qid = (int)($b['quoteId'] ?? 0); $pid = (int)($b['projectId'] ?? 0);
            if ($qid && !q("SELECT id FROM items WHERE id = ? AND type = 'quote' AND company_id = ?", [$qid, cid()])->fetch()) fail(404, 'Devis introuvable');
            if ($pid && !q("SELECT id FROM items WHERE id = ? AND type = 'project' AND company_id = ?", [$pid, cid()])->fetch()) fail(404, 'Chantier introuvable');
            q('UPDATE shares SET linked_quote = ?, linked_project = ? WHERE target_company_id = ? AND company_id = ? AND item_id = ?', [$qid ?: null, $pid ?: null, cid(), (int)$sh['company_id'], (int)$sh['item_id']]);
            out(share_inbox_out(q('SELECT * FROM shares WHERE id = ?', [$id])->fetch()));
        }
    }
    fail(404, 'Route inconnue');
}
