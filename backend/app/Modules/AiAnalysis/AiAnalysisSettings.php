<?php

namespace App\Modules\AiAnalysis;

use App\Core\Services\FeatureAccess;
use App\Core\Services\SettingsService;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Ai\OpenAiService;
use RuntimeException;

/** Configuração técnica, modelos e limites de uso da análise com IA. */
final class AiAnalysisSettings
{
    public const SETTING = 'aiAnalysis.settings';

    /** Tarefas da fase 1, com o esforço padrão de cada uma. */
    public const TASKS = [
        'PUBLICATION' => ['label' => 'Publicações', 'description' => 'Resumo, tipo de ato, providência e prazo sugerido de uma publicação.', 'effort' => 'low'],
        'MATTER_SUMMARY' => ['label' => 'Resumo do processo', 'description' => 'Situação atual, linha do tempo e pontos de atenção a partir dos andamentos.', 'effort' => 'medium'],
        'MOVEMENT_CLIENT' => ['label' => 'Andamento explicado ao cliente', 'description' => 'Texto simples para o Portal do Cliente, revisado pelo advogado antes de publicar.', 'effort' => 'low'],
        'DOCUMENT' => ['label' => 'Leitura de documento', 'description' => 'Resumo, partes, valores, datas e pontos de atenção, com o trecho e a página citados.', 'effort' => 'medium'],
        'DRAFT' => ['label' => 'Minuta de peça', 'description' => 'Minuta a partir do processo, das orientações do advogado, dos documentos escolhidos e do modelo do escritório.', 'effort' => 'high'],
        'DOCUMENT_REVIEW' => ['label' => 'Revisão de peça', 'description' => 'Pontos a corrigir, pedidos, datas, valores, linguagem e citações a conferir, com o trecho citado.', 'effort' => 'medium'],
        'CASE_LAW' => ['label' => 'Pesquisa de jurisprudência', 'description' => 'Julgados pesquisados só em sites oficiais (jus.br), com o link de cada fonte.', 'effort' => 'medium'],
    ];

    public const EFFORTS = ['low' => 'Baixo (mais rápido e econômico)', 'medium' => 'Médio', 'high' => 'Alto'];

    public const DEFAULT_MODEL = AnthropicService::DEFAULT_MODEL;

    public const PROVIDERS = ['anthropic' => 'Anthropic', 'openai' => 'OpenAI'];

    /** Função do plano para modelos da OpenAI. */
    public const OPENAI_FEATURE = 'aiAnalysisOpenAi';

    public const DEFAULT_BUDGET_USD = 20.0;

    public const DEFAULT_OFFICE_BUDGET_USD = 2.0;

    public const DEFAULT_MAX_PAGES = 100;

    public const DEFAULT_MAX_MB = 20;

    /** Máximos aceitos pela API para um PDF numa requisição (600 páginas, 32 MB com o restante da mensagem). */
    public const MAX_PAGES = 600;

    public const MAX_MB = 30;

    public function __construct(private SettingsService $settings, private AnthropicService $ai, private AiAnalysisUsage $usage, private OpenAiService $openai) {}

    /**
     * Modelos para as tarefas (só pelas chaves de API), da Anthropic e da OpenAI, com os esforços que a análise usa.
     *
     * @param  'anthropic'|'openai'|null  $provider  só os de um provedor
     * @return array<string, array{label: string, efforts: list<string>, provider: string}>
     */
    public static function models(?string $provider = null): array
    {
        $efforts = static fn (array $m) => array_values(array_intersect(array_keys(self::EFFORTS), $m['efforts']));
        $out = [];
        if ($provider !== 'openai') {
            foreach (AnthropicService::MODELS as $id => $m) {
                $out[$id] = ['label' => $m['label'], 'efforts' => $efforts($m), 'provider' => 'anthropic'];
            }
        }
        if ($provider !== 'anthropic') {
            foreach (OpenAiService::models('api') as $id => $m) {
                $out[$id] = ['label' => $m['label'], 'efforts' => $efforts($m), 'provider' => 'openai'];
            }
        }

        return $out;
    }

    /** @return 'anthropic'|'openai'|null */
    public static function providerOf(string $model): ?string
    {
        return OpenAiService::isModel($model, 'api') ? 'openai' : (isset(AnthropicService::MODELS[$model]) ? 'anthropic' : null);
    }

    public static function modelLabel(string $model): string
    {
        return self::providerOf($model) === 'openai'
            ? OpenAiService::modelLabel($model)
            : trim((string) preg_replace('/\s*\(.*\)$/', '', AnthropicService::MODELS[$model]['label'] ?? $model));
    }

    /**
     * @return array{enabled: bool, tasks: array<string, array{model: string, effort: string}>, dailyBudgetUsd: float, officeDailyBudgetUsd: float, maxDocumentPages: int, maxDocumentMb: int}
     */
    public function get(): array
    {
        $v = $this->settings->get(self::SETTING, []);
        $v = is_array($v) ? $v : [];
        $stored = is_array($v['tasks'] ?? null) ? $v['tasks'] : [];
        $models = self::models();
        $tasks = [];
        foreach (self::TASKS as $task => $def) {
            $t = is_array($stored[$task] ?? null) ? $stored[$task] : [];
            $model = isset($t['model']) && is_string($t['model']) && isset($models[$t['model']]) ? $t['model'] : self::DEFAULT_MODEL;
            $effort = isset($t['effort']) && is_string($t['effort']) && in_array($t['effort'], $models[$model]['efforts'], true) ? $t['effort'] : $def['effort'];
            $tasks[$task] = ['model' => $model, 'effort' => in_array($effort, $models[$model]['efforts'], true) ? $effort : ($models[$model]['efforts'][0] ?? 'low')];
        }
        $money = static fn (mixed $x, float $default) => is_numeric($x) ? round(max(0.0, (float) $x), 2) : $default;
        $int = static fn (mixed $x, int $default, int $max) => is_numeric($x) ? max(1, min($max, (int) $x)) : $default;

        return [
            'enabled' => true,
            'tasks' => $tasks,
            'dailyBudgetUsd' => $money($v['dailyBudgetUsd'] ?? null, self::DEFAULT_BUDGET_USD),
            'officeDailyBudgetUsd' => $money($v['officeDailyBudgetUsd'] ?? null, self::DEFAULT_OFFICE_BUDGET_USD),
            'maxDocumentPages' => $int($v['maxDocumentPages'] ?? null, self::DEFAULT_MAX_PAGES, self::MAX_PAGES),
            'maxDocumentMb' => $int($v['maxDocumentMb'] ?? null, self::DEFAULT_MAX_MB, self::MAX_MB),
        ];
    }

    /**
     * Grava só o que veio; a tarefa recebe modelo e esforço juntos (o esforço que o modelo não aceita volta ao padrão).
     *
     * @param  array<string, mixed>  $input
     * @return array{before: array<string, mixed>, after: array<string, mixed>}
     */
    public function save(array $input, ?string $by): array
    {
        $before = $this->get();
        $next = $before;
        foreach (['dailyBudgetUsd', 'officeDailyBudgetUsd', 'maxDocumentPages', 'maxDocumentMb'] as $key) {
            if (array_key_exists($key, $input)) {
                $next[$key] = $input[$key];
            }
        }
        foreach ((array) ($input['tasks'] ?? []) as $task => $t) {
            if (isset(self::TASKS[$task]) && is_array($t)) {
                $next['tasks'][$task] = array_intersect_key($t, ['model' => 1, 'effort' => 1]) + $next['tasks'][$task];
            }
        }
        $this->settings->set(self::SETTING, $next, $by);
        $this->settings->invalidate(self::SETTING);

        return ['before' => $before, 'after' => $this->get()];
    }

    /** @return array{model: string, effort: string} a escolha gravada para a tarefa */
    public function task(string $task): array
    {
        return $this->get()['tasks'][$task] ?? ['model' => self::DEFAULT_MODEL, 'effort' => 'low'];
    }

    /** @return array{model: string, effort: string} o Claude Opus 5.5 com o esforço padrão da tarefa */
    public static function fallback(string $task): array
    {
        return ['model' => self::DEFAULT_MODEL, 'effort' => self::TASKS[$task]['effort'] ?? 'low'];
    }

    /**
     * Modelo e esforço que a tarefa usa neste escritório: a escolha gravada, ou o Claude Opus 5.5 quando ela é da OpenAI
     * e a OpenAI não pode atender o escritório (sem a funcionalidade, integração desligada ou sem chave).
     *
     * @return array{model: string, effort: string}
     */
    public function taskFor(string $task, ?string $tenantId): array
    {
        $t = $this->task($task);

        return self::providerOf($t['model']) === 'openai' && ! $this->openAiFor($tenantId) ? self::fallback($task) : $t;
    }

    /** O plano inclui os modelos da OpenAI. */
    public static function openAiFeature(?string $tenantId): bool
    {
        return FeatureAccess::enabled(self::OPENAI_FEATURE, $tenantId);
    }

    /** Integração OpenAI ligada e com chave de API (a assinatura do ChatGPT não conta). */
    public function openAiUsable(): bool
    {
        return $this->openai->apiUsable();
    }

    /** Os modelos da OpenAI podem atender este escritório. */
    public function openAiFor(?string $tenantId): bool
    {
        return $tenantId !== null && self::openAiFeature($tenantId) && $this->openAiUsable();
    }

    /**
     * Provedores que podem receber os dados deste escritório (para o aviso ao ligar a análise): a Anthropic sempre e a
     * OpenAI quando alguma tarefa a usa no escritório.
     *
     * @return list<string>
     */
    public function providersFor(?string $tenantId): array
    {
        $out = ['anthropic' => self::PROVIDERS['anthropic']];
        foreach (array_keys(self::TASKS) as $task) {
            if (self::providerOf($this->taskFor($task, $tenantId)['model']) === 'openai') {
                $out['openai'] = self::PROVIDERS['openai'];
            }
        }

        return array_values($out);
    }

    /** @return list<string> tarefas gravadas com um modelo da OpenAI */
    private function openAiTasks(): array
    {
        return array_keys(array_filter($this->get()['tasks'], static fn (array $t) => self::providerOf($t['model']) === 'openai'));
    }

    /**
     * Avisos que não impedem a análise: tarefas escolhidas com a OpenAI que hoje usam o Claude Opus 5.5.
     *
     * @return list<string>
     */
    public function warnings(): array
    {
        $tasks = $this->openAiTasks();
        if ($tasks === []) {
            return [];
        }
        $labels = implode(', ', array_map(static fn (string $t) => self::TASKS[$t]['label'], $tasks));
        $fallback = self::modelLabel(self::DEFAULT_MODEL);
        $out = [];
        try {
            $key = $this->openai->apiKey();
        } catch (RuntimeException $e) {
            $key = null;
            $out[] = $e->getMessage();
        }
        if (! $key && $out === []) {
            $out[] = "Cadastre a chave de API em Integrações › OpenAI (aba Chave de API): enquanto isso, $labels usam o $fallback.";
        } elseif ($key && ! $this->openai->enabled()) {
            $out[] = "Ligue a integração com a OpenAI em Integrações › OpenAI: enquanto isso, $labels usam o $fallback.";
        }

        return $out;
    }

    /** @return list<string> o que falta para a análise poder atender (vazio: pronta) */
    public function issues(): array
    {
        try {
            $key = $this->ai->apiKey();
        } catch (RuntimeException $e) {
            return [$e->getMessage()];
        }
        if (! $key) {
            return ['Cadastre a chave de API em Integrações › Anthropic: a análise atende os escritórios e não usa a assinatura Claude (Claude Code).'];
        }
        if (! $this->ai->enabled()) {
            return ['Ligue a integração com a Anthropic em Integrações › Anthropic.'];
        }

        return [];
    }

    /** Ligada e com a chave da API: os escritórios liberados podem pedir análises (o teto é conferido em cada pedido). */
    public function ready(): bool
    {
        return $this->issues() === [];
    }

    public function overBudget(): bool
    {
        return $this->usage->spentToday() >= $this->get()['dailyBudgetUsd'];
    }

    public function officeOverBudget(string $tenantId): bool
    {
        return $this->usage->officeSpentToday($tenantId) >= $this->get()['officeDailyBudgetUsd'];
    }

    /** @return array<string, mixed> situação para a tela (sem nenhuma credencial) */
    public function status(): array
    {
        $s = $this->get();
        $issues = $this->issues();
        $spent = $this->usage->spentToday();
        $paused = $spent >= $s['dailyBudgetUsd'];

        return [
            'enabled' => $s['enabled'],
            'ready' => $issues === [],
            'issues' => $issues,
            'paused' => $s['enabled'] && $issues === [] && $paused,
            'active' => $s['enabled'] && $issues === [] && ! $paused,
            'dailyBudgetUsd' => $s['dailyBudgetUsd'],
            'spentToday' => round($spent, 4),
            'warnings' => $this->warnings(),
            'openai' => ['usable' => $this->openAiUsable(), 'tasks' => $this->openAiTasks()],
        ];
    }
}
