<?php

namespace Tests\Unit;

use App\Core\Shared\Calc\Engine\Dec;
use App\Modules\Calculations\Connectors\B3;
use App\Modules\Calculations\Connectors\BcbSgs;
use App\Modules\Calculations\Connectors\BcbSite;
use App\Modules\Calculations\Connectors\IbgeSidra;
use App\Modules\Calculations\Connectors\Ipeadata;
use App\Modules\Calculations\Connectors\SourceHttp;
use App\Modules\Calculations\Connectors\SourceRejected;
use App\Modules\Calculations\Connectors\SourceUnavailable;
use App\Modules\Calculations\Derive;
use App\Modules\Calculations\LruCache;
use App\Modules\Calculations\Outbound;
use App\Modules\Calculations\CalculationRuntime;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;
use JsonException;
use RuntimeException;
use Tests\TestCase;

/** Porte de apps/api/test/calculation-sources.test.ts, mais a rede dos conectores com Http::fake. Trechos reais das respostas de 19/10/2026. */
class CalculationSourcesTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        SourceHttp::$hostDownUntil = [];
        Sleep::fake();
    }

    protected function tearDown(): void
    {
        Sleep::fake(false);
        parent::tearDown();
    }

    public function test_selic_apurada_vira_percentual_diario_e_o_dia_sem_apuracao_fica_fora(): void
    {
        $body = json_encode(['totalItems' => 3, 'registros' => [
            ['dataCotacao' => '19/10/2026', 'fatorDiario' => 0.0, 'qtdOperacoes' => 0],
            ['dataCotacao' => '16/10/2026', 'fatorDiario' => 1.00050788, 'qtdOperacoes' => 748],
            ['dataCotacao' => '02/01/2001', 'fatorDiario' => 1.000584, 'qtdOperacoes' => 500],
        ]]);
        $parsed = BcbSite::parseSelicApurada($body);
        $this->assertSame(3, $parsed['total']);
        $this->assertSame([['date' => '2026-10-16', 'value' => '0.050788'], ['date' => '2001-01-02', 'value' => '0.0584']], $parsed['rows']);
        // Período sem dados: `registros` nulo
        $this->assertSame([], BcbSite::parseSelicApurada('{"totalItems":0,"registros":null}')['rows']);
    }

    public function test_copom_data_da_sgs_432_e_metas_mantidas_fora(): void
    {
        $meeting = static fn (string $reuniao, string $vigencia, int|float|null $meta) => ['DataReuniaoCopom' => $reuniao.'T03:00:00Z', 'DataInicioVigencia' => $vigencia.'T03:00:00Z', 'MetaSelic' => $meta];
        $body = json_encode(['conteudo' => [
            $meeting('2026-09-16', '2026-09-17', 13.75),
            $meeting('2026-07-29', '2026-07-30', 14.25),
            $meeting('2025-07-30', '2025-07-31', 15),
            $meeting('2025-06-18', '2025-06-20', 15), // Corpus Christi: a SGS grava 19/06
            $meeting('2025-05-07', '2025-05-08', 14.75),
            $meeting('2026-11-04', '2026-11-05', null), // reunião futura, sem meta
        ]]);
        $this->assertSame([
            ['date' => '2025-05-08', 'value' => '14.75'],
            ['date' => '2025-06-19', 'value' => '15'],
            ['date' => '2026-07-30', 'value' => '14.25'],
            ['date' => '2026-09-17', 'value' => '13.75'],
        ], BcbSite::parseCopomHistory($body));
    }

    public function test_ipeadata_competencia_nulos_e_arredondamento(): void
    {
        $body = json_encode(['value' => [
            ['VALDATA' => '2026-08-01T00:00:00-03:00', 'VALVALOR' => -0.2251],
            ['VALDATA' => '2026-09-01T00:00:00-03:00', 'VALVALOR' => 0.5737],
            ['VALDATA' => '2026-10-01T00:00:00-03:00', 'VALVALOR' => null],
        ]]);
        $this->assertSame([['date' => '2026-08-01', 'value' => '-0.23'], ['date' => '2026-09-01', 'value' => '0.57']], Ipeadata::parseIpeadata($body, 2));
        $this->assertSame(['date' => '2026-08-01', 'value' => '-0.2251'], Ipeadata::parseIpeadata($body)[0]);
        $this->expectException(JsonException::class);
        Ipeadata::parseIpeadata('<html>Requisição inválida!</html>');
    }

    public function test_numero_json_em_texto_decimal_sem_expoente(): void
    {
        $this->assertSame('0.0000001', SourceHttp::jsonDecimalText(1e-7));
        $this->assertSame('13.649989315282562', SourceHttp::jsonDecimalText(13.649989315282562));
        $this->assertSame('15', SourceHttp::jsonDecimalText(15));
        $this->assertNull(SourceHttp::jsonDecimalText('1.5'));
        $this->assertNull(SourceHttp::jsonDecimalText(NAN));
    }

    public function test_b3_taxa_cdi_cetip_do_ultimo_dia_util(): void
    {
        $this->assertSame('0.050788', B3::cdiDailyFromAnnual('13.65'));
        $body = json_encode([
            ['description' => 'TAXA SELIC', 'rate' => '13,65', 'lastUpdate' => '16/10/2026'],
            ['description' => 'TAXA CDI CETIP', 'rate' => '13,65', 'lastUpdate' => '16/10/2026'],
        ]);
        $this->assertSame(['date' => '2026-10-16', 'value' => '0.050788'], B3::parseB3Cdi($body));
        $this->assertNull(B3::parseB3Cdi('[]'));
        $this->assertNull(B3::parseB3Cdi(json_encode([['description' => 'TAXA CDI CETIP', 'rate' => '', 'lastUpdate' => '16/10/2026']])));
    }

    public function test_sgs_e_sidra_ignoram_nao_publicados_e_recusam_formato_errado(): void
    {
        $this->assertSame([['date' => '2026-08-01', 'value' => '-0.32']], BcbSgs::parseSgs('[{"data":"01/08/2026","valor":"-0.32"},{"data":"99/99/2026","valor":"1"},{"data":"01/09/2026","valor":"..."}, 5]'));
        $this->assertSame('https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados?formato=json&dataInicial=01/01/2026&dataFinal=31/01/2026', BcbSgs::sgsUrl(433, '2026-01-01', '2026-01-31'));
        $this->assertSame(
            [['date' => '2026-01-01', 'value' => '0.1']],
            IbgeSidra::parseSidra('[{"V":"Valor","D3C":"Mes"},{"V":"0.1","D3C":"202601"},{"V":"...","D3C":"202602"}]'),
        );
        $this->assertSame('https://apisidra.ibge.gov.br/values/t/7062/n1/all/v/355/p/202001-202012/c315/7169', IbgeSidra::sidraUrl(['table' => 7062, 'variable' => 355, 'classification' => 'c315/7169'], '2020-01-01', '2020-12-31'));
        $this->expectException(RuntimeException::class);
        BcbSgs::parseSgs('{"a":1}');
    }

    public function test_derivacoes(): void
    {
        $rate = Derive::legalRatePct([Dec::of('0.05'), Dec::of('0.05')], Dec::of('0.1'));
        $this->assertSame('0.000025', $rate->toFixed());
        $this->assertSame('0', Derive::legalRatePct([Dec::of('0.05')], Dec::of('1'))->toFixed(), 'taxa negativa = 0');
        $this->assertSame('1.0025', Derive::cdiMonthlyPct([Dec::of('0.5'), Dec::of('0.5')])->toFixed());
        $this->assertSame('2026-10-18', Derive::dailyCoveredThrough('2026-10-16', '2026-10-19'));
        $this->assertSame('2026-10-16', Derive::dailyCoveredThrough('2026-10-16', '2026-10-17'));
        $this->assertSame('2026-10-14', Derive::dailyCoveredThrough('2026-10-14', '2026-10-20'));
    }

    public function test_fonte_html_tenta_de_novo_e_devolve_o_corpo_valido(): void
    {
        Http::fake(['api.bcb.gov.br/*' => Http::sequence()
            ->push('<html>Requisição inválida!</html>', 200, ['Content-Type' => 'text/html'])
            ->push('', 200)
            ->push('[{"data":"01/01/2026","valor":"0.5"}]', 200, ['Content-Type' => 'application/json'])]);
        Http::preventStrayRequests();
        $r = CalculationRuntime::withCalculationRuntime([], static fn () => SourceHttp::fetchText('https://api.bcb.gov.br/dados/serie/bcdata.sgs.189/dados?formato=json'));
        $this->assertSame(200, $r['status']);
        $this->assertSame('[{"data":"01/01/2026","valor":"0.5"}]', $r['body']);
        Sleep::assertSequence([Sleep::for(2000)->milliseconds(), Sleep::for(8000)->milliseconds()]);
        Http::assertSentCount(3);
    }

    public function test_fonte_esgotada_marca_host_fora_do_ar_e_nao_repete_tentativas(): void
    {
        Http::fake(['api.bcb.gov.br/*' => Http::response('', 503)]);
        Http::preventStrayRequests();
        $url = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.189/dados?formato=json';
        try {
            SourceHttp::fetchText($url);
            $this->fail('deveria esgotar as tentativas');
        } catch (SourceUnavailable $e) {
            $this->assertSame($url, $e->url);
        }
        Http::assertSentCount(4);
        try {
            SourceHttp::fetchText($url);
            $this->fail('deveria continuar indisponível');
        } catch (SourceUnavailable) {
        }
        Http::assertSentCount(5);
    }

    public function test_janela_diaria_reduzida_em_4xx_e_404_sem_dados(): void
    {
        $calls = [];
        Http::fake(['api.bcb.gov.br/*' => function (Request $request) use (&$calls) {
            $calls[] = $request->url();

            return count($calls) === 1 || str_contains($request->url(), 'sgs.433/')
                ? Http::response('', 400)
                : Http::response('[{"data":"01/01/2026","valor":"0.5"},{"data":"02/01/2026","valor":"0.5"}]', 200, ['Content-Type' => 'application/json']);
        }]);
        Http::preventStrayRequests();
        $out = BcbSgs::fetchSgs(12, '2026-01-01', '2026-01-02', ['daily' => true]);
        $this->assertSame('SGS:12', $out['sourceRef']);
        $this->assertCount(2, $out['rows']);
        $this->assertCount(2, $calls, 'a janela reduzida repete a consulta');
        $this->assertSame(hash('sha256', '[{"data":"01/01/2026","valor":"0.5"},{"data":"02/01/2026","valor":"0.5"}]'), $out['payloadSha256']);

        $this->expectException(SourceRejected::class);
        BcbSgs::fetchSgs(433, '2026-01-01', '2026-01-31', ['daily' => false]);
    }

    public function test_redirecionamento_e_destino_fora_da_lista_sao_recusados(): void
    {
        Http::fake(['www.b3.com.br/*' => Http::response('', 302, ['Location' => 'https://evil.example/']), 'evil.example/*' => Http::response('[]')]);
        Http::preventStrayRequests();
        try {
            SourceHttp::fetchText('https://www.b3.com.br/x');
            $this->fail('redirecionamento deveria falhar');
        } catch (SourceUnavailable) {
        }
        Http::assertNotSent(static fn (Request $r) => str_contains($r->url(), 'evil.example'));
        foreach (['http://api.bcb.gov.br/x', 'https://evil.example/x', 'https://user:pw@api.bcb.gov.br/x', 'https://api.bcb.gov.br:8443/x'] as $url) {
            try {
                Outbound::fetchFixed($url, ['accept' => '*/*', 'timeout' => 1]);
                $this->fail("deveria recusar $url");
            } catch (RuntimeException $e) {
                $this->assertSame('Fonte de índices não permitida', $e->getMessage());
            }
        }
    }

    public function test_resposta_acima_do_limite_e_recusada(): void
    {
        Http::fake(['api.bcb.gov.br/*' => Http::response(str_repeat('x', 100), 200)]);
        $response = Outbound::fetchFixed('https://api.bcb.gov.br/x', ['accept' => '*/*', 'timeout' => 1]);
        $this->expectExceptionMessage('Resposta da fonte excede o limite');
        Outbound::readLimitedText($response, 10, microtime(true) + 5);
    }

    public function test_cache_lru_respeita_limite_e_uso_recente(): void
    {
        $cache = new LruCache(2, 60_000);
        $cache->set('a', 1);
        $cache->set('b', 2);
        $this->assertSame(1, $cache->get('a'));
        $cache->set('c', 3);
        $this->assertNull($cache->get('b'));
        $this->assertSame(2, $cache->size());
        $cache->set('d', 4, -1);
        $this->assertNull($cache->get('d'));
    }
}
