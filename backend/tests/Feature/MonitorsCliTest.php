<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Shared\Validators;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Matter;
use App\Models\Movement;
use App\Models\ProcessMonitoring;
use App\Models\Tenant;
use App\Modules\Matters\AutomaticMovements;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Artisan;
use Tests\TestCase;

/**
 * Comandos de recuperação do monitoramento (cli.ts do original): `php artisan orvya:cli monitoring:round` e
 * `monitoring:recover-alerts`. Sem `--apply` só simulam; com `--apply` agendam e recuperam, e repetir não duplica.
 */
class MonitorsCliTest extends TestCase
{
    private static function cnj(): string
    {
        $n = (string) random_int(1000000, 9999999);

        return $n.Validators::cnjCheckDigits($n, '2026', '8', '26', '0001').'20268260001';
    }

    /** @return array{0: int, 1: string} */
    private function cli(string $command, array $args = [], bool $apply = false): array
    {
        $code = Artisan::call('orvya:cli', ['cmd' => $command, 'args' => $args] + ($apply ? ['--apply' => true] : []));

        return [$code, trim(Artisan::output())];
    }

    private static function saida(string $output): array
    {
        return json_decode(substr($output, strpos($output, '{')), true);
    }

    public function test_monitoring_round_simula_sem_gravar_e_aplica_sem_duplicar(): void
    {
        $owner = $this->createTenantWithOwner();
        Tenant::admin()->where('id', $owner['tenant']->id)->update(['customLimits' => json_encode(['monitoredLawsuits' => ['value' => 10]])]);
        $matter = Matter::admin()->create(['tenantId' => $owner['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Rodada', 'cnjNumber' => self::cnj(), 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        $owner['client']->post("/matters/{$matter->id}/monitor")->assertOk();
        $monitoring = ProcessMonitoring::admin()->where('tenantId', $owner['tenant']->id)->firstOrFail();
        // Coleta já feita e próxima tentativa no futuro: candidato a uma rodada antecipada.
        $later = Carbon::now()->addHours(6)->startOfSecond();
        ProcessMonitoring::admin()->where('id', $monitoring->id)->update(['signalAt' => null, 'lastCompleteAt' => Carbon::now()->subHour(), 'nextAttemptAt' => $later]);
        $before = ProcessMonitoring::admin()->findOrFail($monitoring->id)->getAttributes();

        [$code, $out] = $this->cli('monitoring:round', [$owner['tenant']->id]);
        $this->assertSame(0, $code, $out);
        $this->assertStringStartsWith('Simulação (use --apply): ', $out);
        $this->assertSame(['offices' => 1, 'candidates' => 1, 'scheduled' => 0, 'queued' => 0], array_intersect_key(self::saida($out), array_flip(['offices', 'candidates', 'scheduled', 'queued'])));
        $this->assertSame($before, ProcessMonitoring::admin()->findOrFail($monitoring->id)->getAttributes(), 'A simulação não pode gravar.');
        $this->assertSame(0, AuditLog::admin()->where('action', 'monitoring.round.request')->where('entityId', $owner['tenant']->id)->count());

        [$code, $out] = $this->cli('monitoring:round', [$owner['tenant']->id], true);
        $this->assertSame(0, $code, $out);
        $this->assertStringStartsWith('Rodada solicitada: ', $out);
        $applied = self::saida($out);
        $this->assertSame([1, 1, 0], [$applied['candidates'], $applied['scheduled'], $applied['alreadyPending']]);
        $saved = ProcessMonitoring::admin()->findOrFail($monitoring->id);
        $this->assertNotNull($saved->signalAt);
        $this->assertTrue($saved->nextAttemptAt->lte(Carbon::now()));
        $this->assertSame($before['generation'], $saved->getAttributes()['generation'], 'A rodada não muda a geração.');
        $this->assertSame(1, AuditLog::admin()->where('action', 'monitoring.round.request')->where('entityId', $owner['tenant']->id)->count());

        // Repetir antes da coleta não agenda de novo: o monitoramento já está pendente.
        [, $out] = $this->cli('monitoring:round', [$owner['tenant']->id], true);
        $again = self::saida($out);
        $this->assertSame([0, 0, 1], [$again['candidates'], $again['scheduled'], $again['alreadyPending']]);
        $this->assertEquals($saved->signalAt, ProcessMonitoring::admin()->findOrFail($monitoring->id)->signalAt);

        [$code, $out] = $this->cli('monitoring:round', ['a', 'b']);
        $this->assertSame(1, $code);
        $this->assertStringContainsString('Uso: monitoring:round', $out);
    }

    public function test_recover_alerts_simula_sem_avisar_e_aplica_uma_vez(): void
    {
        $owner = $this->createTenantWithOwner();
        $tenantId = $owner['tenant']->id;
        $matter = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Andamentos sem aviso', 'cnjNumber' => self::cnj(), 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        $closed = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Encerrado', 'status' => 'CLOSED', 'cnjNumber' => self::cnj(), 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        $persist = static fn (string $matterId, array $rows) => Ctx::runAsTenant($tenantId, static fn () => Db::tx(static fn () => AutomaticMovements::persistCourtMovements($tenantId, $matterId, $rows)));
        $fresh = $persist($matter->id, [['text' => 'Juntada de petição', 'occurredAt' => '2026-11-02T12:00:00.000Z'], ['text' => 'Conclusos para decisão', 'occurredAt' => '2026-11-03T12:00:00.000Z']]);
        $old = $persist($matter->id, [['text' => 'Distribuição antiga', 'occurredAt' => '2020-01-02T12:00:00.000Z']]);
        $archived = $persist($closed->id, [['text' => 'Andamento de encerrado', 'occurredAt' => '2026-11-02T12:00:00.000Z']]);
        // Janela de gravação única desta execução, no passado: nenhum outro teste grava andamentos nela.
        $window = Carbon::create(1990 + random_int(0, 9), random_int(1, 12), random_int(1, 28), random_int(0, 23), random_int(0, 58), 0, 'UTC');
        Movement::admin()->whereIn('id', array_column([...$fresh, ...$old, ...$archived], 'id'))->update(['createdAt' => $window->copy()->addSeconds(30)]);
        $args = [$window->toIso8601ZuluString(), $window->copy()->addMinute()->toIso8601ZuluString(), '2026-11-01T00:00:00Z'];
        $alerts = static fn () => Alert::admin()->where('tenantId', $tenantId)->where('category', 'MOVEMENT')->get();

        [$code, $out] = $this->cli('monitoring:recover-alerts', $args);
        $this->assertSame(0, $code, $out);
        $this->assertStringStartsWith('Simulação (use --apply): ', $out);
        // Três andamentos ocorridos desde a data (o de 2020 fica fora); o processo encerrado não recebe aviso.
        $this->assertSame(['movements' => 3, 'matters' => 1, 'alerts' => 0], self::saida($out));
        $this->assertCount(0, $alerts());

        [$code, $out] = $this->cli('monitoring:recover-alerts', $args, true);
        $this->assertSame(0, $code, $out);
        $this->assertStringStartsWith('Alertas recuperados: ', $out);
        $this->assertSame(['movements' => 3, 'matters' => 1, 'alerts' => 1], self::saida($out));
        $created = $alerts();
        $this->assertCount(1, $created);
        $this->assertSame($owner['user']->id, $created[0]->userId);
        $this->assertSame('2 novos andamentos recebidos', $created[0]->title);
        $this->assertStringContainsString("/app/matters/{$matter->id}", $created[0]->link);

        // Repetir não duplica o aviso.
        [, $out] = $this->cli('monitoring:recover-alerts', $args, true);
        $this->assertSame(0, self::saida($out)['alerts']);
        $this->assertCount(1, $alerts());

        [$code, $out] = $this->cli('monitoring:recover-alerts', ['ontem']);
        $this->assertSame(1, $code);
        $this->assertStringContainsString('Uso: monitoring:recover-alerts', $out);
    }
}
