<?php
// Uso: php maint.php on|off — liga ou desliga a operação de manutenção no diretório de controle do processo.
require '/var/www/html/vendor/autoload.php';
$app = require '/var/www/html/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$on = ($argv[1] ?? '') === 'on';
App\Core\Database\DatabaseControl::update(function (array &$s) use ($on) {
    if ($on) {
        $s['operation'] = ['id' => 'demo-stream', 'targetId' => 'target', 'targetName' => 'Demo', 'mode' => 'SWITCH', 'status' => 'COPYING', 'maintenance' => true, 'message' => 'Prova dos streams', 'startedAt' => gmdate('c')];
    } else {
        unset($s['operation']);
    }
});
echo App\Core\Database\DatabaseControl::dir(), ' maintenance=', json_encode(App\Core\Database\DatabaseControl::read()['operation']['maintenance'] ?? false), "\n";
