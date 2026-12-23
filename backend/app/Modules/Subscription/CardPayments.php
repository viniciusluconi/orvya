<?php

namespace App\Modules\Subscription;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Support\Js;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Pagamento de fatura com cartão, extraído de SubscriptionService sem alteração de comportamento. Nada aqui é
 * idempotente por natureza, e as proteções ficam exatamente como estavam: a flag `card:verify:{id}` com o TTL de
 * CARD_VERIFY_TTL impede uma segunda tentativa enquanto a anterior não tem resposta conclusiva, os dois níveis de
 * CARD_ATTEMPTS limitam as tentativas por escritório, e o caminho de resposta incerta consulta a cobrança em vez de
 * tentar de novo. Final, bandeira e token do cartão nunca entram no evento interno nem na resposta.
 */
class CardPayments
{
    /** Tentativas de pagamento com cartão por escritório ([máximo, janela em segundos]): barra testes de cartões sem atrapalhar quem erra a digitação. */
    private const CARD_ATTEMPTS = [[5, 900], [20, 86400]];

    /** Segundos em que uma tentativa com cartão sem resposta conclusiva bloqueia outra na mesma fatura. */
    private const CARD_VERIFY_TTL = 120;

    public function __construct(
        private AuditService $audit,
        private SubscriptionLock $lock,
        private SubscriptionLookup $lookup,
        private SubscriptionViews $views,
        private SubscriptionGateway $gateway,
        private PlatformInvoiceWrites $invoices,
    ) {}

    /**
     * Corpo de `payWithCreditCard`: o titular informa CPF/CNPJ, celular, CEP e número; sem e-mail próprio, vale o de cobrança.
     *
     * @param  array{card: array<string, string>, holder: array<string, ?string>}  $input
     * @return array{creditCard: array<string, string>, creditCardHolderInfo: array<string, ?string>}
     */
    private static function cardPayload(#[\SensitiveParameter] array $input, Subscription $s): array
    {
        $card = $input['card'];
        $holder = $input['holder'];
        $billing = is_array($s->billingCustomer) ? $s->billingCustomer : [];
        $email = Js::truthy($holder['email'] ?? null) ? $holder['email'] : ($billing['email'] ?? $s->tenant->email);
        if (! Js::truthy($email)) {
            throw Errors::field('holder.email', 'Informe o e-mail do titular do cartão.');
        }

        return [
            'creditCard' => [
                'holderName' => $card['holderName'], 'number' => $card['number'], 'expiryMonth' => $card['expiryMonth'],
                'expiryYear' => $card['expiryYear'], 'ccv' => $card['ccv'],
            ],
            'creditCardHolderInfo' => [
                'name' => $card['holderName'], 'email' => $email, 'cpfCnpj' => $holder['cpfCnpj'], 'postalCode' => $holder['postalCode'],
                'addressNumber' => $holder['addressNumber'], 'addressComplement' => $holder['addressComplement'] ?? null,
                'phone' => $holder['phone'], 'mobilePhone' => $holder['phone'],
            ],
        ];
    }

    /**
     * Aplica a cobrança devolvida pelo Asaas depois do cartão: paga ou em análise, segue pelo pipeline dos webhooks
     * (ativa o plano, envia o recibo). `null` quando ela não é desta fatura.
     *
     * @param  array<string, mixed>|null  $p
     * @return array{outcome: string, invoice: array<string, mixed>, subscription: array<string, mixed>}|null
     */
    private function settleCardPayment(Subscription $s, PlatformInvoice $inv, ?array $p): ?array
    {
        if (! $p || ($p['id'] ?? null) !== $inv->asaasPaymentId) {
            return null;
        }
        $status = ! empty($p['deleted']) ? 'CANCELED' : B::mapRemoteStatus($p['status'] ?? null);
        $outcome = B::isPaid($status) ? 'PAID' : ($status === 'AWAITING_RISK_ANALYSIS' ? 'ANALYSIS' : 'PENDING');
        if ($outcome !== 'PENDING') {
            // Final, bandeira e eventual token do cartão ficam no Asaas: o evento interno leva só a cobrança.
            unset($p['creditCard'], $p['creditCardToken']);
            $this->gateway->applyRemotePayment($p);
            $this->auditCard($inv, $outcome === 'PAID' ? 'APPROVED' : 'ANALYSIS');
        }

        return [
            'outcome' => $outcome,
            'invoice' => SubscriptionViews::invoiceView(PlatformInvoice::admin()->findOrFail($inv->id)),
            'subscription' => $this->views->subscriptionView($this->lookup->load($s->tenantId)),
        ];
    }

    /** Registro da tentativa com cartão na auditoria: só o resultado, nunca dados do cartão ou do titular. */
    private function auditCard(PlatformInvoice $inv, string $result): void
    {
        $this->audit->log(['action' => 'subscription.invoice.card', 'entity' => 'PlatformInvoice', 'entityId' => $inv->id, 'tenantId' => $inv->tenantId, 'after' => ['result' => $result]]);
    }

    /**
     * POST /subscription/invoices/:id/card — paga a fatura em aberto com o cartão digitado no Orvya.
     *
     * Usa `payWithCreditCard` do Asaas sem tokenização: número, validade, código de segurança e dados do titular seguem
     * direto para o Asaas nesta requisição e não são gravados, registrados em log nem devolvidos. A assinatura não muda
     * (no Asaas, quem paga com cartão segue com a recorrência em `UNDEFINED`); só a cobrança desta fatura é paga, e o
     * pagamento aprovado entra no mesmo pipeline dos webhooks, ativando o plano na hora.
     *
     * @param  array{card: array<string, string>, holder: array<string, ?string>}  $input
     * @return array{outcome: string, invoice: array<string, mixed>, subscription: array<string, mixed>}
     */
    public function payInvoiceWithCard(string $invoiceId, #[\SensitiveParameter] array $input, ?string $tenantId = null): array
    {
        $tenantId ??= Ctx::tenantId();

        return $this->lock->withLock($tenantId, function () use ($invoiceId, $input, $tenantId) {
            $inv = PlatformInvoice::admin()->find($invoiceId);
            if (! $inv || $inv->tenantId !== $tenantId) {
                throw Errors::notFound('Fatura não encontrada.');
            }
            if ($inv->status === 'AWAITING_RISK_ANALYSIS') {
                throw Errors::conflict('PAYMENT_IN_ANALYSIS', 'O pagamento desta fatura está em análise. Aguarde a confirmação antes de tentar de novo.');
            }
            if (! in_array($inv->status, ['PENDING', 'OVERDUE'], true) || ! Js::truthy($inv->asaasPaymentId)) {
                throw Errors::conflict('INVOICE_NOT_PAYABLE', 'Esta fatura não está disponível para um novo pagamento.');
            }
            $s = $this->lookup->load($tenantId);
            $gw = $this->gateway->asaas()->platform($inv->asaasPaymentId);
            $verifyKey = "card:verify:{$inv->id}";
            if (Redis::connection()->get($verifyKey)) {
                // A tentativa anterior ficou sem resposta conclusiva: só o estado atual da cobrança diz se ela foi paga.
                $settled = $this->settleCardPayment($s, $inv, B::arr($gw->getPayment($inv->asaasPaymentId)));
                if ($settled && $settled['outcome'] !== 'PENDING') {
                    return $settled;
                }
                throw Errors::conflict('CARD_PAYMENT_VERIFYING', 'Ainda estamos confirmando a tentativa anterior com o provedor de pagamentos. Aguarde um minuto antes de tentar de novo.');
            }
            try {
                foreach (self::CARD_ATTEMPTS as [$max, $window]) {
                    app(RateLimitService::class)->hit("plan-card:$tenantId:$window", $max, $window);
                }
            } catch (AppError $e) {
                throw $e->errorCode === 'RATE_LIMITED' ? Errors::rateLimited('Muitas tentativas de pagamento com cartão. Aguarde alguns minutos e tente novamente.') : $e;
            }
            if (! in_array($inv->billingType, ['UNDEFINED', 'CREDIT_CARD', null], true)) {
                // Fatura emitida para PIX ou boleto: passa a aceitar qualquer forma antes do cartão. A assinatura não muda.
                $inv = $this->invoices->upsertInvoiceFromPayment($s, B::arr($gw->updatePayment($inv->asaasPaymentId, ['billingType' => 'UNDEFINED'])) ?? []);
            }
            try {
                $p = B::arr($gw->payWithCreditCard($inv->asaasPaymentId, self::cardPayload($input, $s)));
            } catch (Throwable $e) {
                if (B::uncertain($e)) {
                    // O pagamento com cartão não é idempotente: nada de nova tentativa até a cobrança mostrar o resultado.
                    Redis::connection()->set($verifyKey, '1', 'EX', self::CARD_VERIFY_TTL);
                    try {
                        $settled = $this->settleCardPayment($s, $inv, B::arr($gw->getPayment($inv->asaasPaymentId)));
                    } catch (Throwable) {
                        $settled = null;
                    }
                    if ($settled && $settled['outcome'] !== 'PENDING') {
                        return $settled;
                    }
                    $this->auditCard($inv, 'UNCERTAIN');
                    throw new AppError(502, 'CARD_PAYMENT_UNCERTAIN', 'O provedor de pagamentos não confirmou a tempo. Aguarde um minuto: se ele for aprovado, o plano é ativado automaticamente. Só tente de novo se a fatura continuar em aberto.');
                }
                if ($e instanceof AppError && $e->status === 422 && str_starts_with($e->errorCode, 'ASAAS_')) {
                    $this->auditCard($inv, 'DECLINED');
                    // A mensagem do Asaas orienta o pagador; sequências longas de dígitos nunca voltam na resposta.
                    $reason = trim((string) preg_replace('/\d{6,}/', '•••', $e->getMessage()));
                    throw new AppError(422, 'CARD_DECLINED', $reason !== '' ? $reason : 'O pagamento não foi aprovado. Confira os dados do cartão ou use outro cartão.');
                }
                throw $e;
            }
            $settled = $this->settleCardPayment($s, $inv, $p);
            if (! $settled || $settled['outcome'] === 'PENDING') {
                // Aceito sem confirmação imediata: o resultado chega pelo webhook; uma nova tentativa espera por ele.
                Redis::connection()->set($verifyKey, '1', 'EX', self::CARD_VERIFY_TTL);
            }

            return $settled ?? ['outcome' => 'PENDING', 'invoice' => SubscriptionViews::invoiceView(PlatformInvoice::admin()->findOrFail($inv->id)), 'subscription' => $this->views->subscriptionView($this->lookup->load($tenantId))];
        });
    }
}
