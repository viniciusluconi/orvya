<?php

namespace Tests\Feature;

use App\Modules\Efi\EfiAccountService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Devolução feita dias depois do Pix: a API filtra pela data do Pix, então o histórico é relido uma vez por dia. */
class EfiExtratoDevolucaoTest extends TestCase
{
    use EfiExtratoCenario;

    protected function setUp(): void
    {
        parent::setUp();
        $this->fakePix();
    }

    private function sync(array $t): void
    {
        app(EfiAccountService::class)->sync(self::account($t['account']->id));
    }

    private function returned(int $secondsAgo): array
    {
        return [['id' => 'D9', 'rtrId' => 'R9', 'valor' => '300.00', 'status' => 'DEVOLVIDO', 'horario' => ['liquidacao' => gmdate('c', time() - $secondsAgo)]]];
    }

    public function test_devolucao_tardia_entra_na_primeira_sincronizacao_do_dia_seguinte(): void
    {
        $t = $this->officeWithCertificate();
        $this->pix['recebidos'] = [self::received('E9', '300.00', 6 * 86400)];
        $this->sync($t);
        self::assertSame(['in' => '300.00', 'out' => '0.00', 'net' => '300.00'], $t['client']->get("{$t['base']}/statement")->json('totals'));

        $this->pix['recebidos'][0]['devolucoes'] = $this->returned(60);
        self::account($t['account']->id)->update(['statementSyncedAt' => Carbon::now()->subDay()]);
        $this->sync($t);
        self::assertSame(['in' => '300.00', 'out' => '300.00', 'net' => '0.00'], $t['client']->get("{$t['base']}/statement")->json('totals'));
    }

    public function test_atualizar_a_mao_ja_traz_a_devolucao(): void
    {
        $t = $this->officeWithCertificate();
        // O prazo de devolução do Pix é de 90 dias: o último dia também entra.
        $this->pix['recebidos'] = [self::received('E9', '300.00', 90 * 86400)];
        $this->sync($t);
        $this->pix['recebidos'][0]['devolucoes'] = $this->returned(60);
        $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);
        self::assertSame('300.00', $t['client']->get("{$t['base']}/statement")->json('totals.out'));
    }

    public function test_as_demais_sincronizacoes_do_dia_continuam_curtas(): void
    {
        $t = $this->officeWithCertificate();
        $this->sync($t);
        $this->pixCalls = [];
        $this->sync($t);
        self::assertCount(2, $this->pixCalls);
        self::assertGreaterThanOrEqual(strtotime('-2 days -1 hour'), strtotime($this->pixCalls[0]['inicio']));
    }

    public function test_conta_parada_ha_mais_tempo_retoma_de_onde_parou(): void
    {
        $t = $this->officeWithCertificate();
        self::account($t['account']->id)->update(['statementSyncedAt' => Carbon::now()->subDays(120)]);
        $this->pix['recebidos'] = [self::received('E9', '300.00', 110 * 86400)];
        $this->sync($t);
        self::assertSame('300.00', $t['client']->get("{$t['base']}/statement?from=".gmdate('Y-m-d', time() - 130 * 86400))->json('totals.in'));
    }
}
