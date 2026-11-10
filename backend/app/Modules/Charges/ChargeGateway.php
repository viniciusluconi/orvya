<?php

namespace App\Modules\Charges;

/**
 * Contrato neutro das cobranças do escritório (A2, charge-gateway.ts): cada provedor (Asaas, Efí) implementa este gateway
 * e devolve as cobranças no vocabulário canônico (PENDING, CONFIRMED, RECEIVED, RECEIVED_IN_CASH, OVERDUE, CANCELED,
 * REFUNDED…), de modo que webhooks, conciliação e regras de lançamentos/faturas não dependam do provedor.
 *
 * Os tipos do original são arrays com as mesmas chaves:
 *
 * - CustomerInput: name, cpfCnpj, email?, mobilePhone?, phone?, postalCode?, address?, addressNumber?, complement?, province?,
 *   externalReference?, notificationDisabled?
 * - GatewayCustomer: id, name, email?, cpfCnpj?, externalReference?, deleted?
 * - ChargePayer (provedores sem cadastro de clientes, como a Efí): name, document (só dígitos), email?, phone?,
 *   address? { street, number, complement, district, zipCode, city, state }
 * - GatewayPayment: id, customer (cliente no provedor ou documento do pagador), payer? { name, document?, email? },
 *   subscription?, value, netValue?, billingType, status, dueDate, paymentDate?, clientPaymentDate?, confirmedDate?,
 *   invoiceUrl?, bankSlipUrl?, externalReference?, description?, refundedValue?, deleted?, dateCreated?, installment?,
 *   installmentNumber?, postalService?, fine? { value, type? }, interest? { value }, discount? { value, dueDateLimitDays?, type? }
 * - PaymentInput: customer, payer?, billingType, value? (ausente no parcelamento), dueDate, description?, externalReference?,
 *   fine?, interest?, discount?, installmentCount?, totalValue?, postalService?
 * - ChargeListFilter: dueFrom?, dueTo?, externalReference?
 * - InvoiceInput: payment?, serviceDescription, observations, externalReference?, value, deductions, effectiveDate,
 *   municipalServiceId?, municipalServiceCode?, municipalServiceName, taxes { retainIss, iss, pis, cofins, csll, inss, ir }
 * - GatewayInvoice: id, status, payment?, number?, pdfUrl?, xmlUrl?, value?, effectiveDate?, statusDescription?, serviceDescription?
 * - MunicipalService: id, description, issTax?
 * - WebhookConfig: id?, name, url, email?, enabled, interrupted, apiVersion, authToken?, sendType, events
 * - ChargeCapabilities (o que falta é recusado pela API e escondido na interface): customers, invoices, installments,
 *   billingTypes, installmentBillingTypes (null = todas), webhookAutoSetup, slipHosts, editableFields (value, dueDate,
 *   billingType, description, fine, interest, discount, postalService), fixedFine, postalService, feeReporting,
 *   sandboxOverdue, pixOnBoleto
 */
interface ChargeGateway
{
    /** ASAAS | EFI. */
    public string $provider { get; }

    /** SIMULATED | SANDBOX | PRODUCTION. */
    public string $mode { get; }

    /** @var array<string, mixed> */
    public array $capabilities { get; }

    /** @return array{ok: true, walletId: ?string, balance: int|float|null} */
    public function test(): array;

    /** @return array{id: string} */
    public function createCustomer(array $input): array;

    public function getCustomer(string $id): ?array;

    /** @return list<array<string, mixed>> */
    public function listCustomers(): array;

    public function createPayment(array $input): array;

    public function getPayment(string $id): ?array;

    public function findPaymentByExternalReference(string $ref): ?array;

    /** @return list<array<string, mixed>> */
    public function listPayments(array $filter): array;

    public function updatePayment(string $id, array $input): array;

    public function deletePayment(string $id): void;

    /** @return array{identificationField: string, nossoNumero?: string, barCode?: string}|null */
    public function identificationField(string $id): ?array;

    /** @return array{encodedImage: string, payload: string, expirationDate: string}|null */
    public function pixQrCode(string $id): ?array;

    /** @return list<array<string, mixed>> */
    public function listInvoices(array $filter): array;

    public function createInvoice(array $input): array;

    /** @return list<array<string, mixed>> */
    public function municipalServices(string $description): array;

    /** @return list<array<string, mixed>> */
    public function listWebhooks(): array;

    /** @return array{id: string} */
    public function saveWebhook(array $cfg): array;

    public function deleteWebhook(string $id): void;

    public function sandboxConfirm(string $id): void;

    public function sandboxOverdue(string $id): void;
}
