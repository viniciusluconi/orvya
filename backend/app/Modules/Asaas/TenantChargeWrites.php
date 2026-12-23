<?php

namespace App\Modules\Asaas;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Core\Support\RequestIntent;
use App\Models\Contact;
use App\Models\FinancialAccount;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;
use Throwable;

/**
 * Emissão, edição e remoção das cobranças avulsas no provedor credenciado na conta. Cobrança gerada por lançamento ou
 * fatura do Orvya não é alterada aqui: a remoção passa pelo registro de origem.
 */
class TenantChargeWrites
{
    /** Recibos da mesma solicitação: a referência escolhida antes de chamar o provedor e a cobrança que ele devolveu. */
    private const STARTED = 'financial.charge.start';

    private const ISSUED = 'financial.charge.create';

    public function __construct(
        private TenantAsaasService $tenantAsaas,
        private AuditService $audit,
        private TenantChargeCache $cache,
        private TenantChargeAccount $accounts,
        private TenantChargeViews $views,
        private TenantChargeRules $rules,
        private TenantChargeProviderData $data,
        private TenantChargeCarnets $carnets,
    ) {}

    /**
     * `$key` identifica a solicitação (cabeçalho Idempotency-Key): repetida depois de uma resposta perdida, devolve a
     * cobrança que o provedor já aceitou. Sem ela (aplicativos antigos), cada chamada emite uma cobrança.
     *
     * @return array<string, mixed>
     */
    public function create(array $input, ?string $key = null): array
    {
        [$account, $gw] = $this->accounts->credentialed($input['accountId']);
        if ($key === null || $key === '') {
            return $this->issue($account, $gw, $input, null);
        }

        return $this->exclusive($key, function () use ($account, $gw, $input, $key) {
            $issued = Db::tx(static fn () => RequestIntent::find($key, self::ISSUED, $input));
            if ($issued) {
                $payment = $this->rules->payment($gw, $issued['ids'][0]);

                return $this->views->view($payment, $this->data->customers($account, $gw, [$payment['customer'] ?? '']), []) + self::notice($issued['ids'][1] ?? null);
            }

            return $this->issue($account, $gw, $input, $key);
        });
    }

    /**
     * A chamada ao provedor não cabe na transação do recibo: a referência externa é gravada antes dela, e a repetição
     * procura por essa referência no provedor antes de emitir.
     *
     * @return array<string, mixed>
     */
    private function issue(FinancialAccount $account, object $gw, array $input, ?string $key): array
    {
        $contact = Contact::query()->where('id', $input['contactId'])->whereNull('deletedAt')->first();
        if (! $contact) {
            throw Errors::field('contactId', 'Cliente não encontrado.');
        }
        $value = Js::number($input['value']);
        $started = $key !== null ? Db::tx(static fn () => RequestIntent::find($key, self::STARTED, $input)) : null;
        $externalReference = $started['ids'][0] ?? 'charge:'.Str::uuid();
        $payment = $started ? $gw->findPaymentByExternalReference($externalReference) : null;
        if ($payment === null) {
            if (! $account->isActive) {
                throw Errors::field('accountId', 'Conta inativa');
            }
            if (strcmp($input['dueDate'], TenantChargeFormat::todaySP()) < 0) {
                throw Errors::field('dueDate', 'A data de vencimento deve ser hoje ou futura.');
            }
            $terms = self::terms($gw, $input);
            $this->rules->requireSupported($gw, $terms);
            ['customer' => $customer, 'payer' => $payer] = $this->tenantAsaas->customerFor($account, $gw, $contact);
            if ($key !== null) {
                Db::tx(static fn () => RequestIntent::accept($key, self::STARTED, $input, static fn () => [$externalReference]));
            }
            $description = self::description($account, $input['description'] ?? null);
            $payment = $gw->createPayment(array_merge(
                ['customer' => $customer, 'payer' => $payer, 'billingType' => $input['billingType'], 'dueDate' => $input['dueDate']],
                $description !== '' ? ['description' => $description] : [],
                ['externalReference' => $externalReference, 'postalService' => $input['postalService']],
                $this->rules->adjustments($terms),
                $input['installmentCount'] > 1 ? ['installmentCount' => $input['installmentCount'], 'totalValue' => $value] : ['value' => $value],
            ));
        }
        if ($key !== null) {
            // O aviso da emissão não volta do provedor depois: vai no recibo, ao lado do id, para a resposta repetida.
            Db::tx(static fn () => RequestIntent::accept($key, self::ISSUED, $input, static fn () => [$payment['id'], ...array_values(self::notice($payment['notice'] ?? null))]));
        }
        $this->cache->invalidate($account->id);
        $this->audit->log([
            'action' => 'financial.charge.create',
            'entity' => 'Charge',
            'entityId' => $payment['id'],
            'after' => ['accountId' => $account->id, 'contactId' => $contact->id, 'billingType' => $input['billingType'], 'value' => $value, 'dueDate' => $input['dueDate'], 'installmentCount' => $input['installmentCount'], 'externalReference' => $externalReference],
        ]);
        $cus = [($payment['customer'] ?? '') => ['name' => $contact->name, 'email' => $contact->emails[0]['address'] ?? null, 'contactId' => $contact->id]];
        // O boleto (ou cada parcela do carnê) vai sozinho para os documentos do cliente.
        app(ChargeSlipArchive::class)->schedule($account, $payment + ['billingType' => $input['billingType'], 'externalReference' => $externalReference], $contact->id, null, self::label($account, $input['description'] ?? null, $contact->name));

        return $this->views->view($payment, $cus, []) + self::notice($payment['notice'] ?? null);
    }

    /** O que o provedor não aceitou como foi pedido; o campo só existe quando há aviso. @return array{notice?: string} */
    private static function notice(?string $text): array
    {
        return Js::truthy($text) ? ['notice' => $text] : [];
    }

    /**
     * Descrição com as instruções da conta, como na cobrança de lançamento ou fatura. A replicada de outra cobrança já as
     * traz no fim.
     */
    private static function description(FinancialAccount $account, ?string $text): string
    {
        $text = Js::trim((string) $text);
        $instructions = Js::trim((string) (((array) ($account->chargeSettings ?? []))['instructions'] ?? ''));
        $parts = array_filter([$text, str_ends_with($text, $instructions) ? '' : $instructions], static fn ($part) => $part !== '');

        return mb_substr(implode(' — ', $parts), 0, 500);
    }

    /**
     * Nome da cobrança no documento do boleto: a descrição sem o número da parcela e sem as instruções da conta ou, na
     * falta dela, o cliente.
     */
    private static function label(FinancialAccount $account, ?string $description, string $customer): string
    {
        $text = Js::trim((string) preg_replace('/^Parcela \d+ de \d+(\.\s*|$)/', '', (string) $description));
        $instructions = Js::trim((string) (((array) ($account->chargeSettings ?? []))['instructions'] ?? ''));
        if ($instructions !== '' && ($text === $instructions || str_ends_with($text, " — $instructions"))) {
            $text = Js::trim((string) preg_replace('/ —$/u', '', Js::trim(substr($text, 0, -strlen($instructions)))));
        }

        return $text !== '' ? $text : $customer;
    }

    /**
     * Juros e multa que o provedor cobra de verdade: na Efí, o link de cartão não tem nenhum dos dois e os juros têm teto.
     * O que passa do teto é recusado, porque o boleto sairia com menos do que a tela mostra.
     */
    private static function terms(object $gw, array $input): array
    {
        if ($gw->provider !== 'EFI') {
            return $input;
        }
        if ($input['billingType'] === 'CREDIT_CARD') {
            return array_merge($input, ['interestPct' => 0, 'fine' => ['type' => 'PERCENTAGE', 'value' => 0]]);
        }
        Schemas::requireEfiInterest($input['interestPct']);

        return $input;
    }

    /** Uma emissão por vez para a mesma solicitação: a segunda espera a primeira terminar para reaproveitá-la. */
    private function exclusive(string $key, callable $fn): array
    {
        $lock = 'lock:charge:'.Ctx::tenantId().':'.hash('sha256', Ctx::userId().':'.$key);
        $token = bin2hex(random_bytes(24));
        if (! Redis::connection()->set($lock, $token, 'EX', 300, 'NX')) {
            throw Errors::conflict('CHARGE_IN_PROGRESS', 'A cobrança já está sendo emitida. Aguarde alguns segundos e tente de novo.');
        }
        try {
            return $fn();
        } finally {
            // Redis fora: a trava expira no TTL; a falha ao soltar não pode mascarar a cobrança já emitida.
            try {
                Redis::connection()->eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, $lock, $token);
            } catch (Throwable) {
                // expira no TTL
            }
        }
    }

    /** @return array<string, mixed> */
    public function update(string $id, array $input): array
    {
        [$account, $gw] = $this->accounts->credentialed($input['accountId']);
        $p = $this->rules->payment($gw, $id);
        if (TenantChargeFormat::originOf($p)) {
            throw Errors::rule('CHARGE_LINKED', 'Esta cobrança foi gerada por um lançamento ou fatura do Orvya. Altere-a pelo registro de origem.');
        }
        if (! TenantChargeFormat::isEditable($p['status'] ?? null)) {
            throw Errors::conflict('CHARGE_NOT_EDITABLE', 'Somente cobranças aguardando pagamento ou vencidas podem ser alteradas.');
        }
        if (strcmp($input['dueDate'], TenantChargeFormat::todaySP()) < 0 && $input['dueDate'] !== ($p['dueDate'] ?? null)) {
            throw Errors::field('dueDate', 'A data de vencimento deve ser hoje ou futura.');
        }
        $this->rules->requireEditable($gw, $p, $input);
        // Provedores que só alteram o vencimento (Efí) recebem a data apenas quando ela muda.
        $fullUpdate = in_array('value', $gw->capabilities['editableFields'], true);
        $updated = $gw->updatePayment($id, array_merge(
            ['billingType' => $input['billingType'], 'value' => Js::number($input['value'])],
            $fullUpdate || $input['dueDate'] !== ($p['dueDate'] ?? null) ? ['dueDate' => $input['dueDate']] : [],
            ['description' => $input['description'] ?? '', 'postalService' => $input['postalService']],
            $this->rules->adjustments($input),
        ));
        $this->cache->invalidate($account->id);
        $this->audit->log([
            'action' => 'financial.charge.update',
            'entity' => 'Charge',
            'entityId' => $id,
            'before' => ['value' => $p['value'] ?? null, 'dueDate' => $p['dueDate'] ?? null, 'billingType' => $p['billingType'] ?? null, 'description' => $p['description'] ?? null],
            'after' => ['value' => Js::number($input['value']), 'dueDate' => $input['dueDate'], 'billingType' => $input['billingType'], 'description' => $input['description'] ?? null],
        ]);
        $cus = $this->data->customers($account, $gw, [$updated['customer'] ?? '']);
        $customer = $cus[$updated['customer'] ?? ''] ?? null;
        $labels = array_map(static fn (?string $text) => self::label($account, $text, (string) ($customer['name'] ?? '')), [$p['description'] ?? null, $input['description'] ?? null]);
        if ($fullUpdate || $input['dueDate'] !== ($p['dueDate'] ?? null)) {
            app(ChargeSlipArchive::class)->replace($account->id, $updated, $labels);
        }
        app(ChargeSlipArchive::class)->gained($account, $p['billingType'] ?? null, $updated, $customer['contactId'] ?? null, $labels[1]);
        $inv = $this->data->invoices($account, $gw, false);

        return $this->views->view($updated, $cus, $inv);
    }

    private function removeOne(FinancialAccount $account, object $gw, string $id): void
    {
        $p = $this->rules->payment($gw, $id);
        if (TenantChargeFormat::isPaid($p['status'] ?? null)) {
            throw Errors::conflict('CHARGE_ALREADY_PAID', 'A cobrança já foi paga e não pode ser removida.');
        }
        if (! TenantChargeFormat::isEditable($p['status'] ?? null)) {
            throw Errors::conflict('CHARGE_NOT_REMOVABLE', 'Somente cobranças aguardando pagamento ou vencidas podem ser removidas.');
        }
        $origin = TenantChargeFormat::originOf($p);
        // Cobrança em vigor de um lançamento ou fatura: o cancelamento também atualiza o registro de origem. As outras com a
        // mesma referência (repetidas, ou de um registro que não existe mais) saem direto do provedor.
        if ($origin && $this->currentChargeOf($origin) === $id) {
            try {
                $this->tenantAsaas->cancelCharge($origin['kind'], $origin['id']);
            } catch (AppError $e) {
                if ($e->status !== 404) {
                    throw $e;
                }
                $gw->deletePayment($id);
            }
        } else {
            $gw->deletePayment($id);
        }
        app(ChargeSlipArchive::class)->cancel([$id]);
        $this->audit->log(['action' => 'financial.charge.remove', 'entity' => 'Charge', 'entityId' => $id, 'before' => ['accountId' => $account->id, 'value' => $p['value'] ?? null, 'dueDate' => $p['dueDate'] ?? null, 'status' => $p['status'] ?? null, 'origin' => $origin['kind'] ?? null]]);
    }

    /** @param array{kind: string, id: string} $origin */
    private function currentChargeOf(array $origin): ?string
    {
        try {
            return $this->tenantAsaas->getCharge($origin['kind'], $origin['id'])['chargeExternalId'];
        } catch (AppError $e) {
            if ($e->status !== 404) {
                throw $e;
            }

            return null;
        }
    }

    private function removeCarnet(FinancialAccount $account, object $gw, string $id): void
    {
        $open = $this->views->expandCarnets($gw, [$id]);
        $this->carnets->cancelCarnetOf($account, $gw, substr($id, 7));
        app(ChargeSlipArchive::class)->cancel($open);
    }

    public function remove(string $id, string $accountId): void
    {
        [$account, $gw] = $this->accounts->credentialed($accountId);
        try {
            if (str_starts_with($id, 'carnet:')) {
                $this->removeCarnet($account, $gw, $id);

                return;
            }
            $this->removeOne($account, $gw, $id);
        } finally {
            $this->cache->invalidate($account->id);
        }
    }

    /** @return array{removed: int, failed: list<array{id: string, message: string}>} */
    public function removeMany(string $accountId, array $ids): array
    {
        [$account, $gw] = $this->accounts->credentialed($accountId);
        $failed = [];
        $removed = 0;
        foreach (array_values(array_unique($ids)) as $id) {
            try {
                if (str_starts_with($id, 'carnet:')) {
                    $this->removeCarnet($account, $gw, $id);
                } else {
                    $this->removeOne($account, $gw, $id);
                }
                $removed++;
            } catch (Throwable $e) {
                $failed[] = ['id' => $id, 'message' => $e->getMessage()];
            }
        }
        $this->cache->invalidate($account->id);

        return ['removed' => $removed, 'failed' => $failed];
    }
}
