<?php

namespace Tests\Feature;

use App\Core\Database\DatabaseControl;
use App\Core\Database\DatabaseRuntime;
use App\Core\Jobs\JobsService;
use App\Models\AuditLog;
use App\Models\Contact;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use PDO;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Process\Process;
use Tests\TestCase;

/**
 * Troca e transferência de banco de ponta a ponta (superadmin/database do original), com um banco descartável no
 * mesmo Postgres, o `pg_dump`/`pg_restore` do contêiner e o job executado num processo separado, como o worker.
 * Cada teste usa um diretório de controle próprio e devolve a seleção, a fila e o Redis ao estado de antes.
 * O destino nunca é o banco do demo nem o `orvya_test`: é sempre `orvya_xfer_<uid>`, apagado no fim.
 */
class DatabaseTransferTest extends TestCase
{
    private const PATH = '/superadmin/database';

    private string $dir;

    /** @var list<string> */
    private array $targets = [];

    private ?PDO $holder = null;

    private ?Process $worker = null;

    private bool $wasPaused = false;

    /** @var list<string> */
    private array $operations = [];

    private mixed $wasInitialized = null;

    /** @var array<string, mixed> */
    private array $owner;

    protected function setUp(): void
    {
        parent::setUp();
        $this->dir = sys_get_temp_dir().'/orvya-control-'.self::uid();
        config(['orvya.database_control_dir' => $this->dir]);
        $this->owner = config('database.connections.owner');
        $this->assertSame('orvya_test', $this->owner['database'], 'A origem dos testes de troca é sempre o banco de testes.');
        $this->wasPaused = app(JobsService::class)->isPaused();
        $this->wasInitialized = Redis::connection()->get(JobsService::QUEUE.':database:initialized');
        $this->clearMembers();
        $this->setAsideActiveJobs();
    }

    /** @var array<string, array{raw: string, ttl: int}> */
    private array $asideJobs = [];

    /**
     * A drenagem espera a fila sem outro job ativo. Registros "active" deixados por outros testes (jobs executados
     * à mão, sem worker que os conclua) saem da contagem durante este teste e voltam intactos no fim.
     */
    private function setAsideActiveJobs(): void
    {
        $redis = Redis::connection();
        foreach (app(JobsService::class)->records('active') as $job) {
            $key = 'jobs:'.$job['id'];
            $raw = $redis->get($key);
            if (! $raw) {
                continue;
            }
            $this->asideJobs[$key] = ['raw' => $raw, 'ttl' => (int) $redis->ttl($key)];
            $redis->set($key, json_encode(['state' => 'reservado-pelo-teste-de-troca'] + $job));
        }
    }

    private function restoreActiveJobs(): void
    {
        $redis = Redis::connection();
        foreach ($this->asideJobs as $key => $saved) {
            $saved['ttl'] > 0 ? $redis->setex($key, $saved['ttl'], $saved['raw']) : $redis->set($key, $saved['raw']);
        }
        $this->asideJobs = [];
    }

    protected function tearDown(): void
    {
        if ($this->worker?->isRunning()) {
            $this->worker->signal(SIGKILL);
        }
        foreach ($this->operations as $id) {
            app(JobsService::class)->forget("database-$id");
        }
        $this->holder?->rollBack();
        $this->holder = null;
        // Volta para o banco de testes antes de apagar o destino.
        if (is_dir($this->dir)) {
            DatabaseControl::update(static function (array &$s) {
                unset($s['selection'], $s['operation']);
            });
        }
        DatabaseControl::loadSelection();
        foreach (['pgsql', 'admin', 'owner'] as $name) {
            DB::purge($name);
        }
        $redis = Redis::connection();
        $this->wasInitialized === null ? $redis->del(JobsService::QUEUE.':database:initialized') : $redis->set(JobsService::QUEUE.':database:initialized', $this->wasInitialized);
        if (! $this->wasPaused) {
            app(JobsService::class)->resume();
        }
        $this->clearMembers();
        $this->restoreActiveJobs();
        foreach ($this->targets as $database) {
            $pdo = $this->pdo('postgres');
            $pdo->prepare('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ? AND pid <> pg_backend_pid()')->execute([$database]);
            $pdo->exec('DROP DATABASE IF EXISTS "'.$database.'"');
        }
        foreach (glob($this->dir.'/{,.}*', GLOB_BRACE) ?: [] as $file) {
            if (is_file($file)) {
                @unlink($file);
            }
        }
        @rmdir($this->dir);
        parent::tearDown();
    }

    /** Conexão direta como dono, fora das conexões do Laravel (que obedecem à barreira da troca). */
    private function pdo(string $database): PDO
    {
        return new PDO("pgsql:host={$this->owner['host']};port={$this->owner['port']};dbname=$database", $this->owner['username'], $this->owner['password'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    }

    private function clearMembers(): void
    {
        Redis::connection()->del(JobsService::QUEUE.':database:members');
    }

    /** Banco vazio no mesmo Postgres, dono `orvya`, com as extensões da instalação. */
    private function target(?callable $prepare = null): string
    {
        $database = 'orvya_xfer_'.self::uid();
        $this->pdo('postgres')->exec('CREATE DATABASE "'.$database.'" OWNER "'.$this->owner['username'].'"');
        $this->targets[] = $database;
        $pdo = $this->pdo($database);
        $pdo->exec('CREATE EXTENSION IF NOT EXISTS pg_trgm');
        $pdo->exec('CREATE EXTENSION IF NOT EXISTS unaccent');
        if ($prepare) {
            $prepare($pdo);
        }

        return $database;
    }

    private function input(string $database, array $extra = []): array
    {
        $app = config('database.connections.pgsql');
        $admin = config('database.connections.admin');

        return $extra + [
            'name' => 'Destino '.self::uid(), 'engine' => 'POSTGRES', 'host' => strtolower($app['host']), 'port' => (int) $app['port'], 'database' => $database, 'sslMode' => 'disable',
            'appUser' => $app['username'], 'appPassword' => $app['password'], 'adminUser' => $admin['username'], 'adminPassword' => $admin['password'],
            'ownerUser' => $this->owner['username'], 'ownerPassword' => $this->owner['password'],
        ];
    }

    /** Cadastra pelo painel, confere o teste da conexão e agenda a cópia. @return array{sa: array, connection: array, operation: array} */
    private function requestCopy(string $database): array
    {
        $sa = $this->createSuperAdmin();
        $created = $sa['client']->post(self::PATH.'/connections', $this->input($database));
        $this->assertSame(201, $created->status(), $created->getContent());
        $tested = $sa['client']->post(self::PATH.'/connections/'.$created->json('id').'/test');
        $this->assertSame([true, true, false], [$tested->json('connected'), $tested->json('empty'), $tested->json('ready')], $tested->getContent());
        // O serviço em segundo plano precisa estar presente para o painel liberar a operação.
        app(DatabaseRuntime::class)->heartbeat('worker');
        $overview = $sa['client']->get(self::PATH);
        $this->assertTrue($overview->json('capabilities.canCopy'), $overview->getContent());
        $queued = $sa['client']->post(self::PATH.'/connections/'.$created->json('id').'/transfer', ['mode' => 'COPY_AND_SWITCH', 'confirmName' => $created->json('name'), 'backupConfirmed' => true]);
        $this->assertSame(202, $queued->status(), $queued->getContent());
        $this->assertSame('QUEUED', $queued->json('status'));
        $this->operations[] = $queued->json('id');
        // Só o worker descartável participa da drenagem a partir daqui.
        $this->clearMembers();

        return ['sa' => $sa, 'connection' => $created->json(), 'operation' => $queued->json()];
    }

    /** Segura uma tabela de negócio com uma escrita em aberto: o LOCK TABLE ... IN SHARE MODE da transferência espera. */
    private function holdSourceTable(): void
    {
        $this->holder = $this->pdo('orvya_test');
        $this->holder->beginTransaction();
        $this->holder->exec('LOCK TABLE public."Contact" IN ROW EXCLUSIVE MODE');
    }

    private function releaseSourceTable(): void
    {
        $this->holder?->commit();
        $this->holder = null;
    }

    private function startWorker(string $operationId): Process
    {
        $env = ['APP_ENV' => 'testing', 'APP_DEBUG' => 'true', 'DB_DATABASE' => 'orvya_test', 'REDIS_DB' => '15', 'REDIS_CACHE_DB' => '14', 'REDIS_PREFIX' => 'orvya_test:', 'S3_BUCKET' => 'orvya-test-files', 'CACHE_STORE' => 'array', 'QUEUE_CONNECTION' => 'redis', 'LOG_LEVEL' => 'error', 'DATABASE_CONTROL_DIR' => $this->dir];
        $this->worker = new Process(['php', 'tests/Support/database-transfer-worker.php', $operationId], base_path(), $env);
        $this->worker->setTimeout(300);
        $this->worker->start();

        return $this->worker;
    }

    private function operation(): array
    {
        return DatabaseControl::read()['operation'] ?? [];
    }

    private function waitStatus(string $status, float $timeout = 90): array
    {
        $deadline = microtime(true) + $timeout;
        do {
            $op = $this->operation();
            if (($op['status'] ?? null) === $status) {
                return $op;
            }
            if ($this->worker && ! $this->worker->isRunning() && ($op['status'] ?? null) !== $status) {
                break;
            }
            usleep(50000);
        } while (microtime(true) < $deadline);
        $this->fail("A operação não chegou a $status: ".json_encode($op).' '.$this->worker?->getOutput().$this->worker?->getErrorOutput());
    }

    /** Espera o worker ficar parado no LOCK TABLE da origem (pg_locks: relação não concedida). */
    private function waitWorkerOnSourceLock(): void
    {
        $deadline = microtime(true) + 10;
        do {
            $waiting = (int) $this->pdo('postgres')->query("SELECT count(*) FROM pg_locks l JOIN pg_database d ON d.oid = l.database WHERE d.datname = 'orvya_test' AND l.locktype = 'relation' AND NOT l.granted AND l.mode = 'ShareLock'")->fetchColumn();
            if ($waiting > 0) {
                return;
            }
            usleep(50000);
        } while (microtime(true) < $deadline);
        $this->fail('A transferência não chegou à trava da origem.');
    }

    private function tables(string $database): int
    {
        return (int) $this->pdo($database)->query("SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")->fetchColumn();
    }

    public function test_troca_com_copia_copia_os_dados_ativa_o_destino_e_preserva_a_origem(): void
    {
        $office = $this->createTenantWithOwner();
        $name = 'REV-transferencia-'.self::uid();
        $office['client']->post('/contacts', ['kind' => 'PERSON', 'name' => $name])->assertStatus(201);
        $database = $this->target();
        ['sa' => $sa, 'connection' => $connection, 'operation' => $operation] = $this->requestCopy($database);

        $this->holdSourceTable();
        $this->startWorker($operation['id']);
        $running = $this->waitStatus('COPYING');
        $this->waitWorkerOnSourceLock();
        // Barreira: com a operação em andamento, as rotas comuns respondem 503 e o painel segue acompanhando.
        $this->assertTrue($running['maintenance']);
        $this->assertTrue(app(JobsService::class)->isPaused());
        $office['client']->get('/contacts')->assertStatus(503)->assertJsonPath('error.code', 'DATABASE_MAINTENANCE');
        $office['client']->post('/contacts', ['kind' => 'PERSON', 'name' => 'Durante a cópia'])->assertStatus(503);
        $sa['client']->get(self::PATH)->assertOk()->assertJsonPath('operation.status', 'COPYING');
        $this->releaseSourceTable();

        $this->assertTrue($this->worker->wait() === 0, $this->worker->getOutput().$this->worker->getErrorOutput().json_encode($this->operation(), JSON_UNESCAPED_UNICODE));
        $switching = $this->operation();
        $this->assertSame('SWITCHING', $switching['status']);
        $state = DatabaseControl::read();
        $this->assertSame($connection['id'], $state['selection']['connection']['id']);
        $this->assertSame($database, $state['selection']['connection']['database']);

        // Dados copiados, origem preservada, e as sessões do destino revogadas, menos a do operador.
        $count = static fn (PDO $pdo) => (int) $pdo->query('SELECT count(*) FROM "Contact" WHERE name = '.$pdo->quote($name))->fetchColumn();
        $this->assertSame(1, $count($this->pdo($database)));
        $this->assertSame(1, $count($this->pdo('orvya_test')));
        $this->assertSame(0, (int) $this->pdo('orvya_test')->query("SELECT count(*) FROM \"Contact\" WHERE name = 'Durante a cópia'")->fetchColumn());
        $open = $this->pdo($database)->query('SELECT "userId" FROM "Session" WHERE "revokedAt" IS NULL')->fetchAll(PDO::FETCH_COLUMN);
        $this->assertSame([$sa['user']->id], $open);
        $this->assertSame(1, (int) $this->pdo('orvya_test')->query("SELECT count(*) FROM \"AuditLog\" WHERE action = 'database.transfer.activate' AND \"entityId\" = ".$this->pdo('orvya_test')->quote($connection['id']))->fetchColumn());

        // Um processo novo carrega a seleção e conclui a troca na volta do worker.
        DatabaseControl::loadSelection();
        foreach (['pgsql', 'admin', 'owner'] as $conn) {
            DB::purge($conn);
        }
        $this->clearMembers();
        $runtime = app(DatabaseRuntime::class);
        $runtime->heartbeat('worker');
        $runtime->tick(DatabaseControl::read());
        $done = $this->operation();
        $this->assertSame(['DONE', false], [$done['status'], $done['maintenance']]);
        $this->assertFalse(app(JobsService::class)->isPaused());
        $this->assertSame($database, DB::connection('admin')->selectOne('SELECT current_database() AS name')->name);
        $this->assertSame(1, Contact::admin()->where('name', $name)->count());
        $overview = $sa['client']->get(self::PATH);
        $overview->assertOk()->assertJsonPath('current.database', $database)->assertJsonPath('current.connectionId', $connection['id'])->assertJsonPath('operation.status', 'DONE');
        $this->assertSame(1, AuditLog::admin()->where('action', 'database.transfer.complete')->where('entityId', $connection['id'])->count());
        // A conexão em uso não pode ser removida.
        $sa['client']->del(self::PATH.'/connections/'.$connection['id'])->assertStatus(409)->assertJsonPath('error.code', 'DATABASE_ACTIVE_PROTECTED');
    }

    /** @return array<string, array{0: string}> */
    public static function falhas(): array
    {
        return ['destino recusa a restauração' => ['restore'], 'origem não trava no prazo' => ['lock']];
    }

    #[DataProvider('falhas')]
    public function test_falha_no_meio_mantem_a_selecao_e_a_origem(string $falha): void
    {
        $office = $this->createTenantWithOwner();
        // Um tipo com o mesmo nome de um da instalação: o pg_restore, numa transação só, para no CREATE TYPE.
        $database = $this->target($falha === 'restore' ? static fn (PDO $pdo) => $pdo->exec("CREATE TYPE public.\"TenantStatus\" AS ENUM ('X')") : null);
        ['sa' => $sa, 'connection' => $connection, 'operation' => $operation] = $this->requestCopy($database);
        if ($falha === 'lock') {
            // Escrita em aberto por mais que o lock_timeout (5 s) da transferência.
            $this->holdSourceTable();
        }
        $this->startWorker($operation['id']);
        $this->worker->wait();
        $this->releaseSourceTable();
        $this->assertStringContainsString('ERRO', $this->worker->getOutput());
        $failed = $this->operation();
        $this->assertSame(['FAILED', false], [$failed['status'], $failed['maintenance']], json_encode($failed));
        $this->assertStringContainsString('origem foi mantida', $failed['message']);
        $state = DatabaseControl::read();
        $this->assertArrayNotHasKey('selection', $state);
        $this->assertFalse(app(JobsService::class)->isPaused());
        // Nada ficou no destino e a origem continua servindo.
        $this->assertSame(0, $this->tables($database));
        $office['client']->get('/contacts')->assertOk();
        $office['client']->post('/contacts', ['kind' => 'PERSON', 'name' => 'Depois da falha '.self::uid()])->assertStatus(201);
        $this->assertSame(1, AuditLog::admin()->where('action', 'database.transfer.failed')->where('entityId', $connection['id'])->count());
        $sa['client']->get(self::PATH)->assertOk()->assertJsonPath('operation.status', 'FAILED')->assertJsonPath('current.database', 'orvya_test');
    }

    public function test_recover_retoma_operacao_interrompida_sem_trocar_o_banco(): void
    {
        $office = $this->createTenantWithOwner();
        $database = $this->target();
        ['sa' => $sa, 'connection' => $connection, 'operation' => $operation] = $this->requestCopy($database);
        $this->holdSourceTable();
        $worker = $this->startWorker($operation['id']);
        $this->waitStatus('COPYING');
        $this->waitWorkerOnSourceLock();
        // O worker morre no meio da operação (OOM, SIGKILL): a operação fica presa em manutenção.
        $worker->signal(SIGKILL);
        $worker->wait();
        $this->releaseSourceTable();
        $stuck = $this->operation();
        $this->assertSame(['COPYING', true], [$stuck['status'], $stuck['maintenance']]);
        $office['client']->get('/contacts')->assertStatus(503);
        $recover = fn () => $sa['client']->post(self::PATH.'/operations/'.$operation['id'].'/recover');

        // Duas guardas, uma de cada vez: o worker que rodava a operação ainda consta como presente...
        $jobs = app(JobsService::class);
        $jobKey = 'jobs:database-'.$operation['id'];
        $activeJob = Redis::connection()->get($jobKey);
        $this->assertSame('active', json_decode($activeJob, true)['state']);
        $jobs->markFailed('database-'.$operation['id'], 'worker perdido', []);
        $recover()->assertStatus(409)->assertJsonPath('error.code', 'DATABASE_OPERATION_RUNNING');
        // ...ou a fila ainda considera o job ativo.
        $this->clearMembers();
        Redis::connection()->set($jobKey, $activeJob);
        $recover()->assertStatus(409)->assertJsonPath('error.code', 'DATABASE_OPERATION_RUNNING');
        $jobs->markFailed('database-'.$operation['id'], 'worker perdido', []);

        $recover()->assertOk()->assertJsonPath('recovered', true);
        $recovered = $this->operation();
        $this->assertSame(['FAILED', false], [$recovered['status'], $recovered['maintenance']]);
        $this->assertStringContainsString('banco de origem foi mantido', $recovered['message']);
        $this->assertArrayNotHasKey('selection', DatabaseControl::read());
        $this->assertFalse(app(JobsService::class)->isPaused());
        $this->assertNull(app(JobsService::class)->find('database-'.$operation['id']));
        $this->assertSame(0, $this->tables($database));
        $office['client']->get('/contacts')->assertOk();
        $this->assertSame(1, AuditLog::admin()->where('action', 'database.transfer.recover')->where('entityId', $connection['id'])->count());
        $recover()->assertStatus(409)->assertJsonPath('error.code', 'DATABASE_RECOVERY_UNAVAILABLE');
    }

    private static function certificate(): string
    {
        $key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        $csr = openssl_csr_new(['commonName' => 'Orvya teste '.self::uid()], $key);
        openssl_x509_export(openssl_csr_sign($csr, null, $key, 1), $pem);

        return $pem;
    }

    public function test_edita_remove_conexao_inativa_e_valida_o_certificado_de_ca(): void
    {
        $sa = $this->createSuperAdmin();
        $database = 'orvya_xfer_'.self::uid(); // só cadastro: nenhum banco é criado
        $input = $this->input($database);
        $created = $sa['client']->post(self::PATH.'/connections', $input);
        $created->assertStatus(201)->assertJsonPath('active', false)->assertJsonPath('hasCaCertificate', false);
        $id = $created->json('id');

        // Edição sem trocar usuário nem servidor mantém as senhas; trocar o banco de uma conexão inativa é permitido.
        $renamed = $sa['client']->patch(self::PATH."/connections/$id", array_merge(array_diff_key($input, array_flip(['appPassword', 'adminPassword', 'ownerPassword'])), ['name' => 'Renomeada '.self::uid()]));
        $renamed->assertOk()->assertJsonPath('hasAppPassword', true)->assertJsonPath('hasAdminPassword', true)->assertJsonPath('hasOwnerPassword', true)->assertJsonPath('lastTest', null);
        $moved = $sa['client']->patch(self::PATH."/connections/$id", array_merge(array_diff_key($input, array_flip(['appPassword', 'adminPassword', 'ownerPassword'])), ['name' => $renamed->json('name'), 'database' => $database.'_b']));
        // Outro banco: as senhas antigas não acompanham o novo destino.
        $moved->assertOk()->assertJsonPath('database', $database.'_b')->assertJsonPath('hasAppPassword', false)->assertJsonPath('hasAdminPassword', false);
        $this->assertSame(2, AuditLog::admin()->where('action', 'database.connection.update')->where('entityId', $id)->count());

        // Certificado de CA: PEM válido aceito e gravado no diretório de controle; PEM ilegível e "0" recusados.
        $pem = self::certificate();
        $withCa = $sa['client']->patch(self::PATH."/connections/$id", array_merge($input, ['name' => $renamed->json('name'), 'caCertificate' => $pem]));
        $withCa->assertOk()->assertJsonPath('hasCaCertificate', true);
        $this->assertFileExists($this->dir.'/ca-'.hash('sha256', $pem).'.pem');
        $kept = $sa['client']->patch(self::PATH."/connections/$id", array_merge($input, ['name' => $renamed->json('name')]));
        $kept->assertOk()->assertJsonPath('hasCaCertificate', true);
        $garbage = "-----BEGIN CERTIFICATE-----\nAAAA".str_repeat('B', 60)."\n-----END CERTIFICATE-----\n";
        $sa['client']->patch(self::PATH."/connections/$id", array_merge($input, ['caCertificate' => $garbage]))->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'caCertificate');
        $sa['client']->patch(self::PATH."/connections/$id", array_merge($input, ['caCertificate' => 'texto qualquer']))->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'caCertificate');
        $sa['client']->patch(self::PATH."/connections/$id", array_merge($input, ['caCertificate' => '0']))->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'caCertificate');
        $sa['client']->post(self::PATH.'/connections', $this->input($database.'_c', ['caCertificate' => '0']))->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'caCertificate');

        // Remoção da inativa; a conexão do banco em uso continua protegida.
        $sa['client']->del(self::PATH."/connections/$id")->assertOk()->assertJsonPath('removed', true);
        $this->assertNotContains($id, array_column($sa['client']->get(self::PATH)->json('connections'), 'id'));
        $this->assertSame(1, AuditLog::admin()->where('action', 'database.connection.delete')->where('entityId', $id)->count());
        $sa['client']->del(self::PATH."/connections/$id")->assertStatus(404);
        $app = config('database.connections.pgsql');
        $current = $sa['client']->post(self::PATH.'/connections', $this->input($app['database']));
        $current->assertStatus(201)->assertJsonPath('active', true);
        $sa['client']->del(self::PATH.'/connections/'.$current->json('id'))->assertStatus(409)->assertJsonPath('error.code', 'DATABASE_ACTIVE_PROTECTED');
        $sa['client']->patch(self::PATH.'/connections/'.$current->json('id'), array_merge($this->input($app['database'].'_x'), ['name' => $current->json('name')]))->assertStatus(409)->assertJsonPath('error.code', 'DATABASE_ACTIVE_PROTECTED');
    }
}
