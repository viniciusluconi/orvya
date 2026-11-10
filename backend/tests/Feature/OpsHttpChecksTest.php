<?php

namespace Tests\Feature;

use App\Models\OpsHttpCheck;
use App\Models\OpsHttpCheckResult;
use App\Modules\Ops\OpsHttpChecksService;
use App\Modules\Ops\OpsNetProbe;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Porte de httpchecks.service.test.ts e ops-httpchecks.api.test.ts: SSRF e resultados, sem rede real. */
class OpsHttpChecksTest extends TestCase
{
    /** @var array<string, list<string>> */
    private array $dns = ['publico.test' => ['93.184.216.34'], 'localhost.' => ['127.0.0.1'], 'rebind.test' => ['93.184.216.34', '10.0.0.1']];

    private array $hits = [];

    protected function setUp(): void
    {
        parent::setUp();
        config(['app.url' => 'http://localhost:5173', 'orvya.ops_agent.httpcheck_allowed_hosts' => 'interno.autorizado']);
        $test = $this;
        app()->instance(OpsNetProbe::class, new class($test) extends OpsNetProbe
        {
            public function __construct(private OpsHttpChecksTest $test) {}

            public function resolve(string $host): array
            {
                return $this->test->resolveFake($host);
            }

            public function tlsDaysLeft(string $host, int $port, int $timeoutMs = 5000, ?string $ip = null): ?int
            {
                return 42;
            }
        });
        Http::fake(function (ClientRequest $r) {
            $this->hits[] = $r->url();
            $path = parse_url($r->url(), PHP_URL_PATH);

            return match ($path) {
                '/redirect-internal' => Http::response('', 302, ['Location' => 'http://127.0.0.1:9/secret']),
                '/redirect-local' => Http::response('', 302, ['Location' => '/ok']),
                '/loop' => Http::response('', 302, ['Location' => '/loop']),
                default => Http::response('conteudo esperado'),
            };
        });
    }

    public function resolveFake(string $host): array
    {
        return $this->dns[$host] ?? [];
    }

    private function check(string $url, array $extra = []): OpsHttpCheck
    {
        return OpsHttpCheck::admin()->create($extra + ['name' => 'c-'.self::uid(), 'url' => $url, 'method' => 'GET', 'timeoutMs' => 3000, 'expectedStatus' => 200, 'keyword' => null, 'checkTls' => false]);
    }

    private function run_(string $url, array $extra = []): OpsHttpCheckResult
    {
        return app(OpsHttpChecksService::class)->runOne($this->check($url, $extra));
    }

    public function test_recusa_ip_interno_literal_sem_conectar(): void
    {
        foreach (['http://127.0.0.1:9/', 'http://2130706433:9/', 'http://0x7f.1:9/', 'http://[::1]:9/', 'http://[::ffff:127.0.0.1]:9/', 'http://169.254.169.254/latest/meta-data/'] as $url) {
            $this->assertStringContainsString('Destino interno bloqueado', (string) $this->run_($url)->error, $url);
        }
        $this->assertSame([], $this->hits);
    }

    public function test_nome_que_resolve_para_interno_e_barrado(): void
    {
        $this->assertStringContainsString('Destino interno bloqueado', (string) $this->run_('http://localhost.:9/')->error);
        // Qualquer endereço interno na resposta do DNS barra: a conexão poderia escolher justamente esse.
        $this->assertStringContainsString('Destino interno bloqueado', (string) $this->run_('http://rebind.test/')->error);
        $this->assertSame([], $this->hits);
    }

    public function test_nome_sem_resolucao_falha_fechado(): void
    {
        $r = $this->run_('http://inexistente.test/');
        $this->assertFalse($r->ok);
        $this->assertStringContainsString('não foi possível resolver', (string) $r->error);
        $this->assertSame([], $this->hits);
    }

    public function test_conexao_externa_fixa_o_endereco_conferido(): void
    {
        $options = null;
        Http::swap(new \Illuminate\Http\Client\Factory);
        Http::fake(function ($r, $o) use (&$options) {
            $options = $o;

            return Http::response('ok');
        });
        $r = $this->run_('http://publico.test/');
        $this->assertTrue($r->ok);
        $this->assertSame(['publico.test:80:93.184.216.34'], $options['curl'][CURLOPT_RESOLVE]);
    }

    public function test_host_autorizado_com_palavra_chave_e_redirecionamento_local(): void
    {
        $ok = $this->run_('http://localhost:5173/ok', ['keyword' => 'esperado']);
        $this->assertSame([true, 200, null], [$ok->ok, $ok->status, $ok->error]);
        $redir = $this->run_('http://localhost:5173/redirect-local');
        $this->assertSame([true, 200], [$redir->ok, $redir->status]);
        $this->assertSame(['http://localhost:5173/redirect-local', 'http://localhost:5173/ok'], array_slice($this->hits, 1));
        $this->assertTrue($this->run_('http://interno.autorizado/ok')->ok);
        $miss = $this->run_('http://localhost:5173/ok', ['keyword' => 'ausente']);
        $this->assertFalse($miss->ok);
        $this->assertStringContainsString('não encontrada', (string) $miss->error);
    }

    public function test_redirecionamento_para_interno_e_barrado_no_salto(): void
    {
        $r = $this->run_('http://localhost:5173/redirect-internal');
        $this->assertFalse($r->ok);
        $this->assertStringContainsString('Destino interno bloqueado', (string) $r->error);
    }

    public function test_limita_a_cadeia_de_redirecionamentos(): void
    {
        $this->assertStringContainsString('redirecionamentos demais', (string) $this->run_('http://localhost:5173/loop')->error);
        $this->assertCount(6, $this->hits);
    }

    public function test_recusa_cadastro_de_destino_interno_e_outro_protocolo(): void
    {
        $sa = $this->createSuperAdmin()['client'];
        foreach (['http://10.0.0.1/', 'http://localhost./'] as $url) {
            $res = $sa->post('/superadmin/ops/http-checks', ['name' => 'xx', 'url' => $url]);
            $res->assertStatus(422);
            $this->assertSame('url', $res->json('error.details.fieldErrors.0.path'));
        }
        $sa->post('/superadmin/ops/http-checks', ['name' => 'xx', 'url' => 'file:///etc/passwd'])->assertStatus(422);
        $sa->post('/superadmin/ops/http-checks', ['name' => 'xx', 'url' => 'ftp://x'])->assertStatus(422);
        $id = $sa->post('/superadmin/ops/http-checks', ['name' => 'xx', 'url' => 'http://localhost:5173/', 'checkTls' => false])->assertStatus(201)->json('id');
        $sa->del("/superadmin/ops/http-checks/$id")->assertStatus(204);
    }

    public function test_crud_execucao_uptime_e_tls(): void
    {
        $sa = $this->createSuperAdmin()['client'];
        $id = $sa->post('/superadmin/ops/http-checks', ['name' => 'Fake', 'url' => 'http://localhost:5173/x', 'expectedStatus' => 200, 'intervalSeconds' => 60, 'checkTls' => false])->assertStatus(201)->json('id');
        $run = $sa->post("/superadmin/ops/http-checks/$id/run");
        $this->assertSame([true, 200], [$run->json('ok'), $run->json('status')]);
        $this->assertIsString($run->json('id'));
        $sa->patch("/superadmin/ops/http-checks/$id", ['expectedStatus' => 201])->assertStatus(200);
        $this->assertFalse($sa->post("/superadmin/ops/http-checks/$id/run")->json('ok'));
        $mine = collect($sa->get('/superadmin/ops/http-checks')->json())->firstWhere('id', $id);
        $this->assertEquals(50, $mine['uptime24h']);
        $this->assertFalse($mine['last']['ok']);
        $this->assertIsString($mine['last']['id']);
        $this->assertCount(2, $sa->get("/superadmin/ops/http-checks/$id/results")->json());
        $sa->del("/superadmin/ops/http-checks/$id")->assertStatus(204);
        $tls = $this->run_('https://publico.test/', ['checkTls' => true]);
        $this->assertSame(42, $tls->tlsDaysLeft);
    }

    public function test_agendador_respeita_intervalo_e_trava(): void
    {
        OpsHttpCheck::admin()->where('isActive', true)->update(['isActive' => false]);
        $recent = $this->check('http://localhost:5173/a', ['intervalSeconds' => 60]);
        OpsHttpCheckResult::admin()->create(['checkId' => $recent->id, 'ok' => true, 'status' => 200, 'latencyMs' => 1]);
        $due = $this->check('http://localhost:5173/b', ['intervalSeconds' => 60]);
        OpsHttpCheckResult::admin()->create(['checkId' => $due->id, 'at' => Carbon::now()->subMinutes(5), 'ok' => true, 'status' => 200, 'latencyMs' => 1]);
        $never = $this->check('http://localhost:5173/c', ['intervalSeconds' => 60]);
        $svc = app(OpsHttpChecksService::class);
        $this->assertSame(['checks' => 3, 'ran' => 2], $svc->runDue());
        $this->assertSame(1, OpsHttpCheckResult::admin()->where('checkId', $never->id)->count());
        $lock = \Illuminate\Support\Facades\Cache::lock('ops:httpchecks:run', 5);
        $this->assertTrue($lock->get());
        $this->assertSame(['skipped' => true], $svc->runDue());
        $lock->release();
        OpsHttpCheckResult::admin()->whereIn('checkId', [$recent->id, $due->id, $never->id])->delete();
        OpsHttpCheck::admin()->whereIn('id', [$recent->id, $due->id, $never->id])->delete();
    }
}
