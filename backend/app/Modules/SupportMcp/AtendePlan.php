<?php

namespace App\Modules\SupportMcp;

use App\Core\Shared\Money;
use App\Modules\Plans\PlansService;

/**
 * Plano e cobranças do escritório, só para administradores. Tudo passa pelas rotas de Configurações › Plano de uso. Desconto,
 * crédito, estorno, mudança de vencimento e extensão do teste não existem aqui: são da equipe.
 */
class AtendePlan
{
    private const CYCLES = ['mensal' => 'MONTHLY', 'anual' => 'YEARLY'];

    private const CYCLE_LABEL = ['MONTHLY' => 'mensal', 'YEARLY' => 'anual'];

    public const METHODS = ['pix' => 'PIX', 'boleto' => 'BOLETO', 'cartao' => 'CREDIT_CARD'];

    private const METHOD_LABEL = ['PIX' => 'Pix', 'BOLETO' => 'boleto', 'CREDIT_CARD' => 'cartão de crédito'];

    private const SUBSCRIPTION_STATUS = ['TRIAL' => 'teste grátis', 'ACTIVE' => 'ativa', 'PENDING_PAYMENT' => 'aguardando o pagamento da contratação', 'PAST_DUE' => 'pagamento atrasado', 'SUSPENDED' => 'suspensa', 'CANCELED' => 'cancelada'];

    private const INVOICE_STATUS = ['PENDING' => 'aguardando pagamento', 'OVERDUE' => 'vencida', 'RECEIVED' => 'paga', 'CONFIRMED' => 'paga', 'RECEIVED_IN_CASH' => 'paga', 'REFUNDED' => 'estornada', 'CANCELED' => 'cancelada'];

    private const OPEN = ['PENDING', 'OVERDUE'];

    private const PAID_SUBSCRIPTION = ['ACTIVE', 'PAST_DUE', 'SUSPENDED'];

    public function __construct(private PlansService $plans, private SupportBilling $billing) {}

    /** @return array<string, mixed> */
    public function plans(): array
    {
        return ['planos' => array_map(static function (array $plan): array {
            $prices = [];
            foreach (self::CYCLES as $label => $cycle) {
                $price = ((array) $plan['prices'])[$cycle] ?? null;
                if ($price === null) {
                    continue;
                }
                $promo = $price['promoValue'] !== null ? ['preco_promocional' => Money::formatBRL($price['promoValue']), 'promocao_ate' => $price['promoEndsAt']?->toIso8601String()] : [];
                $prices[$label] = ['preco' => Money::formatBRL($price['value'])] + $promo;
            }

            return [
                'codigo' => $plan['code'], 'nome' => $plan['name'], 'descricao' => $plan['description'], 'precos' => $prices === [] ? 'sob consulta com a equipe' : $prices,
                'teste_gratis_dias' => $plan['trialDays'],
                'limites' => ['usuarios' => $plan['maxUsers'], 'processos_monitorados' => $plan['monitoredLawsuits'], 'nomes_de_publicacoes' => $plan['publicationNames']],
                'funcoes' => array_keys(array_filter((array) $plan['features'], static fn ($on) => $on === true)),
            ];
        }, $this->plans->publicList())];
    }

    /**
     * @param  array<string, mixed>  $s
     * @return array<string, mixed>
     */
    public static function subscriptionView(array $s): array
    {
        return [
            'situacao' => self::SUBSCRIPTION_STATUS[$s['status']] ?? $s['status'],
            'plano' => $s['plan']['name'],
            'cobranca' => self::CYCLE_LABEL[$s['cycle']] ?? null,
            'valor' => $s['value'] !== null ? Money::formatBRL($s['value']) : null,
            'forma_de_pagamento' => self::METHOD_LABEL[$s['billingType'] ?? ''] ?? null,
            'cortesia' => $s['isComplimentary'] ?: null,
            'periodo_atual_ate' => $s['currentPeriodEnd'],
            'cancelamento_marcado_para' => $s['status'] === 'CANCELED' ? null : $s['cancelAt'],
            'mudanca_marcada' => $s['pendingPlan'] ? ['plano' => $s['pendingPlan']['name'], 'em' => $s['pendingChangeAt'], 'valor' => $s['pendingPrice'] !== null ? Money::formatBRL($s['pendingPrice']) : null] : null,
        ];
    }

    /** @return array<string, mixed> */
    private static function invoiceView(array $i): array
    {
        $open = in_array($i['status'], self::OPEN, true);

        return [
            'id' => $i['id'], 'descricao' => $i['description'], 'valor' => Money::formatBRL($i['value']), 'vencimento' => $i['dueDate'],
            'situacao' => self::INVOICE_STATUS[$i['status']] ?? 'em análise pela equipe', 'forma_de_pagamento' => self::METHOD_LABEL[$i['billingType'] ?? ''] ?? null,
            'paga_em' => $i['paidAt'], 'link_da_fatura' => $open ? $i['invoiceUrl'] : null,
        ];
    }

    /** @return array<string, mixed> */
    public function invoices(AtendeCall $call): array
    {
        $call->admin();
        $rows = $call->get('subscription/invoices');

        return ['cobrancas' => array_map(self::invoiceView(...), array_slice($rows, 0, 12)), 'total' => count($rows)];
    }

    /** @return array<string, mixed> */
    private function invoice(AtendeCall $call): array
    {
        $call->admin();
        $id = $call->id('cobranca_id', 'orvya_cobrancas');
        foreach ($call->get('subscription/invoices') as $row) {
            if ($row['id'] === $id) {
                return $row;
            }
        }
        throw new SupportToolDenied('Cobrança não encontrada neste escritório. Veja os ids em orvya_cobrancas.');
    }

    /** @return array<string, mixed> */
    public function secondCopy(AtendeCall $call): array
    {
        $invoice = $this->invoice($call);
        if (! in_array($invoice['status'], self::OPEN, true)) {
            throw new SupportToolDenied('Esta cobrança não está em aberto: '.(self::INVOICE_STATUS[$invoice['status']] ?? 'em análise pela equipe').'.');
        }
        $method = $invoice['billingType'];
        $out = ['cobranca' => self::invoiceView($invoice)];
        $failures = [];
        if ($method !== 'BOLETO' && $method !== 'CREDIT_CARD') {
            try {
                $pix = $call->get("subscription/invoices/{$invoice['id']}/pix");
                $out['pix_copia_e_cola'] = $pix['payload'] ?? null;
                $out['pix_vale_ate'] = $pix['expirationDate'] ?? null;
            } catch (SupportToolDenied $e) {
                $failures[] = $e->getMessage();
            }
        }
        if ($method !== 'PIX' && $method !== 'CREDIT_CARD') {
            try {
                $boleto = $call->get("subscription/invoices/{$invoice['id']}/boleto");
                $out['linha_digitavel'] = $boleto['identificationField'];
                $out['boleto_em_pdf'] = $boleto['bankSlipUrl'];
            } catch (SupportToolDenied $e) {
                $failures[] = $e->getMessage();
            }
        }
        if ($failures !== [] && $invoice['invoiceUrl'] === null) {
            throw new SupportToolDenied($failures[0]);
        }

        return $out + ['orientacao' => $method === 'CREDIT_CARD'
            ? 'Esta cobrança é no cartão: a pessoa paga em '.self::planUrl().', e os dados do cartão nunca passam pelo chat.'
            : 'Mande o Pix ou a linha digitável sozinhos na mensagem, para a pessoa copiar.'];
    }

    /** @return array<string, mixed> */
    public function checkPayment(AtendeCall $call): array
    {
        $invoice = $this->invoice($call);
        $result = $this->billing->invoices($call->person, ['acao' => 'conferir_pagamento', 'fatura_id' => $invoice['id']]);

        return ['cobranca' => self::invoiceView($this->invoice($call)), 'situacao_do_escritorio' => $result['situacao_do_escritorio'],
            'orientacao' => 'Se a cobrança continuar em aberto, o pagamento ainda não foi compensado: Pix leva minutos e boleto, até 3 dias úteis.'];
    }

    public function changePlan(AtendeCall $call): AtendeStep|array
    {
        $call->admin();
        $change = ['planCode' => $call->required('plano', 'Informe o plano, com o código que aparece em orvya_planos_disponiveis.'), 'cycle' => self::CYCLES[$call->choice('cobranca', array_keys(self::CYCLES), 'mensal')]];
        $subscription = $call->get('subscription')['subscription'];
        if ($subscription['isComplimentary']) {
            throw new SupportToolDenied('O plano deste escritório é uma cortesia, e a mudança dele é feita pela equipe. Passe a conversa para a equipe.');
        }
        if ($subscription['status'] === 'PENDING_PAYMENT') {
            throw new SupportToolDenied('Já há uma contratação aguardando pagamento. A pessoa pode pagá-la (orvya_segunda_via) ou desistir dela (orvya_cancelar_pedido) antes de escolher outro plano.');
        }
        $paid = in_array($subscription['status'], self::PAID_SUBSCRIPTION, true) && ! empty($subscription['asaasSubscriptionId']) && (float) $subscription['value'] > 0;

        return $paid ? $this->switchPlan($call, $change) : $this->checkout($call, $change, $subscription);
    }

    /** @param array{planCode: string, cycle: string} $change */
    private function switchPlan(AtendeCall $call, array $change): AtendeStep
    {
        if ($call->has('cupom')) {
            throw new SupportToolDenied('Cupom só vale na contratação, não na troca de plano.');
        }
        $quote = $call->send('POST', 'subscription/change-plan/preview', $change);
        $now = $quote['when'] !== 'NEXT_RENEWAL';

        return new AtendeStep(
            [
                'acao' => 'mudar de plano',
                'de' => ['plano' => $quote['current']['planName'], 'cobranca' => self::CYCLE_LABEL[$quote['current']['cycle']] ?? null, 'valor' => Money::formatBRL($quote['current']['price'])],
                'para' => ['plano' => $quote['next']['planName'], 'cobranca' => self::CYCLE_LABEL[$quote['next']['cycle']] ?? null, 'valor' => Money::formatBRL($quote['next']['price'])],
                'quando' => $now ? 'agora' : 'no próximo vencimento, em '.$this->day($quote['effectiveAt']),
                'cobrado_agora' => $now ? Money::formatBRL($quote['prorationAmount']) : 'nada',
                'proxima_renovacao' => $quote['renewalAt'],
                'acima_dos_limites_do_plano_novo' => $quote['excess'] ?: null,
            ],
            static function () use ($call, $change, $quote): array {
                $call->send('POST', 'subscription/change-plan', $change + ['quoteToken' => $quote['quoteToken']]);

                return ['feito' => true, 'orientacao' => 'Se houve cobrança proporcional, ela aparece em orvya_cobrancas.'];
            },
            $quote,
        );
    }

    /**
     * Primeira contratação, ou de volta de um plano cancelado: Pix ou boleto. O cartão é digitado pela pessoa no app.
     *
     * @param  array{planCode: string, cycle: string}  $change
     * @param  array<string, mixed>  $subscription
     * @return AtendeStep|array<string, mixed>
     */
    private function checkout(AtendeCall $call, array $change, array $subscription): AtendeStep|array
    {
        $method = $call->choice('forma_de_pagamento', array_keys(self::METHODS));
        if ($method === 'cartao') {
            return $this->cardOnly();
        }
        $change += $call->has('cupom') ? ['couponCode' => $call->text('cupom')] : [];
        $quote = $call->send('POST', 'subscription/checkout/preview', $change);
        $office = $call->get('office');
        $customer = $subscription['billingCustomer'] ?: ['name' => $office['name'], 'cpfCnpj' => $office['document'], 'email' => $office['email'] ?: $call->person->user->email];
        if (empty($customer['cpfCnpj'])) {
            throw new SupportToolDenied('Falta o CPF ou CNPJ do escritório para emitir a cobrança. Peça à pessoa e use orvya_atualizar_dados_da_conta antes.');
        }

        return new AtendeStep(
            [
                'acao' => 'contratar o plano', 'plano' => $quote['planName'], 'cobranca' => self::CYCLE_LABEL[$quote['cycle']] ?? null,
                'valor' => Money::formatBRL($quote['value']), 'desconto' => (float) $quote['discount'] > 0 ? Money::formatBRL($quote['discount']) : null, 'cupom' => $quote['coupon']['code'] ?? null,
                'vencimento' => $quote['dueDate'], 'forma_de_pagamento' => self::METHOD_LABEL[self::METHODS[$method]], 'cobranca_em_nome_de' => $customer['name'],
                'efeito' => 'O plano vale depois do pagamento e renova sozinho até ser cancelado.',
            ],
            static function () use ($call, $change, $quote, $method, $customer): array {
                $result = $call->send('POST', 'subscription/checkout', $change + ['quoteToken' => $quote['quoteToken'], 'billingType' => self::METHODS[$method], 'customer' => $customer]);
                $invoice = $result['invoice'] ?? null;

                return ['feito' => true, 'cobranca_id' => $invoice['id'] ?? null, 'valor' => $invoice ? Money::formatBRL($invoice['value']) : null, 'vencimento' => $invoice['dueDate'] ?? null, 'link_da_fatura' => $invoice['invoiceUrl'] ?? null,
                    'orientacao' => $invoice ? 'O plano ainda não está ativo: use orvya_segunda_via para mandar o Pix ou o boleto.' : 'O plano já está ativo.'];
            },
            [$quote, $customer],
        );
    }

    /** @return array<string, mixed> */
    private function cardOnly(): array
    {
        return ['feito' => false, 'pagina' => self::planUrl(), 'orientacao' => 'O cartão é digitado só pela própria pessoa, na página do plano dentro do app. Mande o link e nunca aceite dados de cartão no chat.'];
    }

    public function dropScheduledChange(AtendeCall $call): AtendeStep
    {
        $subscription = $this->subscription($call);
        if (! $subscription['pendingPlan']) {
            throw new SupportToolDenied('Não há mudança de plano marcada neste escritório.');
        }

        return $this->step($call, ['acao' => 'desistir da mudança de plano marcada', 'mudanca_marcada' => self::subscriptionView($subscription)['mudanca_marcada'], 'efeito' => "O escritório continua no plano {$subscription['plan']['name']}."], 'DELETE', 'subscription/scheduled-change');
    }

    public function dropOrder(AtendeCall $call): AtendeStep
    {
        $subscription = $this->subscription($call);
        if ($subscription['status'] !== 'PENDING_PAYMENT') {
            throw new SupportToolDenied('Não há contratação aguardando pagamento neste escritório.');
        }

        return $this->step($call, ['acao' => 'cancelar o pedido de plano', 'plano' => $subscription['plan']['name'], 'valor' => Money::formatBRL($subscription['value']), 'efeito' => 'A contratação que aguarda pagamento e a cobrança dela são canceladas. O escritório volta à situação anterior.'], 'DELETE', 'subscription/checkout');
    }

    /** @return AtendeStep|array<string, mixed> */
    public function changePaymentMethod(AtendeCall $call): AtendeStep|array
    {
        $subscription = $this->subscription($call);
        $method = $call->choice('forma_de_pagamento', array_keys(self::METHODS));
        if ($method === 'cartao') {
            return $this->cardOnly();
        }
        if ($subscription['billingType'] === self::METHODS[$method]) {
            throw new SupportToolDenied('Esta já é a forma de pagamento da assinatura.');
        }

        return $this->step($call, ['acao' => 'trocar a forma de pagamento', 'de' => self::METHOD_LABEL[$subscription['billingType'] ?? ''] ?? 'não definida', 'para' => self::METHOD_LABEL[self::METHODS[$method]], 'efeito' => 'Vale para as cobranças em aberto e para as próximas.'],
            'POST', 'subscription/billing-type', ['billingType' => self::METHODS[$method]]);
    }

    public function cancel(AtendeCall $call): AtendeStep
    {
        $subscription = $this->subscription($call);
        if ($subscription['status'] === 'PENDING_PAYMENT') {
            throw new SupportToolDenied('O plano ainda não foi pago. Para desistir da contratação, use orvya_cancelar_pedido.');
        }
        if (! in_array($subscription['status'], self::PAID_SUBSCRIPTION, true)) {
            throw new SupportToolDenied('Não há assinatura ativa para cancelar neste escritório.');
        }
        if ($subscription['cancelAt']) {
            throw new SupportToolDenied('O cancelamento já está marcado. Consulte a data em orvya_resumo_da_conta.');
        }

        return $this->step($call, [
            'acao' => 'cancelar a renovação do plano', 'plano' => $subscription['plan']['name'], 'acesso_ate' => $subscription['currentPeriodEnd'] ?? 'hoje, porque não há período pago em andamento',
            'efeito' => 'Não haverá novas cobranças. Depois dessa data, o escritório fica em somente leitura, com os dados guardados. Dá para desfazer até lá. Não há devolução do período em andamento.',
        ], 'POST', 'subscription/cancel', ['reason' => mb_substr($call->has('motivo') ? $call->text('motivo') : 'Pedido no atendimento', 0, 100), 'detail' => 'Pelo assistente do atendimento']);
    }

    public function undoCancel(AtendeCall $call): AtendeStep
    {
        $subscription = $this->subscription($call);
        if (! $subscription['cancelAt'] || $subscription['status'] === 'CANCELED') {
            throw new SupportToolDenied('Não há cancelamento marcado para desfazer neste escritório. Se o plano já terminou, a pessoa contrata de novo com orvya_alterar_plano.');
        }

        return $this->step($call, ['acao' => 'desfazer o cancelamento', 'plano' => $subscription['plan']['name'], 'valor' => Money::formatBRL($subscription['value']), 'proxima_renovacao' => $subscription['currentPeriodEnd'], 'efeito' => 'A renovação automática volta, com o mesmo plano e valor.'], 'POST', 'subscription/undo-cancel');
    }

    /** @return array<string, mixed> */
    private function subscription(AtendeCall $call): array
    {
        $call->admin();

        return $call->get('subscription')['subscription'];
    }

    /**
     * @param  array<string, mixed>  $preview
     * @param  array<string, mixed>  $body
     */
    private function step(AtendeCall $call, array $preview, string $method, string $path, array $body = []): AtendeStep
    {
        return new AtendeStep($preview, static function () use ($call, $method, $path, $body): array {
            $call->send($method, $path, $body);

            return ['feito' => true, 'assinatura' => self::subscriptionView($call->get('subscription')['subscription'])];
        }, $body);
    }

    private function day(string $iso): string
    {
        return implode('/', array_reverse(explode('-', substr($iso, 0, 10))));
    }

    private static function planUrl(): string
    {
        return config('orvya.app_url').'/app/plan';
    }
}
