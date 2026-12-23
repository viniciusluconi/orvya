<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Jobs\HandlerJob;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Core\Shared\Calc\Presentation\Defaults;
use App\Core\Support\Crypto;
use App\Models\Contact;
use App\Models\DebtCalculationResult;
use App\Models\GlobalSetting;
use App\Models\IndexSyncJob;
use App\Models\MonetaryIndex;
use App\Models\MonetaryIndexValue;
use App\Models\MonetaryIndexValueHistory;
use App\Models\RgpsCalculation;
use App\Modules\Calculations\CalculationCancellation;
use App\Modules\Calculations\CalculationRuntime;
use App\Modules\Calculations\CalculationsService;
use App\Modules\Calculations\Connectors\SourceHttp;
use App\Modules\Calculations\Derive;
use App\Modules\Calculations\Stale;
use App\Modules\Calculations\Sync;
use App\Modules\Rgps\FabricaSettings;
use App\Modules\Rgps\RgpsCalculationsService;
use App\Modules\Rgps\RgpsCatalog;
use App\Modules\Rgps\RgpsToolsService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Sleep;
use Tests\TestCase;

/** Listas de cálculos, índices oficiais e servidor da integração previdenciária. */
class Lote03IndicesTest extends TestCase
{
    private const BASE = 'https://fabrica-de-calculos.app.trf3.jus.br';

    private array $a;

    /** @var array<string, mixed>|null */
    private ?array $settingBefore = null;

    protected function setUp(): void
    {
        parent::setUp();
        SourceHttp::$hostDownUntil = [];
        Sleep::fake();
        $this->a = $this->createTenantWithOwner();
        $this->settingBefore = GlobalSetting::admin()->find(FabricaSettings::SETTING)?->value;
    }

    protected function tearDown(): void
    {
        $settings = app(SettingsService::class);
        $this->settingBefore === null ? $settings->remove(FabricaSettings::SETTING) : $settings->set(FabricaSettings::SETTING, $this->settingBefore);
        Carbon::setTestNow();
        Sleep::fake(false);
        parent::tearDown();
    }

    private static function debt(array $overrides = []): array
    {
        return array_replace(Defaults::defaultInput('2026-10-01'), [
            'description' => 'Débito de teste', 'index' => 'NONE', 'interest' => ['kind' => 'NONE'],
            'items' => [['seq' => 1, 'date' => '2026-01-01', 'value' => '1000.00', 'interestFrom' => null, 'description' => 'Principal', 'kind' => 'DEBIT']],
        ], $overrides);
    }

    private static function benefits(array $overrides = []): array
    {
        return array_replace([
            'dataApuracao' => '2026-11-01',
            'dadosSegurado' => ['nascimento' => '1960-05-10', 'sexo' => 'M', 'tipo' => 'COMUM'],
            'opcoesContagem' => ['especie' => 42],
            'periodosContribuicao' => [['dataInicial' => '1985-01-01', 'dataFinal' => '2019-11-13', 'descricao' => 'Empresa A', 'salarios' => []]],
        ], $overrides);
    }

    private function debtId(array $extra = [], array $input = []): string
    {
        $r = $this->a['client']->post('/calculations', ['input' => self::debt($input)] + $extra);
        $this->assertSame(201, $r->status(), $r->getContent());

        return $r->json('id');
    }

    private function rgpsId(array $extra = [], array $input = []): string
    {
        $r = $this->a['client']->post('/rgps-calculations', $extra + ['kind' => 'BENEFICIOS', 'description' => 'Benefício de teste', 'input' => self::benefits($input), 'options' => ['calcularRmi' => true]]);
        $this->assertSame(201, $r->status(), $r->getContent());

        return $r->json('id');
    }

    private function integration(): void
    {
        app(SettingsService::class)->set(FabricaSettings::SETTING, ['apiKeyEnc' => Crypto::encrypt('chave-de-teste-0123456789abcdef'), 'apiKeyLast4' => 'cdef']);
    }

    private function queued(string $name): HandlerJob
    {
        $job = null;
        Queue::assertPushed(HandlerJob::class, function (HandlerJob $j) use ($name, &$job) {
            return $j->jobName === $name && ($job = $j);
        });

        return $job;
    }

    private function execute(HandlerJob $job, int $attempt = 0): void
    {
        app(JobsService::class)->execute($job->jobId, $job->jobName, $job->data, $attempt, $job->tries, $job->opts);
    }

    private static function ok(array $result): array
    {
        return ['status' => 'ok', 'code' => '200', 'messages' => [], 'result' => $result, 'demonstrativoPdf' => ['conteudoBase64' => base64_encode("%PDF-1.4\n% teste\n"), 'nomeArquivo' => 'demonstrativo.pdf', 'paginas' => 1]];
    }

    /** Cálculo de benefícios pronto, com a RMI de R$ 3.456,78 e os dois demonstrativos. */
    private function computedRgps(array $extra = []): string
    {
        $this->integration();
        $id = $this->rgpsId($extra);
        Http::fake([
            self::BASE.'/rgps/api/v1/calculos-tempo*' => Http::response(self::ok(['beneficios' => ['cumpridos' => []]])),
            self::BASE.'/rgps/api/v1/calculos-rmi*' => Http::response(self::ok([['maiorRmi' => 3456.78]])),
        ]);
        Queue::fake();
        $this->a['client']->post("/rgps-calculations/$id/run")->assertOk();
        $this->execute($this->queued(RgpsCalculationsService::JOB));
        $this->a['client']->get("/rgps-calculations/$id")->assertOk()->assertJsonPath('status', 'COMPUTED');

        return $id;
    }

    private function trashedContact(): Contact
    {
        return Contact::admin()->create(['tenantId' => $this->a['tenant']->id, 'name' => 'Fulano '.self::uid(), 'kind' => 'PERSON', 'createdById' => $this->a['user']->id]);
    }

    public function test_feriado_sem_cotacao_nao_interrompe_a_cobertura_da_serie_diaria(): void
    {
        // Natal numa sexta e Ano-Novo numa sexta: a última cotação é a de quinta e não falta nenhum dia útil.
        $this->assertSame('2026-12-27', Derive::dailyCoveredThrough('2026-12-24', '2026-12-28'));
        $this->assertSame('2027-01-03', Derive::dailyCoveredThrough('2026-12-31', '2027-01-04'));
        // Carnaval (segunda e terça) emendado com o fim de semana; feriado no meio da semana.
        $this->assertSame('2026-02-17', Derive::dailyCoveredThrough('2026-02-13', '2026-02-18'));
        $this->assertSame('2026-04-21', Derive::dailyCoveredThrough('2026-04-20', '2026-04-22'));
        // Consciência Negra só é feriado nacional de 2024 em diante.
        $this->assertSame('2023-11-19', Derive::dailyCoveredThrough('2023-11-17', '2023-11-21'));
        // Dia útil sem cotação continua sendo buraco, e o próprio dia nunca é dado como coberto.
        $this->assertSame('2026-12-23', Derive::dailyCoveredThrough('2026-12-23', '2026-12-28'));
        $this->assertSame('2026-12-24', Derive::dailyCoveredThrough('2026-12-24', '2026-12-25'));
    }

    public function test_mes_que_termina_em_feriado_e_fim_de_semana_fecha_o_cdi_mensal(): void
    {
        $before = MonetaryIndex::admin()->whereIn('code', ['CDI_DIARIO', 'CDI_MENSAL'])->get(['code', 'firstDate', 'coveredThrough'])->map->getRawOriginal()->all();
        try {
            foreach (['CDI_DIARIO' => '2024-03-01', 'CDI_MENSAL' => '2024-03-01'] as $code => $first) {
                MonetaryIndexValue::admin()->where('indexCode', $code)->delete();
                MonetaryIndexValueHistory::admin()->where('indexCode', $code)->delete();
                MonetaryIndex::admin()->where('code', $code)->update(['firstDate' => $first, 'coveredThrough' => null]);
            }
            Http::fake(['api.bcb.gov.br/dados/serie/bcdata.sgs.12/*' => Http::response('[{"data":"27/03/2024","valor":"0.05"},{"data":"28/03/2024","valor":"0.05"}]', 200, ['Content-Type' => 'application/json'])]);
            Http::preventStrayRequests();
            // Segunda, 01/04/2024: 29/03 foi Sexta-feira Santa.
            Carbon::setTestNow('2024-04-01T12:00:00Z');
            $this->assertTrue(CalculationRuntime::withCalculationRuntime([], static fn () => Sync::syncSeries('CDI_DIARIO', 'MANUAL')));
            $covered = static fn (string $code) => MonetaryIndex::admin()->findOrFail($code)->coveredThrough?->format('Y-m-d');
            $this->assertSame('2024-03-31', $covered('CDI_DIARIO'));
            $this->assertSame('2024-03-31', $covered('CDI_MENSAL'));
        } finally {
            foreach (['CDI_DIARIO', 'CDI_MENSAL'] as $code) {
                MonetaryIndexValue::admin()->where('indexCode', $code)->delete();
                MonetaryIndexValueHistory::admin()->where('indexCode', $code)->delete();
            }
            foreach ($before as $row) {
                MonetaryIndex::admin()->where('code', $row['code'])->update(['firstDate' => $row['firstDate'], 'coveredThrough' => null]);
            }
        }
    }

    public function test_rascunho_alterado_nao_mostra_o_total_do_resultado_anterior(): void
    {
        $c = $this->a['client'];
        $id = $this->debtId();
        $c->post("/calculations/$id/run")->assertCreated();
        $c->get('/calculations')->assertJsonPath('items.0.grandTotalDisplay', '1000.00');
        $c->get('/saved-calculations')->assertJsonPath('items.0.summaryLabel', 'Total')->assertJsonPath('items.0.summaryValue', '1000.00');
        $changed = self::debt();
        $changed['items'][0]['value'] = '50000.00';
        $c->put("/calculations/$id", ['input' => $changed])->assertOk();
        $c->get('/calculations')->assertJsonPath('items.0.status', 'DRAFT')->assertJsonPath('items.0.grandTotalDisplay', null)->assertJsonPath('items.0.results', []);
        $c->get('/saved-calculations')->assertJsonPath('items.0.status', 'DRAFT')->assertJsonPath('items.0.summaryLabel', null)->assertJsonPath('items.0.summaryValue', null);
    }

    public function test_beneficio_em_rascunho_ou_com_falha_nao_mostra_o_resultado_nem_entrega_o_demonstrativo_anterior(): void
    {
        $c = $this->a['client'];
        $id = $this->computedRgps();
        $c->get('/saved-calculations')->assertJsonPath('items.0.summaryValue', '3456.78');
        $c->put("/rgps-calculations/$id", ['kind' => 'BENEFICIOS', 'description' => 'Benefício de teste', 'input' => self::benefits(['dataApuracao' => '2026-10-01']), 'options' => ['calcularRmi' => true]])->assertOk();
        $assertHidden = function (string $status) use ($c, $id) {
            $c->get('/saved-calculations')->assertJsonPath('items.0.status', $status)->assertJsonPath('items.0.summaryLabel', null)->assertJsonPath('items.0.summaryValue', null);
            $c->get('/rgps-calculations')->assertJsonPath('items.0.status', $status)->assertJsonPath('items.0.summaryLabel', null)->assertJsonPath('items.0.summaryValue', null);
            $c->get("/rgps-calculations/$id")->assertOk()->assertJsonPath('status', $status)->assertJsonPath('summary', null)->assertJsonPath('pdfs', []);
            $c->get("/rgps-calculations/$id/pdf/tempo")->assertStatus(409)->assertJsonPath('error.message', 'Calcule antes de gerar o PDF.');
            $c->post("/rgps-calculations/$id/save-pdf/tempo")->assertStatus(409);
        };
        $assertHidden('DRAFT');
        RgpsCalculation::admin()->where('id', $id)->update(['status' => 'FAILED']);
        $assertHidden('FAILED');
    }

    public function test_pdfs_de_calculos_salvos_nao_param_no_decimo_primeiro(): void
    {
        $engine = new class extends EngineClient
        {
            public function __construct() {}

            public function binary(string $path, array $payload = [], int $timeout = 120): string
            {
                return '%PDF-1.4';
            }
        };
        $this->app->instance(EngineClient::class, $engine);
        $c = $this->a['client'];
        $id = $this->debtId();
        $c->post("/calculations/$id/run")->assertCreated();
        // Uma página inteira da lista (100) de uma vez.
        $status = [];
        for ($i = 0; $i < 100; $i++) {
            $status[] = $c->get("/calculations/$id/pdf")->getStatusCode();
        }
        $this->assertSame([200 => 100], array_count_values($status));
        // A simulação, que refaz o cálculo a cada pedido, segue limitada a 10 por minuto.
        $status = [];
        for ($i = 0; $i < 11; $i++) {
            $status[] = $c->post('/calculations/pdf', self::debt())->getStatusCode();
        }
        $this->assertSame([201 => 10, 429 => 1], array_count_values($status));
    }

    public function test_calculo_com_a_pessoa_na_lixeira_segue_editavel_e_duplicavel(): void
    {
        $c = $this->a['client'];
        $kept = $this->trashedContact();
        $other = $this->trashedContact();
        $debt = $this->debtId(['contactId' => $kept->id]);
        $rgps = $this->rgpsId(['contactId' => $kept->id]);
        Contact::admin()->whereIn('id', [$kept->id, $other->id])->update(['deletedAt' => Carbon::now()]);

        $r = $c->put("/calculations/$debt", ['input' => self::debt(['description' => 'Novo texto']), 'contactId' => $kept->id]);
        $this->assertSame(200, $r->status(), $r->getContent());
        $c->get("/calculations/$debt")->assertJsonPath('contact.id', $kept->id)->assertJsonPath('input.description', 'Novo texto');
        $c->post("/calculations/$debt/duplicate")->assertCreated();
        $body = ['kind' => 'BENEFICIOS', 'input' => self::benefits()];
        $c->put("/rgps-calculations/$rgps", $body + ['contactId' => $kept->id])->assertOk();

        // Só o vínculo que já é do registro: outra pessoa na lixeira, ou um cálculo novo, continuam recusados.
        $c->put("/calculations/$debt", ['input' => self::debt(), 'contactId' => $other->id])->assertStatus(422);
        $c->post('/calculations', ['input' => self::debt(), 'contactId' => $kept->id])->assertStatus(422);
        $c->put("/rgps-calculations/$rgps", $body + ['contactId' => $other->id])->assertStatus(422);
        $c->post('/rgps-calculations', $body + ['contactId' => $kept->id])->assertStatus(422);
    }

    public function test_agendamento_com_atualizacao_em_andamento_termina_sem_falha(): void
    {
        $jobs = app(JobsService::class);
        Db::adminTx(function () use ($jobs) {
            Db::admin()->statement('SELECT pg_advisory_xact_lock(734271098)');
            $this->assertSame(['ok' => true, 'failed' => [], 'busy' => true], $jobs->runNow('calculations.indices.tick'));
            // O pedido manual precisa do erro: é ele que faz a fila tentar de novo.
            try {
                $jobs->runNow('calculations.indices.sync', ['code' => 'IGP_M']);
                $this->fail('o pedido manual deveria avisar que há uma atualização em andamento');
            } catch (AppError $e) {
                $this->assertSame('INDEX_SYNC_BUSY', $e->errorCode);
            }
        });
    }

    public function test_encerramento_do_worker_nao_aparece_como_fonte_fora_do_ar(): void
    {
        Http::fake(['*' => Http::response('[]', 200, ['content-type' => 'application/json'])]);
        $sync = static function (int $abortAt): string {
            $signal = new CalculationCancellation;
            $checks = 0;
            $assert = static function () use ($signal, &$checks, $abortAt) {
                if (++$checks === $abortAt) {
                    $signal->abort();
                }
            };
            CalculationRuntime::withCalculationRuntime(['signal' => $signal, 'assert' => $assert], static fn () => Sync::syncSeries('IGP_M', 'SCHEDULE'));
            $job = IndexSyncJob::admin()->where('indexCode', 'IGP_M')->orderByDesc('startedAt')->first();

            return $job->status.': '.$job->error;
        };
        MonetaryIndex::admin()->where('code', 'IGP_M')->update(['coveredThrough' => '2026-10-31']);
        try {
            $this->assertSame('FAILED: Execução interrompida; será retomada pela próxima atualização.', $sync(1));
        } finally {
            MonetaryIndex::admin()->where('code', 'IGP_M')->update(['coveredThrough' => null]);
        }
    }

    public function test_revisao_do_indice_nao_conta_como_edicao_do_calculo(): void
    {
        $c = $this->a['client'];
        $id = $this->debtId();
        $c->post("/calculations/$id/run")->assertCreated();
        $this->usesIpca($id);
        $before = $c->get("/calculations/$id")->json('updatedAt');
        usleep(20_000);
        Db::adminTx(static fn () => Stale::markStale('IPCA', '2026-01-01'));
        $c->get("/calculations/$id")->assertJsonPath('status', 'STALE')->assertJsonPath('updatedAt', $before);
        // Quem estava com a tela aberta salva sem o aviso de "outra sessão".
        $changed = self::debt();
        $changed['items'][0]['value'] = '2000.00';
        $r = $c->put("/calculations/$id", ['input' => $changed, 'expectedUpdatedAt' => $before]);
        $this->assertSame(200, $r->status(), $r->getContent());
    }

    public function test_revisao_durante_o_calculo_grava_o_resultado_como_desatualizado(): void
    {
        MonetaryIndex::admin()->where('code', 'IPCA')->update(['firstDate' => '2026-01-01', 'coveredThrough' => '2026-10-31']);
        MonetaryIndexValue::admin()->where('indexCode', 'IPCA')->delete();
        for ($m = 1; $m <= 10; $m++) {
            MonetaryIndexValue::upsertOne(['indexCode' => 'IPCA', 'refDate' => sprintf('2026-%02d-01', $m)], ['value' => '1', 'sourceRef' => 'TEST'], ['value' => '1'], 'admin');
        }
        $service = new class(app(AuditService::class), app(PlanLimitsService::class), app(StorageService::class), app(RateLimitService::class), app(EngineClient::class)) extends CalculationsService
        {
            public bool $revise = false;

            public function compute(mixed $body): array
            {
                $response = parent::compute($body);
                if ($this->revise) {
                    // A série é revisada entre o cálculo e a gravação do resultado.
                    Db::adminTx(static function () {
                        MonetaryIndex::admin()->where('code', 'IPCA')->update(['seriesVersion' => Db::admin()->raw('"seriesVersion" + 1')]);
                        Stale::markStale('IPCA', '2026-05-01');
                    });
                }

                return $response;
            }
        };
        $this->app->instance(CalculationsService::class, $service);
        $c = $this->a['client'];
        $id = $this->debtId([], ['index' => 'IPCA']);
        $c->post("/calculations/$id/run")->assertCreated();
        $c->get("/calculations/$id")->assertJsonPath('status', 'COMPUTED');
        $service->revise = true;
        $r = $c->post("/calculations/$id/run");
        $this->assertSame(201, $r->status(), $r->getContent());
        $c->get("/calculations/$id")->assertJsonPath('status', 'STALE');
    }

    /** Resultado mais recente apurado com o IPCA, para a revisão da série alcançar o cálculo. */
    private function usesIpca(string $id): void
    {
        $new = DebtCalculationResult::admin()->where('calculationId', $id)->firstOrFail()->replicate();
        $new->setConnection('admin');
        $new->id = 'r'.self::uid().self::uid();
        $new->computedAt = Carbon::now()->addSecond();
        $new->indexVersions = ['IPCA' => 1];
        $new->save();
    }

    public function test_mudar_so_a_descricao_ou_o_vinculo_mantem_o_resultado_da_atualizacao_judicial(): void
    {
        $c = $this->a['client'];
        $contact = $this->trashedContact();
        $id = $this->debtId();
        $c->post("/calculations/$id/run")->assertCreated();
        $c->put("/calculations/$id", ['input' => self::debt(['description' => 'Novo título']), 'contactId' => $contact->id])->assertOk();
        $c->get("/calculations/$id")->assertJsonPath('status', 'COMPUTED')->assertJsonPath('contact.id', $contact->id)
            ->assertJsonPath('input.description', 'Novo título')->assertJsonPath('lastResult.result.summary.grandTotalDisplay', '1000.00')
            // A memória e o PDF saem com o título atual.
            ->assertJsonPath('lastResult.input.description', 'Novo título');
        $this->assertStringContainsString(rawurlencode('Novo título'), (string) $c->get("/calculations/$id/pdf")->headers->get('content-disposition'));
        // Desatualizado pela revisão do índice continua desatualizado.
        $this->usesIpca($id);
        Db::adminTx(static fn () => Stale::markStale('IPCA', '2026-01-01'));
        $c->put("/calculations/$id", ['input' => self::debt(['description' => 'Outro título'])])->assertOk();
        $c->get("/calculations/$id")->assertJsonPath('status', 'STALE');
        // Dado do cálculo alterado, mesmo que só o texto de uma parcela (sai na memória): volta a rascunho.
        $changed = self::debt(['description' => 'Outro título']);
        $changed['items'][0]['description'] = '01';
        $c->put("/calculations/$id", ['input' => $changed])->assertOk();
        $c->get("/calculations/$id")->assertJsonPath('status', 'DRAFT')->assertJsonPath('lastResult', null);
        $c->post("/calculations/$id/run")->assertCreated();
        $changed['items'][0]['description'] = '1';
        $c->put("/calculations/$id", ['input' => $changed])->assertOk();
        $c->get("/calculations/$id")->assertJsonPath('status', 'DRAFT');
    }

    public function test_regras_completas_relidas_do_banco_contam_como_os_mesmos_dados(): void
    {
        $c = $this->a['client'];
        $input = self::debt([
            'interest' => ['kind' => 'COUNTING', 'ratePct' => '1.5', 'period' => 'MONTH', 'proRata' => true],
            'penalty' => ['percent' => '2.0', 'onInterest' => true],
            'attorneyFee' => ['type' => 'PERCENT', 'value' => '10', 'onPenalty' => true],
            'freeField' => ['description' => 'Custas', 'value' => '35.5'],
            'items' => [
                ['date' => '2026-03-01', 'value' => '200', 'interestFrom' => '2026-04-01', 'description' => '', 'kind' => 'COST'],
                ['date' => '2026-01-01', 'value' => '1000.5', 'interestFrom' => null, 'description' => 'Principal', 'kind' => 'DEBIT'],
            ],
        ]);
        $r = $c->post('/calculations', ['input' => $input]);
        $this->assertSame(201, $r->status(), $r->getContent());
        $id = $r->json('id');
        $run = $c->post("/calculations/$id/run");
        $this->assertSame(201, $run->status(), $run->getContent());
        // A tela reenvia o que recebeu do servidor, com a descrição nova.
        $saved = $c->get("/calculations/$id")->json('input');
        foreach ([$input, $saved] as $same) {
            $c->put("/calculations/$id", ['input' => ['description' => 'Título '.self::uid()] + $same])->assertOk();
            $c->get("/calculations/$id")->assertJsonPath('status', 'COMPUTED');
        }
    }

    public function test_mudar_so_a_descricao_ou_o_vinculo_mantem_o_resultado_do_beneficio(): void
    {
        $c = $this->a['client'];
        $contact = $this->trashedContact();
        $id = $this->computedRgps();
        $saved = $c->get("/rgps-calculations/$id")->json();
        $body = ['kind' => 'BENEFICIOS', 'description' => 'Novo título', 'contactId' => $contact->id, 'input' => $saved['input'], 'options' => $saved['options']];
        $c->put("/rgps-calculations/$id", $body)->assertOk();
        $c->get("/rgps-calculations/$id")->assertJsonPath('status', 'COMPUTED')->assertJsonPath('description', 'Novo título')
            ->assertJsonPath('contact.id', $contact->id)->assertJsonPath('summary.value', '3456.78')->assertJsonCount(2, 'pdfs');
        // Opção do cálculo alterada: volta a rascunho.
        $c->put("/rgps-calculations/$id", ['options' => ['calcularRmi' => false]] + $body)->assertOk();
        $c->get("/rgps-calculations/$id")->assertJsonPath('status', 'DRAFT')->assertJsonPath('result', null);
    }

    public function test_historico_da_serie_derivada_mostra_as_execucoes_da_serie_de_origem(): void
    {
        $sa = $this->createSuperAdmin()['client'];
        $jobs = array_map(static fn (array $j) => IndexSyncJob::admin()->create($j + ['status' => 'UPDATED'])->id, [
            ['indexCode' => 'CDI_DIARIO', 'trigger' => 'MANUAL'], ['indexCode' => 'IPCA_15', 'trigger' => 'MANUAL'], ['indexCode' => 'IPCA_E', 'trigger' => 'BACKFILL'],
        ]);
        try {
            $ids = static fn (string $code) => array_column($sa->get('/superadmin/calculation-indices/jobs?code='.$code)->assertOk()->json('items'), 'id');
            $this->assertContains($jobs[0], $ids('CDI_MENSAL'));
            // IPCA-E: a carga única é da própria série; as demais vêm do IPCA-15.
            $this->assertContains($jobs[1], $ids('IPCA_E'));
            $this->assertContains($jobs[2], $ids('IPCA_E'));
            $this->assertNotContains($jobs[2], $ids('IPCA_15'));
        } finally {
            IndexSyncJob::admin()->whereIn('id', $jobs)->delete();
        }
    }

    public function test_duplica_calculo_com_descricao_cheia_de_emojis(): void
    {
        $c = $this->a['client'];
        $id = $this->debtId([], ['description' => str_repeat('😀', 200)]);
        $r = $c->post("/calculations/$id/duplicate");
        $this->assertSame(201, $r->status(), $r->getContent());
        $this->assertSame(str_repeat('😀', 196).' (cópia)', $c->get('/calculations/'.$r->json('id'))->json('input.description'));
    }

    public function test_copia_de_beneficio_com_descricao_no_limite_segue_editavel_e_identificada(): void
    {
        $c = $this->a['client'];
        foreach ([['a', 400, 392], ['😀', 200, 196]] as [$letter, $full, $kept]) {
            $id = $this->rgpsId(['description' => str_repeat($letter, $full)]);
            $copy = $c->get('/rgps-calculations/'.$c->post("/rgps-calculations/$id/duplicate")->assertCreated()->json('id'))->json();
            $this->assertSame(str_repeat($letter, $kept).' (cópia)', $copy['description']);
            $r = $c->put('/rgps-calculations/'.$copy['id'], ['kind' => 'BENEFICIOS', 'description' => $copy['description'], 'input' => self::benefits()]);
            $this->assertSame(200, $r->status(), $r->getContent());
        }
    }

    public function test_salarios_fora_do_formato_apontam_o_periodo(): void
    {
        $this->integration();
        $period = self::benefits()['periodosContribuicao'][0];
        foreach (['x', 12, true] as $salaries) {
            $id = $this->rgpsId([], ['periodosContribuicao' => [['salarios' => $salaries] + $period]]);
            $r = $this->a['client']->post("/rgps-calculations/$id/run");
            $this->assertSame(422, $r->status(), $r->getContent());
            $this->assertSame(['path' => 'input.periodosContribuicao.0.salarios', 'message' => 'Período 1: lista de salários inválida.'], $r->json('error.details.fieldErrors.0'));
        }
    }

    public function test_documento_de_leitura_que_nao_rodou_sai_do_armazenamento(): void
    {
        $this->integration();
        Queue::fake();
        $send = function (string $name): string {
            $this->assertSame(202, $this->a['client']->upload('/rgps/readings/cnis', 'file', "%PDF-1.4\n% cnis\n", $name)->status());
            $key = null;
            Queue::assertPushed(HandlerJob::class, function (HandlerJob $j) use ($name, &$key) {
                return $j->jobName === RgpsToolsService::READING_JOB && $j->data['name'] === $name && ($key = $j->data['key']);
            });

            return $key;
        };
        $key = $send('cnis.pdf');
        $storage = app(StorageService::class);
        $other = $storage->key($this->a['tenant']->id, 'documents', 'guardado.pdf');
        $storage->put($other, '%PDF-1.4', 'application/pdf');
        try {
            $this->assertContains(['name' => 'rgps.readings.sweep', 'pattern' => '25 4 * * *'], app(JobsService::class)->listCrons());
            // A leitura recente pode estar na fila: fica.
            app(JobsService::class)->runNow('rgps.readings.sweep');
            $this->assertNotNull($storage->size($key));
            Carbon::setTestNow(Carbon::now()->addHours(25));
            app(JobsService::class)->runNow('rgps.readings.sweep');
            $this->assertNull($storage->size($key));
            $this->assertNotNull($storage->size($other));
        } finally {
            $storage->remove($other);
        }
    }

    public function test_nova_tentativa_da_rmi_nao_refaz_o_tempo_e_espera_o_prazo_da_cota(): void
    {
        $this->integration();
        $id = $this->rgpsId();
        $quota = Http::response(['status' => 'error', 'code' => '429', 'messages' => [], 'result' => null], 429, ['Retry-After' => '45']);
        Http::fake([
            self::BASE.'/rgps/api/v1/calculos-tempo*' => Http::response(self::ok(['beneficios' => ['cumpridos' => []]])),
            self::BASE.'/rgps/api/v1/calculos-rmi*' => Http::sequence([$quota, $quota, Http::response(self::ok([['maiorRmi' => 3456.78]]))]),
        ]);
        Queue::fake();
        $this->a['client']->post("/rgps-calculations/$id/run")->assertOk();
        $tries = [];
        for ($n = 0; $n < 3; $n++) {
            $job = null;
            Queue::assertPushed(HandlerJob::class, function (HandlerJob $j) use (&$job) {
                $job = $j;

                return true;
            });
            $tries[] = [$job->tries, $job->delay];
            $this->execute($job);
        }
        // Cada espera é a pedida pela Fábrica, e o total de tentativas continua 6.
        $this->assertSame([[6, null], [5, 45], [4, 45]], $tries);
        $this->a['client']->get("/rgps-calculations/$id")->assertJsonPath('status', 'COMPUTED')->assertJsonPath('summary.value', '3456.78')->assertJsonCount(2, 'pdfs');
        $sent = Http::recorded()->map(static fn (array $pair) => str_contains($pair[0]->url(), 'calculos-tempo') ? 'tempo' : 'rmi')->countBy()->all();
        $this->assertSame(['tempo' => 1, 'rmi' => 3], $sent);
    }

    public function test_entrada_grande_demais_explica_o_limite_do_calculo(): void
    {
        $body = fn (int $size) => ['kind' => 'BENEFICIOS', 'input' => ['observacao' => str_repeat('x', $size)]];
        // Acima do limite e ainda dentro do corpo aceito pela API: a explicação é a do cálculo.
        $r = $this->a['client']->post('/rgps-calculations', $body(2_050_000));
        $this->assertSame(422, $r->status(), substr($r->getContent(), 0, 300));
        $this->assertSame('Os dados do cálculo passam do tamanho aceito (2 MB).', $r->json('error.details.fieldErrors.0.message'));
        $this->a['client']->post('/rgps-calculations', $body(1_900_000))->assertCreated();
        $this->assertLessThan(2 * 1024 * 1024, RgpsCatalog::INPUT_MAX_BYTES);
    }
}
