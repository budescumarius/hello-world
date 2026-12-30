<?php
// Test de volume : remplit la base de TEST avec 10 ans d'activité d'une très grosse entreprise de construction (données 100 % fictives).
// Usage (dans le conteneur de test) : php tests/perf/seed.php [échelle]   – échelle 1 = 10 ans complets, 0.1 = un dixième.
// Jamais sur une base de production : refuse de tourner si la base ne s'appelle pas *_test.
declare(strict_types=1);
$cfg = require '/var/www/html/config.php';
if (!preg_match('/_test$/', $cfg['db']['name'])) { fwrite(STDERR, "Refusé : ce script ne tourne que sur une base *_test\n"); exit(1); }
$pdo = new PDO("mysql:host={$cfg['db']['host']};dbname={$cfg['db']['name']};charset=utf8mb4", $cfg['db']['user'], $cfg['db']['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$K = (float)($argv[1] ?? 1);
mt_srand(42);
$CID = 1; $UID = (int)$pdo->query('SELECT id FROM users ORDER BY id LIMIT 1')->fetchColumn();
$N = fn(int $n) => max(1, (int)round($n * $K));
$now = date('Y-m-d H:i:s');
$pick = fn(array $a) => $a[array_rand($a)];
$r2 = fn(float $x) => round($x, 2);
$day = fn(int $y0, int $span) => date('Y-m-d', strtotime("$y0-01-01") + mt_rand(0, $span * 365) * 86400);

$buf = []; $total = 0;
$flush = function () use (&$buf, $pdo, &$total) {
    if (!$buf) return;
    $ph = implode(',', array_fill(0, count($buf), '(?,?,?,?,?,?,?,?,1,?,?,?,?)'));
    $args = []; foreach ($buf as $r) array_push($args, ...$r);
    $pdo->prepare("INSERT INTO items (id, company_id, type, project_id, parent_id, number, data, lite, version, created_by, updated_by, created_at, updated_at) VALUES $ph")->execute($args);
    $total += count($buf); $buf = [];
};
$nextId = (int)$pdo->query('SELECT COALESCE(MAX(id),0) FROM items')->fetchColumn() + 1;
$add = function (string $type, ?int $pid, ?string $num, array $data, ?string $lite = null) use (&$buf, $flush, &$nextId, $CID, $UID, $now) {
    $id = $nextId++;
    $buf[] = [$id, $CID, $type, $pid, null, $num, json_encode($data, JSON_UNESCAPED_UNICODE), $lite, $UID, $UID, $now, $now];
    if (count($buf) >= 400) $flush();
    return $id;
};
// l'auto-incrément doit suivre nos identifiants : insertion explicite de l'id
$pdo->exec('SET SESSION sql_mode = ""');
$sum = function (array $lines, bool $reverse = false) use ($r2) {
    $by = []; $net = 0; $cost = 0; $costBy = [];
    foreach ($lines as $l) { if (($l['kind'] ?? '') !== 'item') continue; $t = $r2($l['qty'] * $l['price']); $net += $t; $by[(string)$l['vat']] = ($by[(string)$l['vat']] ?? 0) + $t; $c = $l['qty'] * $l['cost']; $cost += $c; $costBy[$l['type']] = ($costBy[$l['type']] ?? 0) + $c; }
    $vats = []; foreach ($by as $rate => $b) $vats[] = ['rate' => (float)$rate, 'lines' => $r2($b), 'allowance' => 0, 'base' => $r2($b), 'vat' => $reverse ? 0 : $r2($b * $rate / 100)];
    $vat = $r2(array_sum(array_column($vats, 'vat'))); $net = $r2($net);
    return ['net' => $net, 'discount' => 0, 'base' => $net, 'vats' => $vats, 'vat' => $vat, 'total' => $r2($net + $vat), 'cost' => $r2($cost), 'costBy' => $costBy, 'margin' => $r2($net - $cost)];
};
$lite = function (array $d) { $d['_items'] = count(array_filter($d['lines'], fn($l) => ($l['kind'] ?? '') === 'item')); unset($d['lines'], $d['progressRows']); $d['_lite'] = true; return json_encode($d, JSON_UNESCAPED_UNICODE); };
$WORDS = ['Démolition', 'Maçonnerie', 'Béton armé', 'Coffrage', 'Isolation', 'Chape', 'Carrelage', 'Plafonnage', 'Peinture', 'Menuiserie', 'Toiture', 'Charpente', 'Étanchéité', 'Électricité', 'Plomberie', 'Chauffage', 'Ventilation', 'Façade', 'Terrassement', 'Égouttage'];
$MAT = ['Bloc béton fictif', 'Ciment fictif', 'Plaque de plâtre fictive', 'Rail métallique fictif', 'Laine minérale fictive', 'Colle carrelage fictive', 'Peinture fictive', 'Vis fictives', 'Tube cuivre fictif', 'Câble fictif', 'Treillis fictif', 'Sable fictif', 'Gravier fictif', 'Membrane fictive', 'Tuile fictive', 'Poutre fictive'];
$UN = ['m²', 'm', 'm³', 'u', 'pc', 'kg', 'sac', 'h'];
$TY = ['mo', 'mat', 'st', 'materiel', 'divers'];
$lines = function (int $n) use ($WORDS, $UN, $TY, $pick, $r2) {
    $out = []; $t = 0;
    for ($i = 0; $i < $n; $i++) {
        if ($i % 8 === 0) $out[] = ['id' => 't' . $i, 'kind' => 'title', 'desc' => $pick($WORDS)];
        $p = $r2(mt_rand(500, 900000) / 100); $q = $r2(mt_rand(1, 4000) / 10);
        $out[] = ['id' => 'l' . $i, 'kind' => 'item', 'desc' => $pick($WORDS) . ' – poste fictif n° ' . mt_rand(1, 9999) . "\nDescription détaillée fictive du poste, conforme au cahier des charges.", 'unit' => $pick($UN), 'qty' => $q, 'price' => $p, 'cost' => $r2($p * 0.7), 'vat' => 21, 'type' => $pick($TY)];
    }
    return $out;
};
$t0 = microtime(true);
$log = function (string $m) use ($t0, &$total) { printf("[%6.1fs] %s (%d éléments)\n", microtime(true) - $t0, $m, $total); };

// contacts
$clients = []; $sups = []; $subs = [];
for ($i = 1; $i <= $N(6000); $i++) $clients[] = $add('contact', null, null, ['kind' => 'client', 'company' => "Client fictif $i SA", 'email' => "client$i@exemple.invalid", 'vat' => 'BE0' . (100000000 + $i), 'city' => 'Ville fictive']);
for ($i = 1; $i <= $N(1500); $i++) $sups[] = $add('contact', null, null, ['kind' => 'fournisseur', 'company' => "Fournisseur fictif $i", 'email' => "fourn$i@exemple.invalid", 'vat' => 'BE0' . (200000000 + $i)]);
for ($i = 1; $i <= $N(800); $i++) $subs[] = $add('contact', null, null, ['kind' => 'soustraitant', 'company' => "Sous-traitant fictif $i", 'email' => "st$i@exemple.invalid", 'vat' => 'BE0' . (300000000 + $i)]);
$emps = []; for ($i = 1; $i <= $N(700); $i++) $emps[] = $add('employee', null, null, ['name' => "Ouvrier fictif $i", 'active' => true, 'costRate' => 38 + $i % 10, 'job' => 'Ouvrier']);
for ($i = 1; $i <= 400; $i++) $add('article', null, null, ['name' => "Article fictif $i", 'kind' => $pick(['mat', 'mo', 'st']), 'unit' => $pick($UN), 'cost' => mt_rand(100, 50000) / 100, 'margin' => 25, 'vat' => 21, 'manual' => true]);
$flush(); $log('contacts, personnel, bibliothèque');

$Y0 = (int)date('Y') - 9; $q = 0; $iv = 0; $o = 0;
for ($y = $Y0; $y <= $Y0 + 9; $y++) {
    $projs = [];
    for ($i = 0; $i < $N(450); $i++) { $cl = $pick($clients); $projs[] = [$add('project', null, sprintf('CH%d-%04d', $y, $i + 1), ['name' => "Chantier fictif $y-$i", 'status' => $y < $Y0 + 9 ? 'termine' : 'encours', 'clientId' => $cl, 'address' => 'Rue fictive ' . $i]), $cl]; }
    $flush();
    foreach ($projs as [$pid, $cl]) {
        // devis (dont acceptés), factures d'avancement, commandes, achats, heures
        for ($k = 0; $k < 8; $k++) {
            $L = $lines(mt_rand(10, 60)); $date = $day($y, 1); $st = $k < 3 ? 'accepte' : $pick(['envoye', 'refuse', 'brouillon']);
            $d = ['clientId' => $cl, 'status' => $st, 'date' => $date, 'title' => $pick($WORDS) . ' fictif', 'lines' => $L]; $d['_sum'] = $sum($L);
            $qid = $add('quote', $pid, sprintf('DEV%d-%05d', $y, ++$q), $d, $lite($d));
        }
        for ($k = 0; $k < 14; $k++) {
            $L = $lines(mt_rand(5, 25)); $date = $day($y, 1); $d = ['kind' => $k % 4 ? 'situation' : 'facture', 'status' => 'emise', 'date' => $date, 'due' => date('Y-m-d', strtotime($date) + 30 * 86400), 'clientId' => $cl, 'quoteId' => $qid, 'lines' => $L, 'situationNo' => $k + 1];
            $d['_sum'] = $sum($L); $d['payments'] = $y < $Y0 + 9 || mt_rand(0, 3) ? [['date' => $d['due'], 'amount' => $d['_sum']['total'], 'method' => 'Virement']] : [];
            $add('invoice', $pid, sprintf('F%d-%06d', $y, ++$iv), $d, $lite($d));
        }
        for ($k = 0; $k < 3; $k++) { $L = $lines(mt_rand(4, 15)); $d = ['kind' => $k ? 'fournisseur' : 'soustraitant', 'status' => 'envoye', 'date' => $day($y, 1), 'supplierId' => $k ? $pick($sups) : $pick($subs), 'lines' => $L]; $d['_sum'] = $sum($L); $add('order', $pid, sprintf('BC%d-%05d', $y, ++$o), $d, $lite($d)); }
        for ($k = 0; $k < 55; $k++) {
            $items = []; $amt = 0; for ($j = 0; $j < mt_rand(2, 12); $j++) { $pr = $r2(mt_rand(50, 50000) / 100); $qt = mt_rand(1, 200); $items[] = ['name' => $pick($MAT) . ' ' . mt_rand(1, 300), 'ref' => 'REF-' . mt_rand(1000, 99999), 'unit' => $pick($UN), 'qty' => $qt, 'price' => $pr]; $amt += $pr * $qt; }
            $amt = $r2($amt); $date = $day($y, 1);
            $add('expense', $pid, null, ['supplierId' => $pick($sups), 'date' => $date, 'due' => date('Y-m-d', strtotime($date) + 30 * 86400), 'ref' => 'FA-' . mt_rand(100000, 999999), 'status' => 'validee', 'amount' => $amt, 'vat' => 21, 'ttc' => $r2($amt * 1.21), 'category' => $pick(['mat', 'st', 'materiel']), 'items' => $items, 'payments' => [['date' => $date, 'amount' => $r2($amt * 1.21), 'method' => 'Virement']], 'paid' => true]);
        }
        for ($k = 0; $k < 120; $k++) $add('timesheet', $pid, null, ['employeeId' => $pick($emps), 'date' => $day($y, 1), 'hours' => 8, 'task' => 'Travail fictif', 'rate' => 40]);
    }
    $flush(); $log("année $y");
}
$pdo->exec('ALTER TABLE items AUTO_INCREMENT = ' . $nextId);
$log('terminé');
