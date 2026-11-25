<?php

namespace App\Modules\AiAnalysis;

use App\Core\Services\SettingsService;
use App\Modules\Reviews\Ai\AnthropicService;
use RuntimeException;

/**
 * Ajustes da análise com IA dos escritórios (GlobalSetting `aiAnalysis.settings`, Super Admin › Integrações › IA dos
 * escritórios) e se ela pode atender agora.
 *
 * - Desligada por padrão. Além desta chave, o escritório precisa da funcionalidade `aiAnalysis` (Super Admin ›
 *   Funcionalidades, desligada pela migração) e de um administrador que ligue a análise em Configurações › Escritório.
 * - Só pela chave de API da Anthropic (Integrações › Anthropic): a assinatura Claude (Claude Code) é do operador e não
 *   atende pedidos dos escritórios.
 * - Modelo e esforço por tarefa; sem escolha, o Claude Opus 5.5.
 * - Teto diário de gasto em dólar para a plataforma e para cada escritório (fuso de Brasília): passou dele, os pedidos
 *   novos são recusados até o dia seguinte.
 * - Limite de páginas e de tamanho dos documentos lidos.
 */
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

    public const DEFAULT_BUDGET_USD = 20.0;

    public const DEFAULT_OFFICE_BUDGET_USD = 2.0;

    public const DEFAULT_MAX_PAGES = 100;

    public const DEFAULT_MAX_MB = 20;

    /** Máximos aceitos pela API para um PDF numa requisição (600 páginas, 32 MB com o restante da mensagem). */
    public const MAX_PAGES = 600;

    public const MAX_MB = 30;

    public function __construct(private SettingsService $settings, private AnthropicService $ai, private AiAnalysisUsage $usage) {}

    /**
     * Modelos da Anthropic para as tarefas (só pela API), com os esforços que a análise usa.
     *
     * @return array<string, array{label: string, efforts: list<string>}>
     */
    public static function models(): array
    {
        return array_map(static fn (array $m) => ['label' => $m['label'], 'efforts' => array_values(array_intersect(array_keys(self::EFFORTS), $m['efforts']))], AnthropicService::MODELS);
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
            'enabled' => (bool) ($v['enabled'] ?? false),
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
        foreach (['enabled', 'dailyBudgetUsd', 'officeDailyBudgetUsd', 'maxDocumentPages', 'maxDocumentMb'] as $key) {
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

    /** @return array{model: string, effort: string} */
    public function task(string $task): array
    {
        return $this->get()['tasks'][$task] ?? ['model' => self::DEFAULT_MODEL, 'effort' => 'low'];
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
        return $this->get()['enabled'] && $this->issues() === [];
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
        ];
    }
}
