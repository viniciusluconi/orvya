<?php

namespace Tests\Feature;

use App\Core\Support\Crypto;
use App\Models\AuditLog;
use App\Models\OutboundMessage;
use App\Models\Session;
use App\Models\User;
use App\Modules\Superadmin\System\CliGateway;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;
use Illuminate\Testing\TestResponse;
use Tests\ApiClient;
use Tests\TestCase;

/**
 * Super Admin › CLI (docs/modulos/cli.md): quem abre a página, o ingresso que o app assina para o serviço do host e o que o serviço
 * confere e avisa. O serviço e o agente têm os próprios testes (scripts/cli/tests).
 */
class CliTest extends TestCase
{
    private const KEY = 'chave-do-instalador-com-mais-de-32-caracteres';

    private string $file;

    /** @var array{client: ApiClient, user: User, email: string} */
    private array $me;

    protected function setUp(): void
    {
        parent::setUp();
        $this->file = (string) tempnam(sys_get_temp_dir(), 'cli');
        $this->app->when(CliGateway::class)->needs('$file')->give(fn () => $this->file);
        $this->install();
        $this->me = $this->createSuperAdmin();
        $this->me['user']->update(['cliAccess' => true]);
    }

    protected function tearDown(): void
    {
        @unlink($this->file);
        parent::tearDown();
    }

    private function install(int $version = CliGateway::VERSION, string $key = self::KEY): void
    {
        file_put_contents($this->file, json_encode(['key' => $key, 'version' => $version]));
    }

    /** @return array{user: string, session: string, id: string, until: int} o conteúdo do ingresso, com a assinatura conferida */
    private function ticket(): array
    {
        $answer = $this->me['client']->post('/superadmin/cli/ticket');
        $this->assertSame(200, $answer->status(), $answer->getContent());
        $this->assertStringContainsString('no-store', (string) $answer->headers->get('Cache-Control'));
        [$kind, $payload, $signature] = explode('.', $answer->json('ticket'));
        $this->assertSame('ticket', $kind);
        $this->assertSame(hash_hmac('sha256', "ticket.{$payload}", self::KEY), $signature);
        // Cabe no Sec-WebSocket-Protocol, que só aceita estes caracteres.
        $this->assertMatchesRegularExpression('/^[A-Za-z0-9_-]+$/', $payload);

        return json_decode(base64_decode(strtr($payload, '-_', '+/')), true);
    }

    /** O pedido do serviço do host, assinado como o gateway.py assina. */
    private function service(string $event, array $body = [], ?int $at = null, ?string $code = null, string $key = self::KEY): TestResponse
    {
        $text = json_encode(['event' => $event] + $body);
        $stamp = ($at ?? time()).'.'.($code ?? bin2hex(random_bytes(16)));

        return $this->call('POST', '/api/v1/superadmin/cli/event', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json', 'REMOTE_ADDR' => '203.0.113.9', 'HTTP_X_ORVYA_CLI' => $stamp.'.'.hash_hmac('sha256', "event.{$stamp}.{$text}", $key)], $text);
    }

    private function logs()
    {
        return AuditLog::admin()->where('actorId', $this->me['user']->id)->where('action', 'like', 'cli.%')->orderBy('createdAt')->orderBy('id')->get();
    }

    public function test_nasce_desligada_e_so_abre_para_quem_a_tem(): void
    {
        $full = $this->createSuperAdmin();
        $this->assertFalse($full['user']->refresh()->cliAccess);
        $this->assertArrayNotHasKey('cliAccess', $full['client']->get('/auth/me')->json('user'));
        $this->assertSame('CLI_NOT_GRANTED', $full['client']->get('/superadmin/cli')->assertStatus(403)->json('error.code'));
        $this->assertSame(403, $full['client']->post('/superadmin/cli/ticket')->status());
        // Ligada, mas sem a área Operação ou como Suporte: não abre.
        foreach ([['SUPER_ADMIN', ['CLIENTS']], ['SUPPORT', null]] as [$role, $areas]) {
            $other = $this->createSuperAdmin($role, $areas);
            $other['user']->update(['cliAccess' => true]);
            $this->assertSame(403, $other['client']->get('/superadmin/cli')->status());
            $this->assertSame(403, $other['client']->post('/superadmin/cli/ticket')->status());
        }
        $this->assertSame(404, $this->createTenantWithOwner()['client']->get('/superadmin/cli')->status());
        $this->assertTrue($this->me['client']->get('/auth/me')->json('user.cliAccess'));
        $this->assertSame(['state' => 'ready', 'path' => '/superadmin/cli/servidor', 'version' => CliGateway::VERSION], $this->me['client']->get('/superadmin/cli')->assertOk()->json());
    }

    public function test_a_equipe_liga_e_desliga_por_pessoa(): void
    {
        $admin = $this->createSuperAdmin();
        // Vale para si: a CLI nasce desligada para todos.
        $this->assertTrue($admin['client']->put("/superadmin/admins/{$admin['user']->id}/cli", ['access' => true])->assertOk()->json('cliAccess'));
        $this->assertSame(200, $admin['client']->get('/superadmin/cli')->status());
        $this->assertSame(1, AuditLog::admin()->where('action', 'superadmin.cli.grant')->where('entityId', $admin['user']->id)->count());
        $limited = $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS']);
        $this->assertSame('CLI_NEEDS_OPERATIONS', $admin['client']->put("/superadmin/admins/{$limited['user']->id}/cli", ['access' => true])->assertStatus(422)->json('error.code'));
        $this->assertSame(403, $limited['client']->put("/superadmin/admins/{$limited['user']->id}/cli", ['access' => true])->status());
        // Sem a área Operação, desliga, e devolver a área não a religa.
        $path = "/superadmin/admins/{$this->me['user']->id}";
        $this->assertTrue($admin['client']->patch($path, ['role' => 'SUPER_ADMIN', 'platformAreas' => ['OPERATIONS', 'CLIENTS']])->json('cliAccess'));
        $this->assertFalse($admin['client']->patch($path, ['role' => 'SUPER_ADMIN', 'platformAreas' => ['CLIENTS']])->json('cliAccess'));
        $this->assertFalse($admin['client']->patch($path, ['role' => 'SUPER_ADMIN', 'platformAreas' => ['OPERATIONS', 'CLIENTS']])->json('cliAccess'));
        $this->me['user']->refresh()->update(['cliAccess' => true]);
        $this->assertSame(204, $admin['client']->del($path)->getStatusCode());
        $this->assertFalse($this->me['user']->refresh()->cliAccess);
        $this->assertFalse($admin['client']->put("/superadmin/admins/{$admin['user']->id}/cli", ['access' => false])->json('cliAccess'));
        $this->assertSame(403, $admin['client']->get('/superadmin/cli')->status());
    }

    public function test_a_pagina_diz_o_que_falta_no_servidor(): void
    {
        $state = fn () => $this->me['client']->get('/superadmin/cli')->json('state');
        $this->install(version: CliGateway::VERSION + 1);
        $this->assertSame('outdated', $state());
        $this->install(key: 'curta');
        $this->assertSame('missing', $state());
        unlink($this->file);
        $this->assertSame('missing', $state());
        $this->assertSame('CLI_NOT_INSTALLED', $this->me['client']->post('/superadmin/cli/ticket')->assertStatus(409)->json('error.code'));
        $this->service('check', ['user' => $this->me['user']->id])->assertForbidden();
    }

    public function test_o_ingresso_diz_quem_e_por_um_minuto_sem_o_id_da_sessao(): void
    {
        Redis::connection()->del('rl:cli:ticket:'.$this->me['user']->id);
        $ticket = $this->ticket();
        $this->assertSame($this->me['user']->id, $ticket['user']);
        $this->assertEqualsWithDelta(time() + 60, $ticket['until'], 2);
        $session = Session::admin()->where('userId', $this->me['user']->id)->value('id');
        $this->assertStringNotContainsString($session, json_encode($ticket));
        $this->assertNotSame($ticket['id'], $this->ticket()['id']);
        for ($i = 0; $i < 28; $i++) {
            $this->assertSame(200, $this->me['client']->post('/superadmin/cli/ticket')->status());
        }
        $this->assertSame(429, $this->me['client']->post('/superadmin/cli/ticket')->status());
    }

    public function test_o_servico_so_e_ouvido_com_a_assinatura_e_uma_vez(): void
    {
        $body = ['user' => $this->me['user']->id, 'data' => ['again' => true]];
        $this->service('opened', $body, key: 'outra-chave-com-mais-de-trinta-e-dois-caracteres')->assertForbidden();
        $this->service('opened', $body, at: time() - 300)->assertForbidden();
        $this->service('opened', $body, code: 'curto')->assertForbidden();
        $this->postJson('/api/v1/superadmin/cli/event', ['event' => 'opened'] + $body)->assertForbidden();
        $this->assertCount(0, $this->logs());
        // O serviço repete o aviso que ficou sem resposta: o mesmo código não entra duas vezes.
        $code = bin2hex(random_bytes(16));
        $this->service('opened', $body, code: $code)->assertOk();
        $this->service('opened', $body, code: $code)->assertStatus(409);
        $this->assertCount(1, $this->logs());
        $this->service('outro', $body)->assertStatus(422);
        $this->service('opened', ['user' => 'ninguem'])->assertStatus(422);
    }

    public function test_quem_perdeu_o_acesso_nao_fica_no_terminal(): void
    {
        $user = $this->me['user'];
        $session = $this->ticket()['session'];
        $check = fn (?string $of = null) => $this->service('check', ['user' => $user->id, 'session' => $of ?? $session])->assertOk()->json('ok');
        $this->assertTrue($check());
        $this->assertFalse($check('inventada'));
        $other = $this->createSuperAdmin();
        $other['user']->update(['cliAccess' => true]);
        $this->assertFalse($this->service('check', ['user' => $other['user']->id, 'session' => $session])->json('ok'), 'a sessão é de outra pessoa');

        foreach (['cliAccess' => false, 'isActive' => false, 'platformRole' => 'SUPPORT', 'platformAreas' => ['CLIENTS']] as $field => $value) {
            $before = $user->refresh()->$field;
            $user->update([$field => $value]);
            $this->assertFalse($check(), $field);
            $user->update([$field => $before]);
        }
        $this->assertTrue($check());

        $row = Session::admin()->where('userId', $user->id)->firstOrFail();
        foreach (['impersonatedBy' => $user->id, 'expiresAt' => Carbon::now()->subMinute(), 'revokedAt' => Carbon::now()] as $field => $value) {
            $before = $row->refresh()->$field;
            $row->update([$field => $value]);
            $this->assertFalse($check(), $field);
            $row->update([$field => $before]);
        }
        $this->assertTrue($check());

        // Saiu do Orvya neste navegador.
        $this->assertLessThan(300, $this->me['client']->post('/auth/logout')->getStatusCode());
        $this->assertFalse($check());
    }

    public function test_quem_entrou_fica_nas_atividades_e_os_outros_sao_avisados(): void
    {
        $other = $this->createSuperAdmin();
        $about = ['user' => $this->me['user']->id];
        $steps = [
            ['denied', ['left' => 4]], ['opened', ['again' => false]], ['opened', ['again' => true]],
            ['closed', ['reason' => 'asked', 'seconds' => 7800]], ['closed', ['reason' => 'expired', 'seconds' => 30]], ['blocked', ['left' => 0]],
        ];
        foreach ($steps as $i => [$event, $data]) {
            $this->travel($i + 1)->seconds();
            $this->service($event, $about + ['data' => $data])->assertOk();
        }
        $logs = $this->logs();
        $this->assertSame(['cli.denied', 'cli.opened', 'cli.opened', 'cli.closed', 'cli.expired', 'cli.blocked'], $logs->pluck('action')->all());
        $this->assertSame(['203.0.113.9'], $logs->pluck('ip')->unique()->values()->all());
        $this->assertEquals([['tentativas_que_sobram' => 4], null, ['terminais' => 'os que já estavam abertos'], ['tempo' => '2 h 10 min'], ['tempo' => '1 min', 'motivo' => 'ninguém voltou aos terminais'], null], $logs->pluck('after')->all());

        $mails = fn (string $to) => OutboundMessage::admin()->where('to', $to)->where('template', 'cli.alert')->count();
        $this->assertSame(2, $mails($other['email']), 'a entrada e a pausa');
        $this->assertSame(1, $mails($this->me['email']), 'quem entrou só é avisado da pausa');
    }

    public function test_a_senha_do_servidor_nunca_passa_pelo_app(): void
    {
        // A senha e o que se digita vão do navegador ao serviço do host. Nenhuma rota do app os recebe.
        $code = file_get_contents(app_path('Modules/Superadmin/System/CliGateway.php')).file_get_contents(app_path('Modules/Superadmin/System/CliController.php'));
        $this->assertStringNotContainsStringIgnoringCase("'password'", $code);
        $secret = 'segredo-'.Crypto::token(6);
        $this->assertSame(200, $this->me['client']->post('/superadmin/cli/ticket', ['password' => $secret])->status());
        $this->assertStringNotContainsString($secret, json_encode(AuditLog::admin()->where('actorId', $this->me['user']->id)->get()));
    }
}
