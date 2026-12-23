<?php

namespace App\Modules\Activities;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Permissions;
use App\Models\Activity;
use App\Models\ActivityDocument;
use App\Models\Comment;
use App\Models\Document;

/**
 * Documentos do escritório anexados à atividade sem novo envio (17/12/2026): só o vínculo; o arquivo continua em
 * Documentos e sai da atividade quando o documento é excluído. Só entra documento que quem anexa vê
 * (`ActivityUtils::visibleDocumentWhere`: sem processo, ou com processo/atendimento visível), e a lista mostra a cada
 * um só os documentos que ele vê.
 */
class ActivityDocumentsService
{
    public const DOCUMENT_SELECT = ['id', 'description', 'kind', 'fileName', 'mimeType', 'sizeBytes', 'url'];

    public const MAX_PER_ACTIVITY = 50;

    public function __construct(
        private ActivitiesService $activities,
        private AuditService $audit,
    ) {}

    /** Documentos vinculados que quem pede vê, na ordem em que foram anexados. */
    public function list(string $activityId): array
    {
        $member = Ctx::member();
        $links = ActivityDocument::query()->where('activityId', $activityId)->orderBy('createdAt')->orderBy('id')->get(['documentId']);
        if ($links->isEmpty()) {
            return [];
        }
        $docs = Document::query()->whereIn('id', $links->pluck('documentId')->all())->whereNull('deletedAt')
            ->where(ActivityUtils::visibleDocumentWhere($member))->get(self::DOCUMENT_SELECT)->keyBy('id');

        return $links->map(static fn ($link) => $docs->get($link->documentId))->filter()->values()->map(static fn (Document $d) => [
            'id' => $d->id, 'description' => $d->description, 'kind' => $d->kind, 'fileName' => $d->fileName,
            'mimeType' => $d->mimeType, 'sizeBytes' => $d->sizeBytes !== null ? (int) $d->sizeBytes : null,
            'url' => $d->kind === 'LINK' ? $d->url : null,
        ])->all();
    }

    /**
     * O documento no histórico, que é um só para todos que veem a atividade: o nome entra quando ele não tem vínculo ou tem
     * o mesmo da atividade; o de outro processo ou atendimento fica sem nome aqui (a auditoria guarda qual foi).
     */
    private static function nameFor(?Document $document, Activity $activity): string
    {
        $open = $document !== null;
        foreach (['matterId', 'restrictedMatterId', 'consultationId'] as $link) {
            $open = $open && ($document->$link === null || $document->$link === $activity->$link);
        }

        return $open ? "o documento {$document->description}" : 'um documento do Orvya';
    }

    /** @param list<string> $documentIds */
    public function link(string $activityId, array $documentIds): array
    {
        $activity = $this->activities->findVisible($activityId);
        $member = Ctx::member();
        if (! Permissions::canEditActivity($member, $this->activities->ref($activity))) {
            throw Errors::forbidden();
        }
        $ids = array_values(array_unique(array_filter($documentIds, static fn ($id) => is_string($id) && $id !== '')));
        if ($ids === []) {
            throw Errors::field('documentIds', 'Escolha ao menos um documento.');
        }
        $tenantId = Ctx::tenantId();
        Db::tx(function () use ($activityId, $ids, $tenantId, $member) {
            $current = Activity::query()->where('id', $activityId)->where('tenantId', $tenantId)->whereNull('deletedAt')->with('participants')->lockForUpdate()->first();
            if (! $current) {
                throw Errors::notFound('Atividade não encontrada.');
            }
            if (! Permissions::canEditActivity($member, $this->activities->ref($current))) {
                throw Errors::forbidden();
            }
            // Documento excluído, de outro escritório ou de processo/atendimento que a pessoa não vê: não entra.
            $docs = Document::query()->whereIn('id', $ids)->whereNull('deletedAt')
                ->where(ActivityUtils::visibleDocumentWhere($member))->get(['id', 'description', 'matterId', 'restrictedMatterId', 'consultationId']);
            if ($docs->count() !== count($ids)) {
                throw Errors::notFound(count($ids) === 1
                    ? 'Documento não encontrado ou você não tem acesso a ele.'
                    : 'Um ou mais documentos não foram encontrados ou você não tem acesso a eles.');
            }
            $already = ActivityDocument::query()->where('activityId', $activityId)->whereIn('documentId', $ids)->pluck('documentId')->all();
            $fresh = $docs->reject(static fn (Document $d) => in_array($d->id, $already, true))->values();
            if ($fresh->isEmpty()) {
                return;
            }
            $count = ActivityDocument::query()->where('activityId', $activityId)->count();
            if ($count + $fresh->count() > self::MAX_PER_ACTIVITY) {
                throw Errors::rule('ACTIVITY_DOCUMENTS_LIMIT', 'Uma atividade aceita até '.self::MAX_PER_ACTIVITY.' documentos do Orvya.');
            }
            ActivityDocument::insertRows($fresh->map(static fn (Document $d) => [
                'tenantId' => $tenantId, 'activityId' => $activityId,
                'documentId' => $d->id, 'createdById' => $member->userId,
            ])->all(), null, true);
            Comment::query()->create([
                'tenantId' => $tenantId, 'activityId' => $activityId, 'authorId' => $member->userId, 'kind' => 'AUTOMATIC', 'mentions' => [],
                'text' => (Ctx::get()->userName ?? 'Usuário').($fresh->count() === 1
                    ? ' anexou '.self::nameFor($fresh->first(), $current).'.'
                    : ' anexou '.$fresh->count().' documentos do Orvya.'),
            ]);
            $this->audit->log([
                'action' => 'activity.documents.link', 'entity' => 'Activity', 'entityId' => $activityId,
                'after' => $fresh->map(static fn (Document $d) => ['documentId' => $d->id, 'description' => $d->description])->all(),
            ], 'pgsql');
        });

        return $this->list($activityId);
    }

    public function unlink(string $activityId, string $documentId): array
    {
        $activity = $this->activities->findVisible($activityId);
        $member = Ctx::member();
        if (! Permissions::canEditActivity($member, $this->activities->ref($activity))) {
            throw Errors::forbidden();
        }
        $tenantId = Ctx::tenantId();
        Db::tx(function () use ($activityId, $documentId, $activity, $tenantId, $member) {
            $link = ActivityDocument::query()->where('activityId', $activityId)->where('documentId', $documentId)->where('tenantId', $tenantId)->first();
            if (! $link) {
                throw Errors::notFound('Documento não encontrado na atividade.');
            }
            $document = Document::query()->where('id', $documentId)->first(['id', 'description', 'matterId', 'restrictedMatterId', 'consultationId']);
            $link->delete();
            Comment::query()->create([
                'tenantId' => $tenantId, 'activityId' => $activityId, 'authorId' => $member->userId, 'kind' => 'AUTOMATIC', 'mentions' => [],
                'text' => (Ctx::get()->userName ?? 'Usuário').' removeu '.self::nameFor($document, $activity).' da atividade.',
            ]);
            $this->audit->log([
                'action' => 'activity.documents.unlink', 'entity' => 'Activity', 'entityId' => $activityId,
                'before' => ['documentId' => $documentId, 'description' => $document?->description],
            ], 'pgsql');
        });

        return $this->list($activityId);
    }
}
