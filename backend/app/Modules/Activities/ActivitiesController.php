<?php

namespace App\Modules\Activities;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Http\UploadFile;
use App\Core\Support\Js;
use App\Core\Validation\Z;
use Illuminate\Http\Request;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** Atividades (activities.controller.ts). */
class ActivitiesController extends Controller
{
    public function __construct(private ActivitiesService $svc, private ActivityAttachmentsService $attachments) {}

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

    public function recent()
    {
        return $this->svc->recentComments();
    }

    public function create()
    {
        $input = $this->body(Schemas::activityCreate());
        // O esquema entrega `kanbanColumnId: null` também quando o campo não veio. Sem coluna informada (nem `null`
        // explícito), a atividade entra em "A Fazer" do quadro padrão; no original esse encaixe nunca rodava (§10.7).
        $raw = self::rawBody(request());
        if (is_array($raw) && ! array_key_exists('kanbanColumnId', $raw) && ! array_key_exists('kanbanBoardId', $raw)) {
            unset($input['kanbanColumnId'], $input['kanbanBoardId']);
        }

        return $this->svc->create($input);
    }

    public function createRecord()
    {
        return $this->svc->createRecord($this->body(Schemas::activityRecord()));
    }

    public function updateRecord(string $id)
    {
        return $this->svc->updateRecord($id, $this->body(Schemas::activityRecord()));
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

    public function checklists(string $id)
    {
        return $this->svc->checklists($id);
    }

    public function addChecklist(string $id)
    {
        return $this->svc->addChecklist($id, $this->body(Schemas::checklist()));
    }

    public function updateChecklist(string $id, string $cid)
    {
        return $this->svc->updateChecklist($id, $cid, $this->body(Schemas::checklist()));
    }

    public function toggleItem(string $id, string $cid, string $itemId)
    {
        $b = $this->body(Z::object(['done' => Z::boolean()->optional()]));

        return $this->svc->toggleChecklistItem($id, $cid, $itemId, $b['done'] ?? null);
    }

    #[HttpCode(204)]
    public function removeChecklist(string $id, string $cid)
    {
        $this->svc->removeChecklist($id, $cid);
    }

    public function comments(string $id)
    {
        return $this->svc->comments($id);
    }

    public function addComment(string $id)
    {
        return $this->svc->addComment($id, $this->body(Schemas::comment()));
    }

    public function history(string $id)
    {
        return $this->svc->historyOf($id);
    }

    #[HttpCode(200)]
    public function applyWorkflow(string $id)
    {
        return $this->svc->applyWorkflow($id, $this->body(Schemas::applyWorkflow())['workflowId']);
    }
}
