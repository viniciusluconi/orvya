<?php

namespace App\Modules\Efi;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Shared\Money;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Modules\Asaas\SimulatedAsaasGateway;
use App\Modules\Charges\ChargeDetailsGateway;
use App\Modules\Charges\ChargeGateway;
use App\Modules\Charges\ChargeMirrorGateway;
use App\Modules\Charges\SimulatableGateway;

/**
 * Efí simulada (DECISOES D-08): reaproveita o armazenamento do gateway simulado (Redis, ids `sim_pay_…`)
 * com as regras da Efí — pagador na própria cobrança, parcelamento só por carnê, sem NFS-e, só vencimento editável.
 */
class SimulatedEfiGateway implements ChargeDetailsGateway, ChargeGateway, ChargeMirrorGateway, SimulatableGateway
{
    public string $provider = 'EFI';

    public array $capabilities = EfiGateway::EFI_CAPABILITIES;

    public string $mode = 'SIMULATED';

    public function __construct(public readonly SimulatedAsaasGateway $store) {}

    public function test(): array
    {
        $r = $this->store->test();

        return ['ok' => true, 'walletId' => $r['walletId'] ?? null, 'balance' => null];
    }

    public function createCustomer(array $input): array
    {
        throw EfiGateway::unsupported('O cadastro de clientes');
    }

    public function getCustomer(string $id): ?array
    {
        return null;
    }

    public function listCustomers(): array
    {
        return [];
    }

    public function createPayment(array $input): array
    {
        if (! Js::truthy($input['payer'] ?? null)) {
            throw Errors::rule('CONTACT_MISSING_DOCUMENT', 'Informe os dados do pagador para emitir a cobrança na Efí.');
        }
        $carnet = ($input['billingType'] ?? null) === 'CARNET';
        if (($input['installmentCount'] ?? 1) > 1 && ! $carnet) {
            throw Errors::field('installmentCount', 'Na Efí, o parcelamento é feito pelo carnê.');
        }
        $discount = $input['discount'] ?? null;
        if ($carnet && is_array($discount) && $discount['value'] > 0) {
            throw Errors::field('discount', 'O carnê da Efí não aceita desconto.');
        }
        if (($input['fine']['type'] ?? null) === 'FIXED' && $input['fine']['value'] > 0) {
            throw EfiGateway::unsupported('A multa em valor fixo');
        }

        return EfiGateway::noFee($this->store->createPayment(array_merge($input, ['customer' => Validators::cleanCpfCnpj((string) ($input['payer']['document'] ?? '')), 'postalService' => false])));
    }

    public function getPayment(string $id): ?array
    {
        $p = $this->store->getPayment($id);

        return $p !== null ? EfiGateway::noFee($p) : null;
    }

    public function findPaymentByExternalReference(string $ref): ?array
    {
        $p = $this->store->findPaymentByExternalReference($ref);

        return $p !== null ? EfiGateway::noFee($p) : null;
    }

    public function listPayments(array $filter): array
    {
        return array_map(EfiGateway::noFee(...), $this->store->listPayments($filter));
    }

    public function updatePayment(string $id, array $input): array
    {
        return EfiGateway::noFee($this->store->updatePayment($id, Js::truthy($input['dueDate'] ?? null) ? ['dueDate' => $input['dueDate']] : []));
    }

    public function deletePayment(string $id): void
    {
        $this->store->deletePayment($id);
    }

    public function identificationField(string $id): ?array
    {
        return $this->store->identificationField($id);
    }

    public function pixQrCode(string $id): ?array
    {
        return $this->store->pixQrCode($id);
    }

    public function listInvoices(array $filter): array
    {
        return [];
    }

    public function createInvoice(array $input): array
    {
        throw EfiGateway::unsupported('A nota fiscal (NFS-e)');
    }

    public function municipalServices(string $description): array
    {
        throw EfiGateway::unsupported('A nota fiscal (NFS-e)');
    }

    public function listWebhooks(): array
    {
        return [];
    }

    public function saveWebhook(array $cfg): array
    {
        throw EfiGateway::unsupported('O registro de webhook');
    }

    public function deleteWebhook(string $id): void
    {
        // nada a remover
    }

    public function sandboxConfirm(string $id): void
    {
        $this->store->sandboxConfirm($id);
    }

    public function sandboxOverdue(string $id): void
    {
        $this->store->sandboxOverdue($id);
    }

    public function simulate(string $id, string $event): array
    {
        return ['payment' => EfiGateway::noFee($this->store->simulate($id, $event)['payment'])];
    }

    public function listCreated(string $begin, string $end): array
    {
        $rows = array_filter($this->store->listPayments([]), static fn (array $p) => ! Js::truthy($p['dateCreated'] ?? null) || (strcmp($p['dateCreated'], $begin) >= 0 && strcmp($p['dateCreated'], $end) <= 0));

        return array_map(EfiGateway::noFee(...), array_values($rows));
    }

    public function linkReference(string $id, string $ref): void
    {
        $p = $this->store->getPayment($id);
        if ($p !== null && Js::truthy($p['installment'] ?? null)) {
            throw EfiGateway::unsupported('O vínculo de parcelas de carnê');
        }
        $this->store->updatePayment($id, ['externalReference' => $ref]);
    }

    /** @return list<array{at: string, message: string}> */
    private function simHistory(array $p): array
    {
        $at = static fn (mixed $d) => Js::truthy($d) ? "$d 00:00:00" : '';
        $out = [['at' => $at($p['dateCreated'] ?? null), 'message' => 'Cobrança criada'], ...($p['notes'] ?? [])];
        if (in_array($p['status'] ?? null, ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'], true)) {
            $out[] = ['at' => $at($p['paymentDate'] ?? null), 'message' => $p['status'] === 'RECEIVED_IN_CASH' ? 'Pagamento confirmado manualmente' : 'Pagamento confirmado'];
        }
        if (Js::truthy($p['deleted'] ?? null)) {
            $out[] = ['at' => '', 'message' => 'Cobrança cancelada'];
        }

        return $out;
    }

    /** @return list<array<string, mixed>> */
    private function parcelsOf(string $installment): array
    {
        $rows = array_values(array_filter($this->store->listPayments([]), static fn (array $p) => ($p['installment'] ?? null) === $installment));
        usort($rows, static fn ($a, $b) => ($a['installmentNumber'] ?? 0) <=> ($b['installmentNumber'] ?? 0));

        return $rows;
    }

    private function customerOf(array $p): array
    {
        return ['name' => $p['payer']['name'] ?? null, 'document' => $p['payer']['document'] ?? $p['customer'] ?? null, 'email' => $p['payer']['email'] ?? null, 'phone' => null, 'address' => null];
    }

    public function chargeDetail(string $id): ?array
    {
        $raw = $this->store->getPayment($id);
        if ($raw === null) {
            return null;
        }
        $p = EfiGateway::noFee($raw);
        $installment = $p['installment'] ?? null;
        $parcels = Js::truthy($installment) ? count($this->parcelsOf((string) $installment)) : null;

        return [
            'payment' => $p,
            'customer' => $this->customerOf($p),
            'history' => $this->simHistory($raw),
            'items' => [['name' => $p['description'] ?? 'Cobrança', 'value' => $p['value'], 'amount' => 1]],
            'links' => ['view' => $p['invoiceUrl'] ?? null, 'pdf' => $p['bankSlipUrl'] ?? null],
            'carnet' => Js::truthy($installment) ? ['id' => $installment, 'parcel' => $p['installmentNumber'] ?? null, 'parcels' => $parcels] : null,
            'createdAt' => $p['dateCreated'] ?? null,
        ];
    }

    public function carnetDetail(string $carnetId): ?array
    {
        $parcels = $this->parcelsOf($carnetId);
        if ($parcels === []) {
            return null;
        }
        $first = $parcels[0];
        $sum = 0;
        foreach ($parcels as $p) {
            $sum += Js::number($p['value']);
        }
        $total = EfiStatus::num(Money::round((float) $sum * 100) / 100);
        $dateCreated = $first['dateCreated'] ?? null;
        $allDeleted = array_filter($parcels, static fn ($p) => ! Js::truthy($p['deleted'] ?? null)) === [];

        return [
            'id' => $carnetId,
            'status' => $allDeleted ? 'canceled' : 'active',
            'value' => $total,
            'createdAt' => Js::truthy($dateCreated) ? "$dateCreated 00:00:00" : null,
            'customer' => $this->customerOf($first),
            'history' => [['at' => Js::truthy($dateCreated) ? "$dateCreated 00:00:00" : '', 'message' => 'Carnê criado'], ...($first['notes'] ?? [])],
            'items' => [['name' => (string) preg_replace('/^Parcela \d+ de \d+\. /', '', (string) ($first['description'] ?? 'Cobrança')), 'value' => $total, 'amount' => 1]],
            'links' => ['view' => $first['invoiceUrl'] ?? null, 'pdf' => $first['bankSlipUrl'] ?? null, 'cover' => null],
            'parcels' => array_map(static fn (array $p) => EfiGateway::noFee($p) + ['links' => ['view' => $p['invoiceUrl'] ?? null, 'pdf' => $p['bankSlipUrl'] ?? null]], $parcels),
        ];
    }

    public function settle(string $id): void
    {
        $p = $this->store->getPayment($id);
        if ($p === null || Js::truthy($p['deleted'] ?? null)) {
            throw new AppError(404, 'EFI_NOT_FOUND', 'Cobrança não encontrada na Efí (simulado).');
        }
        $this->store->receiveInCash($id, ['paymentDate' => EfiStatus::todaySP(), 'value' => $p['value']]);
    }

    public function cancelCarnet(string $carnetId): void
    {
        foreach ($this->parcelsOf($carnetId) as $p) {
            if (! Js::truthy($p['deleted'] ?? null) && in_array($p['status'] ?? null, ['PENDING', 'OVERDUE'], true)) {
                $this->store->deletePayment($p['id']);
            }
        }
    }

    public function addNote(array $target, string $description): void
    {
        $id = array_key_exists('carnetId', $target) ? ($this->parcelsOf($target['carnetId'])[0]['id'] ?? null) : $target['chargeId'];
        $p = Js::truthy($id) ? $this->store->getPayment($id) : null;
        if ($p === null) {
            throw new AppError(404, 'EFI_NOT_FOUND', 'Cobrança não encontrada na Efí (simulado).');
        }
        $now = substr(str_replace('T', ' ', Js::isoFromMs(Js::now() - 3 * 3600000)), 0, 19);
        $this->store->mutateSilently($p['id'], ['notes' => [...($p['notes'] ?? []), ['at' => $now, 'message' => $description]]]);
    }

    public function resend(array $target, string $email): void
    {
        // simulado: nenhum e-mail sai
    }
}
