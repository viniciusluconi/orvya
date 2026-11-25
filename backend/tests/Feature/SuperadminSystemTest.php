<?php

namespace Tests\Feature;

use App\Core\Logging\RecentErrors;
use App\Core\Services\SettingsService;
use App\Models\AdminTask;
use App\Models\AppRelease;
use App\Models\AuditLog;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Git\GitHubService;
use App\Modules\Reviews\Tasks\AdminTaskService;
use App\Modules\Reviews\Tasks\ExecutorStatus;
use App\Modules\Superadmin\System\ReleaseChangelog;
use App\Modules\Superadmin\System\ReleaseNotesGenerator;
use App\Modules\Superadmin\System\ReleaseService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Process;
use Mockery;
use Tests\ApiClient;
use Tests\TestCase;

/** Super Admin › Painel › Sistema: uso do servidor, ações, últimos erros, troca de versão (notas antes do commit) e detalhes da VPS. */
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
        $this->assertSame(403, $support->post('/superadmin/system/releases', ['version' => '1.0.3', 'notes' => 'n'])->status());
        $this->assertSame(403, $support->put('/superadmin/system/releases/notes', ['version' => '1.0.3', 'notes' => 'n'])->status());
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
        $settings->remove(ReleaseService::NOTES_DRAFT);
        $sa = $this->ops();
        $c = $sa['client'];
        try {
            $this->assertSame('version', $c->post('/superadmin/system/releases', ['version' => 'v2', 'notes' => 'n'])->json('error.details.fieldErrors.0.path'));
            $this->assertStringContainsString('maior que a atual', $c->post('/superadmin/system/releases', ['version' => '1.0.2', 'notes' => 'n'])->getContent());
            $this->assertSame('notes', $c->post('/superadmin/system/releases', ['version' => '1.0.3', 'notes' => '  '])->json('error.details.fieldErrors.0.path'));

            // Notas num campo só, uma alteração por linha.
            $created = $c->post('/superadmin/system/releases', ['version' => '1.0.3', 'notes' => "- Ajuste A\n- Ajuste B\n"]);
            $this->assertSame(201, $created->status(), $created->getContent());
            $id = $created->json('id');
            $this->assertSame("- Ajuste A\n- Ajuste B", $created->json('notes'));
            $this->assertSame([], $created->json('changes'));
            $this->assertSame('1.0.2', $created->json('previousVersion'));
            $this->assertSame("1.0.3\n", file_get_contents("{$this->bridge}/deploy/requests/$id.version"));
            // A entrada vai junto para o agente, que só a acrescenta se a versão ainda não estiver no CHANGELOG.md.
            $this->assertMatchesRegularExpression('#^\#\# \[1\.0\.3\] — \d{2}/\d{2}/\d{4}\n\n- Ajuste A\n- Ajuste B\n$#u', (string) file_get_contents("{$this->bridge}/deploy/requests/$id.changelog.md"));
            $this->assertSame('RELEASE_IN_PROGRESS', $c->post('/superadmin/system/releases', ['version' => '1.0.4', 'notes' => 'n'])->json('error.code'));

            $this->assertSame('CANCELED', $c->post("/superadmin/system/releases/$id/cancel")->json('status'));
            $this->assertFileDoesNotExist("{$this->bridge}/deploy/requests/$id.version");

            // O agente assume o pedido: em andamento não cancela; concluído, a versão informada acompanha.
            $id = $c->post('/superadmin/system/releases', ['version' => '1.0.3', 'notes' => 'n'])->json('id');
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

    public function test_notas_da_versao_exigem_o_executor(): void
    {
        $c = $this->ops()['client'];
        $r = $c->post('/superadmin/system/releases/notes', ['version' => '1.0.3']);
        $this->assertSame('EXECUTOR_OFFLINE', $r->json('error.code'), $r->getContent());
        // Salvar confere a versão e as notas antes de ir ao executor.
        $this->assertSame('version', $c->put('/superadmin/system/releases/notes', ['version' => '1.0.2', 'notes' => '- A'])->json('error.details.fieldErrors.0.path'));
        $this->assertSame('notes', $c->put('/superadmin/system/releases/notes', ['version' => '1.0.3', 'notes' => ' '])->json('error.details.fieldErrors.0.path'));
        $this->assertSame('EXECUTOR_OFFLINE', $c->put('/superadmin/system/releases/notes', ['version' => '1.0.3', 'notes' => '- A'])->json('error.code'));
    }

    public function test_changelog_troca_a_entrada_da_versao_sem_repetir(): void
    {
        $dir = sys_get_temp_dir().'/orvya-changelog-'.self::uid();
        File::ensureDirectoryExists($dir);
        try {
            $at = Carbon::parse('2026-11-25 12:00:00', 'UTC');
            $changelog = new ReleaseChangelog($dir);
            // Sem o arquivo, ele nasce com o título.
            $changelog->save('1.0.2', "- Primeira\n", $at);
            $this->assertSame("# Histórico de versões\n\n## [1.0.2] — 25/11/2026\n\n- Primeira\n", file_get_contents("$dir/CHANGELOG.md"));

            // Salvar de novo a mesma versão troca a entrada, no topo.
            $changelog->save('1.0.3', '- Rascunho', $at);
            $changelog->save('1.0.3', "- Ajuste A\r\n- Ajuste B", $at);
            $this->assertSame("# Histórico de versões\n\n## [1.0.3] — 25/11/2026\n\n- Ajuste A\n- Ajuste B\n\n## [1.0.2] — 25/11/2026\n\n- Primeira\n", file_get_contents("$dir/CHANGELOG.md"));

            // Outra versão no lugar da salva por engano.
            $changelog->save('1.0.4', '- Certa', $at, replaces: '1.0.3');
            $this->assertSame("# Histórico de versões\n\n## [1.0.4] — 25/11/2026\n\n- Certa\n\n## [1.0.2] — 25/11/2026\n\n- Primeira\n", file_get_contents("$dir/CHANGELOG.md"));
            $this->assertSame(['CHANGELOG.md'], array_values(array_diff(scandir($dir) ?: [], ['.', '..'])), 'Sem arquivo temporário sobrando.');
        } finally {
            File::deleteDirectory($dir);
        }
    }

    public function test_notas_salvas_no_changelog_pelo_executor_antes_do_commit_e_da_publicacao(): void
    {
        // Versões só deste teste: as trocas concluídas de outros testes continuam no banco.
        $n = random_int(1000, 9999);
        config(['orvya.app_version' => "8000.$n.0"]);
        [$wrong, $next] = ["8000.$n.2", "8000.$n.1"];
        $repo = sys_get_temp_dir().'/orvya-release-'.self::uid();
        File::ensureDirectoryExists($repo);
        $settings = app(SettingsService::class);
        $settings->remove(ReleaseService::NOTES_DRAFT);
        AdminTask::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'FAILED', 'finishedAt' => now()]);
        try {
            $git = static fn (array $args) => Process::path($repo)->run(['git', '-c', 'user.name=T', '-c', 'user.email=t@t.local', ...$args])->throw();
            $git(['init', '-q']);
            File::put("$repo/CHANGELOG.md", "# Histórico de versões\n\n## [8000.$n.0] — 24/11/2026\n\n- Versão em execução\n");
            $git(['add', '.']);
            $git(['commit', '-qm', 'Versão em execução']);
            config(['reviews.workspace' => $repo]);
            Cache::put(ExecutorStatus::KEY, ['claudeCli' => null, 'workspace' => ['isRepo' => true, 'branch' => 'main', 'problem' => null], 'checks' => ['available' => true, 'checkedAt' => null], 'at' => now()->toIso8601String()], 60);
            $c = $this->ops()['client'];

            // Salvas com o número errado e depois com o certo: só a entrada certa fica, no topo e uma vez.
            $first = $this->saveNotes($c, ['version' => $wrong, 'notes' => '- Número errado']);
            $this->assertSame('DONE', $first->status, (string) $first->error);
            $task = $this->saveNotes($c, ['version' => $next, 'notes' => "- Ajuste A\n- Ajuste B"]);
            $this->assertSame('DONE', $task->status, (string) $task->error);
            $log = (string) file_get_contents("$repo/CHANGELOG.md");
            $this->assertStringStartsWith("# Histórico de versões\n\n## [$next] — ", $log);
            $this->assertStringContainsString("\n\n- Ajuste A\n- Ajuste B\n\n## [8000.$n.0] — 24/11/2026\n", $log);
            $this->assertStringNotContainsString($wrong, $log);
            $this->assertTrue(AuditLog::admin()->where('action', 'system.release.notes')->where('entityId', $task->id)->exists());

            // O CHANGELOG.md fica para o commit, e a gaveta reabre com as notas salvas.
            $this->assertSame(1, $settings->get(GitHubService::STATUS)['pending']);
            $draft = $c->get('/superadmin/system')->json('releaseNotes');
            $this->assertSame([$next, "- Ajuste A\n- Ajuste B"], [$draft['version'], $draft['notes']]);

            // A publicação usa as notas salvas: outras são recusadas.
            $this->assertSame('notes', $c->post('/superadmin/system/releases', ['version' => $next, 'notes' => '- Outras'])->json('error.details.fieldErrors.0.path'));
            $created = $c->post('/superadmin/system/releases', ['version' => $next, 'notes' => "- Ajuste A\n- Ajuste B"]);
            $this->assertSame(201, $created->status(), $created->getContent());
        } finally {
            $settings->remove(ReleaseService::NOTES_DRAFT);
            $settings->remove(GitHubService::STATUS);
            Cache::forget(ExecutorStatus::KEY);
            File::deleteDirectory($repo);
        }
    }

    /** Salva as notas pela API e roda a tarefa como o executor de revisões. */
    private function saveNotes(ApiClient $c, array $body): AdminTask
    {
        $r = $c->put('/superadmin/system/releases/notes', $body);
        $this->assertSame(200, $r->status(), $r->getContent());
        $tasks = app(AdminTaskService::class);
        $task = $tasks->claimNext();
        $this->assertNotNull($task);
        $this->assertSame($r->json('id'), $task->id);

        return $tasks->run($task);
    }

    public function test_mural_publico_nao_mostra_as_notas_das_versoes(): void
    {
        $version = '9000.'.random_int(1000, 9999).'.0';
        $release = AppRelease::admin()->create(['version' => $version, 'notes' => '[App] Melhorias no aplicativo.', 'changes' => ['[App] Ajuste na agenda'], 'status' => 'SUCCESS', 'finishedAt' => now(), 'log' => 'Registro interno de teste']);
        try {
            // Nem a versão publicada nem as do CHANGELOG entram no mural: só as notícias do Super Admin.
            $items = collect($this->getJson('/api/v1/public/news?limit=15')->assertOk()->json('items'));
            $this->assertNull($items->firstWhere('id', 'release-'.$version));
            $this->assertSame([], $items->filter(fn ($item) => ! in_array($item['category'], ['NEWS', 'GUIDE', 'ANNOUNCEMENT'], true))->all());
            $this->assertSame([], $items->filter(fn ($item) => array_key_exists('version', $item) || array_key_exists('changes', $item))->all());
            $this->getJson('/api/v1/public/news?category=RELEASE')->assertUnprocessable();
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
            File::put("$repo/CHANGELOG.md", "# Histórico de versões\n");
            $git(['add', '.']);
            $git(['commit', '-qm', 'Primeira versão do recurso']);
            File::put("$repo/a.txt", "dois\n");
            File::put("$repo/.env", "SEGREDO=1\n");
            // Notas já salvas no CHANGELOG.md não entram na geração das novas.
            File::append("$repo/CHANGELOG.md", "\n## [1.0.3] — notas já salvas\n");

            $ai = Mockery::mock(AnthropicService::class)->makePartial();
            $ai->shouldReceive('complete')->once()->withArgs(function (string $system, string $prompt) {
                return str_contains($prompt, 'Primeira versão do recurso') && str_contains($prompt, '+dois') && ! str_contains($prompt, 'SEGREDO') && ! str_contains($prompt, 'notas já salvas');
            })->andReturn("- Ajuste do recurso\n2. **Correção** de texto\n\n");
            // Um campo só: uma alteração por linha, como item de lista do CHANGELOG.md.
            $text = (new ReleaseNotesGenerator($ai, $repo))->generate(['version' => '1.0.3', 'current' => '1.0.2']);
            $this->assertSame("- Ajuste do recurso\n- Correção de texto", $text);
        } finally {
            File::deleteDirectory($repo);
        }
    }
}
