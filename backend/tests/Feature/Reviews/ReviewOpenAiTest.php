<?php

namespace Tests\Feature\Reviews;

use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\ModuleReview;
use App\Modules\Reviews\Ai\CodexCli;
use App\Modules\Reviews\Ai\OpenAiException;
use App\Modules\Reviews\Ai\OpenAiService;
use App\Modules\Reviews\Review\ReviewAgent;
use App\Modules\Reviews\Review\ReviewWorkspace;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Revisão com as IAs da OpenAI: o ChatGPT pela chave de API (laço próprio na Responses API, sem rede: as respostas são
 * roteirizadas) e o Codex CLI com a assinatura (a sessão é simulada). O modelo e a força vêm da própria revisão.
 */
class ReviewOpenAiTest extends TestCase
{
    use ReviewRepo;

    protected function setUp(): void
    {
        parent::setUp();
        ModuleReview::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'ERROR', 'finishedAt' => now()]);
        config(['reviews.retry_seconds' => 0]);
    }

    protected function tearDown(): void
    {
        app(SettingsService::class)->remove(OpenAiService::SETTING);
        ModuleReview::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'ERROR', 'finishedAt' => now()]);
        parent::tearDown();
    }

    private function running(string $mode, string $model, string $effort): ModuleReview
    {
        return ModuleReview::admin()->create(['targetKey' => 'processos', 'status' => 'RUNNING', 'startedAt' => now(), 'heartbeatAt' => now(), 'model' => $model, 'effort' => $effort, 'mode' => $mode]);
    }

    private function workspace(): ReviewWorkspace
    {
        $state = sys_get_temp_dir().'/orvya-review-state-'.bin2hex(random_bytes(4));
        $this->tempDirs[] = $state;

        return new ReviewWorkspace($this->makeRepo(), $state);
    }

    private static function record(): array
    {
        return ['name' => 'write_file', 'input' => ['path' => 'docs/modulos/revisoes/processos.md', 'content' => "# Processos\n\n## Integridade\n"]];
    }

    private static function finish(): array
    {
        return ['name' => 'finish', 'input' => ['status' => 'integro', 'summary' => 'Revisão íntegra.', 'findings' => [['title' => 'Total errado', 'severity' => 'alta', 'file' => null, 'fixed' => true, 'detail' => null]]]];
    }

    public function test_chatgpt_pela_api_conclui_integro_com_o_modelo_e_a_forca_da_revisao(): void
    {
        $review = $this->running('openai', 'gpt-6.2-astra', 'xhigh');
        $agent = new ScriptedOpenAiAgent(new FakeAnthropic, $this->workspace(), new FakeChecks);
        $agent->script = [
            ['text' => 'Vou ler o serviço.', 'tools' => [['name' => 'read_file', 'input' => ['path' => 'backend/app/Modules/Matters/MattersService.php', 'offset' => null, 'limit' => null]]]],
            ['tools' => [self::record()]],
            ['tools' => [self::finish()]],
        ];
        $done = $agent->run($review);

        $this->assertSame('INTEGRO', $done->status, (string) $done->log);
        $this->assertSame(3, $agent->calls);
        $this->assertStringContainsString('com gpt-6.2-astra, esforço xhigh, pela API da OpenAI (ChatGPT).', (string) $done->log);
        $this->assertSame(['openai', 'gpt-6.2-astra', 'xhigh'], [$agent->provider(), $agent->model(), $agent->effort()]);
        $this->assertEquals(['input' => 300, 'output' => 30, 'cacheRead' => 150, 'cacheWrite' => 0, 'turns' => 3], $done->usage);
        $this->assertNull($done->findings[0]['file'], 'campos nulos do modo estrito viram ausentes');

        // Parâmetros: instruções e ferramentas estritas, a força da revisão, sem guardar a conversa na OpenAI.
        $p = $agent->params[0];
        $this->assertSame(['gpt-6.2-astra', ['effort' => 'xhigh'], false, ['reasoning.encrypted_content'], 64000], [$p['model'], $p['reasoning'], $p['store'], $p['include'], $p['max_output_tokens']]);
        $this->assertStringContainsString('engenheiro sênior', $p['instructions']);
        $read = collect($p['tools'])->firstWhere('name', 'read_file');
        $this->assertSame(['function', true, false], [$read['type'], $read['strict'], $read['parameters']['additionalProperties']]);
        $this->assertSame(['path', 'offset', 'limit'], $read['parameters']['required']);
        $this->assertSame(['integer', 'null'], $read['parameters']['properties']['offset']['type']);
        $this->assertSame('{}', json_encode(collect($p['tools'])->firstWhere('name', 'fix_style')['parameters']['properties']));
        $finish = collect($p['tools'])->firstWhere('name', 'finish')['parameters'];
        $this->assertSame(['integro'], $finish['properties']['status']['enum'], 'obrigatório: não aceita null');
        $this->assertSame(['title', 'severity', 'file', 'fixed', 'detail'], $finish['properties']['findings']['items']['required']);
        $this->assertSame(['string', 'null'], $finish['properties']['findings']['items']['properties']['file']['type']);

        // A segunda chamada leva os itens da primeira (com o raciocínio cifrado) e o resultado da ferramenta.
        $second = collect($agent->sent[1]);
        $this->assertSame('rs_1', $second->firstWhere('type', 'reasoning')['id']);
        $output = $second->firstWhere('type', 'function_call_output');
        $this->assertSame('call_1_0', $output['call_id']);
        $this->assertStringContainsString('class MattersService', $output['output']);
    }

    public function test_resposta_cortada_pede_passos_menores_e_falhas_seguem_as_regras(): void
    {
        $review = $this->running('openai', 'gpt-6.2-sol', 'high');
        $agent = new ScriptedOpenAiAgent(new FakeAnthropic, $this->workspace(), new FakeChecks);
        $agent->script = [
            ['incomplete' => 'max_output_tokens'],
            ['throw' => new OpenAiException('The server is overloaded.', 503)],
            ['tools' => [self::record(), self::finish()]],
        ];
        $done = $agent->run($review);
        $this->assertSame('INTEGRO', $done->status, (string) $done->log);
        $this->assertStringContainsString('cortada pelo limite de tamanho', (string) json_encode($agent->sent[1], JSON_UNESCAPED_UNICODE));
        $this->assertStringContainsString('API da OpenAI: A OpenAI está instável agora (erro 503).', (string) $done->log);

        // Chave recusada é erro de configuração: a revisão para na hora, sem novas tentativas.
        $review = $this->running('openai', 'gpt-6.2-sol', 'high');
        $agent = new ScriptedOpenAiAgent(new FakeAnthropic, $this->workspace(), new FakeChecks);
        $agent->script = [['throw' => new OpenAiException('Incorrect API key provided.', 401, 'invalid_api_key')]];
        $failed = $agent->run($review);
        $this->assertSame('ERROR', $failed->status);
        $this->assertSame(1, $agent->calls);
        $this->assertStringContainsString('erro de configuração: A chave da API foi recusada pela OpenAI', (string) $failed->summary);
    }

    public function test_conversa_enxuta_mantem_os_pares_e_o_resultado_do_finish(): void
    {
        $input = [['role' => 'user', 'content' => 'revise']];
        foreach (range(1, 5) as $i) {
            $input[] = ['type' => 'function_call', 'call_id' => "c{$i}", 'name' => $i === 2 ? 'finish' : 'read_file', 'arguments' => '{}'];
            $input[] = ['type' => 'function_call_output', 'call_id' => "c{$i}", 'output' => "resultado {$i}"];
        }
        $trimmed = ReviewAgent::trimToolOutputs($input, 2);
        $outputs = array_column(array_values(array_filter($trimmed, fn ($i) => ($i['type'] ?? null) === 'function_call_output')), 'output', 'call_id');
        $this->assertSame(['c1' => ReviewAgent::TRIMMED_RESULT, 'c2' => 'resultado 2', 'c3' => ReviewAgent::TRIMMED_RESULT, 'c4' => 'resultado 4', 'c5' => 'resultado 5'], $outputs);
        $this->assertCount(count($input), $trimmed, 'nenhuma chamada sai: os pares continuam válidos');
    }

    public function test_responses_api_por_streaming_com_sinal_de_vida(): void
    {
        app(SettingsService::class)->set(OpenAiService::SETTING, ['enabled' => true, 'apiKeyEnc' => Crypto::encrypt('sk-proj-teste-de-streaming-0123456789'), 'apiKeyLast4' => '6789']);
        $final = ['id' => 'resp_1', 'status' => 'completed', 'output' => [['type' => 'message', 'role' => 'assistant', 'content' => [['type' => 'output_text', 'text' => 'Pronto.']]]], 'usage' => ['input_tokens' => 20, 'input_tokens_details' => ['cached_tokens' => 5], 'output_tokens' => 3]];
        $sse = "event: response.created\ndata: ".json_encode(['type' => 'response.created', 'response' => ['id' => 'resp_1', 'status' => 'in_progress']])."\n\n"
            ."event: response.output_text.delta\ndata: ".json_encode(['type' => 'response.output_text.delta', 'delta' => 'Pronto.'])."\n\n"
            ."event: response.completed\ndata: ".json_encode(['type' => 'response.completed', 'response' => $final])."\n\n";
        // Primeiro o streaming completo; depois um erro do servidor.
        Http::fake(['api.openai.com/v1/responses' => Http::sequence()
            ->push($sse, 200, ['Content-Type' => 'text/event-stream'])
            ->push(['error' => ['message' => 'Server error', 'type' => 'server_error']], 500)]);
        $ticks = 0;
        $response = app(OpenAiService::class)->responses(['model' => 'gpt-6.2-sol', 'input' => 'oi'], 30, function () use (&$ticks) {
            $ticks++;
        });
        $this->assertSame('Pronto.', OpenAiService::parse($response)['text']);
        $this->assertSame(['input' => 15, 'output' => 3, 'cacheRead' => 5, 'cacheWrite' => 0], OpenAiService::parse($response)['usage']);
        $this->assertGreaterThan(0, $ticks);
        Http::assertSent(fn ($r) => $r['stream'] === true && $r['model'] === 'gpt-6.2-sol' && $r->hasHeader('Authorization', 'Bearer sk-proj-teste-de-streaming-0123456789'));

        try {
            app(OpenAiService::class)->responses(['model' => 'gpt-6.2-sol', 'input' => 'oi']);
            $this->fail('Deveria falhar.');
        } catch (OpenAiException $e) {
            $this->assertSame(500, $e->status);
            $this->assertTrue(ReviewAgent::transient($e));
        }
        // Desligada, nada sai para a OpenAI.
        app(SettingsService::class)->set(OpenAiService::SETTING, ['enabled' => false, 'apiKeyEnc' => Crypto::encrypt('sk-proj-teste-de-streaming-0123456789')]);
        $this->expectExceptionMessage('desligada');
        app(OpenAiService::class)->responses(['model' => 'gpt-6.2-sol', 'input' => 'oi']);
    }

    public function test_codex_cli_conclui_pelo_servidor_mcp_e_para_se_aparecer_comando(): void
    {
        $review = $this->running('codex', 'gpt-6.2-sol', 'max');
        $cli = new ScriptedCodexCli;
        $cli->script = function (string $system, string $prompt, string $model, string $effort, array $mcp, int $timeout, callable $onEvent) use ($review) {
            $this->assertSame(['gpt-6.2-sol', 'max'], [$model, $effort]);
            $this->assertSame(['orvya-review'], array_keys($mcp));
            $this->assertSame(['orvya:review-mcp', $review->id], array_slice($mcp['orvya-review']['args'], -2));
            $this->assertNotContains('OPENAI_API_KEY', $mcp['orvya-review']['env_vars']);
            $this->assertStringContainsString('no namespace mcp__orvya_review', $system, 'o nome das ferramentas como o Codex 0.171.0 as mostra');
            $onEvent(['type' => 'thread.started', 'thread_id' => 't-1']);
            $onEvent(['type' => 'item.started', 'item' => ['id' => 'i1', 'type' => 'mcp_tool_call', 'server' => 'orvya-review', 'tool' => 'finish', 'status' => 'in_progress']]);
            // O servidor MCP (outro processo) concluiu a revisão.
            ModuleReview::admin()->whereKey($review->id)->update(['status' => 'INTEGRO', 'finishedAt' => now(), 'summary' => 'Íntegro pelo Codex.']);
            $onEvent(['type' => 'item.completed', 'item' => ['id' => 'i1', 'type' => 'mcp_tool_call', 'server' => 'orvya-review', 'tool' => 'finish', 'status' => 'completed']]);
            $onEvent(['type' => 'turn.completed', 'usage' => ['input_tokens' => 900, 'cached_input_tokens' => 300, 'output_tokens' => 40]]);

            return ['result' => ['type' => 'turn.completed'], 'stopped' => null, 'exit' => 0, 'stderr' => '', 'thread' => 't-1'];
        };
        $agent = new ReviewAgent(new FakeAnthropic, $this->workspace(), new FakeChecks, new FakeOpenAi($cli));
        $done = $agent->run($review);
        $this->assertSame('INTEGRO', $done->status, (string) $done->log);
        $this->assertStringContainsString('pelo Codex CLI (assinatura do ChatGPT).', (string) $done->log);
        $this->assertSame([600, 40, 300], [$done->usage['input'], $done->usage['output'], $done->usage['cacheRead']]);

        // Comando no lugar das ferramentas da revisão: a revisão para na hora, por segurança.
        $review = $this->running('codex', 'gpt-6.2-sol', 'high');
        $cli = new ScriptedCodexCli;
        $cli->script = function (string $system, string $prompt, string $model, string $effort, array $mcp, int $timeout, callable $onEvent, callable $tick) {
            $onEvent(['type' => 'item.started', 'item' => ['id' => 'i1', 'type' => 'command_execution', 'command' => 'cat /workspace/.env', 'status' => 'in_progress']]);

            return ['result' => null, 'stopped' => $tick(), 'exit' => null, 'stderr' => '', 'thread' => 't-2'];
        };
        $stopped = (new ReviewAgent(new FakeAnthropic, $this->workspace(), new FakeChecks, new FakeOpenAi($cli)))->run($review);
        $this->assertSame('ERROR', $stopped->status);
        $this->assertStringContainsString('ferramenta interna (command_execution)', (string) $stopped->summary);

        // Sem a conexão com o ChatGPT, é erro de configuração.
        $review = $this->running('codex', 'gpt-6.2-sol', 'high');
        $missing = (new ReviewAgent(new FakeAnthropic, $this->workspace(), new FakeChecks, new FakeOpenAi(null)))->run($review);
        $this->assertSame('ERROR', $missing->status);
        $this->assertStringContainsString(CodexCli::NOT_CONNECTED, (string) $missing->summary);
    }
}
