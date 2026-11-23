<?php

namespace Tests\Feature\Reviews;

use App\Core\Services\SettingsService;
use App\Models\AdminTask;
use App\Models\AuditLog;
use App\Models\GlobalSetting;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Git\GitHubService;
use App\Modules\Reviews\Tasks\ExecutorStatus;
use Illuminate\Support\Facades\Cache;
use Tests\TestCase;

/** Integrações › Anthropic e GitHub: segredos cifrados e mascarados, modelo × esforço, fonte efetiva e testes. */
class AiIntegrationsApiTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $settings = app(SettingsService::class);
        foreach ([AnthropicService::SETTING, AnthropicService::LAST_TEST, GitHubService::SETTING, GitHubService::LAST_TEST] as $key) {
            $settings->remove($key);
        }
        AdminTask::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'FAILED', 'finishedAt' => now()]);
    }

    protected function tearDown(): void
    {
        $settings = app(SettingsService::class);
        foreach ([AnthropicService::SETTING, AnthropicService::LAST_TEST, GitHubService::SETTING, GitHubService::LAST_TEST] as $key) {
            $settings->remove($key);
        }
        Cache::forget(ExecutorStatus::KEY);
        AdminTask::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'FAILED', 'finishedAt' => now()]);
        config(['reviews.anthropic.api_key' => null, 'reviews.github.token' => null]);
        parent::tearDown();
    }

    public function test_salva_chave_cifrada_mascarada_e_valida_modelo_e_esforco(): void
    {
        $sa = $this->createSuperAdmin();
        $empty = $sa['client']->get('/superadmin/integrations/anthropic');
        $this->assertSame(200, $empty->status(), $empty->getContent());
        $this->assertFalse($empty->json('configured'));
        $this->assertSame(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'], array_column($empty->json('models'), 'id'));
        $this->assertFalse(collect($empty->json('models'))->firstWhere('id', 'claude-haiku-5-5')['fallback']);

        $this->assertSame(422, $sa['client']->put('/superadmin/integrations/anthropic', ['mode' => 'api', 'model' => 'gpt-4', 'effort' => 'high', 'apiKey' => 'sk-ant-x'])->status());
        $this->assertSame(422, $sa['client']->put('/superadmin/integrations/anthropic', ['mode' => 'api', 'model' => 'claude-opus-5-5', 'effort' => 'turbo', 'apiKey' => 'sk-ant-x'])->status());
        $noKey = $sa['client']->put('/superadmin/integrations/anthropic', ['mode' => 'api', 'model' => 'claude-opus-5-5', 'effort' => 'high']);
        $this->assertSame('apiKey', $noKey->json('error.details.fieldErrors.0.path'));
        $this->assertSame('apiKey', $sa['client']->put('/superadmin/integrations/anthropic', ['mode' => 'api', 'model' => 'claude-opus-5-5', 'effort' => 'high', 'apiKey' => 'chave-errada'])->json('error.details.fieldErrors.0.path'));

        $key = "sk-ant-api03-\n  teste-1234";
        $saved = $sa['client']->put('/superadmin/integrations/anthropic', ['mode' => 'api', 'model' => 'claude-sonnet-5-5', 'effort' => 'xhigh', 'apiKey' => $key]);
        $this->assertSame(200, $saved->status(), $saved->getContent());
        $this->assertSame('••••1234', $saved->json('apiKeyMasked'));
        $this->assertSame('db', $saved->json('apiKeySource'));
        $this->assertSame('xhigh', $saved->json('effort'));
        $this->assertStringNotContainsString('teste-1234', (string) json_encode(GlobalSetting::admin()->find(AnthropicService::SETTING)->value));
        $this->assertSame('sk-ant-api03-teste-1234', app(AnthropicService::class)->apiKey());
        $audit = AuditLog::admin()->where('action', 'integration.update')->where('entityId', AnthropicService::SETTING)->orderByDesc('createdAt')->first();
        $this->assertStringNotContainsString('teste-1234', (string) json_encode($audit->after));

        // Sem reenviar a chave, a salva continua; desligar não apaga a configuração.
        $this->assertSame('claude-opus-5-5', $sa['client']->put('/superadmin/integrations/anthropic', ['mode' => 'api', 'model' => 'claude-opus-5-5', 'effort' => 'max'])->json('model'));
        $off = $sa['client']->put('/superadmin/integrations/anthropic/enabled', ['enabled' => false]);
        $this->assertFalse($off->json('enabled'));
        $this->assertTrue($off->json('configured'));
        $this->assertSame('sk-ant-api03-teste-1234', app(AnthropicService::class)->apiKey());

        // Chave no servidor tem prioridade e não é sobrescrita pelo painel.
        config(['reviews.anthropic.api_key' => 'sk-ant-do-servidor-9999']);
        $env = $sa['client']->get('/superadmin/integrations/anthropic');
        $this->assertSame('env', $env->json('apiKeySource'));
        $this->assertSame(409, $sa['client']->put('/superadmin/integrations/anthropic', ['mode' => 'api', 'model' => 'claude-opus-5-5', 'effort' => 'high', 'apiKey' => 'sk-ant-outra'])->status());
        $this->assertSame('sk-ant-do-servidor-9999', app(AnthropicService::class)->apiKey());
    }

    public function test_teste_da_api_confere_modelo_e_esforco_e_o_do_claude_code_vai_para_o_executor(): void
    {
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/integrations/anthropic', ['mode' => 'api', 'model' => 'claude-opus-5-5', 'effort' => 'high', 'apiKey' => 'sk-ant-api03-teste-5678']);
        $fake = new class(app(SettingsService::class)) extends AnthropicService
        {
            public function test_api(?string $model = null, ?string $effort = null): array
            {
                return ['ok' => false, 'error' => 'O modelo Claude Opus 5.5 não aceita o esforço alto. Escolha outro nível.'];
            }
        };
        $this->app->instance(AnthropicService::class, $fake);
        $test = $sa['client']->post('/superadmin/integrations/anthropic/test');
        $this->assertSame(200, $test->status(), $test->getContent());
        $this->assertFalse($test->json('ok'));
        $this->assertFalse($sa['client']->get('/superadmin/integrations/anthropic')->json('lastTest.ok'));
        $this->app->forgetInstance(AnthropicService::class);

        $sa['client']->put('/superadmin/integrations/anthropic', ['mode' => 'claude_code', 'model' => 'claude-opus-5-5', 'effort' => 'high', 'oauthToken' => 'sk-ant-oat01-token-0001']);
        $this->assertSame(409, $sa['client']->post('/superadmin/integrations/anthropic/test')->status());
        Cache::put(ExecutorStatus::KEY, ['claudeCli' => '2.1.321 (Claude Code)', 'workspace' => ['isRepo' => true, 'branch' => 'main', 'problem' => null], 'checks' => ['available' => true, 'checkedAt' => null], 'at' => now()->toIso8601String()], 60);
        $queued = $sa['client']->post('/superadmin/integrations/anthropic/test');
        $this->assertNotEmpty($queued->json('taskId'));
        $this->assertSame('anthropic.test', AdminTask::admin()->find($queued->json('taskId'))->kind);
        $this->assertSame('2.1.321 (Claude Code)', $sa['client']->get('/superadmin/integrations/anthropic')->json('executor.claudeCli'));
    }

    public function test_github_token_mascarado_e_operacoes_de_escrita_exigem_permissao(): void
    {
        $sa = $this->createSuperAdmin();
        $this->assertSame(422, $sa['client']->put('/superadmin/integrations/github', ['token' => 'senha123'])->status());
        $saved = $sa['client']->put('/superadmin/integrations/github', ['token' => 'github_pat_11ABCDEFG0123456789_abcdefghij9876']);
        $this->assertSame(200, $saved->status(), $saved->getContent());
        $this->assertSame('••••9876', $saved->json('tokenMasked'));
        $this->assertStringNotContainsString('abcdefghij', (string) json_encode(GlobalSetting::admin()->find(GitHubService::SETTING)->value));

        Cache::put(ExecutorStatus::KEY, ['claudeCli' => null, 'workspace' => ['isRepo' => true, 'branch' => 'main', 'problem' => null], 'checks' => ['available' => true, 'checkedAt' => null], 'at' => now()->toIso8601String()], 60);
        $support = $this->createSuperAdmin('SUPPORT', ['OPERATIONS']);
        $status = $support['client']->post('/superadmin/integrations/github/tasks', ['kind' => 'git.status']);
        $this->assertSame(201, $status->status(), $status->getContent());
        $this->assertSame(403, $support['client']->post('/superadmin/integrations/github/tasks', ['kind' => 'git.push'])->status());
        $this->assertSame(403, $support['client']->post('/superadmin/integrations/github/tasks', ['kind' => 'git.pull'])->status());
        $this->assertSame(403, $support['client']->put('/superadmin/integrations/github', ['token' => 'github_pat_11ABCDEFG0123456789_zzzzzzzzzz0000'])->status());
        // Uma operação de Git por vez.
        $this->assertSame(409, $sa['client']->post('/superadmin/integrations/github/tasks', ['kind' => 'git.commit', 'message' => 'Ajusta textos'])->status());
        $this->assertSame($status->json('id'), $sa['client']->get("/superadmin/integrations/github/tasks/{$status->json('id')}")->json('id'));
        $this->assertSame(403, $this->createSuperAdmin('SUPER_ADMIN', ['PLATFORM'])['client']->get('/superadmin/integrations/github')->status());
    }
}
