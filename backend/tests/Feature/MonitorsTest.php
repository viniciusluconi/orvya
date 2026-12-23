<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\EventsService;
use App\Core\Services\MailService;
use App\Core\Shared\Matters;
use App\Core\Shared\Validators;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Court;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\MonitoringTarget;
use App\Models\Movement;
use App\Models\ProcessMonitoring;
use App\Models\Publication;
use App\Models\PublicationSearch;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Alerts\AlertMail;
use App\Modules\Alerts\AlertsService;
use App\Modules\Alerts\PushService;
use App\Modules\Matters\CourtDataProvider;
use App\Modules\Matters\MockCourtDataProvider;
use App\Modules\Monitors\MonitoringSchedule;
use App\Modules\Monitors\MonitorsService;
use App\Modules\Publications\PublicationsService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Http\Client\Factory;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\ApiClient;
use Tests\TestCase;

class StubCourt extends MockCourtDataProvider
{
    public ?\Closure $cnj = null;

    public ?\Closure $moves = null;

    public ?\Closure $oab = null;

    public function searchByOab(string $oabNumber, string $oabUf, ?string $courtCode = null, ?Carbon $since = null, ?array $options = null): array
    {
        return $this->oab ? ($this->oab)($oabNumber, $oabUf, $courtCode, $since, $options) : parent::searchByOab($oabNumber, $oabUf, $courtCode, $since, $options);
    }

    public function searchByCnj(string $cnjNumber, ?string $courtCode = null, ?array $options = null): ?array
    {
        return $this->cnj ? ($this->cnj)($cnjNumber, $courtCode, $options) : parent::searchByCnj($cnjNumber, $courtCode, $options);
    }

    public function fetchMovements(string $cnjNumber, ?string $courtCode = null, ?Carbon $since = null, ?array $options = null): array
    {
        return $this->moves ? ($this->moves)($cnjNumber, $courtCode, $since, $options) : parent::fetchMovements($cnjNumber, $courtCode, $since, $options);
    }
}

/** Busca, importação, coleta e cota (monitors, monitoring-flow, monitoring-quota e monitor-cancellation .api.test.ts). */
class MonitorsTest extends TestCase
{
    private StubCourt $court;

    private const HISTORY = ['source' => 'TEST', 'sourceKey' => 'history', 'occurredAt' => '2025-01-02T12:00:00Z', 'text' => 'Distribuição'];

    private const FRESH = ['source' => 'TEST', 'sourceKey' => 'fresh', 'occurredAt' => '2026-11-04T12:00:00Z', 'text' => 'Juntada de manifestação'];

    protected function createTenantWithOwner(array $opts = []): array
    {
        $owner = parent::createTenantWithOwner($opts);
        // Sem plano o limite é zero; as suítes originais partem do plano padrão de 2000 vagas.
        Tenant::admin()->where('id', $owner['tenant']->id)->update(['customLimits' => json_encode(['monitoredLawsuits' => ['value' => 2000]])]);

        return $owner;
    }

    protected function setUp(): void
    {
        parent::setUp();
        $this->court = new StubCourt;
        $this->app->instance(CourtDataProvider::class, $this->court);
        $this->fakeCatalog();
    }

    private function fakeCatalog(string $state = 'available'): void
    {
        Http::fake(['*/v1/court/admin/catalog' => Http::response(['result' => ['version' => '1', 'checkedAt' => '2026-11-09T00:00:00.000Z', 'items' => [[
            'id' => 'djen.oab', 'group' => 'NACIONAL', 'label' => 'OAB no DJEN', 'source' => 'OAB',
            'availability' => ['state' => $state, 'message' => $state === 'disabled' ? 'A consulta por OAB no DJEN está desativada.' : null],
            'fields' => [
                ['name' => 'numero', 'label' => 'N', 'type' => 'text', 'required' => true, 'pattern' => '^\d{2,8}[A-Z]?$', 'patternMessage' => 'Inválido.', 'maxLength' => 9, 'uppercase' => true],
                ['name' => 'uf', 'label' => 'UF', 'type' => 'select', 'required' => true, 'options' => [['value' => 'PR', 'label' => 'PR'], ['value' => 'SP', 'label' => 'SP']]],
            ],
        ]]]])]);
    }

    private static function cnj(): string
    {
        $n = (string) random_int(1000000, 9999999);

        return $n.Validators::cnjCheckDigits($n, '2024', '8', '26', '0001').'202482 60001';
    }

    private static function number(): string
    {
        return str_replace(' ', '', self::cnj());
    }

    private function jobs(): JobsService
    {
        return $this->app->make(JobsService::class);
    }

    /** `completeLawsuitSearch` de test/helpers.ts: cria a busca e executa o job na hora. */
    private function complete(ApiClient $client, array $body): array
    {
        $response = $client->post('/lawsuit-monitors', $body);
        if ($response->status() !== 202) {
            return ['status' => $response->status(), 'body' => $response->json()];
        }
        $out = $response->json();
        foreach ($out['items'] as $row) {
            Ctx::runAsTenant($client->tenantId, fn () => $this->jobs()->runNow('monitors.search', ['id' => $row['id'], 'attempt' => $row['searchAttempt']]), ['userId' => $client->userId]);
        }
        $out['items'] = array_map(static fn ($row) => $client->get("/lawsuit-monitors/{$row['id']}")->json(), $out['items']);
        $out['credits'] = $client->get('/lawsuit-monitors/credits')->json();

        return ['status' => 202, 'body' => $out];
    }

    public function test_busca_cnj_nao_consome_vagas(): void
    {
        ['client' => $client] = $this->createTenantWithOwner();
        $before = $client->get('/lawsuit-monitors/credits');
        $this->assertSame(0, $before->json('used'));
        $this->assertSame('mock', $before->json('provider'));
        $this->assertTrue($before->json('sandbox'));
        $r = $this->complete($client, ['mode' => 'CNJ', 'cnjNumbers' => self::number().', '.self::number()]);
        $this->assertSame(202, $r['status']);
        $this->assertCount(2, $r['body']['items']);
        $this->assertSame('FOUND', $r['body']['items'][0]['status']);
        $this->assertStringContainsString(' x ', $r['body']['items'][0]['result'][0]['title']);
        $this->assertArrayNotHasKey('providerSearchId', $r['body']['items'][0]);
        $this->assertArrayNotHasKey('parameters', $r['body']['items'][0]);
        $this->assertSame(2, $client->get('/lawsuit-monitors?mode=INDIVIDUAL')->json('total'));
        $this->assertSame(200, $client->get('/lawsuit-monitors/quota')->status());
    }

    public function test_cnj_invalido_422_e_job_com_ids_opcoes_do_original(): void
    {
        ['client' => $client] = $this->createTenantWithOwner();
        $this->assertSame(422, $client->post('/lawsuit-monitors', ['mode' => 'CNJ', 'cnjNumbers' => '1234567-00.2024.8.26.0001'])->status());
        $created = $client->post('/lawsuit-monitors', ['mode' => 'CNJ', 'cnjNumbers' => self::number()]);
        $this->assertSame(202, $created->status(), $created->getContent());
        $id = $created->json('items.0.id');
        $job = $this->jobs()->find("monitor-search-$id-0");
        $this->assertSame(5, $job['opts']['attempts']);
        $this->assertSame("monitor-search-$id-0", $job['opts']['jobId']);
        $this->assertSame('monitors.search', $job['name']);
    }

    public function test_idempotencia_devolve_as_mesmas_buscas(): void
    {
        ['client' => $client] = $this->createTenantWithOwner();
        $body = ['mode' => 'CNJ', 'cnjNumbers' => self::number()];
        $key = (string) Str::uuid();
        $a = $client->post('/lawsuit-monitors', $body, ['Idempotency-Key' => $key]);
        $b = $client->post('/lawsuit-monitors', $body, ['Idempotency-Key' => $key]);
        $this->assertSame(202, $a->status(), $a->getContent());
        $this->assertSame($a->json('items.0.id'), $b->json('items.0.id'));
    }

    public function test_importa_com_andamentos_segunda_vez_409_e_sync_roda(): void
    {
        ['client' => $client, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $mon = $this->complete($client, ['mode' => 'CNJ', 'cnjNumbers' => self::number()])['body']['items'][0];
        $imp = $client->post("/lawsuit-monitors/{$mon['id']}/import", ['resultIndex' => 0]);
        $this->assertSame(200, $imp->status(), $imp->getContent());
        $this->assertTrue($imp->json('created'));
        $matter = Matter::admin()->find($imp->json('id'));
        $this->assertSame('LAWSUIT', $matter->type);
        $this->assertTrue((bool) $matter->isMonitored);
        $this->assertSame('PENDING', $matter->monitorStatus);
        $this->assertSame($mon['cnjNumber'], $matter->cnjNumber);
        $this->assertSame(Matters::formatMatterTitle($mon['result'][0]['parties']), $matter->title);
        $names = MatterParty::admin()->where('matterId', $matter->id)->with('contact')->orderBy('id')->get()->pluck('contact.name')->sort()->values()->all();
        $expected = array_column($mon['result'][0]['parties'], 'name');
        sort($expected);
        $this->assertSame($expected, $names);
        $this->assertGreaterThan(2, Movement::admin()->where('matterId', $matter->id)->where('source', 'AUTOMATIC')->count());
        $this->assertSame(409, $client->post("/lawsuit-monitors/{$mon['id']}/import", ['resultIndex' => 0])->status());
        $this->assertSame($matter->title, $client->get('/lawsuit-monitors?mode=LINKS')->json('items.0.matterTitle'));
        $this->assertGreaterThan(0, $this->jobs()->runNow('monitors.sync')['monitors']);
    }

    /** monitors.service.ts: o processo criado pela importação recebe as publicações que já tinham chegado com o mesmo número. */
    public function test_importar_vincula_as_publicacoes_ja_recebidas_do_numero_so_no_escritorio(): void
    {
        ['client' => $client, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $other = $this->createTenantWithOwner();
        $mon = $this->complete($client, ['mode' => 'CNJ', 'cnjNumbers' => self::number()])['body']['items'][0];
        $publication = static fn (string $tenantId) => Publication::admin()->create(['tenantId' => $tenantId, 'source' => 'IMPORT', 'content' => 'Intimação recebida antes do processo', 'publishedAt' => Carbon::now(), 'status' => 'RECEIVED', 'cnjNumber' => $mon['cnjNumber']]);
        $mine = $publication($tenant->id);
        $foreign = $publication($other['tenant']->id);

        $imp = $client->post("/lawsuit-monitors/{$mon['id']}/import", ['resultIndex' => 0]);
        $this->assertSame(200, $imp->status(), $imp->getContent());
        $this->assertTrue($imp->json('created'));
        $this->assertSame($imp->json('id'), Publication::admin()->find($mine->id)->matterId);
        $this->assertNull(Publication::admin()->find($foreign->id)->matterId);
    }

    public function test_lote_oab_selecao_de_tribunal_isolamento(): void
    {
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        $courts = Court::admin()->orderBy('code')->limit(2)->get();
        $this->assertCount(2, $courts, 'O banco de teste precisa dos tribunais do seed.');
        $batch = $this->complete($a['client'], ['mode' => 'OAB_BATCH', 'oabNumber' => '123456', 'oabUf' => 'SP', 'courtIds' => $courts->pluck('id')->all()]);
        $this->assertSame(202, $batch['status'], json_encode($batch['body']));
        $this->assertSame(0, $batch['body']['creditsUsed']);
        $this->assertSame(202, $this->complete($a['client'], ['mode' => 'COURT_SELECTION', 'courtId' => $courts[0]->id, 'searchType' => 'CNJ', 'cnjNumber' => self::number()])['status']);
        $this->assertSame(2, $a['client']->get('/lawsuit-monitors?mode=BATCH')->json('total'));
        $id = $batch['body']['items'][0]['id'];
        $this->assertSame(404, $b['client']->del("/lawsuit-monitors/$id")->getStatusCode());
        $this->assertSame(404, $b['client']->post("/lawsuit-monitors/$id/import", ['resultIndex' => 0])->status());
        $this->assertSame(204, $a['client']->del("/lawsuit-monitors/$id")->getStatusCode());
    }

    public function test_paginacao_dos_resultados_e_importacao_em_lote(): void
    {
        ['client' => $client, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $cnjs = array_map(static fn () => self::number(), range(1, 35));
        $id = $this->seedFound($tenant->id, $client->userId, array_map(fn ($n) => $this->lawsuit($n), $cnjs));
        $first = $client->get("/lawsuit-monitors/$id");
        $this->assertSame(35, $first->json('resultCount'));
        $this->assertSame(35, $first->json('importableCount'));
        $this->assertCount(30, $first->json('result'));
        $this->assertCount(35, $client->get("/lawsuit-monitors/$id?limit=60")->json('result'));
        $second = $client->get("/lawsuit-monitors/$id?cursor=".$first->json('resultNextCursor'));
        $this->assertSame([30, 31, 32, 33, 34], array_column($second->json('result'), 'resultIndex'));
        $this->assertNull($second->json('resultNextCursor'));
        $this->assertSame(422, $client->post("/lawsuit-monitors/$id/import-batch", ['resultIndexes' => []])->status());

        $this->court->moves = function ($n) use ($cnjs) {
            if ($n === $cnjs[29]) {
                throw Errors::rule('SEARCH_SOURCE_UNAVAILABLE', 'O tribunal está temporariamente indisponível.');
            }

            return [self::HISTORY];
        };
        $queued = $client->post("/lawsuit-monitors/$id/import-batch", ['all' => true, 'exclude' => [0, 1], 'monitor' => true]);
        $this->assertSame(202, $queued->status(), $queued->getContent());
        $this->assertSame(33, $queued->json('total'));
        $job = $this->jobs()->find($queued->json('jobId'));
        $this->assertSame(1, $job['opts']['attempts']);
        $done = $this->jobs()->runNow('monitors.import', $job['data']);
        $this->assertSame([33, 33, 0, 1], [$done['total'], $done['done'], $done['failed'], $done['pendingMovements']]);
        $after = $client->get("/lawsuit-monitors/$id");
        $this->assertSame(2, $after->json('importableCount'));
        $this->assertSame('PENDING', Matter::admin()->where('tenantId', $tenant->id)->where('cnjNumber', $cnjs[29])->first()->monitorStatus);
        $this->assertStringContainsString('33 de 33', Alert::admin()->where('userId', $client->userId)->where('title', 'Importação em lote concluída')->first()->body);
    }

    private function lawsuit(string $cnj, array $extra = []): array
    {
        return ['cnjNumber' => $cnj, 'courtCode' => 'TJPR', 'instance' => 'FIRST', 'title' => "Processo $cnj", 'actionType' => 'Comum', 'courtBranch' => '1ª Vara', 'courtForum' => '', 'subject' => 'Cobrança', 'claimValue' => '', 'distributedAt' => '2025-01-10', 'parties' => [], ...$extra];
    }

    private function seedFound(string $tenantId, string $userId, array $results, array $extra = []): string
    {
        return LawsuitMonitor::admin()->create(['tenantId' => $tenantId, 'mode' => 'OAB_BATCH', 'oabNumber' => '12345', 'oabUf' => 'PR', 'status' => 'FOUND', 'creditsUsed' => 0, 'result' => $results, 'createdById' => $userId, ...$extra])->id;
    }

    public function test_dois_resultados_importados_em_sequencia_ficam_marcados(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $cnjs = [self::number(), self::number()];
        $id = $this->seedFound($tenant->id, $user->id, array_map(fn ($n) => $this->lawsuit($n, ['provenance' => ['source' => 'ODJUD', 'complete' => true], 'movements' => [self::HISTORY]]), $cnjs));
        foreach ([0, 1] as $i) {
            $this->assertSame(200, $client->post("/lawsuit-monitors/$id/import", ['resultIndex' => $i])->status());
        }
        $saved = LawsuitMonitor::admin()->find($id);
        $this->assertSame('LINKED', $saved->status);
        foreach ($saved->result as $item) {
            $this->assertNotEmpty($item['importedMatterId']);
        }
        $this->assertSame(0, $client->get("/lawsuit-monitors/$id")->json('importableCount'));
    }

    public function test_falha_da_busca_gera_alerta(): void
    {
        ['client' => $client, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->court->cnj = static fn () => throw Errors::rule('SEARCH_NOT_RELEASED', 'A consulta judicial ainda não foi liberada pelo fornecedor.');
        $r = $this->complete($client, ['mode' => 'CNJ', 'cnjNumbers' => self::number()]);
        $this->assertSame('FAILED', $r['body']['items'][0]['status']);
        $this->assertStringContainsString('ainda não foi liberada', Alert::admin()->where('tenantId', $tenant->id)->where('userId', $client->userId)->where('title', 'Busca de processos não concluída')->first()->body);
    }

    public function test_falha_transitoria_propaga_enquanto_ha_tentativas(): void
    {
        ['client' => $client] = $this->createTenantWithOwner();
        $id = $client->post('/lawsuit-monitors', ['mode' => 'CNJ', 'cnjNumbers' => self::number()])->json('items.0.id');
        $this->court->cnj = static fn () => throw Errors::upstream('Fora do ar.');
        $job = new JobHandle('t', 'monitors.search', [], 0, 5);
        try {
            Ctx::runAsTenant($client->tenantId, fn () => $this->app->make(MonitorsService::class)->runSearch($id, 0, $job), ['userId' => $client->userId]);
            $this->fail('Deveria repassar a falha para nova tentativa.');
        } catch (AppError $e) {
            $this->assertSame('UPSTREAM_ERROR', $e->errorCode);
        }
        $this->assertSame('RUNNING', LawsuitMonitor::admin()->find($id)->status);
    }

    public function test_modalidade_oab_preserva_inscricao(): void
    {
        ['client' => $client] = $this->createTenantWithOwner();
        $search = $this->complete($client, ['mode' => 'MODALITY', 'modalityId' => 'djen.oab', 'parameters' => ['numero' => '94049a', 'uf' => 'PR']]);
        $this->assertSame(202, $search['status'], json_encode($search['body']));
        $item = $search['body']['items'][0];
        $this->assertSame(['OAB_BATCH', 'djen.oab', '94049A', 'PR'], [$item['mode'], $item['modalityId'], $item['oabNumber'], $item['oabUf']]);
        $this->assertContains($item['id'], array_column($client->get('/lawsuit-monitors?mode=BATCH')->json('items'), 'id'));
        $this->assertSame(0, $client->get('/lawsuit-monitors/quota')->json('active'));
    }

    public function test_modalidade_inexistente_invalida_e_desligada(): void
    {
        ['client' => $client] = $this->createTenantWithOwner();
        $this->assertSame(422, $client->post('/lawsuit-monitors', ['mode' => 'MODALITY', 'modalityId' => 'x.y'])->status());
        $bad = $client->post('/lawsuit-monitors', ['mode' => 'MODALITY', 'modalityId' => 'djen.oab', 'parameters' => ['numero' => 'abc', 'uf' => 'SP']]);
        $this->assertSame(422, $bad->status());
        $this->assertSame('parameters.numero', $bad->json('error.details.fieldErrors.0.path'));
        Http::swap(new Factory);
        Cache::flush();
        $this->fakeCatalog('disabled');
        $off = $client->post('/lawsuit-monitors', ['mode' => 'OAB_BATCH', 'oabNumber' => '123456', 'oabUf' => 'SP']);
        $this->assertSame('SEARCH_UNAVAILABLE', $off->json('error.code'), $off->getContent());
    }

    public function test_preserva_andamentos_disponiveis_quando_a_leitura_falha(): void
    {
        ['client' => $client] = $this->createTenantWithOwner();
        $parent = new MockCourtDataProvider;
        $this->court->cnj = static function ($n, $c, $o) use ($parent) {
            $found = $parent->searchByCnj($n, $c, $o);

            return $found + ['provenance' => ['source' => 'TJSP', 'complete' => false, 'collectedAt' => Carbon::now()->toISOString()], 'movements' => [['occurredAt' => '2026-01-02T12:00:00Z', 'text' => 'Ato já disponível', 'sourceKey' => 'partial-initial-act']]];
        };
        $this->court->moves = static fn () => throw Errors::rule('SEARCH_SOURCE_UNAVAILABLE', 'Coleta indisponível.');
        $search = $this->complete($client, ['mode' => 'CNJ', 'cnjNumbers' => self::number()]);
        $imported = $client->post("/lawsuit-monitors/{$search['body']['items'][0]['id']}/import", ['resultIndex' => 0]);
        $this->assertSame(200, $imported->status(), $imported->getContent());
        $this->assertSame([1, true, true], [$imported->json('movements'), $imported->json('movementsPending'), $imported->json('monitoring')]);
        $movement = Movement::admin()->where('matterId', $imported->json('id'))->first();
        $this->assertSame('partial-initial-act', $movement->sourceKey);
        $this->assertSame('TJSP', $movement->provenance['source']);
    }

    public function test_pausa_retoma_e_repete(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $created = $client->post('/lawsuit-monitors', ['mode' => 'CNJ', 'cnjNumbers' => self::number()]);
        $id = $created->json('items.0.id');
        $paused = $client->post("/lawsuit-monitors/$id/pause");
        $this->assertSame(200, $paused->status(), $paused->getContent());
        $this->assertSame('PAUSED', $paused->json('status'));
        $this->assertTrue($paused->json('canResume'));
        $this->assertSame(1, LawsuitMonitor::admin()->find($id)->searchAttempt);
        // Tarefa da tentativa anterior não executa depois da pausa.
        $this->assertSame(['skipped' => true], Ctx::runAsTenant($tenant->id, fn () => $this->jobs()->runNow('monitors.search', ['id' => $id, 'attempt' => 0]), ['userId' => $user->id]));
        $this->assertSame(409, $client->post("/lawsuit-monitors/$id/import", ['resultIndex' => 0])->json('error.code') === 'SEARCH_PAUSED' ? 409 : 0);
        $resumed = $client->post("/lawsuit-monitors/$id/resume");
        $this->assertSame(202, $resumed->status(), $resumed->getContent());
        $this->assertSame('QUEUED', $resumed->json('status'));
        LawsuitMonitor::admin()->where('id', $id)->update(['status' => 'FAILED', 'errorCode' => 'SEARCH_NOT_RELEASED']);
        $retried = $client->post("/lawsuit-monitors/$id/retry");
        $this->assertSame(202, $retried->status(), $retried->getContent());
        $this->assertSame(2, LawsuitMonitor::admin()->find($id)->searchAttempt);
        LawsuitMonitor::admin()->where('id', $id)->update(['status' => 'FOUND']);
        $this->assertSame(409, $client->post("/lawsuit-monitors/$id/retry")->status());
    }

    public function test_flag_desativada(): void
    {
        ['client' => $client, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->setPlanFunctions($tenant->id, ['lawsuitSearch' => false]);
        $response = $client->post('/lawsuit-monitors', ['mode' => 'CNJ', 'cnjNumbers' => self::number()]);
        $this->assertSame(403, $response->status());
        $this->assertSame('FEATURE_DISABLED', $response->json('error.code'));
    }

    public function test_boas_vindas_oab(): void
    {
        ['client' => $client, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        Tenant::admin()->where('id', $tenant->id)->update(['customLimits' => json_encode(['publicationNames' => ['value' => 10]])]);
        User::admin()->where('id', $user->id)->update(['welcomeOabPending' => true]);
        $this->assertNull($client->get('/lawsuit-monitors/welcome-oab')->json('search'));
        $this->assertSame(422, $client->post('/lawsuit-monitors/welcome-oab', ['oabNumber' => 'x', 'oabUf' => 'SP'])->status());
        $first = $client->post('/lawsuit-monitors/welcome-oab', ['oabNumber' => '12.345', 'oabUf' => 'SP']);
        $this->assertSame(202, $first->status(), $first->getContent());
        $this->assertSame($first->json('id'), $client->post('/lawsuit-monitors/welcome-oab', ['oabNumber' => '12345', 'oabUf' => 'SP'])->json('id'));
        $this->assertSame('QUEUED', $client->get('/lawsuit-monitors/welcome-oab')->json('search.status'));
        $saved = LawsuitMonitor::admin()->find($first->json('id'));
        $this->assertTrue((bool) $saved->autoImport);
        $this->assertSame('12345', $saved->oabNumber);
        // A OAB também passa a ser acompanhada no DJEN, sem carência e com a captura começando 15 dias atrás.
        $search = PublicationSearch::admin()->where('tenantId', $tenant->id)->sole();
        $this->assertSame(['12345', 'SP'], [$search->oabNumber, $search->oabUf]);
        $this->assertEqualsWithDelta(PublicationsService::WELCOME_BACKFILL_DAYS * 24, Carbon::parse($search->activeFrom)->diffInHours(Carbon::now(), false), 1);
    }

    public function test_boas_vindas_nao_tenho_oab_encerra_o_lembrete_sem_criar_busca(): void
    {
        ['client' => $client, 'user' => $user] = $this->createTenantWithOwner();
        User::admin()->where('id', $user->id)->update(['welcomeOabPending' => true]);
        $client->del('/lawsuit-monitors/welcome-oab')->assertStatus(204);
        $this->assertFalse((bool) User::admin()->find($user->id)->welcomeOabPending);
        $this->assertFalse($client->get('/auth/me')->json('user.welcomeOabPending'));
        $this->assertSame(0, LawsuitMonitor::admin()->where('createdById', $user->id)->count());
        // Repetir não falha nem registra de novo.
        $client->del('/lawsuit-monitors/welcome-oab')->assertStatus(204);
        $this->assertSame(1, AuditLog::admin()->where('action', 'user.welcomeOab.decline')->where('entityId', $user->id)->count());
    }

    public function test_boas_vindas_adiciona_e_monitora_os_processos_encontrados(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        User::admin()->where('id', $user->id)->update(['welcomeOabPending' => true]);
        $id = $client->post('/lawsuit-monitors/welcome-oab', ['oabNumber' => '54321', 'oabUf' => 'SP'])->json('id');
        Ctx::runAsTenant($tenant->id, fn () => $this->jobs()->runNow('monitors.search', ['id' => $id, 'attempt' => 0]), ['userId' => $user->id]);
        $found = count(LawsuitMonitor::admin()->find($id)->result);
        $this->assertGreaterThan(0, $found);
        foreach (range(0, $found - 1) as $index) {
            $this->jobs()->runNow('monitors.auto-import', $this->jobs()->find("monitor-auto-$id-0-$index")['data']);
        }
        $status = $client->get('/lawsuit-monitors/welcome-oab')->json('search');
        $this->assertSame([$found, $found, false, false], [$status['imported'], $status['monitored'], $status['monitoringFull'], $status['pending']]);
        $this->assertSame($found, Matter::admin()->where('tenantId', $tenant->id)->where('isMonitored', true)->count());
        $alert = Alert::admin()->where('userId', $user->id)->where('title', 'Busca de processos concluída')->first();
        $this->assertSame('Os processos elegíveis estão sendo adicionados ao escritório e monitorados até o limite do plano.', $alert->body);
    }

    /** Só o que a busca cadastra é monitorado, até a cota; o processo já cadastrado e o CNJ inválido entram sem monitoramento. */
    public function test_boas_vindas_monitora_ate_o_limite_do_plano(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        Tenant::admin()->where('id', $tenant->id)->update(['customLimits' => json_encode(['monitoredLawsuits' => ['value' => 2]])]);
        $known = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => 'Autor x Réu', 'cnjNumber' => self::number(), 'responsibleId' => $user->id, 'createdById' => $user->id]);
        $other = self::number();
        $invalid = substr($other, 0, 7).sprintf('%02d', ((int) substr($other, 7, 2) + 1) % 100).substr($other, 9);
        $this->assertFalse(Validators::isValidCnj($invalid));
        $cnjs = [$known->cnjNumber, $invalid, self::number(), self::number(), self::number()];
        $complete = ['provenance' => ['source' => 'ODJUD', 'complete' => true], 'movements' => [self::HISTORY]];
        $id = $this->seedFound($tenant->id, $user->id, array_map(fn ($n) => $this->lawsuit($n, $complete), $cnjs), ['autoImport' => true, 'autoImportPending' => true]);
        foreach (array_keys($cnjs) as $index) {
            $this->jobs()->runNow('monitors.auto-import', ['id' => $id, 'index' => $index, 'attempt' => 0, '__tenantId' => $tenant->id, '__userId' => $user->id]);
        }
        $matters = Matter::admin()->where('tenantId', $tenant->id)->whereIn('cnjNumber', $cnjs)->get()->keyBy('cnjNumber');
        $this->assertSame([false, false, true, true, false], array_map(static fn ($n) => (bool) $matters[$n]->isMonitored, $cnjs));
        $this->assertSame(0, MonitoringTarget::admin()->where('matterId', $known->id)->count());
        // Os andamentos da importação já são a carga histórica: a primeira coleta só avisa o que for novo.
        $this->assertSame(2, MonitoringTarget::admin()->where('tenantId', $tenant->id)->where('initialized', true)->count());
        $saved = LawsuitMonitor::admin()->find($id);
        $this->assertSame(['LINKED', false], [$saved->status, (bool) $saved->autoImportPending]);
        $status = $client->get('/lawsuit-monitors/welcome-oab')->json('search');
        $this->assertSame([5, 2, true], [$status['imported'], $status['monitored'], $status['monitoringFull']]);
        $this->assertSame(0, $client->get('/lawsuit-monitors/credits')->json('remaining'));
    }

    public function test_autoimportacao_registra_erro_na_ultima_tentativa(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $n = self::number();
        $id = $this->seedFound($tenant->id, $user->id, [$this->lawsuit($n)], ['autoImport' => true, 'autoImportPending' => true]);
        $this->court->moves = static fn () => throw new RuntimeException('falha');
        $data = ['id' => $id, 'index' => 0, 'attempt' => 0, '__tenantId' => $tenant->id, '__userId' => $user->id];
        $service = $this->app->make(MonitorsService::class);
        try {
            Ctx::runAsTenant($tenant->id, static fn () => $service->jobAutoImport($data, new JobHandle('t', 'monitors.auto-import', $data, 4, 5)), ['userId' => $user->id]);
            $this->fail('A última tentativa ainda relança a falha.');
        } catch (RuntimeException) {
        }
        $saved = LawsuitMonitor::admin()->find($id);
        $this->assertSame('Não foi possível adicionar este processo.', $saved->result[0]['importError']);
        $this->assertFalse((bool) $saved->autoImportPending);
        $this->assertSame(202, $client->post("/lawsuit-monitors/$id/retry-auto-import")->status());
        $this->assertTrue((bool) LawsuitMonitor::admin()->find($id)->autoImportPending);
        $job = $this->jobs()->find("monitor-auto-$id-0-0");
        $this->assertSame(5, $job['opts']['attempts']);
    }

    /** Quem coordena gerencia a busca de outra pessoa (`canManage`): repetir os pendentes também, sem trocar o responsável. */
    public function test_coordenacao_adiciona_os_pendentes_da_busca_de_outra_pessoa(): void
    {
        ['client' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $lawyer = $this->addMember($tenant->id, 'COLLABORATOR');
        $colleague = $this->addMember($tenant->id, 'COLLABORATOR');
        $id = $this->seedFound($tenant->id, $lawyer['user']->id, [$this->lawsuit(self::number(), ['importError' => 'Não foi possível adicionar este processo.'])], ['autoImport' => true]);
        $this->assertTrue($owner->get("/lawsuit-monitors/$id")->json('canManage'));
        $this->assertSame(403, $colleague['client']->post("/lawsuit-monitors/$id/retry-auto-import")->status());
        $this->assertSame(202, $owner->post("/lawsuit-monitors/$id/retry-auto-import")->status());
        $job = $this->jobs()->find("monitor-auto-$id-0-0");
        $this->assertSame($lawyer['user']->id, $job['data']['__userId']);
        $this->jobs()->runNow('monitors.auto-import', $job['data']);
        $saved = LawsuitMonitor::admin()->find($id);
        $this->assertSame($lawyer['user']->id, Matter::admin()->find($saved->result[0]['importedMatterId'])->responsibleId);
    }

    public function test_coordenacao_assume_a_busca_de_quem_saiu_ao_adicionar_os_pendentes(): void
    {
        ['client' => $owner, 'tenant' => $tenant, 'user' => $coordinator] = $this->createTenantWithOwner();
        $gone = $this->addMember($tenant->id, 'COLLABORATOR');
        $id = $this->seedFound($tenant->id, $gone['user']->id, [$this->lawsuit(self::number())], ['autoImport' => true, 'autoImportPending' => true]);
        Membership::admin()->where('tenantId', $tenant->id)->where('userId', $gone['user']->id)->update(['status' => 'INACTIVE']);
        $this->jobs()->runNow('monitors.auto-import.recover');
        $this->assertSame(1, $owner->get("/lawsuit-monitors/$id")->json('importFailedCount'));
        $this->assertSame(202, $owner->post("/lawsuit-monitors/$id/retry-auto-import")->status());
        // O cron seguinte não encerra de novo a pendência: a busca agora é de quem repetiu.
        $this->jobs()->runNow('monitors.auto-import.recover');
        $saved = LawsuitMonitor::admin()->find($id);
        $this->assertSame([$coordinator->id, true], [$saved->createdById, (bool) $saved->autoImportPending]);
        $this->jobs()->runNow('monitors.auto-import', $this->jobs()->find("monitor-auto-$id-0-0")['data']);
        $this->assertNotEmpty(LawsuitMonitor::admin()->find($id)->result[0]['importedMatterId']);
    }

    public function test_recuperacao_encerra_pendencia_sem_autor_valido(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $id = $this->seedFound($tenant->id, $user->id, [$this->lawsuit(self::number())], ['autoImport' => true, 'autoImportPending' => true]);
        Membership::admin()->where('tenantId', $tenant->id)->where('userId', $user->id)->update(['status' => 'INACTIVE']);
        $this->jobs()->runNow('monitors.auto-import.recover');
        $saved = LawsuitMonitor::admin()->find($id);
        $this->assertFalse((bool) $saved->autoImportPending);
        $this->assertSame('Quem criou esta busca não tem mais acesso ao escritório.', $saved->result[0]['importError']);
    }

    public function test_recuperacao_marca_busca_interrompida(): void
    {
        ['client' => $client] = $this->createTenantWithOwner();
        $id = $client->post('/lawsuit-monitors', ['mode' => 'CNJ', 'cnjNumbers' => self::number()])->json('items.0.id');
        LawsuitMonitor::admin()->where('id', $id)->update(['updatedAt' => Carbon::now()->subMinutes(5)]);
        $this->jobs()->markFailed("monitor-search-$id-0", 'x', []);
        $this->assertGreaterThan(0, $this->jobs()->runNow('monitors.search.recover')['pending']);
        $saved = LawsuitMonitor::admin()->find($id);
        $this->assertSame(['FAILED', 'SEARCH_INTERRUPTED'], [$saved->status, $saved->errorCode]);
    }

    private function monitored(array $owner): array
    {
        $n = (string) random_int(1000000, 9999999);
        $cnj = $n.Validators::cnjCheckDigits($n, '2026', '8', '26', '0001').'20268260001';
        $matter = Matter::admin()->create(['tenantId' => $owner['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Autor x Réu', 'cnjNumber' => $cnj, 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        $this->assertSame(200, $owner['client']->post("/matters/{$matter->id}/monitor")->status());
        $monitoring = ProcessMonitoring::admin()->where('tenantId', $owner['tenant']->id)->where('cnjNumber', $cnj)->firstOrFail();
        $collect = function () use ($monitoring, $owner) {
            ProcessMonitoring::admin()->where('id', $monitoring->id)->update(['nextAttemptAt' => Carbon::createFromTimestampUTC(0)]);

            return Ctx::runAsTenant($owner['tenant']->id, fn () => $this->jobs()->runNow('monitors.collect', ['id' => $monitoring->id]));
        };

        return [$matter, $monitoring, $collect];
    }

    /** Instância com o mesmo número do processo, monitorada na mesma coleta. */
    private function monitoredInstance(array $owner, Matter $matter, string $grade, ?string $courtId = null): MatterInstance
    {
        $instance = MatterInstance::admin()->create(['tenantId' => $owner['tenant']->id, 'matterId' => $matter->id, 'kind' => 'APPEAL', 'instance' => $grade, 'courtId' => $courtId, 'cnjNumber' => $matter->cnjNumber]);
        Ctx::runAsTenant($owner['tenant']->id, fn () => DB::transaction(fn () => $this->app->make(PlanLimitsService::class)->activateMonitoring(['matterId' => $matter->id, 'instanceId' => $instance->id, 'cnjNumber' => $matter->cnjNumber])));

        return $instance;
    }

    public function test_coleta_carrega_historico_sem_alertar_e_avisa_o_novo_sem_duplicar(): void
    {
        $owner = $this->createTenantWithOwner();
        [$matter, $monitoring, $collect] = $this->monitored($owner);
        $this->court->moves = static fn () => [self::HISTORY];
        $first = $collect();
        $this->assertSame(['COMPLETED', 1], [$first['outcome'], $first['movementsAdded']]);
        $alerts = static fn () => Alert::admin()->where('tenantId', $owner['tenant']->id)->where('category', 'MOVEMENT');
        $this->assertSame(0, $alerts()->count());
        $this->court->moves = static fn () => [self::HISTORY, self::FRESH];
        $this->assertSame(1, $collect()['movementsAdded']);
        $alert = $alerts()->first();
        $this->assertSame('Novo andamento recebido', $alert->title);
        $this->assertStringContainsString('?tab=events&movementId=', $alert->link);
        $this->assertSame(self::FRESH['text'], $alert->body);
        $this->assertSame(0, $collect()['movementsAdded']);
        $this->assertSame(2, Movement::admin()->where('matterId', $matter->id)->count());
        $this->assertSame(1, $alerts()->count());
        $saved = ProcessMonitoring::admin()->find($monitoring->id);
        $this->assertTrue((bool) $saved->initialized);
        $this->assertNull($saved->lastError);
    }

    /** Processo com o mesmo número no 1º e no 2º grau: uma coleta lê os dois, e o recurso ausente não conta como lido. */
    public function test_coleta_dos_dois_graus_e_uma_so_e_a_instancia_ausente_nao_conta_como_lida(): void
    {
        $owner = $this->createTenantWithOwner();
        [$matter, $monitoring, $collect] = $this->monitored($owner);
        $instance = $this->monitoredInstance($owner, $matter, 'SECOND');
        $appeal = static fn () => (bool) MonitoringTarget::admin()->where('instanceId', $instance->id)->sole()->initialized;
        $this->assertSame('PENDING', $owner['client']->get('/lawsuit-monitors?mode=LINKS')->json('items.0.monitoringStatus'));
        $keys = [];
        $found = false;
        $this->court->moves = static function ($n, $court, $since, $options) use (&$keys, &$found) {
            $keys[] = $options['idempotencyKey'];
            if (($options['grade'] ?? null) === 'G2' && ! $found) {
                throw Errors::upstream('O processo não foi encontrado nesta instância nas consultas públicas.', ['code' => 'GRADE_NOT_FOUND']);
            }

            return [($options['grade'] ?? null) === 'G2' ? self::FRESH : self::HISTORY];
        };
        $this->assertSame(['COMPLETED', 1], [($first = $collect())['outcome'], $first['movementsAdded']]);
        $this->assertCount(2, $keys);
        $this->assertCount(1, array_unique($keys));
        $this->assertFalse($appeal());
        $this->assertSame('LINKED', Matter::admin()->find($matter->id)->monitorStatus);
        // O vínculo está em dia: a coleta terminou, e a instância que as consultas não mostram é informada à parte.
        $link = fn () => $owner['client']->get('/lawsuit-monitors?mode=LINKS')->json('items.0');
        $this->assertSame(['LINKED', 'LINKED', 1], [($view = $link())['status'], $view['monitoringStatus'], $view['instancesNotFound']]);
        $this->assertSame('NOT_FOUND', MatterInstance::admin()->find($instance->id)->status);
        // A reconciliação da cota, a cada minuto, mantém a marca.
        $this->app->make(PlanLimitsService::class)->monitoringQuota($owner['tenant']->id);
        $this->assertSame(1, $link()['instancesNotFound']);

        $found = true;
        $this->assertSame('COMPLETED', $collect()['outcome']);
        $this->assertTrue($appeal());
        $this->assertSame(['LINKED', 0], [($view = $link())['monitoringStatus'], $view['instancesNotFound']]);
        $this->assertSame('ACTIVE', MatterInstance::admin()->find($instance->id)->status);
        $this->assertSame(1, Movement::admin()->where('instanceId', $instance->id)->count());
        $this->assertCount(2, array_unique($keys), 'Cada coleta tem a sua identidade.');

        // Só a instância é monitorada: sem nada lido, a coleta falha em vez de concluir vazia.
        MonitoringTarget::admin()->where('monitoringId', $monitoring->id)->whereNull('instanceId')->delete();
        $found = false;
        $this->assertSame('FAILED', $collect()['outcome']);
    }

    /** Processo cadastrado em tribunal superior que as consultas não mostram lá: vale a origem, sem travar as instâncias. */
    public function test_processo_em_tribunal_superior_ausente_le_a_origem_sem_travar_as_instancias(): void
    {
        $owner = $this->createTenantWithOwner();
        [$matter, $monitoring, $collect] = $this->monitored($owner);
        $superior = Court::admin()->where('code', 'STJ')->firstOrFail()->id;
        Matter::admin()->where('id', $matter->id)->update(['instance' => 'SUPERIOR', 'courtId' => $superior]);
        $instance = $this->monitoredInstance($owner, $matter, 'FIRST');
        // Coletas da versão anterior: o grau ausente contava como lido, com histórico vazio.
        ProcessMonitoring::admin()->where('id', $monitoring->id)->update(['initialized' => true]);
        MonitoringTarget::admin()->where('monitoringId', $monitoring->id)->update(['initialized' => true]);
        $code = 'GRADE_NOT_FOUND';
        $moves = [self::HISTORY];
        $origins = [];
        $this->court->moves = static function ($n, $court, $since, $options) use (&$code, &$moves, &$origins) {
            if (($options['grade'] ?? null) === 'SUP') {
                throw Errors::upstream('O processo não foi encontrado nesta instância nas consultas públicas.', ['code' => $code]);
            }
            $origins[] = $court;

            return $moves;
        };
        $first = $collect();
        $this->assertSame(['COMPLETED', 1], [$first['outcome'], $first['movementsAdded']]);
        $this->assertSame([null, null], $origins, 'A origem é o tribunal do número, e não o superior.');
        $this->assertSame('LINKED', Matter::admin()->find($matter->id)->monitorStatus);
        // O andamento fica na instância que o tribunal mostrou.
        $this->assertSame(1, Movement::admin()->where('matterId', $matter->id)->where('instanceId', $instance->id)->count());

        // Falha da fonte no tribunal superior continua sendo falha.
        $code = 'UNAVAILABLE';
        $this->assertSame('FAILED', $collect()['outcome']);

        // O recurso no mesmo tribunal superior, também cadastrado, fica como não lido e não impede a leitura da origem.
        $code = 'GRADE_NOT_FOUND';
        $appeal = $this->monitoredInstance($owner, $matter, 'SUPERIOR', $superior);
        $this->assertSame('COMPLETED', $collect()['outcome']);
        $this->assertSame([false, true], [(bool) MonitoringTarget::admin()->where('instanceId', $appeal->id)->sole()->initialized, (bool) MonitoringTarget::admin()->where('matterId', $matter->id)->whereNull('instanceId')->sole()->initialized]);
        MonitoringTarget::admin()->where('instanceId', $appeal->id)->delete();

        // Sem a instância cadastrada, o histórico da origem entra sem virar aviso; o que sai depois avisa.
        MonitoringTarget::admin()->where('instanceId', $instance->id)->delete();
        Movement::admin()->where('matterId', $matter->id)->delete();
        Alert::admin()->where('tenantId', $owner['tenant']->id)->delete();
        $alerts = static fn () => Alert::admin()->where('tenantId', $owner['tenant']->id)->where('category', 'MOVEMENT')->count();
        $code = 'NOT_FOUND';
        $this->assertSame(['COMPLETED', 1], [($origin = $collect())['outcome'], $origin['movementsAdded']]);
        $this->assertSame(0, $alerts());
        $moves[] = self::FRESH;
        $this->assertSame(1, $collect()['movementsAdded']);
        $this->assertSame(1, $alerts());
    }

    /** O conector lê o 1º grau, não acha o recurso, e o JUS.BR não tem o processo: a resposta vale só para o recurso. */
    public function test_recurso_que_nenhuma_consulta_mostra_nao_trava_o_1o_grau(): void
    {
        foreach (['NOT_FOUND', 'REFUSED'] as $code) {
            $owner = $this->createTenantWithOwner();
            [$matter, , $collect] = $this->monitored($owner);
            $instance = $this->monitoredInstance($owner, $matter, 'SECOND');
            $this->court->moves = static fn ($n, $court, $since, $options) => ($options['grade'] ?? null) === 'G2'
                ? throw Errors::upstream('O processo não foi encontrado nas consultas públicas.', ['code' => $code]) : [self::HISTORY];
            $result = $collect();
            $this->assertSame(['COMPLETED', 1], [$result['outcome'], $result['movementsAdded']], $code);
            $this->assertFalse((bool) MonitoringTarget::admin()->where('instanceId', $instance->id)->sole()->initialized);

            // Queda da fonte na leitura do recurso não é ausência.
            $this->court->moves = static fn ($n, $court, $since, $options) => ($options['grade'] ?? null) === 'G2'
                ? throw Errors::upstream('O serviço de consulta judicial não concluiu a operação.', ['code' => 'UNAVAILABLE']) : [self::HISTORY];
            $this->assertSame('FAILED', $collect()['outcome']);
        }
    }

    public function test_recurso_sem_tramitacao_no_grau_pedido_entra_como_nao_encontrado(): void
    {
        $owner = $this->createTenantWithOwner();
        [$matter] = $this->monitored($owner);
        $this->court->moves = static function ($n, $court, $since, $options) {
            throw Errors::upstream('O processo não foi encontrado nesta instância nas consultas públicas.', ['code' => ($options['grade'] ?? null) === 'G2' ? 'GRADE_NOT_FOUND' : 'UNAVAILABLE']);
        };
        $body = ['kind' => 'APPEAL', 'mode' => 'AUTO', 'instance' => 'SECOND', 'courtId' => Court::admin()->where('code', 'like', '%TJSP%')->firstOrFail()->id, 'searchType' => 'ORIGIN'];
        $appeal = $owner['client']->post("/matters/{$matter->id}/instances", $body);
        $this->assertSame(201, $appeal->getStatusCode(), $appeal->getContent());
        $this->assertSame(['NOT_FOUND', false], [$appeal->json('status'), $appeal->json('found')]);
        // A falha da fonte continua sendo erro: nada é cadastrado.
        $owner['client']->post("/matters/{$matter->id}/instances", ['kind' => 'INCIDENT', 'instance' => 'SUPERIOR'] + $body)->assertStatus(502);
        $this->assertSame(1, MatterInstance::admin()->where('matterId', $matter->id)->count());
    }

    public function test_execucao_da_pena_so_e_desligada_quando_as_consultas_nao_mostram_o_processo(): void
    {
        $owner = $this->createTenantWithOwner();
        [$matter, , $collect] = $this->monitored($owner);
        Matter::admin()->where('id', $matter->id)->update(['actionType' => 'Execução da Pena']);
        $code = '';
        $this->court->moves = static function () use (&$code) {
            throw Errors::upstream('O serviço de consulta judicial não concluiu a operação.', ['code' => $code]);
        };
        foreach (['UNAVAILABLE', 'PAUSED', 'BUSY', 'CIRCUIT_OPEN'] as $code) {
            $this->assertSame('FAILED', $collect()['outcome'], $code);
        }
        $this->assertTrue((bool) Matter::admin()->find($matter->id)->isMonitored);
        // O JUS.BR responde das duas formas ao processo que não tem: "não encontrado" ou acesso recusado só a esse processo.
        foreach (['NOT_FOUND', 'REFUSED'] as $code) {
            [$matter, , $collect] = $this->monitored($owner);
            Matter::admin()->where('id', $matter->id)->update(['actionType' => 'Execução da Pena']);
            $this->assertSame('PENAL_EXECUTION_DISABLED', $collect()['outcome'], $code);
            $this->assertFalse((bool) Matter::admin()->find($matter->id)->isMonitored, $code);
        }
    }

    public function test_cota_adiada_preserva_watermark(): void
    {
        $owner = $this->createTenantWithOwner();
        [$matter, $monitoring, $collect] = $this->monitored($owner);
        $this->court->moves = static fn () => [self::HISTORY];
        $collect();
        $before = ProcessMonitoring::admin()->find($monitoring->id);
        $this->court->moves = static fn () => throw Errors::rule('JUSBR_QUOTA', MonitoringSchedule::MONITORING_DAILY_QUOTA_MESSAGE);
        $result = $collect();
        $this->assertSame(['DEFERRED', 0], [$result['outcome'], $result['movementsAdded']]);
        $this->assertSame(MonitoringSchedule::nextDayStart()->format('Y-m-d\TH:i:s.v\Z'), $result['retryAt']);
        $after = ProcessMonitoring::admin()->find($monitoring->id);
        $this->assertEquals($before->lastCompleteAt, $after->lastCompleteAt);
        $this->assertEquals(MonitoringSchedule::nextDayStart(), $after->nextAttemptAt);
        $this->assertSame(1, Movement::admin()->where('matterId', $matter->id)->count());
    }

    public function test_primeira_carga_parcial_e_retomada_sem_aviso_do_historico(): void
    {
        $owner = $this->createTenantWithOwner();
        [$matter, $monitoring, $collect] = $this->monitored($owner);
        // O recurso não abriu: o serviço de tribunais não entrega só o 1º grau como carga inicial.
        $this->court->moves = static fn () => throw Errors::upstream('O tribunal devolveu um histórico parcial. A sincronização será retomada.');
        $this->assertSame('FAILED', $collect()['outcome']);
        $this->assertFalse((bool) ProcessMonitoring::admin()->find($monitoring->id)->initialized);
        $this->court->moves = static fn () => [self::HISTORY, self::FRESH];
        $this->assertSame(['COMPLETED', 2], [($second = $collect())['outcome'], $second['movementsAdded']]);
        $this->assertSame(0, Alert::admin()->where('tenantId', $owner['tenant']->id)->where('category', 'MOVEMENT')->count());
        $this->assertSame(2, Movement::admin()->where('matterId', $matter->id)->count());
    }

    public function test_comeco_do_historico_lido_depois_nao_e_novidade(): void
    {
        $owner = $this->createTenantWithOwner();
        [$matter, , $collect] = $this->monitored($owner);
        $this->court->moves = static fn () => [self::HISTORY];
        $collect();
        // O tribunal só mostrava os andamentos mais recentes; agora vem também o começo do processo.
        $older = static fn (int $n) => [...self::HISTORY, 'occurredAt' => "2020-01-0{$n}T12:00:00Z", 'text' => "Ato antigo $n", 'sourceKey' => "antigo-$n"];
        $this->court->moves = static fn () => [self::FRESH, self::HISTORY, $older(2), $older(1)];
        $this->assertSame(3, $collect()['movementsAdded']);
        $this->assertSame(4, Movement::admin()->where('matterId', $matter->id)->count());
        $this->assertSame(['Novo andamento recebido'], Alert::admin()->where('tenantId', $owner['tenant']->id)->where('category', 'MOVEMENT')->pluck('title')->all());
    }

    public function test_importacao_com_andamentos_parciais_nao_avisa_o_historico_que_chega_depois(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $cnj = self::number();
        // A busca trouxe só o 1º grau, e o recurso ainda não abriu na importação.
        $id = $this->seedFound($tenant->id, $user->id, [$this->lawsuit($cnj, ['provenance' => ['source' => 'TJPR', 'complete' => false], 'movements' => [self::HISTORY]])]);
        $this->court->moves = static fn () => throw Errors::upstream('O tribunal devolveu um histórico parcial. A sincronização será retomada.');
        $imported = $client->post("/lawsuit-monitors/$id/import", ['resultIndex' => 0, 'monitor' => true]);
        $this->assertSame([1, true, true], [$imported->json('movements'), $imported->json('movementsPending'), $imported->json('monitoring')]);
        $monitoring = ProcessMonitoring::admin()->where('tenantId', $tenant->id)->where('cnjNumber', $cnj)->firstOrFail();
        $appeal = [...self::HISTORY, 'occurredAt' => '2025-06-02T12:00:00Z', 'text' => 'Acórdão', 'sourceKey' => 'recurso-1'];
        $today = [...self::HISTORY, 'occurredAt' => Carbon::now()->format('Y-m-d\TH:i:s\Z'), 'text' => 'Conclusos', 'sourceKey' => 'recurso-2'];
        $this->court->moves = static fn () => [$today, $appeal, self::HISTORY];
        ProcessMonitoring::admin()->where('id', $monitoring->id)->update(['nextAttemptAt' => Carbon::createFromTimestampUTC(0)]);
        $result = Ctx::runAsTenant($tenant->id, fn () => $this->jobs()->runNow('monitors.collect', ['id' => $monitoring->id]));
        $this->assertSame(['COMPLETED', 2], [$result['outcome'], $result['movementsAdded']]);
        // O que saiu depois de o processo entrar no monitoramento continua avisado.
        $this->assertSame(['Novo andamento recebido'], Alert::admin()->where('tenantId', $tenant->id)->where('category', 'MOVEMENT')->pluck('title')->all());
    }

    /** A reconciliação da cota roda a cada minuto (cron `monitors.sync`): ela não pode transformar um adiamento em falha. */
    public function test_consulta_so_adiada_nao_aparece_como_falha_de_conexao(): void
    {
        $owner = $this->createTenantWithOwner();
        [$matter, $monitoring, $collect] = $this->monitored($owner);
        $limits = $this->app->make(PlanLimitsService::class);
        $status = function () use ($matter, $owner, $limits) {
            $limits->monitoringQuota($owner['tenant']->id);

            return Matter::admin()->find($matter->id)->monitorStatus;
        };
        $deferred = static fn () => throw Errors::rule('JUSBR_QUOTA', MonitoringSchedule::MONITORING_DAILY_QUOTA_MESSAGE);
        // Adiada antes da primeira coleta: continua aguardando.
        $this->court->moves = $deferred;
        $this->assertSame('DEFERRED', $collect()['outcome']);
        $this->assertSame('PENDING', $status());
        $this->court->moves = static fn () => [self::HISTORY];
        $collect();
        foreach (MonitoringSchedule::MONITORING_DEFERRAL_MESSAGES as $message) {
            ProcessMonitoring::admin()->where('id', $monitoring->id)->update(['lastError' => $message]);
            $this->assertSame('LINKED', $status(), $message);
        }
        // Falha de verdade aparece, e um adiamento logo depois dela não a esconde.
        $this->court->moves = static fn () => throw Errors::upstream('O tribunal não respondeu.');
        $this->assertSame('FAILED', $collect()['outcome']);
        $this->assertSame('FAILED', $status());
        $this->court->moves = $deferred;
        $collect();
        $this->assertSame('FAILED', $status());
        // O adiamento seguinte já não vem depois de falha: o processo volta à situação normal e assim fica.
        $collect();
        $this->assertSame('LINKED', $status());
    }

    public function test_falha_do_alerta_desfaz_andamentos_e_watermark(): void
    {
        $owner = $this->createTenantWithOwner();
        [$matter, $monitoring, $collect] = $this->monitored($owner);
        $this->court->moves = static fn () => [self::HISTORY];
        $collect();
        $before = ProcessMonitoring::admin()->find($monitoring->id);
        $this->court->moves = static fn () => [self::HISTORY, self::FRESH];
        $this->app->instance(AlertsService::class, new class($this->app->make(EventsService::class), $this->app->make(MailService::class), $this->app->make(AlertMail::class), $this->app->make(PushService::class)) extends AlertsService
        {
            public function notifyInTransaction(array|string $userIds, array $input, string $connection, array &$afterCommit): int
            {
                throw new RuntimeException('Teste de rollback do alerta');
            }
        });
        $failed = $collect();
        $this->assertSame(['FAILED', 0], [$failed['outcome'], $failed['movementsAdded']]);
        $this->assertSame(1, Movement::admin()->where('matterId', $matter->id)->count());
        $this->assertEquals($before->lastCompleteAt, ProcessMonitoring::admin()->find($monitoring->id)->lastCompleteAt);
    }

    public function test_descarta_resultado_de_geracao_desativada(): void
    {
        $owner = $this->createTenantWithOwner();
        [$matter, $monitoring, $collect] = $this->monitored($owner);
        $this->court->moves = static function () use ($monitoring) {
            ProcessMonitoring::admin()->where('id', $monitoring->id)->update(['requested' => false, 'generation' => DB::raw('"generation" + 1')]);

            return [self::HISTORY];
        };
        $result = $collect();
        $this->assertSame(['SKIPPED', 0], [$result['outcome'], $result['movementsAdded']]);
        $this->assertSame(0, Movement::admin()->where('matterId', $matter->id)->count());
    }

    public function test_provisorio_nao_avanca_watermark(): void
    {
        $owner = $this->createTenantWithOwner();
        [, $monitoring, $collect] = $this->monitored($owner);
        $this->court->moves = static fn () => [self::HISTORY];
        $collect();
        $before = ProcessMonitoring::admin()->find($monitoring->id);
        $this->court->moves = static fn () => [[...self::FRESH, 'provisional' => true]];
        $this->assertSame('PROVISIONAL', $collect()['outcome']);
        $this->assertEquals($before->lastCompleteAt, ProcessMonitoring::admin()->find($monitoring->id)->lastCompleteAt);
    }

    public function test_preserva_sinal_recebido_durante_a_consulta(): void
    {
        $owner = $this->createTenantWithOwner();
        [, $monitoring, $collect] = $this->monitored($owner);
        $signalAt = null;
        $this->court->moves = static function () use ($monitoring, &$signalAt) {
            usleep(5000);
            $signalAt = Carbon::now();
            ProcessMonitoring::admin()->where('id', $monitoring->id)->update(['signalAt' => $signalAt]);

            return [self::HISTORY];
        };
        $this->assertSame('COMPLETED', $collect()['outcome']);
        $after = ProcessMonitoring::admin()->find($monitoring->id);
        $this->assertSame($signalAt->format('Y-m-d H:i:s.v'), $after->signalAt->format('Y-m-d H:i:s.v'));
        $this->assertSame($signalAt->format('Y-m-d H:i:s.v'), $after->nextAttemptAt->format('Y-m-d H:i:s.v'));
    }

    /** A busca pelo número monitora por padrão (os apps não mandam a escolha); quem desmarca a caixa importa sem usar vaga. */
    public function test_importacao_da_busca_por_cnj_pode_dispensar_o_monitoramento(): void
    {
        ['client' => $client, 'tenant' => $tenant] = $this->createTenantWithOwner();
        [$one, $two, $three] = $this->complete($client, ['mode' => 'CNJ', 'cnjNumbers' => [self::number(), self::number(), self::number()]])['body']['items'];
        $this->assertFalse($client->post("/lawsuit-monitors/{$one['id']}/import", ['resultIndex' => 0, 'monitor' => false, 'skipMonitoring' => true])->json('monitoring'));
        $this->assertTrue($client->post("/lawsuit-monitors/{$two['id']}/import", ['resultIndex' => 0, 'monitor' => false])->json('monitoring'));
        $queued = $client->post("/lawsuit-monitors/{$three['id']}/import-batch", ['all' => true, 'skipMonitoring' => true]);
        $this->assertSame(202, $queued->status(), $queued->getContent());
        $done = $this->jobs()->runNow('monitors.import', $this->jobs()->find($queued->json('jobId'))['data']);
        $this->assertSame([1, 0], [$done['done'], $done['unmonitored']]);
        $this->assertSame([$two['cnjNumber']], ProcessMonitoring::admin()->where('tenantId', $tenant->id)->pluck('cnjNumber')->all());
    }

    public function test_cota_zero_pesquisa_e_importa_sem_monitorar(): void
    {
        ['client' => $client, 'tenant' => $tenant] = $this->createTenantWithOwner();
        Tenant::admin()->where('id', $tenant->id)->update(['customLimits' => json_encode(['monitoredLawsuits' => ['value' => 0]])]);
        $mon = $this->complete($client, ['mode' => 'CNJ', 'cnjNumbers' => self::number()])['body']['items'][0];
        $imp = $client->post("/lawsuit-monitors/{$mon['id']}/import", ['resultIndex' => 0]);
        $this->assertSame(200, $imp->status(), $imp->getContent());
        $this->assertFalse($imp->json('monitoring'));
        $this->assertSame(0, ProcessMonitoring::admin()->where('tenantId', $tenant->id)->count());
    }

    public function test_excluir_a_busca_preserva_o_monitoramento_e_outro_escritorio_nao_tenta_de_novo(): void
    {
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        $mon = $this->complete($a['client'], ['mode' => 'CNJ', 'cnjNumbers' => self::number()])['body']['items'][0];
        $this->assertSame(200, $a['client']->post("/lawsuit-monitors/{$mon['id']}/import", ['resultIndex' => 0])->status());
        $this->assertSame(204, $a['client']->del("/lawsuit-monitors/{$mon['id']}")->getStatusCode());
        $link = ProcessMonitoring::admin()->where('tenantId', $a['tenant']->id)->where('cnjNumber', $mon['cnjNumber'])->first();
        $this->assertTrue((bool) $link->requested);
        $this->assertSame(1, MonitoringTarget::admin()->where('monitoringId', $link->id)->count());
        $this->assertSame(404, $b['client']->post("/lawsuit-monitors/monitoring:{$link->id}/retry")->status());
        $this->assertSame(422, $a['client']->del("/lawsuit-monitors/monitoring:{$link->id}")->getStatusCode());
        $retried = $a['client']->post("/lawsuit-monitors/monitoring:{$link->id}/retry");
        $this->assertSame(202, $retried->status(), $retried->getContent());
        $this->assertSame('QUEUED', $retried->json('monitoringStatus'));
    }

    public function test_releitura_oab_respeita_a_configuracao(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $id = $this->seedFound($tenant->id, $user->id, [], ['status' => 'NOT_FOUND']);
        Http::swap(new Factory);
        Http::fake(['*/v1/court/admin/weeklyOabRerun' => Http::response(['result' => false])]);
        $this->assertSame(['searches' => 0, 'added' => 0], $this->jobs()->runNow('monitors.oab.weekly'));
        Http::swap(new Factory);
        Http::fake(['*/v1/court/admin/weeklyOabRerun' => Http::response(['result' => true])]);
        $result = $this->jobs()->runNow('monitors.oab.weekly');
        $this->assertGreaterThan(0, $result['searches']);
        $saved = LawsuitMonitor::admin()->find($id);
        $this->assertSame('FOUND', $saved->status);
        $this->assertNotEmpty($saved->result);
    }

    public function test_releitura_oab_com_falha_da_fonte_fica_visivel_e_nao_perde_o_periodo(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $known = $this->lawsuit(self::number());
        $lastSync = Carbon::parse('2026-11-01T12:00:00Z');
        // OAB só desta busca: a releitura percorre também as buscas deixadas pelos outros testes.
        $oab = (string) random_int(10000000, 99999999);
        $id = $this->seedFound($tenant->id, $user->id, [$known], ['lastSyncAt' => $lastSync, 'oabNumber' => $oab]);
        Http::swap(new Factory);
        Http::fake(['*/v1/court/admin/weeklyOabRerun' => Http::response(['result' => true])]);
        $since = [];
        $this->court->oab = static function ($n, $uf, $court, $from) use (&$since, $oab) {
            if ($n !== $oab) {
                return [];
            }
            $since[] = $from;

            throw Errors::upstream('DJEN fora do ar.');
        };
        $this->jobs()->runNow('monitors.oab.weekly');
        $failed = LawsuitMonitor::admin()->find($id);
        // A busca continua concluída, com os resultados e a marca de leitura de antes; a falha aparece nela.
        $this->assertSame(['FOUND', MonitorsService::OAB_RERUN_FAILED], [$failed->status, $failed->errorCode]);
        $this->assertEquals($lastSync, $failed->lastSyncAt);
        $this->assertCount(1, $failed->result);
        $view = $client->get("/lawsuit-monitors/$id")->json();
        $this->assertSame(['FOUND', 'OAB_RERUN_FAILED'], [$view['status'], $view['errorCode']]);
        $this->assertStringContainsString('releitura semanal da OAB não foi concluída', $view['errorMessage']);
        $this->assertSame(0, Alert::admin()->where('tenantId', $tenant->id)->where('title', 'like', '%pela OAB')->count());

        // A releitura seguinte consulta o mesmo período, grava o novo processo e apaga o aviso.
        $fresh = $this->lawsuit(self::number());
        $this->court->oab = static function ($n, $uf, $court, $from) use (&$since, $known, $fresh, $oab) {
            if ($n !== $oab) {
                return [];
            }
            $since[] = $from;

            return [$known, $fresh];
        };
        $this->assertGreaterThanOrEqual(1, $this->jobs()->runNow('monitors.oab.weekly')['added']);
        $this->assertEquals([$lastSync, $lastSync], $since);
        $done = LawsuitMonitor::admin()->find($id);
        $this->assertSame(['FOUND', null, null], [$done->status, $done->errorCode, $done->errorMessage]);
        $this->assertSame([$known['cnjNumber'], $fresh['cnjNumber']], array_column($done->result, 'cnjNumber'));
        $this->assertTrue($done->lastSyncAt->gt($lastSync));
        $this->assertSame(1, Alert::admin()->where('tenantId', $tenant->id)->where('userId', $user->id)->where('title', '1 novo processo encontrado pela OAB')->count());
    }

    /** A busca das boas-vindas cadastra sozinha o que acha; o processo da releitura entra pelo mesmo caminho. */
    public function test_releitura_oab_adiciona_os_processos_novos_na_busca_das_boas_vindas(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $oab = (string) random_int(10000000, 99999999);
        $complete = ['provenance' => ['source' => 'ODJUD', 'complete' => true], 'movements' => [self::HISTORY]];
        $known = $this->lawsuit(self::number(), ['importedMatterId' => 'processo-antigo']);
        // Achado por uma releitura anterior, que gravava sem marcar a pendência.
        $stuck = $this->lawsuit(self::number(), $complete);
        $id = $this->seedFound($tenant->id, $user->id, [$known, $stuck], ['oabNumber' => $oab, 'status' => 'FOUND', 'autoImport' => true, 'autoImportPending' => false, 'lastSyncAt' => Carbon::now()->subWeek()]);
        $fresh = $this->lawsuit(self::number(), $complete);
        $stale = $this->lawsuit(self::number(), ['stale' => true]);
        Http::swap(new Factory);
        Http::fake(['*/v1/court/admin/weeklyOabRerun' => Http::response(['result' => true])]);
        $this->court->oab = static fn ($n) => $n === $oab ? [$known, $fresh, $stale] : [];
        $this->jobs()->runNow('monitors.oab.weekly');

        $this->assertTrue((bool) LawsuitMonitor::admin()->find($id)->autoImportPending);
        $this->assertSame(2, $client->get("/lawsuit-monitors/$id")->json('importWaitingCount'));
        $this->jobs()->runNow('monitors.auto-import.recover');
        $this->assertNull($this->jobs()->find("monitor-auto-$id-0-3"), 'O processo parado fica fora da importação automática.');
        foreach ([1, 2] as $index) {
            $job = $this->jobs()->find("monitor-auto-$id-0-$index");
            $this->assertSame($user->id, $job['data']['__userId'] ?? null);
            $this->jobs()->runNow('monitors.auto-import', $job['data']);
        }
        $saved = LawsuitMonitor::admin()->find($id);
        $this->assertFalse((bool) $saved->autoImportPending);
        $this->assertNotEmpty($saved->result[1]['importedMatterId']);
        $this->assertTrue((bool) Matter::admin()->find($saved->result[2]['importedMatterId'])->isMonitored);
        $alert = Alert::admin()->where('userId', $user->id)->where('title', '2 novos processos encontrados pela OAB')->sole();
        $this->assertSame('Os processos elegíveis estão sendo adicionados ao escritório e monitorados até o limite do plano.', $alert->body);
        $this->assertSame([3, 0], [$client->get("/lawsuit-monitors/$id")->json('importedCount'), $client->get("/lawsuit-monitors/$id")->json('importFailedCount')]);
    }

    public function test_busca_por_oab_incompleta_diz_o_que_ficou_de_fora(): void
    {
        ['client' => $client] = $this->createTenantWithOwner();
        $found = $this->lawsuit(self::number());
        $lost = array_map(static fn () => self::number(), range(1, 7));
        $this->court->oab = static function ($n, $uf, $court, $since, $options) use ($found, $lost) {
            ($options['onGaps'])(['incomplete' => true, 'withoutParties' => $lost]);

            return [$found];
        };
        $item = $this->complete($client, ['mode' => 'OAB_BATCH', 'oabNumber' => '123456', 'oabUf' => 'SP'])['body']['items'][0];
        $this->assertSame(['FOUND', 'SEARCH_PARTIAL'], [$item['status'], $item['errorCode']]);
        $this->assertStringContainsString('a lista pode estar incompleta', $item['errorMessage']);
        $this->assertStringContainsString('7 processos ficaram fora da lista', $item['errorMessage']);
        $this->assertStringContainsString(Validators::formatCnj($lost[4]).' e mais 2.', $item['errorMessage']);
        // O aviso é curto; o detalhe da busca traz todos os números, para a pessoa buscar cada um.
        $this->assertSame(array_map(Validators::formatCnj(...), $lost), $client->get("/lawsuit-monitors/{$item['id']}")->json('withoutParties'));
        $this->assertArrayNotHasKey('withoutParties', $client->get('/lawsuit-monitors')->json('items.0'));
        $alert = Alert::admin()->where('userId', $client->userId)->where('title', 'Busca de processos concluída em parte')->sole();
        $this->assertSame('1 processo encontrado. '.$item['errorMessage'], $alert->body);

        // Leitura inteira, só com um processo sem as duas partes.
        $this->court->oab = static function ($n, $uf, $court, $since, $options) use ($found, $lost) {
            ($options['onGaps'])(['incomplete' => false, 'withoutParties' => [$lost[0]]]);

            return [$found];
        };
        $item = $this->complete($client, ['mode' => 'OAB_BATCH', 'oabNumber' => '123456', 'oabUf' => 'SP'])['body']['items'][0];
        $this->assertSame('SEARCH_WITHOUT_PARTIES', $item['errorCode']);
        $this->assertSame('1 processo ficou fora da lista porque as fontes não informaram as duas partes: '.Validators::formatCnj($lost[0]).'. Para incluí-lo, busque pelo número.', $item['errorMessage']);
        $this->assertSame(1, Alert::admin()->where('userId', $client->userId)->where('title', 'Busca de processos concluída')->count());
    }

    public function test_boas_vindas_com_busca_parcial_devolve_o_motivo(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $this->seedFound($tenant->id, $user->id, [$this->lawsuit(self::number())], ['autoImport' => true, 'errorCode' => 'SEARCH_PARTIAL', 'errorMessage' => 'A lista pode estar incompleta.']);
        $search = $client->get('/lawsuit-monitors/welcome-oab')->json('search');
        $this->assertSame(['SEARCH_PARTIAL', 'A lista pode estar incompleta.'], [$search['errorCode'], $search['errorMessage']]);
    }

    public function test_releitura_oab_incompleta_guarda_o_achado_avisa_e_nao_avanca_a_data(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $oab = (string) random_int(10000000, 99999999);
        $lastSync = Carbon::parse('2026-11-01T12:00:00Z');
        $known = $this->lawsuit(self::number());
        $id = $this->seedFound($tenant->id, $user->id, [$known], ['lastSyncAt' => $lastSync, 'oabNumber' => $oab]);
        Http::swap(new Factory);
        Http::fake(['*/v1/court/admin/weeklyOabRerun' => Http::response(['result' => true])]);
        $fresh = $this->lawsuit(self::number());
        $gaps = ['incomplete' => true, 'withoutParties' => []];
        $this->court->oab = static function ($n, $uf, $court, $since, $options) use ($oab, $fresh, &$gaps) {
            if ($n !== $oab) {
                return [];
            }
            if ($gaps) {
                ($options['onGaps'])($gaps);
            }

            return [$fresh];
        };
        $this->jobs()->runNow('monitors.oab.weekly');
        $saved = LawsuitMonitor::admin()->find($id);
        $this->assertCount(2, $saved->result);
        $this->assertSame(MonitorsService::OAB_RERUN_FAILED, $saved->errorCode);
        $this->assertEquals($lastSync, $saved->lastSyncAt);

        // Leitura inteira: a data avança, e só o processo novo sem as partes é avisado (o já conhecido não).
        $lost = self::number();
        $gaps = ['incomplete' => false, 'withoutParties' => [$known['cnjNumber'], $lost]];
        $this->jobs()->runNow('monitors.oab.weekly');
        $saved = LawsuitMonitor::admin()->find($id);
        $this->assertTrue($saved->lastSyncAt->gt($lastSync));
        $this->assertSame('SEARCH_WITHOUT_PARTIES', $saved->errorCode);
        $this->assertStringContainsString(Validators::formatCnj($lost), $saved->errorMessage);
        $this->assertStringNotContainsString(Validators::formatCnj($known['cnjNumber']), $saved->errorMessage);
    }

    /** Os números sem as duas partes de cada leitura se somam, e a falha de uma releitura não os apaga. */
    public function test_releitura_oab_com_falha_mantem_os_processos_sem_as_duas_partes(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $oab = (string) random_int(10000000, 99999999);
        $id = $this->seedFound($tenant->id, $user->id, [$this->lawsuit(self::number())], ['lastSyncAt' => Carbon::parse('2026-11-01T12:00:00Z'), 'oabNumber' => $oab]);
        Http::swap(new Factory);
        Http::fake(['*/v1/court/admin/weeklyOabRerun' => Http::response(['result' => true])]);
        [$first, $second, $third] = [self::number(), self::number(), self::number()];
        $fresh = [];
        $gaps = ['incomplete' => false, 'withoutParties' => [$first, $second]];
        $this->court->oab = static function ($n, $uf, $court, $since, $options) use ($oab, &$gaps, &$fresh) {
            if ($n !== $oab) {
                return [];
            }
            if ($gaps === null) {
                throw Errors::upstream('DJEN fora do ar.');
            }
            ($options['onGaps'])($gaps);

            return $fresh;
        };
        $rerun = function () use ($client, $id) {
            $this->jobs()->runNow('monitors.oab.weekly');
            $view = $client->get("/lawsuit-monitors/$id")->json();

            return [$view['errorCode'], $view['withoutParties'], $view['errorMessage']];
        };
        $numbers = static fn (string ...$cnjs) => array_map(Validators::formatCnj(...), $cnjs);
        $this->assertSame(['SEARCH_WITHOUT_PARTIES', $numbers($first, $second)], array_slice($rerun(), 0, 2));

        $gaps = null;
        [$code, $list, $message] = $rerun();
        $this->assertSame(['OAB_RERUN_FAILED', $numbers($first, $second)], [$code, $list]);
        $this->assertStringContainsString('releitura semanal da OAB não foi concluída', $message);
        $this->assertStringContainsString('2 processos ficaram fora da lista', $message);

        // A releitura seguinte só procura o período novo: soma o que achou e tira o que passou a ter as partes.
        $gaps = ['incomplete' => false, 'withoutParties' => [$third]];
        $fresh = [$this->lawsuit($first)];
        [$code, $list, $message] = $rerun();
        $this->assertSame(['SEARCH_WITHOUT_PARTIES', $numbers($second, $third)], [$code, $list]);
        $this->assertStringNotContainsString('releitura', $message);

        // Os que o escritório cadastrou pelo número saem do aviso.
        foreach ([$second, $third] as $cnj) {
            Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => 'Autor x Réu', 'cnjNumber' => $cnj, 'responsibleId' => $user->id, 'createdById' => $user->id]);
        }
        $gaps = ['incomplete' => false, 'withoutParties' => []];
        $this->assertSame([null, [], null], $rerun());
    }

    /** `lastSyncAt` da busca por OAB é o ponto de partida da próxima releitura: importar não pode empurrá-lo. */
    public function test_importar_nao_encurta_o_periodo_da_proxima_releitura_oab(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $lastSync = Carbon::now()->subDays(5)->startOfSecond();
        $id = $this->seedFound($tenant->id, $user->id, [$this->lawsuit(self::number()), $this->lawsuit(self::number())], ['lastSyncAt' => $lastSync]);
        $this->assertSame(200, $client->post("/lawsuit-monitors/$id/import", ['resultIndex' => 0])->status());
        $this->assertEquals($lastSync, LawsuitMonitor::admin()->find($id)->lastSyncAt);
    }

    public function test_releitura_oab_nao_consulta_a_fonte_sem_a_busca_no_plano(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $oab = (string) random_int(10000000, 99999999);
        $id = $this->seedFound($tenant->id, $user->id, [], ['status' => 'NOT_FOUND', 'oabNumber' => $oab]);
        $this->setPlanFunctions($tenant->id, ['lawsuitSearch' => false]);
        Http::swap(new Factory);
        Http::fake(['*/v1/court/admin/weeklyOabRerun' => Http::response(['result' => true])]);
        $calls = 0;
        $this->court->oab = static function ($n) use (&$calls, $oab) {
            $calls += $n === $oab ? 1 : 0;

            return [];
        };
        $this->jobs()->runNow('monitors.oab.weekly');
        $this->assertSame(0, $calls);
        $saved = LawsuitMonitor::admin()->find($id);
        $this->assertSame(['NOT_FOUND', null, null], [$saved->status, $saved->lastSyncAt, $saved->errorCode]);
    }

    public function test_recuperacao_da_importacao_automatica_espera_a_funcao_voltar_ao_plano(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $id = $this->seedFound($tenant->id, $user->id, [$this->lawsuit(self::number())], ['autoImport' => true, 'autoImportPending' => true]);
        $this->setPlanFunctions($tenant->id, ['lawsuitSearch' => false]);
        $this->jobs()->runNow('monitors.auto-import.recover');
        $this->assertNull($this->jobs()->find("monitor-auto-$id-0-0"));
        $this->assertTrue((bool) LawsuitMonitor::admin()->find($id)->autoImportPending);
        $this->setPlanFunctions($tenant->id, ['lawsuitSearch' => true]);
        $this->jobs()->runNow('monitors.auto-import.recover');
        $this->assertNotNull($this->jobs()->find("monitor-auto-$id-0-0"));
    }
}
