<?php

namespace Tests\Feature\Review;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Database\Db;
use App\Core\Jobs\JobsService;
use App\Core\Shared\Schemas\Common;
use RuntimeException;
use Tests\TestCase;

/**
 * Revisão de robustez (review/findings/robustez.md, hoje na tag arquivo/porte-revisao-2026-11-18): contexto de escritório entre jobs no mesmo processo
 * (worker do Horizon) e arredondamento dos schemas de dinheiro.
 */
class RobustezReviewTest extends TestCase
{
    private function probe(): array
    {
        $row = Db::app()->selectOne("SELECT current_setting('app.tenant_id', true) AS t, (SELECT count(*) FROM pg_stat_activity WHERE pid = pg_backend_pid() AND state LIKE 'idle in transaction%') AS open_tx");

        return ['ctx' => Ctx::get()->tenantId, 'db' => (string) $row->t, 'user' => Ctx::get()->userId];
    }

    public function test_contexto_de_escritorio_nao_vaza_entre_jobs_no_mesmo_processo(): void
    {
        // Simula o worker: contexto inicial sem escritório, como no processo do Horizon.
        Ctx::enter(new RequestCtx('worker'));
        $jobs = app(JobsService::class);
        $jobs->register('review.ctx.probe', fn (array $d) => $this->probe());
        $jobs->register('review.ctx.fail', function (array $d) {
            Db::tx(function () {
                $this->probe();
                throw new RuntimeException('falha proposital');
            });
        });
        $jobs->register('review.ctx.nested', fn (array $d) => Ctx::runAsTenant('tenant-B', fn () => $this->probe()));

        $a = $jobs->execute('rev-a-'.self::uid(), 'review.ctx.probe', ['__tenantId' => 'tenant-A', '__userId' => 'user-A'], 0, 1, []);
        $this->assertSame(['ctx' => 'tenant-A', 'db' => 'tenant-A', 'user' => 'user-A'], $a);

        try {
            $jobs->execute('rev-f-'.self::uid(), 'review.ctx.fail', ['__tenantId' => 'tenant-F', '__userId' => 'user-F'], 0, 1, []);
            $this->fail('o job deveria falhar');
        } catch (RuntimeException $e) {
            $this->assertSame('falha proposital', $e->getMessage());
        }
        $this->assertSame(0, Db::app()->transactionLevel(), 'transação aberta depois do job falho');

        $cron = $jobs->execute('rev-c-'.self::uid(), 'review.ctx.probe', ['__tenantId' => null, '__userId' => null], 0, 1, []);
        $this->assertSame(['ctx' => null, 'db' => '', 'user' => null], $cron, 'job sem escritório herdou o escritório do job anterior');

        $nested = $jobs->execute('rev-n-'.self::uid(), 'review.ctx.nested', ['__tenantId' => 'tenant-A', '__userId' => 'user-A'], 0, 1, []);
        $this->assertSame(['ctx' => 'tenant-B', 'db' => 'tenant-B', 'user' => 'user-A'], $nested);
        $after = $this->probe();
        $this->assertSame([null, ''], [$after['ctx'], $after['db']], 'contexto do worker alterado depois dos jobs');
    }

    /** N+1: o número de consultas da listagem de contatos não deve crescer com a quantidade de linhas. */
    public function test_listagem_de_contatos_sem_n_mais_1(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $count = function () use ($c): int {
            $n = 0;
            \Illuminate\Support\Facades\DB::listen(static function () use (&$n) {
                $n++;
            });
            $c->get('/contacts?limit=100')->assertStatus(200);
            foreach (['pgsql', 'admin', 'owner'] as $name) {
                \Illuminate\Support\Facades\DB::connection($name)->flushQueryLog();
            }

            return $n;
        };
        for ($i = 0; $i < 3; $i++) {
            $c->post('/contacts', ['type' => 'PERSON', 'name' => "REV-ROB n1 $i", 'phones' => [['type' => 'MOBILE_BUSINESS', 'number' => '11999990000']]])->assertStatus(201);
        }
        $few = $count();
        for ($i = 3; $i < 30; $i++) {
            $c->post('/contacts', ['type' => 'PERSON', 'name' => "REV-ROB n1 $i", 'phones' => [['type' => 'MOBILE_BUSINESS', 'number' => '11999990000']]])->assertStatus(201);
        }
        $many = $count(); // cada chamada conta com o próprio listener
        fwrite(STDERR, "consultas: 3 contatos=$few, 30 contatos=$many\n");
        $this->assertLessThanOrEqual($few + 2, $many, "consultas crescem com as linhas: $few → $many");
    }

    /** ROB-01: `number_format` (PHP) × `Number.prototype.toFixed(2)` (original) para valores enviados como número. */
    public function test_money_numerico_arredonda_como_tofixed(): void
    {
        $schema = Common::money();
        $expected = [[1.005, '1.00'], [2.675, '2.67'], [1.015, '1.01'], [0.285, '0.28']];
        $got = [];
        foreach ($expected as [$in]) {
            $got[] = [$in, $schema->parse($in)];
        }
        $this->assertSame($expected, $got, 'valores com 3 casas: o original grava o arredondamento de toFixed');
    }
}
