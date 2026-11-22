<?php

namespace Tests\Feature;

use App\Core\Logging\RecentErrors;
use App\Core\Services\SettingsService;
use App\Models\AppRelease;
use App\Models\AuditLog;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Superadmin\System\ReleaseNews;
use App\Modules\Superadmin\System\ReleaseNotesGenerator;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Process;
use Mockery;
use Tests\TestCase;

/** Super Admin › Painel › Sistema: uso do servidor, ações, últimos erros, troca de versão e detalhes da VPS. */
class SuperadminSystemTest extends TestCase
{
    private string $bridge;

    protected function setUp(): void
    {
        parent::setUp();
        $this->bridge = sys_get_temp_dir().'/orvya-host-bridge-'.self::uid();
        config(['orvya.host_bridge_dir' => $this->bridge, 'orvya.app_version' => '1.0.2']);
    }

    protected function tearDown(): void
    {
        AppRelease::admin()->whereIn('status', ['PENDING', 'RUNNING'])->update(['status' => 'CANCELED']);
        File::deleteDirectory($this->bridge);
        parent::tearDown();
    }

    private function ops(): array
    {
        return $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS']);
    }

    public function test_painel_exige_a_area_operacao_e_escrita_para_agir(): void
    {
        $panel = $this->ops()['client']->get('/superadmin/system');
        $this->assertSame(200, $panel->status(), $panel->getContent());
        $this->assertSame('1.0.2', $panel->json('version.current'));
        $this->assertFalse($panel->json('deployAgent'));
        $this->assertSame(['clear-cache', 'restart-workers', 'retry-failed'], array_column($panel->json('actions'), 'key'));
        $this->assertSame(403, $this->createSuperAdmin('SUPER_ADMIN', ['BILLING'])['client']->get('/superadmin/system')->status());
        $support = $this->createSuperAdmin('SUPPORT', ['OPERATIONS'])['client'];
        $this->assertSame(200, $support->get('/superadmin/system/resources')->status());
        $this->assertSame(403, $support->post('/superadmin/system/actions/retry-failed')->status());
        $this->assertSame(403, $support->post('/superadmin/system/releases', ['version' => '1.0.3', 'notes' => 'n', 'changes' => 'c'])->status());
        $this->assertSame(403, $support->post('/superadmin/system/vps/hostname', ['hostname' => 'app.exemplo.com'])->status());
    }

    public function test_uso_do_servidor_traz_cpu_memoria_disco_rede_e_historico(): void
    {
        $r = $this->ops()['client']->get('/superadmin/system/resources');
        $this->assertSame(200, $r->status(), $r->getContent());
        foreach (['cpu.percent', 'memory.totalMb', 'disk.totalGb', 'network'] as $key) {
            $this->assertNotNull($r->json($key), $key);
        }
        $this->assertNotEmpty($r->json('history'));
        $this->assertArrayHasKey('t', $r->json('history.0'));
    }

    public function test_acoes_predefinidas_e_ultimos_erros(): void
    {
        $sa = $this->ops();
        $this->assertSame(404, $sa['client']->post('/superadmin/system/actions/rm-rf')->status());
        $retry = $sa['client']->post('/superadmin/system/actions/retry-failed');
        $this->assertSame(200, $retry->status(), $retry->getContent());
        $this->assertStringContainsString('reenfileirada', $retry->json('message'));

        $marker = 'Falha de teste '.self::uid();
        Log::channel('recent')->error($marker, ['exception' => new \RuntimeException('detalhe que não sai')]);
        Log::channel('recent')->warning('Aviso que não entra '.self::uid());
        $errors = $sa['client']->get('/superadmin/system')->json('errors');
        $mine = array_values(array_filter($errors, static fn ($e) => $e['message'] === $marker));
        $this->assertCount(1, $mine);
        $this->assertSame('ERROR', $mine[0]['level']);
        $this->assertSame(\RuntimeException::class, $mine[0]['exception']);
        $this->assertStringNotContainsString('Aviso que não entra', json_encode($errors));
        $this->assertSame(200, $sa['client']->del('/superadmin/system/errors')->status());
        $this->assertSame([], app(RecentErrors::class)->list());
        $this->assertSame(1, AuditLog::admin()->where('action', 'system.errors.clear')->where('actorId', $sa['user']->id)->count());
    }

    public function test_troca_de_versao_grava_o_pedido_cancela_e_acompanha_o_agente(): void
    {
        $settings = app(SettingsService::class);
        $previous = $settings->get(SettingsService::APP_VERSION_SETTING_KEY);
        $sa = $this->ops();
        $c = $sa['client'];
        try {
            $this->assertSame('version', $c->post('/superadmin/system/releases', ['version' => 'v2', 'notes' => 'n', 'changes' => 'c'])->json('error.details.fieldErrors.0.path'));
            $this->assertStringContainsString('maior que a atual', $c->post('/superadmin/system/releases', ['version' => '1.0.2', 'notes' => 'n', 'changes' => 'c'])->getContent());

            $created = $c->post('/superadmin/system/releases', ['version' => '1.0.3', 'notes' => 'Correções gerais.', 'changes' => "- Ajuste A\n\n* Ajuste B\n"]);
            $this->assertSame(201, $created->status(), $created->getContent());
            $id = $created->json('id');
            $this->assertSame(['Ajuste A', 'Ajuste B'], $created->json('changes'));
            $this->assertSame('1.0.2', $created->json('previousVersion'));
            $this->assertSame("1.0.3\n", file_get_contents("{$this->bridge}/deploy/requests/$id.version"));
            $this->assertStringContainsString('- Ajuste B', (string) file_get_contents("{$this->bridge}/deploy/requests/$id.changelog.md"));
            $this->assertSame('RELEASE_IN_PROGRESS', $c->post('/superadmin/system/releases', ['version' => '1.0.4', 'notes' => 'n', 'changes' => 'c'])->json('error.code'));

            $this->assertSame('CANCELED', $c->post("/superadmin/system/releases/$id/cancel")->json('status'));
            $this->assertFileDoesNotExist("{$this->bridge}/deploy/requests/$id.version");

            // O agente assume o pedido: em andamento não cancela; concluído, a versão informada acompanha.
            $id = $c->post('/superadmin/system/releases', ['version' => '1.0.3', 'notes' => 'n', 'changes' => 'c'])->json('id');
            File::ensureDirectoryExists("{$this->bridge}/deploy/status");
            File::put("{$this->bridge}/deploy/status/$id.status", "running\n");
            File::put("{$this->bridge}/deploy/status/$id.log", "==> Construindo\n");
            $status = $c->get('/superadmin/system/releases/status');
            $this->assertSame('RUNNING', $status->json('active.status'));
            $this->assertStringContainsString('Construindo', $status->json('active.log'));
            $this->assertSame('RELEASE_STARTED', $c->post("/superadmin/system/releases/$id/cancel")->json('error.code'));
            File::put("{$this->bridge}/deploy/status/$id.status", "success\n");
            $this->assertNull($c->get('/superadmin/system/releases/status')->json('active'));
            $row = AppRelease::admin()->findOrFail($id);
            $this->assertSame('SUCCESS', $row->status);
            $this->assertNotNull($row->finishedAt);
            $this->assertSame('1.0.3', $settings->get(SettingsService::APP_VERSION_SETTING_KEY)['version']);
            $this->assertSame(1, AuditLog::admin()->where('action', 'system.release.result')->where('entityId', $id)->count());
            $this->assertSame($id, $c->get('/superadmin/system')->json('releases.0.id'));
        } finally {
            $previous !== null ? $settings->set(SettingsService::APP_VERSION_SETTING_KEY, $previous) : $settings->remove(SettingsService::APP_VERSION_SETTING_KEY);
        }
    }

    public function test_textos_da_versao_exigem_o_executor(): void
    {
        $r = $this->ops()['client']->post('/superadmin/system/releases/notes', ['kind' => 'notes']);
        $this->assertSame('EXECUTOR_OFFLINE', $r->json('error.code'), $r->getContent());
    }

    public function test_noticias_incluem_o_historico_e_publicam_os_textos_apos_o_agente_confirmar(): void
    {
        $history = collect(app(ReleaseNews::class)->published());
        $this->assertNull($history->firstWhere('version', '1.5.1'));
        $historic = $history->firstWhere('version', '1.6.1');
        $this->assertNotNull($historic);
        $this->assertStringContainsString('Roboto', $historic['body']);
        $this->assertContains('Comprovante da Efí e boleto simulado gerados com acentos', $historic['changes']);
        $this->assertStringNotContainsString('Super Admin', $historic['body'].implode(' ', $historic['changes']));

        $version = '9000.'.random_int(1000, 9999).'.0';
        $id = 'release-'.$version;
        $notes = str_repeat('Melhorias no aplicativo. ', 60).'Fim das notas.';
        $changes = ['Ajuste na agenda', 'Melhoria nas buscas'];
        $release = AppRelease::admin()->create(['version' => $version, 'notes' => 'Ajuste interno no painel.', 'changes' => ['Manutenção de infraestrutura'], 'status' => 'PENDING', 'log' => 'Registro interno de teste']);
        $feed = fn () => $this->getJson('/api/v1/public/news?category=RELEASE&limit=15')->assertOk();
        $status = "{$this->bridge}/deploy/status/{$release->id}.status";
        try {
            $feed()->assertJsonMissing(['id' => $id]);
            File::ensureDirectoryExists(dirname($status));
            File::put($status, "failed\n");
            $feed()->assertJsonMissing(['id' => $id]);

            File::put($status, "success\n");
            $feed()->assertJsonMissing(['id' => $id]);
            $release->update([
                'notes' => "[App] $notes\n\nAjuste no Super Admin.",
                'changes' => ['[App] '.$changes[0], 'Manutenção de infraestrutura', '[App] '.$changes[1]],
            ]);
            $published = collect($feed()->json('items'))->firstWhere('id', $id);
            $this->assertNotNull($published);
            $this->assertSame($notes, $published['body']);
            $this->assertSame($changes, $published['changes']);
            $this->assertSame($version, $published['version']);
            $this->assertArrayNotHasKey('log', $published);
            $this->assertSame('PENDING', $release->refresh()->status);
            $this->getJson('/api/v1/public/news?category=NEWS')->assertOk()->assertJsonMissing(['id' => $id]);
            $this->getJson('/api/v1/public/news?limit=15')->assertOk()->assertJsonFragment(['id' => $id]);
            $page = $this->getJson('/api/v1/public/news?category=RELEASE&limit=1')->assertOk()->assertJsonPath('items.0.id', $id);
            $cursor = $page->json('nextCursor');
            $this->assertNotNull($cursor);
            $this->getJson('/api/v1/public/news?category=RELEASE&limit=1&cursor='.$cursor)
                ->assertOk()->assertJsonCount(1, 'items')->assertJsonMissing(['id' => $id]);

            $release->update(['status' => 'SUCCESS', 'finishedAt' => now()]);
            $this->assertSame($published, collect($feed()->json('items'))->firstWhere('id', $id));
        } finally {
            $release->delete();
        }
    }

    public function test_vps_valida_e_grava_um_pedido_por_vez(): void
    {
        $c = $this->ops()['client'];
        $vps = $c->get('/superadmin/system/vps');
        $this->assertSame(200, $vps->status(), $vps->getContent());
        $this->assertFalse($vps->json('agent.installed'));
        $this->assertSame(4, $vps->json('agent.maxDns'));

        $this->assertSame('hostname', $c->post('/superadmin/system/vps/hostname', ['hostname' => '-ruim_.com'])->json('error.details.fieldErrors.0.path'));
        $this->assertSame('servers.1', $c->post('/superadmin/system/vps/dns', ['servers' => ['1.1.1.1', '127.0.0.1']])->json('error.details.fieldErrors.0.path'));
        $this->assertSame(422, $c->post('/superadmin/system/vps/dns', ['servers' => ['1.1.1.1', '8.8.8.8', '9.9.9.9', '1.0.0.1', '8.8.4.4']])->status());

        $ok = $c->post('/superadmin/system/vps/hostname', ['hostname' => 'App.Exemplo.com.br']);
        $this->assertSame(200, $ok->status(), $ok->getContent());
        $id = $ok->json('id');
        $this->assertSame("op=hostname\nvalue=app.exemplo.com.br\n", file_get_contents("{$this->bridge}/host/requests/$id.req"));
        $this->assertSame('HOST_CHANGE_IN_PROGRESS', $c->post('/superadmin/system/vps/dns', ['servers' => ['1.1.1.1']])->json('error.code'));
        $req = $c->get('/superadmin/system/vps')->json('requests.0');
        $this->assertSame(['hostname', 'pending', 'app.exemplo.com.br'], [$req['op'], $req['status'], $req['value']]);

        // O agente atende: o próximo pedido passa.
        File::move("{$this->bridge}/host/requests/$id.req", "{$this->bridge}/host/$id.done");
        File::put("{$this->bridge}/host/status/$id.status", "success\n");
        $this->assertSame(200, $c->post('/superadmin/system/vps/dns', ['servers' => ['1.1.1.1', '', '2606:4700:4700::1111']])->status());
    }

    public function test_notas_da_versao_leem_o_historico_do_repositorio(): void
    {
        $repo = sys_get_temp_dir().'/orvya-notes-'.self::uid();
        File::ensureDirectoryExists($repo);
        try {
            $git = static fn (array $args) => Process::path($repo)->run(['git', '-c', 'user.name=T', '-c', 'user.email=t@t.local', ...$args])->throw();
            $git(['init', '-q']);
            File::put("$repo/a.txt", "um\n");
            $git(['add', '.']);
            $git(['commit', '-qm', 'Primeira versão do recurso']);
            File::put("$repo/a.txt", "dois\n");
            File::put("$repo/.env", "SEGREDO=1\n");

            $ai = Mockery::mock(AnthropicService::class)->makePartial();
            $ai->shouldReceive('complete')->once()->withArgs(function (string $system, string $prompt) {
                return str_contains($prompt, 'Primeira versão do recurso') && str_contains($prompt, '+dois') && ! str_contains($prompt, 'SEGREDO');
            })->andReturn("- Ajuste do recurso\n2. Correção de texto\n\n");
            $text = (new ReleaseNotesGenerator($ai, $repo))->generate('changes', ['version' => '1.0.3', 'current' => '1.0.2']);
            $this->assertSame("Ajuste do recurso\nCorreção de texto", $text);
        } finally {
            File::deleteDirectory($repo);
        }
    }
}
