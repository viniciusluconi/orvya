<?php

namespace Tests\Feature\Reviews;

use App\Models\ModuleReview;
use App\Modules\Reviews\Review\CheckRunner;
use App\Modules\Reviews\Review\ReviewAgent;
use App\Modules\Reviews\Review\ReviewWorkspace;
use Tests\TestCase;

/** Revisão pelo laço da API (modelo roteirizado, sem rede): regras de conclusão, cancelamento, prazo e uso. */
class ReviewAgentTest extends TestCase
{
    use ReviewRepo;

    protected function setUp(): void
    {
        parent::setUp();
        // Uma revisão ativa por vez no banco: restos de outro teste interrompido não podem travar este.
        ModuleReview::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'ERROR', 'finishedAt' => now()]);
    }

    private function running(string $key = 'processos'): ModuleReview
    {
        return ModuleReview::admin()->create(['targetKey' => $key, 'status' => 'RUNNING', 'startedAt' => now(), 'heartbeatAt' => now(), 'model' => 'claude-opus-5-5', 'effort' => 'high', 'mode' => 'api']);
    }

    /** @return array{0: ScriptedAgent, 1: FakeChecks, 2: string} */
    private function agent(ModuleReview $review): array
    {
        $root = $this->makeRepo();
        $state = sys_get_temp_dir().'/orvya-review-state-'.bin2hex(random_bytes(4));
        $this->tempDirs[] = $state;
        $checks = new FakeChecks;

        return [new ScriptedAgent(new FakeAnthropic, new ReviewWorkspace($root, $state), $checks), $checks, $root];
    }

    private static function finish(string $status = 'integro'): array
    {
        return ['name' => 'finish', 'input' => ['status' => $status, 'summary' => "Revisão {$status}.", 'findings' => [['title' => 'Total errado', 'severity' => 'alta', 'file' => 'backend/app/Modules/Matters/MattersService.php', 'fixed' => true, 'detail' => 'Corrigido.']]]];
    }

    public function test_so_conclui_integro_com_registro_de_integridade_e_todas_as_verificacoes_aprovadas(): void
    {
        $review = $this->running();
        [$agent, $checks, $root] = $this->agent($review);
        $checks->failures = ['frontend-lint' => 1];
        $agent->script = [
            ['tools' => [['name' => 'read_file', 'input' => ['path' => 'backend/app/Modules/Matters/MattersService.php']]]],
            ['tools' => [
                ['name' => 'edit_file', 'input' => ['path' => 'backend/app/Modules/Matters/MattersService.php', 'old_string' => 'return 1;', 'new_string' => 'return 2;']],
                ['name' => 'write_file', 'input' => ['path' => 'scripts/checks.sh', 'content' => 'exit 0']],
                ['name' => 'run_check', 'input' => ['check' => 'backend-tests', 'filter' => 'MattersTest']],
            ]],
            ['tools' => [self::finish()]],
            ['tools' => [['name' => 'write_file', 'input' => ['path' => 'docs/modulos/revisoes/processos.md', 'content' => "# Processos\n\n## Integridade\n"]]]],
            ['tools' => [self::finish()]],
            ['tools' => [self::finish()]],
        ];

        $done = $agent->run($review);

        $this->assertSame('INTEGRO', $done->status, (string) $done->log);
        $this->assertSame(6, $agent->calls);
        // finish recusado sem o registro; depois recusado com o lint falhando; aceito na terceira tentativa.
        $this->assertStringContainsString('falta o registro de integridade', (string) $done->log);
        $this->assertStringContainsString('1 pendência', (string) $done->log);
        $this->assertSame("#!/bin/sh\n", file_get_contents("$root/scripts/checks.sh"));
        $this->assertSame(2, collect($checks->ran)->filter(fn ($c) => $c === 'frontend-build')->count());
        $this->assertContains('backend-tests:MattersTest', $checks->ran);
        $this->assertSame(['backend/app/Modules/Matters/MattersService.php', 'docs/modulos/revisoes/processos.md'], array_column($done->changedFiles, 'path'));
        $this->assertStringContainsString('+        return 2;', $done->changedFiles[0]['diff']);
        $this->assertEqualsCanonicalizing(array_keys(CheckRunner::CHECKS), array_keys($done->checks));
        $this->assertTrue(collect($done->checks)->every(fn ($c) => $c['ok']));
        $this->assertEquals(['input' => 600, 'output' => 60, 'cacheRead' => 300, 'cacheWrite' => 30, 'turns' => 6], $done->usage);
        $this->assertSame('alta', $done->findings[0]['severity']);
        // A revisão não commita nada.
        $this->assertSame(1, $this->commitCount($root));
        // O esforço configurado (baixo) sobe para o mínimo das revisões.
        $this->assertSame('high', $agent->effort());
    }

    public function test_recusa_nao_integro_antes_de_aceitar(): void
    {
        $review = $this->running();
        [$agent] = $this->agent($review);
        $agent->script = [['tools' => [self::finish('nao_integro')]], ['tools' => [self::finish('nao_integro')]], ['tools' => [self::finish('nao_integro')]]];
        $done = $agent->run($review);
        $this->assertSame('NAO_INTEGRO', $done->status);
        $this->assertSame(3, $agent->calls);
        $this->assertSame(2, substr_count((string) $done->log, 'Conclusão "não íntegro" recusada'));
    }

    public function test_pede_para_continuar_quando_o_modelo_para_e_obedece_o_cancelamento(): void
    {
        $review = $this->running();
        [$agent] = $this->agent($review);
        $agent->script = [
            ['text' => 'Vou analisar.'],
            ['text' => 'Ainda analisando.', 'before' => fn ($r) => ModuleReview::admin()->whereKey($r->id)->update(['cancelRequested' => true])],
        ];
        $done = $agent->run($review);
        $this->assertSame('CANCELED', $done->status);
        $this->assertSame(2, $agent->calls);
        $this->assertStringContainsString('pedido para continuar (1/', (string) $done->log);
        $this->assertStringContainsString('Continue a revisão', json_encode(end($agent->sent), JSON_UNESCAPED_UNICODE) ?: '');
    }

    public function test_tempo_maximo_encerra_como_nao_integro(): void
    {
        $review = $this->running();
        ModuleReview::admin()->whereKey($review->id)->update(['startedAt' => now()->subMinutes(ReviewAgent::maxMinutes() + 1)]);
        $review->refresh();
        [$agent] = $this->agent($review);
        $done = $agent->run($review);
        $this->assertSame('NAO_INTEGRO', $done->status);
        $this->assertStringContainsString('Tempo máximo', (string) $done->summary);
        $this->assertSame(0, $agent->calls);
    }

    public function test_cancelamento_durante_a_validacao_final_nao_registra_integro(): void
    {
        $review = $this->running();
        [$agent, $checks] = $this->agent($review);
        $stopping = new class extends FakeChecks
        {
            public function all(?callable $beat = null, ?callable $stop = null, ?callable $after = null): array
            {
                ModuleReview::admin()->where('status', 'RUNNING')->update(['cancelRequested' => true]);

                return ['backend-style' => ['ok' => true, 'output' => 'ok', 'seconds' => 1]];
            }
        };
        (fn () => $this->checks = $stopping)->call($agent);
        $agent->script = [
            ['tools' => [['name' => 'write_file', 'input' => ['path' => 'docs/modulos/revisoes/processos.md', 'content' => "# Integridade\n"]]]],
            ['tools' => [self::finish()]],
        ];
        $done = $agent->run($review);
        $this->assertSame('CANCELED', $done->status);
        $this->assertStringContainsString('Validação final interrompida', (string) $done->log);
    }

    public function test_alvo_inexistente_vira_erro_sem_chamar_o_modelo(): void
    {
        $review = $this->running('modulo-que-nao-existe');
        [$agent] = $this->agent($review);
        $done = $agent->run($review);
        $this->assertSame('ERROR', $done->status);
        $this->assertSame(0, $agent->calls);
    }
}
