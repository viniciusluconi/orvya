<?php

namespace Tests\Feature;

use App\Core\Jobs\JobsService;
use App\Core\Shared\Validators;
use App\Models\Alert;
use App\Models\Matter;
use App\Models\MonitoringTarget;
use App\Models\ProcessMonitoring;
use App\Models\PublicationSearch;
use App\Models\Tenant;
use App\Modules\SearchApi\ModalityParameters;
use App\Modules\SearchApi\SearchApiJobs;
use Illuminate\Http\Client\Factory;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Gateway da API Buscas: rotas, flags e validações ficam no Laravel; a execução é simulada com `Http::fake`. */
class SearchApiGatewayTest extends TestCase
{
    private const BASE = '/superadmin/api-buscas';

    /** @var list<array{path: string, body: array<string, mixed>}> */
    private array $calls = [];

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
        $this->calls = [];
        Http::fake(function (Request $request) {
            $path = (string) parse_url($request->url(), PHP_URL_PATH);
            $this->calls[] = ['path' => $path, 'body' => $request->data()];
            $method = basename($path);
            if ($method === 'source') {
                return Http::response(['result' => ['enabled' => true, 'configured' => true, 'config' => new \stdClass]]);
            }
            if (str_starts_with($path, '/v1/court/jobs/')) {
                return Http::response(['result' => ['job' => $method], 'alerts' => []]);
            }

            return Http::response(['result' => ['method' => $method, 'config' => new \stdClass]]);
        });
    }

    private function admin()
    {
        return $this->createSuperAdmin('SUPER_ADMIN', ['PLATFORM', 'OPERATIONS'])['client'];
    }

    private function last(): array
    {
        return $this->calls[array_key_last($this->calls)];
    }

    public function test_restringe_a_area_e_as_mutacoes_ao_papel_correto(): void
    {
        $office = $this->createTenantWithOwner();
        $support = $this->createSuperAdmin('SUPPORT', ['PLATFORM', 'OPERATIONS'])['client'];
        $clients = $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS'])['client'];
        $this->assertSame(404, $office['client']->get(self::BASE)->status());
        $this->assertSame(403, $clients->get(self::BASE)->status());
        $this->assertSame(200, $support->get(self::BASE)->status());
        $this->assertSame(403, $support->put(self::BASE.'/courts/tjsp', ['enabled' => true])->status());
        $this->assertSame(403, $support->post(self::BASE.'/sources/DJEN/test')->status());
        // `availability` exige a área PLATFORM, e não a OPERATIONS da classe.
        $this->assertSame(200, $this->createSuperAdmin('SUPER_ADMIN', ['PLATFORM'])['client']->get(self::BASE.'/availability')->status());
        $this->assertSame(403, $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS'])['client']->get(self::BASE.'/availability')->status());
    }

    public function test_todas_as_rotas_delegam_ao_metodo_e_argumentos_do_servico(): void
    {
        $admin = $this->admin();
        $cases = [
            ['get', '', [], 'overview', ['7d'], 200],
            ['get', '/jobs/j1', [], 'jobStatus', ['j1'], 200],
            ['get', '/coverage', [], 'coverage', [], 200],
            ['get', '/credentials', [], 'credentials', [], 200],
            ['get', '/captcha?period=24h', [], 'captcha', ['24h'], 200],
            ['get', '/captcha/solves?page=2&pageSize=10', [], 'captchaSolves', [2, 10], 200],
            ['put', '/captcha', ['enabled' => true, 'dailyBudgetUsd' => ''], 'saveCaptcha', [['enabled' => true]], 200],
            ['post', '/captcha/test', [], 'testCaptcha', [], 200],
            ['del', '/captcha', null, 'clearCaptcha', [], 200],
            ['get', '/courts/tjsp?period=30d', [], 'detail', ['tjsp', '30d'], 200],
            ['get', '/courts/tjsp/events?page=3', [], 'events', ['tjsp', 3, 30], 200],
            ['put', '/courts/tjsp', ['dailyLimit' => '80', 'intervalSeconds' => ''], 'saveCourt', ['tjsp', ['dailyLimit' => 80]], 200],
            ['post', '/courts/tjsp/test', ['grade' => 'G2'], 'testCourt', ['tjsp', 'G2'], 200],
            ['put', '/courts/tjpr/account', ['useAccount' => true, 'username' => ' u '], 'account', ['tjpr', 'save', ['useAccount' => true, 'username' => 'u']], 200],
            ['del', '/courts/tjpr/account', null, 'account', ['tjpr', 'delete'], 200],
            ['post', '/courts/tjpr/account/test', [], 'account', ['tjpr', 'test'], 200],
            ['get', '/sources/JUSBR', [], 'source', ['JUSBR'], 200],
            ['put', '/sources/DATAJUD', ['enabled' => false], 'saveSource', ['DATAJUD', ['enabled' => false]], 200],
            ['post', '/sources/DJEN/test', [], 'testSource', ['DJEN'], 200],
            ['post', '/sources/JUSBR/restart', [], 'restart', ['JUSBR'], 200],
            ['del', '/sources/JUSBR', null, 'removeSource', ['JUSBR'], 200],
            ['post', '/daily-list/run', [], 'dailyRun', [], 202],
        ];
        foreach ($cases as [$verb, $path, $body, $method, $args, $status]) {
            $response = $verb === 'get' ? $admin->get(self::BASE.$path) : ($verb === 'del' ? $admin->del(self::BASE.$path) : $admin->{$verb}(self::BASE.$path, $body));
            $this->assertSame($status, $response->status(), "$verb $path: ".$response->getContent());
            $call = $this->last();
            $this->assertSame("/v1/court/admin/$method", $call['path'], "$verb $path");
            $this->assertEquals($args, $call['body']['args'], "$verb $path");
            $this->assertArrayHasKey('userId', $call['body']['context']);
        }
    }

    public function test_preserva_objeto_vazio_da_resposta_do_servico(): void
    {
        $this->assertStringContainsString('"config":{}', $this->admin()->get(self::BASE.'/coverage')->getContent());
    }

    public function test_validacoes_nao_chegam_ao_servico(): void
    {
        $admin = $this->admin();
        foreach ([
            ['get', '?period=invalid', []],
            ['put', '/courts/tjsp', ['intervalSeconds' => 0]],
            ['put', '/courts/tjsp', ['enabled' => true, 'unknown' => true]],
            ['post', '/courts/tjsp/test', ['grade' => 'G9']],
            ['put', '/courts/tjpr/account', ['username' => 'sem useAccount']],
            ['put', '/captcha', ['apiKey' => 'curta']],
            ['put', '/sources/JUSBR', ['cpf' => '11111111111']],
            ['put', '/sources/JUSBR', ['totpSecret' => 'abc']],
            ['put', '/sources/JUSBR', ['extraHosts' => ['nao é host']]],
            ['get', '/sources/INVALIDA', []],
        ] as [$verb, $path, $body]) {
            $this->calls = [];
            $response = $verb === 'get' ? $admin->get(self::BASE.$path) : $admin->{$verb}(self::BASE.$path, $body);
            $this->assertSame(422, $response->status(), "$verb $path");
            $this->assertSame([], $this->calls, "$verb $path");
        }
    }

    public function test_erro_do_servico_e_repassado(): void
    {
        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['error' => ['code' => 'NOT_FOUND', 'message' => 'Conector não encontrado.', 'details' => null]], 404)]);
        $response = $this->admin()->get(self::BASE.'/courts/nao-existe');
        $this->assertSame(404, $response->status());
        $this->assertSame('Conector não encontrado.', $response->json('error.message'));
    }

    public function test_catalogo_exige_permissao_de_criar_e_nao_e_capturado_por_detalhe(): void
    {
        $owner = $this->createTenantWithOwner();
        $response = $owner['client']->get('/lawsuit-monitors/catalog');
        $this->assertSame(200, $response->status(), $response->getContent());
        $this->assertSame('catalog', $response->json('method'));
        $this->assertSame('/v1/court/admin/catalog', $this->last()['path']);
    }

    public function test_crons_registrados_com_os_padroes_do_original(): void
    {
        $crons = collect($this->app->make(JobsService::class)->listCrons())->pluck('pattern', 'name');
        foreach ([
            'searchApi.publications' => '0 */2 * * *', 'searchApi.sessions' => '* * * * *', 'searchApi.captcha.balance' => '0 */6 * * *',
            'searchApi.dailyList' => '35 * * * *', 'searchApi.probes' => '0 4 * * 1', 'searchApi.datajud.enrich' => '0 */8 * * *',
            'searchApi.metrics' => '15 3 * * *', 'searchApi.cleanup' => '30 3 * * *',
            'monitors.auto-import.recover' => '* * * * *', 'monitors.search.recover' => '* * * * *', 'monitors.sync' => '* * * * *', 'monitors.oab.weekly' => '0 5 * * 0',
        ] as $name => $pattern) {
            $this->assertSame($pattern, $crons[$name] ?? null, $name);
        }
    }

    public function test_cron_chama_o_job_e_entrega_os_alertas(): void
    {
        $owner = $this->createTenantWithOwner();
        Http::swap(new Factory);
        Http::fake(['*/v1/court/jobs/searchApi.publications' => Http::response(['result' => ['added' => 1], 'alerts' => [[
            'userIds' => [$owner['user']->id],
            'input' => ['tenantId' => $owner['tenant']->id, 'category' => 'PUBLICATION', 'title' => '1 nova(s) publicação(ões) recebida(s)', 'link' => '/app/publications'],
        ]]])]);
        $result = $this->app->make(JobsService::class)->runNow('searchApi.publications');
        $this->assertSame(['added' => 1], $result);
        $this->assertSame(1, Alert::admin()->where('tenantId', $owner['tenant']->id)->where('category', 'PUBLICATION')->count());
    }

    public function test_captura_de_publicacoes_deixa_a_falha_visivel_por_pesquisa(): void
    {
        $owner = $this->createTenantWithOwner();
        $search = fn (array $extra = []) => PublicationSearch::admin()->create($extra + [
            'tenantId' => $owner['tenant']->id, 'personKind' => 'PF', 'name' => 'Ana Ribeiro Prado', 'homonymRisk' => false, 'oabNumber' => '123456', 'oabUf' => 'SP',
            'scope' => 'ALL', 'states' => [], 'recipientIds' => [$owner['user']->id], 'isActive' => true, 'activeFrom' => Carbon::now()->subDay(),
        ]);
        $read = $search(['lastError' => SearchApiJobs::CAPTURE_FAILURE, 'lastErrorAt' => Carbon::now()->subHours(2)]);
        $broken = $search();
        $waiting = $search(['activeFrom' => Carbon::now()->addDay()]);
        Http::swap(new Factory);
        Http::fake(['*/v1/court/jobs/searchApi.publications' => Http::response(['result' => ['searches' => 2, 'added' => 0, 'synced' => [$read->id], 'failed' => [$broken->id]], 'alerts' => []])]);
        $this->assertSame(['searches' => 2, 'added' => 0, 'synced' => [$read->id], 'failed' => [$broken->id]], $this->app->make(JobsService::class)->runNow('searchApi.publications'));
        $this->assertNull(PublicationSearch::admin()->find($read->id)->lastError, 'leitura concluída limpa a falha anterior');
        $failed = PublicationSearch::admin()->find($broken->id);
        $this->assertSame(SearchApiJobs::CAPTURE_FAILURE, $failed->lastError);
        $this->assertNotNull($failed->lastErrorAt);
        // A tela de configuração recebe a situação de cada pesquisa.
        Tenant::admin()->where('id', $owner['tenant']->id)->update(['customLimits' => json_encode(['publicationNames' => ['value' => 5]])]);
        $listed = collect($owner['client']->get('/publication-searches')->json('items'))->keyBy('id');
        $this->assertSame(SearchApiJobs::CAPTURE_FAILURE, $listed[$broken->id]['lastError']);
        $this->assertNull($listed[$read->id]['lastError']);

        // Escritórios que a rodada não lê (suspenso, sem publicações no plano) não recebem o aviso de falha.
        $suspended = $this->createTenantWithOwner();
        Tenant::admin()->where('id', $suspended['tenant']->id)->update(['status' => 'SUSPENDED']);
        $withoutFunction = $this->createTenantWithOwner();
        $this->setPlanFunctions($withoutFunction['tenant']->id, ['publications' => false]);
        $outside = array_map(fn (array $office) => PublicationSearch::admin()->create([
            'tenantId' => $office['tenant']->id, 'personKind' => 'PF', 'name' => 'Ana Ribeiro Prado', 'homonymRisk' => false, 'oabNumber' => '123456', 'oabUf' => 'SP',
            'scope' => 'ALL', 'states' => [], 'recipientIds' => [$office['user']->id], 'isActive' => true, 'activeFrom' => Carbon::now()->subDay(),
        ])->id, [$suspended, $withoutFunction]);

        // Sem resposta do serviço: todas as pesquisas que a rodada leria ficam marcadas, e o cron registra a falha.
        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['error' => ['code' => 'INTERNAL', 'message' => 'Falha.', 'details' => null]], 500)]);
        $thrown = null;
        try {
            $this->app->make(JobsService::class)->runNow('searchApi.publications');
        } catch (\Throwable $error) {
            $thrown = $error;
        }
        $this->assertNotNull($thrown, 'a falha do serviço não é engolida');
        $this->assertSame(SearchApiJobs::CAPTURE_FAILURE, PublicationSearch::admin()->find($read->id)->lastError);
        $this->assertNull(PublicationSearch::admin()->find($waiting->id)->lastError, 'pesquisa ainda na carência de 48h não é lida nem marcada');
        foreach ($outside as $id) {
            $this->assertNull(PublicationSearch::admin()->find($id)->lastError, 'escritório fora da rodada não é marcado');
        }
    }

    private function monitoredMatter(array $owner, int $seq): ProcessMonitoring
    {
        $n = (string) $seq;
        $cnj = $n.Validators::cnjCheckDigits($n, '2026', '8', '26', '0001').'20268260001';
        $matter = Matter::admin()->create(['tenantId' => $owner['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Autor x Réu', 'cnjNumber' => $cnj, 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        $this->assertSame(200, $owner['client']->post("/matters/{$matter->id}/monitor")->status());

        return ProcessMonitoring::admin()->where('tenantId', $owner['tenant']->id)->where('cnjNumber', $cnj)->firstOrFail();
    }

    public function test_enrich_reconcilia_cotas_antes_de_chamar_o_servico(): void
    {
        $owner = $this->createTenantWithOwner();
        $monitoring = $this->monitoredMatter($owner, 7700000 + random_int(0, 99999));
        // Vínculo sem processo ativo: só a reconciliação do Laravel o remove.
        $target = MonitoringTarget::admin()->where('monitoringId', $monitoring->id)->firstOrFail();
        Matter::admin()->where('id', $target->matterId)->update(['status' => 'CLOSED']);
        $this->calls = [];
        $result = $this->app->make(JobsService::class)->runNow('searchApi.datajud.enrich');
        $this->assertSame(['job' => 'searchApi.datajud.enrich'], $result);
        $this->assertSame(['/v1/court/admin/source', '/v1/court/jobs/searchApi.datajud.enrich'], array_column($this->calls, 'path'));
        $this->assertFalse(MonitoringTarget::admin()->where('id', $target->id)->exists());
        $this->assertFalse((bool) ProcessMonitoring::admin()->find($monitoring->id)->requested);
    }

    public function test_enrich_nao_roda_sem_datajud_configurado(): void
    {
        Http::swap(new Factory);
        Http::fake(['*/v1/court/admin/source' => Http::response(['result' => ['enabled' => true, 'configured' => false]]), '*' => Http::response(['result' => null, 'alerts' => []])]);
        $this->assertSame(['enriched' => 0], $this->app->make(JobsService::class)->runNow('searchApi.datajud.enrich'));
        Http::assertNotSent(static fn (Request $r) => str_contains($r->url(), '/v1/court/jobs/'));
    }

    public function test_parametros_de_modalidade(): void
    {
        $n = '1234567';
        $tjsp = $n.Validators::cnjCheckDigits($n, '2026', '8', '26', '0001').'20268260001';
        $modality = ['fields' => [
            ['name' => 'numero', 'label' => 'N', 'type' => 'cnj', 'required' => true, 'accepts' => [['jtr' => ['816']]], 'acceptsMessage' => 'Outro tribunal.'],
            ['name' => 'codigo', 'label' => 'C', 'type' => 'text', 'required' => false, 'pattern' => '^\d{2,8}[A-Z]?$', 'patternMessage' => 'Código inválido.', 'maxLength' => 9, 'uppercase' => true],
            ['name' => 'uf', 'label' => 'U', 'type' => 'select', 'required' => true, 'options' => [['value' => 'PR', 'label' => 'PR']], 'default' => 'PR'],
        ]];
        $this->assertSame(['ok' => false, 'fields' => ['numero' => 'Outro tribunal.']], ModalityParameters::validate($modality, ['numero' => $tjsp]));
        $this->assertSame('Campo não aceito nesta modalidade.', ModalityParameters::validate($modality, ['x' => '1'])['fields']['x']);
        $ok = ModalityParameters::validate(['fields' => [$modality['fields'][1], $modality['fields'][2]]], ['codigo' => ' 12.34a ']);
        $this->assertSame(['codigo' => '1234A', 'uf' => 'PR'], $ok['values']);
    }
}
