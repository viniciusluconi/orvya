<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Core\Shared\Calc\Presentation\Defaults;
use App\Models\Contact;
use App\Models\DebtCalculation;
use App\Models\DebtCalculationResult;
use App\Models\Document;
use App\Models\IndexSyncJob;
use App\Models\Matter;
use App\Models\MonetaryIndex;
use App\Models\MonetaryIndexValue;
use App\Models\MonetaryIndexValueHistory;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Modules\Calculations\CalculationIndicesService;
use App\Modules\Calculations\CalculationRuntime;
use App\Modules\Calculations\CalculationsService;
use App\Modules\Calculations\Connectors\SourceHttp;
use App\Modules\Calculations\Dates;
use App\Modules\Calculations\Seed;
use App\Modules\Calculations\Stale;
use App\Modules\Calculations\Sync;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;
use RuntimeException;
use Tests\TestCase;
use Throwable;

/** Porte de apps/api/test/calculations.api.test.ts. Fontes externas sempre com Http::fake; o PDF usa o serviço Node, salvo onde indicado. */
class CalculationsTest extends TestCase
{
    private array $a;

    private array $b;

    protected function setUp(): void
    {
        parent::setUp();
        SourceHttp::$hostDownUntil = [];
        Sleep::fake();
        $this->a = $this->createTenantWithOwner();
        $this->b = $this->createTenantWithOwner();
    }

    protected function tearDown(): void
    {
        Sleep::fake(false);
        parent::tearDown();
    }

    private static function input(array $overrides = []): array
    {
        return array_replace(Defaults::defaultInput('2026-10-01'), [
            'description' => 'Cálculo integrado',
            'index' => 'NONE',
            'interest' => ['kind' => 'NONE'],
            'items' => [['seq' => 1, 'date' => '2026-01-01', 'value' => '1000.00', 'interestFrom' => null, 'description' => 'Principal', 'kind' => 'DEBIT']],
        ], $overrides);
    }

    private function createCalc(?array $body = null): string
    {
        $r = $this->a['client']->post('/calculations', ['input' => $body ?? self::input()]);
        $this->assertSame(201, $r->status(), $r->getContent());

        return $r->json('id');
    }

    public function test_simula_salva_calcula_duplica_edita_exporta_pdf_e_exclui(): void
    {
        $c = $this->a['client'];
        $preview = $c->post('/calculations/compute', self::input());
        $this->assertSame(201, $preview->status(), $preview->getContent());
        $this->assertSame('1000.00', $preview->json('result.summary.grandTotalDisplay'));
        $id = $this->createCalc();
        $this->assertSame('DRAFT', $c->get("/calculations/$id")->json('status'));
        $this->assertSame(409, $c->get("/calculations/$id/pdf")->status());
        $run = $c->post("/calculations/$id/run");
        $this->assertSame(201, $run->status(), $run->getContent());
        $this->assertNotEmpty($run->json('resultId'));
        $detail = $c->get("/calculations/$id");
        $this->assertSame('COMPUTED', $detail->json('status'));
        $this->assertSame('1000.00', $detail->json('lastResult.result.summary.grandTotalDisplay'));
        $this->assertInstanceOf(\stdClass::class, json_decode($detail->getContent())->lastResult->indexVersions);

        $pdf = $c->get("/calculations/$id/pdf");
        $this->assertSame(200, $pdf->getStatusCode());
        $this->assertStringContainsString('application/pdf', $pdf->headers->get('content-type'));
        $this->assertStringStartsWith('%PDF', $pdf->getContent());
        $unsaved = $c->post('/calculations/pdf', self::input());
        $this->assertSame(201, $unsaved->getStatusCode());
        $this->assertStringContainsString('application/pdf', $unsaved->headers->get('content-type'));
        $this->assertStringContainsString('filename*=UTF-8', $unsaved->headers->get('content-disposition'));
        $this->assertStringContainsString('01-10-2026.pdf', $unsaved->headers->get('content-disposition'));

        $dup = $c->post("/calculations/$id/duplicate");
        $this->assertSame(201, $dup->status());
        $this->assertSame('DRAFT', $c->get('/calculations/'.$dup->json('id'))->json('status'));
        $this->assertSame('Cálculo integrado (cópia)', $c->get('/calculations/'.$dup->json('id'))->json('input.description'));
        $this->assertSame(200, $c->put("/calculations/$id", ['input' => self::input(['description' => 'Alterado', 'updateDate' => '2026-09-01'])])->status());
        $this->assertNull($c->get("/calculations/$id")->json('lastResult'));
        $this->assertSame(200, $c->del("/calculations/$id")->status());
        $this->assertSame(404, $c->get("/calculations/$id")->status());
    }

    public function test_lista_com_filtros_paginacao_e_total_do_ultimo_resultado(): void
    {
        $c = $this->a['client'];
        $id = $this->createCalc(self::input(['description' => 'Busca Única']));
        $c->post("/calculations/$id/run");
        $other = $this->createCalc(self::input(['description' => 'Outra']));
        $list = $c->get('/calculations?q=única');
        $this->assertSame(200, $list->status(), $list->getContent());
        $this->assertSame(1, $list->json('total'));
        $this->assertSame(25, $list->json('limit'));
        $item = $list->json('items.0');
        $this->assertSame($id, $item['id']);
        $this->assertSame('1000.00', $item['grandTotalDisplay']);
        $this->assertSame([['grandTotalDisplay' => '1000.00']], $item['results']);
        $this->assertTrue($item['canManage']);
        $this->assertNull($item['matter']);
        $this->assertSame('2026-10-01T00:00:00.000Z', $item['updateDate']);
        $this->assertArrayNotHasKey('matterId', $item);
        $this->assertSame(1, $c->get('/calculations?status=DRAFT')->json('total'));
        $this->assertSame(422, $c->get('/calculations?limit=500')->status());
        $indices = $c->get('/calculations/indices');
        $this->assertSame(200, $indices->status());
        $this->assertCount(13, $indices->json('items'));
        $this->assertSame('NONE', $indices->json('items.12.code'));
        $this->assertSame($other, $c->get('/calculations?status=DRAFT')->json('items.0.id'));
    }

    public function test_isola_calculos_resultados_vinculos_e_acoes_entre_escritorios(): void
    {
        $id = $this->createCalc();
        $this->assertSame(201, $this->a['client']->post("/calculations/$id/run")->status());
        $b = $this->b['client'];
        foreach ([$b->get("/calculations/$id"), $b->post("/calculations/$id/run"), $b->post("/calculations/$id/duplicate"), $b->get("/calculations/$id/pdf"), $b->post("/calculations/$id/save-pdf"), $b->del("/calculations/$id")] as $r) {
            $this->assertSame(404, $r->status(), $r->getContent());
        }
        $tenantB = $this->b['tenant']->id;
        Ctx::runAsTenant($tenantB, fn () => $this->assertSame(0, DebtCalculationResult::query()->where('calculationId', $id)->count()));
        $contact = Contact::admin()->create(['tenantId' => $tenantB, 'name' => 'Outro escritório', 'kind' => 'PERSON', 'createdById' => $this->b['user']->id]);
        $this->assertSame(422, $this->a['client']->post('/calculations', ['input' => self::input(), 'contactId' => $contact->id])->status());
        $failed = false;
        try {
            DebtCalculation::admin()->where('id', $id)->update(['contactId' => $contact->id]);
        } catch (Throwable) {
            $failed = true;
        }
        $this->assertTrue($failed, 'o banco deveria recusar vínculo de outro escritório');
    }

    public function test_impede_outro_autor_de_alterar_e_permite_ao_coordenador_gerenciar(): void
    {
        $id = $this->createCalc();
        $member = $this->addMember($this->a['tenant']->id, 'COLLABORATOR');
        $this->assertSame(200, $member['client']->get("/calculations/$id")->status());
        $this->assertSame(403, $member['client']->put("/calculations/$id", ['input' => self::input()])->status());
        $this->assertSame(403, $member['client']->post("/calculations/$id/run")->status());
        $this->assertSame(403, $member['client']->del("/calculations/$id")->status());
        $this->assertSame(200, $this->a['client']->put("/calculations/$id", ['input' => self::input()])->status());
    }

    public function test_oculta_calculos_de_processos_privados_e_respeita_somente_leitura(): void
    {
        $member = $this->addMember($this->a['tenant']->id, 'COLLABORATOR');
        $matter = Matter::admin()->create(['tenantId' => $this->a['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Privado', 'createdById' => $this->a['user']->id, 'responsibleId' => $this->a['user']->id, 'visibility' => 'PRIVATE']);
        $created = $this->a['client']->post('/calculations', ['input' => self::input(), 'matterId' => $matter->id]);
        $this->assertSame(201, $created->status(), $created->getContent());
        $id = $created->json('id');
        $this->assertSame(404, $member['client']->get("/calculations/$id")->status());
        $this->assertNotContains($id, array_column($member['client']->get('/calculations')->json('items'), 'id'));
        Tenant::admin()->where('id', $this->a['tenant']->id)->update(['status' => 'SUSPENDED']);
        $this->assertSame(403, $this->a['client']->post("/calculations/$id/run")->status());
    }

    public function test_salva_pdf_em_documentos_e_contabiliza_armazenamento(): void
    {
        $id = $this->createCalc();
        $this->a['client']->post("/calculations/$id/run");
        $tenantId = $this->a['tenant']->id;
        $before = (int) Tenant::admin()->findOrFail($tenantId)->storageUsedBytes;
        $r = $this->a['client']->post("/calculations/$id/save-pdf");
        $this->assertSame(201, $r->status(), $r->getContent());
        $doc = Document::admin()->where('tenantId', $tenantId)->findOrFail($r->json('documentId'));
        $this->assertSame('application/pdf', $doc->mimeType);
        // Data de atualização no formato brasileiro na descrição e no nome do arquivo (sem a barra, que não vale em arquivo).
        $this->assertSame('Cálculo integrado - 01/10/2026', $doc->description);
        $this->assertSame('Cálculo integrado - 01-10-2026.pdf', $doc->fileName);
        $this->assertStringStartsWith("tenants/$tenantId/", $doc->storageKey);
        $this->assertSame((int) $doc->sizeBytes, (int) Tenant::admin()->findOrFail($tenantId)->storageUsedBytes - $before);
        $this->assertSame(404, $this->b['client']->get('/documents/'.$doc->id)->status());
    }

    public function test_remove_pdf_orfao_se_a_transacao_do_documento_falhar(): void
    {
        $id = $this->createCalc();
        $this->a['client']->post("/calculations/$id/run");
        $tenantId = $this->a['tenant']->id;
        $before = (int) Tenant::admin()->findOrFail($tenantId)->storageUsedBytes;
        $storage = new class(app(SettingsService::class)) extends StorageService
        {
            public int $removed = 0;

            public function remove(string $key, ?array $at = null): void
            {
                $this->removed++;
            }
        };
        $this->app->instance(StorageService::class, $storage);
        $this->partialMock(AuditService::class, fn ($m) => $m->shouldReceive('log')->once()->andThrow(new RuntimeException('Falha de auditoria simulada')));
        $this->assertSame(500, $this->a['client']->post("/calculations/$id/save-pdf")->status());
        $this->assertSame(1, $storage->removed);
        $this->assertSame($before, (int) Tenant::admin()->findOrFail($tenantId)->storageUsedBytes);
    }

    public function test_retorna_erros_de_validacao_e_ausencia_de_cobertura_sem_inventar_indices(): void
    {
        $invalid = $this->a['client']->post('/calculations/compute', self::input(['updateDate' => '2026-02-30']));
        $this->assertSame(422, $invalid->status());
        $this->assertSame('CALCULATION_INVALID', $invalid->json('error.code'));
        $this->assertGreaterThan(0, count($invalid->json('error.details.errors')));
        $this->assertSame('INVALID_UPDATE_DATE', $invalid->json('error.details.errors.0.code'));
        $noItems = $this->a['client']->post('/calculations', ['input' => self::input(['items' => []])]);
        $this->assertSame(422, $noItems->status());
        $this->assertSame('NO_ITEMS', $noItems->json('error.details.errors.0.code'));
        $this->assertInstanceOf(\stdClass::class, json_decode($noItems->getContent())->error->details->errors[0]->details);
        $this->assertSame('Informe a entrada e os vínculos do cálculo.', $this->a['client']->post('/calculations', ['input' => [], 'matterId' => ''])->json('error.message'));
    }

    public function test_ipc_ibge_sem_fonte_aparece_indisponivel_e_nao_fica_carregando(): void
    {
        // O catálogo tem o IPC-IBGE (extinto), mas nenhuma fonte o alimenta (lacuna do original).
        $item = collect($this->a['client']->get('/calculations/indices')->json('items'))->firstWhere('code', 'IPC_IBGE');
        $this->assertNull($item['coveredThrough']);
        $this->assertFalse($item['available']);
        $this->assertSame(Sync::UNAVAILABLE_MESSAGE['IPC_IBGE'], $item['unavailableReason']);
        $ipca = collect($this->a['client']->get('/calculations/indices')->json('items'))->firstWhere('code', 'IPCA');
        $this->assertTrue($ipca['available']);
        $this->assertNull($ipca['unavailableReason']);

        $missing = $this->a['client']->post('/calculations/compute', self::input(['index' => 'IPC_IBGE']));
        $this->assertSame(422, $missing->status());
        $this->assertSame('SERIES_UNAVAILABLE', $missing->json('error.details.errors.0.code'));
        $this->assertSame(['series' => 'IPC_IBGE'], $missing->json('error.details.errors.0.details'));
        $this->assertSame(Sync::UNAVAILABLE_MESSAGE['IPC_IBGE'], $missing->json('error.details.errors.0.message'));
        $this->assertStringNotContainsString('carregada', (string) $missing->json('error.message'));
        // Um cálculo salvo com o índice também responde indisponível ao rodar.
        $id = $this->createCalc(self::input(['index' => 'IPC_IBGE']));
        $run = $this->a['client']->post("/calculations/$id/run");
        $this->assertSame(422, $run->status());
        $this->assertSame('SERIES_UNAVAILABLE', $run->json('error.details.errors.0.code'));
    }

    public function test_respeita_feature_do_plano(): void
    {
        $base = Plan::admin()->firstOrFail();
        $plan = $base->replicate();
        $plan->code = 'CALC_'.self::uid();
        $plan->features = ['calculations' => false];
        $plan->setConnection('admin');
        $plan->save();
        Subscription::admin()->create(['tenantId' => $this->b['tenant']->id, 'planId' => $plan->id, 'status' => 'ACTIVE', 'cycle' => 'MONTHLY']);
        $this->assertSame(403, $this->b['client']->post('/calculations/compute', self::input())->status());
        $this->assertSame('FEATURE_DISABLED', $this->b['client']->get('/calculations')->json('error.code'));
    }

    public function test_marca_stale_apos_revisao_e_mantem_o_snapshot_imutavel(): void
    {
        MonetaryIndex::admin()->where('code', 'IPCA')->update(['firstDate' => '2026-01-01', 'coveredThrough' => '2026-10-31', 'seriesVersion' => \Illuminate\Support\Facades\DB::raw('"seriesVersion" + 1')]);
        for ($m = 1; $m <= 10; $m++) {
            MonetaryIndexValue::upsertOne(['indexCode' => 'IPCA', 'refDate' => sprintf('2026-%02d-01', $m)], ['value' => '1', 'sourceRef' => 'TEST'], ['value' => '1'], 'admin');
        }
        MonetaryIndexValue::admin()->where('indexCode', 'IPCA')->where('refDate', '<', '2026-01-01')->delete();
        $id = $this->createCalc(self::input(['index' => 'IPCA']));
        $result = $this->a['client']->post("/calculations/$id/run");
        $this->assertSame(201, $result->status(), $result->getContent());
        Db::adminTx(static fn () => Stale::markStale('IPCA', '2026-05-01'));
        $saved = $this->a['client']->get("/calculations/$id");
        $this->assertSame('STALE', $saved->json('status'));
        $this->assertSame(self::canon($result->json('result')), self::canon($saved->json('lastResult.result')));
        $rejected = false;
        try {
            Ctx::runAsTenant($this->a['tenant']->id, static fn () => Db::tx(static fn () => DebtCalculationResult::query()->where('id', $result->json('resultId'))->update(['grandTotal' => '0'])));
        } catch (Throwable) {
            $rejected = true;
        }
        $this->assertTrue($rejected, 'snapshot deveria ser imutável no banco');
    }

    public function test_recusa_edicao_de_versao_antiga_sem_apagar_alteracoes(): void
    {
        $c = $this->a['client'];
        $id = $this->createCalc();
        $old = $c->get("/calculations/$id")->json('updatedAt');
        $this->assertSame(200, $c->put("/calculations/$id", ['input' => self::input(['description' => 'Nova versão']), 'expectedUpdatedAt' => $old])->status());
        $this->assertSame(409, $c->put("/calculations/$id", ['input' => self::input(), 'expectedUpdatedAt' => $old])->status());
        $this->assertSame('Nova versão', $c->get("/calculations/$id")->json('input.description'));
    }

    public function test_rejeita_salvar_resultado_quando_a_entrada_muda_durante_o_calculo(): void
    {
        $id = $this->createCalc();
        $service = new class(app(AuditService::class), app(PlanLimitsService::class), app(StorageService::class), app(RateLimitService::class), app(EngineClient::class)) extends CalculationsService
        {
            public ?\Closure $hook = null;

            public function compute(mixed $body): array
            {
                $response = parent::compute($body);
                ($this->hook)();

                return $response;
            }
        };
        $service->hook = static fn () => DebtCalculation::admin()->where('id', $id)->update(['description' => 'Editado simultaneamente']);
        $this->app->instance(CalculationsService::class, $service);
        $r = $this->a['client']->post("/calculations/$id/run");
        $this->assertSame(409, $r->status(), $r->getContent());
        $this->assertSame(0, DebtCalculationResult::admin()->where('calculationId', $id)->count());
    }

    public function test_protege_as_rotas_e_permite_consultar_o_catalogo(): void
    {
        $this->assertSame(404, $this->a['client']->get('/superadmin/calculation-indices')->status());
        $sa = $this->createSuperAdmin();
        $r = $sa['client']->get('/superadmin/calculation-indices');
        $this->assertSame(200, $r->status(), $r->getContent());
        $this->assertCount(15, $r->json('items'));
        $this->assertArrayHasKey('derivedFrom', $r->json('items.0'));
        $this->assertArrayHasKey('source', $r->json('items.0'));
        $this->assertSame(200, $sa['client']->get('/superadmin/calculation-indices/availability')->status());
        $jobs = $sa['client']->get('/superadmin/calculation-indices/jobs');
        $this->assertSame(200, $jobs->status());
        $this->assertSame(25, $jobs->json('limit'));
        $support = $this->createSuperAdmin('SUPPORT');
        $this->assertSame(403, $support['client']->post('/superadmin/calculation-indices/sync')->status());
    }

    public function test_pedido_manual_enfileira_o_job_e_aceita_serie_derivada(): void
    {
        $sa = $this->createSuperAdmin()['client'];
        $r = $sa->post('/superadmin/calculation-indices/IPCA_E/sync');
        $this->assertSame(201, $r->status(), $r->getContent());
        $job = $this->app->make(JobsService::class)->find((string) $r->json('jobId'));
        $this->assertSame('calculations.indices.sync', $job['name']);
        $this->assertSame('IPCA_E', $job['data']['code']);
        $this->assertSame(2880, $job['opts']['attempts']);
        $all = $sa->post('/superadmin/calculation-indices/sync');
        $this->assertSame(201, $all->status());
        $this->assertArrayNotHasKey('code', $this->app->make(JobsService::class)->find((string) $all->json('jobId'))['data']);
    }

    /** Ramos de sync.ts sem cobertura na suíte original: série diária, EVENT (meta SELIC), derivadas, Taxa Legal e carga única. */
    public function test_serie_diaria_evento_derivadas_taxa_legal_e_carga_unica(): void
    {
        foreach (['CDI_DIARIO' => '2026-03-02', 'CDI_MENSAL' => '2026-03-01', 'SELIC_META' => '2026-03-01', 'IPCA_15' => '2026-02-01', 'IPCA_E' => '1992-01-01', 'SELIC_DIARIA' => '2024-06-03', 'TAXA_LEGAL' => '2024-07-01'] as $code => $first) {
            MonetaryIndexValue::admin()->where('indexCode', $code)->delete();
            MonetaryIndexValueHistory::admin()->where('indexCode', $code)->delete();
            MonetaryIndex::admin()->where('code', $code)->update(['firstDate' => $first, 'coveredThrough' => null]);
        }
        Http::fake([
            'api.bcb.gov.br/dados/serie/bcdata.sgs.12/*' => Http::response('[{"data":"02/03/2026","valor":"0.05"},{"data":"03/03/2026","valor":"0.05"},{"data":"31/03/2026","valor":"0.05"}]', 200, ['Content-Type' => 'application/json']),
            'api.bcb.gov.br/dados/serie/bcdata.sgs.432/*' => Http::response('[{"data":"01/03/2026","valor":"13.75"},{"data":"02/03/2026","valor":"13.75"},{"data":"03/03/2026","valor":"14.00"}]', 200, ['Content-Type' => 'application/json']),
            'apisidra.ibge.gov.br/*' => Http::response('[{"V":"Valor","D3C":"Mes"},{"V":"0.4","D3C":"202602"}]', 200, ['Content-Type' => 'application/json']),
            'api.bcb.gov.br/dados/serie/bcdata.sgs.29543/*' => Http::response('[{"data":"01/08/2024","valor":"0.5"}]', 200, ['Content-Type' => 'application/json']),
            'api.bcb.gov.br/dados/serie/bcdata.sgs.10764/*' => function () {
                $rows = [];
                for ($y = 1992, $m = 1; $y < 2000 || $m <= 4; $m++) {
                    if ($m === 13) {
                        $m = 1;
                        $y++;
                    }
                    $rows[] = ['data' => sprintf('01/%02d/%d', $m, $y), 'valor' => '1'];
                }

                return Http::response(json_encode($rows), 200, ['Content-Type' => 'application/json']);
            },
        ]);
        Http::preventStrayRequests();
        $run = static fn (string $code) => CalculationRuntime::withCalculationRuntime([], static fn () => Sync::syncSeries($code, 'MANUAL'));
        $value = static fn (string $code, string $date) => MonetaryIndexValue::admin()->where('indexCode', $code)->where('refDate', $date)->value('value');
        $covered = static fn (string $code) => MonetaryIndex::admin()->findOrFail($code)->coveredThrough?->format('Y-m-d');

        // Carga única do IPCA-E: 100 competências de 01/1992 a 04/2000 (antes das outras competências, que quebrariam a continuidade).
        $this->assertTrue(Seed::isIpcaESeedPending());
        $this->assertTrue(CalculationRuntime::withCalculationRuntime([], static fn () => Seed::seedIpcaE()));
        $this->assertSame(100, MonetaryIndexValue::admin()->where('indexCode', 'IPCA_E')->where('refDate', '<', '2000-05-01')->count());
        $this->assertFalse(Seed::isIpcaESeedPending());

        // Diária e sua derivada mensal: (1,0005³ − 1) × 100, sem arredondar; mês incompleto fica de fora.
        $this->assertTrue($run('CDI_DIARIO'));
        $this->assertSame('2026-03-31', $covered('CDI_DIARIO'));
        $this->assertSame('0.1500750125', $value('CDI_MENSAL', '2026-03-01'));
        $this->assertSame('DERIVED', MonetaryIndexValue::admin()->where('indexCode', 'CDI_MENSAL')->where('refDate', '2026-03-01')->value('sourceRef'));
        $this->assertSame('2026-03-31', $covered('CDI_MENSAL'));

        // EVENT: só as datas em que a meta muda; a cobertura é a última linha publicada.
        $this->assertTrue($run('SELIC_META'));
        $this->assertSame(2, MonetaryIndexValue::admin()->where('indexCode', 'SELIC_META')->count());
        $this->assertSame('14.00', $value('SELIC_META', '2026-03-03'));
        $this->assertNull($value('SELIC_META', '2026-03-02'));
        $this->assertSame('2026-03-03', $covered('SELIC_META'));

        // IPCA_15 → IPCA_E (mesmo valor, marcado como derivado), na tabela SIDRA 7062.
        $this->assertTrue($run('IPCA_15'));
        $this->assertSame('0.4', $value('IPCA_E', '2026-02-01'));
        $this->assertSame('DERIVED', MonetaryIndexValue::admin()->where('indexCode', 'IPCA_E')->where('refDate', '2026-02-01')->value('sourceRef'));
        $this->assertSame('2026-02-28', $covered('IPCA_E'));

        // Taxa Legal: retroativa pela fórmula até 07/2024 e SGS 29543 depois, com aviso se divergir da fórmula.
        foreach (['2024-06-03', '2024-07-01'] as $day) {
            MonetaryIndexValue::upsertOne(['indexCode' => 'SELIC_DIARIA', 'refDate' => $day], ['value' => '0.05', 'sourceRef' => 'TEST'], ['value' => '0.05'], 'admin');
        }
        MonetaryIndexValue::upsertOne(['indexCode' => 'IPCA_E', 'refDate' => '2024-06-01'], ['value' => '0.1', 'sourceRef' => 'TEST'], ['value' => '0.1'], 'admin');
        MonetaryIndexValue::upsertOne(['indexCode' => 'IPCA_E', 'refDate' => '2024-07-01'], ['value' => '0.1', 'sourceRef' => 'TEST'], ['value' => '0.1'], 'admin');
        MonetaryIndex::admin()->where('code', 'SELIC_DIARIA')->update(['coveredThrough' => '2024-08-31']);
        $this->assertTrue($run('TAXA_LEGAL'));
        // (1,0005 ÷ 1,001 − 1) × 100 arredondado em 6 casas: fatorSelic 1.0005, fatorIpca 1.001 → negativo → 0.
        $this->assertSame('0', $value('TAXA_LEGAL', '2024-07-01'));
        $this->assertSame('0.5', $value('TAXA_LEGAL', '2024-08-01'));
        $job = IndexSyncJob::admin()->where('indexCode', 'TAXA_LEGAL')->orderByDesc('startedAt')->first();
        $this->assertSame('UPDATED', $job->status);
        $this->assertSame('Taxa Legal do Banco Central diferente da fórmula em 08/2024.', $job->error);
        $this->assertSame('2024-08-31', $covered('TAXA_LEGAL'));

    }

    public function test_valida_codigo_competencia_e_intervalo_do_ipc_fipe(): void
    {
        MonetaryIndexValue::admin()->where('indexCode', 'IPC_FIPE')->delete();
        MonetaryIndexValueHistory::admin()->where('indexCode', 'IPC_FIPE')->delete();
        MonetaryIndex::admin()->where('code', 'IPC_FIPE')->update(['coveredThrough' => null]);
        $sa = $this->createSuperAdmin()['client'];
        $this->assertSame(422, $sa->post('/superadmin/calculation-indices/UNKNOWN/sync')->status());
        $this->assertSame(422, $sa->post('/superadmin/calculation-indices/IPC_FIPE/values', ['competence' => '2026-13', 'value' => '31'])->status());
        // Série ainda vazia: a competência manual daria cobertura e a carga histórica (desde 02/1939) nunca rodaria.
        $empty = $sa->post('/superadmin/calculation-indices/IPC_FIPE/values', ['competence' => '2020-01', 'value' => '0.1234']);
        $this->assertSame(422, $empty->status());
        $this->assertSame('Aguarde a carga inicial do IPC-FIPE antes de cadastrar uma competência manual.', $empty->json('error.details.fieldErrors.0.message'));
        $this->assertNull(MonetaryIndex::admin()->findOrFail('IPC_FIPE')->coveredThrough);
        $this->assertSame(0, MonetaryIndexValue::admin()->where('indexCode', 'IPC_FIPE')->count());

        MonetaryIndexValue::upsertOne(['indexCode' => 'IPC_FIPE', 'refDate' => '2019-12-01'], ['value' => '0.5', 'sourceRef' => 'SGS:193'], ['value' => '0.5'], 'admin');
        MonetaryIndex::admin()->where('code', 'IPC_FIPE')->update(['coveredThrough' => '2019-12-31']);
        $r = $sa->post('/superadmin/calculation-indices/IPC_FIPE/values', ['competence' => '2020-01', 'value' => '0.1234']);
        $this->assertSame(201, $r->status(), $r->getContent());
        $this->assertSame(['ok' => true], $r->json());
        $this->assertSame('2020-01-31', MonetaryIndex::admin()->findOrFail('IPC_FIPE')->coveredThrough->format('Y-m-d'));
        $again = $sa->post('/superadmin/calculation-indices/IPC_FIPE/values', ['competence' => '2020-01', 'value' => '0.1234']);
        $this->assertSame(422, $again->status());
        $this->assertSame('Cadastre o mês seguinte a 2020-01.', $again->json('error.details.fieldErrors.0.message'));
        $this->assertSame('MANUAL', MonetaryIndexValue::admin()->where('indexCode', 'IPC_FIPE')->where('refDate', '2020-01-01')->value('sourceRef'));
        $this->assertSame('SGS:193', MonetaryIndexValue::admin()->where('indexCode', 'IPC_FIPE')->where('refDate', '2019-12-01')->value('sourceRef'));
        $this->assertSame(1, MonetaryIndexValueHistory::admin()->where('indexCode', 'IPC_FIPE')->where('refDate', '2020-01-01')->whereNull('oldValue')->where('newValue', '0.1234')->count());
    }

    public function test_nao_executa_duas_sincronizacoes_em_paralelo(): void
    {
        $svc = $this->app->make(CalculationIndicesService::class);
        $error = null;
        Db::adminTx(static function () use ($svc, &$error) {
            Db::admin()->statement('SELECT pg_advisory_xact_lock(734271098)');
            try {
                $svc->exclusive(static fn () => true);
            } catch (AppError $e) {
                $error = $e;
            }
        });
        $this->assertNotNull($error);
        $this->assertSame('INDEX_SYNC_BUSY', $error->errorCode ?? $error->code);
        $this->assertTrue($svc->exclusive(static fn () => true));
    }

    public function test_sincroniza_detecta_idempotencia_e_revisoes_com_resposta_controlada(): void
    {
        $this->resetIgpm();
        $values = [];
        for ($n = 1; $n <= 10; $n++) {
            $values[] = ['data' => sprintf('01/%02d/2026', $n), 'valor' => '0.5'];
        }
        Http::fake(['api.bcb.gov.br/*' => function () use (&$values) {
            return Http::response(json_encode($values), 200, ['content-type' => 'application/json']);
        }]);
        Http::preventStrayRequests();
        $sync = static fn () => CalculationRuntime::withCalculationRuntime([], static fn () => Sync::syncSeries('IGP_M', 'MANUAL'));
        $this->assertTrue($sync());
        $first = MonetaryIndex::admin()->findOrFail('IGP_M');
        $this->assertSame('2026-10-31', $first->coveredThrough->format('Y-m-d'));
        $this->assertSame('UPDATED', IndexSyncJob::admin()->where('indexCode', 'IGP_M')->orderByDesc('startedAt')->value('status'));
        $this->assertTrue($sync());
        $this->assertSame($first->seriesVersion, MonetaryIndex::admin()->findOrFail('IGP_M')->seriesVersion);
        $this->assertSame('NO_CHANGE', IndexSyncJob::admin()->where('indexCode', 'IGP_M')->orderByDesc('startedAt')->value('status'));
        $calc = $this->createCalc(self::input(['index' => 'IGP_M']));
        $this->assertSame(201, $this->a['client']->post("/calculations/$calc/run")->status());
        $values[0]['valor'] = '0.6';
        $this->assertTrue($sync());
        $this->assertSame('STALE', $this->a['client']->get("/calculations/$calc")->json('status'));
        $this->assertSame(1, MonetaryIndexValueHistory::admin()->where('indexCode', 'IGP_M')->where('oldValue', '0.5')->where('newValue', '0.6')->count());
        $this->assertSame('REVISED', IndexSyncJob::admin()->where('indexCode', 'IGP_M')->orderByDesc('startedAt')->value('status'));
    }

    public function test_job_registrado_roda_com_trava_e_complementar_so_em_serie_carregada(): void
    {
        $this->resetIgpm();
        $jobs = $this->app->make(JobsService::class);
        $this->assertContains('calculations.indices.sync', $jobs->handlerNames());
        $this->assertContains(['name' => 'calculations.indices.tick', 'pattern' => '* * * * *'], $jobs->listCrons());
        $values = [['data' => '01/01/2026', 'valor' => '0.5']];
        $down = false;
        Http::fake([
            'api.bcb.gov.br/*' => function () use (&$values, &$down) {
                return $down ? Http::response('', 500) : Http::response(json_encode($values), 200, ['content-type' => 'application/json']);
            },
            'www.ipeadata.gov.br/*' => Http::response('{"value":[{"VALDATA":"2026-02-01T00:00:00-03:00","VALVALOR":0.7}]}', 200, ['content-type' => 'application/json']),
        ]);
        Http::preventStrayRequests();
        $this->assertSame(['ok' => true, 'failed' => []], $jobs->runNow('calculations.indices.sync', ['code' => 'IGP_M']));
        $this->assertSame('2026-01-31', MonetaryIndex::admin()->findOrFail('IGP_M')->coveredThrough->format('Y-m-d'));
        // Fonte oficial fora do ar: com a série carregada, a complementar acrescenta só as datas novas e fica registrada na nota do job.
        $down = true;
        SourceHttp::$hostDownUntil = [];
        $this->assertSame(['ok' => true, 'failed' => []], $jobs->runNow('calculations.indices.sync', ['code' => 'IGP_M']));
        $job = IndexSyncJob::admin()->where('indexCode', 'IGP_M')->orderByDesc('startedAt')->first();
        $this->assertSame('UPDATED', $job->status);
        $this->assertSame('Fonte principal com problema; dados obtidos de: IPEADATA (só datas novas; revisões aguardam a fonte oficial).', $job->error);
        $this->assertSame('0.7', MonetaryIndexValue::admin()->where('indexCode', 'IGP_M')->where('refDate', '2026-02-01')->value('value'));
        // Sem carga inicial, a complementar não entra: a falha fica no histórico.
        $this->resetIgpm();
        SourceHttp::$hostDownUntil = [];
        $this->assertSame(['ok' => false, 'failed' => ['IGP_M']], $jobs->runNow('calculations.indices.sync', ['code' => 'IGP_M']));
        $this->assertSame('A fonte oficial está fora do ar ou não respondeu.', IndexSyncJob::admin()->where('indexCode', 'IGP_M')->orderByDesc('startedAt')->value('error'));
    }

    public function test_fonte_fora_do_ar_vira_aviso_de_cobertura_sem_quebrar_calculos_feitos(): void
    {
        $this->resetIgpm();
        $values = [];
        for ($n = 1; $n <= 10; $n++) {
            $values[] = ['data' => sprintf('01/%02d/2026', $n), 'valor' => '0.5'];
        }
        $down = false;
        Http::fake([
            'api.bcb.gov.br/*' => function () use (&$values, &$down) {
                return $down ? Http::response('', 503) : Http::response(json_encode($values), 200, ['content-type' => 'application/json']);
            },
            'www.ipeadata.gov.br/*' => Http::response('', 503),
        ]);
        Http::preventStrayRequests();
        $sync = static fn () => CalculationRuntime::withCalculationRuntime([], static fn () => Sync::syncSeries('IGP_M', 'SCHEDULE'));
        $this->assertTrue($sync());
        $calc = $this->createCalc(self::input(['index' => 'IGP_M']));
        $run = $this->a['client']->post("/calculations/$calc/run");
        $this->assertSame(201, $run->status(), $run->getContent());
        $before = MonetaryIndex::admin()->findOrFail('IGP_M');
        $historyBefore = MonetaryIndexValueHistory::admin()->where('indexCode', 'IGP_M')->count();

        // Oficial e complementar fora do ar: o job falha com frase curta e nada muda na série nem nos cálculos.
        $down = true;
        SourceHttp::$hostDownUntil = [];
        $this->assertFalse($sync());
        $job = IndexSyncJob::admin()->where('indexCode', 'IGP_M')->orderByDesc('startedAt')->first();
        $this->assertSame('FAILED', $job->status);
        $this->assertSame('A fonte oficial está fora do ar ou não respondeu.', $job->error);
        $after = MonetaryIndex::admin()->findOrFail('IGP_M');
        $this->assertSame($before->seriesVersion, $after->seriesVersion);
        $this->assertSame('2026-10-31', $after->coveredThrough->format('Y-m-d'));
        $this->assertSame(10, MonetaryIndexValue::admin()->where('indexCode', 'IGP_M')->count());
        $this->assertSame($historyBefore, MonetaryIndexValueHistory::admin()->where('indexCode', 'IGP_M')->count());
        $saved = $this->a['client']->get("/calculations/$calc");
        $this->assertSame('COMPUTED', $saved->json('status'));
        $this->assertSame(self::canon($run->json('result')), self::canon($saved->json('lastResult.result')));
        $this->assertSame(201, $this->a['client']->post('/calculations/compute', self::input(['index' => 'IGP_M']))->status());

        // Data depois da cobertura: aviso de cobertura (até quando o índice está publicado), não erro de sistema.
        $late = $this->a['client']->post('/calculations/compute', self::input(['index' => 'IGP_M', 'updateDate' => '2026-12-01']));
        $this->assertSame(422, $late->status());
        $this->assertSame('INDEX_NOT_AVAILABLE', $late->json('error.details.errors.0.code'));
        $this->assertStringContainsString('publicado até', (string) $late->json('error.details.errors.0.message'));
        $this->assertSame('2026-10-31', $late->json('error.details.errors.0.details.coveredThrough'));
    }

    public function test_complementar_nao_sobrescreve_valor_publicado_e_preserva_historico(): void
    {
        $this->resetIgpm();
        $official = [['data' => '01/01/2026', 'valor' => '0.5'], ['data' => '01/02/2026', 'valor' => '0.6']];
        $down = false;
        Http::fake([
            'api.bcb.gov.br/*' => function () use (&$official, &$down) {
                return $down ? Http::response('', 500) : Http::response(json_encode($official), 200, ['content-type' => 'application/json']);
            },
            'www.ipeadata.gov.br/*' => Http::response(json_encode(['value' => [
                ['VALDATA' => '2026-01-01T00:00:00-03:00', 'VALVALOR' => 0.9],
                ['VALDATA' => '2026-02-01T00:00:00-03:00', 'VALVALOR' => 0.6],
                ['VALDATA' => '2026-03-01T00:00:00-03:00', 'VALVALOR' => 0.7],
            ]]), 200, ['content-type' => 'application/json']),
        ]);
        Http::preventStrayRequests();
        $sync = static fn () => CalculationRuntime::withCalculationRuntime([], static fn () => Sync::syncSeries('IGP_M', 'MANUAL'));
        $value = static fn (string $date) => MonetaryIndexValue::admin()->where('indexCode', 'IGP_M')->where('refDate', $date)->first(['value', 'sourceRef']);
        $this->assertTrue($sync());

        // Oficial fora do ar: o IPEADATA só acrescenta 03/2026; o 0,9 de 01/2026 não substitui o 0,5 publicado.
        $down = true;
        SourceHttp::$hostDownUntil = [];
        $this->assertTrue($sync());
        $this->assertSame(['value' => '0.5', 'sourceRef' => 'SGS:189'], $value('2026-01-01')->only(['value', 'sourceRef']));
        $this->assertSame(['value' => '0.7', 'sourceRef' => 'IPEA:IGP12_IGPMG12'], $value('2026-03-01')->only(['value', 'sourceRef']));
        $this->assertSame('2026-03-31', MonetaryIndex::admin()->findOrFail('IGP_M')->coveredThrough->format('Y-m-d'));
        $this->assertSame(1, MonetaryIndexValueHistory::admin()->where('indexCode', 'IGP_M')->where('refDate', '2026-01-01')->count());
        $calc = $this->createCalc(self::input(['index' => 'IGP_M', 'updateDate' => '2026-04-01']));
        $this->assertSame(201, $this->a['client']->post("/calculations/$calc/run")->status());

        // A fonte oficial volta e publica 03/2026: o valor complementar é revisado, o cálculo fica desatualizado e o histórico guarda os dois.
        $down = false;
        SourceHttp::$hostDownUntil = [];
        $official[] = ['data' => '01/03/2026', 'valor' => '0.71'];
        $this->assertTrue($sync());
        $this->assertSame(['value' => '0.71', 'sourceRef' => 'SGS:189'], $value('2026-03-01')->only(['value', 'sourceRef']));
        $this->assertSame('REVISED', IndexSyncJob::admin()->where('indexCode', 'IGP_M')->orderByDesc('startedAt')->value('status'));
        $this->assertSame('STALE', $this->a['client']->get("/calculations/$calc")->json('status'));
        $history = MonetaryIndexValueHistory::admin()->where('indexCode', 'IGP_M')->where('refDate', '2026-03-01')->orderBy('seriesVersion')->get(['oldValue', 'newValue'])
            ->map(static fn ($h) => [$h->oldValue, $h->newValue])->all();
        $this->assertSame([[null, '0.7'], ['0.7', '0.71']], $history);
        // Rodar de novo com a mesma resposta não muda nada.
        $version = MonetaryIndex::admin()->findOrFail('IGP_M')->seriesVersion;
        $this->assertTrue($sync());
        $this->assertSame($version, MonetaryIndex::admin()->findOrFail('IGP_M')->seriesVersion);
        $this->assertSame('NO_CHANGE', IndexSyncJob::admin()->where('indexCode', 'IGP_M')->orderByDesc('startedAt')->value('status'));
    }

    public function test_carga_inicial_vazia_tenta_a_alternativa_e_falha_sem_dados(): void
    {
        $this->resetIgpm();
        MonetaryIndexValue::admin()->where('indexCode', 'IPCA')->delete();
        MonetaryIndexValueHistory::admin()->where('indexCode', 'IPCA')->delete();
        MonetaryIndex::admin()->where('code', 'IPCA')->update(['firstDate' => '2026-01-01', 'coveredThrough' => null]);
        Http::fake([
            'api.bcb.gov.br/dados/serie/bcdata.sgs.189/*' => Http::response('[]', 200, ['content-type' => 'application/json']),
            'apisidra.ibge.gov.br/*' => Http::response('[{"V":"Valor","D3C":"Mes"}]', 200, ['content-type' => 'application/json']),
            'api.bcb.gov.br/dados/serie/bcdata.sgs.433/*' => Http::response('[{"data":"01/01/2026","valor":"0.16"}]', 200, ['content-type' => 'application/json']),
        ]);
        Http::preventStrayRequests();
        $run = static fn (string $code) => CalculationRuntime::withCalculationRuntime([], static fn () => Sync::syncSeries($code, 'BACKFILL'));

        // Fonte sem valores na carga inicial: falha (o backfill espera 10 min), em vez de "sem alterações" repetido a cada minuto.
        $this->assertFalse($run('IGP_M'));
        $job = IndexSyncJob::admin()->where('indexCode', 'IGP_M')->orderByDesc('startedAt')->first();
        $this->assertSame('FAILED', $job->status);
        $this->assertSame('A fonte não devolveu valores da série.', $job->error);
        $this->assertNull(MonetaryIndex::admin()->findOrFail('IGP_M')->coveredThrough);

        // SIDRA vazio na carga inicial: a alternativa oficial (SGS 433) carrega a série.
        $this->assertTrue($run('IPCA'));
        $this->assertSame('0.16', MonetaryIndexValue::admin()->where('indexCode', 'IPCA')->where('refDate', '2026-01-01')->value('value'));
        $this->assertSame('2026-01-31', MonetaryIndex::admin()->findOrFail('IPCA')->coveredThrough->format('Y-m-d'));
        $ipcaJob = IndexSyncJob::admin()->where('indexCode', 'IPCA')->orderByDesc('startedAt')->first();
        $this->assertSame('UPDATED', $ipcaJob->status);
        $this->assertSame('Fonte principal com problema; dados obtidos de: SGS do Banco Central.', $ipcaJob->error);
    }

    public function test_meta_selic_nao_recua_a_cobertura_da_complementar(): void
    {
        MonetaryIndexValue::admin()->where('indexCode', 'SELIC_META')->delete();
        MonetaryIndexValueHistory::admin()->where('indexCode', 'SELIC_META')->delete();
        MonetaryIndex::admin()->where('code', 'SELIC_META')->update(['firstDate' => '2026-03-01', 'coveredThrough' => null]);
        $down = false;
        Http::fake([
            'api.bcb.gov.br/dados/serie/bcdata.sgs.432/*' => function () use (&$down) {
                return $down ? Http::response('', 503) : Http::response('[{"data":"01/03/2026","valor":"13.75"},{"data":"02/03/2026","valor":"13.75"},{"data":"03/03/2026","valor":"14.00"}]', 200, ['Content-Type' => 'application/json']);
            },
            'www.bcb.gov.br/api/servico/sitebcb/historicotaxasjuros' => Http::response(json_encode(['conteudo' => [
                ['DataReuniaoCopom' => '2026-03-02T03:00:00Z', 'DataInicioVigencia' => '2026-03-03T03:00:00Z', 'MetaSelic' => 14],
                ['DataReuniaoCopom' => '2026-01-28T03:00:00Z', 'DataInicioVigencia' => '2026-01-29T03:00:00Z', 'MetaSelic' => 13.75],
            ]]), 200, ['Content-Type' => 'application/json']),
        ]);
        Http::preventStrayRequests();
        $run = static fn () => CalculationRuntime::withCalculationRuntime([], static fn () => Sync::syncSeries('SELIC_META', 'MANUAL'));
        $covered = static fn () => MonetaryIndex::admin()->findOrFail('SELIC_META')->coveredThrough?->format('Y-m-d');
        $this->assertTrue($run());
        $this->assertSame('2026-03-03', $covered());

        // SGS 432 fora do ar: o histórico do Copom mantém a meta vigente até hoje.
        $down = true;
        SourceHttp::$hostDownUntil = [];
        $this->assertTrue($run());
        $today = Dates::todayKey(Dates::APP_TIMEZONE);
        $this->assertSame($today, $covered());
        $this->assertSame(2, MonetaryIndexValue::admin()->where('indexCode', 'SELIC_META')->count());
        $version = MonetaryIndex::admin()->findOrFail('SELIC_META')->seriesVersion;

        // A SGS volta ainda sem os dias mais recentes: a cobertura não recua e nada é regravado.
        $down = false;
        SourceHttp::$hostDownUntil = [];
        $this->assertTrue($run());
        $this->assertSame($today, $covered());
        $this->assertSame($version, MonetaryIndex::admin()->findOrFail('SELIC_META')->seriesVersion);
        $this->assertSame('NO_CHANGE', IndexSyncJob::admin()->where('indexCode', 'SELIC_META')->orderByDesc('startedAt')->value('status'));
    }

    private static function canon(mixed $v): mixed
    {
        if (is_array($v)) {
            if (! array_is_list($v)) {
                ksort($v);
            }

            return array_map(self::canon(...), $v);
        }

        return $v;
    }

    private function resetIgpm(): void
    {
        MonetaryIndexValue::admin()->where('indexCode', 'IGP_M')->delete();
        MonetaryIndexValueHistory::admin()->where('indexCode', 'IGP_M')->delete();
        MonetaryIndex::admin()->where('code', 'IGP_M')->update(['firstDate' => '2026-01-01', 'coveredThrough' => null]);
        Carbon::setTestNow(null);
    }
}
