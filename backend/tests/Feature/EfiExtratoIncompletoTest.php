<?php

namespace Tests\Feature;

use App\Models\FinancialAccount;
use App\Models\ProviderStatementLine;
use App\Modules\Efi\EfiAccountService;
use App\Modules\Efi\EfiGateway;
use App\Modules\Efi\EfiStatus;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;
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

    public function test_permissao_ativada_traz_o_historico_mesmo_quando_a_rotina_passa_antes_do_teste(): void
    {
        foreach (['rotina', 'testar'] as $first) {
            $t = $this->officeWithCertificate();
            $svc = app(EfiAccountService::class);
            $this->pix['denied'] = ['/v2/gn/pix/enviados'];
            $this->pix['enviados'] = [['endToEndId' => "S$first", 'valor' => '40.00', 'status' => 'REALIZADO', 'horario' => ['liquidacao' => gmdate('c', time() - 20 * 86400)]]];
            $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);

            // Permissão ativada: a rotina, sem pedido de histórico, é quem chega primeiro.
            $this->pix['denied'] = [];
            if ($first === 'testar') {
                $t['client']->post("{$t['base']}/certificate/test")->assertStatus(200);
            }
            $svc->sync(self::account($t['account']->id));
            $st = $t['client']->get("{$t['base']}/statement");
            self::assertSame('40.00', $st->json('totals.out'), $first);
            self::assertSame([], $st->json('warnings'));

            // Uma vez trazido, a rotina volta a ser curta.
            $this->pixCalls = [];
            $svc->sync(self::account($t['account']->id));
            self::assertCount(2, $this->pixCalls);
        }
    }

    public function test_historico_da_permissao_ativada_que_falha_continua_avisado(): void
    {
        $t = $this->officeWithCertificate();
        $this->pix['denied'] = ['/v2/gn/pix/enviados'];
        $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);
        $this->pix['denied'] = [];
        $this->falhaAntiga = ['status' => 429, 'antes' => time() - 10 * 86400];
        app(EfiAccountService::class)->sync(self::account($t['account']->id));
        $warnings = $t['client']->get("{$t['base']}/statement")->json('warnings');
        self::assertCount(1, $warnings);
        self::assertStringContainsString('ainda não foram conferidos por completo', $warnings[0]);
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
        // Período encerrado antes da última sincronização e dentro do histórico lido está completo.
        self::assertSame([], $t['client']->get("{$t['base']}/statement?from=2026-11-01&to=2026-11-13")->json('warnings'));
    }

    public function test_periodo_anterior_ao_historico_lido_avisa_na_tela_e_na_planilha(): void
    {
        $t = $this->officeWithCertificate();
        $this->pix['recebidos'] = [self::received('V1', '500.00', 150 * 86400), self::received('N1', '10.00', 60)];
        $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);
        $day = static fn (int $ago) => EfiGateway::addDays(EfiStatus::todaySP(), -$ago);
        $begin = implode('/', array_reverse(explode('-', $day(91))));
        foreach (['from='.$day(200), 'from='.$day(200).'&to='.$day(120), 'from='.$day(92)] as $period) {
            $warnings = $t['client']->get("{$t['base']}/statement?$period")->assertStatus(200)->json('warnings');
            self::assertCount(1, $warnings, $period);
            self::assertStringContainsString("anteriores a $begin", $warnings[0]);
        }
        self::assertStringContainsString("anteriores a $begin", $t['client']->get("{$t['base']}/statement/export?from=".$day(200))->getContent());
        self::assertSame([], $t['client']->get("{$t['base']}/statement?from=".$day(91))->json('warnings'));

        // Com o passar dos dias o começo não anda: o que já foi trazido continua valendo.
        $key = "efi:statement:history:{$t['account']->id}";
        Redis::connection()->set($key, json_encode(['since' => $day(110)] + json_decode((string) Redis::connection()->get($key), true)));
        $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);
        self::assertSame([], $t['client']->get("{$t['base']}/statement?from=".$day(110))->json('warnings'));
        self::assertCount(1, $t['client']->get("{$t['base']}/statement?from=".$day(111))->json('warnings'));
    }

    public function test_conta_sincronizada_antes_da_marca_usa_o_pix_mais_antigo_gravado(): void
    {
        $t = $this->officeWithCertificate();
        $this->pix['recebidos'] = [self::received('N1', '10.00', 80 * 86400)];
        $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);
        Redis::connection()->del("efi:statement:history:{$t['account']->id}");
        ProviderStatementLine::admin()->where('accountId', $t['account']->id)->update(['occurredAt' => Carbon::now()->subDays(150)]);
        $day = static fn (int $ago) => EfiGateway::addDays(EfiStatus::todaySP(), -$ago);
        self::assertSame([], $t['client']->get("{$t['base']}/statement?from=".$day(148))->json('warnings'));
        self::assertCount(1, $t['client']->get("{$t['base']}/statement?from=".$day(200))->json('warnings'));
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
