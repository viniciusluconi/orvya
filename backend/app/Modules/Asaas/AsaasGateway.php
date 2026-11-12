<?php

namespace App\Modules\Asaas;

use App\Modules\Charges\ChargeGateway;

/**
 * Gateway Asaas completo (asaas.gateway.ts): cobranças do escritório (ChargeGateway) + assinaturas e operações da
 * plataforma (A1). Implementações: RealAsaasGateway (HTTP) e SimulatedAsaasGateway (DECISOES D-08).
 *
 * - AsaasSubscription: id, customer, value, cycle, billingType, nextDueDate, status, description?, externalReference?, deleted?
 * - SubscriptionInput: customer, billingType, value, nextDueDate, cycle (MONTHLY | YEARLY), description?, externalReference?,
 *   fine? { value }, interest? { value }
 *
 * Nos arrays de entrada, chave ausente equivale a `undefined` do original; `null` é enviado como `null`.
 */
interface AsaasGateway extends ChargeGateway
{
    public const ASAAS_CAPABILITIES = [
        'customers' => true, 'invoices' => true, 'installments' => true, 'webhookAutoSetup' => true, 'slipHosts' => ['asaas.com'],
        'billingTypes' => ['UNDEFINED', 'BOLETO', 'CREDIT_CARD', 'PIX'], 'installmentBillingTypes' => null,
        'editableFields' => ['value', 'dueDate', 'billingType', 'description', 'fine', 'interest', 'discount', 'postalService'],
        'fixedFine' => true, 'postalService' => true, 'feeReporting' => true, 'sandboxOverdue' => true, 'pixOnBoleto' => false,
    ];

    /** @return array{id: string} */
    public function updateCustomer(string $id, array $input): array;

    public function createSubscription(array $input): array;

    public function updateSubscription(string $id, array $input): array;

    public function deleteSubscription(string $id): void;

    public function getSubscription(string $id): ?array;

    public function findSubscriptionByExternalReference(string $ref): ?array;

    /** @return list<array<string, mixed>> */
    public function subscriptionPayments(string $id): array;

    /**
     * Paga agora, com o cartão informado, uma cobrança já emitida (`POST /payments/{id}/payWithCreditCard`), sem
     * tokenização. Entrada: `creditCard` { holderName, number, expiryMonth, expiryYear (4 dígitos), ccv } e
     * `creditCardHolderInfo` { name, email, cpfCnpj, postalCode, addressNumber, addressComplement?, phone, mobilePhone? }.
     * Os dados seguem só para o Asaas: nunca são gravados nem registrados. Devolve a cobrança após a tentativa.
     *
     * @param  array{creditCard: array<string, string>, creditCardHolderInfo: array<string, ?string>}  $input
     * @return array<string, mixed>
     */
    public function payWithCreditCard(string $id, #[\SensitiveParameter] array $input): array;

    /** @param array{paymentDate: string, value: int|float, notifyCustomer?: bool} $input */
    public function receiveInCash(string $id, array $input): array;

    public function undoReceivedInCash(string $id): array;

    /** @param array{value?: int|float, description?: string} $input */
    public function refund(string $id, array $input): array;

    public function removeBackoff(string $id): void;
}
