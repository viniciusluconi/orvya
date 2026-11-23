<?php

namespace Tests\Feature\Reviews;

use App\Modules\Reviews\Ai\CodexCli;
use Illuminate\Process\PendingProcess;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use RuntimeException;
use Tests\TestCase;

/**
 * Codex CLI no executor: o login por código de dispositivo (com um binário falso, sem rede), o isolamento de cada
 * execução (sem terminal, sem aprovações, sem busca, só o servidor MCP da revisão, aprovado por ele mesmo), a conversa
 * retomada a cada pedido para continuar, os tokens renovados de volta ao painel e as mensagens de erro sem segredos.
 */
class CodexCliTest extends TestCase
{
    /** @var list<string> */
    private array $dirs = [];

    protected function tearDown(): void
    {
        foreach ($this->dirs as $dir) {
            is_dir($dir) ? File::deleteDirectory($dir) : @unlink($dir);
        }
        CodexCli::forget();
        @unlink(CodexCli::home().'/'.CodexCli::CATALOG_FILE);
        putenv('OPENAI_API_KEY');
        parent::tearDown();
    }

    /** Catálogo ajustado já pronto (feito hoje): a execução não chama o `codex debug models`. */
    private function catalog(): string
    {
        $file = CodexCli::home().'/'.CodexCli::CATALOG_FILE;
        file_put_contents($file, '{"models":[{"slug":"gpt-6.2-sol"}]}');

        return $file;
    }

    /** Um "codex" de mentira: o script recebe os argumentos e o CODEX_HOME como o de verdade. */
    private function binary(string $body): string
    {
        $dir = sys_get_temp_dir().'/orvya-codex-'.bin2hex(random_bytes(4));
        mkdir($dir, 0700, true);
        $this->dirs[] = $dir;
        file_put_contents($dir.'/codex', "#!/bin/sh\n".$body);
        chmod($dir.'/codex', 0755);

        return $dir.'/codex';
    }

    private const PROMPT = "printf '\\033[90mWelcome to Codex [v0.171.0]\\033[0m\\n\\nFollow these steps to sign in with ChatGPT using device code authorization:\\n\\n1. Open this link in your browser and sign in to your account\\n   \\033[94mhttps://auth.openai.com/codex/device\\033[0m\\n\\n2. Enter this one-time code \\033[90m(expires in 15 minutes)\\033[0m\\n   \\033[94mWXYZ-98765\\033[0m\\n'\n";

    public function test_le_o_endereco_e_o_codigo_e_explica_as_falhas_do_login(): void
    {
        $out = "\e[90mWelcome to Codex [v0.171.0]\e[0m\n\n1. Open this link in your browser and sign in to your account\n   \e[94mhttps://auth.openai.com/codex/device\e[0m\n\n2. Enter this one-time code \e[90m(expires in 15 minutes)\e[0m\n   \e[94mABCD-12345\e[0m\n\n\e[90mContinue only if you started this login in Codex.\e[0m\n";
        $this->assertSame(['url' => 'https://auth.openai.com/codex/device', 'code' => 'ABCD-12345'], CodexCli::devicePrompt($out));
        $this->assertNull(CodexCli::devicePrompt("Welcome to Codex\n"), 'sem o código, ainda não há o que mostrar');
        $this->assertStringContainsString('expirou (15 minutos)', CodexCli::loginError('Error logging in: device auth timed out after 15 minutes'));
        $this->assertStringContainsString('Ative o login por código de dispositivo', CodexCli::loginError('Error logging in: device code request failed with status 404 Not Found'));
        $this->assertStringStartsWith('Não foi possível conectar o ChatGPT', CodexCli::loginError('Error logging in: connection refused'));
    }

    public function test_login_numa_pasta_temporaria_devolve_o_auth_json_sem_a_chave_do_servidor(): void
    {
        putenv('OPENAI_API_KEY=sk-proj-do-servidor-nao-pode-ir');
        $source = sys_get_temp_dir().'/orvya-codex-auth-'.bin2hex(random_bytes(4)).'.json';
        file_put_contents($source, OpenAiIntegrationApiTest::auth());
        $this->dirs[] = $source;
        $bin = $this->binary(
            "[ \"\$1\" = login ] && [ \"\$2\" = --device-auth ] || exit 2\n"
            ."[ -z \"\$OPENAI_API_KEY\" ] || exit 4\n"
            ."grep -q 'cli_auth_credentials_store = \"file\"' \"\$CODEX_HOME/config.toml\" || exit 3\n"
            .self::PROMPT
            ."sleep 1\ncp '{$source}' \"\$CODEX_HOME/auth.json\"\necho 'Successfully logged in' >&2\n"
        );
        $cli = new CodexCli(binary: $bin);
        $cli->pollInterval = 20_000;
        $prompts = [];
        $auth = $cli->login(function (string $url, string $code) use (&$prompts) {
            $prompts[] = [$url, $code];
        }, fn () => false);
        $this->assertSame([['https://auth.openai.com/codex/device', 'WXYZ-98765']], $prompts, 'o código aparece uma vez, assim que o Codex mostra');
        $this->assertSame(OpenAiIntegrationApiTest::auth(), $auth);
        $this->assertSame([], glob(storage_path('app/codex/login-*')) ?: [], 'a pasta temporária do login é apagada');
    }

    public function test_login_cancelado_para_o_codex_e_falha_explica_o_motivo(): void
    {
        $bin = $this->binary(rtrim(self::PROMPT)." >&2\nsleep 30\n");
        $cli = new CodexCli(binary: $bin);
        $cli->pollInterval = 20_000;
        $shown = false;
        $started = microtime(true);
        try {
            $cli->login(function () use (&$shown) {
                $shown = true;
            }, function () use (&$shown) {
                return $shown;
            });
            $this->fail('Deveria cancelar.');
        } catch (RuntimeException $e) {
            $this->assertSame(CodexCli::LOGIN_CANCELED, $e->getMessage());
        }
        $this->assertLessThan(15, microtime(true) - $started, 'o cancelamento não espera o código vencer');

        $failing = new CodexCli(binary: $this->binary("echo 'Error logging in: device auth timed out after 15 minutes' >&2\nexit 1\n"));
        $failing->pollInterval = 20_000;
        try {
            $failing->login(fn () => null, fn () => false);
            $this->fail('Deveria falhar.');
        } catch (RuntimeException $e) {
            $this->assertStringContainsString('expirou (15 minutos)', $e->getMessage());
        }
    }

    public function test_pedido_curto_isolado_e_tokens_renovados_voltam_para_o_painel(): void
    {
        $catalog = $this->catalog();
        $newer = OpenAiIntegrationApiTest::auth(refreshed: '2026-11-22T08:00:00Z');
        $instructions = null;
        Process::fake(function (PendingProcess $p) use ($newer, &$instructions) {
            $file = null;
            foreach ($p->command as $i => $arg) {
                if ($arg === '-c' && str_starts_with((string) $p->command[$i + 1], 'model_instructions_file=')) {
                    $file = json_decode(substr((string) $p->command[$i + 1], strlen('model_instructions_file=')), true);
                }
            }
            $instructions = is_string($file) && is_file($file) ? file_get_contents($file) : null;
            // O Codex renovou os tokens durante a execução.
            file_put_contents(CodexCli::home().'/auth.json', $newer);

            return Process::result(implode("\n", [
                json_encode(['type' => 'thread.started', 'thread_id' => 't-1']),
                json_encode(['type' => 'item.completed', 'item' => ['id' => 'i1', 'type' => 'agent_message', 'text' => 'ok']]),
                json_encode(['type' => 'turn.completed', 'usage' => ['input_tokens' => 1000, 'cached_input_tokens' => 600, 'output_tokens' => 5]]),
            ]));
        });
        $changed = [];
        $cli = new CodexCli(OpenAiIntegrationApiTest::auth(), function (string $json) use (&$changed) {
            $changed[] = $json;
        }, 'codex');
        $this->assertSame('ok', $cli->run('Responda apenas com a palavra ok.', 'Teste de conexão.', 'gpt-6.2-sol', 'low'));
        $this->assertSame('Responda apenas com a palavra ok.', $instructions, 'as instruções próprias substituem as do Codex');
        $this->assertSame([$newer], $changed, 'os tokens renovados voltam para o painel');
        $this->assertSame([], glob(CodexCli::home().'/instructions/*') ?: [], 'o arquivo das instruções é apagado');
        Process::assertRan(function (PendingProcess $p) use ($catalog) {
            $cmd = $p->command;
            $config = fn (string $key) => collect($cmd)->first(fn ($a) => is_string($a) && str_starts_with($a, $key.'='));
            $this->assertSame(['codex', 'exec', '--json', '--skip-git-repo-check'], array_slice($cmd, 0, 4));
            $this->assertSame('model_catalog_json='.json_encode($catalog, JSON_UNESCAPED_SLASHES), $config('model_catalog_json'), 'o catálogo sem modo de código, terminal nem apply_patch');
            $this->assertSame('tool_output_token_limit=50000', $config('tool_output_token_limit'));
            $this->assertSame('read-only', $cmd[array_search('--sandbox', $cmd, true) + 1]);
            $this->assertSame('gpt-6.2-sol', $cmd[array_search('-m', $cmd, true) + 1]);
            $this->assertSame('model_reasoning_effort="low"', $config('model_reasoning_effort'));
            $this->assertSame('approval_policy="never"', $config('approval_policy'));
            $this->assertSame('web_search="disabled"', $config('web_search'));
            foreach (['shell_tool', 'unified_exec', 'apps', 'multi_agent', 'view_image'] as $feature) {
                $this->assertSame("features.{$feature}=false", $config("features.{$feature}"), "sem a ferramenta interna {$feature}");
            }
            $this->assertContains('--ephemeral', $cmd);
            $this->assertSame('-', end($cmd), 'o pedido vai pela entrada padrão');
            $this->assertNotContains('--dangerously-bypass-approvals-and-sandbox', $cmd);
            $this->assertNotContains('--yolo', $cmd);
            $this->assertSame('Teste de conexão.', $p->input);
            $this->assertSame(CodexCli::home(), $p->environment['CODEX_HOME']);
            foreach (['OPENAI_API_KEY', 'CODEX_API_KEY', 'ANTHROPIC_API_KEY', 'GITHUB_TOKEN'] as $secret) {
                $this->assertFalse($p->environment[$secret], "{$secret} não vai para o Codex");
            }
            $this->assertStringStartsWith(storage_path('app/codex/work'), (string) $p->path);

            return true;
        });
        $this->assertSame(0600, fileperms(CodexCli::home().'/auth.json') & 0777);
    }

    public function test_sessao_so_com_o_servidor_mcp_da_revisao_e_retomada_na_mesma_conversa(): void
    {
        $this->catalog();
        $line = static fn (array $e) => json_encode($e)."\n";
        Process::fake(['*' => Process::sequence([
            Process::describe()->output($line(['type' => 'thread.started', 'thread_id' => 't-9']).$line(['type' => 'item.completed', 'item' => ['id' => 'i1', 'type' => 'mcp_tool_call', 'server' => 'orvya-review', 'tool' => 'read_file', 'status' => 'completed']]).$line(['type' => 'item.completed', 'item' => ['id' => 'i2', 'type' => 'agent_message', 'text' => 'Revisando.']]).$line(['type' => 'turn.completed', 'usage' => ['input_tokens' => 10, 'cached_input_tokens' => 4, 'output_tokens' => 2]]))->exitCode(0),
            Process::describe()->output($line(['type' => 'thread.started', 'thread_id' => 't-9']).$line(['type' => 'turn.completed', 'usage' => ['input_tokens' => 8, 'cached_input_tokens' => 0, 'output_tokens' => 1]]))->exitCode(0),
        ])]);
        $cli = new CodexCli(OpenAiIntegrationApiTest::auth(), null, 'codex');
        $cli->pollInterval = 1000;
        $events = [];
        $results = 0;
        $out = $cli->session('sistema', 'revise', 'gpt-6.2-astra', 'xhigh', ['orvya-review' => ['command' => '/usr/local/bin/php', 'args' => ['/var/www/html/artisan', 'orvya:review-mcp', 'r1'], 'env_vars' => ['DB_HOST', 'APP_KEY']]], 9000, function (array $e) use (&$events) {
            $events[] = $e['type'].(isset($e['item']['type']) ? ':'.$e['item']['type'] : '');
        }, fn () => null, function (array $turn) use (&$results) {
            return ++$results === 1 ? 'Continue a revisão.' : null;
        });
        $this->assertSame('t-9', $out['thread']);
        $this->assertSame(2, $results);
        $this->assertContains('item.completed:mcp_tool_call', $events);
        $this->assertSame('turn.completed', $out['result']['type']);
        Process::assertRan(function (PendingProcess $p) {
            $cmd = $p->command;
            if (in_array('resume', $cmd, true)) {
                return false;
            }
            foreach ([
                'mcp_servers.orvya-review.command="/usr/local/bin/php"',
                'mcp_servers.orvya-review.args=["/var/www/html/artisan","orvya:review-mcp","r1"]',
                'mcp_servers.orvya-review.env_vars=["DB_HOST","APP_KEY"]',
                'mcp_servers.orvya-review.required=true',
                'mcp_servers.orvya-review.tool_timeout_sec=9000',
                'mcp_servers.orvya-review.default_tools_approval_mode="approve"',
                'model_reasoning_effort="xhigh"',
                'features.shell_tool=false',
            ] as $expected) {
                $this->assertContains($expected, $cmd);
            }
            $this->assertNotContains('--ephemeral', $cmd, 'a sessão fica guardada para continuar');
            $this->assertSame('-', end($cmd));

            return true;
        });
        // O pedido para continuar vai na mesma conversa.
        Process::assertRan(fn (PendingProcess $p) => array_slice($p->command, -3) === ['resume', 't-9', '-']);
    }

    public function test_servidor_mcp_que_nao_sobe_vira_falha_do_turno_e_erros_sem_segredos(): void
    {
        $this->catalog();
        Process::fake(['*' => Process::describe()->output(json_encode(['type' => 'error', 'message' => 'MCP client for `orvya-review` failed to start: connection closed'])."\n")->exitCode(1)]);
        $cli = new CodexCli(OpenAiIntegrationApiTest::auth(), null, 'codex');
        $cli->pollInterval = 1000;
        $out = $cli->session('s', 'p', 'gpt-6.2-sol', 'high', ['orvya-review' => ['command' => 'php', 'args' => []]], 600, fn () => null, fn () => null, fn () => null);
        $this->assertSame('turn.failed', $out['result']['type']);
        $this->assertStringStartsWith('O servidor de ferramentas da revisão (MCP) não iniciou no Codex CLI', $cli->explain($out['result']));

        $this->assertSame(CodexCli::EXPIRED, $cli->explain(['type' => 'turn.failed', 'error' => ['message' => '401 Unauthorized: Your refresh token has expired']]));
        $this->assertSame(CodexCli::USAGE_LIMIT, $cli->explain(['type' => 'turn.failed', 'error' => ['message' => "You've hit your usage limit. Try again later."]]));
        $this->assertStringContainsString('não está disponível no Codex', $cli->explain(['type' => 'turn.failed', 'error' => ['message' => "The 'gpt-9' model is not supported when using Codex with a ChatGPT account."]]));
        $generic = $cli->explain(['type' => 'error', 'message' => 'falhou com access-token-secreto-123456 no meio']);
        $this->assertStringNotContainsString('access-token-secreto-123456', $generic, 'os tokens nunca aparecem');
        $this->assertSame(['input' => 400, 'output' => 7, 'cacheRead' => 600, 'cacheWrite' => 0], CodexCli::usage(['input_tokens' => 1000, 'cached_input_tokens' => 600, 'output_tokens' => 7]));
        $this->assertSame('"a \\"b\\""', CodexCli::toml('a "b"'));
        $this->assertSame('["x","y"]', CodexCli::toml(['x', 'y']));
    }

    public function test_catalogo_do_proprio_codex_sem_modo_de_codigo_terminal_nem_busca(): void
    {
        // Como o `codex debug models` da versão 0.171.0 descreve os GPT-6 (só os campos que mudam).
        $bundled = json_encode(['models' => [[
            'slug' => 'gpt-6.2-sol', 'display_name' => 'GPT-6.2-Sol', 'tool_mode' => 'code_mode_only', 'shell_type' => 'unified_exec', 'apply_patch_tool_type' => 'freeform',
            'supports_search_tool' => true, 'experimental_supported_tools' => ['send_message_to_user_async', 'clock'], 'node_repl_disabled' => false,
            'multi_agent_version' => 'v2', 'multi_agent_reasoning_effort' => 'xhigh', 'context_window' => 500000,
        ]]]);
        Process::fake(function (PendingProcess $p) use ($bundled) {
            return in_array('debug', $p->command, true)
                ? Process::result((string) $bundled)
                : Process::result(json_encode(['type' => 'item.completed', 'item' => ['id' => 'i1', 'type' => 'agent_message', 'text' => 'ok']])."\n".json_encode(['type' => 'turn.completed', 'usage' => []]));
        });
        @unlink(CodexCli::home().'/'.CodexCli::CATALOG_FILE);
        $this->assertSame('ok', (new CodexCli(OpenAiIntegrationApiTest::auth(), null, 'codex'))->run('s', 'p', 'gpt-6.2-sol', 'low'));
        Process::assertRan(fn (PendingProcess $p) => array_slice($p->command, 0, 3) === ['codex', 'debug', 'models']);
        $model = json_decode((string) file_get_contents(CodexCli::home().'/'.CodexCli::CATALOG_FILE), true)['models'][0];
        $this->assertSame(['disabled', null, false, [], true, 500000], [$model['shell_type'], $model['apply_patch_tool_type'], $model['supports_search_tool'], $model['experimental_supported_tools'], $model['node_repl_disabled'], $model['context_window']]);
        foreach (['tool_mode', 'multi_agent_version', 'multi_agent_reasoning_effort'] as $gone) {
            $this->assertArrayNotHasKey($gone, $model, "sem {$gone}: as ferramentas chegam diretas, sem subagentes");
        }
        $this->expectExceptionMessage('catálogo de modelos do Codex CLI');
        CodexCli::isolatedCatalog('{"models":[]}');
    }

    public function test_variaveis_repassadas_ao_servidor_mcp_sem_as_chaves_de_ia(): void
    {
        putenv('OPENAI_API_KEY=sk-proj-nao-pode-ir');
        $names = CodexCli::forwardedEnv();
        $this->assertNotContains('OPENAI_API_KEY', $names);
        $this->assertNotContains('GITHUB_TOKEN', $names);
        $this->assertContains('PATH', $names);
    }
}
