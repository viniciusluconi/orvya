<?php

namespace App\Modules\Reviews\Ai;

use App\Modules\Reviews\Review\ReviewMcpServer;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use RuntimeException;
use Symfony\Component\Process\InputStream;

/**
 * Chamadas ao Claude pelo Claude Code (`claude -p`) no executor de revisões, autenticado com o token da assinatura do
 * operador (`claude setup-token`). Cada chamada é isolada: sem ferramentas internas (nem terminal, nem leitura de
 * arquivos), sem CLAUDE.md, hooks nem histórico de sessão, numa pasta vazia e com configuração própria.
 * {@see session()} é a variante longa da revisão: só com as ferramentas do servidor MCP da revisão
 * ({@see ReviewMcpServer}), acompanhando o stream-json e com a entrada aberta para
 * continuar a mesma conversa quando a IA para antes da hora.
 */
class ClaudeCodeCli
{
    public const NOT_INSTALLED = 'O Claude Code não está instalado no executor de revisões. Reconstrua o serviço reviewer (docker compose --profile review build reviewer) ou informe o caminho em CLAUDE_CODE_BIN.';

    /** Intervalo entre as checagens da sessão longa quando não chega saída nova (microssegundos). */
    public int $pollInterval = 500_000;

    public function __construct(protected string $token, protected ?string $binary = null) {}

    /** Versão instalada (`claude --version`) ou null quando não há Claude Code no executor. */
    public static function version(?string $binary = null): ?string
    {
        try {
            $result = Process::timeout(20)->env(['DISABLE_AUTOUPDATER' => '1'])->run([$binary ?: (string) config('reviews.claude_bin', 'claude'), '--version']);
        } catch (\Throwable) {
            return null;
        }
        $out = trim($result->output());

        return $result->successful() && $out !== '' ? mb_strimwidth($out, 0, 80) : null;
    }

    /**
     * Um pedido simples; devolve o texto (ou o JSON do schema, já codificado).
     *
     * @param  array<string, mixed>|null  $schema
     */
    public function run(string $system, string $prompt, string $model, string $effort, ?array $schema = null, int $timeout = 600): string
    {
        $cmd = [
            $this->binary(),
            '-p',
            '--output-format', 'json',
            '--model', $model,
            '--effort', $effort,
            '--system-prompt', $system,
            '--tools', '',
            '--strict-mcp-config',
            '--safe-mode',
            '--no-session-persistence',
            '--permission-mode', 'dontAsk',
            '--max-turns', '4',
        ];
        if ($schema) {
            array_push($cmd, '--json-schema', (string) json_encode($schema, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        }

        // O prompt vai pela entrada padrão: diffs grandes passariam do limite de tamanho de um argumento.
        $result = Process::path($this->workDir())->timeout($timeout)->env($this->environment())->input($prompt)->run($cmd);
        $out = json_decode(trim($result->output()), true);

        if ($this->notInstalled($result->exitCode(), is_array($out), $result->errorOutput())) {
            throw new RuntimeException(self::NOT_INSTALLED);
        }
        if (! is_array($out)) {
            throw new RuntimeException('Falha ao rodar o Claude Code: '.$this->short($result->errorOutput() ?: $result->output()));
        }
        if (! $result->successful() || ($out['is_error'] ?? false) || str_starts_with((string) ($out['subtype'] ?? 'success'), 'error')) {
            throw new RuntimeException($this->errorMessage($out, $result->errorOutput()));
        }
        if ($schema) {
            $data = $out['structured_output'] ?? $this->decodeJson((string) ($out['result'] ?? ''));
            if (! is_array($data)) {
                throw new RuntimeException('O modelo devolveu uma resposta em formato inesperado. Tente novamente.');
            }

            return (string) json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        }
        $text = trim((string) ($out['result'] ?? ''));
        if ($text === '') {
            throw new RuntimeException('O modelo não devolveu texto. Tente novamente.');
        }

        return $text;
    }

    /**
     * Sessão longa só com as ferramentas de um servidor MCP próprio (revisão). Sem --safe-mode, que também desligaria
     * os servidores do --mcp-config: o isolamento vem do --strict-mcp-config, de --tools "" (nenhuma ferramenta
     * interna), do --allowedTools com as ferramentas MCP, da configuração própria e do CLAUDE.md desligado.
     *
     * A conversa vai por --input-format stream-json com a entrada aberta: ao fim de cada resposta (evento "result")
     * $onResult devolve a próxima mensagem (continuar) ou null (fecha a entrada e o CLI encerra). Cada evento vai para
     * $onEvent; $tick roda a cada volta e, se devolver um motivo, encerra o processo (cancelamento, prazo).
     *
     * @param  array<string, array<string, mixed>>  $mcpServers
     * @param  list<string>  $allowedTools
     * @param  callable(array<string, mixed>): void  $onEvent
     * @param  callable(): ?string  $tick
     * @param  callable(array<string, mixed>): ?string  $onResult
     * @return array{result: array<string, mixed>|null, stopped: ?string, exit: ?int, stderr: string}
     */
    public function session(string $system, string $prompt, string $model, string $effort, array $mcpServers, array $allowedTools, int $maxTurns, int $toolTimeout, callable $onEvent, callable $tick, callable $onResult): array
    {
        $cmd = [
            $this->binary(),
            '-p',
            '--input-format', 'stream-json',
            '--output-format', 'stream-json',
            '--verbose',
            '--model', $model,
            '--effort', $effort,
            '--system-prompt', $system,
            '--tools', '',
            '--mcp-config', (string) json_encode(['mcpServers' => $mcpServers], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            '--strict-mcp-config',
            '--allowedTools', implode(',', $allowedTools),
            '--no-session-persistence',
            '--permission-mode', 'dontAsk',
            '--max-turns', (string) $maxTurns,
        ];

        $buffer = '';
        $stderr = '';
        $input = new InputStream;
        $input->write($this->userMessage($prompt));
        $process = Process::path($this->workDir())
            ->forever()
            ->env($this->environment() + [
                // O finish roda todas as verificações (testes, build): leva bem mais que o padrão.
                'MCP_TOOL_TIMEOUT' => (string) ($toolTimeout * 1000),
                'MCP_TIMEOUT' => '60000',
                'MAX_MCP_OUTPUT_TOKENS' => '50000',
            ])
            ->input($input)
            ->start($cmd, function (string $type, string $chunk) use (&$buffer, &$stderr) {
                if ($type === 'err') {
                    $stderr = mb_substr($stderr.$chunk, -20_000);
                } else {
                    $buffer .= $chunk;
                }
            });

        $result = null;
        $drain = function (bool $live) use (&$buffer, &$result, $onEvent, $onResult, $input): bool {
            $any = false;
            while (($pos = strpos($buffer, "\n")) !== false) {
                $event = json_decode(substr($buffer, 0, $pos), true);
                $buffer = substr($buffer, $pos + 1);
                if (! is_array($event)) {
                    continue;
                }
                $any = true;
                $onEvent($event);
                if (($event['type'] ?? null) === 'result') {
                    $result = $event;
                    if ($live && ! $input->isClosed()) {
                        $next = $onResult($event);
                        $next === null ? $input->close() : $input->write($this->userMessage($next));
                    }
                }
            }

            return $any;
        };

        $stopped = null;
        while ($process->running()) {
            $fresh = $drain(true);
            if (($stopped = $tick()) !== null) {
                $process->stop(10);
                break;
            }
            if (! $fresh) {
                usleep($this->pollInterval);
            }
        }
        if (! $input->isClosed()) {
            $input->close();
        }
        $exit = $stopped === null ? $process->wait()->exitCode() : null;
        $buffer .= "\n";
        $drain(false);

        if ($stopped === null && $result === null) {
            if ($this->notInstalled($exit, false, $stderr)) {
                throw new RuntimeException(self::NOT_INSTALLED);
            }
            throw new RuntimeException('Falha ao rodar o Claude Code: '.$this->short($stderr ?: 'o processo terminou sem resultado (código '.$exit.').'));
        }

        return ['result' => $result, 'stopped' => $stopped, 'exit' => $exit, 'stderr' => $stderr];
    }

    /**
     * Motivo legível de um resultado com erro do CLI.
     *
     * @param  array<string, mixed>  $out
     */
    public function explain(array $out, string $stderr = ''): string
    {
        return $this->errorMessage($out, $stderr);
    }

    protected function userMessage(string $text): string
    {
        return json_encode(['type' => 'user', 'message' => ['role' => 'user', 'content' => $text]], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE)."\n";
    }

    protected function binary(): string
    {
        return $this->binary ?: (string) config('reviews.claude_bin', 'claude');
    }

    /** Pasta vazia de trabalho (sem CLAUDE.md nem configurações de projeto), fora do repositório. */
    protected function workDir(): string
    {
        $dir = storage_path('app/claude-code/work');
        File::ensureDirectoryExists($dir, 0700);

        return $dir;
    }

    /** @return array<string, string|false> */
    protected function environment(): array
    {
        return [
            'CLAUDE_CODE_OAUTH_TOKEN' => $this->token,
            'CLAUDE_CONFIG_DIR' => storage_path('app/claude-code/config'),
            // Estas variáveis teriam prioridade sobre o token da assinatura ou sobre --model/--effort.
            'ANTHROPIC_API_KEY' => false,
            'ANTHROPIC_AUTH_TOKEN' => false,
            'ANTHROPIC_BASE_URL' => false,
            'ANTHROPIC_MODEL' => false,
            'CLAUDE_CODE_EFFORT_LEVEL' => false,
            'GITHUB_TOKEN' => false,
            'CLAUDE_CODE_DISABLE_CLAUDE_MDS' => '1',
            'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC' => '1',
            'DISABLE_AUTOUPDATER' => '1',
        ];
    }

    protected function notInstalled(?int $exit, bool $parsed, string $stderr): bool
    {
        return $exit === 127 || (! $parsed && (str_contains($stderr, 'not found') || str_contains($stderr, 'No such file')));
    }

    /** @param  array<string, mixed>  $out */
    protected function errorMessage(array $out, string $stderr): string
    {
        $detail = (string) ($out['result'] ?? '') ?: implode(' ', array_map('strval', (array) ($out['errors'] ?? []))) ?: $stderr;
        if (preg_match('/401|unauthori[sz]ed|invalid.*(token|credential|api key)|oauth|expired|log ?in/i', $detail)) {
            return 'O token do Claude Code foi recusado (inválido ou expirado). Gere outro com claude setup-token e atualize em Integrações › Anthropic.';
        }
        if (preg_match('/rate.?limit|usage limit|429/i', $detail)) {
            return 'Limite de uso da assinatura Claude atingido. Aguarde a renovação do limite ou use o modo API.';
        }
        if (in_array($out['subtype'] ?? null, ['error_max_turns', 'error_max_structured_output_retries'], true)) {
            return 'O modelo não concluiu a resposta no formato esperado. Tente novamente.';
        }

        return 'O Claude Code devolveu erro: '.$this->short($detail ?: 'sem detalhes');
    }

    /** @return array<string, mixed>|null */
    protected function decodeJson(string $text): ?array
    {
        $text = trim(preg_replace('/^```(?:json)?\s*|\s*```$/', '', trim($text)) ?? '');
        $data = json_decode($text, true);

        return is_array($data) ? $data : null;
    }

    protected function short(string $s): string
    {
        // Nunca repassa o token em mensagens de erro.
        return mb_strimwidth(trim(str_replace($this->token, '••••', $s)), 0, 400, '…');
    }
}
