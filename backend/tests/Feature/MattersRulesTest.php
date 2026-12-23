<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Services\EngineClient;
use App\Core\Shared\CourtCodes;
use App\Core\Shared\Matters;
use App\Models\Court;
use App\Models\Matter;
use App\Models\Movement;
use App\Modules\Matters\AutomaticMovements;
use App\Modules\Matters\CourtDataProvider;
use App\Modules\Matters\CourtDataUtils;
use App\Modules\Matters\CourtLink;
use App\Modules\Matters\EngineCourtDataProvider;
use App\Modules\Matters\MockCourtDataProvider;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Regras puras do módulo: packages/shared/src/matters.test.ts, automatic-movements.test.ts, court-link e os provedores. */
class MattersRulesTest extends TestCase
{
    public function test_interpreta_numeros_de_ficha(): void
    {
        foreach ([['1', 1], ['0008', 8], ['9999', 9999], ['Ficha 0008', 8], ['ficha nº 1234', 1234], ['#0012', 12]] as [$text, $expected]) {
            $this->assertSame($expected, Matters::parseMatterRecordNumber($text), $text);
        }
        foreach (['', '0', '-1', '1.5', '10000', '2147483648', 'processo 12', '1001234-56.2026.8.26.0100'] as $text) {
            $this->assertNull(Matters::parseMatterRecordNumber($text), $text);
        }
    }

    public function test_titulo_identifica_o_polo_pela_qualificacao(): void
    {
        foreach (Matters::MATTER_ROLE_PAIRS as [$active, $passive]) {
            $this->assertSame('ACTIVE', Matters::matterPartyPole($active));
            $this->assertSame('PASSIVE', Matters::matterPartyPole($passive));
            $this->assertSame('Ana Silva x Banco Alfa', Matters::formatMatterTitle([['name' => 'Banco Alfa', 'roleName' => $passive], ['name' => 'Ana Silva', 'roleName' => $active]]));
        }
        $this->assertSame('PASSIVE', Matters::matterPartyPole('  RÉ  '));
        $this->assertSame('ACTIVE', Matters::matterPartyPole('autora'));
        $this->assertNull(Matters::matterPartyPole('Juiz'));
    }

    public function test_titulo_usa_a_primeira_parte_e_omite_polo_vazio(): void
    {
        $this->assertSame('Ana e Outro x Banco Alfa e Outro', Matters::formatMatterTitle([
            ['name' => 'Ana', 'roleName' => 'Autor'], ['name' => 'Bruna', 'roleName' => 'Autor'], ['name' => 'Carla', 'roleName' => 'Autor'],
            ['name' => 'Banco Alfa', 'roleName' => 'Réu'], ['name' => 'Banco Beta', 'roleName' => 'Réu'], ['name' => 'Magistrado', 'roleName' => 'Juiz'],
        ]));
        $this->assertSame('Ana', Matters::formatMatterTitle([['name' => '  Ana  ', 'roleName' => 'Autor'], ['name' => ' ', 'roleName' => 'Réu']]));
        $this->assertSame('Banco Alfa e Outro', Matters::formatMatterTitle([['name' => 'Banco Alfa', 'roleName' => 'Réu'], ['name' => 'Banco Beta', 'roleName' => 'Réu']]));
        $this->assertSame('Ana', Matters::formatMatterTitle([['name' => 'Ana', 'roleName' => 'Qualificação personalizada']]));
        $this->assertSame('Título legado sem partes', Matters::formatMatterTitle([], 'Título legado sem partes'));
        $name = str_repeat('A', 220);
        $this->assertSame("Ana x $name", Matters::formatMatterTitle([['name' => $name, 'pole' => 'PASSIVE'], ['name' => 'Ana', 'pole' => 'ACTIVE']]));
    }

    public function test_juizo_remove_trechos_repetidos(): void
    {
        $this->assertSame('1ª Vara Cível / Foro Central', Matters::formatMatterCourt(['courtDivision' => '1ª Vara Cível', 'courtForum' => 'Foro Central']));
        $this->assertSame('1ª Vara Cível', Matters::formatMatterCourt(['courtDivision' => '1ª Vara Cível', 'courtBranch' => '1ª VARA CÍVEL']));
        $this->assertSame('1ª Vara Cível / Foro Central', Matters::formatMatterCourt(['courtDivision' => '1ª Vara Cível / Foro Central', 'courtBranch' => '1ª Vara Cível']));
        $this->assertSame('1ª Vara Cível de Curitiba', Matters::formatMatterCourt(['courtDivision' => '1ª Vara Cível', 'courtBranch' => '1ª Vara Cível de Curitiba']));
        $this->assertSame('3º Juizado Especial Cível de Cascavel/PR', Matters::formatMatterCourt(['courtDivision' => '3º Juizado Especial Cível de Cascavel/PR', 'courtBranch' => '3° JUIZADO ESPECIAL CIVEL DE CASCAVEL']));
        $this->assertSame(['3º Juizado Especial Cível de Cascavel/PR'], Matters::dedupeCourtParts(explode(' / ', '3º Juizado Especial Cível de Cascavel/PR / 3º Juizado Especial Cível')));
        $this->assertSame('', Matters::formatMatterCourt([]));
    }

    public function test_html_do_andamento_em_linhas_e_escapado(): void
    {
        $this->assertSame(
            '<p><strong>DECORRIDO PRAZO DE ROSANGELA APARECIDA PRESTES SILVA</strong><br>(P/ advgs. de ROSANGELA APARECIDA PRESTES SILVA Referente ao evento (seq. 130) JUNTADA DE CERTIDÃO (24/07/2026) e ao evento de expedição seq. 131.<br>Movimentado por: SISTEMA PROJUDI</p>',
            AutomaticMovements::courtMovementHtml("DECORRIDO PRAZO DE ROSANGELA APARECIDA PRESTES SILVA\n(P/ advgs. de ROSANGELA APARECIDA PRESTES SILVA Referente ao evento (seq. 130) JUNTADA DE CERTIDÃO (24/07/2026) e ao evento de expedição seq. 131. Movimentado por: SISTEMA PROJUDI"),
        );
        $this->assertSame('<p><strong>DEFERIDO EM PARTE O PEDIDO</strong><br>Movimentado por: Renata Mattos Fidalgo Magistrada</p>', AutomaticMovements::courtMovementHtml("DEFERIDO EM PARTE O PEDIDO\nMovimentado por: Renata Mattos Fidalgo Magistrada"));
        $this->assertSame(
            '<p><strong>CONFIRMADA A INTIMAÇÃO ELETRÔNICA</strong><br>Referente ao evento (seq. 124) JUNTADA DE ATO ORDINATÓRIO (02/06/2026) e ao evento de expedição seq. 125.<br>Movimentado por: SISTEMA PROJUDI</p>',
            AutomaticMovements::courtMovementHtml("CONFIRMADA A INTIMAÇÃO ELETRÔNICA\r\nReferente ao evento (seq. 124) JUNTADA DE ATO ORDINATÓRIO (02/06/2026) e ao evento de expedição seq. 125.\n\nMovimentado por: SISTEMA PROJUDI"),
        );
        $this->assertSame('<p><strong>Juntada &lt;script&gt; &amp; cia</strong></p>', AutomaticMovements::courtMovementHtml('Juntada <script> & cia'));
        $this->assertSame('<p></p>', AutomaticMovements::courtMovementHtml("  \n "));
    }

    /** @return array{tenantId: string, matter: Matter, persist: \Closure} */
    private function fixture(): array
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $matter = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Com histórico', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $persist = static fn (array $movements, ?string $instanceId = null) => Ctx::runAsTenant($tenantId, static fn () => Db::tx(static fn () => AutomaticMovements::persistCourtMovements($tenantId, $matter->id, $movements, $instanceId)));

        return ['tenantId' => $tenantId, 'matter' => $matter, 'persist' => $persist];
    }

    private function stored(array $f, string $key, string $at, string $text, array $provenance): Movement
    {
        return Movement::admin()->create(['tenantId' => $f['tenantId'], 'matterId' => $f['matter']->id, 'source' => 'AUTOMATIC', 'sourceKey' => $key, 'occurredAt' => Carbon::parse($at), 'contentHtml' => AutomaticMovements::courtMovementHtml($text), 'provenance' => $provenance]);
    }

    private static function court(string $key, string $at, string $text, string $source = 'TJPR_PROJUDI'): array
    {
        return ['occurredAt' => $at, 'text' => $text, 'sourceKey' => $key, 'source' => $source, 'provisional' => false];
    }

    public function test_reconhece_legacy_x_como_a_chave_x_e_nao_regrava(): void
    {
        $f = $this->fixture();
        $this->stored($f, AutomaticMovements::LEGACY_KEY_PREFIX.'TJPR:PROJUDI:86', '2026-10-01T13:00:00Z', 'JUNTADA DE PETIÇÃO', ['legacy' => true, 'source' => 'TJPR_PROJUDI', 'provisional' => false]);
        $fresh = ($f['persist'])([self::court('TJPR:PROJUDI:86', '2026-10-01T13:00:00Z', 'JUNTADA DE PETIÇÃO')]);
        $this->assertSame([], $fresh);
        $this->assertSame(1, Movement::admin()->where('matterId', $f['matter']->id)->count());
    }

    public function test_numero_do_evento_vem_da_chave_do_tribunal(): void
    {
        $number = static fn (?string $key, array $aliases = [], string $source = 'AUTOMATIC') => AutomaticMovements::eventNumberOf(new Movement(['source' => $source, 'sourceKey' => $key, 'provenance' => ['sourceKeys' => $aliases]]));
        $this->assertSame(10, $number('TJPR:PROJUDI:10'));
        $this->assertSame(64, $number(AutomaticMovements::LEGACY_KEY_PREFIX.'TJPR:PROJUDI:G2:64'));
        $this->assertSame(7, $number('TJSC:EPROC:7'));
        $this->assertSame(9, $number('TJRR:PROJUDI:9:2'));
        $this->assertSame(2, $number('legacy:PDPJ:TJPR:G1:411784822520172898:2026-07-23T14:31:bceda7c61d57', ['TJPR:EPROC:2']));
        $this->assertNull($number('TRT9:PJE:2026-08-11T06:49:0ea9c74d0731da57'));
        $this->assertNull($number('TJPR:PROJUDI:2020-01-02T10:00:12345678'));
        $this->assertNull($number('PDPJ:TJPR:G1:1000:2022-08-19T10:40:123456789012:2'));
        $this->assertNull($number(null, [], 'MANUAL'));
    }

    public function test_confirma_legado_com_outra_chave_uma_unica_vez(): void
    {
        $f = $this->fixture();
        $this->stored($f, AutomaticMovements::LEGACY_KEY_PREFIX.'seq-antiga-1', '2026-10-02T13:00:00Z', 'CONCLUSOS PARA DECISÃO', ['legacy' => true, 'source' => 'TJPR_PROJUDI', 'provisional' => false]);
        $fresh = ($f['persist'])([
            self::court('TJPR:PROJUDI_G2:5', '2026-10-02T13:00:00Z', 'CONCLUSOS PARA DECISÃO'),
            // Dois eventos distintos com o mesmo texto e horário: só o primeiro corresponde ao legado.
            self::court('TJPR:PROJUDI_G2:6', '2026-10-02T13:00:00Z', 'CONCLUSOS PARA DECISÃO'),
        ]);
        $this->assertSame(['TJPR:PROJUDI_G2:6'], array_column($fresh, 'sourceKey'));
        $old = Movement::admin()->where('matterId', $f['matter']->id)->where('sourceKey', 'like', 'legacy:%')->first();
        $this->assertSame(['TJPR:PROJUDI_G2:5'], $old->provenance['sourceKeys']);
    }

    public function test_grava_o_andamento_novo_e_atualiza_a_ultima_movimentacao(): void
    {
        $f = $this->fixture();
        $this->stored($f, AutomaticMovements::LEGACY_KEY_PREFIX.'TJPR:PROJUDI:86', '2026-10-01T13:00:00Z', 'JUNTADA DE PETIÇÃO', ['legacy' => true, 'source' => 'TJPR_PROJUDI', 'provisional' => false]);
        $fresh = ($f['persist'])([
            self::court('TJPR:PROJUDI:86', '2026-10-01T13:00:00Z', 'JUNTADA DE PETIÇÃO'),
            self::court('TJPR:PROJUDI:87', '2026-11-04T15:00:00Z', 'EXPEDIÇÃO DE INTIMAÇÃO'),
        ]);
        $this->assertSame(['TJPR:PROJUDI:87'], array_column($fresh, 'sourceKey'));
        $this->assertSame('2026-11-04T15:00:00.000Z', Matter::admin()->find($f['matter']->id)->toArray()['lastMovementAt']);
        $row = Movement::admin()->where('sourceKey', 'TJPR:PROJUDI:87')->where('matterId', $f['matter']->id)->first();
        $this->assertSame('AUTOMATIC', $row->source);
        $this->assertSame(['source' => 'TJPR_PROJUDI', 'provisional' => false], $row->provenance);
    }

    public function test_sem_legado_eventos_iguais_com_chaves_diferentes_sao_distintos(): void
    {
        $f = $this->fixture();
        $this->stored($f, 'TJPR:PROJUDI:5', '2026-10-02T13:00:00Z', 'CONCLUSOS', ['source' => 'TJPR_PROJUDI', 'provisional' => false]);
        $this->assertCount(1, ($f['persist'])([self::court('TJPR:PROJUDI:6', '2026-10-02T13:00:00Z', 'CONCLUSOS')]));
    }

    public function test_provisorio_nao_rebaixa_confirmado_e_correcao_preserva_o_registro(): void
    {
        $f = $this->fixture();
        ($f['persist'])([self::court('K1', '2026-10-02T13:00:00Z', 'TEXTO ORIGINAL')]);
        $row = Movement::admin()->where('matterId', $f['matter']->id)->where('sourceKey', 'K1')->first();
        // A mesma chave com texto corrigido atualiza sem criar outro andamento.
        $this->assertSame([], ($f['persist'])([self::court('K1', '2026-10-02T13:00:00Z', 'TEXTO CORRIGIDO')]));
        $this->assertSame('<p><strong>TEXTO CORRIGIDO</strong></p>', Movement::admin()->find($row->id)->contentHtml);
        // Fonte provisória não sobrescreve.
        $this->assertSame([], ($f['persist'])([['provisional' => true] + self::court('K1', '2026-10-03T13:00:00Z', 'TEXTO PROVISORIO')]));
        $this->assertSame('<p><strong>TEXTO CORRIGIDO</strong></p>', Movement::admin()->find($row->id)->contentHtml);
        // Mesmo texto vindo de outra fonte confirma e guarda a chave como alias.
        $this->assertSame([], ($f['persist'])([self::court('OUTRA:1', '2026-10-02T13:00:00Z', 'TEXTO CORRIGIDO', 'JUSBR')]));
        $this->assertSame(['OUTRA:1'], Movement::admin()->find($row->id)->provenance['sourceKeys']);
        $this->assertSame(1, Movement::admin()->where('matterId', $f['matter']->id)->count());
    }

    public function test_ignora_item_sem_texto_recusa_data_invalida_e_instancia_alheia(): void
    {
        $f = $this->fixture();
        $this->assertSame([], ($f['persist'])([self::court('K', '2026-10-02T13:00:00Z', '   ')]));
        $this->assertThrows(fn () => ($f['persist'])([self::court('K', 'nao-e-data', 'TEXTO')]), \RuntimeException::class, 'Invalid court movement date');
        $this->assertThrows(fn () => ($f['persist'])([self::court('K', '2026-10-02T13:00:00Z', 'TEXTO')], 'instancia-inexistente'), \RuntimeException::class, 'Court movement instance does not belong to matter');
        $this->assertSame(0, Movement::admin()->where('matterId', $f['matter']->id)->count());
    }

    public function test_partes_de_varias_fontes_e_polos_registraveis(): void
    {
        $this->assertTrue(CourtDataUtils::hasRegistrablePoles([['name' => 'A', 'pole' => 'ACTIVE'], ['name' => 'B', 'pole' => 'PASSIVE']]));
        $this->assertTrue(CourtDataUtils::hasRegistrablePoles([['name' => 'A', 'pole' => 'ACTIVE'], ['name' => 'B', 'pole' => 'THIRD']]));
        $this->assertFalse(CourtDataUtils::hasRegistrablePoles([['name' => 'A', 'pole' => 'ACTIVE'], ['name' => 'B', 'pole' => 'ACTIVE']]));
        $this->assertFalse(CourtDataUtils::hasRegistrablePoles([['name' => 'A', 'pole' => 'ACTIVE'], ['name' => '  ', 'pole' => 'PASSIVE']]));
        $merged = CourtDataUtils::mergeCourtParties(
            [['name' => 'José  da Silva', 'role' => 'Autor', 'pole' => 'ACTIVE'], ['name' => ' ', 'role' => 'x', 'pole' => 'ACTIVE']],
            null,
            [['name' => 'JOSE DA SILVA', 'role' => 'Exequente', 'pole' => 'ACTIVE'], ['name' => 'Jose da Silva', 'role' => 'Réu', 'pole' => 'PASSIVE']],
        );
        $this->assertSame(['José  da Silva', 'Jose da Silva'], array_column($merged, 'name'));
    }

    public function test_tribunal_do_resultado_e_lista_de_resultados(): void
    {
        $this->assertSame('TJSP', CourtLink::courtAcronym('TJSP_PJE'));
        $this->assertSame('TJSP', CourtLink::courtAcronym('public-courts:tjsp-esaj'));
        $this->assertSame('TJPR', CourtLink::courtAcronym('TJPR PROJUDI G2'));
        $this->assertSame([], CourtLink::monitorResults(null));
        $this->assertSame([['cnjNumber' => '1']], CourtLink::monitorResults(['cnjNumber' => '1']));
        $this->assertSame([['cnjNumber' => '1']], CourtLink::monitorResults([['cnjNumber' => '1']]));
        $suffix = strtoupper(self::uid());
        $court = Court::admin()->create(['code' => "TZ{$suffix}_PJE", 'name' => 'Tribunal sintético', 'kind' => 'JUSTICA_ESTADUAL']);
        $this->assertSame($court->id, CourtLink::resolveResultCourt("TZ{$suffix}_PJE", null)->id);
        $this->assertSame($court->id, CourtLink::resolveResultCourt("TZ$suffix", null)->id);
        $this->assertSame($court->id, CourtLink::resolveResultCourt("TZ$suffix", $court->id)->id);
        $this->assertNull(CourtLink::resolveResultCourt('INEXISTENTE'.$suffix, null));
        $this->assertSame($court->id, CourtLink::resolveResultCourt(null, $court->id)->id);
    }

    public function test_provedor_ficticio_e_deterministico_e_igual_ao_original(): void
    {
        $mock = new MockCourtDataProvider;
        $this->assertSame('mock', $mock->name);
        // Valores calculados com o código TypeScript original (mesma semente, mesmo algoritmo).
        $found = $mock->searchByCnj('10001236420268260100', 'TJSP');
        $this->assertSame('Distribuidora Vale Azul S.A. x Indústria Pedra Branca Ltda.', $found['title']);
        $this->assertSame('Execução de Título Extrajudicial', $found['actionType']);
        $this->assertSame('2ª Vara Cível', $found['courtBranch']);
        $this->assertSame('Foro Central', $found['courtForum']);
        $this->assertSame('172506.00', $found['claimValue']);
        $this->assertSame('2026-06-24', $found['distributedAt']);
        $this->assertSame(['name' => 'Distribuidora Vale Azul S.A.', 'role' => 'Autor', 'pole' => 'ACTIVE'], $found['parties'][0]);
        $this->assertSame(['22211993720228170585', '12703994420248130626'], array_column($mock->searchByOab('12345', 'SP'), 'cnjNumber'));
        $this->assertNull($mock->searchByCnj('123'));
        $this->assertNull($mock->searchByCnj('10001236420268269999'));
        $movements = $mock->fetchMovements('10001236420268260100');
        $this->assertCount(4, $movements);
        $this->assertStringStartsWith('Distribuído por sorteio. (Processo 1000123-64.2026.8.26.0100', $movements[0]['text']);
        $this->assertMatchesRegularExpression('/T17:39:00\.000Z$/', $movements[0]['occurredAt']);
        $this->assertMatchesRegularExpression('/T13:32:00\.000Z$/', $movements[3]['occurredAt']);
        $this->assertSame([], $mock->fetchMovements('10001236420268260100', null, Carbon::now()->addDay()));
        // Em testes o contêiner entrega o provedor fictício, como em test/helpers.ts.
        $this->assertInstanceOf(MockCourtDataProvider::class, $this->app->make(CourtDataProvider::class));
    }

    private function engineProvider(): EngineCourtDataProvider
    {
        Ctx::get()->tenantId = 'tenant-sintetico';
        Ctx::get()->userId = 'usuario-sintetico';

        return new EngineCourtDataProvider($this->app->make(EngineClient::class));
    }

    public function test_sigla_do_tribunal_entra_no_formato_do_app_e_sai_como_o_engine_recebe(): void
    {
        $cases = [
            'TJPR' => 'TJPR', 'tjsc' => 'TJSC', 'TRF4' => 'TRF-4', 'TRF-4' => 'TRF-4', 'trf 4' => 'TRF-4', 'TRF04' => 'TRF-4',
            'TRT9' => 'TRT-9', 'TRT-18' => 'TRT-18', 'TRT9-PJE' => 'TRT-9', 'TJPR-G2' => 'TJPR', 'PUBLIC-COURTS:TJPR_PROJUDI' => 'TJPR',
            'Tribunal Regional Federal da 4ª Região' => 'TRF-4', 'Tribunal Regional do Trabalho da 9a Região' => 'TRT-9',
            'Tribunal de Justiça do Paraná' => 'TJPR', 'Tribunal de Justiça - SC' => 'TJSC', 'Tribunal de Justiça do Estado de São Paulo' => 'TJSP',
            'Tribunal de Justiça Militar - MG' => 'TJMMG', 'STJ' => 'STJ', 'Turma Recursal  de Cascavel' => 'Turma Recursal de Cascavel',
        ];
        foreach ($cases as $input => $expected) {
            $this->assertSame($expected, CourtCodes::normalize($input), $input);
            $this->assertSame($expected, CourtCodes::normalize($expected), "idempotente: $expected");
        }
        $this->assertNull(CourtCodes::normalize('  '));
        $this->assertSame('TRF4', CourtCodes::external('TRF-4'));
        $this->assertSame('TRT18', CourtCodes::external('TRT-18'));
        $this->assertSame('TJPR', CourtCodes::external('TJPR'));
        // O vínculo do resultado com o catálogo compara sem hífen: "TRF4" do engine acha o "TRF-4" do banco.
        $this->assertSame(CourtLink::courtAcronym('TRF4'), CourtLink::courtAcronym('TRF-4'));

        Http::fake([
            '*/v1/court/provider/searchByCnj' => Http::response(['result' => ['cnjNumber' => '1', 'courtCode' => 'TRF4']]),
            '*/v1/court/provider/searchByOab' => Http::response(['result' => [['cnjNumber' => '2', 'courtCode' => 'TRT9'], ['cnjNumber' => '3', 'courtCode' => null]]]),
        ]);
        $provider = $this->engineProvider();
        $this->assertSame('TRF-4', $provider->searchByCnj('123', 'TRF-4')['courtCode']);
        Http::assertSent(static fn ($request) => str_ends_with($request->url(), '/searchByCnj') && $request->data()['courtCode'] === 'TRF4');
        $this->assertSame(['TRT-9', null], array_column($provider->searchByOab('12345', 'PR', 'TRT-9'), 'courtCode'));
        Http::assertSent(static fn ($request) => str_ends_with($request->url(), '/searchByOab') && $request->data()['courtCode'] === 'TRT9');
    }

    public function test_provedor_real_chama_o_engine_no_contrato_documentado(): void
    {
        Http::fake([
            '*/v1/court/provider/searchByCnj' => Http::response(['result' => ['cnjNumber' => '1', 'parties' => []]]),
            '*/v1/court/provider/searchByOab' => Http::response(['result' => [['cnjNumber' => '2'], ['cnjNumber' => '3']]]),
            '*/v1/court/provider/fetchMovements' => Http::response(['result' => [['occurredAt' => '2026-01-01T00:00:00.000Z', 'text' => 'x']], 'snapshot' => ['cnjNumber' => '9']]),
        ]);
        $provider = $this->engineProvider();
        $this->assertSame('tribunais-cnj', $provider->name);
        $active = 0;
        $options = ['idempotencyKey' => 'k', 'modalityId' => 'm', 'assertActive' => static function () use (&$active) {
            $active++;
        }];
        $this->assertSame('1', $provider->searchByCnj('123', 'TJSP', $options)['cnjNumber']);
        $this->assertSame(2, $active);
        Http::assertSent(static function ($request) {
            $data = $request->data();

            return str_ends_with($request->url(), '/v1/court/provider/searchByCnj') && $data['cnj'] === '123' && $data['courtCode'] === 'TJSP'
                && $data['context']['tenantId'] === 'tenant-sintetico' && $data['context']['userId'] === 'usuario-sintetico' && ! array_key_exists('ip', $data['context'])
                && $data['options'] === ['idempotencyKey' => 'k', 'modalityId' => 'm'];
        });
        $this->assertSame(['2', '3'], array_column($provider->searchByOab('12345', 'SP', null, Carbon::parse('2026-01-02T03:04:05Z'), ['assertActive' => ['lawsuitMonitorId' => 'mon', 'attempt' => 2]]), 'cnjNumber'));
        Http::assertSent(static function ($request) {
            $data = $request->data();

            return str_ends_with($request->url(), '/v1/court/provider/searchByOab') && $data['since'] === '2026-01-02T03:04:05.000Z' && $data['uf'] === 'SP' && $data['oabNumber'] === '12345' && $data['options'] === ['assertActive' => ['lawsuitMonitorId' => 'mon', 'attempt' => 2]] && ! isset($data['stream']);
        });
        $snapshot = null;
        $moves = $provider->fetchMovements('123', null, null, ['grade' => 'G2', 'automatic' => true, 'onSnapshot' => static function ($s) use (&$snapshot) {
            $snapshot = $s;
        }]);
        $this->assertCount(1, $moves);
        $this->assertSame(['cnjNumber' => '9'], $snapshot);
        Http::assertSent(static fn ($request) => str_ends_with($request->url(), '/v1/court/provider/fetchMovements') && $request->data()['cnj'] === '123' && $request->data()['options'] === ['grade' => 'G2', 'automatic' => true]);
    }

    public function test_provedor_real_repassa_o_que_ficou_de_fora_da_busca_por_oab(): void
    {
        $gaps = ['incomplete' => true, 'withoutParties' => ['3']];
        $event = json_encode(['event' => 'result', 'result' => [['cnjNumber' => '2']], 'gaps' => $gaps])."\n";
        Http::fakeSequence('*/v1/court/provider/searchByOab')
            ->push(['result' => [['cnjNumber' => '2']], 'gaps' => $gaps])
            ->push(['result' => [], 'gaps' => null])
            ->push($event, 200, ['Content-Type' => 'application/x-ndjson']);
        $received = [];
        $options = ['onGaps' => static function (array $value) use (&$received) {
            $received[] = $value;
        }];
        $provider = $this->engineProvider();
        $provider->searchByOab('12345', 'SP', null, null, $options);
        $provider->searchByOab('12345', 'SP', null, null, $options);
        $provider->searchByOab('12345', 'SP', null, null, $options + ['onResults' => static fn () => null]);
        $this->assertSame([$gaps, $gaps], $received);
    }

    public function test_provedor_real_entrega_lotes_ndjson_e_traduz_erros(): void
    {
        $ndjson = '{"event":"results","lawsuits":[{"cnjNumber":"2"}]}'."\n".'{"event":"results","lawsuits":[{"cnjNumber":"3"}]}'."\n".'{"event":"result","result":[{"cnjNumber":"2"},{"cnjNumber":"3"}]}'."\n";
        Http::fakeSequence('*/v1/court/provider/searchByOab')
            ->push($ndjson, 200, ['Content-Type' => 'application/x-ndjson'])
            ->push('{"event":"results","lawsuits":[]}'."\n".'{"event":"error","error":{"code":"JUSBR_QUOTA","message":"Limite diário","details":{"retryAt":"amanhã"}}}'."\n", 200)
            ->push(['error' => ['code' => 'VALIDATION_ERROR', 'message' => 'Inválido']], 422)
            ->push('', 200);
        $provider = $this->engineProvider();
        $batches = [];
        $options = ['onResults' => static function ($items) use (&$batches) {
            $batches[] = array_column($items, 'cnjNumber');
        }];
        $this->assertSame(['2', '3'], array_column($provider->searchByOab('12345', 'SP', null, null, $options), 'cnjNumber'));
        $this->assertSame([['2'], ['3']], $batches);
        Http::assertSent(static fn ($request) => $request->data()['stream'] === true);
        try {
            $provider->searchByOab('12345', 'SP', null, null, $options);
            $this->fail('Deveria propagar o erro do evento.');
        } catch (AppError $e) {
            $this->assertSame([422, 'JUSBR_QUOTA', 'Limite diário', ['retryAt' => 'amanhã']], [$e->status, $e->errorCode, $e->getMessage(), $e->details]);
        }
        $this->assertThrows(fn () => $provider->searchByOab('12345', 'SP', null, null, $options), AppError::class, 'Inválido');
        $this->assertThrows(fn () => $provider->searchByOab('12345', 'SP', null, null, $options), AppError::class, 'Falha no serviço de processamento.');
    }
}
