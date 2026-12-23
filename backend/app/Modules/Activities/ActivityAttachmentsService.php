<?php

namespace App\Modules\Activities;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Http\UploadFile;
use App\Core\Services\AuditService;
use App\Core\Services\StorageService;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Core\Support\RequestIntent;
use App\Models\Activity;
use App\Models\ActivityAttachment;
use App\Models\Comment;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Throwable;

/** Anexos de atividades: envio, exclusão e download (activity-attachments.service.ts). */
class ActivityAttachmentsService
{
    public const ATTACHMENT_SELECT = ['id', 'fileName', 'mimeType', 'sizeBytes', 'createdAt'];

    public const ACTIVITY_ATTACHMENT_MAX_SIZE = 25 * 1024 * 1024;

    /** Tipos que o navegador nunca executa; os demais saem como binário. */
    private const SAFE_TYPES = [
        'application/pdf', 'application/rtf', 'application/zip', 'application/x-zip-compressed',
        'application/gzip', 'application/x-7z-compressed', 'application/vnd.rar', 'application/x-rar-compressed',
        'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/tiff',
        'text/plain', 'text/csv',
        'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/webm',
        'video/mp4', 'video/webm', 'video/ogg', 'video/quicktime',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet', 'application/vnd.oasis.opendocument.presentation',
        'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
    ];

    public function __construct(
        private ActivitiesService $activities,
        private StorageService $storage,
        private PlanLimitsService $limits,
        private AuditService $audit,
    ) {}

    private static function safeContentType(?string $mime): string
    {
        $type = strtolower(Js::trim(explode(';', (string) $mime)[0]));

        return in_array($type, self::SAFE_TYPES, true) ? $type : 'application/octet-stream';
    }

    /** O nome chega em bytes crus; bytes que não são UTF-8 são interpretados como latin1, como `fixFileName` do original. */
    private static function fixFileName(string $name): string
    {
        return mb_check_encoding($name, 'UTF-8') ? $name : mb_convert_encoding($name, 'UTF-8', 'ISO-8859-1');
    }

    private function list(string $activityId): mixed
    {
        return ActivityAttachment::query()->where('activityId', $activityId)->orderBy('createdAt')->orderBy('id')->get(self::ATTACHMENT_SELECT);
    }

    /**
     * `completing`: documentos enviados no diálogo de conclusão, permitidos a quem pode concluir a atividade.
     *
     * @param  list<UploadFile>  $files
     * @param  array{completing?: bool, key?: ?string}  $opts
     */
    public function upload(string $activityId, array $files, array $opts = []): mixed
    {
        $activity = $this->activities->findVisible($activityId);
        $member = Ctx::member();
        $completing = ! empty($opts['completing']);
        $key = $opts['key'] ?? null;
        $allowed = static fn (array $ref) => Permissions::canEditActivity($member, $ref) || ($completing && Permissions::canCompleteActivity($member, $ref));
        if (! $allowed($this->activities->ref($activity))) {
            throw Errors::forbidden();
        }
        if ($files === []) {
            throw Errors::field('files', 'Selecione ao menos um arquivo.');
        }
        $tooBig = array_filter($files, static fn (UploadFile $file) => strlen($file->buffer) > self::ACTIVITY_ATTACHMENT_MAX_SIZE);
        if (count($files) > 20 || $tooBig !== []) {
            throw Errors::field('files', 'Envie até 20 arquivos de no máximo 25 MB cada.');
        }
        $payload = array_map(static fn (UploadFile $file) => ['name' => $file->originalname, 'mime' => $file->mimetype, 'sha256' => hash('sha256', $file->buffer)], $files);
        $operation = "activity.attachments:$activityId";
        if (Js::truthy($key)) {
            $previous = Db::tx(static fn () => RequestIntent::find($key, $operation, $payload));
            if ($previous) {
                return $this->list($activityId);
            }
        }
        $total = array_sum(array_map(static fn (UploadFile $file) => strlen($file->buffer), $files));
        $tenantId = Ctx::tenantId();
        $this->limits->reserveStorage($total);
        $rows = array_map(function (UploadFile $file) use ($tenantId, $activityId, $member) {
            $fileName = mb_substr((string) preg_replace('~[\\\\/\x00-\x1f\x7f]~', '_', self::fixFileName($file->originalname)), 0, 255);

            return [
                'id' => (string) Str::uuid(), 'tenantId' => $tenantId, 'activityId' => $activityId,
                'fileName' => $fileName !== '' ? $fileName : 'arquivo',
                'storageKey' => $this->storage->key($tenantId, 'activity-attachments', $file->originalname),
                'mimeType' => $file->mimetype !== '' ? $file->mimetype : 'application/octet-stream',
                'sizeBytes' => strlen($file->buffer),
                'createdById' => $member->userId,
            ];
        }, $files);
        $stored = [];
        try {
            foreach ($files as $index => $file) {
                // Inclui a chave antes da escrita para limpar inclusive uma falha após a aceitação pelo S3.
                $stored[] = $rows[$index]['storageKey'];
                $this->storage->put($rows[$index]['storageKey'], $file->buffer, $rows[$index]['mimeType']);
            }
            $receipt = Db::tx(fn () => RequestIntent::accept($key, $operation, $payload, function () use ($activityId, $tenantId, $allowed, $rows, $member) {
                // Revalida o vínculo e as permissões depois do envio ao armazenamento.
                $current = Activity::query()->where('id', $activityId)->where('tenantId', $tenantId)->whereNull('deletedAt')->with('participants')->first();
                if (! $current) {
                    throw Errors::notFound('Atividade não encontrada.');
                }
                if (! $allowed($this->activities->ref($current))) {
                    throw Errors::forbidden();
                }
                ActivityAttachment::insertRows($rows);
                Comment::query()->create([
                    'tenantId' => $tenantId, 'activityId' => $activityId, 'authorId' => $member->userId, 'kind' => 'AUTOMATIC', 'mentions' => [],
                    'text' => (Ctx::get()->userName ?? 'Usuário').' anexou '.(count($rows) === 1 ? 'um arquivo' : count($rows).' arquivos').'.',
                ]);
                $this->audit->log([
                    'action' => 'activity.attachments.add', 'entity' => 'Activity', 'entityId' => $activityId,
                    'after' => array_map(static fn (array $row) => ['id' => $row['id'], 'fileName' => $row['fileName'], 'sizeBytes' => $row['sizeBytes']], $rows),
                ], 'pgsql');

                return array_column($rows, 'id');
            }));
        } catch (Throwable $error) {
            $this->cleanup($stored);
            $this->limits->addStorage(-$total);
            throw $error;
        }
        if ($receipt['replayed']) {
            $this->cleanup($stored, false);
            $this->limits->addStorage(-$total);
        }

        // Falha na leitura da resposta após commit não remove os anexos já confirmados.
        return $this->list($activityId);
    }

    /** Remove objetos enviados em uma tentativa que não se confirmou; falhas só vão para o log. @param list<string> $keys */
    private function cleanup(array $keys, bool $report = true): void
    {
        foreach ($keys as $key) {
            try {
                $this->storage->remove($key);
            } catch (Throwable $error) {
                if ($report) {
                    Log::error('Não foi possível limpar um anexo após falha de envio.', ['error' => $error->getMessage()]);
                }
            }
        }
    }

    public function remove(string $activityId, string $attachmentId): mixed
    {
        $activity = $this->activities->findVisible($activityId);
        $member = Ctx::member();
        if (! Permissions::canEditActivity($member, $this->activities->ref($activity))) {
            throw Errors::forbidden();
        }
        $tenantId = Ctx::tenantId();
        ['removed' => $removed, 'files' => $files] = Db::tx(function () use ($activityId, $attachmentId, $tenantId, $member) {
            $current = Activity::query()->where('id', $activityId)->where('tenantId', $tenantId)->whereNull('deletedAt')->with('participants')->first();
            if (! $current) {
                throw Errors::notFound('Atividade não encontrada.');
            }
            if (! Permissions::canEditActivity($member, $this->activities->ref($current))) {
                throw Errors::forbidden();
            }
            // Sob trava: a segunda exclusão não devolve o espaço outra vez, e o arquivo recém-salvo pelo editor é o que sai.
            $attachment = ActivityAttachment::query()->where('id', $attachmentId)->where('tenantId', $tenantId)->where('activityId', $activityId)->lockForUpdate()->first();
            if (! $attachment) {
                throw Errors::notFound('Anexo não encontrado.');
            }
            $attachment->delete();
            Comment::query()->create([
                'tenantId' => $tenantId, 'activityId' => $activityId, 'authorId' => $member->userId, 'kind' => 'AUTOMATIC', 'mentions' => [],
                'text' => (Ctx::get()->userName ?? 'Usuário')." excluiu o arquivo {$attachment->fileName}.",
            ]);
            $this->audit->log(['action' => 'activity.attachments.remove', 'entity' => 'Activity', 'entityId' => $activityId, 'before' => ['id' => $attachment->id, 'fileName' => $attachment->fileName, 'sizeBytes' => $attachment->sizeBytes]], 'pgsql');
            $files = ActivityAttachment::query()->where('tenantId', $tenantId)->where('activityId', $activityId)->orderBy('createdAt')->orderBy('id')->get(self::ATTACHMENT_SELECT);

            return ['removed' => $attachment, 'files' => $files];
        });
        // O registro já saiu: a quota é devolvida e uma falha ao apagar o objeto só fica no log.
        $this->limits->addStorage(-$removed->sizeBytes);
        try {
            $this->storage->remove($removed->storageKey);
        } catch (Throwable $error) {
            Log::error('Não foi possível apagar o arquivo de um anexo excluído.', ['error' => $error->getMessage()]);
        }

        return $files;
    }

    /**
     * Anexo que o editor de .docx (DocEditor) abre: chave atual, nome e se quem pede pode gravar (mesma regra de remover).
     *
     * @return array{key: string, name: string, canEdit: bool}
     */
    public function editorFile(string $activityId, string $attachmentId): array
    {
        $activity = $this->activities->findVisible($activityId);
        $attachment = ActivityAttachment::query()->where('id', $attachmentId)->where('activityId', $activityId)->first();
        if (! $attachment) {
            throw Errors::notFound('Anexo não encontrado.');
        }

        return [
            'key' => (string) $attachment->storageKey,
            'name' => (string) $attachment->fileName,
            'canEdit' => Permissions::canEditActivity(Ctx::member(), $this->activities->ref($activity)),
        ];
    }

    /**
     * Grava por cima do anexo o .docx salvo no editor: chave nova no armazenamento, registro atualizado e a chave antiga
     * apagada depois do commit. Fica um comentário automático na atividade, como no envio e na exclusão.
     */
    public function replaceFromEditor(string $activityId, string $attachmentId, string $bytes): void
    {
        $this->activities->findVisible($activityId);
        $member = Ctx::member();
        $tenantId = Ctx::tenantId();
        $attachment = ActivityAttachment::query()->where('id', $attachmentId)->where('activityId', $activityId)->first();
        if (! $attachment) {
            throw Errors::notFound('Anexo não encontrado.');
        }
        $size = strlen($bytes);
        $growth = $size - (int) $attachment->sizeBytes;
        $this->limits->reserveStorage($growth);
        $key = $this->storage->key($tenantId, 'activity-attachments', $attachment->fileName);
        try {
            $this->storage->put($key, $bytes, $attachment->mimeType ?: 'application/octet-stream');
            $previous = Db::tx(function () use ($activityId, $attachmentId, $tenantId, $member, $key, $size) {
                $current = Activity::query()->where('id', $activityId)->where('tenantId', $tenantId)->whereNull('deletedAt')->with('participants')->first();
                if (! $current) {
                    throw Errors::notFound('Atividade não encontrada.');
                }
                if (! Permissions::canEditActivity($member, $this->activities->ref($current))) {
                    throw Errors::forbidden();
                }
                $row = ActivityAttachment::query()->where('id', $attachmentId)->where('tenantId', $tenantId)->where('activityId', $activityId)->lockForUpdate()->first();
                if (! $row) {
                    throw Errors::notFound('Anexo não encontrado.');
                }
                $before = ['storageKey' => $row->storageKey, 'sizeBytes' => (int) $row->sizeBytes];
                ActivityAttachment::query()->where('id', $attachmentId)->where('tenantId', $tenantId)->update(['storageKey' => $key, 'sizeBytes' => $size]);
                Comment::query()->create([
                    'tenantId' => $tenantId, 'activityId' => $activityId, 'authorId' => $member->userId, 'kind' => 'AUTOMATIC', 'mentions' => [],
                    'text' => (Ctx::get()->userName ?? 'Usuário')." editou o arquivo {$row->fileName}.",
                ]);
                $this->audit->log([
                    'action' => 'activity.attachments.replace', 'entity' => 'Activity', 'entityId' => $activityId,
                    'before' => ['id' => $attachmentId, 'fileName' => $row->fileName, 'sizeBytes' => $before['sizeBytes']],
                    'after' => ['id' => $attachmentId, 'fileName' => $row->fileName, 'sizeBytes' => $size],
                ], 'pgsql');

                return $before;
            });
        } catch (Throwable $error) {
            $this->cleanup([$key]);
            if ($growth > 0) {
                $this->limits->addStorage(-$growth);
            }
            throw $error;
        }
        // Outro salvamento pode ter trocado o arquivo entre a leitura e a gravação: a cota segue o tamanho que saiu.
        $correction = (int) $attachment->sizeBytes - $previous['sizeBytes'] + min($growth, 0);
        if ($correction !== 0) {
            $this->limits->addStorage($correction);
        }
        $this->cleanup([$previous['storageKey']]);
    }

    public function download(string $activityId, string $attachmentId): Response
    {
        $this->activities->findVisible($activityId);
        $attachment = ActivityAttachment::query()->where('id', $attachmentId)->where('activityId', $activityId)->first();
        if (! $attachment) {
            throw Errors::notFound('Anexo não encontrado.');
        }
        try {
            $file = $this->storage->get($attachment->storageKey);
        } catch (Throwable) {
            throw Errors::notFound('Anexo não encontrado no armazenamento.');
        }
        $headers = [
            'Content-Type' => self::safeContentType($file['contentType'] ?? null),
            'Content-Disposition' => "attachment; filename*=UTF-8''".rawurlencode($attachment->fileName),
            // `attachment` não protege conteúdo lido por fetch; estes valem para abertura direta.
            'Content-Security-Policy' => 'sandbox',
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'private, no-store',
        ];
        if (! empty($file['size'])) {
            $headers['Content-Length'] = (string) $file['size'];
        }
        $body = $file['body'];

        return new StreamedResponse(static function () use ($body) {
            while (! $body->eof()) {
                echo $body->read(65536);
                if (connection_aborted()) {
                    break;
                }
                flush();
            }
            $body->close();
        }, 200, $headers);
    }
}
