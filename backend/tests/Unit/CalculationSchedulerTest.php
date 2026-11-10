<?php

namespace Tests\Unit;

use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Modules\Calculations\CalculationIndicesService;
use Closure;
use Illuminate\Support\Carbon;
use RuntimeException;
use Tests\TestCase;

/** Serviço com banco e rodada substituídos, como os mocks de apps/api/test/calculation-scheduler.test.ts. */
final class SchedulerDouble extends CalculationIndicesService
{
    /** @var list<array{0: list<string>, 1: string}> */
    public array $rounds = [];

    /** @var list<array<string, mixed>> */
    public array $writes = [];

    public array $result = ['ok' => true, 'failed' => []];

    public ?RuntimeException $roundError = null;

    public array $indexes = [];

    public ?array $saved = null;

    public function exclusive(Closure $fn): mixed
    {
        return $fn();
    }

    protected function round(array $codes, string $trigger): array
    {
        $this->rounds[] = [$codes, $trigger];
        if ($this->roundError) {
            throw $this->roundError;
        }

        return $this->result;
    }

    protected function markInterrupted(Carbon $now): void {}

    protected function loadSchedule(): ?array
    {
        return $this->saved;
    }

    protected function saveSchedule(array $state): void
    {
        $this->writes[] = $state;
    }

    protected function automaticIndexes(): array
    {
        return $this->indexes;
    }

    protected function isSeedPending(): bool
    {
        return false;
    }
}

class CalculationSchedulerTest extends TestCase
{
    private function scheduler(?array $saved = null): SchedulerDouble
    {
        $s = new SchedulerDouble(app(JobsService::class), app(AuditService::class));
        $s->saved = $saved;
        $s->indexes = array_map(static fn ($code) => ['code' => $code, 'coveredThrough' => Carbon::parse('2026-10-01')], ['IPCA', 'CDI_DIARIO', 'SELIC_DIARIA']);

        return $s;
    }

    public function test_retoma_horarios_perdidos_no_mesmo_dia_com_fuso_de_brasilia(): void
    {
        $s = $this->scheduler();
        $s->tick(Carbon::parse('2026-10-29T13:00:00Z'));
        $this->assertSame([[['IPCA', 'CDI_DIARIO', 'SELIC_DIARIA'], 'SCHEDULE']], $s->rounds);
        $this->assertSame('2026-10-29', $s->writes[0]['day']);
        $this->assertSame(['06:00', '09:30'], $s->writes[0]['slots']);
    }

    public function test_nao_repete_horarios_concluidos(): void
    {
        $s = $this->scheduler(['day' => '2026-10-29', 'slots' => ['06:00', '09:30']]);
        $s->tick(Carbon::parse('2026-10-29T13:00:00Z'));
        $this->assertSame([], $s->rounds);
    }

    public function test_repete_series_com_falha_usando_estado_persistido(): void
    {
        $now = Carbon::parse('2026-10-29T14:00:00Z');
        $s = $this->scheduler(['day' => '2026-10-29', 'slots' => ['06:00', '09:30'], 'failed' => ['IPCA'], 'retryCount' => 0, 'retryAt' => ((int) $now->getTimestampMs()) - 1]);
        $s->tick($now);
        $this->assertSame([[['IPCA'], 'SCHEDULE']], $s->rounds);
        $this->assertSame([], $s->writes[0]['failed']);
        $this->assertSame(1, $s->writes[0]['retryCount']);
    }

    public function test_nao_marca_horario_se_a_rodada_foi_interrompida(): void
    {
        $s = $this->scheduler();
        $s->roundError = new RuntimeException('Worker interrompido');
        try {
            $s->tick(Carbon::parse('2026-10-29T13:00:00Z'));
            $this->fail('deveria repassar a interrupção');
        } catch (RuntimeException $e) {
            $this->assertSame('Worker interrompido', $e->getMessage());
        }
        $this->assertSame([], $s->writes);
    }

    public function test_prioriza_carga_inicial_e_aguarda_dez_minutos_apos_falha(): void
    {
        $now = Carbon::parse('2026-10-29T13:00:00Z');
        $s = $this->scheduler();
        $s->indexes = [['code' => 'SELIC_DIARIA', 'coveredThrough' => null]];
        $s->result = ['ok' => false, 'failed' => ['SELIC_DIARIA']];
        $s->tick($now);
        $this->assertSame([[['SELIC_DIARIA'], 'BACKFILL']], $s->rounds);
        $this->assertSame((int) $now->getTimestampMs() + 600000, ((array) $s->writes[0]['backfillRetry'])['SELIC_DIARIA']);
    }
}
