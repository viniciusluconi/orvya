<?php

namespace App\Modules\Captain\Office;

use App\Modules\Captain\CaptainSettings;
use App\Modules\Captain\Tools\ToolApprovalRequired;
use Throwable;

/**
 * {@see OfficeLlm} pela assinatura do Claude: o Claude Code CLI (`claude -p`) com o token de `claude setup-token`
 * (`CLAUDE_CODE_OAUTH_TOKEN`). Para o escritório escolhido (ou todos os escritórios) em Super Admin › Assistente ›
 * Configurações ({@see CaptainSettings::usesSubscription()}); os demais seguem na chave de API.
 *
 * O CLI roda sem as ferramentas próprias dele (sem Bash, arquivos ou configurações da máquina), num HOME temporário, e
 * as ferramentas do Orvya chegam como um servidor MCP "sdk" pelo protocolo de controle do stream-json: o CLI pede
 * `tools/list` e `tools/call` por stdout, e este processo responde por stdin executando `$execute` sob o RLS do
 * escritório, como na Messages API. A pesquisa em sites oficiais vira o WebSearch e o WebFetch do CLI, este restrito
 * aos mesmos domínios.
 *
 * O PDF que uma ferramenta devolve (`__anexo`) é gravado no HOME temporário e o modelo o abre com o Read do CLI: no
 * resultado do MCP, o CLI só guardaria o arquivo em disco, sem o conteúdo chegar ao modelo (conferido em 22/12/2026, na
 * 2.1.345). Com `dontAsk` e sem regra de permissão, o Read só alcança essa pasta, apagada no fim.
 *
 * O CLI não aceita o histórico com respostas do assistente: as mensagens anteriores vão em texto, antes da última.
 * Uma ferramenta que pede confirmação ({@see ToolApprovalRequired}) encerra o processo quando todos os pedidos
 * daquela volta foram vistos, e a resposta volta com `paused`, como no {@see OfficeLlmClient}.
 */
class OfficeLlmCli implements OfficeLlm
{
    private const SERVER = 'orvya';

    private const PREFIX = 'mcp__orvya__';

    /** Tempo máximo de uma resposta, em segundos. */
    private const TIMEOUT = 280;

    /** Ferramentas que devolvem arquivo para o modelo ler. */
    private const FILE_TOOLS = ['ver_documento', 'ler_documento_do_andamento'];

    /** Tamanho máximo de cada resultado de ferramenta no histórico em texto. */
    private const HISTORY_RESULT_MAX = 20000;

    private static function bin(): string
    {
        $bin = config('orvya.captain.claude_bin');

        return is_string($bin) && $bin !== '' ? $bin : 'claude';
    }

    /** Pasta temporária que serve de HOME e de diretório de trabalho do CLI. */
    private static function tempHome(): string
    {
        $dir = sys_get_temp_dir().'/captain-cli-'.bin2hex(random_bytes(8));
        mkdir($dir, 0700, true);

        return $dir;
    }

    private static function removeDir(string $dir): void
    {
        if (! is_dir($dir)) {
            return;
        }
        $it = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS), \RecursiveIteratorIterator::CHILD_FIRST);
        foreach ($it as $f) {
            $f->isDir() && ! $f->isLink() ? @rmdir($f->getPathname()) : @unlink($f->getPathname());
        }
        @rmdir($dir);
    }

    /** @return array<string, string> ambiente do CLI: só o necessário, sem a chave de API nem segredos do Orvya. */
    private static function env(string $token, string $home, ?int $maxTokens = null): array
    {
        $env = [
            'HOME' => $home,
            'PATH' => (string) (getenv('PATH') ?: '/usr/local/bin:/usr/bin:/bin'),
            'LANG' => 'C.UTF-8',
            'CLAUDE_CODE_OAUTH_TOKEN' => $token,
            'DISABLE_AUTOUPDATER' => '1',
            'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC' => '1',
            'DISABLE_TELEMETRY' => '1',
        ];
        if ($maxTokens !== null) {
            $env['CLAUDE_CODE_MAX_OUTPUT_TOKENS'] = (string) $maxTokens;
        }

        return $env;
    }

    /** Erro do resultado do CLI como falha do Assistente. */
    private static function resultError(array $res): OfficeLlmException
    {
        $status = (int) ($res['api_error_status'] ?? 0);
        $msg = trim((string) ($res['result'] ?? ''));

        return match (true) {
            $status === 401 || $status === 403 || str_contains($msg, 'authenticate') => new OfficeLlmException('AUTH', 'O token da assinatura do Claude foi recusado.'),
            $status === 429 => new OfficeLlmException('LIMIT', 'A assinatura do Claude atingiu o limite de uso. Tente mais tarde.'),
            $status >= 400 && $status < 500 => new OfficeLlmException('REQUEST', 'A Anthropic recusou o pedido (HTTP '.$status.').'),
            default => new OfficeLlmException('UPSTREAM', $msg !== '' ? 'Falha no Claude Code: '.mb_substr($msg, 0, 300) : 'O Claude Code não respondeu. Tente de novo.'),
        };
    }

    public function validateKey(string $key): bool
    {
        $home = self::tempHome();
        try {
            $cmd = [self::bin(), '-p', 'Responda apenas: OK', '--output-format', 'json', '--model', 'claude-haiku-5-5', '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands'];
            $proc = @proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, $home, self::env($key, $home));
            if (! is_resource($proc)) {
                throw new OfficeLlmException('UPSTREAM', 'O Claude Code não está instalado no servidor.');
            }
            fclose($pipes[0]);
            stream_set_timeout($pipes[1], 60);
            $out = (string) stream_get_contents($pipes[1]);
            $err = (string) stream_get_contents($pipes[2]);
            fclose($pipes[1]);
            fclose($pipes[2]);
            $code = proc_close($proc);
            $res = json_decode(trim($out), true);
            if (! is_array($res)) {
                throw new OfficeLlmException('UPSTREAM', $code === 127 ? 'O Claude Code não está instalado no servidor.' : 'O Claude Code não respondeu ao teste: '.mb_substr(trim($err ?: $out), 0, 200));
            }
            if (($res['is_error'] ?? false) === true) {
                $e = self::resultError($res);
                if ($e->kind === 'AUTH') {
                    return false;
                }
                throw $e;
            }

            return true;
        } finally {
            self::removeDir($home);
        }
    }

    /**
     * O que o Claude Code instalado conhece: a resposta dele ao `initialize` do protocolo de controle, sem enviar pergunta.
     * Um modelo mais novo que o CLI só aparece aqui depois de atualizar a versão na imagem (`CLAUDE_CODE_VERSION`).
     */
    public function models(string $key): array
    {
        $home = self::tempHome();
        try {
            $cmd = [self::bin(), '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence'];
            $proc = @proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, $home, self::env($key, $home));
            if (! is_resource($proc)) {
                throw new OfficeLlmException('UPSTREAM', 'O Claude Code não está instalado no servidor.');
            }
            @fwrite($pipes[0], json_encode(['type' => 'control_request', 'request_id' => 'models', 'request' => ['subtype' => 'initialize']])."\n");
            @fflush($pipes[0]);
            stream_set_blocking($pipes[1], false);
            $out = '';
            $found = null;
            $limit = microtime(true) + 30;
            while ($found === null && microtime(true) < $limit) {
                $out .= (string) stream_get_contents($pipes[1]);
                while (($end = strpos($out, "\n")) !== false) {
                    $o = json_decode(substr($out, 0, $end), true);
                    $out = substr($out, $end + 1);
                    if (is_array($o) && ($o['type'] ?? null) === 'control_response') {
                        $found = (array) ($o['response']['response']['models'] ?? []);
                        break;
                    }
                }
                if ($found === null) {
                    if (feof($pipes[1])) {
                        break;
                    }
                    usleep(50_000);
                }
            }
            fclose($pipes[0]);
            fclose($pipes[1]);
            proc_terminate($proc);
            proc_close($proc);
            if ($found === null) {
                throw new OfficeLlmException('UPSTREAM', 'O Claude Code não devolveu os modelos da assinatura. Tente de novo.');
            }
            $models = [];
            foreach ($found as $m) {
                // `value` é o apelido ("opus"); o identificador vem em `resolvedModel`, às vezes com a janela entre colchetes.
                $id = is_array($m) ? (string) preg_replace('/\[.*$/', '', (string) ($m['resolvedModel'] ?? $m['value'] ?? '')) : '';
                if ($id !== '') {
                    $models[$id] = ['id' => $id, 'name' => (string) ($m['displayName'] ?? $id)];
                }
            }

            return array_values($models);
        } finally {
            self::removeDir($home);
        }
    }

    /**
     * Uma mensagem (texto ou blocos da Messages API) como texto para o histórico.
     *
     * @param  string|list<mixed>  $content
     */
    private static function flatten(string|array $content): string
    {
        if (is_string($content)) {
            return $content;
        }
        $out = [];
        foreach ($content as $b) {
            if (! is_array($b)) {
                continue;
            }
            $type = $b['type'] ?? null;
            if ($type === 'text') {
                $out[] = (string) ($b['text'] ?? '');
            } elseif ($type === 'tool_use') {
                $out[] = '[Ferramenta pedida: '.self::bare((string) ($b['name'] ?? '')).' '.json_encode($b['input'] ?? new \stdClass, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES).']';
            } elseif ($type === 'tool_result') {
                $c = $b['content'] ?? '';
                $text = is_string($c) ? $c : self::flatten(is_array($c) ? $c : []);
                $out[] = '[Resultado da ferramenta'.(($b['is_error'] ?? false) ? ' (erro)' : '').': '.mb_substr($text, 0, self::HISTORY_RESULT_MAX).']';
            } elseif ($type === 'document' || $type === 'image') {
                $out[] = '[Arquivo anexado: '.(string) ($b['title'] ?? $type).']';
            }
        }

        return trim(implode("\n", array_filter($out, static fn ($s) => $s !== '')));
    }

    private static function bare(string $name): string
    {
        return str_starts_with($name, self::PREFIX) ? substr($name, strlen(self::PREFIX)) : $name;
    }

    /**
     * A mensagem do usuário enviada ao CLI: o histórico em texto e a última mensagem, com os anexos dela.
     *
     * @param  list<array<string, mixed>>  $messages
     * @return list<array<string, mixed>>
     */
    private static function userContent(array $messages): array
    {
        $last = array_pop($messages);
        $lastContent = is_array($last) ? ($last['content'] ?? '') : '';
        $resuming = is_array($lastContent);
        $history = [];
        foreach ($messages as $m) {
            $text = self::flatten($m['content'] ?? '');
            if ($text !== '') {
                $history[] = ($m['role'] === 'assistant' ? 'Assistente' : 'Usuário').":\n".$text;
            }
        }
        if ($resuming) {
            // Continuação depois da confirmação: os resultados das ferramentas entram no histórico.
            $history[] = "Usuário:\n".self::flatten($lastContent);
            $question = 'Continue a resposta a partir dos resultados das ferramentas acima, sem repetir o que já foi dito.';
        } else {
            $question = (string) $lastContent;
        }
        $text = $history !== []
            ? "<historico>\n".implode("\n\n", $history)."\n</historico>\n\n".$question
            : $question;
        $blocks = [];
        foreach (is_array($last) && ($last['role'] ?? '') === 'user' && ! $resuming ? ($last['attachments'] ?? []) : [] as $f) {
            $blocks[] = $f['mime'] === 'application/pdf'
                ? ['type' => 'document', 'source' => ['type' => 'base64', 'media_type' => 'application/pdf', 'data' => $f['data']], 'title' => $f['name']]
                : ['type' => 'image', 'source' => ['type' => 'base64', 'media_type' => $f['mime'], 'data' => $f['data']]];
        }

        return [...$blocks, ['type' => 'text', 'text' => $text]];
    }

    /**
     * Resultado de uma ferramenta no formato do MCP: o texto e, com `__anexo`, a imagem junto ou o PDF gravado em `$home`,
     * com o caminho para o modelo abrir com o Read.
     */
    private static function mcpResult(mixed $result, bool $isError = false, string $home = ''): array
    {
        $file = is_array($result) && is_array($result['__anexo'] ?? null) ? $result['__anexo'] : null;
        $image = null;
        if ($file !== null) {
            unset($result['__anexo']);
            $mime = (string) $file['mime'];
            if (str_starts_with($mime, 'image/')) {
                $image = ['type' => 'image', 'data' => (string) $file['data'], 'mimeType' => $mime];
            } else {
                $path = $home.'/documento-'.bin2hex(random_bytes(4)).'.pdf';
                $saved = $home !== '' && file_put_contents($path, (string) base64_decode((string) $file['data'], true)) !== false;
                $result['conteudo'] = $saved
                    ? 'O PDF está em '.$path.': abra agora com a ferramenta Read (acima de 10 páginas, em partes de até 20, com pages). Não mostre esse caminho à pessoa.'
                    : 'Não foi possível abrir o PDF agora.';
            }
        }
        $content = [['type' => 'text', 'text' => is_string($result) ? $result : (string) json_encode($result, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)]];
        if ($image !== null) {
            $content[] = $image;
        }

        return ['content' => $content, 'isError' => $isError];
    }

    /** Domínios permitidos de uma ferramenta de servidor da Anthropic (a pesquisa em sites oficiais). */
    private static function domains(mixed $server): array
    {
        $d = json_decode((string) json_encode($server), true);
        $list = is_array($d) ? ($d['allowed_domains'] ?? $d['allowedDomains'] ?? []) : [];

        return array_values(array_filter(is_array($list) ? $list : [], 'is_string'));
    }

    public function run(string $apiKey, string $model, string $system, array $messages, array $tools = [], ?callable $execute = null, int $maxTokens = 4000, ?callable $onEvent = null, ?string $effort = null): array
    {
        $own = [];
        $builtin = [];
        $allowed = [];
        foreach ($tools as $t) {
            if (isset($t['server']) && in_array($t['name'], ['web_search', 'web_fetch'], true)) {
                if ($t['name'] === 'web_search') {
                    $builtin[] = 'WebSearch';
                    $allowed[] = 'WebSearch';
                } else {
                    $builtin[] = 'WebFetch';
                    $domains = self::domains($t['server']);
                    array_push($allowed, ...($domains !== [] ? array_map(static fn ($d) => 'WebFetch(domain:'.$d.')', $domains) : ['WebFetch']));
                }

                continue;
            }
            $schema = $t['schema'] ?? [];
            $own[$t['name']] = ['name' => $t['name'], 'description' => $t['description'], 'inputSchema' => $schema !== [] ? $schema : ['type' => 'object', 'properties' => new \stdClass]];
            $allowed[] = self::PREFIX.$t['name'];
        }
        if (array_intersect(self::FILE_TOOLS, array_keys($own)) !== []) {
            $builtin[] = 'Read';
        }

        $home = self::tempHome();
        $systemFile = $home.'/system.txt';
        file_put_contents($systemFile, str_replace(OfficeLlmClient::CACHE_BREAK, "\n\n", $system));
        $cmd = [
            self::bin(), '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
            '--model', $model, '--system-prompt-file', $systemFile, '--tools', implode(',', array_unique($builtin)),
            '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands', '--permission-mode', 'dontAsk',
        ];
        if ($own !== []) {
            array_push($cmd, '--mcp-config', (string) json_encode(['mcpServers' => [self::SERVER => ['type' => 'sdk', 'name' => self::SERVER]]]));
        }
        if ($allowed !== []) {
            array_push($cmd, '--allowedTools', implode(',', $allowed));
        }
        if ($effort !== null) {
            array_push($cmd, '--effort', $effort);
        }

        $proc = @proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, $home, self::env($apiKey, $home, $maxTokens));
        if (! is_resource($proc)) {
            self::removeDir($home);
            throw new OfficeLlmException('UPSTREAM', 'O Claude Code não está instalado no servidor.');
        }
        [$stdin, $stdout, $stderr] = $pipes;
        stream_set_blocking($stdout, false);
        stream_set_blocking($stderr, false);
        $send = static function (array $o) use ($stdin): void {
            @fwrite($stdin, json_encode($o, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)."\n");
            @fflush($stdin);
        };
        $send(['type' => 'control_request', 'request_id' => 'init', 'request' => ['subtype' => 'initialize', 'sdkMcpServers' => $own !== [] ? [self::SERVER] : []]]);
        $send(['type' => 'user', 'message' => ['role' => 'user', 'content' => self::userContent($messages)], 'parent_tool_use_id' => null, 'session_id' => '']);

        $msgs = array_map(static fn (array $m) => ['role' => $m['role'], 'content' => $m['content']], $messages);
        /** @var array<string, array{role: string, content: list<array<string, mixed>>}> $assistant mensagens do assistente desta execução, por id */
        $assistant = [];
        $order = [];
        $usageById = [];
        $used = [];
        $shown = '';
        $lastText = '';
        $emittedThisTurn = false;
        $turnStarted = false;
        $stopped = false;
        $result = null;
        $pending = [];
        $results = [];
        /** @var array<string, bool> $handled pedidos de ferramenta da volta atual já atendidos */
        $handled = [];
        $currentCalls = [];
        $inputs = new ToolInputStream;
        /** @var array<string, array{name: string, input: array<string, mixed>}> $web pesquisas e leituras na web, que o CLI faz sozinho */
        $web = [];
        $buffer = '';
        $errTail = '';
        $deadline = time() + self::TIMEOUT;
        $paused = false;
        $timedOut = false;

        try {
            while (true) {
                if (time() > $deadline) {
                    $timedOut = true;
                    break;
                }
                $r = [$stdout, $stderr];
                $w = null;
                $x = null;
                if (@stream_select($r, $w, $x, 1) === false) {
                    break;
                }
                foreach ($r as $s) {
                    $chunk = (string) fread($s, 65536);
                    if ($s === $stderr) {
                        $errTail = mb_substr($errTail.$chunk, -2000);

                        continue;
                    }
                    $buffer .= $chunk;
                }
                while (($nl = strpos($buffer, "\n")) !== false) {
                    $line = substr($buffer, 0, $nl);
                    $buffer = substr($buffer, $nl + 1);
                    $o = json_decode($line, true);
                    if (! is_array($o)) {
                        continue;
                    }
                    $type = $o['type'] ?? null;
                    if ($type === 'stream_event' && is_array($o['event'] ?? null)) {
                        $e = $o['event'];
                        if (($e['type'] ?? null) === 'message_start') {
                            $turnStarted = true;
                            $emittedThisTurn = false;
                            $inputs = new ToolInputStream;
                        } elseif ($onEvent !== null && ($e['type'] ?? null) === 'content_block_delta' && ($e['delta']['type'] ?? null) === 'text_delta' && ($e['delta']['text'] ?? '') !== '') {
                            $chunk = (string) $e['delta']['text'];
                            if (! $emittedThisTurn && $shown !== '') {
                                $chunk = "\n\n".ltrim($chunk);
                            }
                            $emittedThisTurn = true;
                            $shown .= $chunk;
                            if ($onEvent('text', ['text' => $chunk]) === false) {
                                $stopped = true;
                            }
                        } elseif ($onEvent !== null && ($e['type'] ?? null) === 'content_block_delta' && ($e['delta']['type'] ?? null) === 'input_json_delta') {
                            $draft = $inputs->delta((int) ($e['index'] ?? 0), (string) ($e['delta']['partial_json'] ?? ''));
                            if ($draft !== null && $onEvent('tool_input', $draft) === false) {
                                $stopped = true;
                            }
                        } elseif ($onEvent !== null && ($e['type'] ?? null) === 'content_block_start' && in_array($e['content_block']['type'] ?? null, ['tool_use', 'server_tool_use'], true)) {
                            $name = (string) ($e['content_block']['name'] ?? '');
                            $inputs->start((int) ($e['index'] ?? 0), (string) ($e['content_block']['id'] ?? ''), self::bare($name), ! str_starts_with($name, self::PREFIX));
                            $signal = str_starts_with($name, self::PREFIX)
                                ? $onEvent('tool', ['name' => self::bare($name)])
                                : $onEvent('tool', ['name' => match ($name) {
                                    'WebSearch', 'web_search' => 'web_search',
                                    'WebFetch', 'web_fetch' => 'web_fetch',
                                    'Read' => 'ler_arquivo',
                                    default => $name,
                                }, 'server' => true]);
                            if ($signal === false) {
                                $stopped = true;
                            }
                        }
                    } elseif ($type === 'assistant' && is_array($o['message'] ?? null) && ($o['parent_tool_use_id'] ?? null) === null) {
                        $m = $o['message'];
                        $id = (string) ($m['id'] ?? count($order));
                        if (! isset($assistant[$id])) {
                            $assistant[$id] = ['role' => 'assistant', 'content' => []];
                            $order[] = ['assistant', $id];
                            $currentCalls = [];
                            $handled = [];
                        }
                        foreach (is_array($m['content'] ?? null) ? $m['content'] : [] as $b) {
                            $bt = $b['type'] ?? null;
                            if ($bt === 'text') {
                                $assistant[$id]['content'][] = ['type' => 'text', 'text' => (string) $b['text']];
                                $lastText = (string) $b['text'];
                            } elseif ($bt === 'tool_use') {
                                $assistant[$id]['content'][] = ['type' => 'tool_use', 'id' => (string) $b['id'], 'name' => self::bare((string) $b['name']), 'input' => is_array($b['input'] ?? null) && $b['input'] !== [] ? $b['input'] : new \stdClass];
                                if (str_starts_with((string) $b['name'], self::PREFIX)) {
                                    $currentCalls[] = (string) $b['id'];
                                } elseif (in_array($b['name'], ['WebSearch', 'WebFetch'], true)) {
                                    $web[(string) $b['id']] = ['name' => $b['name'] === 'WebSearch' ? 'web_search' : 'web_fetch', 'input' => is_array($b['input'] ?? null) ? $b['input'] : []];
                                }
                            }
                        }
                        if (is_array($m['usage'] ?? null)) {
                            $usageById[$id] = $m['usage'];
                        }
                    } elseif ($type === 'user' && is_array($o['message']['content'] ?? null) && ($o['parent_tool_use_id'] ?? null) === null) {
                        $blocks = array_values(array_filter($o['message']['content'], static fn ($b) => is_array($b) && ($b['type'] ?? null) === 'tool_result'));
                        if ($blocks !== []) {
                            $msgs[] = ['role' => 'user', 'content' => array_map(static fn ($b) => ['type' => 'tool_result', 'tool_use_id' => $b['tool_use_id'], 'content' => is_string($b['content'] ?? null) ? $b['content'] : self::flatten(is_array($b['content'] ?? null) ? $b['content'] : []), ...(($b['is_error'] ?? false) ? ['is_error' => true] : [])], $blocks)];
                            $order[] = ['user', array_key_last($msgs)];
                            foreach ($msgs[array_key_last($msgs)]['content'] as $b) {
                                $call = $web[(string) $b['tool_use_id']] ?? null;
                                if ($onEvent !== null && $call !== null && ! isset($b['is_error']) && $onEvent('found', $call + ['result' => (string) $b['content']]) === false) {
                                    $stopped = true;
                                }
                            }
                        }
                    } elseif ($type === 'control_request' && ($o['request']['subtype'] ?? null) === 'mcp_message') {
                        $rpc = $o['request']['message'] ?? [];
                        $method = $rpc['method'] ?? '';
                        $reply = static function (?array $res) use ($send, $o, $rpc): void {
                            $send(['type' => 'control_response', 'response' => ['subtype' => 'success', 'request_id' => $o['request_id'], 'response' => ['mcp_response' => array_key_exists('id', $rpc) ? ['jsonrpc' => '2.0', 'id' => $rpc['id'], 'result' => $res ?? new \stdClass] : new \stdClass]]]);
                        };
                        if ($method === 'initialize') {
                            $reply(['protocolVersion' => (string) ($rpc['params']['protocolVersion'] ?? '2025-06-18'), 'capabilities' => ['tools' => new \stdClass], 'serverInfo' => ['name' => self::SERVER, 'version' => '1']]);
                        } elseif ($method === 'tools/list') {
                            $reply(['tools' => array_values($own)]);
                        } elseif ($method === 'tools/call') {
                            $name = (string) ($rpc['params']['name'] ?? '');
                            $input = is_array($rpc['params']['arguments'] ?? null) ? $rpc['params']['arguments'] : [];
                            $callId = (string) ($rpc['params']['_meta']['claudecode/toolUseId'] ?? '');
                            $used[] = $name;
                            $handled[$callId] = true;
                            $answer = null;
                            if ($execute === null || ! isset($own[$name])) {
                                $answer = self::mcpResult('Ferramenta indisponível.', true);
                            } else {
                                try {
                                    $value = $execute($name, $input);
                                    $answer = self::mcpResult($value, false, $home);
                                    $results[] = ['type' => 'tool_result', 'tool_use_id' => $callId, 'content' => is_string($value) ? $value : (string) json_encode(is_array($value) ? array_diff_key($value, ['__anexo' => 1]) : $value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)];
                                } catch (ToolApprovalRequired $needs) {
                                    $pending[] = ['id' => $callId, 'name' => $name, 'input' => $input, 'summary' => $needs->summary, 'detail' => $needs->detail];
                                } catch (Throwable $t) {
                                    $answer = self::mcpResult('Erro: '.$t->getMessage(), true);
                                    $results[] = ['type' => 'tool_result', 'tool_use_id' => $callId, 'content' => 'Erro: '.$t->getMessage(), 'is_error' => true];
                                }
                            }
                            // Algum pedido desta volta espera confirmação: quando todos foram vistos, a execução para.
                            if ($pending !== [] && array_diff($currentCalls, array_keys($handled)) === []) {
                                $paused = true;
                                break 2;
                            }
                            $reply($answer ?? self::mcpResult('Aguardando a confirmação da pessoa.', true));
                        } else {
                            $reply(null);
                        }
                    } elseif ($type === 'result') {
                        $result = $o;
                        break 2;
                    }
                    if ($stopped) {
                        break 2;
                    }
                }
                if (feof($stdout)) {
                    break;
                }
            }
        } finally {
            @fclose($stdin);
            if ($result === null || $paused || $stopped) {
                @proc_terminate($proc, 9);
            }
            @fclose($stdout);
            @fclose($stderr);
            @proc_close($proc);
            self::removeDir($home);
        }

        $usage = is_array($result['usage'] ?? null) ? [$result['usage']] : array_values($usageById);
        $sum = static fn (string $k) => array_sum(array_map(static fn ($u) => (int) ($u[$k] ?? 0), $usage));
        $in = $sum('input_tokens');
        $out = $sum('output_tokens');
        $cacheRead = $sum('cache_read_input_tokens');
        $cacheWrite = $sum('cache_creation_input_tokens');
        $cacheWrite1h = array_sum(array_map(static fn ($u) => (int) ($u['cache_creation']['ephemeral_1h_input_tokens'] ?? 0), $usage));
        $base = ['tools' => $used, 'inputTokens' => $in, 'outputTokens' => $out, 'cacheReadTokens' => $cacheRead, 'cacheWriteTokens' => $cacheWrite, 'cacheWrite1hTokens' => $cacheWrite1h];

        $failure = match (true) {
            $timedOut => new OfficeLlmException('UPSTREAM', 'O Claude Code demorou demais para responder. Tente de novo.'),
            $result !== null && ($result['is_error'] ?? false) === true && $result['subtype'] !== 'error_max_turns' => self::resultError($result),
            $result === null && ! $paused && ! $stopped => new OfficeLlmException('UPSTREAM', 'O Claude Code parou sem responder'.($errTail !== '' ? ': '.mb_substr(trim($errTail), -300) : '.')),
            default => null,
        };
        if ($failure !== null) {
            $failure->usage = array_diff_key($base, ['tools' => true]);
            throw $failure;
        }
        if ($stopped) {
            return ['text' => trim($shown), ...$base, 'stopped' => true];
        }
        if ($paused) {
            // O histórico na forma da Messages API: as mensagens recebidas e as voltas desta execução, em ordem.
            $msgs = self::ordered($messages, $order, $assistant, $msgs);

            return ['text' => trim($onEvent !== null ? $shown : $lastText), ...$base, 'paused' => true, 'transcript' => $msgs, 'results' => $results, 'pending' => $pending];
        }
        $text = $onEvent !== null ? trim($shown) : trim((string) ($result['result'] ?? $lastText));

        return ['text' => $text, ...$base];
    }

    /**
     * Monta o histórico em ordem: as mensagens recebidas e, em seguida, cada volta desta execução (assistente e
     * resultados das ferramentas) na ordem em que chegaram.
     *
     * @param  list<array<string, mixed>>  $messages
     * @param  list<array{0: string, 1: mixed}>  $order
     * @param  array<string, array<string, mixed>>  $assistant
     * @param  list<array<string, mixed>>  $collected
     * @return list<array<string, mixed>>
     */
    private static function ordered(array $messages, array $order, array $assistant, array $collected): array
    {
        $out = array_map(static fn (array $m) => ['role' => $m['role'], 'content' => $m['content']], $messages);
        foreach ($order as [$kind, $ref]) {
            if ($kind === 'assistant') {
                if ($assistant[$ref]['content'] !== []) {
                    $out[] = $assistant[$ref];
                }
            } elseif (isset($collected[$ref])) {
                $out[] = $collected[$ref];
            }
        }

        return $out;
    }
}
