<?php

namespace Tests\Feature\Reviews;

use App\Models\ModuleReview;
use App\Modules\Reviews\Review\CheckRunner;
use App\Modules\Reviews\Review\ReviewAgent;
use App\Modules\Reviews\Review\ReviewWorkspace;
use RuntimeException;
use Tests\TestCase;

/**
 * Revisão pelo laço da API (modelo roteirizado, sem rede): regras de conclusão, persistência até ficar íntegra (novas
 * sessões, novas tentativas, retomada), estilo pelo Pint, edição paralela, infraestrutura, cancelamento, prazo e uso.
 */
class ReviewAgentTest extends TestCase
{
    use ReviewRepo;

    protected function setUp(): void
    {
        parent::setUp();
        // Uma revisão ativa por vez no banco: restos de outro teste interrompido não podem travar este.
        ModuleReview::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'ERROR', 'finishedAt' => now()]);
        config(['reviews.retry_seconds' => 0]);
    }

    private function running(string $key = 'processos', array $extra = []): ModuleReview
    {
        return ModuleReview::admin()->create(['targetKey' => $key, 'status' => 'RUNNING', 'startedAt' => now(), 'heartbeatAt' => now(), 'model' => 'claude-opus-5-5', 'effort' => 'high', 'mode' => 'api'] + $extra);
    }

    /** @return array{0: ScriptedAgent, 1: FakeChecks, 2: string} */
    private function agent(ModuleReview $review, array $files = []): array
    {
        $root = $this->makeRepo($files);
        $state = sys_get_temp_dir().'/orvya-review-state-'.bin2hex(random_bytes(4));
        $this->tempDirs[] = $state;
        $checks = new FakeChecks;

        return [new ScriptedAgent(new FakeAnthropic, new ReviewWorkspace($root, $state), $checks), $checks, $root];
    }

    private static function finish(string $status = 'integro'): array
    {
        return ['name' => 'finish', 'input' => ['status' => $status, 'summary' => "Revisão {$status}.", 'findings' => [['title' => 'Total errado', 'severity' => 'alta', 'file' => 'backend/app/Modules/Matters/MattersService.php', 'fixed' => true, 'detail' => 'Corrigido.']]]];
    }

    private static function record(): array
    {
        return ['name' => 'write_file', 'input' => ['path' => 'docs/modulos/revisoes/processos.md', 'content' => "# Processos\n\n## Integridade\n"]];
    }

    /** Conversa enviada ao modelo na chamada $call, em JSON (para procurar textos e caminhos). */
    private static function sent(ScriptedAgent $agent, int $call): string
    {
        return json_encode($agent->sent[$call], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '';
    }

    /** Primeira mensagem (do usuário) enviada na chamada $call. */
    private static function opening(ScriptedAgent $agent, int $call): string
    {
        return (string) $agent->sent[$call][0]['content'];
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
            ['tools' => [self::record()]],
            ['tools' => [self::finish()]],
            // Depois da falha, a verificação passa de novo (completa) e o finish volta a validar.
            ['tools' => [['name' => 'run_check', 'input' => ['check' => 'frontend-lint']], self::finish()]],
        ];

        $done = $agent->run($review);

        $this->assertSame('INTEGRO', $done->status, (string) $done->log);
        $this->assertSame(6, $agent->calls);
        // finish recusado sem o registro; depois recusado com o lint falhando; aceito na terceira tentativa.
        $this->assertStringContainsString('falta o registro de integridade', (string) $done->log);
        $this->assertStringContainsString('1 pendência', (string) $done->log);
        $this->assertSame("#!/bin/sh\n", file_get_contents("$root/scripts/checks.sh"));
        $this->assertSame(2, collect($checks->ran)->filter(fn ($c) => $c === 'frontend-build')->count());
        // O Pint roda antes de cada validação final.
        $this->assertSame(2, collect($checks->ran)->filter(fn ($c) => $c === 'fix-style')->count());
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

    public function test_nao_integro_nunca_encerra_a_revisao(): void
    {
        $review = $this->running();
        [$agent] = $this->agent($review);
        $agent->script = [
            ['tools' => [self::finish('nao_integro')]],
            ['tools' => [self::finish('nao_integro')]],
            ['tools' => [self::finish('nao_integro')]],
            ['tools' => [self::record(), self::finish()]],
        ];
        $done = $agent->run($review);
        $this->assertSame('INTEGRO', $done->status, (string) $done->log);
        $this->assertSame(4, $agent->calls);
        $this->assertSame(3, substr_count((string) $done->log, 'recusada: a revisão só termina íntegra'));
        $this->assertStringContainsString('não termina como \"não íntegro\"', json_encode($agent->sent[1], JSON_UNESCAPED_UNICODE) ?: '');
    }

    public function test_finish_sem_mudanca_depois_de_falha_nao_repete_a_validacao(): void
    {
        $review = $this->running();
        [$agent, $checks] = $this->agent($review);
        $checks->failures = ['frontend-lint' => 2];
        $agent->script = [
            ['tools' => [self::record(), self::finish()]],
            ['tools' => [self::finish()]],
            ['tools' => [['name' => 'run_check', 'input' => ['check' => 'frontend-lint']], self::finish()]],
            ['tools' => [['name' => 'run_check', 'input' => ['check' => 'frontend-lint']], self::finish()]],
        ];
        $done = $agent->run($review);
        $this->assertSame('INTEGRO', $done->status, (string) $done->log);
        // Duas validações completas: a primeira (falhou) e a que veio depois do lint passar de novo.
        $this->assertSame(2, collect($checks->ran)->filter(fn ($c) => $c === 'frontend-build')->count());
        $this->assertSame(2, substr_count((string) $done->log, 'nada mudou desde a última validação final'));
    }

    public function test_sessao_esgotada_continua_numa_nova_sessao_com_o_que_ja_foi_feito(): void
    {
        config(['reviews.max_turns' => 3]);
        $review = $this->running();
        [$agent] = $this->agent($review);
        $agent->script = [
            ['tools' => [['name' => 'edit_file', 'input' => ['path' => 'backend/app/Modules/Matters/MattersService.php', 'old_string' => 'return 1;', 'new_string' => 'return 2;']]]],
            ['text' => 'Analisando.'],
            ['text' => 'Ainda analisando.'],
            ['tools' => [self::record()]],
            ['tools' => [self::finish()]],
        ];
        $done = $agent->run($review);
        $this->assertSame('INTEGRO', $done->status, (string) $done->log);
        $this->assertStringContainsString('A sessão 1 terminou sem concluir (limite de 3 passos da sessão)', (string) $done->log);
        // A nova sessão começa do zero na conversa, mas sabe o que já foi feito.
        $this->assertCount(1, $agent->sent[3]);
        $this->assertStringContainsString('Continuação desta revisão', self::opening($agent, 3));
        $this->assertStringContainsString('backend/app/Modules/Matters/MattersService.php', self::opening($agent, 3));
        $this->assertStringNotContainsString('Continuação', self::opening($agent, 0));
        $this->assertSame(5, $done->usage['turns']);
    }

    public function test_sessoes_esgotadas_encerram_pelo_sistema(): void
    {
        config(['reviews.max_turns' => 1, 'reviews.max_sessions' => 2]);
        $review = $this->running();
        [$agent] = $this->agent($review);
        $done = $agent->run($review);
        $this->assertSame('NAO_INTEGRO', $done->status);
        $this->assertSame(2, $agent->calls);
        $this->assertStringContainsString('usou as 2 sessões da IA', (string) $done->summary);
    }

    public function test_falha_passageira_da_api_tenta_de_novo_na_mesma_conversa(): void
    {
        $review = $this->running();
        [$agent] = $this->agent($review);
        $agent->script = [
            ['tools' => [self::record()]],
            ['throw' => new RuntimeException('API overloaded, try again')],
            ['tools' => [self::finish()]],
        ];
        $done = $agent->run($review);
        $this->assertSame('INTEGRO', $done->status, (string) $done->log);
        $this->assertSame(3, $agent->calls);
        $this->assertStringContainsString('Nova tentativa', (string) $done->log);
        $this->assertSame($agent->sent[1], $agent->sent[2]);
    }

    public function test_falhas_passageiras_seguidas_encerram_como_erro(): void
    {
        $review = $this->running();
        [$agent] = $this->agent($review);
        $agent->default = ['throw' => new RuntimeException('Connection reset by peer')];
        $done = $agent->run($review);
        $this->assertSame('ERROR', $done->status);
        $this->assertStringContainsString('falhas seguidas', (string) $done->summary);
        $this->assertSame(ReviewAgent::API_ATTEMPTS * (ReviewAgent::MAX_FAILURES + 1), $agent->calls);
    }

    public function test_erro_de_configuracao_encerra_como_erro_sem_insistir(): void
    {
        $review = $this->running();
        [$agent] = $this->agent($review);
        $agent->default = ['throw' => new RuntimeException('Integração com a Anthropic sem chave de API. Informe-a em Integrações › Anthropic.')];
        $done = $agent->run($review);
        $this->assertSame('ERROR', $done->status);
        $this->assertStringContainsString('configuração', (string) $done->summary);
        $this->assertSame(1, $agent->calls);
    }

    public function test_estilo_e_ajustado_pelo_pint_inclusive_em_arquivos_protegidos(): void
    {
        $migration = 'backend/database/migrations/2026_01_01_000000_existente.php';
        $review = $this->running();
        [$agent, $checks, $root] = $this->agent($review, [$migration => "<?php\nuse B;\nuse A;\n"]);
        $checks->styleFixes = [
            $migration => ['before' => sha1("<?php\nuse B;\nuse A;\n"), 'content' => "<?php\nuse A;\nuse B;\n"],
            'backend/app/Modules/Reviews/ReviewsModule.php' => ['before' => sha1_file("$root/backend/app/Modules/Reviews/ReviewsModule.php"), 'content' => "<?php\n\n// mecanismo de revisão\n"],
            // Mudou depois do pedido: não é sobrescrito.
            'backend/app/Modules/Matters/MattersService.php' => ['before' => sha1('outro conteúdo'), 'content' => "<?php\n"],
        ];
        $agent->script = [
            // A IA não edita a migration existente nem o mecanismo; o Pint, sim.
            ['tools' => [['name' => 'edit_file', 'input' => ['path' => $migration, 'old_string' => 'use B;', 'new_string' => 'use C;']]]],
            ['tools' => [['name' => 'fix_style', 'input' => []]]],
            ['tools' => [self::record(), self::finish()]],
        ];
        $done = $agent->run($review);
        $this->assertSame('INTEGRO', $done->status, (string) $done->log);
        $this->assertSame("<?php\nuse A;\nuse B;\n", file_get_contents("$root/{$migration}"));
        $this->assertSame("<?php\n\n// mecanismo de revisão\n", file_get_contents("$root/backend/app/Modules/Reviews/ReviewsModule.php"));
        $this->assertStringContainsString('return 1;', (string) file_get_contents("$root/backend/app/Modules/Matters/MattersService.php"));
        $this->assertEqualsCanonicalizing([$migration, 'backend/app/Modules/Reviews/ReviewsModule.php', 'docs/modulos/revisoes/processos.md'], array_column($done->changedFiles, 'path'));
        $sent = self::sent($agent, 2);
        $this->assertStringContainsString('migrations existentes não mudam', $sent);
        $this->assertStringContainsString('Estilo ajustado pelo Pint em 2 arquivo(s)', $sent);
        $this->assertStringContainsString('mudou durante a correção', $sent);
    }

    public function test_validacao_final_recusa_codigo_alterado_fora_da_revisao_durante_ela(): void
    {
        $review = $this->running();
        [$agent, , $root] = $this->agent($review);
        $concurrent = new class extends FakeChecks
        {
            public ?string $root = null;

            public int $validations = 0;

            public function all(?callable $beat = null, ?callable $stop = null, ?callable $after = null): array
            {
                // Outra sessão edita o repositório durante a primeira validação.
                if (++$this->validations === 1) {
                    file_put_contents("{$this->root}/docs/outra-sessao.md", "em edição\n");
                }

                return parent::all($beat, $stop, $after);
            }
        };
        $concurrent->root = $root;
        (fn () => $this->checks = $concurrent)->call($agent);
        $agent->script = [
            ['tools' => [self::record(), self::finish()]],
            ['tools' => [self::finish()]],
        ];
        $done = $agent->run($review);
        $this->assertSame('INTEGRO', $done->status, (string) $done->log);
        $this->assertSame(2, $concurrent->validations);
        $this->assertStringContainsString('o código mudou fora da revisão durante a validação final', (string) $done->log);
        $this->assertStringContainsString('docs/outra-sessao.md', self::sent($agent, 1));
        // A edição alheia não entra nas alterações da revisão.
        $this->assertNotContains('docs/outra-sessao.md', array_column($done->changedFiles, 'path'));
    }

    public function test_falha_indica_arquivos_protegidos_e_alteracoes_feitas_fora_da_revisao(): void
    {
        $review = $this->running();
        [$agent, , $root] = $this->agent($review);
        $failing = new class extends FakeChecks
        {
            public function run(string $check, ?string $filter = null, ?callable $beat = null, ?callable $stop = null, ?string $from = null): array
            {
                return $check === 'backend-tests'
                    ? ['ok' => false, 'output' => "FAIL Tests\\Feature\\ReviewsApiTest\nat app/Modules/Reviews/ReviewsModule.php:3 e app/Modules/Matters/MattersService.php:7", 'seconds' => 1]
                    : parent::run($check, $filter, $beat, $stop, $from);
            }
        };
        (fn () => $this->checks = $failing)->call($agent);
        $agent->script = [
            ['tools' => [self::record()], 'before' => fn () => file_put_contents("$root/docs/de-outra-pessoa.md", "x\n")],
            ['tools' => [self::finish()]],
        ];
        $agent->default = ['tools' => [['name' => 'review_diff', 'input' => []]], 'before' => fn ($r) => $agent->calls > 4 && ModuleReview::admin()->whereKey($r->id)->update(['cancelRequested' => true])];
        $done = $agent->run($review);
        $this->assertSame('CANCELED', $done->status);
        $refusal = self::sent($agent, 2);
        $this->assertStringContainsString('esta revisão não altera: backend/app/Modules/Reviews/ReviewsModule.php.', $refusal);
        $this->assertStringNotContainsString('não altera: backend/app/Modules/Matters', $refusal);
        $this->assertStringContainsString('docs/de-outra-pessoa.md', $refusal);
        // O painel mostra a última validação também durante a revisão.
        $this->assertFalse($done->checks['backend-tests']['ok']);
    }

    public function test_verificacoes_indisponiveis_encerram_como_erro(): void
    {
        $review = $this->running();
        [$agent, $checks] = $this->agent($review);
        $checks->infra = ['backend-static'];
        $agent->script = [['tools' => [self::record(), self::finish()]]];
        $done = $agent->run($review);
        $this->assertSame('ERROR', $done->status, (string) $done->log);
        $this->assertStringContainsString('infraestrutura', (string) $done->summary);
        $this->assertSame(1, $agent->calls);
        // Para na primeira falha de infraestrutura: as demais nem rodam.
        $this->assertNotContains('backend-tests', $checks->ran);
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

    public function test_retomada_continua_de_onde_parou_e_soma_o_uso(): void
    {
        $review = $this->running('processos', ['usage' => ['input' => 1000, 'output' => 100, 'cacheRead' => 0, 'cacheWrite' => 0, 'turns' => 40, 'resumes' => 1]]);
        [$agent] = $this->agent($review);
        $agent->script = [['tools' => [self::record(), self::finish()]]];
        $done = $agent->run($review);
        $this->assertSame('INTEGRO', $done->status, (string) $done->log);
        $this->assertStringContainsString('Retomada 1 da revisão', (string) $done->log);
        $this->assertStringContainsString('Continuação desta revisão', self::opening($agent, 0));
        // O JSONB não guarda a ordem das chaves.
        $this->assertEquals(['input' => 1100, 'output' => 110, 'cacheRead' => 50, 'cacheWrite' => 5, 'turns' => 41, 'resumes' => 1], $done->usage);
    }

    public function test_revisao_nova_parte_do_que_a_anterior_deixou_pendente(): void
    {
        ModuleReview::admin()->create(['targetKey' => 'processos', 'status' => 'NAO_INTEGRO', 'summary' => 'Faltou corrigir o total da ficha.', 'queuedAt' => now(), 'startedAt' => now(), 'finishedAt' => now(), 'checks' => ['backend-style' => ['ok' => true, 'seconds' => 1, 'output' => ''], 'backend-tests' => ['ok' => false, 'seconds' => 3, 'output' => 'FAILURES']]]);
        $review = $this->running();
        [$agent] = $this->agent($review);
        $agent->script = [['tools' => [self::record(), self::finish()]]];
        $done = $agent->run($review);
        $this->assertSame('INTEGRO', $done->status, (string) $done->log);
        $opening = self::opening($agent, 0);
        $this->assertStringContainsString('A revisão anterior deste alvo', $opening);
        $this->assertStringContainsString('Faltou corrigir o total da ficha.', $opening);
        $this->assertStringContainsString('falharam na última validação dela: backend-tests.', $opening);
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
