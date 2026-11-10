<?php

namespace Tests\Feature;

use App\Core\Database\DatabaseControl;
use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use App\Core\Support\Crypto;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Modules\Superadmin\DatabaseProbe;
use App\Modules\Superadmin\DatabaseService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Process;
use Tests\TestCase;

/** apps/api/test/database-admin.api.test.ts. Cada teste usa um diretório próprio: a barreira não afeta outras suítes. */
class DatabaseAdminTest extends TestCase
{
    private const PATH = '/superadmin/database';

    private string $dir;

    protected function setUp(): void
    {
        parent::setUp();
        $this->dir = sys_get_temp_dir().'/orvya-control-'.self::uid();
        config(['orvya.database_control_dir' => $this->dir]);
    }

    protected function tearDown(): void
    {
        foreach (glob($this->dir.'/{,.}*', GLOB_BRACE) ?: [] as $file) {
            if (is_file($file)) {
                @unlink($file);
            }
        }
        @rmdir($this->dir);
        parent::tearDown();
    }

    private static function input(): array
    {
        $app = config('database.connections.pgsql');
        $admin = config('database.connections.admin');

        return ['name' => 'Banco '.self::uid(), 'engine' => 'POSTGRES', 'host' => strtolower($app['host']), 'port' => (int) $app['port'], 'database' => $app['database'], 'sslMode' => 'disable', 'appUser' => $app['username'], 'appPassword' => $app['password'], 'adminUser' => $admin['username'], 'adminPassword' => $admin['password']];
    }

    public function test_restringe_area_operacao_e_nao_expoe_segredo(): void
    {
        $ops = $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS']);
        $support = $this->createSuperAdmin('SUPPORT', ['OPERATIONS']);
        $clients = $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS']);
        $office = $this->createTenantWithOwner();
        $this->assertSame(403, $clients['client']->get(self::PATH)->status());
        $this->assertSame(404, $office['client']->get(self::PATH)->status());
        $this->assertSame(200, $support['client']->get(self::PATH)->status());
        $this->assertSame(403, $support['client']->post(self::PATH.'/connections', self::input())->status());
        $created = $ops['client']->post(self::PATH.'/connections', self::input());
        $this->assertSame(201, $created->status(), $created->getContent());
        $id = $created->json('id');
        $this->assertSame(403, $support['client']->post(self::PATH."/connections/$id/test", [])->status());
        $this->assertSame(403, $support['client']->del(self::PATH."/connections/$id")->status());
        $overview = $ops['client']->get(self::PATH);
        $this->assertSame('no-store', explode(',', (string) $overview->headers->get('cache-control'))[0]);
        $input = self::input();
        $this->assertStringNotContainsString('"'.$input['adminPassword'].'"', $overview->getContent());
        $file = file_get_contents($this->dir.'/connections.enc');
        $this->assertStringNotContainsString($input['adminPassword'], $file);
        $this->assertStringStartsWith('v1:', $file);
    }

    public function test_arquivo_compativel_com_formato_do_original(): void
    {
        DatabaseControl::update(function (array &$s) {
            $s['connections'][] = ['id' => 'c1', 'name' => 'Teste'];
        });
        $state = json_decode(Crypto::decrypt(file_get_contents($this->dir.'/connections.enc')), true);
        $this->assertSame(1, $state['version']);
        $this->assertSame('Teste', $state['connections'][0]['name']);
        $this->assertFileExists($this->dir.'/initialized');
        $this->assertDirectoryDoesNotExist($this->dir.'/.lock');
    }

    public function test_postgres_real_sem_ativar_ou_remover_banco_em_uso(): void
    {
        $sa = $this->createSuperAdmin();
        $created = $sa['client']->post(self::PATH.'/connections', self::input());
        $id = $created->json('id');
        $tested = $sa['client']->post(self::PATH."/connections/$id/test");
        $this->assertSame(200, $tested->status(), $tested->getContent());
        $this->assertTrue($tested->json('connected'), $tested->getContent());
        $this->assertTrue($tested->json('ready'), $tested->getContent());
        $roles = collect($tested->json('checks'))->firstWhere('key', 'roles');
        $this->assertTrue($roles['ok']);
        $this->assertSame('DATABASE_ACTIVE_PROTECTED', $sa['client']->del(self::PATH."/connections/$id")->json('error.code'));
        $this->assertSame('DATABASE_ACTIVE_PROTECTED', $sa['client']->del(self::PATH."/connections/$id/credentials", ['credentials' => ['app']])->json('error.code'));
    }

    public function test_recusa_credencial_de_aplicacao_com_poder_de_administrador(): void
    {
        $sa = $this->createSuperAdmin();
        $c = self::input();
        $owner = config('database.connections.owner');
        $c['appUser'] = $owner['username'];
        $c['appPassword'] = $owner['password'];
        $id = $sa['client']->post(self::PATH.'/connections', $c)->json('id');
        $tested = $sa['client']->post(self::PATH."/connections/$id/test");
        $this->assertTrue($tested->json('connected'));
        $this->assertFalse($tested->json('ready'));
        $this->assertFalse(collect($tested->json('checks'))->firstWhere('key', 'roles')['ok']);
    }

    public function test_nao_aceita_outro_motor_nem_rds_sem_tls(): void
    {
        $sa = $this->createSuperAdmin();
        $this->assertSame(422, $sa['client']->post(self::PATH.'/connections', array_merge(self::input(), ['engine' => 'MYSQL']))->status());
        $this->assertSame(422, $sa['client']->post(self::PATH.'/connections', array_merge(self::input(), ['engine' => 'RDS_POSTGRES', 'host' => 'test.rds.amazonaws.com', 'sslMode' => 'disable']))->status());
    }

    public function test_manutencao_retorna_503_antes_do_guard_com_excecoes(): void
    {
        $sa = $this->createSuperAdmin();
        $office = $this->createTenantWithOwner();
        DatabaseControl::update(function (array &$s) {
            $s['operation'] = ['id' => 'maintenance-test', 'targetId' => 'target', 'targetName' => 'Teste', 'mode' => 'SWITCH', 'status' => 'COPYING', 'maintenance' => true, 'message' => 'Teste de barreira', 'startedAt' => gmdate('c')];
        });
        $this->assertSame(503, $office['client']->get('/contacts')->status());
        $blocked = $office['client']->get('/contacts');
        $this->assertSame('DATABASE_MAINTENANCE', $blocked->json('error.code'));
        $this->assertSame('10', $blocked->headers->get('Retry-After'));
        $this->assertMatchesRegularExpression('/^req_[0-9a-f]+$/', (string) $blocked->json('error.requestId'));
        $this->assertSame(503, $sa['client']->post('/auth/login', [])->status());
        $this->assertSame(503, $sa['client']->post('/webhooks/asaas', [])->status());
        $this->assertSame(200, $sa['client']->get(self::PATH)->status());
        $this->assertSame(200, $office['client']->get('/auth/me')->status());
        DatabaseControl::update(function (array &$s) {
            unset($s['operation']);
        });
        $this->assertSame(200, $office['client']->get('/contacts')->status());
    }

    /** database.test: controle corrompido, com outra chave ou com o volume perdido trava as rotas comuns e continua visível ao painel. */
    public function test_controle_ilegivel_ou_volume_perdido_responde_503_e_o_painel_mostra_o_motivo(): void
    {
        $sa = $this->createSuperAdmin();
        ['client' => $office] = $this->createTenantWithOwner();
        mkdir($this->dir);
        foreach ([
            'corrompido' => [static fn (string $dir) => file_put_contents("$dir/connections.enc", 'corrompido'), 'DATABASE_CONTROL_INVALID'],
            'outra chave' => [static fn (string $dir) => file_put_contents("$dir/connections.enc", 'v1:'.base64_encode(random_bytes(12)).':'.base64_encode(random_bytes(16)).':'.base64_encode('{"version":1}')), 'DATABASE_CONTROL_INVALID'],
            'volume perdido' => [static function (string $dir) {
                @unlink("$dir/connections.enc");
                touch("$dir/initialized");
            }, 'DATABASE_CONTROL_UNAVAILABLE'],
        ] as $case => [$break, $panelCode]) {
            $break($this->dir);
            $blocked = $office->get('/workspace/summary')->assertStatus(503)->assertJsonPath('error.code', 'DATABASE_CONTROL_UNAVAILABLE');
            // Envelope único, como os demais erros: com o requestId para o suporte rastrear (§10.7).
            $this->assertMatchesRegularExpression('/^req_[0-9a-f]+$/', (string) $blocked->json('error.requestId'));
            $this->assertStringContainsString('configuração do banco', $blocked->getContent(), 'acentos sem escape');
            $sa['client']->get(self::PATH)->assertStatus(409)->assertJsonPath('error.code', $panelCode);
            $this->get('/api/v1/healthz')->assertOk();
        }
        // Arquivo válido de volta: as rotas comuns voltam a responder.
        @unlink($this->dir.'/initialized');
        @unlink($this->dir.'/connections.enc');
        $office->get('/workspace/summary')->assertOk();
    }

    /**
     * Barreira da troca de banco abaixo do middleware (prisma.service `$use` e JobsService.checkDatabase do original):
     * em manutenção, a conexão só deixa passar leituras e as escritas de Session e AuditLog, e os jobs aguardam;
     * com a seleção de outra geração, nada passa. Vale para quem não passa pelo HTTP (worker, comandos).
     */
    public function test_barreira_na_conexao_e_nos_jobs_durante_a_troca(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $jobs = app(JobsService::class);
        $jobs->register('test.barrier.probe', static fn () => 'executou');
        $write = static fn () => Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => 'Durante a troca', 'createdById' => $user->id]);
        $code = static function (\Closure $fn): ?string {
            try {
                $fn();
            } catch (AppError $e) {
                return $e->errorCode ?? $e->getMessage();
            } catch (\RuntimeException $e) {
                return $e->getMessage();
            }

            return null;
        };
        $operation = static fn (string $status) => DatabaseControl::update(function (array &$s) use ($status) {
            $s['operation'] = ['id' => 'barrier-test', 'targetId' => 'target', 'targetName' => 'Teste', 'mode' => 'SWITCH', 'status' => $status, 'maintenance' => true, 'message' => 'Teste de barreira', 'startedAt' => gmdate('c')];
        });

        $operation('COPYING');
        $this->assertNotNull($code($write), 'escrita de model recusada em manutenção');
        $this->assertSame(0, Contact::admin()->where('tenantId', $tenant->id)->where('name', 'Durante a troca')->count());
        $this->assertNull($code(static fn () => Contact::admin()->where('tenantId', $tenant->id)->count()), 'leitura liberada');
        $this->assertNull($code(static fn () => AuditLog::admin()->create(['tenantId' => $tenant->id, 'actorId' => $user->id, 'action' => 'test.barrier', 'entity' => 'Test'])), 'auditoria liberada');
        $this->assertStringContainsString('manutenção', (string) $code(static fn () => $jobs->execute('barrier-'.self::uid(), 'test.barrier.probe', [], 0, 3, [])));
        $this->assertStringContainsString('manutenção', (string) $code(static fn () => $jobs->runNow('test.barrier.probe')));

        // Na drenagem, a conexão volta a aceitar escritas para concluir o que estava em andamento.
        $operation('DRAINING');
        $this->assertNull($code($write));

        // Seleção de outra geração: o processo usa a conexão antiga e nada passa, nem leitura.
        DatabaseControl::update(function (array &$s) {
            unset($s['operation']);
            $s['selection'] = ['connectionId' => 'outra', 'revision' => 'geracao-nova'];
        });
        $this->assertNotNull($code(static fn () => Contact::admin()->where('tenantId', $tenant->id)->count()));
        $this->assertStringContainsString('manutenção', (string) $code(static fn () => $jobs->runNow('test.barrier.probe')));

        DatabaseControl::update(function (array &$s) {
            unset($s['selection'], $s['operation']);
        });
        $this->assertSame('executou', $jobs->runNow('test.barrier.probe'));
        $this->assertNull($code($write));
    }

    /**
     * As conexões de verificação e cópia (`probe_*`) apontam para o destino escolhido, como os clientes próprios do
     * `database-probe.ts` do original, fora do `$use` do Prisma: a barreira da origem não pode recusar o RLS que a
     * cópia reaplica no destino durante a operação.
     */
    public function test_barreira_nao_vale_para_as_conexoes_do_destino(): void
    {
        DatabaseControl::update(function (array &$s) {
            $s['operation'] = ['id' => 'barrier-probe', 'targetId' => 'target', 'targetName' => 'Teste', 'mode' => 'COPY_AND_SWITCH', 'status' => 'COPYING', 'maintenance' => true, 'message' => 'Teste de barreira', 'startedAt' => gmdate('c')];
        });
        $owner = config('database.connections.owner');
        $probe = app(DatabaseProbe::class);
        $target = self::input() + ['ownerUser' => $owner['username'], 'ownerPassword' => $owner['password']];
        foreach (['owner', 'admin'] as $role) {
            $db = $probe->client($target, $role);
            try {
                $db->transaction(static function () use ($db) {
                    $db->statement('CREATE TEMP TABLE barreira_destino (id int) ON COMMIT DROP');
                    $db->insert('INSERT INTO barreira_destino VALUES (1)');
                });
            } finally {
                DatabaseProbe::close($db);
            }
        }
        // A conexão da aplicação, que aponta para a origem, continua barrada.
        $this->expectException(AppError::class);
        DB::connection('admin')->statement('CREATE TEMP TABLE barreira_origem (id int)');
    }

    public function test_copia_nunca_aponta_para_producao_fora_de_producao(): void
    {
        Process::fake();
        config(['orvya.node_env' => 'test']);
        foreach (['banco.exemplo.rds.amazonaws.com', 'db.example.com'] as $host) {
            try {
                DatabaseService::assertCopyAllowed(['host' => $host]);
                $this->fail("Host externo aceito: $host");
            } catch (AppError $e) {
                $this->assertSame('DATABASE_COPY_BLOCKED', $e->errorCode);
            }
        }
        DatabaseService::assertCopyAllowed(['host' => 'postgres']);
        Process::assertNothingRan();
    }

    public function test_divide_sql_preservando_blocos_dollar(): void
    {
        $parts = DatabaseService::splitDatabaseSql("-- comentário\nSELECT 1;\nDO \$\$\nBEGIN\n  PERFORM 2;\nEND\n\$\$;\n");
        $this->assertCount(2, $parts);
        $this->assertSame('SELECT 1;', $parts[0]);
        $this->assertStringContainsString('PERFORM 2;', $parts[1]);
    }
}
