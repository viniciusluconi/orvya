<?php

namespace App\Modules\Support\Outreach;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use App\Core\Shared\Money;
use App\Core\Support\Phone;
use App\Models\AuditLog;
use App\Models\Membership;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Models\SupportConsent;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\SupportOutreach;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Subscription\DunningService;
use App\Modules\Subscription\InvoicesAdminService;
use App\Modules\Support\SupportChannels;
use App\Modules\Support\SupportConversationsService;
use App\Modules\Support\SupportIntents;
use App\Modules\Support\SupportTemplateChannel;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Mensagens automáticas (jornadas) pelo WhatsApp do Orvya: o agendador `support.outreach` (a cada 10 min, só no
 * horário de envio) acha quem deve receber cada jornada ligada, confere o consentimento do número, os limites de
 * frequência e a idempotência do gatilho, e envia o modelo aprovado com os botões de resposta rápida marcados
 * (`sup:out:<envio>:<ação>`), para o servidor saber o que cada toque pede.
 *
 * Regras que valem para todas as jornadas:
 * - Só para o celular da conta (confirmado ou não) de quem está ativo e não é da equipe da plataforma, e só com o aceite da
 *   finalidade (avisos da conta ou novidades) para aquele número.
 * - O mesmo gatilho (jornada, pessoa e fatura, dia ou período) sai uma vez: `dedupeKey` único, gravado antes do envio.
 * - No máximo `dailyLimit` mensagens automáticas por número por dia; marketing no máximo uma a cada
 *   `marketingEveryDays` dias e nunca no mesmo dia de outro aviso.
 * - Conversa com a equipe atendendo agora: espera a próxima rodada.
 * - Conversa que só tem avisos automáticos não entra na lista do Atendimento até a pessoa responder.
 */
class OutreachService
{
    public const CRON = 'support.outreach';

    public const JOB_WELCOME = 'support.outreach.welcome';

    /** O assistente recebe o aviso automático dos últimos dias como contexto. */
    public const RECENT_DAYS = 7;

    /** A resposta conta para o aviso até este prazo depois do envio. */
    public const REPLY_HOURS = 72;

    /** Reenvio da fatura por e-mail pelo botão: no máximo um a cada este prazo por fatura. */
    public const EMAIL_EVERY_HOURS = 6;

    /** Gatilhos com dia certo pegam o atraso do agendador em até este número de dias. */
    private const CATCH_UP_DAYS = 2;

    private const REACTIVATION_EVERY_DAYS = 60;

    public const OPTOUT_ALL_TEXT = 'Pronto: você não vai mais receber os avisos automáticos do *Orvya* neste número. Para voltar a receber, ative em Meu perfil › Notificações, no aplicativo. Se precisar de ajuda, é só escrever por aqui.';

    public const OPTOUT_MARKETING_TEXT = 'Pronto: você não vai mais receber novidades e ofertas do *Orvya* por aqui. Os avisos da sua conta continuam chegando, se estiverem ativos.';

    public const PAID_TEXT = 'Obrigado por avisar! Pagamentos por PIX e cartão costumam ser confirmados em poucos minutos; boleto, em até 3 dias úteis. Assim que a confirmação chegar, a fatura aparece como paga em Plano e assinatura. Se continuar em aberto depois disso, responda aqui que a equipe confere.';

    public function __construct(
        private OutreachSettings $settings,
        private OutreachConsent $consent,
        private SupportChannels $channels,
        private SupportConversationsService $conversations,
        private DunningService $dunning,
        private JobsService $jobs,
    ) {}

    private function channel(): ?SupportTemplateChannel
    {
        try {
            $channel = $this->channels->get('WHATSAPP');
        } catch (Throwable) {
            return null;
        }

        return $channel instanceof SupportTemplateChannel ? $channel : null;
    }

    // ---------------------------------------------------------------- rodada

    /**
     * Rodada do agendador. Fora do horário, desligadas ou com o canal fora: nada sai (e nada fica gravado, para a
     * próxima rodada tentar).
     *
     * @return array<string, mixed>
     */
    public function run(?Carbon $now = null): array
    {
        $now = ($now ?? Carbon::now())->copy();
        if (! $this->settings->enabled()) {
            return ['skipped' => 'desligadas'];
        }
        if ($issues = $this->settings->issues()) {
            return ['skipped' => $issues[0]];
        }
        if (! $this->settings->inWindow($now)) {
            return ['skipped' => 'fora do horário de envio'];
        }
        $lock = Cache::lock('support:outreach:run', 540);
        if (! $lock->get()) {
            return ['skipped' => 'outra rodada em andamento'];
        }
        try {
            return Ctx::asSystem(fn () => $this->round($now));
        } finally {
            $lock->release();
        }
    }

    /** @return array<string, mixed> */
    private function round(Carbon $now): array
    {
        $channel = $this->channel();
        $out = ['sent' => 0, 'failed' => 0, 'skipped' => 0, 'journeys' => []];
        if (! $channel) {
            return ['skipped' => 'canal indisponível'] + $out;
        }
        foreach (OutreachJourneys::JOURNEYS as $key => $j) {
            $cfg = $this->settings->journey($key);
            if (! $cfg['enabled']) {
                continue;
            }
            $template = $channel->namedTemplate($j['template']);
            if (! $template || $template['status'] !== 'APPROVED') {
                $out['journeys'][$key] = 'modelo não aprovado';

                continue;
            }
            $counts = ['sent' => 0, 'failed' => 0, 'skipped' => 0];
            try {
                foreach ($this->candidates($key, $cfg['days'], $now) as $candidate) {
                    $result = $this->deliver($channel, $key, $template, $candidate, $now);
                    if (isset($counts[$result])) {
                        $counts[$result]++;
                    }
                }
            } catch (Throwable $e) {
                Log::error("Mensagens automáticas: jornada {$key} falhou", ['error' => $e->getMessage()]);
                $out['journeys'][$key] = 'erro';

                continue;
            }
            foreach ($counts as $k => $n) {
                $out[$k] += $n;
            }
            $out['journeys'][$key] = $counts;
        }

        return $out;
    }

    /**
     * Boas-vindas logo depois do aceite no cadastro ou no app (job pela fila). Fora do horário ou desligadas, fica para o
     * agendador, que olha os aceites dos últimos dias.
     */
    public function welcomeNow(string $userId): string
    {
        if (! $this->settings->enabled() || $this->settings->issues() || ! $this->settings->inWindow() || ! $this->settings->journey('welcome')['enabled']) {
            return 'LATER';
        }
        $channel = $this->channel();
        $template = $channel?->namedTemplate(OutreachJourneys::JOURNEYS['welcome']['template']);
        if (! $channel || ! $template || $template['status'] !== 'APPROVED') {
            return 'LATER';
        }
        $user = User::admin()->where('id', $userId)->first();
        $candidate = $user ? $this->welcomeCandidate($user) : null;

        return $candidate ? strtoupper(Ctx::asSystem(fn () => $this->deliver($channel, 'welcome', $template, $candidate, Carbon::now()))) : 'SKIPPED';
    }

    /**
     * Cadastro concluído: o texto legal da tela de cadastro traz o aceite dos avisos da conta pelo WhatsApp. Grava o
     * aceite do celular informado (origem SIGNUP, sem passar por cima de uma decisão anterior do número, como um PARAR)
     * e pede as boas-vindas. Uma falha aqui nunca interrompe o cadastro.
     */
    public function signupConsent(string $userId): void
    {
        try {
            $user = User::admin()->where('id', $userId)->first();
            $phone = OutreachConsent::phoneOf($user);
            if ($user && $phone && $this->consent->set($phone, 'ACCOUNT', true, 'SIGNUP', $user->id, true)) {
                $this->queueWelcome($user->id);
            }
        } catch (Throwable $e) {
            Log::info('Mensagens automáticas: aceite do cadastro não gravado', ['error' => $e->getMessage()]);
        }
    }

    /** Pede as boas-vindas pela fila, sem travar quem acabou de aceitar. */
    public function queueWelcome(string $userId): void
    {
        try {
            $this->jobs->enqueue(self::JOB_WELCOME, ['userId' => $userId], ['jobId' => 'support-outreach-welcome-'.$userId, 'attempts' => 1]);
        } catch (Throwable $e) {
            Log::info('Mensagens automáticas: boas-vindas não enfileiradas', ['error' => $e->getMessage()]);
        }
    }

    // ---------------------------------------------------------------- envio

    /**
     * @param  array{id: string, name: string, status: string, category: string, buttons: list<array{index: int, type: string, text: string}>}  $template
     * @param  array{dedupe: string, userId: string, tenantId: ?string, invoiceId?: ?string, values: array<string, string>}  $candidate
     * @return string sent, failed, skipped ou none (não era hora ou não pode receber; nada gravado)
     */
    private function deliver(SupportTemplateChannel $channel, string $journey, array $template, array $candidate, Carbon $now): string
    {
        $user = User::admin()->where('id', $candidate['userId'])->first();
        $phone = OutreachConsent::phoneOf($user);
        $purpose = OutreachJourneys::JOURNEYS[$journey]['purpose'];
        if (! $phone || ! $this->consent->granted($phone, $purpose)) {
            return 'none';
        }
        if (SupportOutreach::admin()->where('dedupeKey', $candidate['dedupe'])->exists()) {
            return 'none';
        }
        $category = OutreachJourneys::category($journey);
        $s = $this->settings->get();
        $dayStart = $now->copy()->setTimezone(OutreachSettings::TZ)->startOfDay()->utc();
        $today = SupportOutreach::admin()->where('phone', $phone)->where('status', 'SENT')->where('createdAt', '>=', $dayStart)->count();
        $row = ['journey' => $journey, 'category' => $category, 'dedupeKey' => $candidate['dedupe'], 'phone' => $phone, 'userId' => $user->id, 'tenantId' => $candidate['tenantId'], 'invoiceId' => $candidate['invoiceId'] ?? null, 'templateName' => $template['name']];
        if ($category === 'MARKETING') {
            $recent = SupportOutreach::admin()->where('phone', $phone)->where('status', 'SENT')->where('category', 'MARKETING')->where('createdAt', '>=', $now->copy()->subDays($s['marketingEveryDays']))->exists();
            if ($today > 0 || $recent) {
                return 'none'; // marketing espera: outra rodada dentro da janela da jornada
            }
        } elseif ($today >= $s['dailyLimit']) {
            return $this->claim($row + ['status' => 'SKIPPED', 'reason' => "Limite de {$s['dailyLimit']} mensagens automáticas por dia para este número."]) ? 'skipped' : 'none';
        }
        $c = $this->conversations->start($phone);
        if ($c->mode === 'HUMAN' && $c->assignedToId) {
            $last = $this->conversations->lastTeamActivity($c);
            if ($last && $last->gt($now->copy()->subDay())) {
                return 'none'; // a equipe está conversando com a pessoa: o aviso espera
            }
        }
        $claimed = $this->claim($row + ['conversationId' => $c->id, 'status' => 'FAILED', 'reason' => 'Envio interrompido.']);
        if (! $claimed) {
            return 'none';
        }
        $payloads = [];
        foreach ($template['buttons'] as $b) {
            if ($b['type'] === 'QUICK_REPLY') {
                $payloads[$b['index']] = SupportIntents::OUTREACH_PREFIX.$claimed->id.':'.(OutreachJourneys::buttonAction($b['text']) ?? 'reply');
            }
        }
        try {
            $m = $channel->sendNamed($c, $template['name'], $candidate['values'], $payloads, ['author' => 'SYSTEM', 'senderId' => null, 'action' => 'outreach']);
        } catch (AppError $e) {
            $claimed->update(['status' => 'FAILED', 'reason' => mb_substr($e->getMessage(), 0, 300)]);

            return 'failed';
        }
        $failed = $m->status === 'failed';
        $claimed->update(['messageId' => $m->id, 'status' => $failed ? 'FAILED' : 'SENT', 'reason' => $failed ? mb_substr((string) ($m->error ?: 'A Meta não aceitou a mensagem.'), 0, 300) : null]);

        return $failed ? 'failed' : 'sent';
    }

    /**
     * Grava o envio antes de enviar (o índice único segura duas rodadas ao mesmo tempo). Null: já existia. Em
     * transação própria (ou savepoint): a colisão no índice não aborta quem chamou.
     *
     * @param  array<string, mixed>  $row
     */
    private function claim(array $row): ?SupportOutreach
    {
        try {
            return Db::adminTx(static fn () => SupportOutreach::admin()->create($row));
        } catch (UniqueConstraintViolationException) {
            return null;
        }
    }

    // ---------------------------------------------------------------- quem recebe

    /**
     * @param  list<int>|null  $days
     * @return list<array{dedupe: string, userId: string, tenantId: ?string, invoiceId?: ?string, values: array<string, string>}>
     */
    private function candidates(string $journey, ?array $days, Carbon $now): array
    {
        $today = $now->copy()->setTimezone(OutreachSettings::TZ)->format('Y-m-d');

        return match ($journey) {
            'welcome' => $this->welcomes($now),
            'trial_ending' => $this->trialEnding($days ?? [3, 1], $today),
            'invoice_due' => $this->invoicesDue('invoice_due', $days ?? [3], $today),
            'invoice_due_today' => $this->invoicesDue('invoice_due_today', [0], $today),
            'invoice_overdue', 'suspension_warning' => $this->overdue($journey, $today),
            'suspended' => $this->suspended($now),
            'payment_confirmed' => $this->paymentsConfirmed($now),
            'onboarding_tips' => $this->onboardingTips($days ?? [2], $today),
            'trial_offer' => $this->trialOffers($days ?? [1], $today),
            'reactivation' => $this->reactivation($days ?? [21], $now),
            'annual_plan' => $this->annualPlan($days ?? [90], $now),
            default => [],
        };
    }

    private static function firstName(User $u): string
    {
        $name = trim((string) ($u->nickname ?: $u->name));

        return trim(explode(' ', $name)[0] ?? '') ?: 'tudo bem';
    }

    /** Dia de Brasília (Y-m-d) de um instante. */
    private static function localDate(?Carbon $at): ?string
    {
        return $at?->copy()->setTimezone(OutreachSettings::TZ)->format('Y-m-d');
    }

    /** Começo do dia de Brasília (em UTC) de uma data Y-m-d. */
    private static function localStart(string $date): Carbon
    {
        return Carbon::parse($date.' 00:00:00', OutreachSettings::TZ)->utc();
    }

    private static function br(string $date): string
    {
        return implode('/', array_reverse(explode('-', $date)));
    }

    /** Valor em reais com espaço comum (o formatador usa o espaço inseparável). */
    private static function money(mixed $value): string
    {
        return str_replace(["\u{00A0}", "\u{202F}"], ' ', Money::formatBRL((string) $value));
    }

    /**
     * Administradores ativos (titular e quem administra) por escritório, sem os clientes do portal.
     *
     * @param  list<string>  $tenantIds
     * @return array<string, list<User>>
     */
    private function admins(array $tenantIds): array
    {
        return $this->members($tenantIds, true);
    }

    /**
     * @param  list<string>  $tenantIds
     * @return array<string, list<User>>
     */
    private function members(array $tenantIds, bool $adminsOnly = false): array
    {
        $tenantIds = array_values(array_unique($tenantIds));
        if (! $tenantIds) {
            return [];
        }
        $owners = Tenant::admin()->whereIn('id', $tenantIds)->pluck('ownerUserId', 'id')->all();
        $rows = Membership::admin()->with('user')->whereIn('tenantId', $tenantIds)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->get(['tenantId', 'userId', 'isAdmin']);
        $out = [];
        foreach ($rows as $m) {
            if (! $m->user || ($adminsOnly && ! $m->isAdmin && ($owners[$m->tenantId] ?? null) !== $m->userId)) {
                continue;
            }
            if (OutreachConsent::phoneOf($m->user)) {
                $out[$m->tenantId][] = $m->user;
            }
        }

        return $out;
    }

    /**
     * Um candidato por administrador de cada escritório (quem chama completa a chave do gatilho).
     *
     * @param  iterable<Tenant>  $tenants
     * @param  callable(Tenant): array<string, string>  $values
     * @return list<array{dedupe: string, userId: string, tenantId: string, values: array<string, string>}>
     */
    private function forAdmins(iterable $tenants, callable $values): array
    {
        $list = [];
        $byId = [];
        foreach ($tenants as $t) {
            $byId[$t->id] = $t;
        }
        $admins = $this->admins(array_keys($byId));
        foreach ($byId as $id => $t) {
            foreach ($admins[$id] ?? [] as $u) {
                $list[] = ['dedupe' => '', 'userId' => $u->id, 'tenantId' => (string) $id, 'values' => ['nome' => self::firstName($u), 'escritorio' => (string) $t->name] + $values($t)];
            }
        }

        return $list;
    }

    // Conta e cobrança --------------------------------------------------------------------------------------------

    /** Aceites de avisos da conta dados pelo app nos últimos 3 dias que ainda não receberam as boas-vindas. */
    private function welcomes(Carbon $now): array
    {
        $out = [];
        $rows = SupportConsent::admin()->where('purpose', 'ACCOUNT')->where('granted', true)->whereIn('source', ['SIGNUP', 'APP'])->whereNotNull('userId')
            ->where('changedAt', '>=', $now->copy()->subDays(3))->orderBy('changedAt')->limit(500)->get(['userId', 'phone']);
        foreach ($rows as $r) {
            $user = User::admin()->where('id', $r->userId)->first();
            if ($user && OutreachConsent::phoneOf($user) === $r->phone && ($c = $this->welcomeCandidate($user))) {
                $out[] = $c;
            }
        }

        return $out;
    }

    /** @return array<string, mixed>|null */
    private function welcomeCandidate(User $user): ?array
    {
        $phone = OutreachConsent::phoneOf($user);
        if (! $phone) {
            return null;
        }
        $m = Membership::admin()->with('tenant')->where('userId', $user->id)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('tenant', static fn ($q) => $q->whereNull('deletedAt'))->orderByRaw('CASE WHEN "tenantId" = ? THEN 0 ELSE 1 END', [(string) $user->lastTenantId])->first();
        if (! $m || ! $m->tenant) {
            return null;
        }

        return ['dedupe' => 'welcome:'.$phone, 'userId' => $user->id, 'tenantId' => $m->tenantId, 'values' => ['nome' => self::firstName($user), 'escritorio' => (string) $m->tenant->name]];
    }

    /** @param list<int> $days */
    private function trialEnding(array $days, string $today): array
    {
        $out = [];
        foreach ($days as $d) {
            $target = B::addDaysIso($today, $d);
            $tenants = Tenant::admin()->with('subscription')->where('status', 'TRIAL')->whereNull('deletedAt')
                ->whereBetween('trialEndsAt', [self::localStart($target), self::localStart(B::addDaysIso($target, 1))->subMilli()])->get();
            $tenants = $tenants->filter(static fn (Tenant $t) => ! $t->subscription || $t->subscription->status === 'TRIAL');
            foreach ($this->forAdmins($tenants, static fn (Tenant $t) => ['data' => self::br((string) self::localDate($t->trialEndsAt))]) as $c) {
                $c['dedupe'] = "trial_ending:{$c['tenantId']}:{$d}:{$c['userId']}";
                $out[] = $c;
            }
        }

        return $out;
    }

    /** Faturas por PIX ou boleto em aberto que vencem daqui a $days dias (0 = hoje). @param list<int> $days */
    private function invoicesDue(string $journey, array $days, string $today): array
    {
        $out = [];
        foreach ($days as $d) {
            $iso = B::addDaysIso($today, $d);
            $invoices = PlatformInvoice::admin()->with('subscription.tenant')->where('status', 'PENDING')
                ->where('dueDate', '>=', B::dateOf($iso))->where('dueDate', '<', B::dateOf(B::addDaysIso($iso, 1)))
                ->where(static fn ($q) => $q->whereNull('billingType')->orWhereIn('billingType', ['BOLETO', 'PIX', 'UNDEFINED']))->get();
            foreach ($invoices as $inv) {
                $s = $inv->subscription;
                if (! $s || $s->isComplimentary || ! $s->tenant || $s->tenant->deletedAt) {
                    continue;
                }
                foreach ($this->admins([$s->tenantId])[$s->tenantId] ?? [] as $u) {
                    $out[] = [
                        'dedupe' => $journey === 'invoice_due' ? "invoice_due:{$inv->id}:{$d}:{$u->id}" : "invoice_due_today:{$inv->id}:{$u->id}",
                        'userId' => $u->id, 'tenantId' => $s->tenantId, 'invoiceId' => $inv->id,
                        'values' => ['nome' => self::firstName($u), 'escritorio' => (string) $s->tenant->name, 'valor' => self::money($inv->value), 'vencimento' => B::brDate($inv->dueDate)],
                    ];
                }
            }
        }

        return $out;
    }

    /**
     * Faturas vencidas nos dias dos avisos da régua (os três primeiros dias de `overdueNoticeDays`). Com a régua
     * ligada e três avisos, o terceiro sai como aviso de suspensão (com a data da suspensão); antes, como fatura em
     * atraso. Fica só o aviso do estágio atual (o agendador que ficou parado não manda os anteriores).
     */
    private function overdue(string $journey, string $today): array
    {
        $p = $this->dunning->policy();
        $notices = array_values(array_unique(array_map('intval', (array) ($p['overdueNoticeDays'] ?? []))));
        sort($notices);
        $notices = array_slice($notices, 0, 3);
        $warnDay = count($notices) === 3 && $p['enabled'] ? $notices[2] : null;
        $regular = $warnDay !== null ? array_slice($notices, 0, 2) : $notices;
        if (($journey === 'suspension_warning' && $warnDay === null) || ($journey === 'invoice_overdue' && ! $regular)) {
            return [];
        }
        $todayDate = B::dateOf($today);
        $oldest = B::dateOf(B::addDaysIso($today, -((int) $p['suspendAfterDays'] + 30)));
        $invoices = PlatformInvoice::admin()->with('subscription.tenant')->where('status', 'OVERDUE')->where('dueDate', '>=', $oldest)->orderBy('dueDate')->get();
        $out = [];
        foreach ($invoices as $inv) {
            $s = $inv->subscription;
            $t = $s?->tenant;
            if (! $s || ! $t || $t->deletedAt || ($p['skipComplimentary'] && $s->isComplimentary) || $t->status === 'SUSPENDED' || ($t->dunningPausedUntil && $t->dunningPausedUntil->isFuture())) {
                continue;
            }
            $late = B::daysBetween($inv->dueDate, $todayDate);
            if ($journey === 'suspension_warning') {
                if ($late < $warnDay || $late >= (int) $p['suspendAfterDays'] || $late - $warnDay > self::CATCH_UP_DAYS) {
                    continue;
                }
                $stage = 'aviso';
                $extra = ['data' => B::brDate($inv->dueDate->copy()->addDays((int) $p['suspendAfterDays']))];
            } else {
                $stageDay = null;
                foreach ($regular as $d) {
                    if ($late >= $d) {
                        $stageDay = $d;
                    }
                }
                if ($stageDay === null || ($warnDay !== null && $late >= $warnDay) || $late - $stageDay > self::CATCH_UP_DAYS) {
                    continue;
                }
                $stage = (string) $stageDay;
                $extra = [];
            }
            foreach ($this->admins([$s->tenantId])[$s->tenantId] ?? [] as $u) {
                $out[] = [
                    'dedupe' => "{$journey}:{$inv->id}:{$stage}:{$u->id}",
                    'userId' => $u->id, 'tenantId' => $s->tenantId, 'invoiceId' => $inv->id,
                    'values' => ['nome' => self::firstName($u), 'escritorio' => (string) $t->name, 'valor' => self::money($inv->value), 'vencimento' => B::brDate($inv->dueDate)] + $extra,
                ];
            }
        }

        return $out;
    }

    /** Escritórios suspensos pela régua nos últimos dias. */
    private function suspended(Carbon $now): array
    {
        $tenants = Tenant::admin()->where('status', 'SUSPENDED')->where('suspendedReason', 'DELINQUENCY')->whereNull('deletedAt')
            ->where('suspendedAt', '>=', $now->copy()->subDays(self::CATCH_UP_DAYS + 1))->get();
        $out = [];
        foreach ($tenants as $t) {
            $inv = PlatformInvoice::admin()->where('tenantId', $t->id)->where('status', 'OVERDUE')->orderBy('dueDate')->first();
            if (! $inv) {
                continue;
            }
            foreach ($this->admins([$t->id])[$t->id] ?? [] as $u) {
                $out[] = [
                    'dedupe' => 'suspended:'.$t->id.':'.self::localDate($t->suspendedAt).':'.$u->id,
                    'userId' => $u->id, 'tenantId' => $t->id, 'invoiceId' => $inv->id,
                    'values' => ['nome' => self::firstName($u), 'escritorio' => (string) $t->name, 'valor' => self::money($inv->value), 'vencimento' => B::brDate($inv->dueDate)],
                ];
            }
        }

        return $out;
    }

    /** Faturas pagas depois do vencimento nos últimos dias (regularização). */
    private function paymentsConfirmed(Carbon $now): array
    {
        $invoices = PlatformInvoice::admin()->with('subscription.tenant')->whereIn('status', B::PAID_STATUSES)->where('paidAt', '>=', $now->copy()->subDays(self::CATCH_UP_DAYS))->get();
        $out = [];
        foreach ($invoices as $inv) {
            $t = $inv->subscription?->tenant;
            if (! $t || $t->deletedAt || ! $inv->paidAt || (string) self::localDate($inv->paidAt) <= (string) B::isoOf($inv->dueDate)) {
                continue;
            }
            foreach ($this->admins([$t->id])[$t->id] ?? [] as $u) {
                $out[] = [
                    'dedupe' => "payment_confirmed:{$inv->id}:{$u->id}",
                    'userId' => $u->id, 'tenantId' => $t->id, 'invoiceId' => $inv->id,
                    'values' => ['nome' => self::firstName($u), 'escritorio' => (string) $t->name, 'valor' => self::money($inv->value)],
                ];
            }
        }

        return $out;
    }

    // Relacionamento e marketing ---------------------------------------------------------------------------------

    /** Escritórios em teste cadastrados há $d dias (com folga para o agendador): todos da equipe. @param list<int> $days */
    private function onboardingTips(array $days, string $today): array
    {
        $out = [];
        foreach ($days as $d) {
            $from = self::localStart(B::addDaysIso($today, -$d - self::CATCH_UP_DAYS));
            $to = self::localStart(B::addDaysIso($today, -$d + 1));
            $tenants = Tenant::admin()->where('status', 'TRIAL')->whereNull('deletedAt')->whereBetween('createdAt', [$from, $to->copy()->subMilli()])->get(['id', 'name']);
            $members = $this->members($tenants->pluck('id')->all());
            foreach ($tenants as $t) {
                foreach ($members[$t->id] ?? [] as $u) {
                    $out[] = ['dedupe' => 'onboarding_tips:'.$u->id, 'userId' => $u->id, 'tenantId' => $t->id, 'values' => ['nome' => self::firstName($u), 'escritorio' => (string) $t->name]];
                }
            }
        }

        return $out;
    }

    /** Teste encerrado há $d dias sem assinatura. @param list<int> $days */
    private function trialOffers(array $days, string $today): array
    {
        $out = [];
        foreach ($days as $d) {
            $from = self::localStart(B::addDaysIso($today, -$d - self::CATCH_UP_DAYS));
            $to = self::localStart(B::addDaysIso($today, -$d + 1));
            $tenants = Tenant::admin()->with('subscription')->whereNull('deletedAt')->whereBetween('trialEndsAt', [$from, $to->copy()->subMilli()])
                ->where(static fn ($q) => $q->where('status', 'TRIAL')->orWhere(static fn ($w) => $w->where('status', 'SUSPENDED')->where('suspendedReason', 'TRIAL_EXPIRED')))->get();
            $tenants = $tenants->filter(static fn (Tenant $t) => ! $t->subscription || $t->subscription->status === 'TRIAL');
            foreach ($this->forAdmins($tenants, static fn () => []) as $c) {
                $c['dedupe'] = "trial_offer:{$c['tenantId']}:{$c['userId']}";
                $out[] = $c;
            }
        }

        return $out;
    }

    /**
     * Quem aceitou novidades e não entra há $days[0] dias (até 60 dias além disso), num escritório ativo e em dia; no
     * máximo uma vez a cada 60 dias.
     *
     * @param  list<int>  $days
     */
    private function reactivation(array $days, Carbon $now): array
    {
        $d = $days[0] ?? 21;
        $phones = SupportConsent::admin()->where('purpose', 'MARKETING')->where('granted', true)->pluck('phone')->all();
        $variants = [];
        foreach ($phones as $p) {
            foreach (Phone::variants($p) as $v) {
                $variants[] = $v;
            }
        }
        if (! $variants) {
            return [];
        }
        $users = User::admin()->whereIn('phone', array_values(array_unique($variants)))->where('isActive', true)->where('platformRole', 'NONE')
            ->where('lastLoginAt', '<', $now->copy()->subDays($d))->where('lastLoginAt', '>=', $now->copy()->subDays($d + self::REACTIVATION_EVERY_DAYS))->get();
        $out = [];
        foreach ($users as $u) {
            $phone = OutreachConsent::phoneOf($u);
            if (! $phone || SupportOutreach::admin()->where('phone', $phone)->where('journey', 'reactivation')->where('createdAt', '>=', $now->copy()->subDays(self::REACTIVATION_EVERY_DAYS))->exists()) {
                continue;
            }
            $m = Membership::admin()->with('tenant')->where('userId', $u->id)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
                ->whereHas('tenant', static fn ($q) => $q->where('status', 'ACTIVE')->whereNull('deletedAt'))->first();
            if (! $m || PlatformInvoice::admin()->where('tenantId', $m->tenantId)->where('status', 'OVERDUE')->exists()) {
                continue;
            }
            $out[] = ['dedupe' => 'reactivation:'.$u->id.':'.self::localDate($u->lastLoginAt), 'userId' => $u->id, 'tenantId' => $m->tenantId, 'values' => ['nome' => self::firstName($u), 'escritorio' => (string) $m->tenant?->name]];
        }

        return $out;
    }

    /** Assinatura mensal ativa há $days[0] dias, em dia. @param list<int> $days */
    private function annualPlan(array $days, Carbon $now): array
    {
        $d = $days[0] ?? 90;
        $subs = Subscription::admin()->with('tenant')->where('status', 'ACTIVE')->where('cycle', 'MONTHLY')->where('isComplimentary', false)
            ->where('createdAt', '<=', $now->copy()->subDays($d))->get();
        $tenants = [];
        foreach ($subs as $s) {
            $t = $s->tenant;
            if ($t && $t->status === 'ACTIVE' && ! $t->deletedAt && ! PlatformInvoice::admin()->where('subscriptionId', $s->id)->where('status', 'OVERDUE')->exists()) {
                $tenants[] = $t;
            }
        }
        $out = [];
        foreach ($this->forAdmins($tenants, static fn () => []) as $c) {
            $c['dedupe'] = "annual_plan:{$c['tenantId']}:{$c['userId']}";
            $out[] = $c;
        }

        return $out;
    }

    // ---------------------------------------------------------------- respostas da pessoa

    /**
     * Envio a que o botão aponta, desta conversa (o servidor confere: payload de outra conversa não vale).
     */
    public function find(SupportConversation $c, string $outreachId): ?SupportOutreach
    {
        return SupportOutreach::admin()->where('id', $outreachId)->where('conversationId', $c->id)->first();
    }

    /**
     * A pessoa respondeu: o toque no botão marca o envio dele; outra mensagem marca o último aviso enviado nesta
     * conversa nas últimas REPLY_HOURS horas (para os números da tela).
     */
    public function noteReply(SupportConversation $c, ?SupportOutreach $o, string $reply): void
    {
        $o ??= SupportOutreach::admin()->where('conversationId', $c->id)->where('status', 'SENT')->whereNull('repliedAt')
            ->where('createdAt', '>=', Carbon::now()->subHours(self::REPLY_HOURS))->orderByDesc('createdAt')->first();
        if ($o && ! $o->repliedAt) {
            $o->update(['repliedAt' => Carbon::now(), 'reply' => $reply]);
        } elseif ($o && $reply !== 'text' && $o->reply !== $reply) {
            $o->update(['reply' => $reply]);
        }
    }

    /**
     * Botão "Receber por e-mail": a fatura do aviso vai de novo para os e-mails de cobrança do escritório (o mesmo envio
     * do "Reenviar fatura" do Super Admin). Nada da fatura aparece na conversa. Devolve o texto para a pessoa.
     */
    public function emailInvoice(SupportConversation $c, ?SupportOutreach $o): string
    {
        $inv = $o?->invoiceId ? PlatformInvoice::admin()->where('id', $o->invoiceId)->first() : null;
        if (! $o || ! $inv) {
            return 'Não encontrei a fatura deste aviso. Confira em Plano e assinatura, no aplicativo, ou responda aqui para falar com a equipe.';
        }
        if (B::isPaid($inv->status)) {
            return 'Essa fatura já consta como paga. Obrigado!';
        }
        if (! B::isOpen($inv->status)) {
            return 'Essa fatura não está mais em aberto. Confira a situação em Plano e assinatura, no aplicativo.';
        }
        // Reenvio recente (por este botão, por outro aviso ou pelo Super Admin): a auditoria do reenvio é a referência.
        if (AuditLog::admin()->where('action', 'billing.invoice.resend')->where('entityId', $inv->id)->where('createdAt', '>=', Carbon::now()->subHours(self::EMAIL_EVERY_HOURS))->exists()) {
            return 'A fatura já foi reenviada há pouco para os e-mails de cobrança do escritório. Confira também a caixa de spam.';
        }
        try {
            Ctx::asSystem(static fn () => app(InvoicesAdminService::class)->resend($inv->id));
        } catch (AppError $e) {
            Log::info('Mensagens automáticas: fatura não reenviada pelo botão', ['outreach' => $o->id, 'code' => $e->getCode()]);

            return 'Não consegui reenviar a fatura agora. Ela continua disponível em Plano e assinatura, no aplicativo; se preferir, responda aqui para falar com a equipe.';
        }

        return 'Pronto: enviamos a fatura para os e-mails de cobrança do escritório. Pode levar alguns minutos para chegar.';
    }

    /**
     * A pessoa pediu para parar (PARAR, o botão de parar, a IA ou a equipe): grava a recusa do número.
     *
     * @return list<string> finalidades que mudaram
     */
    public function optOut(SupportConversation $c, bool $marketingOnly, string $source = 'WHATSAPP'): array
    {
        $phone = $c->contact()->first()?->phone;

        return $phone ? $this->consent->optOut($phone, $marketingOnly ? ['MARKETING'] : OutreachConsent::PURPOSES, $source) : [];
    }

    /**
     * Aviso automático recente desta conversa, para o contexto do assistente.
     *
     * @return array{journey: string, label: string, at: Carbon, reply: ?string}|null
     */
    public function recent(SupportConversation $c): ?array
    {
        $o = SupportOutreach::admin()->where('conversationId', $c->id)->where('status', 'SENT')->where('createdAt', '>=', Carbon::now()->subDays(self::RECENT_DAYS))->orderByDesc('createdAt')->first();

        return $o ? ['journey' => $o->journey, 'label' => OutreachJourneys::label($o->journey), 'at' => $o->createdAt, 'reply' => $o->reply] : null;
    }

    // ---------------------------------------------------------------- tela

    /**
     * Números dos últimos $days dias por jornada: enviadas, entregues, lidas, respondidas, falhas e puladas.
     *
     * @return array<string, array{sent: int, delivered: int, read: int, replied: int, failed: int, skipped: int}>
     */
    public function stats(int $days = 30): array
    {
        $since = Carbon::now()->subDays($days);
        $rows = SupportOutreach::admin()->leftJoin('SupportMessage as m', 'm.id', '=', 'SupportOutreach.messageId')
            ->where('SupportOutreach.createdAt', '>=', $since)
            ->groupBy('SupportOutreach.journey')
            ->selectRaw('"SupportOutreach"."journey" AS journey')
            ->selectRaw('COUNT(*) FILTER (WHERE "SupportOutreach"."status" = \'SENT\') AS sent')
            ->selectRaw('COUNT(*) FILTER (WHERE "SupportOutreach"."status" = \'SENT\' AND (m."deliveredAt" IS NOT NULL OR m."readAt" IS NOT NULL)) AS delivered')
            ->selectRaw('COUNT(*) FILTER (WHERE "SupportOutreach"."status" = \'SENT\' AND m."readAt" IS NOT NULL) AS read')
            ->selectRaw('COUNT(*) FILTER (WHERE "SupportOutreach"."repliedAt" IS NOT NULL) AS replied')
            ->selectRaw('COUNT(*) FILTER (WHERE "SupportOutreach"."status" = \'FAILED\' OR m."status" = \'failed\') AS failed')
            ->selectRaw('COUNT(*) FILTER (WHERE "SupportOutreach"."status" = \'SKIPPED\') AS skipped')
            ->get();
        $out = [];
        foreach (array_keys(OutreachJourneys::JOURNEYS) as $key) {
            $out[$key] = ['sent' => 0, 'delivered' => 0, 'read' => 0, 'replied' => 0, 'failed' => 0, 'skipped' => 0];
        }
        foreach ($rows as $r) {
            $a = $r->getAttributes();
            if (isset($out[$a['journey']])) {
                foreach (array_keys($out[$a['journey']]) as $k) {
                    $out[$a['journey']][$k] = (int) $a[$k];
                }
            }
        }

        return $out;
    }

    /**
     * Últimos envios, com a situação da mensagem na Meta, a pessoa e o escritório.
     *
     * @return list<array<string, mixed>>
     */
    public function recentSends(?string $journey = null, int $limit = 50): array
    {
        $rows = SupportOutreach::admin()->when($journey, static fn ($q) => $q->where('journey', $journey))->orderByDesc('createdAt')->limit($limit)->get();
        $messages = SupportMessage::admin()->whereIn('id', $rows->pluck('messageId')->filter()->all())->get(['id', 'status', 'error', 'deliveredAt', 'readAt'])->keyBy('id');
        $users = User::admin()->whereIn('id', $rows->pluck('userId')->filter()->unique()->all())->get(['id', 'name'])->keyBy('id');
        $tenants = Tenant::admin()->whereIn('id', $rows->pluck('tenantId')->filter()->unique()->all())->get(['id', 'name'])->keyBy('id');

        return $rows->map(static function (SupportOutreach $o) use ($messages, $users, $tenants) {
            $m = $o->messageId ? ($messages[$o->messageId] ?? null) : null;
            $delivery = match (true) {
                $o->status !== 'SENT' => $o->status === 'SKIPPED' ? 'skipped' : 'failed',
                $m === null => 'sent',
                $m->status === 'failed' => 'failed',
                (bool) $m->readAt => 'read',
                (bool) $m->deliveredAt => 'delivered',
                default => 'sent',
            };

            return [
                'id' => $o->id,
                'journey' => $o->journey,
                'journeyLabel' => OutreachJourneys::label($o->journey),
                'category' => $o->category,
                'at' => $o->createdAt,
                'person' => $o->userId ? ($users[$o->userId]->name ?? null) : null,
                'phone' => Phone::maskE164($o->phone),
                'tenant' => $o->tenantId ? ($tenants[$o->tenantId]->name ?? null) : null,
                'status' => $delivery,
                'reason' => $o->status === 'SENT' && $m?->status === 'failed' ? $m->error : $o->reason,
                'reply' => $o->reply,
                'repliedAt' => $o->repliedAt,
                'conversationId' => $o->conversationId,
            ];
        })->values()->all();
    }
}
