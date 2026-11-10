<?php
// Compara BillingUtil::proration / yearlyUpgradeCharge (Laravel) com a saída do original (ts.csv).
require '/var/www/html/vendor/autoload.php';
use App\Modules\Subscription\BillingUtil as B;
$app = require '/var/www/html/bootstrap/app.php';
$diff = 0; $n = 0;
foreach (file('php://stdin') as $line) {
    [$np, $cp, $rem, $per, $tsPro, $tsYear] = explode(',', trim($line));
    $n++;
    $p = number_format(B::proration((float) $np, (float) $cp, (int) $rem, (int) $per), 2, '.', '');
    $y = number_format(B::yearlyUpgradeCharge((float) $np, (float) $cp, (int) $rem, (int) $per), 2, '.', '');
    if ($p !== $tsPro || $y !== $tsYear) { $diff++; if ($diff <= 15) echo "np=$np cp=$cp rem=$rem per=$per pro ts=$tsPro php=$p | anual ts=$tsYear php=$y\n"; }
}
echo "linhas=$n divergentes=$diff\n";
