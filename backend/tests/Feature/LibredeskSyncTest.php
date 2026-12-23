<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use App\Core\Services\SettingsService;
use App\Models\LibredeskAgent;
use App\Models\OutboundMessage;
use App\Models\User;
use App\Modules\Superadmin\Libredesk\LibredeskSyncService;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

/** Super Admins do Orvya como agentes do Libredesk (LibredeskSyncService), contra um Libredesk simulado. */
class LibredeskSyncTest extends TestCase
{
    private const URL = 'https://atende.teste';

    /** @var array<int, array<string, mixed>> agentes do Libredesk simulado, pelo id */
    private array $agents = [];

    /** Os vínculos ficam no banco entre os testes: os ids do Libredesk simulado nunca se repetem no processo. */
    private static ?int $seq = null;

    private int $selfId = 1;

    /** @var list<array{method: string, path: string, body: array<string, mixed>}> */
    private array $calls = [];

    private bool $down = false;

    /** Agente cuja consulta falha, com o resto do Libredesk no ar. */
    private ?int $broken = null;

    protected function setUp(): void
    {
        parent::setUp();
        self::$seq ??= random_int(1_000_000, 1_000_000_000);
        config(['orvya.libredesk.url' => self::URL, 'orvya.libredesk.api_key' => 'chave:segredo']);
        $this->agents = [1 => ['id' => 1, 'type' => 'agent', 'first_name' => 'System', 'last_name' => '', 'email' => 'System', 'enabled' => true, 'roles' => ['Admin'], 'teams' => [], 'availability_status' => 'offline']];
        Http::fake(fn (Request $r) => $this->libredesk($r));
    }

    /** O Libredesk v2.10 no essencial: funções, agentes, PUT que substitui tudo e equipes pelo nome. */
    private function libredesk(Request $r)
    {
        if ($this->down) {
            return Http::response(['message' => 'indisponível'], 500);
        }
        $path = (string) parse_url($r->url(), PHP_URL_PATH);
        $body = $r->data();
        $this->calls[] = ['method' => $r->method(), 'path' => $path, 'body' => $body];
        if ($r->header('Authorization')[0] !== 'token chave:segredo') {
            return Http::response(['message' => 'unauthorized'], 401);
        }
        if ($path === '/api/v1/roles') {
            return Http::response(['data' => [['id' => 1, 'name' => 'Agent'], ['id' => 2, 'name' => 'Admin']]]);
        }
        if ($path === '/api/v1/agents/me') {
            return Http::response(['data' => $this->agents[$this->selfId]]);
        }
        if ($path === '/api/v1/agents' && $r->method() === 'GET') {
            return Http::response(['data' => array_values(array_map(static fn ($a) => array_diff_key($a, ['roles' => 1, 'teams' => 1]), $this->agents))]);
        }
        if ($path === '/api/v1/agents' && $r->method() === 'POST') {
            $id = $this->newId();
            $this->agents[$id] = ['id' => $id, 'type' => 'agent', 'first_name' => $body['first_name'], 'last_name' => $body['last_name'], 'email' => $body['email'], 'enabled' => true, 'roles' => $body['roles'], 'teams' => [], 'availability_status' => 'offline'];

            return Http::response(['data' => $this->agents[$id]]);
        }
        if (preg_match('#^/api/v1/agents/(\d+)$#', $path, $m)) {
            $id = (int) $m[1];
            if ($id === $this->broken) {
                return Http::response(['message' => 'erro interno'], 500);
            }
            if (! isset($this->agents[$id])) {
                return Http::response(['message' => 'not found'], 404);
            }
            if ($r->method() === 'PUT') {
                if (! isset($body['roles']) || ($body['first_name'] ?? '') === '') {
                    return Http::response(['message' => 'role e first_name obrigatórios'], 400);
                }
                $this->agents[$id] = ['teams' => array_map(static fn ($n) => ['id' => crc32($n), 'name' => $n], $body['teams'] ?? [])] + array_intersect_key($body, array_flip(['first_name', 'last_name', 'email', 'enabled', 'roles', 'availability_status'])) + $this->agents[$id];
            }

            return Http::response(['data' => $this->agents[$id]]);
        }

        return Http::response(['message' => 'rota desconhecida'], 404);
    }

    private function newId(): int
    {
        return ++self::$seq;
    }

    /** @return list<array{method: string, path: string, body: array<string, mixed>}> */
    private function writes(): array
    {
        return array_values(array_filter($this->calls, static fn ($c) => in_array($c['method'], ['POST', 'PUT'], true)));
    }

    private function sync(string $userId): void
    {
        app(LibredeskSyncService::class)->syncUser($userId);
    }

    private function row(array $admin, string $userId): array
    {
        return collect($admin['client']->get('/superadmin/admins')->json())->firstWhere('id', $userId);
    }

    public function test_sem_configuracao_fica_desligado_e_nao_chama_o_libredesk(): void
    {
        config(['orvya.libredesk.url' => null]);
        $admin = $this->createSuperAdmin();
        $target = $this->createSuperAdmin();
        $this->assertFalse($admin['client']->get('/superadmin/libredesk')->json('configured'));
        $put = $admin['client']->put("/superadmin/admins/{$target['user']->id}/libredesk", ['access' => true, 'role' => 'Agent']);
        $this->assertSame('LIBREDESK_NOT_CONFIGURED', $put->json('error.code'), $put->getContent());
        $this->assertSame(['skipped' => true], app(LibredeskSyncService::class)->reconcile());
        $this->assertSame([], $this->calls);
    }

    public function test_acesso_cria_o_agente_com_a_funcao_e_preserva_as_equipes_do_libredesk(): void
    {
        $admin = $this->createSuperAdmin();
        $target = $this->createSuperAdmin();
        $id = $target['user']->id;
        $options = $admin['client']->get('/superadmin/libredesk');
        $this->assertSame(['Agent', 'Admin'], $options->json('roles'));

        $put = $admin['client']->put("/superadmin/admins/$id/libredesk", ['access' => true, 'role' => 'Admin']);
        $this->assertSame(200, $put->status(), $put->getContent());
        $this->assertSame(['access' => true, 'role' => 'Admin', 'status' => 'PENDING'], array_intersect_key($put->json('libredesk'), array_flip(['access', 'role', 'status'])));
        $this->assertContains(LibredeskSyncService::JOB, array_column(app(JobsService::class)->records(), 'name'));

        $this->sync($id);
        [$create] = $this->writes();
        $this->assertSame('POST', $create['method']);
        $this->assertSame(['Admin'], $create['body']['roles']);
        $this->assertSame($target['email'], $create['body']['email']);
        // A senha é a do Orvya: vai o hash, sem e-mail de boas-vindas.
        $this->assertFalse($create['body']['send_welcome_email']);
        $this->assertSame(User::admin()->find($id)->passwordHash, $create['body']['password_hash']);
        $agentId = LibredeskAgent::admin()->where('userId', $id)->value('agentId');
        $this->assertSame('ACTIVE', $this->row($admin, $id)['libredesk']['status']);

        // Equipe dada no Libredesk e nome trocado no Orvya: o PUT leva o nome novo e mantém a equipe.
        $this->agents[$agentId]['teams'] = [['id' => 7, 'name' => 'Suporte Orvya']];
        User::admin()->where('id', $id)->update(['name' => 'Maria da Silva Souza']);
        $this->calls = [];
        $this->sync($id);
        [$update] = $this->writes();
        $this->assertSame('PUT', $update['method']);
        $this->assertSame("/api/v1/agents/$agentId", $update['path']);
        $this->assertSame(['Maria', 'da Silva Souza'], [$update['body']['first_name'], $update['body']['last_name']]);
        $this->assertSame(['Suporte Orvya'], $update['body']['teams']);

        // Nada mudou: nenhuma escrita.
        $this->calls = [];
        $this->sync($id);
        $this->assertSame([], $this->writes());
    }

    public function test_senha_do_orvya_vai_de_novo_so_quando_muda(): void
    {
        $admin = $this->createSuperAdmin();
        $target = $this->createSuperAdmin();
        $id = $target['user']->id;
        $admin['client']->put("/superadmin/admins/$id/libredesk", ['access' => true]);
        $this->sync($id);
        $agentId = LibredeskAgent::admin()->where('userId', $id)->value('agentId');

        // Mesma senha: nada a escrever, nem a senha.
        $this->calls = [];
        $this->sync($id);
        $this->assertSame([], $this->writes());

        // Senha trocada no Orvya: o PUT leva o hash novo e preserva o resto.
        $this->agents[$agentId]['teams'] = [['id' => 9, 'name' => 'Suporte']];
        $novo = password_hash('outra-senha', PASSWORD_ARGON2ID, ['memory_cost' => 1024, 'time_cost' => 1, 'threads' => 1]);
        User::admin()->where('id', $id)->update(['passwordHash' => $novo]);
        $this->calls = [];
        $this->sync($id);
        [$update] = $this->writes();
        $this->assertSame(['PUT', "/api/v1/agents/$agentId"], [$update['method'], $update['path']]);
        $this->assertSame($novo, $update['body']['password_hash']);
        $this->assertSame(['Suporte'], $update['body']['teams']);
        $this->assertSame(hash('sha256', $novo), LibredeskAgent::admin()->where('userId', $id)->value('passwordFingerprint'));

        // Outra mudança (nome) sem troca de senha: o PUT não leva a senha.
        User::admin()->where('id', $id)->update(['name' => 'Nome Novo']);
        $this->calls = [];
        $this->sync($id);
        [$rename] = $this->writes();
        $this->assertArrayNotHasKey('password_hash', $rename['body']);
    }

    public function test_conta_sem_hash_utilizavel_recebe_o_email_de_boas_vindas(): void
    {
        $admin = $this->createSuperAdmin();
        $target = $this->createSuperAdmin();
        User::admin()->where('id', $target['user']->id)->update(['passwordHash' => 'sem-hash']);
        $admin['client']->put("/superadmin/admins/{$target['user']->id}/libredesk", ['access' => true]);
        $this->sync($target['user']->id);
        [$create] = $this->writes();
        $this->assertTrue($create['body']['send_welcome_email']);
        $this->assertArrayNotHasKey('password_hash', $create['body']);
    }

    public function test_troca_de_senha_enfileira_a_sincronizacao_de_quem_tem_acesso(): void
    {
        $with = $this->createSuperAdmin();
        $without = $this->createSuperAdmin();
        User::admin()->where('id', $with['user']->id)->update(['libredeskAccess' => true]);
        $mine = static fn (string $userId) => count(array_filter(app(JobsService::class)->records(),
            static fn ($j) => ($j['name'] ?? '') === LibredeskSyncService::JOB && (($j['data']['userId'] ?? $j['payload']['userId'] ?? null) === $userId)));
        LibredeskSyncService::passwordChanged($without['user']->id);
        $this->assertSame(0, $mine($without['user']->id));
        LibredeskSyncService::passwordChanged($with['user']->id);
        $this->assertSame(1, $mine($with['user']->id));
    }

    public function test_perder_o_papel_desativa_sem_excluir_e_voltar_reaproveita_o_agente(): void
    {
        $admin = $this->createSuperAdmin();
        $target = $this->createSuperAdmin();
        $id = $target['user']->id;
        $admin['client']->put("/superadmin/admins/$id/libredesk", ['access' => true, 'role' => 'Agent']);
        $this->sync($id);
        $agentId = LibredeskAgent::admin()->where('userId', $id)->value('agentId');

        $this->assertSame(204, $admin['client']->del("/superadmin/admins/$id")->getStatusCode());
        $this->assertFalse(User::admin()->find($id)->libredeskAccess);
        $this->calls = [];
        $this->sync($id);
        [$disable] = $this->writes();
        $this->assertSame('PUT', $disable['method']);
        $this->assertFalse($disable['body']['enabled']);
        $this->assertSame(['Agent'], $disable['body']['roles']);
        $this->assertFalse($this->agents[$agentId]['enabled']);

        $grant = $admin['client']->post('/superadmin/admins', ['email' => $target['email'], 'role' => 'SUPER_ADMIN', 'libredeskAccess' => true, 'libredeskRole' => 'Agent']);
        $this->assertSame(201, $grant->status(), $grant->getContent());
        $this->calls = [];
        $this->sync($id);
        $this->assertSame(['PUT'], array_column($this->writes(), 'method'));
        $this->assertTrue($this->agents[$agentId]['enabled']);
        $this->assertSame($agentId, LibredeskAgent::admin()->where('userId', $id)->value('agentId'));
    }

    public function test_adota_o_agente_que_ja_tem_o_email(): void
    {
        $admin = $this->createSuperAdmin();
        $target = $this->createSuperAdmin();
        $old = $this->newId();
        $this->agents[$old] = ['id' => $old, 'type' => 'agent', 'first_name' => 'Antigo', 'last_name' => '', 'email' => strtoupper($target['email']), 'enabled' => false, 'roles' => ['Agent'], 'teams' => [['id' => 3, 'name' => 'Vendas']], 'availability_status' => 'away'];
        $admin['client']->put("/superadmin/admins/{$target['user']->id}/libredesk", ['access' => true, 'role' => 'Admin']);
        $this->sync($target['user']->id);
        [$update] = $this->writes();
        $this->assertSame(['PUT', "/api/v1/agents/$old"], [$update['method'], $update['path']]);
        $this->assertSame(['Vendas'], $update['body']['teams']);
        $this->assertSame('away', $update['body']['availability_status']);
        $this->assertSame($old, LibredeskAgent::admin()->where('userId', $target['user']->id)->value('agentId'));
    }

    public function test_so_super_admin_ativo_funcao_do_libredesk_e_quem_gerencia_a_equipe(): void
    {
        $admin = $this->createSuperAdmin();
        $support = $this->createSuperAdmin('SUPPORT');
        $target = $this->createSuperAdmin();
        $this->assertSame('LIBREDESK_SUPER_ADMIN_ONLY', $admin['client']->put("/superadmin/admins/{$support['user']->id}/libredesk", ['access' => true])->json('error.code'));
        $this->assertSame(422, $admin['client']->put("/superadmin/admins/{$target['user']->id}/libredesk", ['access' => true, 'role' => 'Inexistente'])->status());
        $this->assertSame(403, $support['client']->put("/superadmin/admins/{$target['user']->id}/libredesk", ['access' => true])->status());
        // O administrador padrão e a própria conta também recebem acesso: nada muda no painel do Orvya.
        $this->assertSame(200, $admin['client']->put("/superadmin/admins/{$admin['user']->id}/libredesk", ['access' => true])->status());

        // Desativado no Orvya: o agente é desativado.
        $admin['client']->put("/superadmin/admins/{$target['user']->id}/libredesk", ['access' => true]);
        $this->sync($target['user']->id);
        User::admin()->where('id', $target['user']->id)->update(['isActive' => false]);
        $this->sync($target['user']->id);
        $agentId = LibredeskAgent::admin()->where('userId', $target['user']->id)->value('agentId');
        $this->assertFalse($this->agents[$agentId]['enabled']);
        $this->assertSame('DISABLED', $this->row($admin, $target['user']->id)['libredesk']['status']);
    }

    public function test_usuario_excluido_tem_o_agente_desativado_e_o_vinculo_removido(): void
    {
        $admin = $this->createSuperAdmin();
        $target = $this->createSuperAdmin();
        $admin['client']->put("/superadmin/admins/{$target['user']->id}/libredesk", ['access' => true]);
        $this->sync($target['user']->id);
        $link = LibredeskAgent::admin()->where('userId', $target['user']->id)->firstOrFail();

        $deleted = $admin['client']->del("/superadmin/users/{$target['user']->id}");
        $this->assertSame(200, $deleted->status(), $deleted->getContent());
        $this->assertNull(LibredeskAgent::admin()->find($link->id)->userId);
        app(LibredeskSyncService::class)->reconcile();
        $this->assertFalse($this->agents[$link->agentId]['enabled']);
        $this->assertNull(LibredeskAgent::admin()->find($link->id));
    }

    public function test_nunca_altera_o_dono_da_chave_e_registra_o_erro(): void
    {
        $admin = $this->createSuperAdmin();
        $target = $this->createSuperAdmin();
        $key = $this->newId();
        $this->agents[$key] = ['id' => $key, 'type' => 'agent', 'first_name' => 'Integração', 'last_name' => '', 'email' => $target['email'], 'enabled' => true, 'roles' => ['Admin'], 'teams' => [], 'availability_status' => 'offline'];
        $this->selfId = $key;
        $admin['client']->put("/superadmin/admins/{$target['user']->id}/libredesk", ['access' => true]);
        try {
            $this->sync($target['user']->id);
            $this->fail('deveria recusar o agente da chave');
        } catch (AppError $e) {
            $this->assertSame('LIBREDESK_API_AGENT', $e->errorCode);
        }
        $this->assertSame([], $this->writes());
        $row = $this->row($admin, $target['user']->id)['libredesk'];
        $this->assertSame('ERROR', $row['status']);
        $this->assertStringContainsString('chave de API', $row['error']);
    }

    public function test_libredesk_fora_do_ar_registra_o_erro_e_devolve_para_a_fila(): void
    {
        $admin = $this->createSuperAdmin();
        $target = $this->createSuperAdmin();
        $admin['client']->put("/superadmin/admins/{$target['user']->id}/libredesk", ['access' => true]);
        $this->down = true;
        try {
            $this->sync($target['user']->id);
            $this->fail('deveria subir o erro para a fila tentar de novo');
        } catch (AppError $e) {
            $this->assertSame('LIBREDESK_UNAVAILABLE', $e->errorCode);
        }
        $this->assertSame('ERROR', $this->row($admin, $target['user']->id)['libredesk']['status']);
        $this->down = false;
        $this->sync($target['user']->id);
        $this->assertSame('ACTIVE', $this->row($admin, $target['user']->id)['libredesk']['status']);
    }

    /** @return list<string> assuntos dos alertas que este administrador recebeu */
    private static function alertas(string $email): array
    {
        return OutboundMessage::admin()->where('to', $email)->where('template', 'ops.alert')->orderBy('createdAt')->pluck('subject')->all();
    }

    /** @return array<string, mixed>|null a pendência do Painel, sem o cache de 60 segundos */
    private static function pendencia(array $admin): ?array
    {
        Redis::connection()->del('sa:dashboard');

        return collect($admin['client']->get('/superadmin/dashboard')->assertOk()->json('pending'))->firstWhere('kind', 'libredesk');
    }

    public function test_chave_recusada_avisa_os_super_admins_uma_vez_e_aparece_no_painel_ate_voltar(): void
    {
        app(SettingsService::class)->remove('ops.alert.libredesk');
        $admin = $this->createSuperAdmin();
        $target = $this->createSuperAdmin();
        $admin['client']->put("/superadmin/admins/{$target['user']->id}/libredesk", ['access' => true]);
        $this->sync($target['user']->id);
        // Perdeu o papel de Super Admin enquanto a chave está recusada: segue ativo no atendimento.
        $admin['client']->del("/superadmin/admins/{$target['user']->id}")->assertNoContent();
        config(['orvya.libredesk.api_key' => 'chave:excluida']);
        $servico = app(LibredeskSyncService::class);
        $servico->reconcile();
        $servico->reconcile();

        $this->assertSame(['Atendimento sem sincronizar com a Equipe — Orvya'], self::alertas($admin['email']));
        $texto = (string) OutboundMessage::admin()->where('to', $admin['email'])->where('template', 'ops.alert')->firstOrFail()->payload['text'];
        $this->assertStringContainsString('continua ativ', $texto);
        $this->assertSame(1, self::pendencia($admin)['count'] ?? null);

        config(['orvya.libredesk.api_key' => 'chave:segredo']);
        $servico->reconcile();
        $servico->reconcile();
        $this->assertSame(['Atendimento sem sincronizar com a Equipe — Orvya', 'Atendimento voltou a sincronizar — Orvya'], self::alertas($admin['email']));
        $this->assertNull(self::pendencia($admin));
        $this->assertFalse($this->agents[LibredeskAgent::admin()->where('userId', $target['user']->id)->value('agentId')]['enabled']);
    }

    public function test_queda_curta_do_libredesk_nao_avisa_e_a_que_passa_de_uma_hora_avisa(): void
    {
        app(SettingsService::class)->remove('ops.alert.libredesk');
        $admin = $this->createSuperAdmin();
        $admin['client']->put("/superadmin/admins/{$admin['user']->id}/libredesk", ['access' => true]);
        $this->down = true;
        $servico = app(LibredeskSyncService::class);
        $servico->reconcile();
        $this->assertSame([], self::alertas($admin['email']));
        $this->assertNull(self::pendencia($admin));
        $this->travel(61)->minutes();
        $servico->reconcile();
        $this->assertCount(1, self::alertas($admin['email']));
        // Desligada a integração, a pendência não fica para trás.
        config(['orvya.libredesk.url' => null]);
        $servico->reconcile();
        $this->assertNull(app(SettingsService::class)->get('ops.alert.libredesk'));
    }

    /** O acesso dado com a chave recusada cria o vínculo sem agente; tirado o acesso, não há mais o que perguntar ao Libredesk. */
    public function test_vinculo_sem_agente_nao_conta_como_resposta_do_libredesk(): void
    {
        app(SettingsService::class)->remove('ops.alert.libredesk');
        // Só os vínculos deste caso: os de outros testes ficam no banco.
        LibredeskAgent::admin()->delete();
        User::admin()->where('libredeskAccess', true)->update(['libredeskAccess' => false]);
        $admin = $this->createSuperAdmin();
        $target = $this->createSuperAdmin();
        $servico = app(LibredeskSyncService::class);
        foreach ([$admin, $target] as $quem) {
            $admin['client']->put("/superadmin/admins/{$quem['user']->id}/libredesk", ['access' => true])->assertOk();
        }
        $queda = 'Atendimento sem sincronizar com a Equipe — Orvya';
        $volta = 'Atendimento voltou a sincronizar — Orvya';

        config(['orvya.libredesk.api_key' => 'chave:excluida']);
        $this->assertSame(['synced' => 0, 'failed' => 2], $servico->reconcile());
        $admin['client']->put("/superadmin/admins/{$target['user']->id}/libredesk", ['access' => false])->assertOk();
        $this->assertSame(['synced' => 0, 'failed' => 1], $servico->reconcile());
        $this->assertNull(LibredeskAgent::admin()->where('userId', $target['user']->id)->firstOrFail()->agentId);

        // Da recusa para a queda: nada voltou.
        config(['orvya.libredesk.api_key' => 'chave:segredo']);
        $this->down = true;
        $servico->reconcile();
        $this->assertSame([$queda], self::alertas($admin['email']));
        $this->assertSame(1, self::pendencia($admin)['count'] ?? null);

        $this->down = false;
        $servico->reconcile();
        $this->assertSame([$queda, $volta], self::alertas($admin['email']));
        $this->assertNull(self::pendencia($admin));

        // Outra queda, com o vínculo sem agente ainda lá: passada uma hora, avisa.
        $this->down = true;
        $servico->reconcile();
        $this->travel(61)->minutes();
        $servico->reconcile();
        $this->assertSame([$queda, $volta, $queda], self::alertas($admin['email']));
    }

    public function test_aviso_de_volta_espera_a_rodada_sem_ninguem_fora_do_ar(): void
    {
        app(SettingsService::class)->remove('ops.alert.libredesk');
        $admin = $this->createSuperAdmin();
        $target = $this->createSuperAdmin();
        foreach ([$admin, $target] as $quem) {
            $admin['client']->put("/superadmin/admins/{$quem['user']->id}/libredesk", ['access' => true])->assertOk();
            $this->sync($quem['user']->id);
        }
        $servico = app(LibredeskSyncService::class);
        config(['orvya.libredesk.api_key' => 'chave:excluida']);
        $servico->reconcile();

        config(['orvya.libredesk.api_key' => 'chave:segredo']);
        $this->broken = LibredeskAgent::admin()->where('userId', $target['user']->id)->value('agentId');
        $servico->reconcile();
        $this->assertCount(1, self::alertas($admin['email']));
        $this->assertSame(1, self::pendencia($admin)['count'] ?? null);

        $this->broken = null;
        $servico->reconcile();
        $this->assertSame('Atendimento voltou a sincronizar — Orvya', self::alertas($admin['email'])[1] ?? null);
        $this->assertNull(self::pendencia($admin));
    }

    public function test_job_e_conferencia_a_cada_10_minutos_registrados(): void
    {
        $crons = array_column(app(JobsService::class)->listCrons(), 'pattern', 'name');
        $this->assertSame('*/10 * * * *', $crons[LibredeskSyncService::CRON]);
        $this->assertContains(LibredeskSyncService::JOB, app(JobsService::class)->handlerNames());
    }

    public function test_nome_dividido_como_o_libredesk_guarda(): void
    {
        $this->assertSame(['Ana', ''], LibredeskSyncService::splitName('Ana'));
        $this->assertSame(['Ana', 'Maria  Souza'], LibredeskSyncService::splitName('  Ana Maria  Souza '));
    }
}
