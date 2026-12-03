<?php
// Page publique ouverte depuis l'e-mail : le sous-traitant (ou fournisseur) lit la proposition de prix / le bon de commande
// et l'ACCEPTE ou la REFUSE. La commande se met à jour chez l'expéditeur, qui est prévenu. Aucun compte nécessaire.
// Le lien (jeton aléatoire de 48 caractères, seule son empreinte est enregistrée) ne donne accès qu'à cette commande.
declare(strict_types=1);
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/share.php';

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store');
header('Referrer-Policy: no-referrer');
header('X-Robots-Tag: noindex');
header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'");
$e = fn($s) => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
$m = fn($x) => number_format((float)$x, 2, ',', '.') . ' €';
$fd = fn($s) => preg_match('/^(\d{4})-(\d{2})-(\d{2})/', (string)$s, $x) ? "$x[3]/$x[2]/$x[1]" : '';
$page = function (string $title, string $body) use ($e) {
    echo '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>' . $e($title) . '</title><style>
      body{font:16px/1.55 Helvetica,Arial,sans-serif;color:#1c2550;background:#f4f2ec;margin:0}main{max-width:860px;margin:0 auto;padding:24px 16px 60px}
      .box{background:#fff;border-radius:14px;padding:20px 22px;box-shadow:0 2px 12px rgba(0,0,0,.05);margin-bottom:16px}h1{font-size:24px;margin:0 0 4px}.mut{color:#6b7080;font-size:14px}
      table{width:100%;border-collapse:collapse;font-size:15px}th,td{padding:8px 6px;border-bottom:1px solid #eceae4;text-align:left;vertical-align:top}th{font-size:13px;color:#6b7080}.r{text-align:right;white-space:nowrap}
      .tot td{font-weight:bold;border-bottom:0;font-size:17px}.ch td{font-weight:bold;background:#f8f7f3}label{display:block;margin:10px 0 4px;font-size:14px;color:#6b7080}
      input,textarea{width:100%;box-sizing:border-box;font:inherit;padding:9px 10px;border:1px solid #d6d3ca;border-radius:8px}.btns{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
      button{font:inherit;font-weight:bold;border:0;border-radius:10px;padding:12px 20px;cursor:pointer}.ok{background:#2f9e44;color:#fff}.no{background:#fff;color:#c92a2a;border:1px solid #c92a2a}
      .st{padding:14px 16px;border-radius:10px;font-weight:bold}.st.a{background:#ebfbee;color:#2b8a3e}.st.r{background:#fff5f5;color:#c92a2a}.st.x{background:#f1f3f5;color:#495057}
      @media(max-width:600px){.hide-s{display:none}}</style></head><body><main>' . $body . '</main></body></html>';
    exit;
};
$tok = (string)($_POST['t'] ?? $_GET['t'] ?? '');
try { $sh = share_by_token($tok); } catch (Throwable $ex) { error_log('[batipro reponse] ' . $ex->getMessage()); http_response_code(503); $page('Service indisponible', '<div class="box">Service momentanément indisponible. Réessayez plus tard.</div>'); }
if (!$sh) { http_response_code(404); $page('Lien invalide', '<div class="box"><h1>Lien invalide</h1><p>Ce lien n\'existe pas ou a été mal copié. Demandez à votre donneur d\'ordre de vous renvoyer l\'e-mail.</p></div>'); }
$s = json_decode((string)$sh['snap'], true) ?: [];
$from = (array)($s['from'] ?? []);
$what = !empty($s['proposal']) ? 'Proposition de prix' : 'Bon de commande';
$expired = strtotime((string)$sh['expires_at']) < time();
$msg = '';
if ($_SERVER['REQUEST_METHOD'] === 'POST' && !$expired) {
    $act = (string)($_POST['act'] ?? '');
    if (in_array($act, ['accept', 'refuse'], true)) {
        $name = trim((string)($_POST['name'] ?? ''));
        if ($name === '') $msg = 'Indiquez votre nom avant de répondre.';
        else { $GLOBALS['BP_CID'] = (int)$sh['company_id']; share_answer($sh, $act === 'accept', $name, (string)($_POST['note'] ?? ''), 'lien'); header('Location: reponse.php?t=' . rawurlencode($tok)); exit; }
    }
}
$GLOBALS['BP_CID'] = (int)$sh['company_id'];
$state = share_state(q('SELECT * FROM shares WHERE id = ?', [(int)$sh['id']])->fetch());
$sh = q('SELECT * FROM shares WHERE id = ?', [(int)$sh['id']])->fetch();
$p = $s['project'] ?? null;
$rows = '';
foreach ((array)($s['lines'] ?? []) as $l) {
    if (($l['kind'] ?? '') !== 'item') { $rows .= '<tr class="ch"><td colspan="5">' . nl2br($e($l['desc'] ?? '')) . '</td></tr>'; continue; }
    $rows .= '<tr><td>' . nl2br($e($l['desc'] ?? '')) . '</td><td class="r hide-s">' . $e(rtrim(rtrim(number_format((float)$l['qty'], 3, ',', '.'), '0'), ',')) . ' ' . $e($l['unit'] ?? '') . '</td><td class="r hide-s">' . $m($l['price'] ?? 0) . '</td><td class="r">' . $m($l['total'] ?? 0) . '</td></tr>';
}
$head = '<div class="box"><div class="mut">' . $e($from['name'] ?? '') . ($from['vat'] ?? '' ? ' · TVA ' . $e($from['vat']) : '') . '</div><h1>' . $e($what) . ' ' . $e($s['number'] ?? '') . '</h1>'
    . '<div class="mut">Du ' . $e($fd($s['date'] ?? '')) . (!empty($s['deliveryDate']) ? ' · début / livraison souhaité(e) le ' . $e($fd($s['deliveryDate'])) : '') . '</div>'
    . ($p ? '<p><b>Chantier :</b> ' . $e($p['name'] ?? '') . (trim(($p['address'] ?? '') . ' ' . ($p['city'] ?? '')) !== '' ? ' – ' . $e(trim(($p['address'] ?? '') . ', ' . trim(($p['zip'] ?? '') . ' ' . ($p['city'] ?? '')), ', ')) : '') . '</p>' : '')
    . (!empty($s['notes']) ? '<p>' . nl2br($e($s['notes'])) . '</p>' : '')
    . '<table><thead><tr><th>Description</th><th class="r hide-s">Quantité</th><th class="r hide-s">Prix unitaire</th><th class="r">Total HTVA</th></tr></thead><tbody>' . $rows
    . '<tr class="tot"><td colspan="3" class="hide-s">Total HTVA</td><td class="r">' . $m($s['base'] ?? 0) . '</td></tr></tbody></table></div>';
if ($state === 'accepte') $ans = '<div class="st a">✓ Acceptée' . ($sh['answer_name'] ? ' par ' . $e($sh['answer_name']) : '') . ($sh['answered_at'] ? ' le ' . $e($fd($sh['answered_at'])) : '') . '. Elle vaut bon de commande : ' . $e($from['name'] ?? 'votre donneur d\'ordre') . ' a été prévenu. Vous pouvez facturer selon l\'avancement des travaux, en mentionnant la référence ' . $e($s['number'] ?? '') . '.</div>';
elseif ($state === 'refuse') $ans = '<div class="st r">✕ Refusée' . ($sh['answer_name'] ? ' par ' . $e($sh['answer_name']) : '') . '. ' . $e($from['name'] ?? 'Votre donneur d\'ordre') . ' a été prévenu.</div>';
elseif ($state === 'annule') $ans = '<div class="st x">Cette demande a été retirée par ' . $e($from['name'] ?? 'votre donneur d\'ordre') . '.</div>';
elseif ($expired) $ans = '<div class="st x">Ce lien a expiré. Contactez ' . $e($from['name'] ?? 'votre donneur d\'ordre') . ($from['email'] ?? '' ? ' (' . $e($from['email']) . ')' : '') . '.</div>';
else $ans = '<div class="box"><b>Votre réponse</b>' . ($msg ? '<p class="st r">' . $e($msg) . '</p>' : '') . '<form method="post" action="reponse.php"><input type="hidden" name="t" value="' . $e($tok) . '">
    <label for="n">Votre nom *</label><input id="n" name="name" required maxlength="190" autocomplete="name">
    <label for="c">Remarque (facultatif)</label><textarea id="c" name="note" rows="3" maxlength="1000" placeholder="ex. date de début possible, conditions…"></textarea>
    <div class="btns"><button class="ok" name="act" value="accept">✓ J\'accepte ' . (!empty($s['proposal']) ? 'cette proposition' : 'ce bon de commande') . '</button><button class="no" name="act" value="refuse">✕ Je refuse</button></div>
    <p class="mut">' . (!empty($s['proposal']) ? 'En acceptant, cette proposition de prix vaut bon de commande pour les montants ci-dessus (hors TVA).' : 'En acceptant, vous confirmez ce bon de commande.') . '</p></form></div>';
$page("$what " . ($s['number'] ?? ''), $head . $ans . '<p class="mut">' . $e($from['name'] ?? '') . ' · ' . $e(trim(($from['street'] ?? '') . ', ' . trim(($from['zip'] ?? '') . ' ' . ($from['city'] ?? '')), ', ')) . ($from['phone'] ?? '' ? ' · ' . $e($from['phone']) : '') . ($from['email'] ?? '' ? ' · ' . $e($from['email']) : '') . '</p>');
