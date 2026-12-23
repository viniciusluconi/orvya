<?php

namespace Tests\Feature;

use App\Modules\Efi\EfiAccountService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** O movimento recente entra primeiro; a releitura do histórico continua depois, sem derrubar o que já entrou. */
class EfiExtratoHistoricoTest extends TestCase
{
    use EfiExtratoCenario;

    protected function setUp(): void
    {
        parent::setUp();
        $this->fakePix();
    }

    private function sync(array $t): array
    {
        return app(EfiAccountService::class)->sync(self::account($t['account']->id));
    }

    private function syncedDaysAgo(array $t, int $days): void
    {
        self::account($t['account']->id)->update(['statementSyncedAt' => Carbon::now()->subDays($days)]);
    }

    private static function daysAgo(int $days): string
    {
        return gmdate('Y-m-d', time() - $days * 86400);
    }

    public function test_falha_em_janela_antiga_nao_segura_o_pix_de_hoje(): void
    {
        foreach ([429, 422] as $status) {
            $t = $this->officeWithCertificate();
            $this->syncedDaysAgo($t, 1);
            $this->pix['recebidos'] = [self::received("H$status", '300.00', 60), self::received("A$status", '70.00', 70 * 86400)];
            $this->falhaAntiga = ['status' => $status, 'antes' => time() - 60 * 86400];
            $this->sync($t);
            $st = $t['client']->get("{$t['base']}/statement")->assertStatus(200);
            self::assertSame('300.00', $st->json('totals.in'));
            self::assertGreaterThan(Carbon::now()->subMinute(), self::account($t['account']->id)->statementSyncedAt);
            self::assertCount(1, $st->json('warnings'));
            self::assertStringContainsString('ainda não foram conferidos por completo', $st->json('warnings.0'));

            // A rotina seguinte continua de onde parou, sem reler o que já veio.
            $this->pixCalls = [];
            $this->sync($t);
            self::assertCount(3, $this->pixCalls);

            $this->falhaAntiga = null;
            $this->sync($t);
            $st = $t['client']->get("{$t['base']}/statement?from=".self::daysAgo(80));
            self::assertSame('370.00', $st->json('totals.in'));
            self::assertSame([], $st->json('warnings'));
            $this->pixCalls = [];
            $this->sync($t);
            self::assertCount(2, $this->pixCalls);
        }
    }

    public function test_primeira_sincronizacao_interrompida_mostra_o_que_ja_veio(): void
    {
        $t = $this->officeWithCertificate();
        $this->pix['recebidos'] = [self::received('H1', '300.00', 60), self::received('A1', '70.00', 70 * 86400)];
        $this->falhaAntiga = ['status' => 429, 'antes' => time() - 30 * 86400];
        $warnings = $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200)->json('statementWarnings');
        self::assertCount(1, $warnings);
        self::assertStringContainsString('ainda não foram conferidos por completo', $warnings[0]);
        self::assertSame('300.00', $t['client']->get("{$t['base']}/statement")->json('totals.in'));

        $this->falhaAntiga = null;
        $this->sync($t);
        self::assertSame('370.00', $t['client']->get("{$t['base']}/statement?from=".self::daysAgo(80))->json('totals.in'));
    }

    public function test_conta_parada_que_falha_no_meio_nao_esquece_o_trecho_que_faltou(): void
    {
        $t = $this->officeWithCertificate();
        $this->syncedDaysAgo($t, 120);
        $this->pix['recebidos'] = [self::received('H1', '300.00', 60), self::received('A1', '70.00', 110 * 86400)];
        $this->falhaAntiga = ['status' => 429, 'antes' => time() - 30 * 86400];
        $this->sync($t);
        self::assertStringContainsString('ainda não foram conferidos por completo', $t['client']->get("{$t['base']}/statement")->json('warnings.0'));

        $this->falhaAntiga = null;
        $this->sync($t);
        self::assertSame('370.00', $t['client']->get("{$t['base']}/statement?from=".self::daysAgo(119))->json('totals.in'));
    }
}
