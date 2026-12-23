<?php

namespace App\Modules\Activities;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlanFunction;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Http\UploadFile;
use App\Core\Support\Js;
use Illuminate\Http\Request;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** Atividades (activities.controller.ts). */
class ActivitiesController extends Controller
{
    public function __construct(private ActivitiesService $svc, private ActivityAttachmentsService $attachments, private ActivityDocumentsService $documents) {}

    /** Arquivos nos campos `files`/`file`, com o limite de 20 sobre todo o envio, como o AnyFilesInterceptor. @return list<UploadFile> */
    private static function uploads(Request $request): array
    {
        $count = 0;
        $all = $request->allFiles();
        array_walk_recursive($all, static function () use (&$count) {
            $count++;
        });
        if ($count > 20) {
            throw new HttpException(400, 'Too many files');
        }
        $max = ActivityAttachmentsService::ACTIVITY_ATTACHMENT_MAX_SIZE;

        return [...UploadFile::many($request, 'files', $max), ...UploadFile::many($request, 'file', $max)];
    }

    public function list()
    {
        return $this->svc->list($this->query(Schemas::activityListQuery()));
    }

    public function trash()
    {
        return $this->svc->trash();
    }

    public function export()
    {
        return Http::sendFile($this->svc->exportXlsx($this->query(Schemas::activityListQuery())), 'atividades-'.Http::stamp().'.xlsx', Http::XLSX);
    }

    public function print()
    {
        return Http::sendFile(ActivityPrint::activityPrintPdf($this->svc, $this->query(Schemas::activityListQuery())), 'atividades-'.Http::stamp().'.pdf', Http::PDF);
    }

    public function create()
    {
        return $this->svc->create($this->body(Schemas::activityCreate()));
    }

    public function createRecord()
    {
        return $this->svc->createRecord($this->body(Schemas::activityRecord()));
    }

    public function updateRecord(Request $request, string $id)
    {
        return $this->svc->updateRecord($id, $this->body(Schemas::activityRecord()), $request->header('if-match'));
    }

    public function detail(string $id)
    {
        return $this->svc->detail($id);
    }

    public function update(Request $request, string $id)
    {
        $body = $this->body(Schemas::activityUpdate());
        $q = $this->query(Schemas::activityScopeQuery());

        return $this->svc->update($id, $body, $q['scope'], $request->header('if-match'));
    }

    #[HttpCode(200)]
    public function remove(string $id)
    {
        return $this->svc->remove($id, $this->query(Schemas::activityScopeQuery())['scope']);
    }

    #[HttpCode(200)]
    public function restore(string $id)
    {
        return $this->svc->restore($id);
    }

    /** Conclui com resultado opcional; aceita JSON ou multipart com documentos em `files`, anexados antes da conclusão. */
    #[HttpCode(200)]
    public function complete(Request $request, string $id)
    {
        $uploads = self::uploads($request);
        $b = $this->body(Schemas::activityComplete());
        if ($uploads !== []) {
            $this->svc->assertCanClose($id, 'DONE', $b['result'] ?? null);
            $this->attachments->upload($id, $uploads, ['completing' => true, 'key' => $request->header('idempotency-key')]);
        }

        return $this->svc->setStatus($id, 'DONE', ['result' => Js::truthy($b['result'] ?? null) ? $b['result'] : null]);
    }

    #[HttpCode(200)]
    public function reopen(string $id)
    {
        return $this->svc->setStatus($id, 'OPEN');
    }

    /** Cancela com motivo opcional (`result`); aceita JSON ou multipart com documentos em `files`, como a conclusão. */
    #[HttpCode(200)]
    public function cancel(Request $request, string $id)
    {
        $uploads = self::uploads($request);
        $b = $this->body(Schemas::activityCancel());
        if ($uploads !== []) {
            $this->svc->assertCanClose($id, 'CANCELED', $b['result'] ?? null);
            $this->attachments->upload($id, $uploads, ['completing' => true, 'key' => $request->header('idempotency-key')]);
        }

        return $this->svc->setStatus($id, 'CANCELED', ['result' => Js::truthy($b['result'] ?? null) ? $b['result'] : null, 'sourceMovementId' => $b['sourceMovementId'] ?? null]);
    }

    public function quick(string $id)
    {
        return $this->svc->quick($id, $this->body(Schemas::activityQuick()));
    }

    #[HttpCode(200)]
    public function reschedule(string $id)
    {
        return $this->svc->reschedule($id, $this->body(Schemas::reschedule()));
    }

    public function uploadAttachments(Request $request, string $id)
    {
        return $this->attachments->upload($id, self::uploads($request));
    }

    public function downloadAttachment(string $id, string $attachmentId)
    {
        return $this->attachments->download($id, $attachmentId);
    }

    public function removeAttachment(string $id, string $attachmentId)
    {
        return $this->attachments->remove($id, $attachmentId);
    }

    /** Anexa documentos que já estão no Orvya (só o vínculo, sem novo envio). */
    #[HttpCode(200)]
    public function linkDocuments(string $id)
    {
        return $this->documents->link($id, $this->body(Schemas::linkDocuments())['documentIds']);
    }

    public function unlinkDocument(string $id, string $documentId)
    {
        return $this->documents->unlink($id, $documentId);
    }

    public function history(string $id)
    {
        return $this->svc->historyOf($id);
    }

    #[HttpCode(200)]
    #[RequirePlanFunction('workflows')]
    public function applyWorkflow(string $id)
    {
        return $this->svc->applyWorkflow($id, $this->body(Schemas::applyWorkflow())['workflowId']);
    }
}
