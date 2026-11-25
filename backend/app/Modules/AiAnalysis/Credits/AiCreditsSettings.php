<?php

namespace App\Modules\AiAnalysis\Credits;

use App\Core\Services\SettingsService;
use App\Modules\AiAnalysis\AiAnalysisSettings;

/**
 * Ajustes dos créditos da análise com IA (GlobalSetting `aiCredits.settings`, Super Admin › Integrações › IA dos
 * escritórios › Créditos). Valem só para os escritórios com a funcionalidade `aiCredits` (nasce desligada).
 *
 * - Custo por tarefa: um número fixo de créditos e, na leitura e na revisão de documento, um adicional por faixa de
 *   páginas além das incluídas. Calibrar pelo custo real: créditos ≥ custo p90 da tarefa ÷ valor do crédito.
 * - Franquia mensal por plano (código do plano), com exceção por escritório; vence no fim do mês, sem acumular.
 * - Créditos da avaliação grátis, uma vez por escritório, até o fim da avaliação.
 * - Pacotes avulsos (créditos e preço), a validade dos créditos comprados e o prazo para pagar o pedido.
 *
 * Preços, franquias e pacotes padrão são sugestões: a decisão é do dono (docs/modulos/creditos-ia.md).
 */
final class AiCreditsSettings
{
    public const SETTING = 'aiCredits.settings';

    /** Tarefas cobradas por página (o adicional entra depois de montar a entrada, quando as páginas são conhecidas). */
    public const PAGE_KINDS = ['DOCUMENT', 'DOCUMENT_REVIEW'];

    /** @var array<string, array{base: int, perStep?: int, pageStep?: int, includedPages?: int}> */
    public const DEFAULT_COSTS = [
        'PUBLICATION' => ['base' => 1],
        'MOVEMENT_CLIENT' => ['base' => 1],
        'MATTER_SUMMARY' => ['base' => 2],
        'DOCUMENT' => ['base' => 2, 'perStep' => 2, 'pageStep' => 10, 'includedPages' => 10],
        'DOCUMENT_REVIEW' => ['base' => 3, 'perStep' => 2, 'pageStep' => 10, 'includedPages' => 10],
        'CASE_LAW' => ['base' => 5],
        'DRAFT' => ['base' => 15],
    ];

    /** @var array<string, int> franquia mensal sugerida por código de plano */
    public const DEFAULT_PLANS = ['ESSENCIAL' => 30, 'PROFISSIONAL' => 100, 'BUSINESS' => 300, 'ENTERPRISE' => 800, 'INTERNO' => 800];

    /** @var list<array{id: string, credits: int, price: string, active: bool}> */
    public const DEFAULT_PACKS = [
        ['id' => 'P100', 'credits' => 100, 'price' => '59.00', 'active' => true],
        ['id' => 'P300', 'credits' => 300, 'price' => '149.00', 'active' => true],
        ['id' => 'P1000', 'credits' => 1000, 'price' => '449.00', 'active' => true],
    ];

    public const DEFAULT_TRIAL = 30;

    public const DEFAULT_VALIDITY_MONTHS = 12;

    public const DEFAULT_DUE_DAYS = 3;

    public const MAX_TASK_CREDITS = 500;

    public const MAX_MONTHLY = 100000;

    public const MAX_PACKS = 6;

    public function __construct(private SettingsService $settings) {}

    /**
     * @return array{costs: array<string, array{base: int, perStep: int, pageStep: int, includedPages: int}>, plans: array<string, int>, offices: array<string, int>, trialCredits: int, packs: list<array{id: string, credits: int, price: string, active: bool}>, packValidityMonths: int, packDueDays: int}
     */
    public function get(): array
    {
        $v = $this->settings->get(self::SETTING, []);
        $v = is_array($v) ? $v : [];
        $int = static fn (mixed $x, int $default, int $min, int $max) => is_numeric($x) ? max($min, min($max, (int) $x)) : $default;
        $stored = is_array($v['costs'] ?? null) ? $v['costs'] : [];
        $costs = [];
        foreach (array_keys(AiAnalysisSettings::TASKS) as $kind) {
            $d = self::DEFAULT_COSTS[$kind] ?? ['base' => 1];
            $c = is_array($stored[$kind] ?? null) ? $stored[$kind] : [];
            $paged = in_array($kind, self::PAGE_KINDS, true);
            $costs[$kind] = [
                'base' => $int($c['base'] ?? null, $d['base'], 1, self::MAX_TASK_CREDITS),
                'perStep' => $paged ? $int($c['perStep'] ?? null, $d['perStep'] ?? 0, 0, 100) : 0,
                'pageStep' => $paged ? $int($c['pageStep'] ?? null, $d['pageStep'] ?? 10, 1, 100) : 10,
                'includedPages' => $paged ? $int($c['includedPages'] ?? null, $d['includedPages'] ?? 10, 0, AiAnalysisSettings::MAX_PAGES) : 0,
            ];
        }
        $plans = self::DEFAULT_PLANS;
        foreach (is_array($v['plans'] ?? null) ? $v['plans'] : [] as $code => $n) {
            if (is_string($code) && $code !== '' && is_numeric($n)) {
                $plans[$code] = $int($n, 0, 0, self::MAX_MONTHLY);
            }
        }
        $offices = [];
        foreach (is_array($v['offices'] ?? null) ? $v['offices'] : [] as $tenantId => $n) {
            if (is_string($tenantId) && $tenantId !== '' && is_numeric($n)) {
                $offices[$tenantId] = $int($n, 0, 0, self::MAX_MONTHLY);
            }
        }
        $packs = [];
        foreach (is_array($v['packs'] ?? null) ? $v['packs'] : self::DEFAULT_PACKS as $p) {
            if (! is_array($p) || ! is_string($p['id'] ?? null) || ! is_numeric($p['credits'] ?? null) || ! is_numeric($p['price'] ?? null)
                || in_array(mb_substr($p['id'], 0, 40), array_column($packs, 'id'), true)) {
                continue;
            }
            $packs[] = [
                'id' => mb_substr($p['id'], 0, 40),
                'credits' => $int($p['credits'], 1, 1, self::MAX_MONTHLY),
                'price' => number_format(max(0.0, round((float) $p['price'], 2)), 2, '.', ''),
                'active' => (bool) ($p['active'] ?? true),
            ];
        }

        return [
            'costs' => $costs,
            'plans' => $plans,
            'offices' => $offices,
            'trialCredits' => $int($v['trialCredits'] ?? null, self::DEFAULT_TRIAL, 0, self::MAX_MONTHLY),
            'packs' => array_slice($packs, 0, self::MAX_PACKS),
            'packValidityMonths' => $int($v['packValidityMonths'] ?? null, self::DEFAULT_VALIDITY_MONTHS, 1, 60),
            'packDueDays' => $int($v['packDueDays'] ?? null, self::DEFAULT_DUE_DAYS, 1, 30),
        ];
    }

    /**
     * Grava só o que veio. O custo de cada tarefa e a franquia de cada plano entram por chave; os pacotes, a lista
     * inteira; a exceção de um escritório some com `null`.
     *
     * @param  array<string, mixed>  $input
     * @return array{before: array<string, mixed>, after: array<string, mixed>}
     */
    public function save(array $input, ?string $by): array
    {
        $before = $this->get();
        $next = $before;
        foreach (['trialCredits', 'packValidityMonths', 'packDueDays', 'packs'] as $key) {
            if (array_key_exists($key, $input)) {
                $next[$key] = $input[$key];
            }
        }
        foreach ((array) ($input['costs'] ?? []) as $kind => $c) {
            if (isset($next['costs'][$kind]) && is_array($c)) {
                $next['costs'][$kind] = array_intersect_key($c, ['base' => 1, 'perStep' => 1, 'pageStep' => 1, 'includedPages' => 1]) + $next['costs'][$kind];
            }
        }
        foreach ((array) ($input['plans'] ?? []) as $code => $n) {
            $next['plans'][$code] = $n;
        }
        foreach ((array) ($input['offices'] ?? []) as $tenantId => $n) {
            if ($n === null) {
                unset($next['offices'][$tenantId]);
            } else {
                $next['offices'][$tenantId] = $n;
            }
        }
        $this->settings->set(self::SETTING, $next, $by);
        $this->settings->invalidate(self::SETTING);

        return ['before' => $before, 'after' => $this->get()];
    }

    /**
     * Créditos de uma tarefa: o fixo e, com as páginas, o adicional por faixa além das incluídas.
     */
    public function cost(string $kind, ?int $pages = null): int
    {
        $c = $this->get()['costs'][$kind] ?? ['base' => 1, 'perStep' => 0, 'pageStep' => 10, 'includedPages' => 0];
        $credits = $c['base'];
        if ($pages !== null && $c['perStep'] > 0 && in_array($kind, self::PAGE_KINDS, true)) {
            $credits += $c['perStep'] * (int) ceil(max(0, $pages - $c['includedPages']) / max(1, $c['pageStep']));
        }

        return $credits;
    }

    /** Franquia mensal do escritório: a exceção dele ou a do plano (0 sem nenhuma das duas). */
    public function monthlyFor(string $tenantId, ?string $planCode): int
    {
        $s = $this->get();

        return $s['offices'][$tenantId] ?? ($planCode !== null ? ($s['plans'][$planCode] ?? 0) : 0);
    }

    /** @return array{id: string, credits: int, price: string, active: bool}|null */
    public function pack(string $id): ?array
    {
        foreach ($this->get()['packs'] as $p) {
            if ($p['id'] === $id) {
                return $p;
            }
        }

        return null;
    }
}
