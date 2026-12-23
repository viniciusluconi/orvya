<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Models\Activity;
use App\Models\ActivitySeries;
use App\Models\Alert;
use App\Models\Comment;
use App\Models\Matter;
use App\Models\Tenant;
use ReflectionProperty;
use Symfony\Component\Process\Process;
use Tests\ApiClient;
use Tests\PortaLivre;
use Tests\TestCase;

/** Edições e conclusões simultâneas, com um servidor HTTP real e bloqueio de linha no Postgres (activities-concurrency.api.test.ts). */
class ActivitiesConcurrencyTest extends TestCase
{
    use ActivitiesHelpers;

    private ?Process $server = null;

    private int $port = 0;

    private int $lockedPid = 0;

    protected function setUp(): void
    {
        parent::setUp();
        $this->port = PortaLivre::escolhe();
        $this->server = new Process(['php', '-S', "127.0.0.1:{$this->port}", '-t', 'public', 'public/index.php'], base_path(), self::serverEnv() + ['PHP_CLI_SERVER_WORKERS' => '3']);
        $this->server->setTimeout(null);
        $this->server->start();
        $deadline = microtime(true) + 15;
        do {
            $socket = @fsockopen('127.0.0.1', $this->port, $errno, $error, 0.2);
            if ($socket) {
                fclose($socket);

                return;
            }
            usleep(100000);
        } while (microtime(true) < $deadline);
        $this->fail('Servidor de teste não iniciou: '.$this->server->getErrorOutput());
    }

    protected function tearDown(): void
    {
        // Uma falha antes da liberação não pode deixar a trava presa para o próximo teste.
        while (Db::admin()->transactionLevel() > 0) {
            Db::admin()->rollBack();
        }
        $this->server?->stop(0);
        parent::tearDown();
    }

    private static function serverEnv(): array
    {
        return ['APP_ENV' => 'testing', 'APP_DEBUG' => 'true', 'DB_DATABASE' => 'orvya_test', 'REDIS_DB' => '15', 'REDIS_CACHE_DB' => '14', 'REDIS_PREFIX' => 'orvya_test:', 'S3_BUCKET' => 'orvya-test-files', 'CACHE_STORE' => 'array', 'QUEUE_CONNECTION' => 'redis', 'LOG_LEVEL' => 'error'];
    }

    /** @return array<int, mixed> */
    private function curlOf(ApiClient $client, string $method, string $path, array $body = [], array $headers = []): \CurlHandle
    {
        $token = (new ReflectionProperty(ApiClient::class, 'sessionToken'))->getValue($client);
        $ch = curl_init("http://127.0.0.1:{$this->port}/api/v1$path");
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 30,
            CURLOPT_POSTFIELDS => $body === [] ? '{}' : json_encode($body),
            CURLOPT_HTTPHEADER => array_merge(['Accept: application/json', 'Content-Type: application/json', 'X-CSRF-Token: teste-csrf-token', "Cookie: orvya_sid=$token; orvya_csrf=teste-csrf-token"], $headers),
        ]);

        return $ch;
    }

    /**
     * Quantas conexões estão presas, direta ou indiretamente, atrás da transação que segura a trava.
     * Consulta por outra conexão: dentro da transação da trava, o Postgres congela `pg_stat_activity`.
     */
    private function blockedCount(): int
    {
        return Db::owner()->selectOne('WITH RECURSIVE waiting(pid) AS (SELECT ?::int UNION SELECT a.pid FROM pg_stat_activity a JOIN waiting b ON b.pid = ANY(pg_blocking_pids(a.pid)) WHERE a.datname = current_database()) SELECT (count(*) - 1)::int AS count FROM waiting', [$this->lockedPid])->count;
    }

    /**
     * Executa requisições em paralelo e só libera a trava depois de todas ficarem bloqueadas no banco.
     * Entram uma a uma porque um worker do `php -S` que aceita duas conexões juntas as atende em série.
     *
     * @param  list<\CurlHandle>  $handles
     * @return list<array{status: int, body: array}>
     */
    private function runBlocked(array $handles): array
    {
        $multi = curl_multi_init();
        $pump = static function () use ($multi) {
            curl_multi_exec($multi, $running);
            curl_multi_select($multi, 0.02);

            return $running;
        };
        foreach ($handles as $index => $handle) {
            curl_multi_add_handle($multi, $handle);
            $deadline = microtime(true) + 15;
            do {
                $pump();
                $reached = $this->blockedCount() >= $index + 1;
            } while (! $reached && microtime(true) < $deadline);
            $this->assertTrue($reached, 'As requisições não chegaram ao bloqueio: '.json_encode(array_map(static fn ($h) => [curl_getinfo($h, CURLINFO_HTTP_CODE), curl_error($h), mb_substr((string) curl_multi_getcontent($h), 0, 300)], $handles)));
        }
        Db::admin()->commit();
        do {
            $running = $pump();
        } while ($running > 0);
        $out = [];
        foreach ($handles as $handle) {
            $out[] = ['status' => curl_getinfo($handle, CURLINFO_HTTP_CODE), 'body' => (array) json_decode((string) curl_multi_getcontent($handle), true)];
            curl_multi_remove_handle($multi, $handle);
        }
        curl_multi_close($multi);

        return $out;
    }

    private function holdActivity(string $id): void
    {
        Db::admin()->beginTransaction();
        $this->lockedPid = (int) Db::admin()->selectOne('SELECT pg_backend_pid() AS pid')->pid;
        Db::admin()->select('SELECT id FROM "Activity" WHERE id = ? FOR UPDATE', [$id]);
    }

    /** @return array<string, mixed> */
    private function task(): array
    {
        $owner = $this->createTenantWithOwner();
        $created = $owner['client']->post('/activities', $this->catalogTitle($owner['client'], 'TASK', 'Revisar contrato') + ['taskListId' => $this->defaultList($owner['client']), 'responsibleId' => $owner['user']->id, 'priority' => 2]);
        $created->assertStatus(201);

        return $owner + ['id' => $created->json('id')];
    }

    public function test_duas_edicoes_da_mesma_versao_uma_grava_e_a_outra_recebe_409(): void
    {
        $t = $this->task();
        $titles = [$this->catalogTitle($t['client'], 'TASK', 'Versão A'), $this->catalogTitle($t['client'], 'TASK', 'Versão B')];
        $this->holdActivity($t['id']);
        $responses = $this->runBlocked(array_map(fn (array $title) => $this->curlOf($t['client'], 'PUT', "/activities/{$t['id']}", ['titleItemId' => $title['titleItemId']], ['If-Match: 1']), $titles));
        $statuses = array_column($responses, 'status');
        sort($statuses);
        $this->assertSame([200, 409], $statuses);
        $winner = array_values(array_filter($responses, static fn ($r) => $r['status'] === 200))[0]['body']['title'];
        $saved = Activity::admin()->findOrFail($t['id']);
        $this->assertSame([$winner, 2], [$saved->title, $saved->version]);
    }

    public function test_anexo_excluido_por_duas_pessoas_devolve_o_espaco_uma_vez(): void
    {
        $t = $this->task();
        $attachment = $this->uploadMany($t['client'], "/activities/{$t['id']}/attachments", ['a.txt' => str_repeat('a', 700)])->assertSuccessful()->json('0.id');
        $this->uploadMany($t['client'], "/activities/{$t['id']}/attachments", ['b.txt' => str_repeat('b', 900)])->assertSuccessful();
        $used = static fn (): int => (int) Tenant::admin()->findOrFail($t['tenant']->id)->storageUsedBytes;
        $this->assertSame(1600, $used());
        Db::admin()->beginTransaction();
        $this->lockedPid = (int) Db::admin()->selectOne('SELECT pg_backend_pid() AS pid')->pid;
        Db::admin()->select('SELECT id FROM "ActivityAttachment" WHERE id = ? FOR UPDATE', [$attachment]);
        $responses = $this->runBlocked(array_map(fn () => $this->curlOf($t['client'], 'DELETE', "/activities/{$t['id']}/attachments/$attachment"), [1, 2]));
        $statuses = array_column($responses, 'status');
        sort($statuses);
        $this->assertSame([200, 404], $statuses);
        $this->assertSame(900, $used());
        $this->assertSame(1, Comment::admin()->where('activityId', $t['id'])->where('text', 'like', '% excluiu o arquivo a.txt.')->count());
    }

    public function test_edicao_sem_versao_nao_desfaz_uma_conclusao_simultanea(): void
    {
        $t = $this->task();
        $title = $this->catalogTitle($t['client'], 'TASK', 'Título editado');
        $this->holdActivity($t['id']);
        [$edited, $completed] = $this->runBlocked([
            $this->curlOf($t['client'], 'PUT', "/activities/{$t['id']}", ['titleItemId' => $title['titleItemId']]),
            $this->curlOf($t['client'], 'POST', "/activities/{$t['id']}/complete"),
        ]);
        $saved = Activity::admin()->findOrFail($t['id']);
        // Quem perdeu a corrida é avisado; nenhum dos dois efeitos some silenciosamente.
        if ($edited['status'] === 200) {
            $this->assertSame('Título editado', $saved->title);
        } else {
            $this->assertSame(409, $edited['status']);
        }
        if ($completed['status'] === 200) {
            $this->assertSame('DONE', $saved->status);
        } else {
            $this->assertSame(409, $completed['status']);
        }
        $this->assertContains(200, [$edited['status'], $completed['status']]);
    }

    public function test_duas_conclusoes_simultaneas_registram_um_unico_historico(): void
    {
        $t = $this->task();
        $this->holdActivity($t['id']);
        $responses = $this->runBlocked([
            $this->curlOf($t['client'], 'POST', "/activities/{$t['id']}/complete"),
            $this->curlOf($t['client'], 'POST', "/activities/{$t['id']}/complete"),
        ]);
        $this->assertSame([200, 200], array_column($responses, 'status'));
        $this->assertSame('DONE', Activity::admin()->findOrFail($t['id'])->status);
        $this->assertSame(1, Comment::admin()->where('activityId', $t['id'])->where('kind', 'AUTOMATIC')->where('text', 'like', '%concluiu%')->count());
    }

    public function test_dois_agendamentos_simultaneos_da_mesma_sugestao_criam_so_uma_audiencia(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $matter = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => 'Processo com audiência', 'responsibleId' => $user->id, 'createdById' => $user->id]);
        $sequence = 0;
        $movement = $this->persistMovements($tenant->id, $matter->id, ['Audiência de conciliação agendada para 18/12/2026 às 14h30.'], $sequence)[0];
        $input = $this->catalogTitle($c, 'HEARING', 'Conciliação') + ['matterId' => $matter->id, 'responsibleId' => $user->id, 'startAt' => '2026-12-18T17:30:00Z', 'modality' => 'PRESENCIAL', 'sourceMovementId' => $movement->id];
        // Trava o processo no banco, fazendo as duas requisições chegarem juntas ao bloqueio da sugestão.
        Db::admin()->beginTransaction();
        $this->lockedPid = (int) Db::admin()->selectOne('SELECT pg_backend_pid() AS pid')->pid;
        Db::admin()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["{$tenant->id}:hearing-suggestion:{$matter->id}"]);
        $responses = $this->runBlocked([$this->curlOf($c, 'POST', '/activities', $input), $this->curlOf($c, 'POST', '/activities', $input)], 0);
        $statuses = array_column($responses, 'status');
        sort($statuses);
        $this->assertSame([201, 409], $statuses);
        $this->assertSame(1, Activity::admin()->where('tenantId', $tenant->id)->where('matterId', $matter->id)->where('type', 'HEARING')->count());
    }

    public function test_materializacoes_simultaneas_da_mesma_serie_nao_duplicam_ocorrencias(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $addDays = fn (string $iso, int $n) => $this->addDays($iso, $n);
        $start = $addDays($this->spToday(), 1);
        $created = $c->post('/activities', $this->catalogTitle($c, 'EVENT', 'Reunião semanal') + ['startAt' => "{$start}T13:00:00.000Z", 'endAt' => "{$start}T14:00:00.000Z", 'responsibleId' => $user->id, 'recurrenceRule' => 'WEEKLY', 'recurrenceUntil' => $addDays($start, 35)]);
        $created->assertStatus(201);
        $rootId = $created->json('id');
        $occurrences = Activity::admin()->where('recurrenceParentId', $rootId)->count();
        $this->assertSame(5, $occurrences);
        // Simula a série ainda sem ocorrências quando criação/edição e o cron a materializam juntos.
        Activity::admin()->where('recurrenceParentId', $rootId)->delete();
        ActivitySeries::admin()->where('tenantId', $tenant->id)->update(['lastAt' => $created->json('startAt')]);
        $script = tempnam(sys_get_temp_dir(), 'mat').'.php';
        file_put_contents($script, '<?php
            require "'.base_path('vendor/autoload.php').'";
            $app = require "'.base_path('bootstrap/app.php').'";
            $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
            $tenant = $argv[1];
            echo App\Core\Context\Ctx::runAsTenant($tenant, static fn () => app(App\Modules\Activities\ActivitiesService::class)->materialize($argv[2], $tenant));
        ');
        Db::admin()->beginTransaction();
        $this->lockedPid = (int) Db::admin()->selectOne('SELECT pg_backend_pid() AS pid')->pid;
        Db::admin()->statement('LOCK TABLE "Activity" IN SHARE MODE');
        $runs = array_map(static function () use ($script, $tenant, $rootId) {
            $p = new Process(['php', $script, $tenant->id, $rootId], base_path(), self::serverEnv());
            $p->setTimeout(30);
            $p->start();

            return $p;
        }, [0, 1]);
        $deadline = microtime(true) + 15;
        do {
            usleep(50000);
            $reached = $this->blockedCount() >= 2;
        } while (! $reached && microtime(true) < $deadline);
        $this->assertTrue($reached, 'As materializações não chegaram ao bloqueio.');
        Db::admin()->commit();
        foreach ($runs as $run) {
            $run->wait();
        }
        @unlink($script);
        $outputs = array_map(static fn (Process $p) => (int) trim($p->getOutput()), $runs);
        sort($outputs);
        $this->assertSame([0, $occurrences], $outputs);
        $this->assertSame($occurrences, Activity::admin()->where('recurrenceParentId', $rootId)->count());
    }

    public function test_recebimentos_concorrentes_preservam_todos_os_andamentos_em_um_aviso(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $matter = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => 'Processo', 'responsibleId' => $user->id, 'createdById' => $user->id]);
        $sequence = 0;
        $movements = $this->persistMovements($tenant->id, $matter->id, ['Conclusos para despacho.', 'Juntada de documento.'], $sequence);
        $script = tempnam(sys_get_temp_dir(), 'ntf').'.php';
        file_put_contents($script, '<?php
            require "'.base_path('vendor/autoload.php').'";
            $app = require "'.base_path('bootstrap/app.php').'";
            $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
            [$tenant, $matter, $user, $movement] = array_slice($argv, 1);
            echo app(App\Modules\Alerts\AlertsService::class)->notify($user, ["tenantId" => $tenant, "category" => "MOVEMENT", "title" => "Novo andamento recebido", "movement" => ["matterId" => $matter, "movementIds" => [$movement]]]);
        ');
        // Segura o bloqueio do aviso para que as duas gravações aconteçam em sequência, cada uma vendo a anterior.
        Db::admin()->beginTransaction();
        $this->lockedPid = (int) Db::admin()->selectOne('SELECT pg_backend_pid() AS pid')->pid;
        Db::admin()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["{$tenant->id}:movement-alert:{$user->id}:{$matter->id}"]);
        $runs = array_map(static function ($movement) use ($script, $tenant, $matter, $user) {
            $p = new Process(['php', $script, $tenant->id, $matter->id, $user->id, $movement->id], base_path(), self::serverEnv());
            $p->setTimeout(30);
            $p->start();

            return $p;
        }, $movements);
        $deadline = microtime(true) + 15;
        do {
            usleep(50000);
            $reached = $this->blockedCount() >= 2;
        } while (! $reached && microtime(true) < $deadline);
        $this->assertTrue($reached, 'Os avisos não chegaram ao bloqueio.');
        Db::admin()->commit();
        foreach ($runs as $run) {
            $run->wait();
        }
        @unlink($script);
        $rows = Alert::admin()->where('tenantId', $tenant->id)->where('userId', $user->id)->get();
        $this->assertCount(1, $rows);
        $this->assertCount(2, $rows[0]->movementIds);
    }
}
