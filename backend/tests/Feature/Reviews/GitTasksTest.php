<?php

namespace Tests\Feature\Reviews;

use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\AdminTask;
use App\Models\AuditLog;
use App\Models\ModuleReview;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Git\GitHubService;
use App\Modules\Reviews\Git\GitRepository;
use App\Modules\Reviews\Tasks\AdminTaskService;
use App\Modules\Reviews\Tasks\ExecutorStatus;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use Tests\TestCase;

/** Operações de Git pelo executor (repositório real em pastas temporárias, sem rede): estado, commit, envio e pull. */
class GitTasksTest extends TestCase
{
    use ReviewRepo;

    private string $remote;

    private string $clone;

    protected function setUp(): void
    {
        parent::setUp();
        AdminTask::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'FAILED', 'finishedAt' => now()]);
        ModuleReview::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'ERROR', 'finishedAt' => now()]);
        $origin = $this->makeRepo();
        $this->remote = $origin.'-remote.git';
        $this->clone = $origin.'-clone';
        $this->tempDirs[] = $this->remote;
        $this->tempDirs[] = $this->clone;
        Process::run(['git', 'clone', '-q', '--bare', $origin, $this->remote])->throw();
        Process::run(['git', 'clone', '-q', $this->remote, $this->clone])->throw();
        config(['reviews.workspace' => $this->clone]);
        app(SettingsService::class)->set(GitHubService::SETTING, ['enabled' => true, 'tokenEnc' => Crypto::encrypt('ghp_tokenFalsoParaTestes0123456789'), 'tokenLast4' => '6789']);
        app(SettingsService::class)->remove(AnthropicService::SETTING);
        Cache::put(ExecutorStatus::KEY, ['claudeCli' => null, 'workspace' => ['isRepo' => true, 'branch' => 'main', 'problem' => null], 'checks' => ['available' => true, 'checkedAt' => null], 'at' => now()->toIso8601String()], 60);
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

        // Agrupar com a IA sem a Anthropic configurada falha sem tocar no repositório.
        $noAi = $this->runTask($sa, ['kind' => 'git.commit', 'useAi' => true]);
        $this->assertSame('FAILED', $noAi->status);
        $this->assertStringContainsString('Anthropic', (string) $noAi->error);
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

    public function test_escrita_espera_a_revisao_e_o_token_nunca_aparece(): void
    {
        $sa = $this->createSuperAdmin();
        $review = ModuleReview::admin()->create(['targetKey' => 'processos', 'status' => 'RUNNING', 'startedAt' => now(), 'heartbeatAt' => now()]);
        $r = $sa['client']->post('/superadmin/integrations/github/tasks', ['kind' => 'git.commit', 'message' => 'x']);
        $this->assertSame(409, $r->status());
        $this->assertSame('REVIEW_ACTIVE', $r->json('error.code'));
        ModuleReview::admin()->whereKey($review->id)->update(['status' => 'CANCELED', 'finishedAt' => now()]);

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
