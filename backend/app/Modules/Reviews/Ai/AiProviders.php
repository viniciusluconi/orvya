<?php

namespace App\Modules\Reviews\Ai;

use RuntimeException;

/**
 * IAs que podem fazer uma revisão, escolhidas no modal "Revisar" junto com o modelo e a força do raciocínio. O id é o
 * "mode" gravado na revisão (api e claude_code continuam os da Anthropic, como nas revisões antigas):
 *
 * - openai: ChatGPT pela chave de API da OpenAI (laço próprio na Responses API);
 * - codex: Codex CLI com a assinatura do ChatGPT, no executor;
 * - api: Anthropic pela chave de API (laço próprio na API de mensagens);
 * - claude_code: Claude Code com a assinatura Claude, no executor.
 */
class AiProviders
{
    public const REVIEW = [
        'openai' => ['label' => 'ChatGPT', 'description' => 'API da OpenAI, pela chave de API (cobrada por uso)', 'integration' => 'openai'],
        'codex' => ['label' => 'Codex CLI', 'description' => 'assinatura do ChatGPT, pelo Codex CLI no executor de revisões', 'integration' => 'openai'],
        'api' => ['label' => 'Anthropic', 'description' => 'API da Anthropic, pela chave de API (cobrada por uso)', 'integration' => 'anthropic'],
        'claude_code' => ['label' => 'Claude Code', 'description' => 'assinatura Claude, pelo Claude Code no executor de revisões', 'integration' => 'anthropic'],
    ];

    /** Força do raciocínio: os mesmos níveis e nomes nas quatro. */
    public const EFFORTS = AnthropicService::EFFORTS;

    public function __construct(protected AnthropicService $anthropic, protected OpenAiService $openai) {}

    public static function exists(?string $provider): bool
    {
        return is_string($provider) && isset(self::REVIEW[$provider]);
    }

    /** "ChatGPT (API da OpenAI)", "Codex CLI", "Anthropic (API)" ou "Claude Code" (histórico e relatório). */
    public static function label(?string $provider): string
    {
        return match ($provider) {
            'openai' => 'ChatGPT (API da OpenAI)',
            'codex' => 'Codex CLI (assinatura do ChatGPT)',
            'claude_code' => 'Claude Code',
            default => 'Anthropic (API)',
        };
    }

    public static function usesCli(string $provider): bool
    {
        return $provider === 'codex' || $provider === 'claude_code';
    }

    /**
     * Modelos do provedor, com os níveis aceitos.
     *
     * @return array<string, array{label: string, efforts: list<string>}>
     */
    public static function models(string $provider): array
    {
        if ($provider === 'openai' || $provider === 'codex') {
            return OpenAiService::models($provider === 'openai' ? 'api' : 'codex');
        }

        return array_map(static fn (array $m) => ['label' => $m['label'], 'efforts' => $m['efforts']], AnthropicService::MODELS);
    }

    public static function accepts(string $provider, string $model, string $effort): bool
    {
        $models = self::models($provider);

        return isset($models[$model]) && in_array($effort, $models[$model]['efforts'], true);
    }

    /** Modelo sugerido: na Anthropic, o escolhido na integração; na OpenAI, o recomendado. */
    public function defaultModel(string $provider): string
    {
        return $provider === 'openai' || $provider === 'codex' ? OpenAiService::DEFAULT_MODEL : $this->anthropic->model();
    }

    /** Força sugerida: alta, ou a da integração Anthropic quando for maior e o modelo aceitar. */
    public function defaultEffort(string $provider, string $model): string
    {
        $accepted = self::models($provider)[$model]['efforts'] ?? [];
        $levels = array_keys(self::EFFORTS);
        $effort = 'high';
        if (! self::usesOpenAi($provider) && $model === $this->anthropic->model()) {
            $configured = $this->anthropic->effort();
            if (array_search($configured, $levels, true) > array_search($effort, $levels, true)) {
                $effort = $configured;
            }
        }

        return in_array($effort, $accepted, true) ? $effort : ($accepted[array_key_last($accepted)] ?? 'high');
    }

    public static function usesOpenAi(string $provider): bool
    {
        return $provider === 'openai' || $provider === 'codex';
    }

    /**
     * Por que o provedor não pode revisar agora (null: pronto). A situação do executor diz se a linha de comando do
     * Claude Code ou do Codex está instalada; sem executor, o bloqueio geral das revisões já avisa.
     *
     * @param  array<string, mixed>  $executor
     */
    public function reason(string $provider, array $executor): ?string
    {
        try {
            return match ($provider) {
                'api' => ! $this->anthropic->apiKey() ? 'Informe a chave da API em Integrações › Anthropic.'
                    : (! $this->anthropic->enabled() ? 'A integração com a Anthropic está desligada em Integrações › Anthropic.' : null),
                'claude_code' => ! $this->anthropic->oauthToken() ? 'Informe o token da assinatura (claude setup-token) em Integrações › Anthropic.'
                    : (! $this->anthropic->enabled() ? 'A integração com a Anthropic está desligada em Integrações › Anthropic.'
                        : (($executor['available'] ?? false) && ! ($executor['claudeCli'] ?? null) ? 'O executor de revisões não tem o Claude Code instalado.' : null)),
                'openai' => ! $this->openai->apiKey() ? 'Informe a chave de API em Integrações › OpenAI (aba Chave de API).'
                    : (! $this->openai->enabled() ? 'A integração com a OpenAI está desligada em Integrações › OpenAI.' : null),
                'codex' => ! $this->openai->codexConnected() ? 'Conecte a assinatura do ChatGPT em Integrações › OpenAI (aba Assinatura do ChatGPT).'
                    : (! $this->openai->enabled() ? 'A integração com a OpenAI está desligada em Integrações › OpenAI.'
                        : (($executor['available'] ?? false) && ! ($executor['codexCli'] ?? null) ? 'O executor de revisões não tem o Codex CLI instalado.' : null)),
                default => 'Integração de IA desconhecida.',
            };
        } catch (RuntimeException $e) {
            return $e->getMessage();
        }
    }

    /**
     * Opções do modal "Revisar", na ordem: situação, modelos, níveis e a sugestão de cada uma; $default é a pré-selecionada.
     *
     * @param  array<string, mixed>  $executor
     * @return array{providers: list<array<string, mixed>>, default: ?string}
     */
    public function catalog(array $executor, ?string $last = null): array
    {
        $providers = [];
        foreach (self::REVIEW as $id => $p) {
            $models = self::models($id);
            $model = $this->defaultModel($id);
            $model = isset($models[$model]) ? $model : (string) array_key_first($models);
            $reason = $this->reason($id, $executor);
            $providers[] = [
                'id' => $id,
                'label' => $p['label'],
                'description' => $p['description'],
                'integration' => $p['integration'],
                'available' => $reason === null,
                'reason' => $reason,
                'models' => array_map(static fn (string $mid, array $m) => ['id' => $mid, 'label' => $m['label'], 'efforts' => $m['efforts']], array_keys($models), $models),
                'defaultModel' => $model,
                'defaultEffort' => $this->defaultEffort($id, $model),
            ];
        }
        $available = array_column(array_filter($providers, static fn ($p) => $p['available']), 'id');
        $default = null;
        foreach ([$last, $this->anthropic->mode(), ...array_keys(self::REVIEW)] as $candidate) {
            if (is_string($candidate) && in_array($candidate, $available, true)) {
                $default = $candidate;
                break;
            }
        }

        return ['providers' => $providers, 'default' => $default];
    }
}
