<?php

namespace App\Modules\Reviews\Ai;

use Anthropic\Client;
use Anthropic\Lib\Streaming\MessageAccumulator;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use RuntimeException;
use Throwable;

/**
 * Acesso ao Claude para as funções do Super Admin (revisões por IA e mensagens de commit). A configuração fica em
 * GlobalSetting "ai.anthropic" (credenciais cifradas); ANTHROPIC_API_KEY e CLAUDE_CODE_OAUTH_TOKEN no servidor têm
 * prioridade sobre o painel, como nas demais integrações.
 *
 * Dois modos de acesso:
 * - api: API de mensagens com a chave de API (cobrança por uso), pelo SDK oficial;
 * - claude_code: a assinatura Claude (Pro/Max) do operador, pelo Claude Code no executor de revisões
 *   ({@see ClaudeCodeCli}). Uso próprio do operador: a assinatura não atende pedidos de outros usuários.
 */
class AnthropicService
{
    public const SETTING = 'ai.anthropic';

    public const LAST_TEST = 'ai.anthropic.lastTest';

    public const DEFAULT_MODE = 'api';

    public const MODES = [
        'api' => ['label' => 'API da Anthropic', 'description' => 'chave de API, cobrada por uso'],
        'claude_code' => ['label' => 'Claude Code', 'description' => 'assinatura Claude do operador, pelo Claude Code no executor de revisões'],
    ];

    public const DEFAULT_MODEL = 'claude-opus-5-5';

    /**
     * Modelos oferecidos, com os níveis de esforço aceitos e se a chamada usa o fallback padrão do servidor (o Haiku
     * não tem). O teste da conexão confere de novo na Models API se o modelo aceita o esforço escolhido.
     */
    public const MODELS = [
        'claude-opus-5-5' => ['label' => 'Claude Opus 5.5 (recomendado)', 'efforts' => ['low', 'medium', 'high', 'xhigh', 'max'], 'fallback' => true],
        'claude-sonnet-5-5' => ['label' => 'Claude Sonnet 5.5 (mais rápido)', 'efforts' => ['low', 'medium', 'high', 'xhigh', 'max'], 'fallback' => true],
        'claude-haiku-5-5' => ['label' => 'Claude Haiku 5.5 (mais econômico)', 'efforts' => ['low', 'medium', 'high', 'xhigh', 'max'], 'fallback' => false],
        'claude-fable-5-2' => ['label' => 'Claude Fable 5.2 (mais capaz, mais caro)', 'efforts' => ['low', 'medium', 'high', 'xhigh', 'max'], 'fallback' => true],
    ];

    public const DEFAULT_EFFORT = 'high';

    public const EFFORTS = [
        'low' => 'Baixo (mais rápido e econômico)',
        'medium' => 'Médio',
        'high' => 'Alto (recomendado)',
        'xhigh' => 'Muito alto',
        'max' => 'Máximo (mais lento e caro)',
    ];

    public const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

    public function __construct(protected SettingsService $settings) {}

    /** Chaves e tokens nunca têm espaços: os de uma colagem quebrada em linhas seriam recusados. */
    public static function compact(?string $credential): ?string
    {
        return $credential === null ? null : ((string) preg_replace('/\s+/u', '', $credential) ?: null);
    }

    /** @return array<string, mixed> */
    public function stored(): array
    {
        return (array) ($this->settings->get(self::SETTING, []) ?? []);
    }

    public static function envApiKey(): ?string
    {
        return self::compact((string) config('reviews.anthropic.api_key')) ?: null;
    }

    public static function envOauthToken(): ?string
    {
        return self::compact((string) config('reviews.anthropic.oauth_token')) ?: null;
    }

    /** @return 'env'|'db'|null */
    public function apiKeySource(): ?string
    {
        return self::envApiKey() ? 'env' : (! empty($this->stored()['apiKeyEnc']) ? 'db' : null);
    }

    /** @return 'env'|'db'|null */
    public function oauthTokenSource(): ?string
    {
        return self::envOauthToken() ? 'env' : (! empty($this->stored()['oauthTokenEnc']) ? 'db' : null);
    }

    public function apiKey(): ?string
    {
        return self::envApiKey() ?? $this->decrypt('apiKeyEnc', 'a chave da API');
    }

    public function oauthToken(): ?string
    {
        return self::envOauthToken() ?? $this->decrypt('oauthTokenEnc', 'o token do Claude Code');
    }

    private function decrypt(string $field, string $what): ?string
    {
        $enc = $this->stored()[$field] ?? null;
        if (! is_string($enc) || $enc === '') {
            return null;
        }
        try {
            return self::compact(Crypto::decrypt($enc));
        } catch (Throwable) {
            throw new RuntimeException("Não foi possível decifrar {$what} salva no painel. Informe-a de novo em Integrações › Anthropic.");
        }
    }

    /** Ligada no painel (desligar mantém a configuração). */
    public function enabled(): bool
    {
        return (bool) ($this->stored()['enabled'] ?? true);
    }

    public function mode(): string
    {
        $mode = $this->stored()['mode'] ?? null;

        return is_string($mode) && isset(self::MODES[$mode]) ? $mode : self::DEFAULT_MODE;
    }

    public function model(): string
    {
        $model = $this->stored()['model'] ?? null;

        return is_string($model) && isset(self::MODELS[$model]) ? $model : self::DEFAULT_MODEL;
    }

    /**
     * Esforço das tarefas curtas (textos da versão e commits organizados pela IA): o configurado, até "alto". O máximo
     * vale para as revisões; nessas tarefas só deixava a resposta lenta a ponto de estourar o prazo do executor.
     */
    public function taskEffort(): string
    {
        $order = array_keys(self::EFFORTS);
        $effort = $this->effort();

        return array_search($effort, $order, true) > array_search(self::DEFAULT_EFFORT, $order, true) ? self::DEFAULT_EFFORT : $effort;
    }

    /** Esforço salvo, desde que o modelo o aceite. */
    public function effort(): string
    {
        $effort = $this->stored()['effort'] ?? null;
        $accepted = self::MODELS[$this->model()]['efforts'];
        if (is_string($effort) && in_array($effort, $accepted, true)) {
            return $effort;
        }

        return in_array(self::DEFAULT_EFFORT, $accepted, true) ? self::DEFAULT_EFFORT : $accepted[0];
    }

    public static function accepts(string $model, string $effort): bool
    {
        return isset(self::MODELS[$model]) && in_array($effort, self::MODELS[$model]['efforts'], true);
    }

    public function modelLabel(?string $model = null): string
    {
        $label = self::MODELS[$model ?? $this->model()]['label'] ?? ($model ?? $this->model());

        return trim((string) preg_replace('/\s*\(.*\)$/', '', $label));
    }

    /** O modo escolhido tem credencial. */
    public function configured(): bool
    {
        try {
            return $this->mode() === 'claude_code' ? (bool) $this->oauthToken() : (bool) $this->apiKey();
        } catch (RuntimeException) {
            return false;
        }
    }

    /** Pronta para uso: ligada e com credencial para o modo escolhido. */
    public function usable(): bool
    {
        return $this->enabled() && $this->configured();
    }

    public function supportsFallback(?string $model = null): bool
    {
        return (bool) (self::MODELS[$model ?? $this->model()]['fallback'] ?? false);
    }

    public function client(int $timeout = 180): Client
    {
        $key = $this->apiKey();
        if (! $key) {
            throw new RuntimeException('Integração com a Anthropic sem chave de API. Informe-a em Integrações › Anthropic.');
        }
        $baseUrl = trim((string) config('reviews.anthropic.base_url')) ?: null;

        return new Client(apiKey: $key, baseUrl: $baseUrl, requestOptions: ['timeout' => $timeout, 'maxRetries' => 2]);
    }

    public function cli(): ClaudeCodeCli
    {
        $token = $this->oauthToken();
        if (! $token) {
            throw new RuntimeException('Modo Claude Code sem token. Gere com claude setup-token e informe em Integrações › Anthropic.');
        }

        return new ClaudeCodeCli($token);
    }

    /**
     * Teste do modo API: o modelo existe para a chave e aceita o esforço escolhido (Models API, sem consumir tokens).
     *
     * @return array{ok: bool, detail?: string, error?: string}
     */
    public function testApi(?string $model = null, ?string $effort = null): array
    {
        $model ??= $this->model();
        $effort ??= $this->effort();
        try {
            $info = $this->client(30)->models->retrieve($model);
        } catch (Throwable $e) {
            return ['ok' => false, 'error' => self::explainApiError($e)];
        }
        $caps = $info->capabilities ?? null;
        if ($caps !== null) {
            $level = $caps->effort->{$effort} ?? null;
            if (! $caps->effort->supported || ! $level || ! $level->supported) {
                return ['ok' => false, 'error' => "O modelo {$info->displayName} não aceita o esforço ".mb_strtolower(self::EFFORTS[$effort] ?? $effort).'. Escolha outro nível.'];
            }
        }

        return ['ok' => true, 'detail' => "{$info->displayName} disponível pela API, com esforço ".mb_strtolower(preg_replace('/\s*\(.*\)$/', '', self::EFFORTS[$effort] ?? $effort)).'.'];
    }

    /** Mensagem legível de uma falha da API, sem a chave. */
    public static function explainApiError(Throwable $e): string
    {
        $message = $e->getMessage();
        if (preg_match('/401|authentication|invalid x-api-key|invalid api key/i', $message)) {
            return 'A chave da API foi recusada pela Anthropic (inválida ou revogada).';
        }
        if (preg_match('/403|permission/i', $message)) {
            return 'A chave da API não tem acesso a este modelo.';
        }
        if (preg_match('/404|not[_ ]found/i', $message)) {
            return 'O modelo escolhido não está disponível para esta chave.';
        }
        if (preg_match('/429|rate.?limit/i', $message)) {
            return 'Limite de uso da API atingido. Tente de novo em instantes.';
        }
        if (preg_match('/credit|billing|balance/i', $message)) {
            return 'A conta da Anthropic está sem créditos.';
        }
        $key = self::envApiKey();

        return 'Falha ao falar com a Anthropic: '.mb_strimwidth(trim($key ? str_replace($key, '••••', $message) : $message), 0, 300, '…');
    }

    /** Texto simples (mensagens de commit). */
    public function complete(string $system, string $prompt, int $maxTokens = 16000): string
    {
        return $this->request($system, $prompt, $maxTokens);
    }

    /**
     * Resposta estruturada conforme o schema.
     *
     * @param  array<string, mixed>  $schema
     * @return array<string, mixed>
     */
    public function json(string $system, string $prompt, array $schema, int $maxTokens = 32000): array
    {
        $data = json_decode($this->request($system, $prompt, $maxTokens, ['type' => 'json_schema', 'schema' => $schema]), true);
        if (! is_array($data)) {
            throw new RuntimeException('O modelo devolveu uma resposta em formato inesperado. Tente novamente.');
        }

        return $data;
    }

    /** @param  array<string, mixed>|null  $format */
    protected function request(string $system, string $prompt, int $maxTokens, ?array $format = null): string
    {
        if (! $this->enabled()) {
            throw new RuntimeException('A integração com a Anthropic está desligada em Integrações › Anthropic.');
        }
        // Tarefas curtas (textos da versão e commits): esforço até "alto" e folga no prazo do Claude Code.
        if ($this->mode() === 'claude_code') {
            return $this->cli()->run($system, $prompt, $this->model(), $this->taskEffort(), $format['schema'] ?? null, $maxTokens > 16000 ? 1200 : 600);
        }

        $params = [
            'maxTokens' => $maxTokens,
            'messages' => [['role' => 'user', 'content' => $prompt]],
            'model' => $this->model(),
            'system' => $system,
            'outputConfig' => ['effort' => $this->taskEffort()] + ($format ? ['format' => $format] : []),
        ] + ($this->supportsFallback() ? ['fallbacks' => 'default', 'betas' => [self::FALLBACK_BETA]] : []);
        // Respostas longas vão por streaming para não estourar o tempo limite HTTP.
        if ($maxTokens > 16000) {
            $acc = MessageAccumulator::forBetaMessages();
            foreach ($this->client(900)->beta->messages->createStream(...$params) as $event) {
                $acc->accumulate($event);
            }
            $message = $acc->message();
        } else {
            $message = $this->client()->beta->messages->create(...$params);
        }

        $stop = self::stopReason($message->stopReason ?? null);
        if ($stop === 'refusal') {
            throw new RuntimeException('O modelo recusou a solicitação. Tente novamente ou faça a operação manualmente.');
        }
        if ($stop === 'max_tokens') {
            throw new RuntimeException('A resposta do modelo ficou grande demais e foi cortada. Tente novamente ou divida as alterações.');
        }
        $text = '';
        foreach ($message->content as $block) {
            if (($block->type ?? null) === 'text') {
                $text .= $block->text;
            }
        }
        if (trim($text) === '') {
            throw new RuntimeException('O modelo não devolveu texto. Tente novamente.');
        }

        return trim($text);
    }

    public static function stopReason(mixed $reason): ?string
    {
        if ($reason instanceof \BackedEnum) {
            return (string) $reason->value;
        }

        return is_string($reason) ? $reason : null;
    }
}
