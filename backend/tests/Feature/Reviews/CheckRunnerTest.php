<?php

namespace Tests\Feature\Reviews;

use App\Modules\Reviews\Review\CheckRunner;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use Tests\TestCase;

/**
 * Protocolo com o contêiner de verificações, simulado na própria espera do executor: cópia única na validação final,
 * correção de estilo, falhas de infraestrutura e espera pelo contêiner fora do ar.
 */
class CheckRunnerTest extends TestCase
{
    use ReviewRepo;

    private string $dir;

    protected function setUp(): void
    {
        parent::setUp();
        $this->dir = sys_get_temp_dir().'/orvya-review-checks-'.bin2hex(random_bytes(4));
        $this->tempDirs[] = $this->dir;
        File::ensureDirectoryExists($this->dir);
        config(['reviews.workspace' => $this->makeRepo()]);
    }

    private function runner(int $wait = 0): CheckRunner
    {
        $runner = new CheckRunner($this->dir, 30, $wait);
        $runner->pollInterval = 1000;

        return $runner;
    }

    private function alive(): void
    {
        file_put_contents("{$this->dir}/".CheckRunner::DAEMON_FILE, json_encode(['at' => time(), 'checks' => array_keys(CheckRunner::CHECKS)]));
    }

    /**
     * Contêiner simulado: a cada volta da espera atende os pedidos pendentes e devolve o código de $answer.
     *
     * @param  callable(string, array<string, mixed>, string): int  $answer
     * @param  list<array<string, mixed>>  $seen
     */
    private function daemon(callable $answer, array &$seen): callable
    {
        return function () use ($answer, &$seen) {
            foreach (glob("{$this->dir}/*.req") ?: [] as $req) {
                $id = basename($req, '.req');
                $payload = (array) json_decode((string) file_get_contents($req), true);
                rename($req, "{$this->dir}/{$id}.running");
                $tar = "{$this->dir}/{$id}.tar";
                $seen[] = ['payload' => $payload, 'inode' => fileinode($tar), 'files' => array_filter(explode("\n", Process::run(['tar', '-tf', $tar])->output()))];
                $code = $answer($id, $payload, $tar);
                @unlink($tar);
                file_put_contents("{$this->dir}/{$id}.out", 'saída de '.($payload['check'] ?? '?')."\n");
                file_put_contents("{$this->dir}/{$id}.status", (string) $code);
            }

            return null;
        };
    }

    public function test_validacao_final_usa_uma_unica_copia_do_codigo_sem_segredos(): void
    {
        $this->alive();
        $seen = [];
        $results = $this->runner()->all(null, $this->daemon(fn ($id, $req) => $req['check'] === 'frontend-lint' ? 1 : 0, $seen));

        $this->assertSame(array_keys(CheckRunner::CHECKS), array_keys($results));
        $this->assertFalse($results['frontend-lint']['ok']);
        $this->assertTrue($results['backend-tests']['ok']);
        $this->assertSame('saída de backend-tests', trim($results['backend-tests']['output']));
        $this->assertCount(count(CheckRunner::CHECKS), $seen);
        // Todos os pedidos receberam o mesmo pacote (link para a cópia única), que não fica para trás.
        $this->assertCount(1, array_unique(array_column($seen, 'inode')));
        $this->assertSame([], glob("{$this->dir}/*.tar") ?: []);
        $files = $seen[0]['files'];
        $this->assertContains('backend/app/Modules/Matters/MattersService.php', $files);
        foreach (['.env', 'backend/.env', 'services/engine/.env.local', 'backend/vendor/autoload.php', 'frontend/node_modules/pkg/index.js', 'backend/storage/logs/laravel.log'] as $secret) {
            $this->assertNotContains($secret, $files);
        }
    }

    public function test_correcao_de_estilo_devolve_o_conteudo_novo_dos_arquivos_que_o_pint_mudou(): void
    {
        $this->alive();
        $seen = [];
        $content = "<?php\n\n// ajustado pelo Pint\n";
        $r = $this->runner()->fixStyle(null, $this->daemon(function ($id) use ($content) {
            file_put_contents("{$this->dir}/{$id}.fixed.json", json_encode(['files' => [['path' => 'backend/app/Modules/Matters/MattersService.php', 'before' => sha1('antes'), 'content' => base64_encode($content)]]]));

            return 0;
        }, $seen));

        $this->assertTrue($r['ok'], $r['output']);
        $this->assertSame(['op' => 'fix', 'check' => 'backend-style'], $seen[0]['payload']);
        $this->assertSame(['backend/app/Modules/Matters/MattersService.php' => ['before' => sha1('antes'), 'content' => $content]], $r['files']);
        $this->assertSame([], glob("{$this->dir}/*.fixed.json") ?: []);
    }

    public function test_resultado_da_correcao_fora_do_backend_ou_ilegivel_e_recusado(): void
    {
        $file = "{$this->dir}/x.fixed.json";
        foreach ([
            ['files' => [['path' => 'scripts/checks.sh', 'before' => sha1('a'), 'content' => base64_encode('x')]]],
            ['files' => [['path' => 'backend/app/X.txt', 'before' => sha1('a'), 'content' => base64_encode('x')]]],
            ['files' => [['path' => 'backend/app/X.php', 'before' => 'nao-e-sha1', 'content' => base64_encode('x')]]],
            ['files' => [['path' => 'backend/app/X.php', 'before' => sha1('a'), 'content' => '%%%']]],
            ['outra' => 'coisa'],
        ] as $bad) {
            file_put_contents($file, json_encode($bad));
            $this->assertNull(CheckRunner::readFixed($file), json_encode($bad));
        }

        // Sem resultado legível, a correção falha como infraestrutura.
        $this->alive();
        $seen = [];
        $r = $this->runner()->fixStyle(null, $this->daemon(fn () => 0, $seen));
        $this->assertFalse($r['ok']);
        $this->assertTrue($r['infra']);
        $this->assertSame([], $r['files']);
    }

    public function test_infraestrutura_indisponivel_volta_marcada_e_para_a_validacao(): void
    {
        // Sem o contêiner (e sem espera): falha de infraestrutura, sem pedido.
        $r = $this->runner()->run('backend-style');
        $this->assertFalse($r['ok']);
        $this->assertTrue($r['infra']);
        $this->assertStringContainsString('não está em execução', $r['output']);
        $this->assertSame([], glob("{$this->dir}/*.req") ?: []);

        // Dependências diferentes das da imagem (código 4): a validação final para ali.
        $this->alive();
        $seen = [];
        $results = $this->runner()->all(null, $this->daemon(fn ($id, $req) => $req['check'] === 'backend-static' ? 4 : 0, $seen));
        $this->assertSame(['backend-style', 'backend-static'], array_keys($results));
        $this->assertTrue($results['backend-static']['infra']);
        $this->assertArrayNotHasKey('infra', $results['backend-style']);
        $this->assertSame([], glob("{$this->dir}/*.tar") ?: []);
    }

    public function test_espera_o_conteiner_voltar_antes_de_desistir(): void
    {
        $seen = [];
        $daemon = $this->daemon(fn () => 0, $seen);
        $turns = 0;
        $r = $this->runner(30)->run('backend-style', null, null, function () use (&$turns, $daemon) {
            // O contêiner volta (reinício, nova versão) depois de algumas voltas da espera.
            if (++$turns === 3) {
                $this->alive();
            }

            return $daemon();
        });
        $this->assertTrue($r['ok'], $r['output']);
        $this->assertGreaterThanOrEqual(3, $turns);
        $this->assertCount(1, $seen);
    }
}
