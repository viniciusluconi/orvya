<?php

namespace App\Modules\Captain;

use App\Modules\Captain\Office\OfficeLlmException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;

/**
 * Respostas pela assinatura do Claude: o serviço isolado `ai-login` roda o Claude Code oficial (`claude -p`) com o token
 * do `claude setup-token` (CLAUDE_CODE_OAUTH_TOKEN), que é o uso para o qual esse token foi feito; a API da Anthropic
 * recusa o mesmo token fora do Claude Code. O Claude Code roda sem nenhuma ferramenta própria (terminal, arquivos,
 * web), sem MCP e sem guardar a sessão.
 *
 * Com ferramentas (as consultas do Amicus ao Orvya), o serviço dá ao Claude Code um servidor MCP só daquela resposta;
 * cada chamada volta para esta requisição, que a executa com as permissões de quem perguntou ({@see runWithTools()}),
 * e o Claude Code recebe só o resultado. Imagens e PDFs anexados não são lidos por aqui.
 */
class ClaudeCodeRunner
{
    public static function available(): bool
    {
        return CliLogin::configured();
    }

    /**
     * Resposta com as ferramentas do Amicus: o Claude Code chama as ferramentas pelo MCP do serviço e cada chamada é
     * executada aqui por `$execute` (resultado serializado em JSON). `$onEvent('tool', {name})` avisa a tela; devolver
     * false interrompe a resposta.
     *
     * @param  list<array{role: string, content: string, attachments?: list<array<string, mixed>>}>  $messages
     * @param  list<array{name: string, description: string, schema: array<string, mixed>}>  $tools
     * @param  callable(string, array<string, mixed>): mixed  $execute
     * @return array{text: string, tools: list<string>, inputTokens: int, outputTokens: int, stopped?: bool}
     */
    public function runWithTools(string $token, string $model, string $system, array $messages, array $tools, callable $execute, ?string $effort = null, ?callable $onEvent = null): array
    {
        $http = fn (int $timeout = 30) => Http::timeout($timeout)->baseUrl(rtrim((string) config('orvya.captain.ai_login_url'), '/'))
            ->withHeaders(['x-ai-login-secret' => (string) config('orvya.captain.ai_login_secret')])->acceptJson()->asJson();
        $defs = array_map(static fn (array $t) => ['name' => $t['name'], 'description' => $t['description'], 'inputSchema' => $t['schema'] === [] ? ['type' => 'object', 'properties' => (object) []] : $t['schema']], $tools);
        try {
            $start = $http()->post('/runs', ['token' => $token, 'model' => $model, 'effort' => $effort, 'system' => $system, 'prompt' => self::prompt($messages), 'tools' => $defs]);
        } catch (ConnectionException) {
            throw new OfficeLlmException('UPSTREAM', 'O Claude não respondeu agora. Tente de novo.');
        }
        if ($start->status() === 429) {
            throw new OfficeLlmException('UPSTREAM', 'Muitas respostas do Claude em andamento. Tente de novo em instantes.');
        }
        $id = $start->json('id');
        if (! $start->successful() || ! is_string($id)) {
            throw new OfficeLlmException('UPSTREAM', 'O Claude não conseguiu começar a resposta agora. Tente de novo.');
        }
        $used = [];
        $deadline = time() + 240;
        try {
            while (time() < $deadline) {
                $ev = (array) $http(60)->get('/runs/'.$id.'/next', ['wait' => 25])->json();
                $type = (string) ($ev['type'] ?? '');
                if ($type === 'tool') {
                    $name = (string) ($ev['name'] ?? '');
                    $used[] = $name;
                    if ($onEvent !== null && $onEvent('tool', ['name' => $name]) === false) {
                        $http()->delete('/runs/'.$id);

                        return ['text' => '', 'tools' => $used, 'inputTokens' => 0, 'outputTokens' => 0, 'stopped' => true];
                    }
                    try {
                        $result = $execute($name, (array) ($ev['input'] ?? []));
                        $payload = ['result' => is_string($result) ? $result : (string) json_encode($result, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)];
                    } catch (\Throwable $e) {
                        $payload = ['result' => 'Erro ao consultar: '.mb_substr($e->getMessage(), 0, 300), 'isError' => true];
                    }
                    $http()->post('/runs/'.$id.'/tools/'.$ev['callId'], $payload);

                    continue;
                }
                if ($type === 'done') {
                    $text = trim((string) ($ev['text'] ?? ''));
                    if ($onEvent !== null && $text !== '') {
                        $onEvent('text', ['text' => $text]);
                    }

                    return ['text' => $text, 'tools' => $used, 'inputTokens' => (int) ($ev['inputTokens'] ?? 0), 'outputTokens' => (int) ($ev['outputTokens'] ?? 0)];
                }
                if ($type === 'error') {
                    throw self::failure((string) ($ev['status'] ?? ''), (string) ($ev['error'] ?? ''));
                }
                if ($type !== 'pending') {
                    throw new OfficeLlmException('UPSTREAM', 'A resposta do Claude foi perdida. Tente de novo.');
                }
            }
        } catch (ConnectionException) {
            throw new OfficeLlmException('UPSTREAM', 'O Claude não respondeu agora. Tente de novo.');
        }
        $http()->delete('/runs/'.$id);

        throw new OfficeLlmException('UPSTREAM', 'O Claude demorou demais para responder. Tente de novo.');
    }

    private static function failure(string $status, string $error): OfficeLlmException
    {
        return match ($status) {
            'auth' => new OfficeLlmException('AUTH', 'A assinatura do Claude recusou o token. Conecte o Claude de novo em Configurações › Amicus.'),
            'limit' => new OfficeLlmException('LIMIT', 'A assinatura do Claude atingiu o limite de uso. Tente mais tarde.'),
            'timeout' => new OfficeLlmException('UPSTREAM', 'O Claude demorou demais para responder. Tente de novo.'),
            default => new OfficeLlmException('UPSTREAM', 'O Claude não conseguiu responder agora: '.mb_substr($error !== '' ? $error : 'erro desconhecido', 0, 200)),
        };
    }

    /**
     * @param  list<array{role: string, content: string, attachments?: list<array{name: string, mime: string, data: string}>}>  $messages
     * @return array{text: string, tools: list<string>, inputTokens: int, outputTokens: int}
     */
    public function run(string $token, string $model, string $system, array $messages, ?string $effort = null): array
    {
        try {
            $r = Http::timeout(200)->baseUrl(rtrim((string) config('orvya.captain.ai_login_url'), '/'))
                ->withHeaders(['x-ai-login-secret' => (string) config('orvya.captain.ai_login_secret')])
                ->acceptJson()->asJson()
                ->post('/run', ['token' => $token, 'model' => $model, 'effort' => $effort, 'system' => $system, 'prompt' => self::prompt($messages)]);
        } catch (ConnectionException) {
            throw new OfficeLlmException('UPSTREAM', 'O Claude não respondeu agora. Tente de novo.');
        }
        if ($r->status() === 429 && $r->json('error') === 'busy') {
            throw new OfficeLlmException('UPSTREAM', 'Muitas respostas do Claude em andamento. Tente de novo em instantes.');
        }
        if (! $r->successful() || ! is_string($r->json('text'))) {
            throw self::failure((string) $r->json('status'), (string) ($r->json('error') ?? ''));
        }

        return ['text' => trim((string) $r->json('text')), 'tools' => [], 'inputTokens' => (int) $r->json('inputTokens'), 'outputTokens' => (int) $r->json('outputTokens')];
    }

    /**
     * A conversa como texto para o `claude -p`: uma pergunta vai como está; com histórico, as mensagens anteriores vão
     * marcadas por quem falou e a última fica como o pedido a responder.
     *
     * @param  list<array{role: string, content: string, attachments?: list<array<string, mixed>>}>  $messages
     */
    public static function prompt(array $messages): string
    {
        $note = static function (array $m): string {
            $names = array_map(static fn (array $f) => (string) ($f['name'] ?? 'anexo'), $m['attachments'] ?? []);

            return $names === [] ? '' : "\n\n[Anexos não lidos nesta conta: ".implode(', ', $names).']';
        };
        if (count($messages) === 1) {
            return $messages[0]['content'].$note($messages[0]);
        }
        $last = array_pop($messages);
        $history = array_map(static fn (array $m) => ($m['role'] === 'assistant' ? 'Amicus' : 'Pessoa').': '.$m['content'], $messages);

        return "Conversa até aqui:\n\n".implode("\n\n", $history)."\n\nÚltima mensagem da pessoa, para você responder:\n\n".$last['content'].$note($last);
    }
}
