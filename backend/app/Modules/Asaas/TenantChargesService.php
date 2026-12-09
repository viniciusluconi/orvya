<?php

namespace App\Modules\Asaas;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Charges\ProviderChargeMirrorService;
use Illuminate\Support\Str;
use Throwable;

/**
 * Cobranças avulsas do escritório (Financeiro › Cobranças): espelho das cobranças no provedor credenciado na conta
 * (ChargeProviderRegistry), com situação agrupada no vocabulário canônico, emissão/edição/remoção, NFS-e (quando o
 * provedor oferece) e boletos em lote (doc 06 §A.11). As consultas vão ao provedor e ficam 60s em cache por conta;
 * toda alteração feita aqui invalida o cache.
 */
class TenantChargesService
{
    public function __construct(
        private ChargeProviderRegistry $charges,
        private TenantAsaasService $tenantAsaas,
        private AuditService $audit,
        private ProviderChargeMirrorService $mirror,
        private EngineClient $engine,
        private TenantChargeCache $cache,
        private TenantChargeAccount $accounts,
        private TenantChargeViews $views,
        private TenantChargeRules $rules,
        private TenantChargeProviderData $data,
        private TenantChargeListing $listing,
        private TenantChargeBoletos $boletos,
        private TenantChargeContacts $contacts,
        private TenantChargeInvoices $invoices,
        private TenantChargeMirrorOps $mirrorOps,
        private TenantChargeCarnets $carnets,
    ) {}

    /** Versão do cache da aba por conta: incrementar invalida as consultas em cache (escritas e notificações). */
    public static function chargesCacheVersionKey(string $accountId): string
    {
        return TenantChargeCache::chargesCacheVersionKey($accountId);
    }

    // ------------------------------------------------------------------ conta e cache

    // ------------------------------------------------------------------ situação (bloco 1)

    /** @return array<string, mixed> */
    public function summary(array $q): array
    {
        return $this->listing->summary($q);
    }

    // ------------------------------------------------------------------ listagem (bloco 2)

    /** @return array<string, mixed> */
    public function list(array $q): array
    {
        return $this->listing->list($q);
    }

    public function exportCsv(array $q): string
    {
        return $this->listing->exportCsv($q);
    }

    // ------------------------------------------------------------------ emissão, edição e remoção

    /** @return array<string, mixed> */
    public function create(array $input): array
    {
        [$account, $gw] = $this->accounts->credentialed($input['accountId']);
        if (! $account->isActive) {
            throw Errors::field('accountId', 'Conta inativa');
        }
        if (strcmp($input['dueDate'], TenantChargeFormat::todaySP()) < 0) {
            throw Errors::field('dueDate', 'A data de vencimento deve ser hoje ou futura.');
        }
        $contact = Contact::query()->where('id', $input['contactId'])->whereNull('deletedAt')->first();
        if (! $contact) {
            throw Errors::field('contactId', 'Cliente não encontrado.');
        }
        $this->rules->requireSupported($gw, $input);
        ['customer' => $customer, 'payer' => $payer] = $this->tenantAsaas->customerFor($account, $gw, $contact);
        $value = Js::number($input['value']);
        $externalReference = 'charge:'.Str::uuid();
        $payment = $gw->createPayment(array_merge(
            ['customer' => $customer, 'payer' => $payer, 'billingType' => $input['billingType'], 'dueDate' => $input['dueDate']],
            ($input['description'] ?? null) !== null ? ['description' => $input['description']] : [],
            ['externalReference' => $externalReference, 'postalService' => $input['postalService']],
            $this->rules->adjustments($input),
            $input['installmentCount'] > 1 ? ['installmentCount' => $input['installmentCount'], 'totalValue' => $value] : ['value' => $value],
        ));
        $this->cache->invalidate($account->id);
        $this->audit->log([
            'action' => 'financial.charge.create',
            'entity' => 'Charge',
            'entityId' => $payment['id'],
            'after' => ['accountId' => $account->id, 'contactId' => $contact->id, 'billingType' => $input['billingType'], 'value' => $value, 'dueDate' => $input['dueDate'], 'installmentCount' => $input['installmentCount'], 'externalReference' => $externalReference],
        ]);
        $cus = [$customer => ['name' => $contact->name, 'email' => $contact->emails[0]['address'] ?? null, 'contactId' => $contact->id]];

        return $this->views->view($payment, $cus, []);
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
        // Cobrança de lançamento/fatura: o cancelamento também atualiza o registro de origem.
        if ($origin) {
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
        $this->audit->log(['action' => 'financial.charge.remove', 'entity' => 'Charge', 'entityId' => $id, 'before' => ['accountId' => $account->id, 'value' => $p['value'] ?? null, 'dueDate' => $p['dueDate'] ?? null, 'status' => $p['status'] ?? null, 'origin' => $origin['kind'] ?? null]]);
    }

    public function remove(string $id, string $accountId): void
    {
        [$account, $gw] = $this->accounts->credentialed($accountId);
        try {
            if (str_starts_with($id, 'carnet:')) {
                $this->carnets->cancelCarnetOf($account, $gw, substr($id, 7));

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
                    $this->carnets->cancelCarnetOf($account, $gw, substr($id, 7));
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

    // ------------------------------------------------------------------ nota fiscal (NFS-e)

    /** @return array<string, mixed> */
    public function invoice(string $id, string $accountId): array
    {
        return $this->invoices->invoice($id, $accountId);
    }

    /** @return array<string, mixed> */
    public function issueInvoice(string $id, array $input): array
    {
        return $this->invoices->issueInvoice($id, $input);
    }

    /** @return list<array<string, mixed>> */
    public function municipalServices(string $accountId, string $q): array
    {
        return $this->invoices->municipalServices($accountId, $q);
    }

    // ------------------------------------------------------------------ espelho local (Efí)

    /**
     * Situação da sincronização das cobranças da conta (contas sem espelho: `supported: false`).
     *
     * @return array<string, mixed>
     */
    public function syncStatus(string $accountId): array
    {
        return $this->mirrorOps->syncStatus($accountId);
    }

    /**
     * "Sincronizar": lista agora no provedor as cobranças dos últimos 500 dias e atualiza o espelho.
     *
     * @return array<string, mixed>
     */
    public function sync(string $accountId): array
    {
        return $this->mirrorOps->sync($accountId);
    }

    /**
     * Vincula uma cobrança emitida fora do Orvya a um lançamento de entrada da mesma conta.
     *
     * @return array<string, mixed>
     */
    public function linkEntry(string $id, array $input): array
    {
        return $this->mirrorOps->linkEntry($id, $input);
    }

    // ------------------------------------------------------------------ vínculo com o cadastro de contatos

    /**
     * Pagador da cobrança e os contatos com o mesmo CPF/CNPJ. Mais de um é duplicidade (o espelho da Efí não vincula
     * sozinho nesse caso e a tela oferece mesclar); nenhum, cadastrar o contato com os dados do pagador.
     *
     * @return array<string, mixed>
     */
    public function contactCandidates(string $id, string $accountId): array
    {
        return $this->contacts->contactCandidates($id, $accountId);
    }

    /** @return array{contact: array{id: string, name: string}, linked: int} */
    public function linkContact(string $id, array $input): array
    {
        return $this->contacts->linkContact($id, $input);
    }

    /**
     * Cadastra o contato com os dados do pagador (nome, CPF ou CNPJ e e-mail) e vincula a cobrança. Recusa quando já
     * existe contato com o documento, para não criar duplicidade.
     *
     * @return array{contact: array{id: string, name: string}, linked: int, created: bool}
     */
    public function createContact(string $id, string $accountId): array
    {
        return $this->contacts->createContact($id, $accountId);
    }

    /**
     * Cobranças do contato em todas as contas credenciadas (aba Cobranças do cadastro), da emissão mais recente para a
     * mais antiga. Uma conta com falha no provedor não derruba as demais: ela volta com `error`.
     *
     * @return array{items: list<array<string, mixed>>, accounts: list<array<string, mixed>>}
     */
    public function byContact(string $contactId): array
    {
        return $this->listing->byContact($contactId);
    }

    // ------------------------------------------------------------------ detalhe e ações do painel do provedor (Efí)

    /**
     * Boleto, link ou parcela de carnê: dados da cobrança e do cliente, histórico, itens e links do provedor.
     *
     * @return array<string, mixed>
     */
    public function detail(string $id, string $accountId): array
    {
        return $this->carnets->detail($id, $accountId);
    }

    /**
     * Carnê: parcelas, totais, cliente, histórico e itens.
     *
     * @return array<string, mixed>
     */
    public function carnet(string $carnetId, string $accountId): array
    {
        return $this->carnets->carnet($carnetId, $accountId);
    }

    /**
     * Marcar como pago (baixa manual no provedor); lançamentos/faturas de origem recebem a baixa pelo pipeline.
     *
     * @return array<string, mixed>
     */
    public function settle(string $id, string $accountId): array
    {
        return $this->carnets->settle($id, $accountId);
    }

    /**
     * Novo vencimento de uma cobrança ou parcela (a Efí exige data posterior a hoje).
     *
     * @return array<string, mixed>
     */
    public function changeDueDate(string $id, array $input): array
    {
        return $this->carnets->changeDueDate($id, $input);
    }

    /** @return array<string, mixed> */
    public function cancelCarnet(string $carnetId, string $accountId): array
    {
        return $this->carnets->cancelCarnet($carnetId, $accountId);
    }

    /**
     * Anotação no histórico do provedor (cobrança, parcela ou carnê).
     *
     * @param  array{chargeId?: string, carnetId?: string}  $target
     * @return array<string, mixed>
     */
    public function addNote(array $target, array $input): array
    {
        return $this->carnets->addNote($target, $input);
    }

    /**
     * Reenvio por e-mail pelo provedor (carnê inteiro, parcela ou boleto).
     *
     * @param  array{chargeId?: string, carnetId?: string}  $target
     * @return array{sent: true}
     */
    public function resend(array $target, array $input): array
    {
        return $this->carnets->resend($target, $input);
    }

    // ------------------------------------------------------------------ boletos (imprimir/baixar em lote)

    /**
     * Junta os PDFs dos boletos num único arquivo (serviço engine). Só busca PDFs servidos pelo próprio provedor da conta.
     *
     * @return array{pdf: string, failed: list<string>}
     */
    public function boletos(string $accountId, array $ids): array
    {
        return $this->boletos->boletos($accountId, $ids);
    }
}
