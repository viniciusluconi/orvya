<?php

/*
 * Worker descartável dos testes de troca de banco: um processo separado, como o do Horizon, que marca presença e
 * executa o job `database.transfer` da operação recebida. Saída: uma linha JSON de início e OK/ERRO no fim.
 * Uso: php tests/Support/database-transfer-worker.php <operationId> (ambiente de teste e DATABASE_CONTROL_DIR no env).
 */

use App\Core\Database\DatabaseRuntime;
use App\Core\Jobs\JobsService;
use Illuminate\Contracts\Console\Kernel;

require __DIR__.'/../../vendor/autoload.php';
$app = require __DIR__.'/../../bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$operationId = (string) ($argv[1] ?? '');
$runtime = app(DatabaseRuntime::class);
$runtime->heartbeat('worker');
fwrite(STDOUT, json_encode(['pid' => getmypid(), 'runtimeId' => $runtime->id()])."\n");
try {
    app(JobsService::class)->execute("database-$operationId", 'database.transfer', ['operationId' => $operationId], 0, 1, []);
    fwrite(STDOUT, "OK\n");
    exit(0);
} catch (Throwable $e) {
    // Como o worker de verdade: o job sem novas tentativas fica marcado como falho na fila.
    app(JobsService::class)->markFailed("database-$operationId", $e->getMessage(), []);
    fwrite(STDOUT, 'ERRO '.$e->getMessage()."\n");
    exit(1);
}
