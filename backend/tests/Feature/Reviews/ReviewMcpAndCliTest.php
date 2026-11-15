<?php

namespace Tests\Feature\Reviews;

use App\Models\ModuleReview;
use App\Modules\Reviews\Ai\ClaudeCodeCli;
use App\Modules\Reviews\Review\ReviewCatalog;
use App\Modules\Reviews\Review\ReviewMcpServer;
use App\Modules\Reviews\Review\ReviewTools;
use App\Modules\Reviews\Review\ReviewWorkspace;
use Illuminate\Process\PendingProcess;
use Illuminate\Support\Facades\Process;
use RuntimeException;
use Tests\TestCase;

/** Modo Claude Code: servidor MCP da revisão (JSON-RPC por stdio) e a linha de comando isolada. */
class ReviewMcpAndCliTest extends TestCase
{
    use ReviewRepo;

    protected function setUp(): void
    {
        parent::setUp();
        ModuleReview::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'ERROR', 'finishedAt' => now()]);
    }

    private function server(): array
    {
        $review = ModuleReview::admin()->create(['targetKey' => 'processos', 'status' => 'RUNNING', 'startedAt' => now(), 'heartbeatAt' => now(), 'mode' => 'claude_code']);
        $state = sys_get_temp_dir().'/orvya-review-state-'.bin2hex(random_bytes(4));
        $this->tempDirs[] = $state;
        $tools = new ReviewTools($review, ReviewCatalog::find('processos'), new ReviewWorkspace($this->makeRepo(), $state), new FakeChecks);

        return [new ReviewMcpServer($review, $tools), $review];
    }

    public function test_handshake_lista_e_executa_somente_as_ferramentas_da_revisao(): void
    {
        [$mcp, $review] = $this->server();
        $init = $mcp->handle(['jsonrpc' => '2.0', 'id' => 1, 'method' => 'initialize', 'params' => ['protocolVersion' => '2025-06-18']]);
        $this->assertSame('2025-06-18', $init['result']['protocolVersion']);
        $this->assertSame('orvya-review', $init['result']['serverInfo']['name']);
        $this->assertSame('{"tools":{}}', json_encode($init['result']['capabilities']));
        $this->assertSame(ReviewMcpServer::PROTOCOL_VERSIONS[0], $mcp->handle(['id' => 2, 'method' => 'initialize', 'params' => ['protocolVersion' => '1999-01-01']])['result']['protocolVersion']);
        $this->assertNull($mcp->handle(['jsonrpc' => '2.0', 'method' => 'notifications/initialized']));
        $this->assertSame('{}', json_encode($mcp->handle(['id' => 3, 'method' => 'ping'])['result']));
        $this->assertSame(-32601, $mcp->handle(['id' => 4, 'method' => 'shell/exec'])['error']['code']);
        $this->assertSame(-32700, $mcp->handleLine('{quebrado')['error']['code']);

        $names = array_column($mcp->handle(['id' => 5, 'method' => 'tools/list'])['result']['tools'], 'name');
        $this->assertSame(['list_files', 'read_file', 'search', 'write_file', 'edit_file', 'delete_file', 'review_diff', 'run_check', 'fix_style', 'finish'], $names);
        // Sem parâmetros, o esquema sai como objeto vazio ({}), não como lista.
        $fix = collect($mcp->handle(['id' => 10, 'method' => 'tools/list'])['result']['tools'])->firstWhere('name', 'fix_style');
        $this->assertSame('{"type":"object","properties":{},"required":[],"additionalProperties":false}', json_encode($fix['inputSchema']));
        $this->assertSame(['integro'], collect($mcp->handle(['id' => 11, 'method' => 'tools/list'])['result']['tools'])->firstWhere('name', 'finish')['inputSchema']['properties']['status']['enum']);

        $read = $mcp->handle(['id' => 6, 'method' => 'tools/call', 'params' => ['name' => 'read_file', 'arguments' => ['path' => 'backend/app/Modules/Matters/MattersService.php']]]);
        $this->assertFalse($read['result']['isError']);
        $this->assertStringContainsString('class MattersService', $read['result']['content'][0]['text']);
        $secret = $mcp->handle(['id' => 7, 'method' => 'tools/call', 'params' => ['name' => 'read_file', 'arguments' => ['path' => '.env']]]);
        $this->assertTrue($secret['result']['isError']);
        $this->assertStringNotContainsString('segredo-real', json_encode($secret));
        $unknown = $mcp->handle(['id' => 8, 'method' => 'tools/call', 'params' => ['name' => 'bash', 'arguments' => ['command' => 'cat /etc/passwd']]]);
        $this->assertTrue($unknown['result']['isError']);
        $this->assertStringContainsString('Ferramenta desconhecida', $unknown['result']['content'][0]['text']);

        // Cancelada a revisão, nenhuma ferramenta roda mais.
        ModuleReview::admin()->whereKey($review->id)->update(['cancelRequested' => true]);
        $after = $mcp->handle(['id' => 9, 'method' => 'tools/call', 'params' => ['name' => 'list_files', 'arguments' => []]]);
        $this->assertTrue($after['result']['isError']);
        $this->assertStringContainsString('já foi encerrada', $after['result']['content'][0]['text']);
        $this->assertStringContainsString('→ read_file', (string) ModuleReview::admin()->find($review->id)->log);
        ModuleReview::admin()->whereKey($review->id)->update(['status' => 'CANCELED', 'finishedAt' => now()]);
    }

    public function test_fala_json_rpc_por_linhas_nos_fluxos(): void
    {
        [$mcp, $review] = $this->server();
        $in = fopen('php://memory', 'r+');
        $out = fopen('php://memory', 'r+');
        fwrite($in, json_encode(['jsonrpc' => '2.0', 'id' => 0, 'method' => 'initialize', 'params' => ['protocolVersion' => '2025-11-25']])."\n\n");
        fwrite($in, json_encode(['jsonrpc' => '2.0', 'method' => 'notifications/initialized'])."\n");
        fwrite($in, json_encode(['jsonrpc' => '2.0', 'id' => 1, 'method' => 'tools/list'])."\n");
        rewind($in);
        $mcp->serve($in, $out);
        rewind($out);
        $lines = array_values(array_filter(explode("\n", (string) stream_get_contents($out))));
        $this->assertCount(2, $lines);
        $this->assertSame(0, json_decode($lines[0], true)['id']);
        $this->assertCount(10, json_decode($lines[1], true)['result']['tools']);
        ModuleReview::admin()->whereKey($review->id)->update(['status' => 'CANCELED', 'finishedAt' => now()]);
    }

    public function test_sessao_do_claude_code_so_tem_as_ferramentas_mcp_da_revisao_e_ambiente_isolado(): void
    {
        $result = ['type' => 'result', 'subtype' => 'success', 'is_error' => false, 'result' => 'ok'];
        Process::fake(['*' => Process::describe()->output(json_encode(['type' => 'system', 'subtype' => 'init', 'mcp_servers' => [['name' => 'orvya-review', 'status' => 'connected']]])."\n".json_encode($result)."\n")->exitCode(0)]);
        $cli = new ClaudeCodeCli('sk-ant-oat-token-falso', 'claude');
        $cli->pollInterval = 1000;
        $events = [];
        $out = $cli->session('sistema', 'revise', 'claude-opus-5-5', 'high', ['orvya-review' => ['type' => 'stdio', 'command' => 'php', 'args' => ['artisan', 'orvya:review-mcp', 'x']]], ['mcp__orvya-review__read_file', 'mcp__orvya-review__finish'], 250, 9000, function ($e) use (&$events) {
            $events[] = $e['type'];
        }, fn () => null, fn () => null);
        $this->assertSame('success', $out['result']['subtype']);
        $this->assertContains('system', $events);
        Process::assertRan(function (PendingProcess $p) {
            $cmd = $p->command;
            $flag = fn (string $name) => $cmd[array_search($name, $cmd, true) + 1] ?? null;
            $this->assertSame('', $flag('--tools'));
            $this->assertContains('--strict-mcp-config', $cmd);
            $this->assertNotContains('--safe-mode', $cmd);
            $this->assertNotContains('--dangerously-skip-permissions', $cmd);
            $this->assertSame('dontAsk', $flag('--permission-mode'));
            $this->assertSame('mcp__orvya-review__read_file,mcp__orvya-review__finish', $flag('--allowedTools'));
            $this->assertSame('high', $flag('--effort'));
            $this->assertSame('sk-ant-oat-token-falso', $p->environment['CLAUDE_CODE_OAUTH_TOKEN']);
            $this->assertFalse($p->environment['ANTHROPIC_API_KEY']);
            $this->assertFalse($p->environment['GITHUB_TOKEN']);
            $this->assertSame('1', $p->environment['CLAUDE_CODE_DISABLE_CLAUDE_MDS']);
            $this->assertSame('9000000', $p->environment['MCP_TOOL_TIMEOUT']);
            $this->assertStringStartsWith(storage_path('app/claude-code'), (string) $p->path);

            return true;
        });
    }

    public function test_pedido_simples_vai_pela_entrada_e_erros_nao_vazam_o_token(): void
    {
        Process::fake(['*' => Process::result(json_encode(['type' => 'result', 'is_error' => true, 'subtype' => 'success', 'result' => '401 Unauthorized: invalid token sk-ant-oat-token-falso']), '', 1)]);
        $cli = new ClaudeCodeCli('sk-ant-oat-token-falso', 'claude');
        try {
            $cli->run('sistema', 'conteúdo grande do diff', 'claude-opus-5-5', 'low');
            $this->fail('Deveria recusar.');
        } catch (RuntimeException $e) {
            $this->assertStringContainsString('claude setup-token', $e->getMessage());
            $this->assertStringNotContainsString('sk-ant-oat-token-falso', $e->getMessage());
        }
        Process::assertRan(function (PendingProcess $p) {
            $this->assertContains('--safe-mode', $p->command);
            $this->assertNotContains('conteúdo grande do diff', $p->command);
            $this->assertSame('conteúdo grande do diff', $p->input);

            return true;
        });

        Process::fake(['*' => Process::result('', 'sh: claude: not found', 127)]);
        try {
            (new ClaudeCodeCli('t'))->run('s', 'p', 'claude-opus-5-5', 'low');
            $this->fail('Deveria recusar.');
        } catch (RuntimeException $e) {
            $this->assertSame(ClaudeCodeCli::NOT_INSTALLED, $e->getMessage());
        }
    }
}
