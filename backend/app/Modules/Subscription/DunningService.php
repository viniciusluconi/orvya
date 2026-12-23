<?php

namespace App\Modules\Subscription;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\SettingsService;
use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\AuditLog;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Modules\Subscription\BillingUtil as B;
use ArrayObject;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Régua de inadimplência (doc 06 §A.8): estágios idempotentes por assinatura (dunningStage só avança). */
class DunningService
{
    public const STAGE_LABEL = ['Sem pendência', 'Aviso 1 (vencida)', 'Aviso 2', 'Aviso de suspensão', 'Suspenso', 'Cancelado'];

    public function __construct(
        private SettingsService $settings,
        private TenantLifecycleService $lifecycle,
        private SubscriptionService $subs,
        private AuditService $audit,
    ) {}

    /** @return array<string, mixed> */
    public function policy(): array
    {
        $saved = $this->settings->get('billing.dunning', []);
        $raw = is_array($saved) ? $saved : [];
        // Compatibilidade com o seed inicial ({ reminderDays: [1,5] }).
        $merged = array_merge($raw, ['overdueNoticeDays' => $raw['overdueNoticeDays'] ?? $raw['reminderDays'] ?? [1, 5, 10]]);
        $r = Schemas::dunningPolicy()->safeParse(self::withinReach($merged));

        return array_merge($r['success'] ? $r['data'] : Schemas::dunningPolicy()->parse([]), ['reminderBeforeDueDays' => []]);
    }

    /**
     * Política gravada antes dos limites: ficam só os avisos que a régua envia (até três, antes da suspensão).
     *
     * @param  array<string, mixed>  $raw
     * @return array<string, mixed>
     */
    private static function withinReach(array $raw): array
    {
        $suspend = $raw['suspendAfterDays'] ?? 15;
        $days = array_values(array_unique(array_filter((array) $raw['overdueNoticeDays'], static fn ($d) => is_numeric($d) && $d < $suspend), SORT_NUMERIC));
        sort($days);

        return ['overdueNoticeDays' => array_slice($days, 0, Schemas::DUNNING_NOTICES)] + $raw;
    }

    /** @param array<string, mixed> $p */
    public function savePolicy(array $p): array
    {
        $before = $this->policy();
        $this->settings->set('billing.dunning', array_merge($p, ['reminderBeforeDueDays' => []]), Ctx::get()->userId ?? null);
        $this->audit->log(['action' => 'setting.update', 'entity' => 'GlobalSetting', 'entityId' => 'billing.dunning', 'tenantId' => null, 'before' => $before, 'after' => $p]);

        return $this->policy();
    }

    /** Estágio esperado para N dias de atraso. @param array<string, mixed> $p */
    public function stageFor(int $days, array $p): int
    {
        $stage = 0;
        $notices = $p['overdueNoticeDays'];
        sort($notices);
        foreach (array_slice($notices, 0, Schemas::DUNNING_NOTICES) as $i => $d) {
            if ($days >= $d) {
                $stage = max($stage, $i + 1);
            }
        }
        if ($days >= $p['suspendAfterDays']) {
            $stage = 4;
        }
        if ($p['cancelAfterDays'] > 0 && $days >= $p['cancelAfterDays']) {
            $stage = 5;
        }

        return $stage;
    }

    /** Etapa em que a assinatura está. Reativada por versão anterior, ela guardava a etapa da suspensão com o acesso já devolvido. */
    private static function stage(Subscription $s): int
    {
        return in_array($s->status, ['SUSPENDED', 'CANCELED'], true) || $s->tenant->status === 'SUSPENDED' ? $s->dunningStage : min($s->dunningStage, 3);
    }

    /** Próxima medida que a régua vai tomar, ou por que ela não vai tomar nenhuma. @param array<string, mixed> $p */
    private function nextAction(Subscription $s, int $days, array $p): string
    {
        $pausedUntil = $s->tenant->dunningPausedUntil;
        $suspended = $s->tenant->status === 'SUSPENDED';
        $idle = match (true) {
            ! $p['enabled'] => 'Cobrança automática desligada',
            $s->status === 'CANCELED' => 'Assinatura cancelada',
            $s->status === 'PENDING_PAYMENT' => 'Aguardando a contratação',
            $s->status === 'TRIAL' => 'Em teste grátis',
            $p['skipComplimentary'] && $s->isComplimentary => 'Cortesia, sem medida automática',
            self::suspendedByHand($s) => 'Suspenso por outro motivo',
            (bool) $pausedUntil?->isFuture() => 'Régua pausada até '.B::brDate($pausedUntil),
            default => null,
        };
        if ($idle !== null) {
            return $idle;
        }
        if (! $suspended && self::stage($s) < 4) {
            return self::inDays('Suspensão', $p['suspendAfterDays'] - $days);
        }

        return $p['cancelAfterDays'] > 0 ? self::inDays('Cancelamento', $p['cancelAfterDays'] - $days) : '—';
    }

    private static function inDays(string $action, int $days): string
    {
        return $days <= 0 ? "$action na próxima verificação" : "$action em $days ".($days === 1 ? 'dia' : 'dias');
    }

    /** Suspensão que não é da régua: por outro motivo, só o Super Admin decide. */
    private static function suspendedByHand(Subscription $s): bool
    {
        return $s->tenant->status === 'SUSPENDED' && Js::truthy($s->tenant->suspendedReason) && ! in_array($s->tenant->suspendedReason, ['DELINQUENCY', 'TRIAL_EXPIRED'], true);
    }

    /** `subscriptions.dunning` (09:00). Executar agora pelo painel chama dentro da requisição. */
    public function run(): array
    {
        return Ctx::asSystem(fn () => $this->runAsSystem());
    }

    private function runAsSystem(): array
    {
        $p = $this->policy();
        if (! $p['enabled']) {
            return ['skipped' => true];
        }
        $today = B::todaySP();
        $result = ['reminders' => 0, 'notices' => 0, 'suspended' => 0, 'canceled' => 0, 'failed' => 0];

        // Avisos preventivos ficam com as mensagens automáticas do Atendimento; esta régua mantém somente as medidas de inadimplência já contratadas.
        $query = Subscription::admin()->whereIn('status', ['ACTIVE', 'PAST_DUE', 'SUSPENDED'])
            ->whereHas('tenant', static fn ($t) => $t->whereNull('deletedAt'))
            ->whereHas('invoices', static fn ($i) => $i->where('status', 'OVERDUE'));
        if ($p['skipComplimentary']) {
            $query->where('isComplimentary', false);
        }
        foreach ($query->pluck('id')->all() as $id) {
            try {
                // Cada estágio é confirmado sozinho: avisos já gravados não se perdem se um estágio posterior falhar.
                for ($guard = 0; $guard < 6; $guard++) {
                    if (! $this->advance($id, $p, $today, $result)) {
                        break;
                    }
                }
            } catch (Throwable $e) {
                $result['failed']++;
                Log::error("dunning $id: ".$e->getMessage());
            }
        }

        return $result;
    }

    /**
     * Relê a assinatura sob `FOR UPDATE` (a mesma trava do evento de pagamento) e avança um estágio.
     * Assim duas execuções não repetem avisos, e um pagamento confirmado antes não é sobrescrito pela suspensão.
     *
     * @param  array<string, mixed>  $p
     * @return array{s: Subscription, oldest: PlatformInvoice, days: int, target: int}|null
     */
    private function locked(string $id, array $p, string $today): ?array
    {
        Db::admin()->select('SELECT id FROM "Subscription" WHERE id = ? FOR UPDATE', [$id]);
        $s = Subscription::admin()->with('tenant')->find($id);
        if (! $s || ! in_array($s->status, ['ACTIVE', 'PAST_DUE', 'SUSPENDED'], true) || $s->tenant->deletedAt || ($p['skipComplimentary'] && $s->isComplimentary)) {
            return null;
        }
        if (self::suspendedByHand($s)) {
            return null;
        }
        if ($s->tenant->dunningPausedUntil && $s->tenant->dunningPausedUntil->isFuture()) {
            return null;
        }
        $oldest = PlatformInvoice::admin()->where('subscriptionId', $s->id)->where('status', 'OVERDUE')->orderBy('dueDate')->first();
        if (! $oldest) {
            return null;
        }
        $days = B::daysBetween($oldest->dueDate, B::dateOf($today));
        $target = $this->stageFor($days, $p);

        return $target > self::stage($s) ? ['s' => $s, 'oldest' => $oldest, 'days' => $days, 'target' => $target] : null;
    }

    /** Executa o próximo estágio pendente; devolve false quando não há mais o que fazer. @param array<string, mixed> $p @param array<string, int> $result */
    private function advance(string $id, array $p, string $today, array &$result): bool
    {
        $afterCommit = new ArrayObject;
        $cancel = Db::adminTx(function () use ($id, $p, $today, $afterCommit, &$result) {
            $found = $this->locked($id, $p, $today);
            if (! $found) {
                return false;
            }
            ['s' => $s, 'oldest' => $oldest, 'days' => $days, 'target' => $target] = $found;
            // Vai direto à etapa do dia: depois de uma pausa, os avisos que ficaram para trás não saem todos juntos.
            $stage = self::stage($s) < 4 ? min($target, 4) : $s->dunningStage + 1;
            if ($stage === 5) {
                return ['days' => $days];
            }
            // Vencimento e início do atraso identificam a rodada: a mesma fatura, prorrogada ou com o recebimento desfeito, avisa de novo.
            $round = B::isoOf($oldest->dueDate).':'.B::ms($s->pastDueSince ?? $oldest->dueDate);
            $delivery = new NotificationTransaction($afterCommit, "dunning:{$s->id}:{$oldest->id}:$round:$stage");
            $cta = Js::truthy($oldest->invoiceUrl) ? ['label' => 'Consultar fatura', 'url' => $oldest->invoiceUrl] : null;
            $value = $this->subs->brl((string) $oldest->value);
            $due = B::brDate($oldest->dueDate);
            if ($stage <= 3) {
                $title = $stage === 3 ? 'Regularize sua assinatura para evitar a suspensão' : ($stage === 1 ? 'Há uma fatura vencida' : 'Lembrete de fatura em aberto');
                $this->lifecycle->notifyTenantAdmins($s->tenantId, "dunning-overdue-$stage", "$title — Orvya", $title, "<p>Consta em aberto uma fatura de <strong>$value</strong>, com vencimento em <strong>$due</strong>.</p><p>Regularize a pendência para evitar restrições de acesso. A política atual prevê suspensão após <strong>{$p['suspendAfterDays']} dias de atraso</strong>.</p><p>Se já realizou o pagamento ou deseja contestar a cobrança, confira a situação no painel ou fale com o suporte antes de pagar novamente.</p>", $cta, $delivery, allAdmins: $p['notifyAllAdmins']);
                $result['notices']++;
            } else {
                $s->update(['status' => 'SUSPENDED']);
                $this->lifecycle->transition($s->tenantId, 'SUSPENDED', 'DUNNING', ['suspendedReason' => 'DELINQUENCY', 'strict' => false]);
                $this->lifecycle->notifyTenantAdmins($s->tenantId, 'dunning-suspended', 'Atualização do acesso ao escritório — Orvya', 'Acesso suspenso por pendência financeira', "<p>O acesso ao escritório foi suspenso porque consta em aberto uma fatura de <strong>$value</strong>, com vencimento em <strong>$due</strong>.</p><p>Consulte a cobrança para regularizar a assinatura. O restabelecimento depende da confirmação do pagamento e da situação da conta.</p><p>Se já pagou ou não reconhece a cobrança, fale com o suporte para verificar a pendência.</p>", $cta, $delivery, allAdmins: $p['notifyAllAdmins']);
                $result['suspended']++;
            }
            $before = $s->dunningStage;
            $s->update(['dunningStage' => $stage, 'pastDueSince' => $s->pastDueSince ?? $oldest->dueDate]);
            $this->audit->log(['action' => 'billing.dunning.stage', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $s->tenantId, 'before' => ['stage' => $before], 'after' => ['stage' => $stage, 'days' => $days]]);

            return true;
        });
        SubscriptionService::flush($afterCommit);
        if ($cancel === true || $cancel === false) {
            return $cancel;
        }
        // Cancelamento: chamada externa sob a trava da assinatura (Redis), fora da transação; estágio e e-mail são
        // gravados depois, de novo sob FOR UPDATE, uma única vez mesmo com execuções simultâneas.
        $this->subs->applyCancellation($id, "Cancelamento automático por inadimplência ({$cancel['days']} dias)");
        $done = new ArrayObject;
        $canceled = Db::adminTx(function () use ($id, $done, $cancel, $p) {
            Db::admin()->select('SELECT id FROM "Subscription" WHERE id = ? FOR UPDATE', [$id]);
            $s = Subscription::admin()->find($id);
            if (! $s || $s->status !== 'CANCELED' || $s->dunningStage >= 5) {
                return false;
            }
            $this->lifecycle->notifyTenantAdmins(
                $s->tenantId, 'dunning-canceled', 'Assinatura cancelada — Orvya', 'Sua assinatura foi cancelada',
                '<p>A assinatura do escritório foi cancelada por pendência de pagamento, conforme a política de cobrança aplicável.</p><p>Acesse a gestão do plano com uma conta de administrador para consultar a situação. Para solicitar exportação dos dados ou esclarecer a contratação, fale com o suporte.</p><p>O cancelamento não equivale à eliminação imediata dos dados. A conservação e a eliminação seguem os critérios da Política de Privacidade e as obrigações aplicáveis.</p>',
                ['label' => 'Consultar assinatura', 'url' => $this->lifecycle->planUrl()],
                // Cada cancelamento avisa: quem foi reativado e volta a ser cancelado recebe outro.
                new NotificationTransaction($done, "dunning:{$s->id}:5:".SubscriptionRows::iso($s->canceledAt)),
                allAdmins: $p['notifyAllAdmins'],
            );
            $before = $s->dunningStage;
            $s->update(['dunningStage' => 5]);
            $this->audit->log(['action' => 'billing.dunning.stage', 'entity' => 'Subscription', 'entityId' => $id, 'tenantId' => $s->tenantId, 'before' => ['stage' => $before], 'after' => ['stage' => 5, 'days' => $cancel['days']]]);

            return true;
        });
        SubscriptionService::flush($done);
        if ($canceled) {
            $result['canceled']++;
        }

        return false;
    }

    public function pause(string $tenantId, int|float $days, string $reason): array
    {
        $t = Tenant::admin()->find($tenantId);
        if (! $t) {
            throw Errors::notFound('Escritório não encontrado.');
        }
        $until = Carbon::createFromTimestampMs(Js::now() + (int) ($days * 86400000))->utc();
        Db::adminTx(function () use ($t, $tenantId, $until, $reason) {
            $before = $t->dunningPausedUntil;
            $t->update(['dunningPausedUntil' => $until]);
            $this->audit->log(['action' => 'billing.dunning.pause', 'entity' => 'Tenant', 'entityId' => $tenantId, 'tenantId' => $tenantId, 'before' => ['dunningPausedUntil' => $before], 'after' => ['dunningPausedUntil' => $until], 'reason' => $reason]);
        });

        return ['dunningPausedUntil' => $until];
    }

    /** Lista da tela Inadimplência (doc 06 §A.9.6). @param array<string, string> $q */
    public function list(array $q): array
    {
        ['page' => $page, 'pageSize' => $pageSize, 'skip' => $skip, 'take' => $take] = Pagination::adminPaging($q);
        $p = $this->policy();
        $overdue = PlatformInvoice::admin()->where('status', 'OVERDUE')->groupBy('subscriptionId')
            ->get(['subscriptionId', Database::raw('sum("value") as sum_value'), Database::raw('min("dueDate") as min_due')])->keyBy('subscriptionId');
        $subs = Subscription::admin()->with(['tenant', 'plan'])->whereIn('id', $overdue->keys()->all())->whereHas('tenant', static fn ($t) => $t->whereNull('deletedAt'))->get();
        $today = B::dateOf(B::todaySP());
        $rows = [];
        foreach ($subs as $s) {
            $o = $overdue[$s->id];
            $minDue = Carbon::parse((string) $o->getAttributes()['min_due'], 'UTC')->utc();
            $days = B::daysBetween($minDue, $today);
            $stage = self::stage($s);
            $paused = $s->tenant->dunningPausedUntil;
            $rows[] = [
                'tenant' => ['id' => $s->tenant->id, 'name' => $s->tenant->name, 'status' => $s->tenant->status],
                'plan' => ['code' => $s->plan->code],
                'subscriptionId' => $s->id,
                'overdueValue' => B::money2($o->getAttributes()['sum_value']),
                'oldestDueDate' => $minDue,
                'daysOverdue' => $days,
                'stage' => $stage,
                'stageLabel' => self::STAGE_LABEL[$stage] ?? (string) $stage,
                'nextAction' => $this->nextAction($s, $days, $p),
                'pausedUntil' => $paused && $paused->isFuture() ? $paused : null,
                'lastContactAt' => null,
            ];
        }
        $overdueCents = array_sum(array_map(static fn ($r) => B::cents($r['overdueValue']), $rows));
        if (Js::truthy($q['stage'] ?? null)) {
            $rows = array_values(array_filter($rows, static fn ($r) => (string) $r['stage'] === $q['stage']));
        }
        if (Js::truthy($q['plan'] ?? null)) {
            $codes = explode(',', $q['plan']);
            $rows = array_values(array_filter($rows, static fn ($r) => in_array($r['plan']['code'], $codes, true)));
        }
        if (Js::truthy($q['overdueRange'] ?? null)) {
            [$a, $b] = $q['overdueRange'] === '60+' ? [61, 1e9] : array_pad(array_map([Js::class, 'number'], explode('-', $q['overdueRange'])), 2, null);
            $rows = array_values(array_filter($rows, static fn ($r) => $r['daysOverdue'] >= $a && $r['daysOverdue'] <= ($b ?? 1e9)));
        }
        usort($rows, static fn ($a, $b) => $b['daysOverdue'] <=> $a['daysOverdue']);
        $contacts = AuditLog::admin()->whereIn('action', ['billing.dunning.stage', 'billing.invoice.resend'])->whereIn('tenantId', array_column(array_column($rows, 'tenant'), 'id'))
            ->orderBy('createdAt', 'desc')->get(['tenantId', 'createdAt']);
        foreach ($rows as &$r) {
            $r['lastContactAt'] = $contacts->firstWhere('tenantId', $r['tenant']['id'])?->createdAt;
        }
        unset($r);
        // Recuperada é a fatura paga depois de vencer; a paga em dia não conta.
        $recovered = PlatformInvoice::admin()->where('paidAt', '>=', Carbon::createFromTimestampMs(Js::now() - 30 * 86400000)->utc())->whereColumn('paidAt', '>', 'dueDate')
            ->whereIn('status', B::PAID_STATUSES)->sum('value');
        $kpis = [
            'overdueTotal' => Money::fromCents($overdueCents),
            'pastDueTenants' => Tenant::admin()->where('status', 'PAST_DUE')->whereNull('deletedAt')->count(),
            'suspendedDelinquency' => Tenant::admin()->where('status', 'SUSPENDED')->where('suspendedReason', 'DELINQUENCY')->whereNull('deletedAt')->count(),
            'recovered30d' => B::money2($recovered ?? 0),
        ];

        return ['data' => array_slice($rows, $skip, $take), 'page' => $page, 'pageSize' => $pageSize, 'total' => count($rows), 'kpis' => $kpis];
    }
}
