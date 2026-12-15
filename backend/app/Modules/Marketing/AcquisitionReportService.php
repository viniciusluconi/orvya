<?php

namespace App\Modules\Marketing;

use App\Core\Context\Ctx;
use App\Models\AuditLog;
use App\Models\LawsuitMonitor;
use App\Models\MarketingSpend;
use App\Models\PublicationSearch;
use App\Models\SiteHitDaily;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\TenantAttribution;
use App\Models\User;
use App\Modules\Subscription\InvoicesAdminService;
use App\Modules\Subscription\MetricsService;
use Illuminate\Support\Carbon;

/**
 * Relatório de aquisição do Super Admin: o funil por fonte, meio, campanha, página de entrada, domínio de referência,
 * tipo de clique, convênio ou canal — visitas e cliques do site → cadastro → teste → processos importados → primeira
 * publicação tratada → pagamento → receita mensal — com o gasto mensal digitado por canal e o custo por cliente.
 * Ficam de fora o plano Interno, as cortesias, os escritórios de demonstração e os da equipe da plataforma.
 */
class AcquisitionReportService
{
    /** Canal de marketing de cada origem; os cinco primeiros têm gasto digitado no painel. */
    public const CHANNEL_LABELS = [
        'GOOGLE_ADS' => 'Google Ads', 'MICROSOFT_ADS' => 'Microsoft Ads', 'META_ADS' => 'Meta (Instagram e Facebook)',
        'PARTNERS' => 'Convênios', 'OTHER' => 'Outros pagos', 'ORGANIC_SEARCH' => 'Busca orgânica', 'AI' => 'Respostas de IA',
        'SOCIAL' => 'Redes sociais', 'EMAIL' => 'E-mail', 'WHATSAPP' => 'WhatsApp', 'REFERRAL' => 'Indicação',
        'OTHER_SITES' => 'Outros sites', 'DIRECT' => 'Direto',
    ];

    private const PAID_MEDIUMS = ['cpc', 'ppc', 'paid', 'paid-social', 'paidsocial', 'ads', 'ad', 'display', 'cpm'];

    private const SEARCH_ENGINES = ['google.', 'bing.com', 'duckduckgo.com', 'yahoo.', 'ecosia.org', 'yandex.', 'search.brave.com'];

    private const AI_DOMAINS = ['chatgpt.com', 'chat.openai.com', 'perplexity.ai', 'gemini.google.com', 'copilot.microsoft.com', 'claude.ai', 'deepseek.com'];

    private const SOCIAL_DOMAINS = ['instagram.com', 'facebook.com', 'fb.com', 'l.facebook.com', 'lm.facebook.com', 'linkedin.com', 'lnkd.in', 'youtube.com', 'youtu.be', 't.co', 'x.com', 'twitter.com', 'tiktok.com', 'threads.net'];

    public function __construct(private MetricsService $metrics) {}

    /**
     * @param  array{utmSource?: ?string, utmMedium?: ?string, gclid?: ?string, gbraid?: ?string, wbraid?: ?string, fbclid?: ?string, msclkid?: ?string, partnerCode?: ?string, referralCode?: ?string, referrerDomain?: ?string, clickType?: ?string}  $o
     */
    public static function channelOf(array $o): string
    {
        $source = strtolower((string) ($o['utmSource'] ?? ''));
        $medium = strtolower((string) ($o['utmMedium'] ?? ''));
        $ref = strtolower((string) ($o['referrerDomain'] ?? ''));
        $click = (string) ($o['clickType'] ?? '');
        $paid = in_array($medium, self::PAID_MEDIUMS, true);
        $has = static fn (string ...$domains) => array_filter($domains, static fn ($d) => $ref === $d || str_ends_with($ref, ".$d") || str_starts_with($ref, $d)) !== [];

        return match (true) {
            ! empty($o['gclid']) || ! empty($o['gbraid']) || ! empty($o['wbraid']) || in_array($click, ['gclid', 'gbraid', 'wbraid'], true) || ($paid && $source === 'google') => 'GOOGLE_ADS',
            ! empty($o['msclkid']) || $click === 'msclkid' || ($paid && in_array($source, ['bing', 'microsoft'], true)) => 'MICROSOFT_ADS',
            ! empty($o['fbclid']) && $paid, $click === 'fbclid' && $paid, $paid && in_array($source, ['facebook', 'instagram', 'meta', 'fb', 'ig'], true) => 'META_ADS',
            ! empty($o['partnerCode']) => 'PARTNERS',
            $paid => 'OTHER',
            ! empty($o['referralCode']) => 'REFERRAL',
            $medium === 'email' || $source === 'email' => 'EMAIL',
            $source === 'whatsapp' || $medium === 'whatsapp' => 'WHATSAPP',
            in_array($source, ['instagram', 'facebook', 'linkedin', 'youtube', 'tiktok'], true) || in_array($medium, ['social', 'bio'], true) || ! empty($o['fbclid']) || $has(...self::SOCIAL_DOMAINS) => 'SOCIAL',
            $has(...self::AI_DOMAINS) => 'AI',
            $has(...self::SEARCH_ENGINES) => 'ORGANIC_SEARCH',
            $source !== '' || $ref !== '' => 'OTHER_SITES',
            default => 'DIRECT',
        };
    }

    private static function clickPlatform(?string $click): string
    {
        return match ($click) {
            'gclid', 'gbraid', 'wbraid' => 'google', 'fbclid' => 'meta', 'msclkid' => 'microsoft', default => '',
        };
    }

    /**
     * Chave e rótulo de uma linha da dimensão.
     *
     * @param  array<string, mixed>  $o  colunas da origem (de "TenantAttribution" ou de "SiteHitDaily")
     * @return array{0: string, 1: string}
     */
    public static function keyOf(string $dimension, array $o): array
    {
        $ref = (string) ($o['referrerDomain'] ?? '');
        $click = (string) ($o['clickType'] ?? '');
        $value = match ($dimension) {
            'source' => ($o['utmSource'] ?? '') ?: ($ref ?: ''),
            'medium' => ($o['utmMedium'] ?? '') ?: ($click !== '' ? 'cpc' : ($ref !== '' ? 'referral' : '')),
            'campaign' => (string) ($o['utmCampaign'] ?? ''),
            'landingPage' => (string) ($o['landingPage'] ?? $o['path'] ?? ''),
            'referrerDomain' => $ref,
            'clickType' => self::clickPlatform($click),
            'partner' => (string) ($o['partnerCode'] ?? ''),
            'channel' => self::channelOf($o),
            default => '',
        };
        $empty = ['source' => '(direto)', 'medium' => '(nenhum)', 'campaign' => '(sem campanha)', 'landingPage' => '(desconhecida)', 'referrerDomain' => '(nenhum)', 'clickType' => '(sem clique de anúncio)', 'partner' => '(sem convênio)'];
        if ($dimension === 'channel') {
            return [$value, self::CHANNEL_LABELS[$value] ?? $value];
        }

        return $value === '' ? ['', $empty[$dimension] ?? '—'] : [$value, $value];
    }

    /** Escritórios que não entram no relatório: plano Interno, cortesia, demonstração e os da equipe da plataforma. @return array<string, true> */
    public static function excludedTenants(): array
    {
        $out = [];
        foreach (Subscription::admin()->with('plan:id,code')->get(['id', 'tenantId', 'planId', 'isComplimentary']) as $s) {
            if ($s->isComplimentary || ($s->plan?->code ?? '') === 'INTERNO') {
                $out[$s->tenantId] = true;
            }
        }
        $platform = User::admin()->where('platformRole', '!=', 'NONE')->pluck('id')->all();
        $rows = Tenant::admin()->where(static fn ($q) => $q->where('slug', 'like', 'dev-%')->orWhereIn('ownerUserId', $platform === [] ? ['-'] : $platform))->pluck('id')->all();
        foreach ($rows as $id) {
            $out[$id] = true;
        }

        return $out;
    }

    /** O escritório fica fora da medição (plano Interno, cortesia, demonstração ou da equipe da plataforma)? */
    public static function isExcluded(string $tenantId): bool
    {
        $s = Subscription::admin()->with('plan:id,code')->where('tenantId', $tenantId)->first(['id', 'tenantId', 'planId', 'isComplimentary']);
        if ($s && ($s->isComplimentary || ($s->plan?->code ?? '') === 'INTERNO')) {
            return true;
        }
        $t = Tenant::admin()->where('id', $tenantId)->first(['id', 'slug', 'ownerUserId']);
        if (! $t || str_starts_with((string) $t->slug, 'dev-')) {
            return true;
        }

        return $t->ownerUserId !== null && User::admin()->where('id', $t->ownerUserId)->where('platformRole', '!=', 'NONE')->exists();
    }

    /** @return array{0: Carbon, 1: Carbon, 2: string, 3: string} início e fim (UTC) do período em datas de Brasília */
    private static function period(?string $from, ?string $to): array
    {
        $tz = (string) config('orvya.commercial_timezone');
        $toDay = $to ?: Carbon::now($tz)->format('Y-m-d');
        $fromDay = $from ?: Carbon::parse($toDay, $tz)->subDays(29)->format('Y-m-d');
        if ($fromDay > $toDay) {
            [$fromDay, $toDay] = [$toDay, $fromDay];
        }

        return [Carbon::parse($fromDay.' 00:00:00', $tz)->utc(), Carbon::parse($toDay.' 23:59:59.999', $tz)->utc(), $fromDay, $toDay];
    }

    /**
     * @return array{from: string, to: string, dimension: string, rows: list<array<string, mixed>>, totals: array<string, mixed>, spendByChannel: array<string, int>}
     */
    public function report(?string $from, ?string $to, string $dimension): array
    {
        [$start, $end, $fromDay, $toDay] = self::period($from, $to);
        $excluded = self::excludedTenants();
        $monthly = [];
        foreach ($this->metrics->paying() as $p) {
            $monthly[$p['tenantId']] = (int) round($p['monthly'] * 100);
        }
        $blank = static fn (string $key, string $label) => ['key' => $key, 'label' => $label, 'visits' => 0, 'clicks' => 0, 'signups' => 0, 'trials' => 0, 'oab' => 0, 'imported' => 0, 'treated' => 0, 'paid' => 0, 'mrrCents' => 0, 'firstPaidCents' => 0, 'trialExpired' => 0, 'canceled' => 0, 'spendCents' => null, 'costPerCustomerCents' => null];
        $rows = [];
        $hits = SiteHitDaily::admin()->whereBetween('day', [$fromDay, $toDay])->get();
        foreach ($hits as $h) {
            [$key, $label] = self::keyOf($dimension, $h->toArray() + ['path' => $h->path]);
            $rows[$key] ??= $blank($key, $label);
            $rows[$key][$h->kind === 'view' ? 'visits' : 'clicks'] += (int) $h->count;
        }
        $cohort = TenantAttribution::admin()->whereBetween('signupAt', [$start, $end])->get();
        $ids = $cohort->pluck('tenantId')->reject(static fn ($id) => isset($excluded[$id]))->values()->all();
        // Eventos internos, que nunca saem para as plataformas: teste vencido sem pagamento e cancelamento (situação atual).
        $expired = $ids === [] ? [] : array_flip(AuditLog::admin()->where('action', 'tenant.trial.expired')->whereIn('tenantId', $ids)->distinct()->pluck('tenantId')->all());
        $canceled = $ids === [] ? [] : array_flip(Tenant::admin()->whereIn('id', $ids)->where('status', 'CANCELED')->pluck('id')->all());
        // OAB informada: busca por OAB (boas-vindas ou Buscar processos) ou nome acompanhado com OAB nas publicações.
        $oab = $ids === [] ? [] : array_flip(array_merge(
            LawsuitMonitor::admin()->whereIn('tenantId', $ids)->where('mode', 'OAB_BATCH')->distinct()->pluck('tenantId')->all(),
            PublicationSearch::admin()->whereIn('tenantId', $ids)->whereNotNull('oabNumber')->distinct()->pluck('tenantId')->all(),
        ));
        foreach ($cohort as $a) {
            if (isset($excluded[$a->tenantId])) {
                continue;
            }
            $o = $a->toArray();
            $o['clickType'] = null;
            foreach (['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid'] as $k) {
                if (! empty($o[$k])) {
                    $o['clickType'] = $k;
                    break;
                }
            }
            [$key, $label] = self::keyOf($dimension, $o);
            $rows[$key] ??= $blank($key, $label);
            $r = &$rows[$key];
            $r['signups']++;
            $r['trials'] += $a->trialStartedAt ? 1 : 0;
            $r['oab'] += isset($oab[$a->tenantId]) ? 1 : 0;
            $r['imported'] += $a->importedAt ? 1 : 0;
            $r['treated'] += $a->firstTreatedAt ? 1 : 0;
            if ($a->firstPaidAt) {
                $r['paid']++;
                $r['firstPaidCents'] += (int) $a->firstPaidCents;
            }
            $r['mrrCents'] += $monthly[$a->tenantId] ?? 0;
            $r['trialExpired'] += isset($expired[$a->tenantId]) && ! $a->firstPaidAt ? 1 : 0;
            $r['canceled'] += isset($canceled[$a->tenantId]) ? 1 : 0;
            unset($r);
        }
        $spend = $this->spendTotals(substr($fromDay, 0, 7), substr($toDay, 0, 7));
        if ($dimension === 'channel') {
            foreach ($spend as $channel => $cents) {
                $rows[$channel] ??= $blank($channel, self::CHANNEL_LABELS[$channel] ?? $channel);
                $rows[$channel]['spendCents'] = $cents;
                $rows[$channel]['costPerCustomerCents'] = $rows[$channel]['paid'] > 0 ? intdiv($cents, $rows[$channel]['paid']) : null;
            }
        }
        $list = array_values($rows);
        usort($list, static fn ($a, $b) => [$b['paid'], $b['signups'], $b['visits']] <=> [$a['paid'], $a['signups'], $a['visits']] ?: strcmp($a['label'], $b['label']));
        $totals = $blank('', 'Total');
        foreach ($list as $r) {
            foreach (['visits', 'clicks', 'signups', 'trials', 'oab', 'imported', 'treated', 'paid', 'mrrCents', 'firstPaidCents', 'trialExpired', 'canceled'] as $k) {
                $totals[$k] += $r[$k];
            }
        }
        $totals['spendCents'] = array_sum($spend);
        $totals['costPerCustomerCents'] = $totals['paid'] > 0 && $totals['spendCents'] > 0 ? intdiv($totals['spendCents'], $totals['paid']) : null;

        return ['from' => $fromDay, 'to' => $toDay, 'dimension' => $dimension, 'rows' => $list, 'totals' => $totals, 'spendByChannel' => $spend];
    }

    /** @return array<string, int> gasto (centavos) por canal nos meses do período */
    private function spendTotals(string $fromYm, string $toYm): array
    {
        $out = [];
        foreach (MarketingSpend::admin()->whereBetween('month', ["$fromYm-01", "$toYm-01"])->get() as $s) {
            $out[$s->channel] = ($out[$s->channel] ?? 0) + (int) $s->amountCents;
        }

        return $out;
    }

    public function csv(?string $from, ?string $to, string $dimension): string
    {
        $r = $this->report($from, $to, $dimension);
        $money = static fn (?int $cents) => $cents === null ? '' : InvoicesAdminService::brNum($cents / 100);
        $header = ['Valor', 'Visitas', 'Cliques nos botões', 'Cadastros', 'Testes', 'OAB informada', 'Processos importados', 'Primeira publicação tratada', 'Pagantes', 'Primeiros pagamentos (R$)', 'Receita mensal atual (R$)', 'Gasto (R$)', 'Custo por cliente (R$)', 'Testes vencidos sem pagamento', 'Cancelados'];
        $line = static fn (array $x) => [$x['label'], $x['visits'], $x['clicks'], $x['signups'], $x['trials'], $x['oab'], $x['imported'], $x['treated'], $x['paid'], $money($x['firstPaidCents']), $money($x['mrrCents']), $money($x['spendCents']), $money($x['costPerCustomerCents']), $x['trialExpired'], $x['canceled']];

        return InvoicesAdminService::toCsv($header, [...array_map($line, $r['rows']), $line($r['totals'])]);
    }

    /** @return list<array{month: string, channel: string, label: string, amountCents: int, notes: ?string, updatedAt: string}> */
    public function spend(?string $fromYm, ?string $toYm): array
    {
        $toYm ??= Carbon::now((string) config('orvya.commercial_timezone'))->format('Y-m');
        $fromYm ??= Carbon::parse("$toYm-01")->subMonths(11)->format('Y-m');

        return MarketingSpend::admin()->whereBetween('month', ["$fromYm-01", "$toYm-01"])->orderByDesc('month')->orderBy('channel')->get()->map(static fn (MarketingSpend $s) => [
            'month' => Carbon::parse($s->month)->format('Y-m'), 'channel' => $s->channel, 'label' => self::CHANNEL_LABELS[$s->channel] ?? $s->channel,
            'amountCents' => (int) $s->amountCents, 'notes' => $s->notes, 'updatedAt' => Carbon::parse($s->updatedAt)->utc()->format('Y-m-d\TH:i:s.v\Z'),
        ])->all();
    }

    /** @param array{month: string, channel: string, amount: float|int, notes?: ?string} $input */
    public function saveSpend(array $input): array
    {
        $month = "{$input['month']}-01";
        $cents = (int) round(((float) $input['amount']) * 100);
        MarketingSpend::upsertOne(['month' => $month, 'channel' => $input['channel']], ['amountCents' => (string) $cents, 'notes' => $input['notes'] ?? null, 'updatedById' => Ctx::userId(), 'updatedAt' => Carbon::now()], ['amountCents' => (string) $cents, 'notes' => $input['notes'] ?? null, 'updatedById' => Ctx::userId(), 'updatedAt' => Carbon::now()], 'admin');

        return ['month' => $input['month'], 'channel' => $input['channel'], 'amountCents' => $cents];
    }
}
