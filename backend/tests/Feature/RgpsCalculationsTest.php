<?php

namespace Tests\Feature;

use App\Core\Jobs\HandlerJob;
use App\Core\Jobs\JobsService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\GlobalSetting;
use App\Models\RgpsCalculation;
use App\Modules\Calculations\Dates;
use App\Modules\Rgps\FabricaClient;
use App\Modules\Rgps\FabricaSettings;
use App\Modules\Rgps\RgpsCalculationsService;
use App\Modules\Rgps\RgpsToolsService;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Tests\TestCase;

/**
 * Cálculos previdenciários pela Fábrica de Cálculos (docs/modulos/calculos-previdenciarios.md). A Fábrica sempre com
 * Http::fake; o armazenamento é o MinIO do ambiente de testes.
 */
class RgpsCalculationsTest extends TestCase
{
    private const BASE = 'https://fabrica-de-calculos.app.trf3.jus.br';

    private array $a;

    private array $b;

    /** @var array<string, mixed>|null */
    private ?array $settingBefore = null;

    protected function setUp(): void
    {
        parent::setUp();
        $this->a = $this->createTenantWithOwner();
        $this->b = $this->createTenantWithOwner();
        $this->settingBefore = GlobalSetting::admin()->find(FabricaSettings::SETTING)?->value;
    }

    protected function tearDown(): void
    {
        $settings = app(SettingsService::class);
        $this->settingBefore === null ? $settings->remove(FabricaSettings::SETTING) : $settings->set(FabricaSettings::SETTING, $this->settingBefore);
        $settings->remove(FabricaSettings::LAST_TEST);
        parent::tearDown();
    }

    private function integration(bool $enabled = true): void
    {
        app(SettingsService::class)->set(FabricaSettings::SETTING, ['enabled' => $enabled, 'apiKeyEnc' => Crypto::encrypt('chave-de-teste-0123456789abcdef'), 'apiKeyLast4' => 'cdef']);
    }

    private static function benefits(array $overrides = []): array
    {
        return array_replace([
            'dataApuracao' => '2026-11-01',
            'der' => '2026-11-01',
            'dadosSegurado' => ['nascimento' => '1960-05-10', 'sexo' => 'M', 'tipo' => 'COMUM'],
            'opcoesContagem' => ['especie' => 42, 'marcoCarencia' => null],
            'periodosContribuicao' => [[
                'dataInicial' => '1985-01-01', 'dataFinal' => '2019-11-13', 'descricao' => 'Empresa A', 'formaContagem' => 'COMUM',
                'naturezaVinculo' => 'EMPREGADO', 'contarCarencia' => true, 'prioritario' => false, 'observacao' => '', 'salarios' => [],
            ]],
            'periodosPcd' => [],
            'processo' => ['nomeCalculo' => 'Cálculo de teste', 'numero' => null, 'autor' => ''],
            // Campos só da RMI: não podem ir para a rota de tempo (os contratos recusam campo extra).
            'marcoTemporal' => 'NA_DIB',
            'beneficios' => [],
        ], $overrides);
    }

    private static function arrears(array $overrides = []): array
    {
        $consectarios = ['encadeamentoCorrecao' => 'MANUAL_EM_VIGOR_PREVIDENCIARIO', 'encadeamentoJuros' => 'MANUAL_EM_VIGOR_PREVIDENCIARIO', 'opcaoInicioSelicEc113' => 'DEZEMBRO_2021', 'opcaoTerminoSelicEc113' => 'DATA_ATUALIZACAO'];

        return array_replace([
            'dadosProcesso' => ['numero' => '1234567-88.2024.4.03.6100', 'protocolo' => '2024-03-10', 'citacao' => '2024-04-02', 'transito' => null, 'valorCausa' => null],
            'opcoesCalculo' => ['dataAtualizacao' => '2026-10', 'consectariosPrincipal' => $consectarios, 'consectariosAcessorios' => $consectarios, 'aplicarPrescricao' => true, 'criterioDeducaoAlcada' => 'VENCIDAS_MAIS_12_VINCENDAS', 'deduzirExcedenteAlcada' => false],
            'beneficiosDevidos' => [['id' => 'b1', 'especie' => 42, 'dib' => '2023-05-01', 'dcb' => null, 'dadosRmi' => ['baseReajuste' => 'BENEFICIO_INDEPENDENTE', 'valor' => 2500.55], 'dadosReajuste' => []]],
            'beneficiosPagos' => [],
            'honorarios' => ['baseIncidencia' => 'VALOR_DA_CONDENACAO', 'percentual' => 0.1, 'descontarBeneficio' => true, 'aplicarFaixasArt85Cpc' => false],
            'multa' => ['baseIncidencia' => 'NAO_APURAR'],
        ], $overrides);
    }

    private static function ok(array $result, array $extra = []): array
    {
        return ['status' => 'ok', 'code' => '200', 'messages' => ['Cálculo concluído.'], 'result' => $result] + $extra;
    }

    private static function pdf(string $name): array
    {
        $bytes = "%PDF-1.4\n% demonstrativo de teste\n";

        return ['conteudoBase64' => base64_encode($bytes), 'nomeArquivo' => $name, 'paginas' => 1, 'tamanhoBytes' => strlen($bytes)];
    }

    private static function tempoResult(): array
    {
        return [
            'dadosPeriodos' => [],
            'totais' => ['rotulo' => 'Total', 'simples' => 12493, 'convertido' => 12493, 'idade' => 66, 'carencia' => 419, 'carenciaRural' => 0, 'demonstrativo' => []],
            'beneficios' => [
                'cumpridos' => [['especie' => 42, 'descricao' => 'Aposentadoria por tempo de contribuição', 'chaveFundamento' => 'EC_103_ART_17', 'fundamento' => 'EC 103, art. 17', 'inicioVigencia' => '2019-11-13', 'dadosApuracao' => ['temDireito' => true, 'naApuracao' => ['data' => '2026-11-01', 'valoresApurados' => new \stdClass]]]],
                'naoCumpridos' => [], 'possivelReafirmacao' => [], 'regrasProgressivas' => [], 'nasAlteracoes' => [],
            ],
        ];
    }

    private function create(array $client, string $kind, array $input, array $extra = []): string
    {
        $r = $client['client']->post('/rgps-calculations', ['kind' => $kind, 'description' => 'Cálculo '.$kind, 'input' => $input] + $extra);
        $this->assertSame(201, $r->status(), $r->getContent());

        return $r->json('id');
    }

    /** Envia para a fila e devolve o job enfileirado (Queue::fake). */
    private function runQueued(array $client, string $id): HandlerJob
    {
        Queue::fake();
        $client['client']->post("/rgps-calculations/$id/run")->assertOk()->assertJsonPath('status', 'QUEUED');
        $job = null;
        Queue::assertPushed(HandlerJob::class, function (HandlerJob $j) use (&$job) {
            return $j->jobName === RgpsCalculationsService::JOB && ($job = $j);
        });

        return $job;
    }

    private function execute(HandlerJob $job, int $attempt = 0): void
    {
        app(JobsService::class)->execute($job->jobId, $job->jobName, $job->data, $attempt, 6, []);
    }

    public function test_chave_desligada_esconde_a_api_e_o_auth_me(): void
    {
        $this->setPlanFunctions($this->a['tenant']->id, ['rgpsCalculations' => false]);
        $this->a['client']->get('/rgps-calculations')->assertStatus(403)->assertJsonPath('error.code', 'FEATURE_DISABLED');
        $this->a['client']->get('/saved-calculations')->assertStatus(403);
        $this->a['client']->get('/auth/me')->assertOk()->assertJsonPath('features.rgpsCalculations', false);
        $this->b['client']->get('/auth/me')->assertOk()->assertJsonPath('features.rgpsCalculations', true);
        $this->b['client']->get('/rgps-calculations')->assertOk()->assertJsonPath('total', 0);
    }

    public function test_rascunho_salvo_isolado_por_escritorio_e_duplicado(): void
    {
        $id = $this->create($this->a, 'BENEFICIOS', self::benefits(), ['options' => ['calcularRmi' => true]]);
        $this->a['client']->get("/rgps-calculations/$id")->assertOk()
            ->assertJsonPath('status', 'DRAFT')->assertJsonPath('kind', 'BENEFICIOS')->assertJsonPath('kindLabel', 'RGPS Benefícios')
            ->assertJsonPath('input.dadosSegurado.sexo', 'M')->assertJsonPath('options.calcularRmi', true)->assertJsonPath('result', null);
        // Outro escritório não enxerga (RLS e escopo).
        $this->b['client']->get("/rgps-calculations/$id")->assertStatus(404);
        $this->assertSame(0, $this->b['client']->get('/rgps-calculations')->json('total'));

        $detail = $this->a['client']->get("/rgps-calculations/$id")->json();
        $this->a['client']->put("/rgps-calculations/$id", ['kind' => 'BENEFICIOS', 'description' => 'Revisado', 'input' => self::benefits(), 'expectedUpdatedAt' => $detail['updatedAt']])->assertOk();
        // Versão antiga: conflito.
        $this->a['client']->put("/rgps-calculations/$id", ['kind' => 'BENEFICIOS', 'input' => self::benefits(), 'expectedUpdatedAt' => $detail['updatedAt']])->assertStatus(409);
        // O tipo não muda.
        $this->a['client']->put("/rgps-calculations/$id", ['kind' => 'ATRASADOS', 'input' => self::arrears()])->assertStatus(422);

        $copy = $this->a['client']->post("/rgps-calculations/$id/duplicate")->assertCreated()->json('id');
        $this->a['client']->get("/rgps-calculations/$copy")->assertOk()->assertJsonPath('description', 'Revisado (cópia)');
        $this->a['client']->get('/rgps-calculations?kind=BENEFICIOS')->assertOk()->assertJsonPath('total', 2);
        $this->a['client']->del("/rgps-calculations/$copy")->assertOk();
        $this->assertSame(1, $this->a['client']->get('/rgps-calculations')->json('total'));
    }

    public function test_calcular_exige_a_integracao_ligada_e_confere_a_entrada_sem_gastar_cota(): void
    {
        Http::fake();
        $id = $this->create($this->a, 'BENEFICIOS', self::benefits(['periodosContribuicao' => []]));
        $this->a['client']->post("/rgps-calculations/$id/run")->assertStatus(422)->assertJsonPath('error.code', 'RGPS_INTEGRATION_OFF');
        $this->integration();
        $r = $this->a['client']->post("/rgps-calculations/$id/run")->assertStatus(422)->assertJsonPath('error.code', 'VALIDATION_ERROR');
        $this->assertSame('input.periodosContribuicao', $r->json('error.details.fieldErrors.0.path'));
        $this->assertSame('DRAFT', RgpsCalculation::admin()->find($id)->status);
        Http::assertNothingSent();
    }

    public function test_beneficios_calcula_tempo_e_rmi_guarda_demonstrativos_e_salva_em_documentos(): void
    {
        $this->integration();
        $id = $this->create($this->a, 'BENEFICIOS', self::benefits(), ['options' => ['calcularRmi' => true]]);
        Http::fake([
            self::BASE.'/rgps/api/v1/calculos-tempo*' => Http::response(self::ok(self::tempoResult(), ['permalink' => self::BASE.'/tc/?p=abc', 'demonstrativoPdf' => self::pdf('demonstrativo-tempo.pdf')])),
            self::BASE.'/rgps/api/v1/calculos-rmi*' => Http::response(self::ok([['marcoTemporal' => 'NA_DIB', 'maiorRmi' => 3456.78, 'moeda' => ['inicio' => '1994-07-01', 'nome' => 'Real', 'simbolo' => 'R$'], 'linhasDescartes' => [], 'beneficiosMaisVantajosos' => [], 'conclusao' => ['completo' => true]]], ['demonstrativoPdf' => self::pdf('demonstrativo-rmi.pdf')])),
        ]);
        $this->execute($this->runQueued($this->a, $id));

        $detail = $this->a['client']->get("/rgps-calculations/$id")->assertOk()
            ->assertJsonPath('status', 'COMPUTED')
            ->assertJsonPath('summary.label', 'Maior RMI')->assertJsonPath('summary.value', '3456.78')
            ->assertJsonPath('result.tempo.totais.carencia', 419)
            ->assertJsonPath('result.rmi.0.maiorRmi', 3456.78)
            ->assertJsonPath('permalinks.tempo', self::BASE.'/tc/?p=abc')
            ->json();
        $this->assertSame(['tempo', 'rmi'], array_column($detail['pdfs'], 'part'));

        // Tempo sem os campos da RMI; RMI sem o processo; nulos e textos vazios fora; a chave no cabeçalho.
        Http::assertSent(function (Request $request) {
            if (! str_contains($request->url(), '/calculos-tempo')) {
                return false;
            }
            $body = $request->data();

            return $request->hasHeader('x-api-key', 'chave-de-teste-0123456789abcdef') && str_contains($request->url(), 'demonstrativo=true')
                && ! array_key_exists('marcoTemporal', $body) && ! array_key_exists('beneficios', $body)
                && ! array_key_exists('marcoCarencia', $body['opcoesContagem']) && ! array_key_exists('observacao', $body['periodosContribuicao'][0])
                && $body['processo'] === ['nomeCalculo' => 'Cálculo de teste'];
        });
        Http::assertSent(fn (Request $request) => str_contains($request->url(), '/calculos-rmi') && ! array_key_exists('processo', $request->data()) && $request->data()['marcoTemporal'] === 'NA_DIB');

        $pdf = $this->a['client']->get("/rgps-calculations/$id/pdf/tempo")->assertOk();
        $this->assertStringStartsWith('%PDF', $pdf->getContent());
        $this->a['client']->get("/rgps-calculations/$id/pdf/atrasados")->assertStatus(404);
        $document = $this->a['client']->post("/rgps-calculations/$id/save-pdf/rmi")->assertCreated()->json('documentId');
        $this->a['client']->get("/documents/$document")->assertOk();

        // Editar devolve a rascunho e o resultado deixa de aparecer.
        $this->a['client']->put("/rgps-calculations/$id", ['kind' => 'BENEFICIOS', 'input' => self::benefits()])->assertOk();
        $this->a['client']->get("/rgps-calculations/$id")->assertOk()->assertJsonPath('status', 'DRAFT')->assertJsonPath('result', null);
    }

    public function test_dados_recusados_falham_com_as_mensagens_e_cota_tenta_de_novo(): void
    {
        $this->integration();
        $id = $this->create($this->a, 'BENEFICIOS', self::benefits());
        Http::fakeSequence(self::BASE.'/rgps/api/v1/calculos-tempo*')
            ->push(['status' => 'error', 'code' => '429', 'messages' => ['Capacidade temporária atingida.'], 'result' => null], 429, ['Retry-After' => '30'])
            ->push(['status' => 'error', 'code' => '400', 'errorCode' => 'ENTRADA_CALCULO_RECUSADA', 'messages' => ['Período 1: data final posterior à data de apuração.'], 'result' => null], 400);
        $job = $this->runQueued($this->a, $id);
        Queue::fake();
        $this->execute($job);
        // Volta para a fila no prazo que a Fábrica pediu (Retry-After), com as tentativas que restam.
        $retry = Queue::pushed(HandlerJob::class)->sole();
        $this->assertSame([RgpsCalculationsService::JOB, 30, 5], [$retry->jobName, $retry->delay, $retry->tries]);
        $this->assertSame('QUEUED', RgpsCalculation::admin()->find($id)->status);
        $this->execute($retry);
        $this->a['client']->get("/rgps-calculations/$id")->assertOk()
            ->assertJsonPath('status', 'FAILED')
            ->assertJsonPath('error.code', 'ENTRADA_CALCULO_RECUSADA')
            ->assertJsonPath('error.message', 'A Fábrica de Cálculos recusou os dados do cálculo. Período 1: data final posterior à data de apuração.');
    }

    public function test_resultado_que_chega_depois_de_uma_edicao_e_descartado(): void
    {
        $this->integration();
        $id = $this->create($this->a, 'BENEFICIOS', self::benefits());
        $job = $this->runQueued($this->a, $id);
        $this->a['client']->put("/rgps-calculations/$id", ['kind' => 'BENEFICIOS', 'input' => self::benefits()])->assertOk();
        Http::fake([self::BASE.'/*' => Http::response(self::ok(self::tempoResult()))]);
        $this->execute($job);
        Http::assertNothingSent();
        $this->assertSame('DRAFT', RgpsCalculation::admin()->find($id)->status);
    }

    public function test_calculo_parado_na_fila_e_dito_pelo_servidor(): void
    {
        $this->integration();
        $id = $this->create($this->a, 'BENEFICIOS', self::benefits());
        $this->a['client']->get("/rgps-calculations/$id")->assertOk()->assertJsonPath('stalled', false);
        $this->runQueued($this->a, $id);
        $queued = fn (?int $minutes) => RgpsCalculation::admin()->where('id', $id)->update(['queuedAt' => $minutes === null ? null : Dates::dbTimestamp(now()->subMinutes($minutes))]);
        foreach ([[0, false], [19, false], [21, true], [null, true]] as [$minutes, $stalled]) {
            $queued($minutes);
            $this->a['client']->get("/rgps-calculations/$id")->assertOk()->assertJsonPath('status', 'QUEUED')->assertJsonPath('stalled', $stalled);
        }
        // O mesmo prazo vale para aceitar o reenvio, e o cálculo reenviado deixa de estar parado.
        $queued(19);
        $this->a['client']->post("/rgps-calculations/$id/run")->assertStatus(409)->assertJsonPath('error.code', 'RGPS_RUNNING');
        $queued(21);
        $this->a['client']->post("/rgps-calculations/$id/run")->assertOk()->assertJsonPath('stalled', false);
    }

    public function test_atrasados_e_valor_da_causa_enviam_o_contrato_de_cada_rota(): void
    {
        $this->integration();
        Http::fake([
            self::BASE.'/rgps/api/v1/calculos-atrasados/valor-causa' => Http::response(self::ok(['situacao' => 'acima', 'valor' => 97000.12, 'limite' => 91080.0, 'excedente' => 5920.12])),
            self::BASE.'/rgps/api/v1/calculos-atrasados?*' => Http::response(self::ok(['dataAtualizacao' => '2026-10', 'totalDevido' => ['principal' => 50000, 'jurosMora' => 0, 'selic' => 4000.5, 'somaJuros' => 4000.5, 'total' => 54000.5]], ['demonstrativoPdf' => self::pdf('atrasados.pdf'), 'demonstrativoAlcadaPdf' => self::pdf('alcada.pdf')])),
        ]);
        $arrears = $this->create($this->a, 'ATRASADOS', self::arrears(), ['options' => ['acessoriosSeparados' => true]]);
        $this->execute($this->runQueued($this->a, $arrears));
        $detail = $this->a['client']->get("/rgps-calculations/$arrears")->assertOk()->assertJsonPath('summary.value', '54000.50')
            ->assertJsonPath('options.acessoriosSeparados', true)->json();
        $this->assertSame(['atrasados', 'alcada'], array_column($detail['pdfs'], 'part'));
        Http::assertSent(function (Request $request) {
            if (! str_contains($request->url(), '/calculos-atrasados?')) {
                return false;
            }
            $body = $request->data();

            // Listas obrigatórias presentes mesmo vazias; `dadosReajuste` vazio segue como objeto.
            return $body['descontos'] === [] && $body['outroDebitos'] === [] && $body['periodosBeneficioVantajoso'] === []
                && str_contains($request->body(), '"dadosReajuste":{}') && ! array_key_exists('transito', $body['dadosProcesso']);
        });

        $cause = $this->create($this->a, 'VALOR_CAUSA', self::arrears());
        $this->execute($this->runQueued($this->a, $cause));
        $this->a['client']->get("/rgps-calculations/$cause")->assertOk()
            ->assertJsonPath('summary.label', 'Valor da causa acima do limite do JEF')->assertJsonPath('summary.value', '97000.12')->assertJsonPath('pdfs', []);
        Http::assertSent(fn (Request $request) => str_ends_with($request->url(), '/valor-causa') && ! array_key_exists('citacao', $request->data()['dadosProcesso']));
    }

    public function test_meus_calculos_junta_atualizacao_judicial_e_previdenciarios(): void
    {
        $debt = $this->a['client']->post('/calculations', ['input' => [
            'description' => 'Débito de aluguel', 'updateDate' => '2026-10-01', 'index' => 'NONE', 'deflate' => false, 'interest' => ['kind' => 'NONE'],
            'penalty' => ['kind' => 'NONE'], 'attorneyFee' => ['kind' => 'NONE'], 'article523' => 'NONE', 'freeField' => null,
            'items' => [['seq' => 1, 'date' => '2026-01-01', 'value' => '1000.00', 'interestFrom' => null, 'description' => 'Principal', 'kind' => 'DEBIT']],
        ]]);
        $this->assertSame(201, $debt->status(), $debt->getContent());
        $rgps = $this->create($this->a, 'ATRASADOS', self::arrears());
        $all = $this->a['client']->get('/saved-calculations')->assertOk()->json();
        $this->assertSame(2, $all['total']);
        $this->assertEqualsCanonicalizing(['DEBT', 'ATRASADOS'], array_column($all['items'], 'type'));
        $this->assertSame([$rgps], array_column($this->a['client']->get('/saved-calculations?type=ATRASADOS')->json('items'), 'id'));
        $this->assertSame(['Atualização judicial'], array_column($this->a['client']->get('/saved-calculations?type=DEBT')->json('items'), 'typeLabel'));
        $this->assertSame(1, $this->a['client']->get('/saved-calculations?q=aluguel')->json('total'));
        $this->assertSame(0, $this->b['client']->get('/saved-calculations')->json('total'));
    }

    public function test_leitura_do_cnis_volta_so_para_quem_enviou(): void
    {
        $this->integration();
        Queue::fake();
        $r = $this->a['client']->upload('/rgps/readings/cnis', 'file', "%PDF-1.4\n% cnis\n", 'cnis.pdf');
        $this->assertSame(202, $r->status(), $r->getContent());
        $id = $r->json('id');
        $job = null;
        Queue::assertPushed(HandlerJob::class, function (HandlerJob $j) use (&$job) {
            return $j->jobName === RgpsToolsService::READING_JOB && ($job = $j);
        });
        $this->a['client']->get("/rgps/readings/$id")->assertOk()->assertJsonPath('state', 'running');
        Http::fake([self::BASE.'/rgps/api/v1/documentos/cnis/ler' => Http::response(self::ok(['dadosSegurado' => ['nome' => 'Segurado', 'cpf' => '000', 'mae' => 'Mãe', 'nit' => '1', 'nascimento' => '1960-05-10'], 'periodosContribuicao' => [], 'salariosAnoCivil' => []]))]);
        app(JobsService::class)->execute($job->jobId, $job->jobName, $job->data, 0, 4, []);
        $this->a['client']->get("/rgps/readings/$id")->assertOk()->assertJsonPath('state', 'done')->assertJsonPath('result.dadosSegurado.nascimento', '1960-05-10');
        $other = $this->addMember($this->a['tenant']->id, 'COLLABORATOR');
        $other['client']->get("/rgps/readings/$id")->assertStatus(404);
        $this->b['client']->get("/rgps/readings/$id")->assertStatus(404);
        // Formato que a leitura não aceita.
        $this->a['client']->upload('/rgps/readings/pap', 'file', '{"a":1}', 'dados.json')->assertStatus(422);
    }

    public function test_pesquisa_de_tempo_especial_e_tabelas_publicas(): void
    {
        $this->a['client']->get('/rgps/special-time?termo=ruido')->assertStatus(422)->assertJsonPath('error.code', 'RGPS_INTEGRATION_OFF');
        $this->integration();
        Http::fake([
            self::BASE.'/rgps/api/v1/enquadramentos-tempo-especial*' => Http::response(['status' => 'ok', 'code' => '200', 'messages' => [], 'result' => [['entrada' => ['id' => 'x'], 'pontuacao' => 1, 'campos' => ['nome']]], 'page-info' => ['current' => 1, 'last' => 1, 'size' => 20, 'count' => 1]]),
            self::BASE.'/indices/api/v1/reajuste*' => Http::response(['status' => 'ok', 'code' => '200', 'messages' => [], 'result' => [['competencia' => '2026-01', 'integral' => 1.0521]]]),
        ]);
        $this->a['client']->get('/rgps/special-time?termo=ruido-'.self::uid().'&decretos=decreto-3048&tipos=AGENTE_NOCIVO')->assertOk()->assertJsonPath('page.count', 1);
        Http::assertSent(fn (Request $request) => str_contains($request->url(), 'enquadramentos-tempo-especial') && str_contains(urldecode($request->url()), 'page=size:20,page:1') && $request->hasHeader('x-api-key'));
        $this->a['client']->get('/rgps/special-time?decretos=decreto-9999')->assertStatus(422);
        $this->a['client']->get('/rgps/tables/reajuste?competenciaInicial=2026-01')->assertOk()->assertJsonPath('items.0.integral', 1.0521);
        // Tabela pública: sem a chave no cabeçalho.
        Http::assertSent(fn (Request $request) => str_contains($request->url(), '/indices/api/v1/reajuste') && ! $request->hasHeader('x-api-key'));
        $this->a['client']->get('/rgps/tables/tabua')->assertStatus(422);
    }

    public function test_super_admin_salva_a_chave_cifrada_liga_e_testa(): void
    {
        app(SettingsService::class)->remove(FabricaSettings::SETTING);
        $sa = $this->createSuperAdmin('SUPER_ADMIN', ['PLATFORM']);
        $sa['client']->get('/superadmin/integrations/fabrica-calculos')->assertOk()->assertJsonPath('source', null)->assertJsonPath('enabled', false);
        $sa['client']->put('/superadmin/integrations/fabrica-calculos', ['apiKey' => 'curta'])->assertStatus(422);
        $view = $sa['client']->put('/superadmin/integrations/fabrica-calculos', ['apiKey' => ' chave-real-0123456789abcdef9999 '])->assertOk()->json();
        $this->assertSame(['db', true, true, '••••9999'], [$view['source'], $view['enabled'], $view['active'], $view['keyMasked']]);
        $stored = GlobalSetting::admin()->find(FabricaSettings::SETTING)->value;
        $this->assertStringNotContainsString('chave-real', json_encode($stored));
        $this->assertSame('chave-real-0123456789abcdef9999', Crypto::decrypt($stored['apiKeyEnc']));

        $sa['client']->put('/superadmin/integrations/fabrica-calculos/enabled', ['enabled' => false])->assertNotFound();
        Http::fake([self::BASE.'/rgps/api/v1/enquadramentos-tempo-especial*' => Http::response(['status' => 'ok', 'code' => '200', 'messages' => [], 'result' => [], 'page-info' => ['current' => 1, 'last' => 1, 'size' => 1, 'count' => 0]])]);
        $sa['client']->post('/superadmin/integrations/fabrica-calculos/test')->assertOk()->assertJsonPath('ok', true);
        // Sem o User-Agent do Orvya, a borda da Fábrica segura o pedido até o tempo esgotar.
        Http::assertSent(fn (Request $request) => str_contains($request->url(), 'enquadramentos-tempo-especial') && $request->hasHeader('User-Agent', FabricaClient::USER_AGENT));
        $item = collect($sa['client']->get('/superadmin/integrations/overview')->json('items'))->firstWhere('key', 'fabrica-calculos');
        $this->assertSame(['active', 'Painel'], [$item['state'], $item['sourceLabel']]);

        $this->a['client']->get('/rgps/status')->assertOk()->assertJsonPath('active', true)->assertJsonPath('message', null);
        // Outra área do painel não chega à integração.
        $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS'])['client']->get('/superadmin/integrations/fabrica-calculos')->assertStatus(403);
        $sa['client']->del('/superadmin/integrations/fabrica-calculos')->assertOk()->assertJsonPath('source', null);
    }
}
