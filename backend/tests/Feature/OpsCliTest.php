<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\CliTerminal;
use App\Models\Session;
use App\Models\User;
use App\Modules\Ops\OpsCliService;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

/** Porte da parte HTTP de cli.api.test.ts e cli.service.test.ts. O SSH é o engine simulado: nenhuma conexão real. */
class OpsCliTest extends TestCase
{
    private string $png;

    /** @var list<array{command: string, input: ?string}> */
    private array $commands = [];

    private bool $failClose = false;

    private bool $configured = true;

    private ?string $imageOutput = null;

    protected function setUp(): void
    {
        parent::setUp();
        $this->png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==');
        Http::fake(fn (ClientRequest $r) => $this->engine($r));
    }

    private function engine(ClientRequest $r)
    {
        $path = parse_url($r->url(), PHP_URL_PATH);
        if (! $this->configured) {
            return Http::response(['error' => ['code' => 'CLI_NOT_CONFIGURED', 'message' => 'O terminal da VPS ainda não está configurado. Execute infra/scripts/install-cli.sh no servidor.']], 503);
        }
        if ($path === '/v1/terminal/status') {
            return Http::response(['ok' => true]);
        }
        $d = $r->data();
        $this->commands[] = ['command' => $d['command'], 'input' => isset($d['inputBase64']) ? base64_decode($d['inputBase64']) : null];
        if (str_starts_with($d['command'], 'orvya-cli-close') && $this->failClose) {
            return Http::response(['error' => ['code' => 'UPSTREAM_ERROR', 'message' => 'Não foi possível concluir a operação na VPS.']], 502);
        }
        $out = match (true) {
            str_starts_with($d['command'], 'orvya-cli-upload png') => "/tmp/orvya-cli-image-test/image.png\n",
            str_starts_with($d['command'], 'orvya-cli-image') => $this->imageOutput ?? $this->png,
            default => "closed\n",
        };

        return Http::response(['outputBase64' => base64_encode($out)]);
    }

    /** Troca o token da sessão de teste por um conhecido, para requisições montadas à mão. */
    private function rawSession(array $sa): string
    {
        $session = Session::admin()->where('userId', $sa['user']->id)->orderByDesc('createdAt')->first();
        $token = \Illuminate\Support\Str::random(32);
        Session::admin()->where('id', $session->id)->update(['id' => \App\Core\Support\Crypto::sha256($token)]);

        return $token;
    }

    private function tryUpload(array $sa, string $buffer, string $name, string $mime)
    {
        $tmp = tempnam(sys_get_temp_dir(), 'up');
        file_put_contents($tmp, $buffer);
        $token = $this->rawSession($sa);

        return $this->call('POST', '/api/v1/superadmin/ops/cli/images', [], ['orvya_sid' => $token, 'orvya_csrf' => 'c'], ['file' => new UploadedFile($tmp, $name, $mime, null, true)], ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => 'c', 'CONTENT_TYPE' => 'multipart/form-data; boundary=x']);
    }

    public function test_permissoes_e_csrf(): void
    {
        $owner = $this->createTenantWithOwner()['client'];
        $support = $this->createSuperAdmin('SUPPORT')['client'];
        $owner->post('/superadmin/ops/cli/ticket')->assertStatus(404);
        $support->post('/superadmin/ops/cli/ticket')->assertStatus(403);
        $owner->upload('/superadmin/ops/cli/images', 'file', $this->png, 'image.png')->assertStatus(404);
        $support->upload('/superadmin/ops/cli/images', 'file', $this->png, 'image.png')->assertStatus(403);
        $support->get('/superadmin/ops/cli/images/preview?path=/tmp/image.png')->assertStatus(403);
        $owner->get('/superadmin/ops/cli/images/preview?path=/tmp/image.png')->assertStatus(404);
        $sa = $this->createSuperAdmin();
        // Sessão válida, sem o cabeçalho CSRF.
        $token = $this->rawSession($sa);
        $this->call('POST', '/api/v1/superadmin/ops/cli/ticket', [], ['orvya_sid' => $token, 'orvya_csrf' => 'c'], [], ['HTTP_ACCEPT' => 'application/json'])->assertStatus(403);
        $this->call('POST', '/api/v1/superadmin/ops/cli/ticket', [], ['orvya_sid' => $token, 'orvya_csrf' => 'c'], [], ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => 'c'])->assertStatus(200);
    }

    public function test_ticket_vai_ao_redis_no_formato_do_engine_com_prefixo(): void
    {
        $sa = $this->createSuperAdmin();
        $r = $sa['client']->post('/superadmin/ops/cli/ticket');
        $r->assertStatus(200);
        $ticket = $r->json('ticket');
        $this->assertMatchesRegularExpression('/^[a-f0-9]{64}$/', $ticket);
        $this->assertSame('/api/v1/superadmin/ops/cli/socket', $r->json('socketPath'));
        $client = Redis::connection()->client();
        // O engine usa REDIS_KEY_PREFIX com o mesmo valor do prefixo do Laravel (docker-compose.yml: 'orvya_php:').
        $this->assertSame(config('database.redis.options.prefix').'ops:cli:ticket:'.$ticket, $client->_prefix("ops:cli:ticket:$ticket"));
        $this->assertLessThanOrEqual(30, $client->ttl("ops:cli:ticket:$ticket"));
        $payload = json_decode($client->get("ops:cli:ticket:$ticket"), true);
        $this->assertSame('default', $payload['tabId']);
        $this->assertSame($sa['user']->id, $payload['context']['userId']);
        $this->assertNotEmpty($payload['context']['sessionId']);
        $this->assertSame('SUPER_ADMIN', $payload['context']['platformRole']);
        $client->del("ops:cli:ticket:$ticket");
    }

    public function test_sem_configuracao_o_terminal_fica_desativado(): void
    {
        $this->configured = false;
        $sa = $this->createSuperAdmin();
        $r = $sa['client']->post('/superadmin/ops/cli/ticket');
        $r->assertStatus(503);
        $this->assertSame('CLI_NOT_CONFIGURED', $r->json('error.code'));
    }

    public function test_ticket_recusado_para_sessao_revogada_e_usuario_inativo(): void
    {
        $sa = $this->createSuperAdmin();
        Session::admin()->where('userId', $sa['user']->id)->update(['revokedAt' => Carbon::now()]);
        $this->assertContains($sa['client']->post('/superadmin/ops/cli/ticket')->status(), [401, 403]);
        $other = $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS']);
        User::admin()->where('id', $other['user']->id)->update(['platformAreas' => '{CLIENTS}']);
        $this->assertContains($other['client']->post('/superadmin/ops/cli/ticket')->status(), [403, 404]);
    }

    public function test_nome_de_sessao_compativel_com_o_original(): void
    {
        $this->assertSame('orvya-cli-0bfe935e70c321c7ca3afc75ce0d0ca2', OpsCliService::sessionNameFor('u'));
        $names = [OpsCliService::sessionNameFor('u'), OpsCliService::sessionNameFor('u', 'a'), OpsCliService::sessionNameFor('u', 'b'), OpsCliService::sessionNameFor('v', 'a')];
        $this->assertCount(4, array_unique($names));
    }

    public function test_upload_de_imagem_valido_audita_sem_conteudo(): void
    {
        $sa = $this->createSuperAdmin();
        $r = $this->tryUpload($sa, $this->png, '../../image.png', 'image/png');
        $r->assertStatus(200);
        $this->assertSame(['path' => '/tmp/orvya-cli-image-test/image.png'], $r->json());
        $this->assertSame('orvya-cli-upload png '.strlen($this->png), end($this->commands)['command']);
        $this->assertSame($this->png, end($this->commands)['input']);
        $audit = AuditLog::admin()->where('actorId', $sa['user']->id)->where('action', 'ops.cli.image.upload')->first();
        $this->assertSame(['path' => $r->json('path'), 'size' => strlen($this->png), 'mimeType' => 'image/png'], $audit->after);
        $this->assertStringNotContainsString(base64_encode($this->png), json_encode($audit->toArray()));
    }

    public function test_recusa_imagens_invalidas(): void
    {
        $sa = $this->createSuperAdmin();
        $sa['client']->post('/superadmin/ops/cli/images')->assertStatus(422);
        $sa['client']->upload('/superadmin/ops/cli/images', 'file', 'texto', 'image.png')->assertStatus(422);
        $this->tryUpload($sa, 'texto', 'image.png', 'image/png')->assertStatus(422);
        $this->tryUpload($sa, $this->png, 'image.jpg', 'image/jpeg')->assertStatus(422);
        $this->tryUpload($sa, str_repeat("\0", 10 * 1024 * 1024 + 1), 'image.png', 'image/png')->assertStatus(413);
    }

    public function test_previa_e_validacao_de_caminho(): void
    {
        $sa = $this->createSuperAdmin();
        $c = $sa['client'];
        $url = '/superadmin/ops/cli/images/preview';
        $r = $c->get($url.'?path='.rawurlencode('/root/Imagem gerada.png'));
        $r->assertStatus(200);
        $this->assertStringContainsString('image/png', $r->headers->get('Content-Type'));
        $this->assertStringContainsString('private', $r->headers->get('Cache-Control'));
        $this->assertStringContainsString('no-store', $r->headers->get('Cache-Control'));
        $this->assertSame($this->png, $r->getContent());
        $c->get($url.'?path=/root/.ssh/id_ed25519')->assertStatus(422);
        $c->get($url.'?path='.rawurlencode("/tmp/image\n.png"))->assertStatus(422);
        $this->imageOutput = 'arquivo sem imagem';
        $c->get($url.'?path=/tmp/not-image.png')->assertStatus(422);
    }

    public function test_abas_persistem_e_isolam_usuarios(): void
    {
        $user = $this->createSuperAdmin();
        $c = $user['client'];
        $sa = $this->createSuperAdmin()['client'];
        $this->assertSame([['id' => 'default', 'name' => 'Terminal 1', 'closing' => false]], $c->get('/superadmin/ops/cli/tabs')->json('tabs'));
        $res = $c->post('/superadmin/ops/cli/tabs');
        $res->assertStatus(201);
        $tab = $res->json();
        $this->assertSame('Terminal 2', $tab['name']);
        $path = "/superadmin/ops/cli/tabs/{$tab['id']}";
        $c->patch($path, ['name' => 'Logs'])->assertStatus(200);
        $this->assertContains(['id' => $tab['id'], 'name' => 'Logs', 'closing' => false], $c->get('/superadmin/ops/cli/tabs')->json('tabs'));
        $c->get('/superadmin/ops/cli/images/preview?path=image.png&tabId='.$tab['id'])->assertStatus(200);
        $this->assertSame(OpsCliService::sessionNameFor($user['user']->id, $tab['id']), explode(' ', end($this->commands)['command'])[1]);

        $sa->post('/superadmin/ops/cli/ticket', ['tabId' => $tab['id']])->assertStatus(404);
        $sa->patch($path, ['name' => 'Alheia'])->assertStatus(404);
        $sa->del($path)->assertStatus(404);
        $sa->get('/superadmin/ops/cli/images/preview?path=image.png&tabId='.$tab['id'])->assertStatus(404);

        $c->del($path)->assertStatus(200);
        $this->assertSame('orvya-cli-close '.OpsCliService::sessionNameFor($user['user']->id, $tab['id']), end($this->commands)['command']);
        $c->post('/superadmin/ops/cli/ticket', ['tabId' => $tab['id']])->assertStatus(404);
        $c->del($path)->assertStatus(200);
        $c->del('/superadmin/ops/cli/tabs/default')->assertStatus(200);
        $this->assertSame([], $c->get('/superadmin/ops/cli/tabs')->json('tabs'));
        $c->post('/superadmin/ops/cli/tabs')->assertStatus(201);
    }

    public function test_fechamento_pendente_quando_ssh_falha(): void
    {
        $user = $this->createSuperAdmin();
        $c = $user['client'];
        $tab = $c->post('/superadmin/ops/cli/tabs')->json();
        $path = "/superadmin/ops/cli/tabs/{$tab['id']}";
        $this->failClose = true;
        $c->del($path)->assertStatus(502);
        $this->assertContains(['id' => $tab['id'], 'name' => $tab['name'], 'closing' => true], $c->get('/superadmin/ops/cli/tabs')->json('tabs'));
        $c->post('/superadmin/ops/cli/ticket', ['tabId' => $tab['id']])->assertStatus(409);
        $this->failClose = false;
        $c->del($path)->assertStatus(200);
        $this->assertNotContains($tab['id'], array_column($c->get('/superadmin/ops/cli/tabs')->json('tabs'), 'id'));
    }

    public function test_limite_de_abas_e_validacao(): void
    {
        config(['orvya.cli.max_tabs' => 3]);
        $user = $this->createSuperAdmin();
        $c = $user['client'];
        $statuses = array_map(static fn () => $c->post('/superadmin/ops/cli/tabs')->status(), range(1, 5));
        $this->assertSame([201, 201, 422, 422, 422], $statuses);
        $this->assertCount(3, $c->get('/superadmin/ops/cli/tabs')->json('tabs'));
        foreach (['', str_repeat('x', 41), "bad\nname"] as $name) {
            $c->patch('/superadmin/ops/cli/tabs/default', ['name' => $name])->assertStatus(422);
        }
        $c->post('/superadmin/ops/cli/ticket', ['tabId' => '; id'])->assertStatus(422);
        $this->assertSame(3, CliTerminal::admin()->where('userId', $user['user']->id)->whereNull('closedAt')->count());
    }
}
