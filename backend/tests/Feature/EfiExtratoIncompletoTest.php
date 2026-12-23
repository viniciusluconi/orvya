<?php

namespace Tests\Feature;

use App\Models\FinancialAccount;
use App\Modules\Efi\EfiAccountService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** O extrato diz o que ficou de fora: consulta recusada pela Efí, Pix nunca sincronizado ou parado. */
class EfiExtratoIncompletoTest extends TestCase
{
    use EfiExtratoCenario;

    protected function setUp(): void
    {
        parent::setUp();
        $this->fakePix();
    }

    public function test_escopo_recusado_nao_derruba_o_que_foi_autorizado(): void
    {
        $t = $this->officeWithCertificate();
        $this->pix['denied'] = ['/v2/gn/pix/enviados'];
        $this->pix['recebidos'] = [self::received('E8', '300.00', 3600)];
        $sync = $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);
        self::assertIsString($sync->json('statementSyncedAt'));
        self::assertStringContainsString('Pix enviados', implode(' ', $sync->json('statementWarnings')));

        $st = $t['client']->get("{$t['base']}/statement")->assertStatus(200);
        self::assertSame('300.00', $st->json('totals.in'));
        self::assertCount(1, $st->json('warnings'));
        self::assertStringContainsString('Pix enviados', $st->json('warnings.0'));
        self::assertStringNotContainsString('Pix recebidos', $st->json('warnings.0'));
        // A escrita recusada é pedida uma vez por sincronização, não em cada janela.
        self::assertCount(1, array_filter($this->pixCalls, static fn ($c) => $c['path'] === '/v2/gn/pix/enviados'));

        $csv = $t['client']->get("{$t['base']}/statement/export")->getContent();
        self::assertMatchesRegularExpression('/\r\n;;Aviso;.*Pix enviados/u', $csv);
    }

    public function test_permissao_ativada_na_efi_volta_a_trazer_o_historico(): void
    {
        $t = $this->officeWithCertificate();
        $this->pix['denied'] = ['/v2/gn/pix/enviados'];
        $this->pix['enviados'] = [['endToEndId' => 'S1', 'valor' => '40.00', 'status' => 'REALIZADO', 'horario' => ['liquidacao' => gmdate('c', time() - 20 * 86400)]]];
        $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);

        $this->pix['denied'] = [];
        self::assertSame([], $t['client']->post("{$t['base']}/certificate/test")->assertStatus(200)->json('statementWarnings'));
        app(EfiAccountService::class)->syncById($t['tenant']->id, $t['account']->id);
        self::assertSame('40.00', $t['client']->get("{$t['base']}/statement")->json('totals.out'));
    }

    public function test_tudo_recusado_devolve_o_erro_e_nao_marca_como_sincronizado(): void
    {
        $t = $this->officeWithCertificate();
        $this->pix['denied'] = ['/v2/gn/pix/enviados', '/v2/pix'];
        self::assertSame('EFI_PIX_SCOPE', $t['client']->post("{$t['base']}/statement/sync")->assertStatus(403)->json('error.code'));
        self::assertNull(self::account($t['account']->id)->statementSyncedAt);
        $warnings = $t['client']->get("{$t['base']}/certificate")->json('statementWarnings');
        self::assertCount(1, $warnings);
        self::assertStringContainsString('Pix recebidos e Pix enviados', $warnings[0]);
    }

    public function test_pix_nunca_sincronizado_ou_parado_avisa_na_tela_e_na_planilha(): void
    {
        $t = $this->officeWithCertificate();
        self::assertStringContainsString('ainda não foi sincronizado', $t['client']->get("{$t['base']}/statement")->json('warnings.0'));

        FinancialAccount::admin()->where('id', $t['account']->id)->update(['statementSyncedAt' => Carbon::parse('2026-11-14T15:30:00Z')]);
        $st = $t['client']->get("{$t['base']}/statement")->json('warnings');
        self::assertCount(1, $st);
        self::assertStringContainsString('14/11/2026 às 12:30', $st[0]);
        self::assertStringContainsString('14/11/2026 às 12:30', $t['client']->get("{$t['base']}/statement/export")->getContent());
        self::assertStringContainsString('14/11/2026 às 12:30', implode(' ', $t['client']->get("{$t['base']}/certificate")->json('statementWarnings')));
        // Período encerrado antes da última sincronização está completo.
        self::assertSame([], $t['client']->get("{$t['base']}/statement?from=2026-11-01&to=2026-11-13")->json('warnings'));
    }

    public function test_extrato_em_dia_nao_avisa(): void
    {
        $t = $this->officeWithCertificate();
        $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);
        self::assertSame([], $t['client']->get("{$t['base']}/statement")->json('warnings'));
        self::assertStringNotContainsString('Aviso', $t['client']->get("{$t['base']}/statement/export")->getContent());
        $simulated = $this->office('SIMULATED');
        self::assertSame([], $simulated['client']->get("{$simulated['base']}/statement")->json('warnings'));
    }

    public function test_todas_as_paginas_entram_mesmo_com_paginas_menores_que_o_pedido(): void
    {
        $t = $this->officeWithCertificate();
        $this->porPagina = 2;
        $this->pix['recebidos'] = array_map(static fn (int $i) => self::received("P$i", '10.00', 3600 + $i), range(1, 5));
        $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);
        self::assertSame('50.00', $t['client']->get("{$t['base']}/statement")->json('totals.in'));
    }
}
