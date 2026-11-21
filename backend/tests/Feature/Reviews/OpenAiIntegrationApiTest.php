<?php

namespace Tests\Feature\Reviews;

use App\Core\Services\SettingsService;
use App\Models\AdminTask;
use App\Models\AuditLog;
use App\Models\GlobalSetting;
use App\Modules\Reviews\Ai\OpenAiService;
use App\Modules\Reviews\Tasks\ExecutorStatus;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Integrações › OpenAI: nasce desligada, chave de API cifrada e mascarada (com a do servidor por cima), teste pela
 * Models API sem consumir tokens, a conexão da assinatura do ChatGPT pelo código de dispositivo (pedido ao executor,
 * cancelamento e desconexão) e o acesso por área e permissão.
 */
class OpenAiIntegrationApiTest extends TestCase
{
    private const KEYS = [OpenAiService::SETTING, OpenAiService::LAST_TEST, OpenAiService::CODEX_LAST_TEST, OpenAiService::CODEX_LOGIN];

    protected function setUp(): void
    {
        parent::setUp();
        $this->clean();
    }

    protected function tearDown(): void
    {
        $this->clean();
        Cache::forget(ExecutorStatus::KEY);
        config(['reviews.openai.api_key' => null]);
        parent::tearDown();
    }

    private function clean(): void
    {
        $settings = app(SettingsService::class);
        foreach (self::KEYS as $key) {
            $settings->remove($key);
        }
        AdminTask::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'FAILED', 'finishedAt' => now()]);
    }

    private function executor(?string $codex = 'codex-cli 0.171.0'): void
    {
        Cache::put(ExecutorStatus::KEY, ['claudeCli' => null, 'codexCli' => $codex, 'workspace' => ['isRepo' => true, 'branch' => 'main', 'problem' => null], 'checks' => ['available' => true, 'checkedAt' => now()->toIso8601String()], 'at' => now()->toIso8601String()], 60);
    }

    /** auth.json como o Codex grava depois do login pelo ChatGPT, com o id_token da conta. */
    public static function auth(string $email = 'ana@exemplo.com.br', string $plan = 'pro', string $refreshed = '2026-11-21T10:00:00Z'): string
    {
        $claims = rtrim(strtr(base64_encode((string) json_encode(['email' => $email, 'https://api.openai.com/auth' => ['chatgpt_plan_type' => $plan, 'chatgpt_account_id' => 'acc-123']])), '+/', '-_'), '=');

        return (string) json_encode(['auth_mode' => 'chatgpt', 'OPENAI_API_KEY' => null, 'tokens' => ['id_token' => "eyJhbGciOiJub25lIn0.{$claims}.assinatura", 'access_token' => 'access-token-secreto-123456', 'refresh_token' => 'refresh-token-secreto-654321', 'account_id' => 'acc-123'], 'last_refresh' => $refreshed], JSON_PRETTY_PRINT);
    }

    public function test_nasce_desligada_e_salva_a_chave_cifrada_e_mascarada(): void
    {
        $sa = $this->createSuperAdmin();
        $empty = $sa['client']->get('/superadmin/integrations/openai');
        $this->assertSame(200, $empty->status(), $empty->getContent());
        $this->assertSame([false, false, true], [$empty->json('enabled'), $empty->json('configured'), $empty->json('reviewsEnabled')]);
        $this->assertSame(['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6-luna'], array_column($empty->json('models'), 'id'));
        $this->assertSame(['low', 'medium', 'high', 'xhigh', 'max'], array_column($empty->json('efforts'), 'id'));
        $this->assertNull($empty->json('codex.login'));

        $field = fn ($r) => $r->json('error.details.fieldErrors.0');
        $this->assertSame('apiKey', $field($sa['client']->put('/superadmin/integrations/openai/api-key', ['apiKey' => 'chave-errada']))['path']);
        $this->assertStringContainsString('chave da Anthropic', $field($sa['client']->put('/superadmin/integrations/openai/api-key', ['apiKey' => 'sk-ant-api03-chave-da-anthropic-123456789']))['message']);
        $this->assertStringContainsString('chave de projeto', $field($sa['client']->put('/superadmin/integrations/openai/api-key', ['apiKey' => 'sk-admin-chave-da-organizacao-123456789']))['message']);

        $saved = $sa['client']->put('/superadmin/integrations/openai/api-key', ['apiKey' => "sk-proj-chave-de-\n teste-0123456789wxyz"]);
        $this->assertSame(200, $saved->status(), $saved->getContent());
        $this->assertSame(['••••wxyz', 'db', true, false], [$saved->json('api.keyMasked'), $saved->json('api.keySource'), $saved->json('api.configured'), $saved->json('enabled')]);
        $raw = json_encode(GlobalSetting::admin()->find(OpenAiService::SETTING)->value);
        $this->assertStringNotContainsString('teste-0123456789wxyz', (string) $raw, 'a chave fica cifrada');
        $this->assertSame('sk-proj-chave-de-teste-0123456789wxyz', app(OpenAiService::class)->apiKey(), 'sem os espaços da colagem');
        $this->assertFalse(app(OpenAiService::class)->apiUsable(), 'desligada, a chave não é usada');
        $audit = AuditLog::admin()->where('action', 'integration.update')->where('entityId', OpenAiService::SETTING)->latest('createdAt')->firstOrFail();
        $this->assertSame('[REDACTED]', $audit->after['apiKey']);

        $on = $sa['client']->put('/superadmin/integrations/openai/enabled', ['enabled' => true]);
        $this->assertTrue($on->json('enabled'));
        $this->assertTrue(app(OpenAiService::class)->apiUsable());

        // Na lista de Integrações: configurada, ligada e ainda não testada.
        $item = collect($sa['client']->get('/superadmin/integrations/overview')->json('items'))->firstWhere('key', 'openai');
        $this->assertSame(['untested', 'Painel', 'Chave de API'], [$item['state'], $item['sourceLabel'], $item['detail']]);
        $this->assertSame(['enabled' => true], $item['toggle']);

        $removed = $sa['client']->del('/superadmin/integrations/openai/api-key');
        $this->assertFalse($removed->json('api.configured'));
        $this->assertTrue($removed->json('enabled'), 'remover a chave não desliga a integração');
    }

    public function test_teste_da_chave_pela_models_api_sem_consumir_tokens(): void
    {
        $sa = $this->createSuperAdmin();
        $this->assertFalse($sa['client']->post('/superadmin/integrations/openai/test', ['connection' => 'api'])->json('ok'));
        $sa['client']->put('/superadmin/integrations/openai/api-key', ['apiKey' => 'sk-proj-chave-de-teste-0123456789wxyz'])->assertOk();
        $sa['client']->put('/superadmin/integrations/openai/enabled', ['enabled' => true])->assertOk();

        // Uma resposta por teste, na ordem: aprovado, chave recusada e conta sem créditos.
        Http::fake(['api.openai.com/v1/models/gpt-6.2-sol' => Http::sequence()
            ->push(['id' => 'gpt-6.2-sol', 'object' => 'model', 'owned_by' => 'openai'])
            ->push(['error' => ['message' => 'Incorrect API key provided: sk-proj-chave-de-teste-0123456789wxyz.', 'type' => 'invalid_request_error', 'code' => 'invalid_api_key']], 401)
            ->push(['error' => ['message' => 'You exceeded your current quota.', 'type' => 'insufficient_quota', 'code' => 'insufficient_quota']], 429)]);
        $ok = $sa['client']->post('/superadmin/integrations/openai/test', []);
        $this->assertSame([true, 'GPT-6.2 Sol disponível pela API da OpenAI.'], [$ok->json('ok'), $ok->json('detail')]);
        Http::assertSent(fn ($request) => $request->method() === 'GET' && $request->hasHeader('Authorization', 'Bearer sk-proj-chave-de-teste-0123456789wxyz'));
        $this->assertTrue(app(SettingsService::class)->get(OpenAiService::LAST_TEST)['ok']);
        $this->assertSame('active', collect($sa['client']->get('/superadmin/integrations/overview')->json('items'))->firstWhere('key', 'openai')['state']);

        $failed = $sa['client']->post('/superadmin/integrations/openai/test', ['connection' => 'api']);
        $this->assertFalse($failed->json('ok'));
        $this->assertSame('A chave da API foi recusada pela OpenAI (inválida ou revogada).', $failed->json('error'));
        $this->assertStringNotContainsString('0123456789wxyz', (string) $failed->getContent());
        $this->assertSame('error', collect($sa['client']->get('/superadmin/integrations/overview')->json('items'))->firstWhere('key', 'openai')['state']);

        $this->assertSame('A conta da OpenAI está sem créditos (cota da API esgotada).', $sa['client']->post('/superadmin/integrations/openai/test', ['connection' => 'api'])->json('error'));
    }

    public function test_chave_do_servidor_tem_prioridade_e_nao_e_trocada_pelo_painel(): void
    {
        config(['reviews.openai.api_key' => 'sk-proj-do-servidor-0123456789abcd']);
        $sa = $this->createSuperAdmin();
        $view = $sa['client']->get('/superadmin/integrations/openai');
        $this->assertSame(['env', 'Definida no servidor'], [$view->json('api.keySource'), $view->json('api.keyMasked')]);
        $this->assertSame(409, $sa['client']->put('/superadmin/integrations/openai/api-key', ['apiKey' => 'sk-proj-outra-chave-0123456789wxyz'])->status());
        $this->assertSame(409, $sa['client']->del('/superadmin/integrations/openai/api-key')->status());
        $this->assertSame('sk-proj-do-servidor-0123456789abcd', app(OpenAiService::class)->apiKey());
    }

    public function test_conexao_da_assinatura_pelo_codigo_de_dispositivo_no_executor(): void
    {
        $sa = $this->createSuperAdmin();
        // Sem executor, ou com ele sem o Codex CLI, não há como pedir o código.
        $this->assertSame('EXECUTOR_OFFLINE', $sa['client']->post('/superadmin/integrations/openai/codex/login')->json('error.code'));
        $this->executor(null);
        $this->assertSame('CODEX_UNAVAILABLE', $sa['client']->post('/superadmin/integrations/openai/codex/login')->json('error.code'));
        $notConnected = $sa['client']->post('/superadmin/integrations/openai/test', ['connection' => 'codex']);
        $this->assertSame([false, 'Conecte a assinatura do ChatGPT antes de testar.'], [$notConnected->json('ok'), $notConnected->json('error')]);

        $this->executor();
        $started = $sa['client']->post('/superadmin/integrations/openai/codex/login');
        $this->assertSame(200, $started->status(), $started->getContent());
        $this->assertSame('starting', $started->json('codex.login.status'));
        $task = AdminTask::admin()->findOrFail($started->json('codex.login.taskId'));
        $this->assertSame(['codex.login', 'QUEUED'], [$task->kind, $task->status]);
        $this->assertSame(409, $sa['client']->post('/superadmin/integrations/openai/codex/login')->status(), 'um login por vez');

        // O executor mostrou o código: a tela recebe o endereço e o código.
        AdminTask::admin()->whereKey($task->id)->update(['status' => 'RUNNING', 'startedAt' => now()]);
        app(SettingsService::class)->set(OpenAiService::CODEX_LOGIN, ['taskId' => $task->id, 'status' => 'waiting', 'url' => 'https://auth.openai.com/codex/device', 'code' => 'ABCD-12345', 'at' => now()->toIso8601String(), 'expiresAt' => now()->addMinutes(15)->toIso8601String()]);
        $waiting = $sa['client']->get('/superadmin/integrations/openai');
        $this->assertSame(['waiting', 'https://auth.openai.com/codex/device', 'ABCD-12345'], [$waiting->json('codex.login.status'), $waiting->json('codex.login.url'), $waiting->json('codex.login.code')]);

        // Cancelar marca o login como cancelado (o executor para o Codex) e ele some da tela.
        $canceled = $sa['client']->del('/superadmin/integrations/openai/codex/login');
        $this->assertNull($canceled->json('codex.login'));
        $this->assertSame('canceled', app(SettingsService::class)->get(OpenAiService::CODEX_LOGIN)['status']);

        // A falha do executor aparece com o motivo até ser dispensada.
        AdminTask::admin()->whereKey($task->id)->update(['status' => 'FAILED', 'error' => 'A OpenAI recusou o login por código de dispositivo.', 'finishedAt' => now()]);
        app(SettingsService::class)->set(OpenAiService::CODEX_LOGIN, ['taskId' => $task->id, 'status' => 'starting', 'at' => now()->toIso8601String()]);
        $failed = $sa['client']->get('/superadmin/integrations/openai');
        $this->assertSame(['failed', 'A OpenAI recusou o login por código de dispositivo.'], [$failed->json('codex.login.status'), $failed->json('codex.login.error')]);
        $this->assertNull($sa['client']->del('/superadmin/integrations/openai/codex/login')->json('codex.login'));

        // Conectada: a conta e o plano pelo id_token; desconectar apaga a conexão (com auditoria).
        app(OpenAiService::class)->saveCodexAuth(self::auth(), $sa['user']->id);
        $connected = $sa['client']->get('/superadmin/integrations/openai');
        $this->assertSame([true, 'ana@exemplo.com.br', 'Pro'], [$connected->json('codex.connected'), $connected->json('codex.account.email'), $connected->json('codex.account.plan')]);
        $this->assertStringNotContainsString('refresh-token-secreto', (string) $connected->getContent());
        $this->assertStringNotContainsString('refresh-token-secreto', (string) json_encode(GlobalSetting::admin()->find(OpenAiService::SETTING)->value));
        $test = $sa['client']->post('/superadmin/integrations/openai/test', ['connection' => 'codex']);
        $this->assertSame('codex.test', AdminTask::admin()->findOrFail($test->json('taskId'))->kind);
        $item = collect($sa['client']->get('/superadmin/integrations/overview')->json('items'))->firstWhere('key', 'openai');
        $this->assertSame(['off', 'Desligada', 'ChatGPT Pro (ana@exemplo.com.br)'], [$item['state'], $item['stateLabel'], $item['detail']]);

        $gone = $sa['client']->del('/superadmin/integrations/openai/codex');
        $this->assertFalse($gone->json('codex.connected'));
        $this->assertNull(app(OpenAiService::class)->codexAuth());
        $this->assertTrue(AuditLog::admin()->where('entityId', OpenAiService::SETTING)->where('action', 'integration.update')->get()->contains(fn ($a) => ($a->after['codex'] ?? null) === 'disconnected'));
    }

    public function test_tokens_renovados_pelo_codex_voltam_cifrados_e_a_conta_vem_do_token(): void
    {
        $openai = app(OpenAiService::class);
        $account = $openai->saveCodexAuth(self::auth('bia@exemplo.com.br', 'plus'), null);
        $this->assertSame(['email' => 'bia@exemplo.com.br', 'plan' => 'Plus', 'accountId' => 'acc-123'], $account);
        $newer = self::auth('bia@exemplo.com.br', 'plus', '2026-11-22T10:00:00Z');
        $openai->refreshCodexAuth($newer);
        $this->assertSame($newer, $openai->codexAuth());
        $this->assertStringStartsWith('2026-11-22T10:00:00', (string) $openai->stored()['codexRefreshedAt']);
        // Sem conexão (desconectada no meio da execução), a renovação não a recria.
        $openai->removeCodexAuth(null);
        $openai->refreshCodexAuth($newer);
        $this->assertFalse($openai->codexConnected());
        $this->assertFalse(OpenAiService::validAuth('{"tokens":{}}'));
        $this->assertFalse(OpenAiService::validAuth('não é json'));
    }

    public function test_acesso_por_area_e_permissao(): void
    {
        $support = $this->createSuperAdmin('SUPPORT', ['OPERATIONS']);
        $this->assertSame(200, $support['client']->get('/superadmin/integrations/openai')->status());
        $this->assertSame(403, $support['client']->put('/superadmin/integrations/openai/api-key', ['apiKey' => 'sk-proj-chave-de-teste-0123456789wxyz'])->status());
        $this->assertSame(403, $support['client']->put('/superadmin/integrations/openai/enabled', ['enabled' => true])->status());
        $this->assertSame(403, $support['client']->post('/superadmin/integrations/openai/codex/login')->status());
        $platform = $this->createSuperAdmin('SUPER_ADMIN', ['PLATFORM']);
        $this->assertSame(403, $platform['client']->get('/superadmin/integrations/openai')->status());
        $this->assertNull(collect($platform['client']->get('/superadmin/integrations/overview')->json('items'))->firstWhere('key', 'openai'), 'a OpenAI fica na área Operação');
        $tenant = $this->createTenantWithOwner();
        $this->assertSame(404, $tenant['client']->get('/superadmin/integrations/openai')->status());
    }
}
