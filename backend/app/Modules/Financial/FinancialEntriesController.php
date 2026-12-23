<?php

namespace App\Modules\Financial;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Attributes\RequirePlanFunction;
use App\Core\Http\Controller;
use App\Core\Http\UploadFile;
use Illuminate\Http\Request;

/** Lançamentos, anexos, transferências e fluxo de caixa (financial.controller.ts). */
#[RequireOffice('financial.access')]
class FinancialEntriesController extends Controller
{
    private const MAX_FILE = 25 * 1024 * 1024;

    public function __construct(private EntriesService $entries, private CashFlowService $cashFlow) {}

    public function list()
    {
        return $this->entries->list($this->query(Schemas::entryListQuery()));
    }

    public function summary()
    {
        return $this->entries->summary($this->query(Schemas::entryListQuery()));
    }

    public function get(string $id)
    {
        return $this->entries->get($id);
    }

    public function create()
    {
        return $this->entries->create($this->body(Schemas::entrySchema()));
    }

    public function update(string $id)
    {
        return $this->entries->update($id, $this->body(Schemas::entryUpdateSchema()));
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->entries->remove($id, $this->query(Schemas::deleteScopeQuery())['scope']);
    }

    #[HttpCode(200)]
    public function settle(string $id)
    {
        $body = $this->body(Schemas::settleSchema());

        return $this->entries->settle($id, $body['date'], $body['accountId']);
    }

    #[HttpCode(200)]
    public function unsettle(string $id)
    {
        return $this->entries->unsettle($id);
    }

    public function addAttachments(Request $request, string $id)
    {
        UploadFile::expect($request, ['files' => 20]); // FilesInterceptor('files', 20)

        return $this->entries->addAttachments($id, UploadFile::many($request, 'files', self::MAX_FILE, 20));
    }

    public function downloadAttachment(string $id, string $index)
    {
        // Aceita também a identidade do anexo, que não muda quando a lista muda; a posição fica para os apps antigos.
        $byId = preg_match('/^[a-f0-9]{64}$/', $index) === 1;

        return $this->entries->downloadAttachment($id, $byId ? $index : $this->param(Schemas::attachmentIndex(), $index));
    }

    public function removeAttachment(string $id, string $attachmentId)
    {
        return $this->entries->removeAttachment($id, $attachmentId);
    }

    public function transfer()
    {
        return $this->entries->createTransfer($this->body(Schemas::transferSchema()));
    }

    public function getTransfer(string $id)
    {
        return $this->entries->getTransfer($id);
    }

    #[HttpCode(204)]
    public function deleteTransfer(string $id)
    {
        $this->entries->deleteTransfer($id);
    }

    #[RequirePlanFunction('financial')]
    public function cashflow()
    {
        return $this->cashFlow->compute($this->query(Schemas::cashFlowQuery()));
    }

    #[RequirePlanFunction('financial')]
    public function exportCashflow()
    {
        return $this->cashFlow->export($this->query(Schemas::cashFlowQuery()));
    }
}
