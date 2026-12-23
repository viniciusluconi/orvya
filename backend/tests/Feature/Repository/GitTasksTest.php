<?php

namespace Tests\Feature\Repository;

use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\AdminTask;
use App\Models\AuditLog;
use App\Modules\Captain\CaptainSettings;
use App\Modules\Captain\Office\FakeOfficeLlm;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Repository\Git\GitHubService;
use App\Modules\Repository\Git\GitRepository;
use App\Modules\Repository\Tasks\AdminTaskService;
use App\Modules\Repository\Tasks\ExecutorStatus;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use Tests\TestCase;

/** Operações de Git pelo executor (repositório real em pastas temporárias, sem rede): estado, commit, envio e pull. */
class GitTasksTest extends TestCase
{
    use GitRepoFixture;

    private string $remote;

    private string $clone;

    protected function setUp(): void
    {
        parent::setUp();
        AdminTask::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'FAILED', 'finishedAt' => now()]);
        $origin = $this->makeRepo();
        $this->remote = $origin.'-remote.git';
        $this->clone = $origin.'-clone';
        $this->tempDirs[] = $this->remote;
        $this->tempDirs[] = $this->clone;
        Process::run(['git', 'clone', '-q', '--bare', $origin, $this->remote])->throw();
        Process::run(['git', 'clone', '-q', $this->remote, $this->clone])->throw();
        config(['repository.workspace' => $this->clone]);
        app(SettingsService::class)->set(GitHubService::SETTING, ['enabled' => true, 'tokenEnc' => Crypto::encrypt('ghp_tokenFalsoParaTestes0123456789'), 'tokenLast4' => '6789']);
        Cache::put(ExecutorStatus::KEY, ['workspace' => ['isRepo' => true, 'branch' => 'main', 'problem' => null], 'at' => now()->toIso8601String()], 60);
    }

    protected function tearDown(): void
    {
        app(SettingsService::class)->remove(GitHubService::SETTING);
        app(SettingsService::class)->remove(GitHubService::STATUS);
        Cache::forget(ExecutorStatus::KEY);
        parent::tearDown();
    }

    private function runTask(array $sa, array $body): AdminTask
    {
        $r = $sa['client']->post('/superadmin/integrations/github/tasks', $body);
        $this->assertSame(201, $r->status(), $r->getContent());
        $svc = app(AdminTaskService::class);
        $task = $svc->claimNext();
        $this->assertSame($r->json('id'), $task->id);

        return $svc->run($task);
    }

    private function git(string $dir, array $args): string
    {
        return trim(Process::path($dir)->run(['git', '-c', 'safe.directory=*', ...$args])->throw()->output());
    }

    public function test_estado_commit_com_mensagem_e_envio_sem_forca(): void
    {
        $sa = $this->createSuperAdmin();
        File::put($this->clone.'/docs/novo.md', "# Novo\n");
        file_put_contents($this->clone.'/backend/app/Modules/Matters/MattersService.php', str_replace('return 1;', 'return 3;', (string) file_get_contents($this->clone.'/backend/app/Modules/Matters/MattersService.php')));

        $status = $this->runTask($sa, ['kind' => 'git.status']);
        $this->assertSame('DONE', $status->status, (string) $status->error);
        $repo = app(SettingsService::class)->get(GitHubService::STATUS);
        $this->assertSame('main', $repo['branch']);
        $this->assertSame(2, $repo['pending']);
        $this->assertStringNotContainsString('ghp_', (string) json_encode($repo));

        // Envio com alterações pendentes é recusado.
        $blocked = $this->runTask($sa, ['kind' => 'git.push']);
        $this->assertSame('FAILED', $blocked->status);
        $this->assertStringContainsString('sem commit', (string) $blocked->error);

        // Commit sem mensagem é recusado sem tocar no repositório.
        $empty = $this->runTask($sa, ['kind' => 'git.commit']);
        $this->assertSame('FAILED', $empty->status);
        $this->assertStringContainsString('mensagem', (string) $empty->error);
        $this->assertSame(1, $this->commitCount($this->clone));

        $commit = $this->runTask($sa, ['kind' => 'git.commit', 'message' => "Ajusta o total dos processos\n\nCorrige a contagem."]);
        $this->assertSame('DONE', $commit->status, (string) $commit->error);
        $this->assertSame(2, $this->commitCount($this->clone));
        $this->assertSame($sa['user']->name.' <'.$sa['email'].'>', $this->git($this->clone, ['log', '-1', '--pretty=format:%an <%ae>']));
        $this->assertSame('Ajusta o total dos processos', $this->git($this->clone, ['log', '-1', '--pretty=format:%s']));
        $this->assertSame(1, (int) $this->git($this->remote, ['rev-list', '--count', 'main']), 'Commit não envia nada ao remoto.');
        $this->assertTrue(AuditLog::admin()->where('action', 'git.commit')->where('entityId', $commit->id)->exists());

        // O remoto andou (outro arquivo): o envio integra por merge e envia, sem forçar.
        $other = $this->remote.'-other';
        $this->tempDirs[] = $other;
        Process::run(['git', 'clone', '-q', $this->remote, $other])->throw();
        File::put($other.'/docs/remoto.md', "# Remoto\n");
        $this->git($other, ['add', '-A']);
        $this->git($other, ['-c', 'user.name=Outra', '-c', 'user.email=outra@orvya.local', 'commit', '-q', '-m', 'Remoto']);
        $this->git($other, ['push', '-q', 'origin', 'main']);

        $push = $this->runTask($sa, ['kind' => 'git.push']);
        $this->assertSame('DONE', $push->status, (string) $push->error);
        $this->assertSame(1, $push->result['merged']);
        $this->assertStringContainsString('integrado', $push->result['message']);
        $this->assertSame($this->git($this->clone, ['rev-parse', 'HEAD']), $this->git($this->remote, ['rev-parse', 'main']));
        $this->assertFileExists($this->clone.'/docs/remoto.md');
        $this->assertTrue(AuditLog::admin()->where('action', 'git.push')->where('entityId', $push->id)->exists());
    }

    public function test_ia_escreve_a_mensagem_do_commit_sem_criar_commit_nem_mandar_segredos(): void
    {
        $llm = new FakeOfficeLlm;
        $this->app->instance(OfficeLlm::class, $llm);
        app(SettingsService::class)->remove(CaptainSettings::KEY);
        config(['orvya.captain.anthropic_key' => 'sk-ant-plataforma-'.str_repeat('x', 20)]);
        $sa = $this->createSuperAdmin();
        $sa['client']->get('/superadmin/integrations/github')->assertOk()->assertJsonPath('commitMessageAi', true);

        $none = $this->runTask($sa, ['kind' => 'git.message']);
        $this->assertSame('FAILED', $none->status);
        $this->assertStringContainsString('pendentes', (string) $none->error);

        $service = $this->clone.'/backend/app/Modules/Matters/MattersService.php';
        file_put_contents($service, str_replace('return 1;', 'return 3;', (string) file_get_contents($service)));
        File::put($this->clone.'/docs/novo.md', "# Guia de prazos\n".str_repeat('x', 5000).'FIM');
        File::put($this->clone.'/docs/credentials.json', '{"senha":"nao-pode-sair"}');
        File::put($this->clone.'/docs/chave.pem', "conteudo-da-chave\n");
        $llm->script = [['text' => "```\nfix(processos): corrige o total\n\n- Guia de prazos\n```"]];

        $task = $this->runTask($sa, ['kind' => 'git.message']);
        $this->assertSame('DONE', $task->status, (string) $task->error);
        $this->assertSame("fix(processos): corrige o total\n\n- Guia de prazos", $task->result['text']);
        $this->assertSame(['claude-sonnet-5-6', 'medium'], [$llm->calls[0]['model'], $llm->calls[0]['effort']]);
        $sent = $llm->calls[0]['messages'][0]['content'];
        foreach (['return 3;', '# Guia de prazos', 'docs/credentials.json', 'docs/chave.pem'] as $expected) {
            $this->assertStringContainsString($expected, $sent);
        }
        foreach (['nao-pode-sair', 'conteudo-da-chave', 'FIM', 'ghp_'] as $hidden) {
            $this->assertStringNotContainsString($hidden, $sent);
        }
        $this->assertSame(1, $this->commitCount($this->clone));

        // Sem a Anthropic conectada, o botão some e a operação explica o que falta.
        config(['orvya.captain.anthropic_key' => '']);
        $sa['client']->get('/superadmin/integrations/github')->assertOk()->assertJsonPath('commitMessageAi', false);
        $this->assertStringContainsString('Conecte a Anthropic', (string) $this->runTask($sa, ['kind' => 'git.message'])->error);

        $support = $this->createSuperAdmin('SUPPORT', ['OPERATIONS']);
        $support['client']->post('/superadmin/integrations/github/tasks', ['kind' => 'git.message'])->assertStatus(403);
    }

    public function test_pull_traz_os_commits_do_github_sem_enviar_nada(): void
    {
        $sa = $this->createSuperAdmin();
        $other = $this->remote.'-other';
        $this->tempDirs[] = $other;
        Process::run(['git', 'clone', '-q', $this->remote, $other])->throw();
        File::put($other.'/docs/remoto.md', "# Remoto\n");
        $this->git($other, ['add', '-A']);
        $this->git($other, ['-c', 'user.name=Outra', '-c', 'user.email=outra@orvya.local', 'commit', '-q', '-m', 'Remoto']);
        $this->git($other, ['push', '-q', 'origin', 'main']);
        $remoteHead = $this->git($this->remote, ['rev-parse', 'main']);

        // Com alterações sem commit na instalação, o pull é recusado e nada muda.
        File::put($this->clone.'/docs/local.md', "# Local\n");
        $blocked = $this->runTask($sa, ['kind' => 'git.pull']);
        $this->assertSame('FAILED', $blocked->status);
        $this->assertStringContainsString('sem commit', (string) $blocked->error);
        $this->assertFileDoesNotExist($this->clone.'/docs/remoto.md');
        File::delete($this->clone.'/docs/local.md');

        $pull = $this->runTask($sa, ['kind' => 'git.pull']);
        $this->assertSame('DONE', $pull->status, (string) $pull->error);
        $this->assertSame(1, $pull->result['merged']);
        $this->assertStringContainsString('Nada foi enviado', $pull->result['message']);
        $this->assertFileExists($this->clone.'/docs/remoto.md');
        $this->assertSame($remoteHead, $this->git($this->clone, ['rev-parse', 'HEAD']), 'Sem commits locais, o pull avança direto.');
        $this->assertSame($remoteHead, $this->git($this->remote, ['rev-parse', 'main']), 'O pull não envia nada ao remoto.');
        $this->assertSame(0, app(SettingsService::class)->get(GitHubService::STATUS)['behind']);
        $this->assertTrue(AuditLog::admin()->where('action', 'git.pull')->where('entityId', $pull->id)->exists());

        $again = $this->runTask($sa, ['kind' => 'git.pull']);
        $this->assertSame('DONE', $again->status, (string) $again->error);
        $this->assertSame(0, $again->result['merged']);
        $this->assertStringContainsString('em dia', $again->result['message']);
    }

    public function test_conflito_com_o_github_desfaz_o_merge(): void
    {
        $sa = $this->createSuperAdmin();
        $path = 'backend/app/Modules/Matters/MattersService.php';
        $other = $this->remote.'-other';
        $this->tempDirs[] = $other;
        Process::run(['git', 'clone', '-q', $this->remote, $other])->throw();
        file_put_contents("{$other}/{$path}", str_replace('return 1;', 'return 5;', (string) file_get_contents("{$other}/{$path}")));
        $this->git($other, ['-c', 'user.name=Outra', '-c', 'user.email=outra@orvya.local', 'commit', '-qam', 'Remoto']);
        $this->git($other, ['push', '-q', 'origin', 'main']);
        file_put_contents("{$this->clone}/{$path}", str_replace('return 1;', 'return 7;', (string) file_get_contents("{$this->clone}/{$path}")));
        $this->runTask($sa, ['kind' => 'git.commit', 'message' => 'Local']);
        $head = $this->git($this->clone, ['rev-parse', 'HEAD']);

        $pull = $this->runTask($sa, ['kind' => 'git.pull']);
        $this->assertSame('FAILED', $pull->status);
        $this->assertStringContainsString('manualmente', (string) $pull->error);
        $this->assertStringContainsString($path, (string) $pull->error);
        $this->assertSame($head, $this->git($this->clone, ['rev-parse', 'HEAD']));
        $this->assertSame('', $this->git($this->clone, ['status', '--porcelain']), 'O merge desfeito não deixa marcadores nem arquivos pendentes.');
    }

    public function test_o_token_nunca_aparece(): void
    {
        $repo = new GitRepository($this->clone, 'ghp_tokenSecretoNaoAparece123456');
        $this->assertSame('git x: falhou ••••', $repo->clean('git x: falhou ghp_tokenSecretoNaoAparece123456'));
        $this->assertStringNotContainsString('user:senha', $repo->clean('https://user:senha@github.com/orvya/orvya.git'));
        Process::fake(['*' => Process::result('ok')]);
        $repo->run(['fetch', 'origin'], auth: true);
        Process::assertRan(function ($p) {
            $this->assertNotContains('ghp_tokenSecretoNaoAparece123456', $p->command);
            $this->assertSame('http.extraHeader', $p->environment['GIT_CONFIG_KEY_0']);
            $this->assertStringContainsString(base64_encode('x-access-token:ghp_tokenSecretoNaoAparece123456'), $p->environment['GIT_CONFIG_VALUE_0']);
            $this->assertContains('core.hooksPath=/dev/null', $p->command);

            return true;
        });
    }
}
