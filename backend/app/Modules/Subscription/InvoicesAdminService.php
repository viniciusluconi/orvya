<?php

namespace App\Modules\Subscription;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\AuditLog;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\User;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\SimulatedAsaasGateway;
use App\Modules\Asaas\TenantAsaasService;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Cobranças da plataforma no Super Admin (doc 06 §A.9.2–A.9.4, §A.12.1). */
class InvoicesAdminService
{
    /** Passado este prazo sem a cobrança aparecer no provedor, a emissão não aconteceu. */
    public const ISSUANCE_WINDOW_MINUTES = 10;

    public function __construct(
        private AuditService $audit,
        private SubscriptionService $subs,
        private MailService $mail,
        private TenantLifecycleService $lifecycle,
        private JobsService $jobs,
    ) {}

    private function asaas(): AsaasService
    {
        return app(AsaasService::class);
    }

    private static function csvCell(mixed $v): string
    {
        $s = $v === null ? '' : (is_bool($v) ? ($v ? 'true' : 'false') : (string) $v);
        // Evita fórmulas ao abrir no Excel (CSV injection); valores numéricos, como "-12,50", seguem numéricos.
        $safe = preg_match('/^[=+\-@\t\r\n]/', $s) && ! preg_match('/^[+-]?\d[\d.,]*$/D', $s) ? "'$s" : $s;

        return preg_match('/[;"\n\r]/', $safe) ? '"'.str_replace('"', '""', $safe).'"' : $safe;
    }

    /** @param list<string> $header @param list<list<mixed>> $rows */
    public static function toCsv(array $header, array $rows): string
    {
        return "\u{FEFF}".implode("\r\n", array_map(static fn ($r) => implode(';', array_map([self::class, 'csvCell'], $r)), [$header, ...$rows]));
    }

    public static function brDate(mixed $d): string
    {
        return B::brDate($d);
    }

    public static function brDateTime(?Carbon $d): string
    {
        return $d ? $d->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y H:i') : '';
    }

    public static function brNum(mixed $v): string
    {
        return $v === null ? '' : str_replace('.', ',', B::fixed2($v));
    }

    /** O mesmo rótulo da tela (`invoiceBillingTypeLabel`): `UNDEFINED` é a fatura paga na página do provedor. */
    public static function billingTypeLabel(?string $type): string
    {
        return Schemas::BILLING_TYPE_LABEL[$type ?? ''] ?? ($type === 'UNDEFINED' ? 'Página de pagamento' : (string) $type);
    }

    /** @param array<string, string> $q */
    private function where(Builder $w, array $q): Builder
    {
        $list = static fn (?string $v) => Js::truthy($v) ? array_values(array_filter(explode(',', $v), static fn ($x) => $x !== '')) : null;
        $st = $list($q['status'] ?? null);
        if ($st !== null) {
            $expanded = [];
            foreach ($st as $s) {
                array_push($expanded, ...($s === 'OPEN' ? B::OPEN_STATUSES : ($s === 'PAID' ? B::PAID_STATUSES : [$s])));
            }
            $w->whereIn('status', $expanded);
        }
        if (Js::truthy($q['tenantId'] ?? null)) {
            $w->where('tenantId', $q['tenantId']);
        }
        $billingType = $list($q['billingType'] ?? null);
        if ($billingType !== null) {
            $w->whereIn('billingType', $billingType);
        }
        $kind = $list($q['kind'] ?? null);
        if ($kind !== null) {
            $w->whereIn('kind', $kind);
        }
        $plan = $list($q['plan'] ?? null);
        if ($plan !== null) {
            $w->whereHas('subscription.plan', static fn ($p) => $p->whereIn('code', $plan));
        }
        foreach (['dueFrom' => ['dueDate', '>='], 'dueTo' => ['dueDate', '<='], 'paidFrom' => ['paidAt', '>='], 'paidTo' => ['paidAt', '<']] as $key => [$column, $operator]) {
            $day = B::filterDate($q[$key] ?? null);
            if ($day) {
                $w->where($column, $operator, $key === 'paidTo' ? $day->addDay() : $day);
            }
        }
        $term = isset($q['q']) ? Js::trim($q['q']) : '';
        if (Js::length($term) >= 2) {
            $like = '%'.Db::likeEscape($term).'%';
            $w->where(static fn ($o) => $o->where('asaasPaymentId', 'like', $like)->orWhere('id', $term)->orWhereRaw(Db::textLike('description'), [$like])
                ->orWhereHas('subscription.tenant', static fn ($t) => $t->whereRaw(Db::textLike('name'), [$like])));
        }

        return $w;
    }

    /** @param array<string, string> $q */
    public function list(array $q): array
    {
        ['page' => $page, 'pageSize' => $pageSize, 'skip' => $skip, 'take' => $take] = Pagination::adminPaging($q);
        $orderBy = Pagination::parseSort($q['sort'] ?? null, ['dueDate', 'value', 'paidAt', 'createdAt', 'status'], ['dueDate' => 'desc']);
        $rows = $this->where(PlatformInvoice::admin()->with(['subscription.tenant:id,name']), $q);
        foreach ($orderBy as $column => $direction) {
            $rows->orderBy($column, $direction);
        }
        $rows = $rows->offset($skip)->limit($take)->get();
        $total = $this->where(PlatformInvoice::admin(), $q)->count();
        // A cancelada não foi cobrada (contratação desistida, emissão recusada).
        $gross = $this->where(PlatformInvoice::admin(), $q)->where('status', '!=', 'CANCELED')->sum('value');
        // Pago de fato: o recebido em dinheiro pode ser outro valor, e o estornado sai, como em MetricsService::received.
        $paid = $this->where(PlatformInvoice::admin(), $q)->whereIn('status', B::PAID_STATUSES)->sum(Database::raw('COALESCE("receivedValue", "value") - "refundedValue"'));
        $open = $this->where(PlatformInvoice::admin(), $q)->whereIn('status', B::OPEN_STATUSES)->sum('value');
        $mode = $this->asaas()->platformConfig()['mode'];

        return [
            'data' => $rows->map(static fn (PlatformInvoice $r) => SubscriptionService::invoiceView($r, $mode, $r->subscription?->tenant))->values()->all(),
            'page' => $page, 'pageSize' => $pageSize, 'total' => $total,
            'totals' => ['gross' => B::money2($gross ?? 0), 'paid' => B::money2($paid ?? 0), 'open' => B::money2($open ?? 0)],
            'mode' => $mode,
        ];
    }

    /** @param array<string, string> $q */
    public function csv(array $q): string
    {
        $total = $this->where(PlatformInvoice::admin(), $q)->count();
        if ($total > 100000) {
            throw Errors::rule('EXPORT_TOO_LARGE', 'Refine os filtros (máx. 100.000 linhas).');
        }
        $rows = $this->where(PlatformInvoice::admin()->with('subscription.tenant:id,name'), $q)->orderBy('dueDate', 'desc')->get();

        return self::toCsv(
            ['Vencimento', 'Escritório', 'Descrição', 'Tipo', 'Valor', 'Líquido', 'Status', 'Forma', 'Pago em', 'ID no provedor'],
            $rows->map(static fn (PlatformInvoice $r) => [self::brDate($r->dueDate), $r->subscription?->tenant?->name, $r->description, Schemas::INVOICE_KIND_LABEL[$r->kind] ?? $r->kind, self::brNum($r->value), self::brNum($r->netValue), Schemas::INVOICE_STATUS_LABEL[$r->status] ?? $r->status, self::billingTypeLabel($r->billingType), self::brDate($r->paidAt), $r->asaasPaymentId])->values()->all(),
        );
    }

    public function tenantOf(string $id): string
    {
        return $this->find($id)->tenantId;
    }

    private function find(string $id): PlatformInvoice
    {
        $inv = PlatformInvoice::admin()->with(['subscription.tenant:id,name', 'subscription.plan:id,code,name'])->find($id);
        if (! $inv) {
            throw Errors::notFound('Fatura não encontrada.', 'INVOICE_NOT_FOUND');
        }

        return $inv;
    }

    public function detail(string $id): array
    {
        $inv = $this->find($id);
        $mode = $this->asaas()->platformConfig()['mode'];
        $events = Js::truthy($inv->asaasPaymentId) ? WebhookEvent::admin()->where('paymentRef', $inv->asaasPaymentId)->where('scope', 'PLATFORM')->orderBy('receivedAt')->get() : collect();
        $audits = AuditLog::admin()->where('entity', 'PlatformInvoice')->where('entityId', $id)->orderBy('createdAt')->get();
        $actors = User::admin()->whereIn('id', $audits->pluck('actorId')->filter()->values()->all())->get(['id', 'name'])->keyBy('id');
        $timeline = [];
        foreach ($events as $e) {
            $timeline[] = ['at' => $e->receivedAt, 'kind' => 'WEBHOOK', 'label' => $e->eventType, 'status' => $e->status, 'eventId' => $e->id, 'provider' => $e->provider];
        }
        foreach ($audits as $a) {
            $timeline[] = ['at' => $a->createdAt, 'kind' => 'AUDIT', 'label' => $a->action, 'actorName' => ($actors[$a->actorId] ?? null)?->name ?? 'Sistema', 'reason' => $a->reason];
        }
        usort($timeline, static fn ($a, $b) => $a['at']->getTimestampMs() <=> $b['at']->getTimestampMs());
        $sub = $inv->subscription;

        return [
            'invoice' => SubscriptionService::invoiceView($inv, $mode, $sub->tenant),
            'subscription' => ['id' => $sub->id, 'status' => $sub->status, 'plan' => $sub->plan ? ['id' => $sub->plan->id, 'code' => $sub->plan->code, 'name' => $sub->plan->name] : null, 'cycle' => $sub->cycle, 'asaasSubscriptionId' => $sub->asaasSubscriptionId],
            'timeline' => $timeline,
            'mode' => $mode,
        ];
    }

    /** Aplica o resultado de uma ação no Asaas como evento sintético no pipeline único (mesma regra de negócio). @param array<string, mixed> $payment */
    private function applyLocal(string $event, array $payment, string $provider = 'ASAAS_RECONCILE'): mixed
    {
        $r = app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'provider' => $provider, 'payload' => TenantAsaasService::simulatedPayload($event, $payment, $provider === 'ASAAS_SIMULATED' ? 'evt_sim' : 'evt_local')], ['inline' => 'await']);

        return B::g($r, 'id');
    }

    /** @param array<string, mixed> $patch @return array<string, mixed> */
    private function remoteOf(PlatformInvoice $inv, array $patch = []): array
    {
        $sub = $inv->subscription;

        return array_merge([
            'id' => $inv->asaasPaymentId,
            'customer' => $sub->asaasCustomerId ?? '',
            'subscription' => $inv->kind === 'SUBSCRIPTION' ? $sub->asaasSubscriptionId : null,
            'value' => (float) Js::number($inv->value),
            'netValue' => $inv->netValue !== null ? (float) Js::number($inv->netValue) : null,
            'billingType' => $inv->billingType ?? 'UNDEFINED',
            'status' => $inv->status,
            'dueDate' => B::isoOf($inv->dueDate),
            'invoiceUrl' => $inv->invoiceUrl,
            'bankSlipUrl' => $inv->bankSlipUrl,
            'externalReference' => $inv->externalReference,
            'refundedValue' => (float) Js::number($inv->refundedValue ?? 0),
        ], $patch);
    }

    private static function issuanceExpired(PlatformInvoice $inv): bool
    {
        return $inv->createdAt->lt(Carbon::now()->subMinutes(self::ISSUANCE_WINDOW_MINUTES));
    }

    private function mustBeRemote(PlatformInvoice $inv): void
    {
        if (! Js::truthy($inv->asaasPaymentId)) {
            throw Errors::conflict('INVOICE_NOT_REMOTE', 'Esta fatura ainda não foi registrada no provedor de pagamentos.');
        }
    }

    private function mustBeOpen(PlatformInvoice $inv): void
    {
        if (! B::isOpen($inv->status)) {
            throw Errors::conflict('INVOICE_NOT_OPEN', 'A fatura não está em aberto.');
        }
    }

    /** @param array{operationId: string, tenantId: string, value: string, dueDate: string, description: string, billingType: string} $input */
    public function create(array $input): array
    {
        return $this->subs->withLock($input['tenantId'], function () use ($input) {
            $id = "manual_{$input['operationId']}";
            $existing = PlatformInvoice::admin()->find($id);
            if ($existing) {
                if ($existing->tenantId !== $input['tenantId']) {
                    throw Errors::conflict('ISSUANCE_INTENT_CHANGED', 'Esta identificação já pertence a outra emissão.', ['invoiceId' => $id]);
                }
                $intent = AuditLog::admin()->where('action', 'billing.invoice.intent')->where('entityId', $id)->first();
                $payload = is_array($intent?->after) ? $intent->after : null;
                // Compara com a solicitação imutável: valor, vencimento e forma podem mudar depois.
                if ($payload && (B::cents($payload['value'] ?? null) !== B::cents($input['value']) || ($payload['dueDate'] ?? null) !== $input['dueDate'] || ($payload['description'] ?? null) !== $input['description'] || ($payload['billingType'] ?? null) !== $input['billingType'])) {
                    throw Errors::conflict('ISSUANCE_INTENT_CHANGED', 'Esta operação já corresponde a outra cobrança. Abra uma nova emissão.', ['invoiceId' => $id]);
                }

                return $this->sync($id);
            }
            if (strcmp($input['dueDate'], B::todaySP()) < 0) {
                throw Errors::field('dueDate', 'O vencimento deve ser hoje ou futuro.');
            }
            $sub = Subscription::admin()->where('tenantId', $input['tenantId'])->first();
            if (! $sub) {
                throw Errors::notFound('Escritório não encontrado.');
            }
            $gw = $this->asaas()->platform();
            $customerId = $sub->asaasCustomerId;
            // Cliente de outro ambiente (`sim_cus_…` com a chave real, ou o contrário) não existe nesta conta: cria outro.
            if (! Js::truthy($customerId) || ! AsaasService::sameEnvironment($gw, (string) $customerId)) {
                $t = Tenant::admin()->findOrFail($input['tenantId']);
                $bc = is_array($sub->billingCustomer) ? $sub->billingCustomer : [];
                $doc = $t->document ?? ($bc['cpfCnpj'] ?? null);
                if (! Js::truthy($doc)) {
                    throw Errors::field('tenantId', 'Informe o CPF/CNPJ no cadastro do escritório antes de emitir.');
                }
                $customerId = B::arr($gw->createCustomer(['name' => $bc['name'] ?? $t->name, 'cpfCnpj' => $doc, 'email' => $bc['email'] ?? $t->email, 'externalReference' => $t->id, 'notificationDisabled' => true]))['id'];
                $sub->update(['asaasCustomerId' => $customerId]);
            }
            $inv = Db::adminTx(function () use ($id, $input, $sub) {
                $inv = PlatformInvoice::admin()->create([
                    'id' => $id, 'externalReference' => "inv:$id", 'subscriptionId' => $sub->id, 'tenantId' => $sub->tenantId, 'kind' => 'MANUAL', 'description' => $input['description'],
                    'value' => $input['value'], 'dueDate' => B::dateOf($input['dueDate']), 'status' => 'PENDING', 'billingType' => $input['billingType'], 'failureReason' => 'Emissão em verificação. Aguarde a confirmação do provedor.',
                ]);
                $this->audit->log(['action' => 'billing.invoice.intent', 'entity' => 'PlatformInvoice', 'entityId' => $inv->id, 'tenantId' => $sub->tenantId, 'after' => $input]);

                return $inv;
            });
            try {
                $payment = B::arr($gw->createPayment(['customer' => $customerId, 'billingType' => $input['billingType'], 'value' => (float) Js::number($input['value']), 'dueDate' => $input['dueDate'], 'description' => $input['description'], 'externalReference' => "inv:$id"]));
                $this->subs->upsertInvoiceFromPayment($sub, $payment, 'MANUAL', $input['description']);
                PlatformInvoice::admin()->findOrFail($id)->update(['failureReason' => null]);
            } catch (Throwable $e) {
                $uncertain = B::uncertain($e) || ! ($e instanceof AppError) || $e->status >= 500;
                PlatformInvoice::admin()->findOrFail($id)->update($uncertain
                    ? ['failureReason' => 'Emissão em verificação. Use Verificar emissão para acompanhar esta mesma cobrança.']
                    : ['status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'failureReason' => 'Emissão recusada pelo provedor. Corrija os dados e abra uma nova emissão.']);
            }
            $this->audit->log(['action' => 'billing.invoice.create', 'entity' => 'PlatformInvoice', 'entityId' => $inv->id, 'tenantId' => $sub->tenantId, 'after' => $input]);
            $result = $this->detail($inv->id)['invoice'];
            if ($result['issuanceStatus'] === 'VERIFYING') {
                try {
                    $this->jobs->enqueue('billing.invoice.verify', ['id' => $inv->id], ['jobId' => "invoice-verify-{$inv->id}", 'attempts' => 8]);
                } catch (Throwable $e) {
                    Log::warning('Verificação preservada para conciliação: '.$e->getMessage());
                }
            }

            return $result;
        });
    }

    public function pix(string $id): mixed
    {
        return $this->subs->invoicePix($id);
    }

    /** @return list<string> */
    private function defaultRecipients(PlatformInvoice $inv): array
    {
        $recipients = $this->lifecycle->adminEmails($inv->tenantId);
        $customer = is_array($inv->subscription->billingCustomer) ? $inv->subscription->billingCustomer : [];
        if (Js::truthy($customer['email'] ?? null)) {
            $recipients[] = $customer['email'];
        }

        return array_values(array_unique($recipients));
    }

    public function resendPreview(string $id): array
    {
        $inv = $this->find($id);
        $this->mustBeOpen($inv);

        return ['recipients' => $this->defaultRecipients($inv), 'environment' => $this->asaas()->platformConfig()['mode']];
    }

    /** Linha digitável de quem paga por boleto. Sem ela o e-mail sai do mesmo jeito: o link leva ao boleto. */
    private function slipLine(PlatformInvoice $inv): ?string
    {
        if ($inv->billingType !== 'BOLETO') {
            return null;
        }
        try {
            return $this->subs->invoiceBoleto($inv->id)['identificationField'];
        } catch (AppError) {
            return null;
        }
    }

    /** @param list<string>|null $to */
    public function resend(string $id, ?array $to = null): array
    {
        $inv = $this->find($id);
        $this->mustBeOpen($inv);
        if (! Js::truthy($inv->asaasPaymentId) || ! Js::truthy($inv->invoiceUrl)) {
            throw Errors::conflict('ISSUANCE_VERIFYING', 'Aguarde a confirmação da emissão antes de enviar o link.');
        }
        $recipients = array_values(array_unique($to !== null && $to !== [] ? $to : $this->defaultRecipients($inv)));
        if ($recipients === []) {
            throw Errors::conflict('BILLING_RECIPIENT_REQUIRED', 'Cadastre um destinatário de cobrança antes de enviar a fatura.');
        }
        $details = [['Escritório', $inv->subscription->tenant->name], ['Valor', Money::formatBRL((string) $inv->value)], ['Vencimento', self::brDate($inv->dueDate)]];
        $slip = $this->slipLine($inv);
        if ($slip !== null) {
            $details[] = ['Linha digitável do boleto', $slip];
        }
        $outboundIds = [];
        foreach ($recipients as $r) {
            $out = $this->mail->persist([
                'to' => $r, 'template' => 'invoice-resend', 'tenantId' => $inv->tenantId, 'subject' => 'Sua fatura Orvya',
                'html' => MailTemplates::mailTemplate(
                    'invoice-resend', 'Sua fatura está disponível',
                    '<p>Uma cópia da cobrança da sua assinatura foi solicitada.</p>'.MailTemplates::mailDetails($details).'<p>Confira o favorecido, o valor e as condições na página de pagamento antes de confirmar. Se já pagou, aguarde a confirmação do provedor antes de pagar novamente.</p>',
                    Js::truthy($inv->invoiceUrl) ? ['label' => 'Consultar fatura', 'url' => $inv->invoiceUrl] : null,
                ),
            ], 'admin');
            $outboundIds[] = $out->id;
            $this->mail->enqueuePersisted($out);
        }
        $this->audit->log(['action' => 'billing.invoice.resend', 'entity' => 'PlatformInvoice', 'entityId' => $id, 'tenantId' => $inv->tenantId, 'after' => ['to' => $recipients, 'outboundIds' => $outboundIds]]);

        return ['outboundIds' => $outboundIds];
    }

    public function cancel(string $id, string $reason): array
    {
        $inv = $this->find($id);
        $this->mustBeOpen($inv);
        if (! Js::truthy($inv->asaasPaymentId)) {
            // A resposta da emissão pode ter se perdido: procura a cobrança antes de concluir que ela não existe.
            $this->sync($id);
            $inv = $this->find($id);
            $this->mustBeOpen($inv);
        }
        if (! Js::truthy($inv->asaasPaymentId)) {
            if (! self::issuanceExpired($inv)) {
                throw Errors::conflict('ISSUANCE_VERIFYING', 'O provedor ainda pode estar processando a emissão. Aguarde '.self::ISSUANCE_WINDOW_MINUTES.' minutos depois da criação para cancelar.');
            }
            $inv->update(['status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'failureReason' => 'Cancelada sem emissão: o provedor não registrou esta cobrança.']);
            $this->audit->log(['action' => 'billing.invoice.cancel', 'entity' => 'PlatformInvoice', 'entityId' => $id, 'tenantId' => $inv->tenantId, 'before' => ['status' => 'PENDING'], 'after' => ['issued' => false], 'reason' => $reason]);

            return $this->detail($id)['invoice'];
        }
        $this->asaas()->platform($inv->asaasPaymentId)->deletePayment($inv->asaasPaymentId);
        $this->audit->log(['action' => 'billing.invoice.cancel', 'entity' => 'PlatformInvoice', 'entityId' => $id, 'tenantId' => $inv->tenantId, 'before' => ['status' => $inv->status], 'reason' => $reason]);
        $this->applyLocal('PAYMENT_DELETED', $this->remoteOf($inv, ['status' => 'DELETED', 'deleted' => true]));

        return $this->detail($id)['invoice'];
    }

    /** @param array{paymentDate: string, value: string, notifyCustomer: bool} $input */
    public function receiveInCash(string $id, array $input): array
    {
        $inv = $this->find($id);
        $this->mustBeOpen($inv);
        if (strcmp($input['paymentDate'], B::todaySP()) > 0) {
            throw Errors::field('paymentDate', 'A data do pagamento não pode ser futura.');
        }
        $this->mustBeRemote($inv);
        $p = B::arr($this->asaas()->platform($inv->asaasPaymentId)->receiveInCash($inv->asaasPaymentId, ['paymentDate' => $input['paymentDate'], 'value' => (float) Js::number($input['value']), 'notifyCustomer' => $input['notifyCustomer']]));
        PlatformInvoice::admin()->findOrFail($id)->update(['receivedInCashById' => Ctx::get()->userId ?? null, 'receivedValue' => $input['value']]);
        $this->audit->log(['action' => 'billing.invoice.receive_in_cash', 'entity' => 'PlatformInvoice', 'entityId' => $id, 'tenantId' => $inv->tenantId, 'before' => ['status' => $inv->status], 'after' => $input]);
        $this->applyLocal('PAYMENT_RECEIVED', $this->remoteOf($inv, array_merge($p ?? [], ['id' => $inv->asaasPaymentId, 'status' => 'RECEIVED_IN_CASH', 'paymentDate' => $input['paymentDate'], 'clientPaymentDate' => $input['paymentDate'], 'notifyCustomer' => $input['notifyCustomer']])));

        return $this->detail($id)['invoice'];
    }

    public function undoReceiveInCash(string $id): array
    {
        $inv = $this->find($id);
        if ($inv->status !== 'RECEIVED_IN_CASH') {
            throw Errors::conflict('NOT_RECEIVED_IN_CASH', 'A fatura não foi recebida em dinheiro.');
        }
        $this->mustBeRemote($inv);
        $this->asaas()->platform($inv->asaasPaymentId)->undoReceivedInCash($inv->asaasPaymentId);
        $this->audit->log(['action' => 'billing.invoice.undo_receive_in_cash', 'entity' => 'PlatformInvoice', 'entityId' => $id, 'tenantId' => $inv->tenantId, 'before' => ['status' => $inv->status]]);
        $this->applyLocal('PAYMENT_RECEIVED_IN_CASH_UNDONE', $this->remoteOf($inv));

        return $this->detail($id)['invoice'];
    }

    /** @param array{value?: ?string, reason: string} $input */
    public function refund(string $id, array $input): array
    {
        $inv = $this->find($id);
        if (! in_array($inv->status, ['RECEIVED', 'CONFIRMED'], true)) {
            throw Errors::conflict('INVOICE_NOT_PAID', 'Somente faturas pagas podem ser estornadas.');
        }
        if (! in_array($inv->billingType ?? '', ['PIX', 'CREDIT_CARD'], true)) {
            throw Errors::conflict('REFUND_NOT_SUPPORTED', 'Estorno de boleto deve ser feito no painel do provedor de pagamentos.');
        }
        $invoiceCents = B::cents($inv->value);
        $alreadyRefunded = B::cents($inv->refundedValue ?? 0);
        $remaining = $invoiceCents - $alreadyRefunded;
        $valueCents = Js::truthy($input['value'] ?? null) ? B::cents($input['value']) : $remaining;
        if ($valueCents <= 0 || $valueCents > $remaining) {
            throw Errors::field('value', 'Informe um valor entre R$ 0,01 e '.Money::formatBRL($remaining / 100).'.');
        }
        $this->mustBeRemote($inv);
        $value = $valueCents / 100;
        $gw = $this->asaas()->platform($inv->asaasPaymentId);
        // Um estorno anterior pode ter valido no provedor sem resposta: repetir agora devolveria o valor em dobro.
        $remoteRefunded = self::refundedCents(B::arr($gw->getPayment($inv->asaasPaymentId)));
        if ($remoteRefunded > $alreadyRefunded) {
            $this->applyRefund($inv, $remoteRefunded);
            throw Errors::conflict('REFUND_CHANGED', 'O provedor já registra '.Money::formatBRL($remoteRefunded / 100).' estornados nesta fatura, e a situação foi atualizada. Confira o saldo antes de estornar de novo.');
        }
        try {
            $p = B::arr($gw->refund($inv->asaasPaymentId, ['value' => $value, 'description' => $input['reason']]));
        } catch (Throwable $e) {
            // Resposta perdida: só a consulta diz se o estorno valeu. Nunca repete a operação.
            $p = B::uncertain($e) ? B::arr($gw->getPayment($inv->asaasPaymentId)) : null;
            if (self::refundedCents($p) < $alreadyRefunded + $valueCents) {
                throw $e;
            }
        }
        $this->audit->log(['action' => 'billing.invoice.refund', 'entity' => 'PlatformInvoice', 'entityId' => $id, 'tenantId' => $inv->tenantId, 'after' => ['value' => $value], 'reason' => $input['reason']]);
        $this->applyRefund($inv, max(self::refundedCents($p), $alreadyRefunded + $valueCents));

        return $this->detail($id)['invoice'];
    }

    /** Total já estornado na cobrança do provedor: o acumulado, ou a soma dos estornos listados que não foram recusados. */
    private static function refundedCents(?array $payment): int
    {
        if (isset($payment['refundedValue'])) {
            return B::cents($payment['refundedValue']);
        }
        $cents = 0;
        foreach (B::arrList($payment['refunds'] ?? []) as $refund) {
            if (($refund['status'] ?? null) !== 'CANCELLED') {
                $cents += B::cents($refund['value'] ?? 0);
            }
        }

        return $cents;
    }

    private function applyRefund(PlatformInvoice $inv, int $refundedCents): void
    {
        $refunded = $refundedCents / 100;
        if ($refundedCents >= B::cents($inv->value)) {
            $this->applyLocal('PAYMENT_REFUNDED', $this->remoteOf($inv, ['status' => 'REFUNDED', 'refundedValue' => $refunded]));
        } else {
            $this->applyLocal('PAYMENT_PARTIALLY_REFUNDED', $this->remoteOf($inv, ['refundedValue' => $refunded]));
        }
    }

    public function updateDueDate(string $id, string $dueDate): array
    {
        $inv = $this->find($id);
        $this->mustBeOpen($inv);
        if (strcmp($dueDate, B::todaySP()) < 0) {
            throw Errors::field('dueDate', 'O vencimento deve ser hoje ou futuro.');
        }
        $this->mustBeRemote($inv);
        $p = B::arr($this->asaas()->platform($inv->asaasPaymentId)->updatePayment($inv->asaasPaymentId, ['dueDate' => $dueDate]));
        $before = ['dueDate' => B::isoOf($inv->dueDate), 'status' => $inv->status];
        $this->audit->log(['action' => 'billing.invoice.due_date', 'entity' => 'PlatformInvoice', 'entityId' => $id, 'tenantId' => $inv->tenantId, 'before' => $before, 'after' => ['dueDate' => $dueDate, 'status' => $p['status'] ?? null]]);
        $this->applyLocal('PAYMENT_UPDATED', $this->remoteOf($inv, array_merge($p ?? [], ['id' => $inv->asaasPaymentId, 'dueDate' => $dueDate, 'status' => $inv->status === 'OVERDUE' ? 'PENDING' : $inv->status])));

        return $this->detail($id)['invoice'];
    }

    public function sync(string $id): array
    {
        $inv = $this->find($id);
        if (! Js::truthy($inv->asaasPaymentId) && $inv->status === 'CANCELED') {
            return $this->detail($id)['invoice'];
        }
        $gw = $this->asaas()->platform(Js::truthy($inv->asaasPaymentId) ? $inv->asaasPaymentId : null);
        $remote = B::arr(Js::truthy($inv->asaasPaymentId) ? $gw->getPayment($inv->asaasPaymentId) : $gw->findPaymentByExternalReference($inv->externalReference ?? "inv:$id"));
        if (Js::truthy($remote['customer'] ?? null) && Js::truthy($inv->subscription->asaasCustomerId) && $remote['customer'] !== $inv->subscription->asaasCustomerId) {
            throw Errors::conflict('PAYMENT_SCOPE_MISMATCH', 'O provedor devolveu uma cobrança de outra conta.');
        }
        if (! Js::truthy($inv->asaasPaymentId)) {
            if (! $remote) {
                if (self::issuanceExpired($inv)) {
                    $inv->update(['failureReason' => 'O provedor não encontrou esta cobrança. Você pode cancelá-la e emitir outra.']);
                }

                return $this->detail($id)['invoice'];
            }
            $this->subs->upsertInvoiceFromPayment($inv->subscription, $remote, $inv->kind, $inv->description);
            PlatformInvoice::admin()->findOrFail($id)->update(['failureReason' => null]);
        }
        if (! $remote || ! empty($remote['deleted'])) {
            if (! B::isPaid($inv->status)) {
                $this->applyLocal('PAYMENT_DELETED', $this->remoteOf($inv, ['status' => 'DELETED']));
            }
        } else {
            $this->applyLocal('PAYMENT_UPDATED', $remote);
            $target = B::mapRemoteStatus($remote['status'] ?? null);
            if (Js::truthy($target) && ($target !== $inv->status || B::isPaid($target))) {
                $this->applyLocal(B::eventForStatus($target), $remote);
            }
        }
        PlatformInvoice::admin()->findOrFail($id)->update(['reconciledAt' => Carbon::now()]);
        $this->audit->log(['action' => 'billing.invoice.sync', 'entity' => 'PlatformInvoice', 'entityId' => $id, 'tenantId' => $inv->tenantId, 'after' => ['remoteStatus' => $remote['status'] ?? null]]);

        return $this->detail($id)['invoice'];
    }

    /**
     * Simular pagamento/vencimento/estorno (D-08): no modo simulado altera a cobrança fictícia e injeta o webhook
     * no mesmo pipeline (persistência + fila + processador). Em Sandbox usa os endpoints /sandbox do Asaas.
     */
    public function simulate(string $id, string $event): array
    {
        $inv = $this->find($id);
        $this->mustBeRemote($inv);
        $gw = $this->asaas()->platform($inv->asaasPaymentId);
        if ($gw instanceof SimulatedAsaasGateway) {
            ['payment' => $payment, 'created' => $created] = $gw->simulate($inv->asaasPaymentId, $event) + ['created' => null];
            $eventId = $this->applyLocal($event, B::arr($payment), 'ASAAS_SIMULATED');
            if (Js::truthy($created)) {
                $this->applyLocal('PAYMENT_CREATED', B::arr($created), 'ASAAS_SIMULATED');
            }
            $this->audit->log(['action' => 'billing.invoice.simulate', 'entity' => 'PlatformInvoice', 'entityId' => $id, 'tenantId' => $inv->tenantId, 'after' => ['event' => $event]]);
            $evt = Js::truthy($eventId) ? WebhookEvent::admin()->where('id', $eventId)->first(['status']) : null;

            return ['eventId' => $eventId, 'status' => $evt?->status, 'invoice' => $this->detail($id)['invoice']];
        }
        if ($gw->mode !== 'SANDBOX') {
            throw new AppError(409, 'NOT_SANDBOX', 'Simulação disponível somente no modo simulado ou Sandbox.');
        }
        // O Sandbox do Asaas só confirma ou vence a cobrança: o estorno não tem simulação (antes, ia para o "confirmar").
        if ($event === 'PAYMENT_REFUNDED') {
            throw Errors::conflict('SANDBOX_REFUND_UNSUPPORTED', 'O Sandbox do Asaas não simula estorno. Use "Estornar" na fatura paga com PIX ou cartão.');
        }
        if ($event === 'PAYMENT_OVERDUE') {
            $gw->sandboxOverdue($inv->asaasPaymentId);
        } else {
            $gw->sandboxConfirm($inv->asaasPaymentId);
        }
        $this->audit->log(['action' => 'billing.invoice.simulate', 'entity' => 'PlatformInvoice', 'entityId' => $id, 'tenantId' => $inv->tenantId, 'after' => ['event' => $event, 'sandbox' => true]]);

        return ['eventId' => null, 'status' => 'SENT_TO_SANDBOX', 'invoice' => $this->detail($id)['invoice']];
    }
}
