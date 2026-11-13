<?php

namespace Tests\Feature;

use App\Models\PlatformMetricSnapshot;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Modules\Subscription\BillingUtil;
use App\Modules\Subscription\MetricsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/**
 * `GET /superadmin/dashboard` (superadmin.overview do original): `mrrSeries` com doze meses, o MRR de cada mês vindo
 * do último snapshot do mês. Os valores do banco de testes são compartilhados: o teste confere a diferença que as
 * assinaturas dele produzem e um mês passado com snapshots próprios, devolvidos ao estado de antes no fim.
 */
class SuperadminDashboardTest extends TestCase
{
    use PlanosFixtures;

    /** @var array<string, array<string, mixed>|null> */
    private array $savedSnapshots = [];

    protected function tearDown(): void
    {
        foreach ($this->savedSnapshots as $date => $row) {
            PlatformMetricSnapshot::admin()->where('date', $date)->delete();
            if ($row !== null) {
                PlatformMetricSnapshot::admin()->insert($row);
            }
        }
        Redis::connection()->del('sa:dashboard');
        app(MetricsService::class)->snapshot();
        parent::tearDown();
    }

    /** @param array<string, mixed> $values */
    private function subscription(array $values): void
    {
        $t = $this->escritorio('PROFISSIONAL');
        Tenant::admin()->where('id', $t['tenant']->id)->update(['status' => $values['tenantStatus'] ?? 'ACTIVE']);
        unset($values['tenantStatus']);
        Subscription::admin()->where('tenantId', $t['tenant']->id)->update($values + ['isComplimentary' => false, 'contractedPrice' => null]);
    }

    /** Snapshot próprio num dia passado; o que havia no dia volta no tearDown. */
    private function snapshot(string $date, string $mrr): void
    {
        $existing = PlatformMetricSnapshot::admin()->where('date', $date)->first();
        $this->savedSnapshots[$date] ??= $existing ? array_map(static fn ($v) => is_array($v) ? json_encode($v) : $v, $existing->getAttributes()) : null;
        PlatformMetricSnapshot::admin()->where('date', $date)->delete();
        PlatformMetricSnapshot::admin()->create(['date' => BillingUtil::dateOf($date), 'mrr' => $mrr, 'payingTenants' => 1, 'trialTenants' => 0, 'pastDueTenants' => 0, 'suspendedTenants' => 0, 'canceledInDay' => 0, 'newTenants' => 0, 'newMrr' => '0', 'expansionMrr' => '0', 'contractionMrr' => '0', 'churnedMrr' => '0', 'receivedValue' => '0', 'overdueValue' => '0', 'byPlan' => new \stdClass]);
    }

    public function test_serie_de_mrr_com_assinaturas_de_valores_conhecidos(): void
    {
        $metrics = app(MetricsService::class);
        $before = (float) $metrics->snapshot()->mrr;

        $this->subscription(['status' => 'ACTIVE', 'cycle' => 'MONTHLY', 'customPrice' => '123.45']);
        $this->subscription(['status' => 'ACTIVE', 'cycle' => 'YEARLY', 'customPrice' => '1234.80']); // 102,90 por mês
        $this->subscription(['status' => 'PAST_DUE', 'cycle' => 'MONTHLY', 'customPrice' => '50.00', 'tenantStatus' => 'PAST_DUE']);
        // Fora do MRR: cortesia, cancelada e escritório excluído.
        $this->subscription(['status' => 'ACTIVE', 'cycle' => 'MONTHLY', 'customPrice' => '999.00', 'isComplimentary' => true]);
        $this->subscription(['status' => 'CANCELED', 'cycle' => 'MONTHLY', 'customPrice' => '888.00', 'tenantStatus' => 'CANCELED']);
        $deleted = $this->escritorio('PROFISSIONAL');
        Subscription::admin()->where('tenantId', $deleted['tenant']->id)->update(['status' => 'ACTIVE', 'cycle' => 'MONTHLY', 'customPrice' => '777.00', 'isComplimentary' => false]);
        Tenant::admin()->where('id', $deleted['tenant']->id)->update(['deletedAt' => Carbon::now()]);

        $expected = round($before + 123.45 + 102.90 + 50.00, 2);
        $this->assertEqualsWithDelta($expected, (float) $metrics->snapshot()->mrr, 0.001);

        // Mês passado com dois snapshots: vale o último do mês.
        $ym = substr(BillingUtil::todaySP(), 0, 7);
        $past = Carbon::parse("$ym-15T12:00:00Z")->subMonthsNoOverflow(2);
        $pastYm = $past->format('Y-m');
        $this->snapshot("$pastYm-05", '111.11');
        $this->snapshot("$pastYm-20", '222.22');

        $sa = $this->createSuperAdmin();
        Redis::connection()->del('sa:dashboard');
        $dashboard = $sa['client']->get('/superadmin/dashboard');
        $dashboard->assertOk();
        $series = $dashboard->json('mrrSeries');
        $this->assertCount(12, $series);
        $months = array_column($series, 'month');
        $this->assertSame($ym, end($months));
        $expectedMonths = [];
        for ($i = 11; $i >= 0; $i--) {
            $expectedMonths[] = Carbon::parse("$ym-15T12:00:00Z")->subMonthsNoOverflow($i)->format('Y-m');
        }
        $this->assertSame($expectedMonths, $months);
        $this->assertSame(['month', 'mrr'], array_keys($series[0]));
        $byMonth = array_column($series, 'mrr', 'month');
        $this->assertEqualsWithDelta($expected, (float) $byMonth[$ym], 0.001);
        $this->assertEqualsWithDelta(222.22, (float) $byMonth[$pastYm], 0.001);
        // Os demais meses seguem o último snapshot gravado no mês, ou zero sem snapshot.
        foreach ($byMonth as $month => $mrr) {
            if ($month === $ym || $month === $pastYm) {
                continue;
            }
            $last = PlatformMetricSnapshot::admin()->where('date', '>=', "$month-01")->where('date', '<', Carbon::parse("$month-01")->addMonthNoOverflow()->format('Y-m-d'))->orderByDesc('date')->first();
            $this->assertEqualsWithDelta($last ? (float) $last->mrr : 0.0, (float) $mrr, 0.001, $month);
        }
        $this->assertEqualsWithDelta($expected, (float) $dashboard->json('kpis.mrr'), 0.001);

        // Resposta em cache por 30 s: um snapshot novo só aparece depois de expirar.
        $this->subscription(['status' => 'ACTIVE', 'cycle' => 'MONTHLY', 'customPrice' => '10.00']);
        $metrics->snapshot();
        $this->assertEqualsWithDelta($expected, (float) array_column($sa['client']->get('/superadmin/dashboard')->json('mrrSeries'), 'mrr', 'month')[$ym], 0.001);
        Redis::connection()->del('sa:dashboard');
        $this->assertEqualsWithDelta($expected + 10.00, (float) array_column($sa['client']->get('/superadmin/dashboard')->json('mrrSeries'), 'mrr', 'month')[$ym], 0.001);
    }
}
