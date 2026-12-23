<?php

namespace App\Modules\Asaas;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\ProviderCharge;
use App\Models\ProviderCustomerLink;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Charges\ProviderChargeMirrorService;
use App\Modules\Contacts\ContactsService;
use App\Modules\Contacts\Schemas as ContactSchemas;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Vínculo entre a cobrança e o contato do cadastro: pagador da cobrança, candidatos pelo CPF/CNPJ, vínculo escolhido na
 * tela e cadastro do contato a partir dos dados do pagador. O vínculo escolhido fica lembrado em ProviderCustomerLink.
 */
class TenantChargeContacts
{
    public function __construct(
        private ProviderChargeMirrorService $mirror,
        private AuditService $audit,
        private TenantChargeCache $cache,
        private TenantChargeAccount $accounts,
        private TenantChargeRules $rules,
        private TenantChargeProviderData $data,
    ) {}

    /**
     * Pagador e vínculo atual de uma cobrança (ou de um carnê, `carnet:<id>`). Na Efí vem do espelho, com o pagador e o
     * CPF/CNPJ na própria cobrança; no Asaas, do cliente do provedor.
     *
     * @return array{mirror: bool, externalId: ?string, carnetId: ?string, customerId: ?string, contactId: ?string, payer: array{name: ?string, document: ?string, email: ?string}}
     */
    private function chargeTarget(FinancialAccount $account, object $gw, string $id): array
    {
        if ($this->mirror->supports($account)) {
            $carnetId = str_starts_with($id, 'carnet:') ? substr($id, 7) : null;
            $row = ProviderCharge::query()->where('accountId', $account->id)->where($carnetId !== null ? 'carnetId' : 'externalId', $carnetId ?? $id)
                ->orderBy('dueDate')->first(['externalId', 'carnetId', 'contactId', 'payerName', 'payerDocument', 'payment']);
            if (! $row) {
                throw Errors::notFound('Cobrança não encontrada. Sincronize as cobranças e tente de novo.');
            }
            $payment = (array) $row->payment;
            $payer = (array) ($payment['payer'] ?? []);
            $document = Validators::cleanCpfCnpj((string) ($row->payerDocument ?? $payer['document'] ?? $payment['customer'] ?? ''));

            return [
                'mirror' => true, 'externalId' => $carnetId === null ? $id : null, 'carnetId' => $carnetId, 'customerId' => null, 'contactId' => $row->contactId,
                'payer' => ['name' => $row->payerName ?? ($payer['name'] ?? null), 'document' => $document !== '' ? $document : null, 'email' => $payer['email'] ?? null],
            ];
        }
        $p = $this->rules->payment($gw, $id);
        $customerId = Js::truthy($p['customer'] ?? null) ? (string) $p['customer'] : null;
        if ($customerId === null) {
            throw Errors::rule('CHARGE_WITHOUT_CUSTOMER', 'A cobrança não tem cliente no '.TenantChargeFormat::label($gw).'.');
        }
        try {
            $customer = (array) ($gw->getCustomer($customerId) ?? []);
        } catch (Throwable $e) {
            Log::warning("[TenantCharges] Cliente $customerId não consultado no provedor (conta {$account->id}): {$e->getMessage()}");
            $customer = [];
        }
        $document = Validators::cleanCpfCnpj((string) ($customer['cpfCnpj'] ?? ''));
        $contactId = ProviderCustomerLink::query()->where('accountId', $account->id)->where('provider', ChargeProviderRegistry::providerOf($account))
            ->where('externalCustomerId', $customerId)->orderBy('createdAt')->value('contactId');

        return [
            'mirror' => false, 'externalId' => $id, 'carnetId' => null, 'customerId' => $customerId, 'contactId' => $contactId,
            'payer' => ['name' => $customer['name'] ?? null, 'document' => $document !== '' ? $document : null, 'email' => $customer['email'] ?? null],
        ];
    }

    /** @return list<array{id: string, name: string, kind: string, email: ?string}> */
    private function contactsWithDocument(string $document): array
    {
        return Contact::query()->whereNull('deletedAt')
            ->where(static fn ($w) => $w->whereRaw("regexp_replace(coalesce(documents->>'cpf', ''), '\\D', '', 'g') = ?", [$document])
                ->orWhereRaw("upper(regexp_replace(coalesce(documents->>'cnpj', ''), '[^0-9A-Za-z]', '', 'g')) = ?", [$document]))
            ->orderBy('createdAt')->limit(20)->get(['id', 'name', 'kind', 'emails'])
            ->map(static fn (Contact $c) => ['id' => $c->id, 'name' => $c->name, 'kind' => $c->kind, 'email' => $c->emails[0]['address'] ?? null])->values()->all();
    }

    /**
     * Pagador da cobrança e os contatos com o mesmo CPF/CNPJ. Mais de um é duplicidade (o espelho da Efí não vincula
     * sozinho nesse caso e a tela oferece mesclar); nenhum, cadastrar o contato com os dados do pagador.
     *
     * @return array<string, mixed>
     */
    public function contactCandidates(string $id, string $accountId): array
    {
        [$account, $gw] = $this->accounts->credentialed($accountId);
        $t = $this->chargeTarget($account, $gw, $id);
        $linked = Js::truthy($t['contactId']) ? Contact::query()->where('id', $t['contactId'])->whereNull('deletedAt')->first(['id', 'name']) : null;
        $candidates = $t['payer']['document'] !== null ? $this->contactsWithDocument($t['payer']['document']) : [];

        return ['payer' => $t['payer'], 'linked' => $linked ? ['id' => $linked->id, 'name' => $linked->name] : null, 'candidates' => $candidates, 'duplicate' => count($candidates) > 1];
    }

    /** @return array{contact: array{id: string, name: string}, linked: int} */
    public function linkContact(string $id, array $input): array
    {
        [$account, $gw] = $this->accounts->credentialed($input['accountId']);
        $contact = Contact::query()->where('id', $input['contactId'])->whereNull('deletedAt')->first(['id', 'name']);
        if (! $contact) {
            throw Errors::field('contactId', 'Contato não encontrado.');
        }

        return $this->attachContact($account, $gw, $id, $this->chargeTarget($account, $gw, $id), $contact);
    }

    /**
     * Cadastra o contato com os dados do pagador (nome, CPF ou CNPJ e e-mail) e vincula a cobrança. Recusa quando já
     * existe contato com o documento, para não criar duplicidade.
     *
     * @return array{contact: array{id: string, name: string}, linked: int, created: bool}
     */
    public function createContact(string $id, string $accountId): array
    {
        [$account, $gw] = $this->accounts->credentialed($accountId);
        $t = $this->chargeTarget($account, $gw, $id);
        ['name' => $name, 'document' => $document, 'email' => $email] = $t['payer'];
        if (! Js::truthy($name)) {
            throw Errors::rule('CHARGE_PAYER_UNKNOWN', 'A cobrança não traz o nome do pagador para cadastrar o contato.');
        }
        if ($document !== null && $this->contactsWithDocument($document) !== []) {
            throw Errors::conflict('CONTACT_DOCUMENT_EXISTS', 'Já existe contato com este CPF/CNPJ: vincule a cobrança a ele.');
        }
        $company = $document !== null && strlen($document) === 14;
        $input = ContactSchemas::contact()->parse([
            'kind' => $company ? 'COMPANY' : 'PERSON', 'isClient' => true, 'name' => mb_substr((string) $name, 0, 200),
            'documents' => $document === null ? [] : [$company ? 'cnpj' : 'cpf' => $document],
            'emails' => Js::truthy($email) && filter_var($email, FILTER_VALIDATE_EMAIL) ? [['type' => 'BUSINESS', 'address' => (string) $email]] : [],
        ]);
        $created = app(ContactsService::class)->create($input);
        $contact = Contact::query()->findOrFail($created['id']);

        return $this->attachContact($account, $gw, $id, $t, $contact) + ['created' => true];
    }

    /**
     * Na Efí, a cobrança (ou o carnê) e as demais do mesmo pagador ainda sem contato passam ao contato, e a escolha fica
     * lembrada pelo CPF/CNPJ para as próximas. No Asaas, o vínculo é do cliente do provedor: todas as cobranças dele.
     *
     * @param  array<string, mixed>  $t
     * @return array{contact: array{id: string, name: string}, linked: int}
     */
    private function attachContact(FinancialAccount $account, object $gw, string $id, array $t, Contact $contact): array
    {
        $provider = ChargeProviderRegistry::providerOf($account);
        $document = $t['payer']['document'];
        if ($t['mirror']) {
            $rows = ProviderCharge::query()->where('accountId', $account->id);
            $linked = (clone $rows)->where($t['carnetId'] !== null ? 'carnetId' : 'externalId', $t['carnetId'] ?? $t['externalId'])->update(['contactId' => $contact->id]);
            if ($document !== null) {
                $linked += (clone $rows)->whereNull('contactId')->whereRaw("upper(regexp_replace(coalesce(\"payerDocument\", ''), '[^0-9A-Za-z]', '', 'g')) = ?", [$document])->update(['contactId' => $contact->id]);
                $this->rememberCustomer($account, $provider, $document, $contact->id);
            }
        } else {
            $own = ProviderCustomerLink::query()->where('accountId', $account->id)->where('provider', $provider)->where('contactId', $contact->id)->first();
            if ($own && $own->externalCustomerId !== $t['customerId']) {
                $label = TenantChargeFormat::label($gw);
                throw Errors::conflict('CHARGE_CONTACT_HAS_CUSTOMER', "Este contato já corresponde a outro cliente desta conta no {$label}. Cada contato fica com um único cliente por conta: unifique os clientes no {$label} ou escolha outro contato.");
            }
            $this->rememberCustomer($account, $provider, (string) $t['customerId'], $contact->id);
            $linked = count(array_filter($this->data->payments($account, $gw, []), static fn ($p) => ($p['customer'] ?? null) === $t['customerId']));
        }
        $this->cache->invalidate($account->id);
        $this->audit->log(['action' => 'financial.charge.contact', 'entity' => 'FinancialAccount', 'entityId' => $account->id, 'before' => ['chargeId' => $id, 'contactId' => $t['contactId']], 'after' => ['contactId' => $contact->id, 'linked' => $linked]]);

        return ['contact' => ['id' => $contact->id, 'name' => $contact->name], 'linked' => $linked];
    }

    /**
     * Um contato por cliente do provedor em cada conta (no Asaas, o id do cliente; na Efí, o CPF/CNPJ do pagador). O
     * contato que já tem cliente na conta mantém o dele, como na mesclagem de contatos.
     */
    private function rememberCustomer(FinancialAccount $account, string $provider, string $customer, string $contactId): void
    {
        ProviderCustomerLink::query()->where('accountId', $account->id)->where('provider', $provider)->where('externalCustomerId', $customer)->where('contactId', '!=', $contactId)->delete();
        if (! ProviderCustomerLink::query()->where('accountId', $account->id)->where('provider', $provider)->where('contactId', $contactId)->exists()) {
            ProviderCustomerLink::upsertOne(['accountId' => $account->id, 'provider' => $provider, 'contactId' => $contactId], ['tenantId' => Ctx::tenantId(), 'externalCustomerId' => $customer]);
        }
    }
}
