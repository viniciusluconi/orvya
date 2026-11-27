<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Jobs\JobsService;
use App\Core\Services\GoogleOidcService;
use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use App\Models\Membership;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Redis;
use Illuminate\Testing\TestResponse;
use RuntimeException;
use Tests\TestCase;

class HealthTest extends TestCase
{
    use AcessoFixtures;

    private function consulta(string $path): TestResponse
    {
        return $this->call('GET', '/api/v1'.$path, [], [], [], ['HTTP_ACCEPT' => 'application/json']);
    }

    public function test_healthz_e_versao(): void
    {
        $this->consulta('/healthz')->assertOk()->assertExactJson(['status' => 'ok']);
        $this->consulta('/livez')->assertOk()->assertExactJson(['status' => 'ok']);
        $this->consulta('/version')->assertOk()->assertJsonStructure(['version', 'gitSha']);
    }

    public function test_readyz_com_dependencias_ativas(): void
    {
        app(StorageService::class)->ensureBucket();
        $this->consulta('/readyz')->assertOk()->assertExactJson(['status' => 'ready', 'checks' => ['database' => true, 'redis' => true, 'storage' => true], 'maintenance' => false]);
    }

    public function test_readyz_responde_503_quando_uma_dependencia_falha(): void
    {
        app(StorageService::class)->ensureBucket();
        Redis::shouldReceive('connection')->andThrow(new RuntimeException('redis fora'));
        $r = $this->consulta('/readyz');
        $r->assertStatus(503)->assertJsonPath('error.code', 'NOT_READY')->assertJsonPath('error.details', ['database' => true, 'redis' => false, 'storage' => true]);
        $this->assertSame('5', $r->headers->get('Retry-After'));
    }

    public function test_readyz_informa_manutencao_do_cadastro_de_bancos(): void
    {
        app(StorageService::class)->ensureBucket();
        $dir = sys_get_temp_dir().'/orvya-control-'.self::uid();
        mkdir($dir);
        config(['orvya.database_control_dir' => $dir]);
        file_put_contents("$dir/connections.enc", Crypto::encrypt(json_encode(['version' => 1, 'connections' => [], 'operation' => ['maintenance' => true]])));
        $this->consulta('/readyz')->assertOk()->assertJsonPath('maintenance', true);
        file_put_contents("$dir/connections.enc", 'corrompido');
        $this->consulta('/readyz')->assertStatus(503)->assertJsonPath('error.code', 'NOT_READY')->assertJsonPath('error.details.database', false);
        unlink("$dir/connections.enc");
        rmdir($dir);
    }

    public function test_configuracoes_publicas(): void
    {
        // As configurações são globais e outras suítes as alteram no mesmo banco: a transação administrativa, revertida
        // ao final, prende a linha e isola o teste do que roda em paralelo.
        $settings = app(SettingsService::class);
        Database::connection('admin')->beginTransaction();
        try {
            $settings->set(GoogleOidcService::GOOGLE_SETTING_KEY, new \stdClass);
            $settings->set('signup.enabled', true);
            $settings->set('support.links', ['helpCenter' => (string) config('brand.links.help_center'), 'videos' => []]);
            $r = $this->consulta('/public/settings')->assertOk();
            $this->assertTrue($r->json('signupEnabled'));
            $this->assertFalse($r->json('googleLoginEnabled'));
            $this->assertArrayNotHasKey('smsVerificationEnabled', $r->json());
            $this->assertArrayHasKey('offer', $r->json());
            $this->assertSame((string) config('brand.links.help_center'), $r->json('support.helpCenter'));
            $settings->set(GoogleOidcService::GOOGLE_SETTING_KEY, ['enabled' => true, 'clientId' => 'x.apps.googleusercontent.com', 'clientSecretEnc' => Crypto::encrypt('segredo')]);
            $this->assertTrue($this->consulta('/public/settings')->json('googleLoginEnabled'));
            $settings->set('signup.enabled', false);
            $this->assertFalse($this->consulta('/public/settings')->json('signupEnabled'));
        } finally {
            Database::connection('admin')->rollBack();
            $settings->invalidate(GoogleOidcService::GOOGLE_SETTING_KEY, 'signup.enabled', 'support.links');
        }
    }

    private function enfileirar(string $tenantId, string $userId): string
    {
        return Ctx::runAsTenant($tenantId, fn () => app(JobsService::class)->enqueue('teste.acesso', ['x' => 1]), ['userId' => $userId])['id'];
    }

    public function test_acompanhamento_de_job_exige_o_mesmo_escritorio_e_usuario(): void
    {
        ['agent' => $owner, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $colega = $this->membro($tenant->id, 'COORDINATOR');
        $outro = $this->escritorio();
        $id = $this->enfileirar($tenant->id, $user->id);
        $r = $owner->get("/jobs/$id")->assertOk();
        $this->assertSame([$id, 'teste.acesso', 'waiting', 0, null, null], [$r->json('id'), $r->json('name'), $r->json('state'), $r->json('progress'), $r->json('result'), $r->json('failedReason')]);
        $colega['agent']->get("/jobs/$id")->assertStatus(404)->assertJsonPath('error.message', 'Tarefa não encontrada.');
        $outro['agent']->get("/jobs/$id")->assertStatus(404);
        $otherId = $outro['tenant']->id;
        Membership::admin()->create(['tenantId' => $otherId, 'userId' => $user->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE']);
        $this->clientFor($user->id, $otherId)->get("/jobs/$id")->assertNotFound()->assertJsonPath('error.message', 'Tarefa não encontrada.');
        $owner->get('/jobs/seq')->assertStatus(404);
        $this->assertEqualsCanonicalizing(['id', 'name', 'state', 'progress', 'result', 'failedReason'], array_keys($r->json()));
        $owner->get('/jobs/nao-existe')->assertStatus(404);
    }

    public function test_reprocessamento_mantem_o_dono_original_e_nao_duplica_job_ja_reenfileirado(): void
    {
        ['agent' => $owner, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $id = $this->enfileirar($tenant->id, $user->id);
        $jobs = app(JobsService::class);
        $jobs->markFailed($id, 'interrompido', []);
        $admin = $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS']);
        $admin['client']->post('/superadmin/system/queues/orvya/retry-failed')->assertOk();
        $owner->get("/jobs/$id")->assertOk()->assertJsonPath('state', 'waiting');
        $this->assertFalse($jobs->retryFailed($id));
    }

    public function test_acompanhamento_com_o_redis_fora_responde_indisponivel(): void
    {
        ['agent' => $owner] = $this->escritorio();
        Redis::shouldReceive('connection')->andThrow(new RuntimeException('conexão perdida'));
        $r = $owner->get('/jobs/qualquer');
        $r->assertStatus(503)->assertJsonPath('error.code', 'SERVICE_UNAVAILABLE');
    }
}
