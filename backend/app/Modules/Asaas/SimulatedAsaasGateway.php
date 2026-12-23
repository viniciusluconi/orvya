<?php

namespace App\Modules\Asaas;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Modules\Charges\SimulatableGateway;
use App\Modules\Subscription\BillingUtil;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;

/**
 * Gateway simulado (DECISOES D-08): guarda clientes, assinaturas e cobranças fictícias no Redis
 * (`asaas:sim:<escopo>:*`), com ids `sim_cus_…`, `sim_sub_…`, `sim_pay_…`. Os eventos de pagamento são
 * gerados pelo Super Admin/escritório ("Simular pagamento") e entram no mesmo pipeline de webhook.
 */
class SimulatedAsaasGateway implements AsaasGateway, SimulatableGateway
{
    private const JSON = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;

    private const PAID = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];

    /** Cartões que o sandbox do Asaas recusa ("Testando pagamento com cartão de crédito"); os demais são aprovados. */
    public const DECLINED_TEST_CARDS = ['5184019740373151', '4916561358240741'];

    public string $provider = 'ASAAS';

    public array $capabilities = self::ASAAS_CAPABILITIES;

    public string $mode = 'SIMULATED';

    /** @param mixed $redis conexão Redis (nula: a conexão padrão) */
    public function __construct(private mixed $redis, public string $scope, private string $linkBase)
    {
        $this->redis ??= Redis::connection();
    }

    private static function rid(string $prefix): string
    {
        return $prefix.'_'.bin2hex(random_bytes(8));
    }

    private static function isoDay(): string
    {
        return substr(Js::isoFromMs(Js::now() - 3 * 3600000), 0, 10);
    }

    private static function addCycle(string $iso, ?string $cycle): string
    {
        return BillingUtil::addCycle(Carbon::parse("{$iso}T12:00:00Z")->utc(), $cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY')->format('Y-m-d');
    }

    /** `Math.round(n * 100) / 100`. */
    private static function round2(int|float $n): int|float
    {
        return self::num(Money::round((float) $n * 100) / 100);
    }

    /** Número como o JSON do original: inteiro quando não há fração. */
    private static function num(mixed $v): int|float
    {
        $n = Js::number($v);

        return is_float($n) && is_finite($n) && floor($n) === $n && abs($n) <= 9007199254740991 ? (int) $n : $n;
    }

    private function k(string $t): string
    {
        return "asaas:sim:{$this->scope}:$t";
    }

    private function read(string $t, string $id): ?array
    {
        $v = $this->redis->hget($this->k($t), $id);

        return Js::truthy($v) ? json_decode((string) $v, true) : null;
    }

    private function write(string $t, string $id, array $v): void
    {
        $this->redis->hset($this->k($t), $id, (string) json_encode($v, self::JSON));
    }

    /** @return list<array<string, mixed>> */
    private function all(string $t): array
    {
        $m = $this->redis->hgetall($this->k($t));

        return array_map(static fn ($v) => json_decode((string) $v, true), array_values(is_array($m) ? $m : []));
    }

    public function test(): array
    {
        return ['ok' => true, 'walletId' => 'sim_wallet_'.substr((string) preg_replace('/[^a-z0-9]/i', '', $this->scope), -8), 'balance' => 0];
    }

    public function createCustomer(array $input): array
    {
        $id = self::rid('sim_cus');
        $this->write('customer', $id, array_merge(['id' => $id], $input));

        return ['id' => $id];
    }

    public function updateCustomer(string $id, array $input): array
    {
        $c = $this->read('customer', $id) ?? ['id' => $id];
        $this->write('customer', $id, array_merge($c, $input));

        return ['id' => $id];
    }

    public function getCustomer(string $id): ?array
    {
        return $this->read('customer', $id);
    }

    public function listCustomers(): array
    {
        return $this->all('customer');
    }

    private function link(string $kind, string $id): string
    {
        return $this->linkBase.(str_contains($this->linkBase, '?') ? '&' : '?')."$kind=$id&simulada=1";
    }

    private function slipUrl(?string $billingType, string $id): ?string
    {
        return in_array($billingType, ['BOLETO', 'UNDEFINED', 'CARNET'], true) ? $this->link('boleto', $id) : null;
    }

    private function newPayment(array $input, ?string $subscription = null): array
    {
        $id = self::rid('sim_pay');
        $payer = $input['payer'] ?? null;
        $billingType = $input['billingType'];

        return ['id' => $id, 'customer' => $input['customer']]
            + (Js::truthy($payer) ? ['payer' => ['name' => $payer['name'] ?? null, 'document' => $payer['document'] ?? null, 'email' => $payer['email'] ?? null]] : [])
            + [
                'subscription' => $subscription,
                'value' => self::num($input['value']),
                'netValue' => self::round2(Js::number($input['value']) * 0.9801),
                'billingType' => $billingType,
                'status' => 'PENDING',
                'dueDate' => $input['dueDate'],
                'invoiceUrl' => $this->link('fatura', $id),
                'bankSlipUrl' => $this->slipUrl($billingType, $id),
                'externalReference' => $input['externalReference'] ?? null,
                'description' => $input['description'] ?? null,
                'refundedValue' => 0,
                'dateCreated' => self::isoDay(),
                'postalService' => $input['postalService'] ?? false,
                'fine' => $input['fine'] ?? null,
                'interest' => $input['interest'] ?? null,
                'discount' => $input['discount'] ?? null,
            ];
    }

    public function createSubscription(array $input): array
    {
        $id = self::rid('sim_sub');
        $sub = ['id' => $id, 'customer' => $input['customer'], 'value' => $input['value'], 'cycle' => $input['cycle'], 'billingType' => $input['billingType'], 'nextDueDate' => $input['nextDueDate'], 'status' => 'ACTIVE']
            + (array_key_exists('description', $input) ? ['description' => $input['description']] : [])
            + (array_key_exists('externalReference', $input) ? ['externalReference' => $input['externalReference']] : []);
        $this->write('subscription', $id, $sub);
        $first = $this->newPayment(['customer' => $input['customer'], 'value' => $input['value'], 'dueDate' => $input['nextDueDate'], 'billingType' => $input['billingType'], 'description' => $input['description'] ?? null, 'externalReference' => $input['externalReference'] ?? null], $id);
        $this->write('payment', $first['id'], $first);

        return $sub;
    }

    public function updateSubscription(string $id, array $input): array
    {
        $s = $this->read('subscription', $id);
        if (! $s || Js::truthy($s['deleted'] ?? null)) {
            throw new AppError(404, 'ASAAS_NOT_FOUND', 'Assinatura não encontrada no Asaas (simulado).');
        }
        $next = array_merge($s, array_diff_key($input, ['updatePendingPayments' => true]));
        $this->write('subscription', $id, $next);
        if (Js::truthy($input['updatePendingPayments'] ?? null)) {
            foreach ($this->subscriptionPayments($id) as $p) {
                if (($p['status'] ?? null) === 'PENDING') {
                    $this->write('payment', $p['id'], array_merge(
                        $p,
                        array_key_exists('value', $input) ? ['value' => $input['value']] : [],
                        Js::truthy($input['billingType'] ?? null) ? ['billingType' => $input['billingType']] : [],
                    ));
                }
            }
        }

        return $next;
    }

    public function deleteSubscription(string $id): void
    {
        $s = $this->read('subscription', $id);
        if ($s) {
            $this->write('subscription', $id, array_merge($s, ['deleted' => true, 'status' => 'INACTIVE']));
        }
    }

    public function getSubscription(string $id): ?array
    {
        return $this->read('subscription', $id);
    }

    public function findSubscriptionByExternalReference(string $ref): ?array
    {
        foreach ($this->all('subscription') as $s) {
            if (! Js::truthy($s['deleted'] ?? null) && ($s['status'] ?? null) === 'ACTIVE' && ($s['externalReference'] ?? null) === $ref) {
                return $s;
            }
        }

        return null;
    }

    public function subscriptionPayments(string $id): array
    {
        $list = array_values(array_filter($this->all('payment'), static fn ($p) => ($p['subscription'] ?? null) === $id && ! Js::truthy($p['deleted'] ?? null)));
        usort($list, static fn ($a, $b) => strcmp((string) $a['dueDate'], (string) $b['dueDate']));

        return $list;
    }

    public function createPayment(array $input): array
    {
        if (Js::truthy($input['externalReference'] ?? null)) {
            $existing = $this->findPaymentByExternalReference($input['externalReference']);
            if ($existing && ($existing['status'] ?? null) !== 'REFUNDED') {
                return $existing;
            }
        }
        $count = $input['installmentCount'] ?? 1;
        if ($count > 1) {
            // Como no Asaas: parcelas mensais com a diferença de arredondamento na última.
            $total = Js::number($input['totalValue'] ?? 0);
            $each = floor(($total / $count) * 100) / 100;
            $installment = self::rid('sim_ins');
            $first = null;
            for ($i = 0; $i < $count; $i++) {
                $due = Carbon::parse("{$input['dueDate']}T12:00:00Z")->utc()->addMonthsWithOverflow($i)->format('Y-m-d');
                $value = $i === $count - 1 ? Money::round(($total - $each * ($count - 1)) * 100) / 100 : $each;
                $p = array_merge($this->newPayment(array_merge($input, ['value' => $value, 'dueDate' => $due])), ['installment' => $installment, 'installmentNumber' => $i + 1]);
                if (Js::truthy($input['description'] ?? null)) {
                    $p['description'] = 'Parcela '.($i + 1)." de $count. {$input['description']}";
                }
                $this->write('payment', $p['id'], $p);
                $first ??= $p;
            }

            return $first;
        }
        $p = $this->newPayment(array_merge($input, ['value' => Js::number($input['value'] ?? null)]));
        $this->write('payment', $p['id'], $p);

        return $p;
    }

    public function getPayment(string $id): ?array
    {
        return $this->read('payment', $id);
    }

    public function findPaymentByExternalReference(string $ref): ?array
    {
        $refunded = null;
        foreach ($this->all('payment') as $p) {
            if (($p['externalReference'] ?? null) !== $ref || Js::truthy($p['deleted'] ?? null)) {
                continue;
            }
            if (($p['status'] ?? null) !== 'REFUNDED') {
                return $p;
            }
            $refunded ??= $p;
        }

        return $refunded;
    }

    public function listPayments(array $filter): array
    {
        $ge = $filter['dueFrom'] ?? null;
        $le = $filter['dueTo'] ?? null;
        $ref = $filter['externalReference'] ?? null;

        return array_values(array_filter($this->all('payment'), static fn ($p) => (! Js::truthy($ge) || strcmp((string) $p['dueDate'], $ge) >= 0)
            && (! Js::truthy($le) || strcmp((string) $p['dueDate'], $le) <= 0)
            && (! Js::truthy($ref) || ($p['externalReference'] ?? null) === $ref)));
    }

    private function mustGet(string $id): array
    {
        $p = $this->read('payment', $id);
        if (! $p || Js::truthy($p['deleted'] ?? null)) {
            throw new AppError(404, 'ASAAS_NOT_FOUND', 'Cobrança não encontrada no Asaas (simulado).');
        }

        return $p;
    }

    public function updatePayment(string $id, array $input): array
    {
        $p = $this->mustGet($id);
        $extra = array_intersect_key($input, array_flip(['billingType', 'description', 'fine', 'interest', 'discount', 'postalService', 'externalReference']));
        $next = array_merge(
            $p,
            $extra,
            isset($input['billingType']) ? ['bankSlipUrl' => $this->slipUrl($input['billingType'], $id)] : [],
            array_key_exists('value', $input) ? ['value' => self::num($input['value']), 'netValue' => self::round2(Js::number($input['value']) * 0.9801)] : [],
            Js::truthy($input['dueDate'] ?? null) ? ['dueDate' => $input['dueDate'], 'status' => ($p['status'] ?? null) === 'OVERDUE' && strcmp($input['dueDate'], self::isoDay()) >= 0 ? 'PENDING' : ($p['status'] ?? null)] : [],
        );
        $this->write('payment', $id, $next);

        return $next;
    }

    public function deletePayment(string $id): void
    {
        $p = $this->mustGet($id);
        if (in_array($p['status'] ?? null, self::PAID, true)) {
            throw Errors::rule('ASAAS_invalid_action', 'Cobrança paga não pode ser removida.');
        }
        $this->write('payment', $id, array_merge($p, ['deleted' => true]));
    }

    public function receiveInCash(string $id, array $input): array
    {
        $p = $this->mustGet($id);
        $next = array_merge($p, ['status' => 'RECEIVED_IN_CASH', 'paymentDate' => $input['paymentDate'], 'clientPaymentDate' => $input['paymentDate'], 'value' => $p['value'], 'netValue' => $input['value']]);
        $this->write('payment', $id, $next);

        return $next;
    }

    public function undoReceivedInCash(string $id): array
    {
        $p = $this->mustGet($id);
        $next = array_merge($p, ['status' => strcmp((string) $p['dueDate'], self::isoDay()) < 0 ? 'OVERDUE' : 'PENDING', 'paymentDate' => null, 'clientPaymentDate' => null]);
        $this->write('payment', $id, $next);

        return $next;
    }

    public function refund(string $id, array $input): array
    {
        $p = $this->mustGet($id);
        $already = $p['refundedValue'] ?? 0;
        $refunded = self::round2($already + ($input['value'] ?? $p['value'] - $already));
        $next = array_merge($p, ['refundedValue' => $refunded, 'status' => $refunded >= $p['value'] ? 'REFUNDED' : $p['status']]);
        $this->write('payment', $id, $next);

        return $next;
    }

    /**
     * Como o sandbox: os cartões de `DECLINED_TEST_CARDS` são recusados com a mensagem do Asaas; os outros confirmam a
     * cobrança na hora (e, na assinatura, geram a cobrança do ciclo seguinte, como em "Simular pagamento"). Do cartão,
     * a cobrança guarda só o final e a bandeira, como o Asaas devolve.
     */
    public function payWithCreditCard(string $id, #[\SensitiveParameter] array $input): array
    {
        $p = $this->mustGet($id);
        if (! in_array($p['status'] ?? null, ['PENDING', 'OVERDUE'], true)) {
            throw Errors::rule('ASAAS_invalid_action', 'Esta cobrança não pode mais ser paga.');
        }
        $number = (string) preg_replace('/\D/', '', (string) ($input['creditCard']['number'] ?? ''));
        if (in_array($number, self::DECLINED_TEST_CARDS, true)) {
            throw new AppError(422, 'ASAAS_invalid_creditCard', 'Transação não autorizada. Verifique os dados do cartão de crédito e tente novamente.', ['status' => 400]);
        }
        $brand = match (true) {
            (bool) preg_match('/^3[47]/', $number) => 'AMEX',
            (bool) preg_match('/^(5[1-5]|2[2-7])/', $number) => 'MASTERCARD',
            str_starts_with($number, '4') => 'VISA',
            default => 'UNKNOWN',
        };
        $paid = array_merge($this->simulate($id, 'PAYMENT_CONFIRMED')['payment'], [
            'billingType' => 'CREDIT_CARD',
            'creditCard' => ['creditCardNumber' => substr($number, -4), 'creditCardBrand' => $brand],
        ]);
        $this->write('payment', $id, $paid);

        return $paid;
    }

    public function identificationField(string $id): ?array
    {
        $digits = substr(str_pad((string) preg_replace('/\D/', '', $id), 10, '7'), 0, 10);
        $p = $this->read('payment', $id);
        // Como no boleto de verdade, o fim da linha é o vencimento (em dias) e o valor (em centavos): muda quando eles mudam.
        $due = (int) floor((int) strtotime(($p['dueDate'] ?? self::isoDay()).'T00:00:00Z') / 86400) % 10000;

        return ['identificationField' => sprintf('23793381286%s000090123456%04d%010d', $digits, $due, Money::toCents($p['value'] ?? 0)), 'nossoNumero' => $digits, 'barCode' => str_pad("2379$digits", 44, '0')];
    }

    public function pixQrCode(string $id): ?array
    {
        $p = $this->read('payment', $id);
        $value = $p ? number_format((float) Js::number($p['value'] ?? null), 2, '.', '') : '0.00';
        $payload = "00020101021226860014br.gov.bcb.pix2564pix.simulado.orvya.local/qr/v2/{$id}5204000053039865406{$value}5802BR5913ORVYA SIMULADO6009SAO PAULO62070503***6304ABCD";
        // PNG 1×1 transparente: o QR real não é gerado no modo simulado.
        $encodedImage = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

        return ['encodedImage' => $encodedImage, 'payload' => $payload, 'expirationDate' => ($p['dueDate'] ?? self::isoDay()).' 23:59:59'];
    }

    public function listInvoices(array $filter): array
    {
        $payment = $filter['payment'] ?? null;

        return array_values(array_filter($this->all('invoice'), static fn ($i) => ! Js::truthy($payment) || ($i['payment'] ?? null) === $payment));
    }

    public function createInvoice(array $input): array
    {
        if (Js::truthy($input['externalReference'] ?? null)) {
            foreach ($this->all('invoice') as $i) {
                if (($i['externalReference'] ?? null) === $input['externalReference']) {
                    return $i;
                }
            }
        }
        $id = self::rid('sim_inv');
        // Emissão imediata quando a data é hoje (o Asaas emite na data agendada).
        $invoice = ['id' => $id, 'status' => strcmp((string) $input['effectiveDate'], self::isoDay()) <= 0 ? 'AUTHORIZED' : 'SCHEDULED', 'payment' => $input['payment'] ?? null, 'number' => null, 'pdfUrl' => null, 'xmlUrl' => null, 'value' => $input['value'], 'effectiveDate' => $input['effectiveDate'], 'serviceDescription' => $input['serviceDescription']]
            + (array_key_exists('externalReference', $input) ? ['externalReference' => $input['externalReference']] : []);
        $this->write('invoice', $id, $invoice);

        return $invoice;
    }

    public function municipalServices(string $description): array
    {
        $all = [
            ['id' => 'sim_svc_1714', 'description' => '17.14 - Advocacia', 'issTax' => 5],
            ['id' => 'sim_svc_1701', 'description' => '17.01 - Assessoria ou consultoria de qualquer natureza', 'issTax' => 5],
            ['id' => 'sim_svc_1719', 'description' => '17.19 - Contabilidade, inclusive serviços técnicos e auxiliares', 'issTax' => 5],
        ];
        $q = mb_strtolower(Js::trim($description));

        return array_values(array_filter($all, static fn ($s) => $q === '' || str_contains(mb_strtolower($s['description']), $q)));
    }

    public function listWebhooks(): array
    {
        return $this->all('webhook');
    }

    public function saveWebhook(array $cfg): array
    {
        $existing = null;
        foreach ($this->listWebhooks() as $w) {
            if (($w['name'] ?? null) === ($cfg['name'] ?? null)) {
                $existing = $w;
                break;
            }
        }
        $id = $existing['id'] ?? self::rid('sim_whk');
        $stored = array_merge($cfg, ['id' => $id]);
        unset($stored['authToken']);
        $this->write('webhook', $id, $stored);

        return ['id' => $id];
    }

    public function deleteWebhook(string $id): void
    {
        $this->redis->hdel($this->k('webhook'), $id);
    }

    public function removeBackoff(string $id): void
    {
        // nada a fazer no simulado
    }

    public function sandboxConfirm(string $id): void
    {
        throw Errors::conflict('NOT_SANDBOX', 'Use "Simular pagamento" no modo simulado.');
    }

    public function sandboxOverdue(string $id): void
    {
        throw Errors::conflict('NOT_SANDBOX', 'Use "Simular pagamento" no modo simulado.');
    }

    /**
     * Aplica um evento simulado à cobrança (pagamento, vencimento, estorno) e devolve a cobrança atualizada.
     * Ao pagar uma cobrança de assinatura, gera a cobrança do próximo ciclo (como o Asaas faz gradualmente).
     *
     * @return array{payment: array<string, mixed>, created?: array<string, mixed>}
     */
    public function simulate(string $id, string $event): array
    {
        $p = $this->mustGet($id);
        $created = null;
        $today = self::isoDay();
        if ($event === 'PAYMENT_RECEIVED' || $event === 'PAYMENT_CONFIRMED') {
            $next = array_merge($p, ['status' => $event === 'PAYMENT_RECEIVED' ? 'RECEIVED' : 'CONFIRMED', 'paymentDate' => $today, 'clientPaymentDate' => $today, 'confirmedDate' => $today]);
            if (Js::truthy($p['subscription'] ?? null)) {
                $s = $this->read('subscription', $p['subscription']);
                if ($s && ! Js::truthy($s['deleted'] ?? null) && ($s['status'] ?? null) === 'ACTIVE') {
                    $due = self::addCycle(strcmp((string) $s['nextDueDate'], (string) $p['dueDate']) > 0 ? $s['nextDueDate'] : $p['dueDate'], $s['cycle'] ?? null);
                    $pending = false;
                    foreach ($this->subscriptionPayments($s['id']) as $x) {
                        if ($x['id'] !== $p['id'] && ($x['status'] ?? null) === 'PENDING') {
                            $pending = true;
                            break;
                        }
                    }
                    if (! $pending) {
                        $created = $this->newPayment(['customer' => $s['customer'], 'value' => $s['value'], 'dueDate' => $due, 'billingType' => $s['billingType'], 'description' => $s['description'] ?? null, 'externalReference' => $s['externalReference'] ?? null], $s['id']);
                        $this->write('payment', $created['id'], $created);
                    }
                    $this->write('subscription', $s['id'], array_merge($s, ['nextDueDate' => $due]));
                }
            }
        } elseif ($event === 'PAYMENT_OVERDUE') {
            $next = array_merge($p, ['status' => 'OVERDUE']);
        } elseif ($event === 'PAYMENT_REFUNDED') {
            $next = array_merge($p, ['status' => 'REFUNDED', 'refundedValue' => $p['value']]);
        } else {
            throw Errors::rule('INVALID_EVENT', 'Evento não suportado na simulação.');
        }
        $this->write('payment', $id, $next);

        return ['payment' => $next] + ($created !== null ? ['created' => $created] : []);
    }

    /** Altera a cobrança no "Asaas" sem gerar webhook (testes de conciliação: evento perdido). */
    public function mutateSilently(string $id, array $patch): void
    {
        $p = $this->mustGet($id);
        $this->write('payment', $id, array_merge($p, $patch));
    }
}
