<?php

namespace App\Modules\Reviews\Ai;

use App\Modules\Reviews\Review\ReviewMcpServer;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use RuntimeException;

/**
 * Codex CLI (`codex`) no executor de revisões, com a assinatura do ChatGPT do operador.
 *
 * - {@see login()}: `codex login --device-auth` numa pasta própria e temporária; o endereço e o código aparecem no
 *   painel e o auth.json resultante vai cifrado para o painel ({@see OpenAiService::saveCodexAuth()}).
 * - {@see run()}: um pedido curto (o teste da conexão).
 * - {@see session()}: a revisão, só com as ferramentas do servidor MCP da revisão ({@see ReviewMcpServer}).
 *
 * Cada execução é isolada como a do Claude Code: CODEX_HOME próprio (configuração fixa e o auth.json da conexão),
 * pasta de trabalho vazia, instruções próprias no lugar das do Codex (model_instructions_file), sandbox somente
 * leitura, sem aprovações, sem busca na web e sem as ferramentas internas ({@see DISABLED_FEATURES}). O catálogo de
 * modelos vem do próprio Codex, ajustado ({@see isolatedCatalog()}): os GPT-6 usam o "code mode" (só uma ferramenta de
 * código, que precisa de outro executável), terminal, apply_patch e busca de ferramentas; sem isso, o modelo recebe
 * só as ferramentas dos servidores MCP. Conferido com o Codex 0.171.0 contra um servidor falso: as ferramentas da
 * revisão chegam no namespace mcp__orvya_review (read_file, finish…), além da listagem de recursos MCP, aprovadas pelo
 * próprio servidor (default_tools_approval_mode = "approve"), e o servidor MCP recebe só as variáveis de env_vars
 * (mais HOME e PATH). Os tokens que o Codex renova durante a execução voltam para o painel ao fim ($onAuthChanged).
 */
class CodexCli
{
    public const NOT_INSTALLED = 'O Codex CLI não está instalado no executor de revisões. Reconstrua o serviço reviewer (docker compose --profile review build reviewer) ou informe o caminho em CODEX_BIN.';

    public const NOT_CONNECTED = 'O ChatGPT não está conectado. Conecte a assinatura em Integrações › OpenAI (aba Assinatura do ChatGPT).';

    public const EXPIRED = 'A conexão com o ChatGPT expirou ou foi revogada. Conecte de novo em Integrações › OpenAI (aba Assinatura do ChatGPT).';

    public const USAGE_LIMIT = 'Limite de uso da assinatura do ChatGPT atingido. Aguarde a renovação do limite ou use a chave de API da OpenAI.';

    public const LOGIN_CANCELED = 'Conexão com o ChatGPT cancelada.';

    /** Validade do código de dispositivo (fixa no Codex CLI). */
    public const LOGIN_MINUTES = 15;

    /** Configuração fixa do CODEX_HOME; o que muda a cada execução vai por -c. */
    public const CONFIG = <<<'TOML'
        # Gerado pelo Orvya: configuração própria do Codex CLI no executor de revisões (não edite).
        cli_auth_credentials_store = "file"
        check_for_update_on_startup = false

        [history]
        persistence = "none"

        TOML;

    /**
     * Recursos do Codex desligados em toda execução (os que oferecem ferramenta ao modelo ou rodam algo por conta
     * própria, conferidos em `codex features list` da versão 0.171.0): terminal, código, imagem, apps e plugins,
     * navegador e computador, subagentes, memórias, metas, ganchos e dependências do espaço de trabalho.
     */
    public const DISABLED_FEATURES = [
        'shell_tool', 'shell_snapshot', 'unified_exec', 'unified_exec_tty', 'code_mode', 'code_mode_host', 'view_image', 'image_generation',
        'apps', 'plugins', 'remote_plugin', 'tool_suggest', 'skill_mcp_dependency_install', 'browser_use', 'browser_use_external',
        'computer_use', 'in_app_browser', 'in_app_local_automation', 'multi_agent', 'memories', 'goals', 'sleep_tool', 'hooks',
        'workspace_dependencies',
    ];

    /** Catálogo de modelos ajustado (model_catalog_json), refeito uma vez por dia a partir do `codex debug models`. */
    public const CATALOG_FILE = 'orvya-models.json';

    /** Teto da saída de cada ferramenta que volta ao modelo (tokens; o padrão do Codex corta em 10 mil). */
    public const TOOL_OUTPUT_TOKENS = 50000;

    /** Variáveis que nunca vão para o Codex (ele usaria a chave de API no lugar da assinatura, ou são segredos). */
    public const UNSET_ENV = ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'GITHUB_TOKEN'];

    /** Intervalo entre as checagens quando não chega saída nova (microssegundos). */
    public int $pollInterval = 500_000;

    /** @param  (callable(string): void)|null  $onAuthChanged */
    public function __construct(protected ?string $auth = null, protected $onAuthChanged = null, protected ?string $binary = null) {}

    /** Versão instalada (`codex --version`, ex.: "codex-cli 0.171.0") ou null quando não há Codex no executor. */
    public static function version(?string $binary = null): ?string
    {
        try {
            $result = Process::timeout(20)->env(['NO_COLOR' => '1', 'RUST_LOG' => 'error'])->run([$binary ?: (string) config('reviews.codex_bin', 'codex'), '--version']);
        } catch (\Throwable) {
            return null;
        }
        $out = trim($result->output());

        return $result->successful() && $out !== '' ? mb_strimwidth($out, 0, 80) : null;
    }

    /** Pasta do Codex no executor (CODEX_HOME): configuração fixa, auth.json e as sessões das revisões. */
    public static function home(): string
    {
        $dir = storage_path('app/codex/home');
        File::ensureDirectoryExists($dir, 0700);

        return $dir;
    }

    /** Apaga o auth.json do executor (a conexão foi removida do painel). */
    public static function forget(): void
    {
        $file = storage_path('app/codex/home/auth.json');
        if (is_file($file)) {
            @unlink($file);
        }
    }

    // ------------------------------------------------------------------ login por código de dispositivo

    /**
     * `codex login --device-auth` numa pasta temporária (a conexão em uso só muda quando o login dá certo). $onPrompt
     * recebe o endereço e o código assim que o CLI os mostra; $cancelled é consultado a cada volta. Devolve o auth.json.
     *
     * @param  callable(string, string): void  $onPrompt
     * @param  callable(): bool  $cancelled
     */
    public function login(callable $onPrompt, callable $cancelled, int $timeout = (self::LOGIN_MINUTES + 1) * 60): string
    {
        $home = storage_path('app/codex/login-'.bin2hex(random_bytes(6)));
        File::ensureDirectoryExists($home, 0700);
        File::put($home.'/config.toml', self::CONFIG);
        try {
            $process = Process::path($this->workDir())->forever()->env($this->environment($home))->start([$this->binary(), 'login', '--device-auth']);
            $shown = false;
            $started = time();
            while ($process->running()) {
                if (! $shown && ($prompt = self::devicePrompt($process->output()."\n".$process->errorOutput()))) {
                    $onPrompt($prompt['url'], $prompt['code']);
                    $shown = true;
                }
                if ($cancelled()) {
                    $process->stop(5);
                    throw new RuntimeException(self::LOGIN_CANCELED);
                }
                if (time() - $started > $timeout) {
                    $process->stop(5);
                    throw new RuntimeException('O código de dispositivo expirou ('.self::LOGIN_MINUTES.' minutos) sem a confirmação no ChatGPT. Comece a conexão de novo.');
                }
                usleep($this->pollInterval);
            }
            $result = $process->wait();
            if (! $shown && ($prompt = self::devicePrompt($result->output()."\n".$result->errorOutput()))) {
                $onPrompt($prompt['url'], $prompt['code']);
            }
            if ($this->notInstalled($result->exitCode(), $result->output().$result->errorOutput())) {
                throw new RuntimeException(self::NOT_INSTALLED);
            }
            if (! $result->successful()) {
                throw new RuntimeException(self::loginError($result->output()."\n".$result->errorOutput()));
            }
            $auth = @file_get_contents($home.'/auth.json');
            if (! is_string($auth) || ! OpenAiService::validAuth($auth)) {
                throw new RuntimeException('O Codex CLI terminou o login sem gravar a conexão com o ChatGPT. Tente de novo.');
            }

            return $auth;
        } finally {
            File::deleteDirectory($home);
        }
    }

    /**
     * Endereço e código mostrados por `codex login --device-auth` (sem as cores do terminal).
     *
     * @return array{url: string, code: string}|null
     */
    public static function devicePrompt(string $output): ?array
    {
        $text = self::plain($output);
        if (! preg_match('~https://[^\s\'"<>]*/device[^\s\'"<>]*~i', $text, $url) && ! preg_match('~https://[^\s\'"<>]+~i', $text, $url)) {
            return null;
        }
        if (! preg_match('/one-time code[^\n]*\n\s*([A-Z0-9]{4,}(?:-[A-Z0-9]{3,})+)\s*$/mi', $text, $code)
            && ! preg_match('/^\s*([A-Z0-9]{4,}(?:-[A-Z0-9]{3,})+)\s*$/m', $text, $code)) {
            return null;
        }

        return ['url' => rtrim($url[0], '.,;)'), 'code' => strtoupper($code[1])];
    }

    /** Motivo legível de um login que falhou. */
    public static function loginError(string $output): string
    {
        $text = trim(self::plain($output));
        $detail = preg_match('/Error logging in:\s*(.+)/i', $text, $m) ? trim($m[1]) : mb_strimwidth($text, 0, 300, '…');
        if (preg_match('/timed out/i', $detail)) {
            return 'O código de dispositivo expirou ('.self::LOGIN_MINUTES.' minutos) sem a confirmação no ChatGPT. Comece a conexão de novo.';
        }
        if (preg_match('/device|usercode|status 40[0-4]/i', $detail)) {
            return 'A OpenAI recusou o login por código de dispositivo. Ative o login por código de dispositivo nas configurações de segurança do ChatGPT (ou peça ao administrador do workspace) e tente de novo. Detalhe: '.mb_strimwidth($detail, 0, 200, '…');
        }

        return 'Não foi possível conectar o ChatGPT: '.mb_strimwidth($detail !== '' ? $detail : 'o Codex CLI terminou sem detalhes.', 0, 300, '…');
    }

    // ------------------------------------------------------------------ execução

    /** Pedido curto (o teste da conexão); devolve o texto da resposta. */
    public function run(string $system, string $prompt, string $model, string $effort, int $timeout = 300): string
    {
        $this->prepare();
        $catalog = $this->catalogFile();
        $instructions = $this->instructionsFile($system);
        try {
            $result = Process::path($this->workDir())->timeout($timeout)->env($this->environment(self::home()))->input($prompt)
                ->run([...$this->execArgs($model, $effort, $instructions, [], 600, $catalog), '--ephemeral', '-']);
            $events = self::events($result->output());
            if ($this->notInstalled($result->exitCode(), $result->output().$result->errorOutput()) && ! $events) {
                throw new RuntimeException(self::NOT_INSTALLED);
            }
            $failed = collect($events)->first(fn ($e) => in_array($e['type'] ?? null, ['turn.failed', 'error'], true));
            $text = '';
            foreach ($events as $e) {
                if (($e['type'] ?? null) === 'item.completed' && ($e['item']['type'] ?? null) === 'agent_message') {
                    $text = trim((string) ($e['item']['text'] ?? ''));
                }
            }
            if ($failed && ! collect($events)->contains(fn ($e) => ($e['type'] ?? null) === 'turn.completed')) {
                throw new RuntimeException($this->explain($failed, $result->errorOutput()));
            }
            if (! $result->successful() && $text === '') {
                throw new RuntimeException($this->explain(null, $result->errorOutput() ?: $result->output()));
            }
            if ($text === '') {
                throw new RuntimeException('O modelo não devolveu texto pelo Codex CLI. Tente novamente.');
            }

            return $text;
        } finally {
            @unlink($instructions);
            $this->collectAuth();
        }
    }

    /**
     * Sessão longa (revisão) só com as ferramentas dos servidores MCP. Cada turno é um `codex exec` (o primeiro com o
     * pedido, os seguintes com `resume <thread>`), acompanhando o JSONL: cada evento vai para $onEvent; $tick roda a cada
     * volta e, se devolver um motivo, encerra o processo (cancelamento, prazo, limite de passos); no fim do turno
     * (turn.completed ou turn.failed) $onResult devolve a próxima mensagem (continuar) ou null (encerra).
     *
     * @param  array<string, array{command: string, args: list<string>, env_vars?: list<string>}>  $mcpServers
     * @param  callable(array<string, mixed>): void  $onEvent
     * @param  callable(): ?string  $tick
     * @param  callable(array<string, mixed>): ?string  $onResult
     * @return array{result: array<string, mixed>|null, stopped: ?string, exit: ?int, stderr: string, thread: ?string}
     */
    public function session(string $system, string $prompt, string $model, string $effort, array $mcpServers, int $toolTimeout, callable $onEvent, callable $tick, callable $onResult): array
    {
        $this->prepare();
        $catalog = $this->catalogFile();
        $instructions = $this->instructionsFile($system);
        $thread = null;
        $result = null;
        $stopped = null;
        $exit = null;
        $stderr = '';
        $message = $prompt;
        try {
            while ($message !== null) {
                $args = $this->execArgs($model, $effort, $instructions, $mcpServers, $toolTimeout, $catalog);
                [$turn, $stopped, $exit, $err] = $this->turn($thread ? [...$args, 'resume', $thread, '-'] : [...$args, '-'], $message, $onEvent, $tick, $thread);
                $stderr = mb_substr($stderr.$err, -20_000);
                if ($turn !== null) {
                    $result = $turn;
                }
                if ($stopped !== null) {
                    break;
                }
                if ($turn === null) {
                    if ($this->notInstalled($exit, $err)) {
                        throw new RuntimeException(self::NOT_INSTALLED);
                    }
                    throw new RuntimeException('Falha ao rodar o Codex CLI: '.$this->short($err !== '' ? $err : 'o processo terminou sem resultado (código '.$exit.').'));
                }
                $message = $onResult($turn);
                // Sem a conversa do primeiro turno não há como continuar nela: a revisão abre outra sessão.
                if ($message !== null && $thread === null) {
                    break;
                }
            }
        } finally {
            @unlink($instructions);
            $this->collectAuth();
        }

        return ['result' => $result, 'stopped' => $stopped, 'exit' => $exit, 'stderr' => $stderr, 'thread' => $thread];
    }

    /**
     * Um turno: o processo do Codex até terminar (ou até $tick pedir para parar).
     *
     * @param  list<string>  $cmd
     * @return array{0: array<string, mixed>|null, 1: ?string, 2: ?int, 3: string}
     */
    protected function turn(array $cmd, string $input, callable $onEvent, callable $tick, ?string &$thread): array
    {
        $buffer = '';
        $stderr = '';
        $final = null;
        $lastError = null;
        $process = Process::path($this->workDir())->forever()->env($this->environment(self::home()))->input($input)
            ->start($cmd, function (string $type, string $chunk) use (&$buffer, &$stderr) {
                if ($type === 'err') {
                    $stderr = mb_substr($stderr.$chunk, -20_000);
                } else {
                    $buffer .= $chunk;
                }
            });
        $drain = function () use (&$buffer, &$final, &$thread, &$lastError, $onEvent): bool {
            $any = false;
            while (($pos = strpos($buffer, "\n")) !== false) {
                $event = json_decode(substr($buffer, 0, $pos), true);
                $buffer = substr($buffer, $pos + 1);
                if (! is_array($event)) {
                    continue;
                }
                $any = true;
                $type = $event['type'] ?? null;
                if ($type === 'thread.started' && is_string($event['thread_id'] ?? null) && $event['thread_id'] !== '') {
                    $thread = $event['thread_id'];
                }
                if ($type === 'turn.completed' || $type === 'turn.failed') {
                    $final = $event;
                } elseif ($type === 'error') {
                    $lastError = (string) ($event['message'] ?? '');
                }
                $onEvent($event);
            }

            return $any;
        };
        $stopped = null;
        while ($process->running()) {
            $fresh = $drain();
            if (($stopped = $tick()) !== null) {
                $process->stop(10);
                break;
            }
            if (! $fresh) {
                usleep($this->pollInterval);
            }
        }
        $exit = $stopped === null ? $process->wait()->exitCode() : null;
        $buffer .= "\n";
        $drain();
        // O Codex saiu com um erro antes de começar o turno (servidor MCP que não subiu, conexão recusada): vira a falha
        // do turno, com a mensagem dele.
        if ($final === null && $stopped === null && $lastError !== null && $lastError !== '') {
            $final = ['type' => 'turn.failed', 'error' => ['message' => $lastError]];
        }

        return [$final, $stopped, $exit, $stderr];
    }

    /**
     * Argumentos comuns do `codex exec`: modelo, força, instruções, isolamento e os servidores MCP.
     *
     * @param  array<string, array{command: string, args: list<string>, env_vars?: list<string>}>  $mcpServers
     * @return list<string>
     */
    public function execArgs(string $model, string $effort, string $instructionsFile, array $mcpServers = [], int $toolTimeout = 600, ?string $catalog = null): array
    {
        $config = array_filter([
            'model_catalog_json' => $catalog,
            'model_reasoning_effort' => $effort,
            'model_instructions_file' => $instructionsFile,
            'approval_policy' => 'never',
            'web_search' => 'disabled',
            'shell_environment_policy.inherit' => 'none',
            'agents.enabled' => false,
            'tools.experimental_request_user_input.enabled' => false,
            'tool_output_token_limit' => self::TOOL_OUTPUT_TOKENS,
        ], static fn ($v) => $v !== null);
        foreach (self::DISABLED_FEATURES as $feature) {
            $config["features.{$feature}"] = false;
        }
        foreach ($mcpServers as $name => $server) {
            $key = "mcp_servers.{$name}";
            $config["{$key}.command"] = $server['command'];
            $config["{$key}.args"] = array_values($server['args']);
            $config["{$key}.env_vars"] = array_values($server['env_vars'] ?? []);
            $config["{$key}.required"] = true;
            $config["{$key}.startup_timeout_sec"] = 60;
            $config["{$key}.tool_timeout_sec"] = max(60, $toolTimeout);
            $config["{$key}.default_tools_approval_mode"] = 'approve';
        }
        $args = [$this->binary(), 'exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only', '-C', $this->workDir(), '-m', $model];
        foreach ($config as $k => $v) {
            array_push($args, '-c', $k.'='.self::toml($v));
        }

        return $args;
    }

    /**
     * O catálogo de modelos do próprio Codex (`codex debug models`) com as ferramentas diretas e sem as internas: sem o
     * modo de código (tool_mode), sem terminal (shell_type "disabled"), sem apply_patch, sem a busca de ferramentas (que
     * esconderia as do servidor MCP), sem as ferramentas experimentais (relógio, pesquisa, mensagens) nem subagentes.
     */
    public static function isolatedCatalog(string $json): string
    {
        $data = json_decode($json, true);
        if (! is_array($data) || ! is_array($data['models'] ?? null) || $data['models'] === []) {
            throw new RuntimeException('Não foi possível ler o catálogo de modelos do Codex CLI (codex debug models).');
        }
        foreach ($data['models'] as $i => $m) {
            if (! is_array($m)) {
                continue;
            }
            unset($m['tool_mode'], $m['multi_agent_version'], $m['multi_agent_reasoning_effort']);
            $data['models'][$i] = ['shell_type' => 'disabled', 'apply_patch_tool_type' => null, 'supports_search_tool' => false, 'experimental_supported_tools' => [], 'node_repl_disabled' => true] + $m;
        }

        return (string) json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    }

    /** O catálogo ajustado no CODEX_HOME, refeito quando falta ou passa de um dia. */
    protected function catalogFile(): string
    {
        $file = self::home().'/'.self::CATALOG_FILE;
        if (is_file($file) && filemtime($file) > time() - 86400) {
            return $file;
        }
        $result = Process::path($this->workDir())->timeout(60)->env($this->environment(self::home()))->run([$this->binary(), 'debug', 'models']);
        if ($this->notInstalled($result->exitCode(), $result->output().$result->errorOutput())) {
            throw new RuntimeException(self::NOT_INSTALLED);
        }
        if (! $result->successful()) {
            throw new RuntimeException('Não foi possível ler o catálogo de modelos do Codex CLI: '.$this->short($result->errorOutput() ?: $result->output()));
        }
        File::put($file, self::isolatedCatalog($result->output()));
        @chmod($file, 0600);

        return $file;
    }

    /** Valor TOML de um -c (texto entre aspas, booleano, número ou lista de textos). */
    public static function toml(mixed $value): string
    {
        return match (true) {
            is_bool($value) => $value ? 'true' : 'false',
            is_int($value) => (string) $value,
            default => (string) json_encode($value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
        };
    }

    /**
     * Linhas JSON da saída do `codex exec --json`.
     *
     * @return list<array<string, mixed>>
     */
    public static function events(string $output): array
    {
        $out = [];
        foreach (explode("\n", $output) as $line) {
            $event = json_decode(trim($line), true);
            if (is_array($event) && isset($event['type'])) {
                $out[] = $event;
            }
        }

        return $out;
    }

    /**
     * Uso de tokens de um turn.completed (a entrada sem o que veio do cache).
     *
     * @param  array<string, mixed>  $u
     * @return array{input: int, output: int, cacheRead: int, cacheWrite: int}
     */
    public static function usage(array $u): array
    {
        $cached = (int) ($u['cached_input_tokens'] ?? 0);

        return ['input' => max(0, (int) ($u['input_tokens'] ?? 0) - $cached), 'output' => (int) ($u['output_tokens'] ?? 0), 'cacheRead' => $cached, 'cacheWrite' => (int) ($u['cache_write_input_tokens'] ?? 0)];
    }

    /**
     * Motivo legível de um turno com erro (turn.failed ou error).
     *
     * @param  array<string, mixed>|null  $event
     */
    public function explain(?array $event, string $stderr = ''): string
    {
        $detail = trim((string) ($event['error']['message'] ?? $event['message'] ?? '')) ?: trim($stderr);
        if (preg_match('/401|unauthori[sz]ed|refresh[_ ]token|token (has )?(expired|revoked|invalid)|log ?in again|sign in again|not logged in|re-?authenticat/i', $detail)) {
            return self::EXPIRED;
        }
        if (preg_match('/usage limit|usage_limit|rate.?limit|too many requests|429|limite de uso/i', $detail)) {
            return self::USAGE_LIMIT;
        }
        if (preg_match('/model.{0,40}(not supported|not available|does not exist|unknown|not found)|unsupported model|invalid model/i', $detail)) {
            return 'O modelo escolhido não está disponível no Codex com esta assinatura do ChatGPT. Escolha outro modelo.';
        }
        if (preg_match('/reasoning.{0,40}effort|effort.{0,40}(not supported|invalid|unsupported)/i', $detail)) {
            return 'O modelo escolhido não aceita esta força de raciocínio no Codex. Escolha outro nível.';
        }
        if (preg_match('/mcp/i', $detail) && preg_match('/fail|error|start|initiali|timed? ?out/i', $detail)) {
            return 'O servidor de ferramentas da revisão (MCP) não iniciou no Codex CLI: '.$this->short($detail);
        }

        return 'O Codex CLI devolveu erro: '.$this->short($detail !== '' ? $detail : 'sem detalhes');
    }

    /** Variáveis do executor que o servidor MCP da revisão (o próprio Orvya) precisa receber pelo Codex. */
    public static function forwardedEnv(): array
    {
        $names = array_keys(getenv());

        return array_values(array_filter($names, static fn ($n) => is_string($n) && preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $n) && ! in_array($n, self::UNSET_ENV, true) && ! str_starts_with($n, 'CODEX_')));
    }

    protected function binary(): string
    {
        return $this->binary ?: (string) config('reviews.codex_bin', 'codex');
    }

    /** Pasta vazia de trabalho (sem AGENTS.md nem configurações de projeto), fora do repositório. */
    protected function workDir(): string
    {
        $dir = storage_path('app/codex/work');
        File::ensureDirectoryExists($dir, 0700);

        return $dir;
    }

    /** Instruções desta execução num arquivo próprio (model_instructions_file), apagado ao fim. */
    protected function instructionsFile(string $system): string
    {
        $dir = self::home().'/instructions';
        File::ensureDirectoryExists($dir, 0700);
        $file = $dir.'/'.bin2hex(random_bytes(8)).'.md';
        File::put($file, $system);
        @chmod($file, 0600);

        return $file;
    }

    /** @return array<string, string|false> */
    protected function environment(string $home): array
    {
        return ['CODEX_HOME' => $home, 'NO_COLOR' => '1', 'RUST_LOG' => 'error', 'TERM' => 'dumb'] + array_fill_keys(self::UNSET_ENV, false);
    }

    /**
     * Grava a configuração fixa e o auth.json da conexão no CODEX_HOME. Se o arquivo no executor tiver tokens renovados
     * depois dos guardados no painel (a última gravação falhou), ele vale e volta para o painel.
     */
    protected function prepare(): void
    {
        if (! $this->auth) {
            throw new RuntimeException(self::NOT_CONNECTED);
        }
        $home = self::home();
        File::put($home.'/config.toml', self::CONFIG);
        $file = $home.'/auth.json';
        $current = is_file($file) ? (string) @file_get_contents($file) : '';
        if ($current === $this->auth) {
            return;
        }
        $mine = OpenAiService::refreshedAt($this->auth);
        $theirs = $current !== '' && OpenAiService::validAuth($current) ? OpenAiService::refreshedAt($current) : null;
        $sameAccount = $current !== '' && (OpenAiService::accountFromAuth($current)['accountId'] ?? null) === (OpenAiService::accountFromAuth($this->auth)['accountId'] ?? null);
        if ($theirs && $mine && $sameAccount && $theirs->greaterThan($mine)) {
            $this->auth = $current;
            if ($this->onAuthChanged) {
                ($this->onAuthChanged)($current);
            }

            return;
        }
        File::put($file, $this->auth);
        @chmod($file, 0600);
    }

    /** Depois de rodar: o Codex pode ter renovado os tokens; a versão nova volta para o painel. */
    protected function collectAuth(): void
    {
        $file = self::home().'/auth.json';
        $current = is_file($file) ? (string) @file_get_contents($file) : '';
        if ($current !== '' && $current !== $this->auth && OpenAiService::validAuth($current)) {
            $this->auth = $current;
            if ($this->onAuthChanged) {
                ($this->onAuthChanged)($current);
            }
        }
    }

    protected function notInstalled(?int $exit, string $output): bool
    {
        return $exit === 127 || ($exit !== 0 && (bool) preg_match('/(codex|No such file).{0,40}not found|No such file or directory/i', $output));
    }

    /** Texto sem as sequências de cor do terminal. */
    protected static function plain(string $text): string
    {
        return (string) preg_replace('/\e\[[0-9;?]*[ -\/]*[@-~]/', '', $text);
    }

    protected function short(string $s): string
    {
        $s = trim(self::plain($s));
        // Nunca repassa os tokens da assinatura em mensagens de erro.
        $data = $this->auth ? json_decode($this->auth, true) : null;
        foreach (['access_token', 'refresh_token', 'id_token'] as $k) {
            $token = is_array($data) ? ($data['tokens'][$k] ?? null) : null;
            if (is_string($token) && strlen($token) > 8) {
                $s = str_replace($token, '••••', $s);
            }
        }

        return mb_strimwidth($s, 0, 400, '…');
    }
}
