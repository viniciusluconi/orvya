<?php
require '/var/www/html/vendor/autoload.php';
$app = require '/var/www/html/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$u = App\Models\User::admin()->where('email', 'coordenador@silva.demo')->firstOrFail();
$m = App\Models\Membership::admin()->where('userId', $u->id)->where('status', 'ACTIVE')->firstOrFail();
app(App\Core\Services\EventsService::class)->publish($u->id, 'synthetic', ['marker' => $argv[1] ?? 'x'], $m->tenantId);
echo "publicado {$argv[1]}\n";
