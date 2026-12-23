<?php

namespace App\Modules\Asaas;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Symfony\Component\HttpFoundation\Response;

/** Financeiro › Cobranças: cobranças avulsas da conta credenciada no provedor (doc 06 §A.11; Efí: doc 11). */
#[RequireOffice('financial.access')]
class TenantChargesController extends Controller
{
    public function __construct(private TenantChargesService $svc) {}

    public function summary()
    {
        return $this->svc->summary($this->query(Schemas::chargeSummaryQuery()));
    }

    public function list()
    {
        return $this->svc->list($this->query(Schemas::chargeListQuery()));
    }

    public function export()
    {
        $csv = $this->svc->exportCsv($this->query(Schemas::chargeListQuery()));

        return Http::sendFile($csv, 'cobrancas-'.Carbon::now('America/Sao_Paulo')->format('Y-m-d').'.csv', Http::CSV);
    }

    public function boletos()
    {
        $q = $this->query(Schemas::chargeBoletosQuery());
        ['pdf' => $pdf, 'failed' => $failed] = $this->svc->boletos($q['accountId'], $q['ids']);
        $headers = [
            'Content-Type' => Http::PDF,
            'Content-Disposition' => "inline; filename*=UTF-8''".rawurlencode(count($q['ids']) === 1 ? "boleto-{$q['ids'][0]}.pdf" : 'boletos.pdf'),
        ];
        if ($failed !== []) {
            $headers['X-Boletos-Indisponiveis'] = implode(',', $failed);
        }

        return new Response($pdf, 200, $headers);
    }

    public function municipalServices()
    {
        $q = $this->query(Schemas::servicesQuery());

        return $this->svc->municipalServices($q['accountId'], $q['q']);
    }

    // --- espelho local (Efí): situação da sincronização e "Sincronizar" ---

    public function syncStatus()
    {
        return $this->svc->syncStatus($this->query(Schemas::accountQuery())['accountId']);
    }

    #[HttpCode(200)]
    public function sync()
    {
        return $this->svc->sync($this->body(Schemas::accountQuery())['accountId']);
    }

    #[HttpCode(200)]
    public function linkEntry(string $id)
    {
        return $this->svc->linkEntry($id, $this->body(Schemas::chargeLink()));
    }

    // --- vínculo com o cadastro de contatos ---

    public function contactCandidates(string $id)
    {
        return $this->svc->contactCandidates($id, $this->query(Schemas::accountQuery())['accountId']);
    }

    #[HttpCode(200)]
    public function linkContact(string $id)
    {
        return $this->svc->linkContact($id, $this->body(Schemas::chargeContact()));
    }

    public function createContact(string $id)
    {
        return $this->svc->createContact($id, $this->body(Schemas::accountQuery())['accountId']);
    }

    public function byContact(string $contactId)
    {
        return $this->svc->byContact($contactId);
    }

    public function create(Request $request)
    {
        return $this->svc->create($this->body(Schemas::tenantCharge()), $request->header('idempotency-key'));
    }

    #[HttpCode(200)]
    public function removeMany()
    {
        $b = $this->body(Schemas::chargeIds());

        return $this->svc->removeMany($b['accountId'], $b['ids']);
    }

    // --- carnê (Efí): detalhe, cancelamento, anotação e reenvio do carnê inteiro ---

    public function carnet(string $carnetId)
    {
        return $this->svc->carnet($carnetId, $this->query(Schemas::accountQuery())['accountId']);
    }

    #[HttpCode(200)]
    public function cancelCarnet(string $carnetId)
    {
        return $this->svc->cancelCarnet($carnetId, $this->body(Schemas::accountQuery())['accountId']);
    }

    #[HttpCode(200)]
    public function carnetNote(string $carnetId)
    {
        return $this->svc->addNote(['carnetId' => $carnetId], $this->body(Schemas::chargeNote()));
    }

    #[HttpCode(200)]
    public function carnetResend(string $carnetId)
    {
        return $this->svc->resend(['carnetId' => $carnetId], $this->body(Schemas::chargeResend()));
    }

    // --- cobrança/parcela: detalhe e ações do painel do provedor ---

    public function detail(string $id)
    {
        return $this->svc->detail($id, $this->query(Schemas::accountQuery())['accountId']);
    }

    #[HttpCode(200)]
    public function settle(string $id)
    {
        return $this->svc->settle($id, $this->body(Schemas::accountQuery())['accountId']);
    }

    #[HttpCode(200)]
    public function dueDate(string $id)
    {
        return $this->svc->changeDueDate($id, $this->body(Schemas::chargeDueDate()));
    }

    #[HttpCode(200)]
    public function note(string $id)
    {
        return $this->svc->addNote(['chargeId' => $id], $this->body(Schemas::chargeNote()));
    }

    #[HttpCode(200)]
    public function resend(string $id)
    {
        return $this->svc->resend(['chargeId' => $id], $this->body(Schemas::chargeResend()));
    }

    public function update(string $id)
    {
        return $this->svc->update($id, $this->body(Schemas::tenantChargeUpdate()));
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->svc->remove($id, $this->query(Schemas::accountQuery())['accountId']);
    }

    public function invoice(string $id)
    {
        return $this->svc->invoice($id, $this->query(Schemas::accountQuery())['accountId']);
    }

    public function issueInvoice(string $id)
    {
        return $this->svc->issueInvoice($id, $this->body(Schemas::chargeInvoice()));
    }
}
