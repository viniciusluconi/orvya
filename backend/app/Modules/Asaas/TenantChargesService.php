<?php

namespace App\Modules\Asaas;

use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Models\Contact;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Charges\ProviderChargeMirrorService;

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
        private TenantChargeWrites $writes,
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
        return $this->writes->create($input);
    }

    /** @return array<string, mixed> */
    public function update(string $id, array $input): array
    {
        return $this->writes->update($id, $input);
    }

    public function remove(string $id, string $accountId): void
    {
        $this->writes->remove($id, $accountId);
    }

    /** @return array{removed: int, failed: list<array{id: string, message: string}>} */
    public function removeMany(string $accountId, array $ids): array
    {
        return $this->writes->removeMany($accountId, $ids);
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
