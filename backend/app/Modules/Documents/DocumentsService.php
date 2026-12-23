<?php

namespace App\Modules\Documents;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Http;
use App\Core\Http\UploadFile;
use App\Core\Services\AuditService;
use App\Core\Services\StorageService;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Core\Support\Sanitize;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Document;
use App\Models\DocumentTemplate;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Tenant;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Portal\PortalVisibility;
use App\Modules\Tenants\PlanLimitsService;
use Closure;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\RedirectResponse;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

/** Documentos: arquivos, links e documentos padrão, com vínculos, armazenamento e exportação (documents.service.ts). */
class DocumentsService
{
    /** O arquivo do documento mudou (ou saiu) enquanto alguém o editava. */
    private const FILE_CHANGED = 'DOCUMENT_FILE_CHANGED';

    private const MATTER = 'matter:id,title,cnjNumber,type';

    public function __construct(
        private StorageService $storage,
        private PlanLimitsService $limits,
        private TemplatesService $templates,
        private AuditService $audit,
        private DocumentEngine $engine,
    ) {}

    private static function dayStart(string $iso): Carbon
    {
        return Carbon::parse("{$iso}T00:00:00-03:00")->utc();
    }

    private static function dayEnd(string $iso): Carbon
    {
        return self::dayStart($iso)->addDay();
    }

    private static function fileBase(string $s): string
    {
        $base = (string) preg_replace('/[\\\\\/:*?"<>|]+/u', ' ', $s);
        $base = (string) preg_replace('/[\s\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]+/u', ' ', $base);
        $base = mb_substr(Js::trim($base), 0, 100);

        return $base !== '' ? $base : 'documento';
    }

    private function canEdit(Document $d): bool
    {
        $m = Ctx::member();

        return $d->createdById === $m->userId || $d->responsibleId === $m->userId || Permissions::can($m, 'records.editOthers');
    }

    /**
     * Garante que os vínculos informados existem no escritório.
     *
     * @param  array{matterId?: ?string, consultationId?: ?string, contactId?: ?string, responsibleId?: ?string}  $l
     */
    private function assertLinks(array $l): void
    {
        $member = Ctx::member();
        if (Js::truthy($l['matterId'] ?? null) && ! Matter::query()->where('id', $l['matterId'])->where(ActivityUtils::visibleMatterWhere($member))->exists()) {
            throw Errors::field('matterId', 'Processo ou caso não encontrado');
        }
        if (Js::truthy($l['consultationId'] ?? null) && ! Consultation::query()->where('id', $l['consultationId'])->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere($member))->exists()) {
            throw Errors::field('consultationId', 'Atendimento não encontrado');
        }
        if (Js::truthy($l['contactId'] ?? null) && ! Contact::query()->where('id', $l['contactId'])->whereNull('deletedAt')->exists()) {
            throw Errors::field('contactId', 'Cliente não encontrado');
        }
        if (Js::truthy($l['responsibleId'] ?? null) && ! Membership::admin()->where('tenantId', Ctx::tenantId())->where('userId', $l['responsibleId'])->where('status', 'ACTIVE')->where('isCustomerPortal', false)->exists()) {
            throw Errors::field('responsibleId', 'Responsável não encontrado');
        }
    }

    /**
     * Só os vínculos que a edição troca: o cliente na lixeira ou o responsável que saiu do escritório, já gravados no
     * documento, não impedem corrigir o resto.
     *
     * @return array<string, mixed>
     */
    private static function changedLinks(Document $document, array $input): array
    {
        return array_filter(
            array_intersect_key($input, array_flip(['matterId', 'consultationId', 'contactId', 'responsibleId'])),
            static fn ($id, string $field) => $id !== $document->{$field},
            ARRAY_FILTER_USE_BOTH,
        );
    }

    /** @param list<Document> $rows @return list<array<string, mixed>> */
    private function decorate(array $rows, bool $withContent = false): array
    {
        $unique = static fn (string $column) => array_values(array_unique(array_filter(array_map(static fn (Document $r) => $r->{$column}, $rows), Js::truthy(...))));
        $contactIds = $unique('contactId');
        $consultationIds = $unique('consultationId');
        $templateIds = $unique('templateId');
        $contacts = $contactIds !== [] ? Contact::query()->whereIn('id', $contactIds)->get(['id', 'name'])->keyBy('id') : collect();
        $consultations = $consultationIds !== [] ? Consultation::query()->whereIn('id', $consultationIds)->get(['id', 'subject'])->keyBy('id') : collect();
        $templates = $templateIds !== [] ? DocumentTemplate::query()->whereIn('id', $templateIds)->get(['id', 'title'])->keyBy('id') : collect();

        $seen = PortalVisibility::visibleDocuments($rows);

        return array_map(function (Document $r) use ($contacts, $consultations, $templates, $withContent, $seen) {
            $row = $r->toArray();
            $template = Js::truthy($r->templateId) ? $templates->get($r->templateId) : null;
            $consultation = Js::truthy($r->consultationId) ? $consultations->get($r->consultationId) : null;
            $contact = Js::truthy($r->contactId) ? $contacts->get($r->contactId) : null;

            return [
                'id' => $r->id,
                'kind' => $r->kind,
                'description' => $r->description,
                'url' => $r->url,
                'fileName' => $r->fileName,
                'mimeType' => $r->mimeType,
                'sizeBytes' => $r->sizeBytes === null ? null : (int) $r->sizeBytes,
                'templateId' => $r->templateId,
                'template' => $template ? ['id' => $template->id, 'title' => $template->title] : null,
                ...($withContent ? ['contentHtml' => $r->contentHtml] : []),
                'matterId' => $r->matterId,
                'matter' => $r->matter ? ['id' => $r->matter->id, 'title' => $r->matter->title, 'type' => $r->matter->type] : null,
                'consultationId' => $r->consultationId,
                'consultation' => $consultation ? ['id' => $consultation->id, 'subject' => $consultation->subject] : null,
                'contactId' => $r->contactId,
                'contact' => $contact ? ['id' => $contact->id, 'name' => $contact->name] : null,
                'responsibleId' => $r->responsibleId,
                'createdById' => $r->createdById,
                'shareWithClient' => $r->shareWithClient,
                // Compartilhado e visto por algum cliente com acesso ao portal (sem cliente ou sem portal, ninguém vê).
                'clientCanView' => isset($seen[$r->id]),
                'canEdit' => $this->canEdit($r),
                'createdAt' => $row['createdAt'],
                'updatedAt' => $row['updatedAt'],
            ];
        }, $rows);
    }

    private function visibleWhere(): Closure
    {
        $member = Ctx::member();

        return static fn ($q) => $q->whereNull('deletedAt')->where(ActivityUtils::visibleDocumentWhere($member));
    }

    public function list(array $q): array
    {
        $query = Document::query()->where($this->visibleWhere());
        foreach (['matterId', 'consultationId'] as $field) {
            if (Js::truthy($q[$field] ?? null)) {
                $query->where($field, $q[$field]);
            }
        }
        $contactId = Js::truthy($q['contactId'] ?? null) ? $q['contactId'] : ($q['clientId'] ?? null);
        if (Js::truthy($contactId)) {
            $query->where('contactId', $contactId);
        }
        if (! empty($q['responsibleId'])) {
            $query->whereIn('responsibleId', $q['responsibleId']);
        }
        $kinds = [...($q['kind'] ?? []), ...($q['origin'] ?? [])];
        if ($kinds !== []) {
            $query->whereIn('kind', $kinds);
        }
        $term = isset($q['q']) ? Js::trim($q['q']) : '';
        if ($term !== '') {
            $like = '%'.Db::likeEscape($term).'%';
            $query->where(static fn ($w) => $w->whereRaw(Db::textLike('description'), [$like])->orWhereRaw(Db::textLike('fileName'), [$like]));
        }
        foreach (['createdAt' => ['createdFrom', 'createdTo'], 'updatedAt' => ['updatedFrom', 'updatedTo']] as $column => [$from, $to]) {
            if (Js::truthy($q[$from] ?? null)) {
                $query->where($column, '>=', self::dayStart($q[$from]));
            }
            if (Js::truthy($q[$to] ?? null)) {
                $query->where($column, '<', self::dayEnd($q[$to]));
            }
        }
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        $total = (clone $query)->count();
        $sorted = isset($q['sort']) ? $query->orderBy('updatedAt', $q['sort'] === 'UPDATED_ASC' ? 'asc' : 'desc') : $query->orderByDesc('createdAt');
        $rows = $sorted->orderByDesc('id')->with(self::MATTER)->offset($offset)->limit($q['limit'] + 1)->get()->all();

        return Pagination::toPage($this->decorate($rows), $offset, $q['limit'], $total);
    }

    private function find(string $id): Document
    {
        $document = Document::query()->where('id', $id)->where($this->visibleWhere())->with(self::MATTER)->first();
        if (! $document) {
            throw Errors::notFound('Documento não encontrado.');
        }

        return $document;
    }

    public function get(string $id): array
    {
        return $this->decorate([$this->find($id)], true)[0];
    }

    /** @param list<UploadFile> $files */
    public function createFiles(array $files, array $input): array
    {
        if ($files === []) {
            throw Errors::field('files', 'Selecione ao menos um arquivo');
        }
        $this->assertLinks($input);
        $total = array_sum(array_map(static fn (UploadFile $f) => $f->size, $files));
        $this->limits->reserveStorage($total);
        $tenantId = Ctx::tenantId();
        $userId = Ctx::userId();
        // Tudo ou nada (§10.7 da revisão funcional): os objetos sobem primeiro e as linhas entram numa transação; se um
        // arquivo falhar, os objetos já gravados saem do armazenamento e o espaço contado volta inteiro.
        $rows = [];
        $keys = [];
        try {
            foreach ($files as $file) {
                $name = Files::fixFileName($file->originalname);
                $key = $this->storage->key($tenantId, 'documents', $name);
                $mimeType = Files::detectContentType($file->buffer, $file->mimetype, $name);
                // A chave entra antes da escrita: limpa inclusive uma falha depois de o S3 aceitar o objeto.
                $keys[] = $key;
                $this->storage->put($key, $file->buffer, $mimeType);
                $rows[] = ['key' => $key, 'name' => $name, 'mimeType' => $mimeType, 'size' => $file->size];
            }
            $created = Db::tx(function () use ($rows, $input, $tenantId, $userId) {
                return array_map(static fn (array $r) => Document::query()->create([
                    'tenantId' => $tenantId,
                    'kind' => 'FILE',
                    'description' => $input['description'],
                    'storageKey' => $r['key'],
                    'fileName' => $r['name'],
                    'mimeType' => $r['mimeType'],
                    'sizeBytes' => $r['size'],
                    'matterId' => $input['matterId'] ?? null,
                    'consultationId' => $input['consultationId'] ?? null,
                    'contactId' => $input['contactId'] ?? null,
                    'responsibleId' => $input['responsibleId'] ?? $userId,
                    'createdById' => $userId,
                    'shareWithClient' => $input['shareWithClient'] ?? false,
                ])->id, $rows);
            });
        } catch (Throwable $error) {
            foreach ($keys as $key) {
                try {
                    $this->storage->remove($key);
                } catch (Throwable $cleanup) {
                    Log::error('Não foi possível limpar um documento após falha de envio.', ['error' => $cleanup->getMessage()]);
                }
            }
            $this->limits->addStorage(-$total);
            throw $error;
        }

        return $this->decorate(Document::query()->whereIn('id', $created)->with(self::MATTER)->orderBy('createdAt')->get()->all());
    }

    public function createLink(array $input): array
    {
        $this->assertLinks($input);
        $document = Document::query()->create([
            'tenantId' => Ctx::tenantId(),
            'kind' => 'LINK',
            'description' => $input['description'],
            'url' => $input['url'],
            'matterId' => $input['matterId'] ?? null,
            'consultationId' => $input['consultationId'] ?? null,
            'contactId' => $input['contactId'] ?? null,
            'responsibleId' => $input['responsibleId'] ?? Ctx::userId(),
            'createdById' => Ctx::userId(),
            'shareWithClient' => $input['shareWithClient'] ?? false,
        ]);
        $document->load(self::MATTER);

        return $this->decorate([$document])[0];
    }

    public function generate(array $input): array
    {
        $this->assertLinks($input);
        $generated = $this->templates->generate($input);
        $size = strlen($generated['buffer']);
        $this->limits->reserveStorage($size);
        $key = $this->storage->key(Ctx::tenantId(), 'documents', $generated['fileName']);
        try {
            $this->storage->put($key, $generated['buffer'], $generated['mimeType']);
            $document = Document::query()->create([
                'tenantId' => Ctx::tenantId(),
                'kind' => 'STANDARD',
                'description' => $generated['title'],
                'templateId' => $input['templateId'],
                'storageKey' => $key,
                'fileName' => $generated['fileName'],
                'mimeType' => $generated['mimeType'],
                'sizeBytes' => $size,
                'matterId' => $input['matterId'] ?? null,
                'consultationId' => $input['consultationId'] ?? null,
                'contactId' => $input['contactId'] ?? null,
                'responsibleId' => $input['responsibleId'],
                'createdById' => Ctx::userId(),
            ]);
        } catch (Throwable $error) {
            try {
                $this->storage->remove($key);
            } catch (Throwable) {
            }
            $this->limits->addStorage(-$size);
            throw $error;
        }
        $this->audit->log(['action' => 'document.generate', 'entity' => 'Document', 'entityId' => $document->id, 'after' => ['templateId' => $input['templateId'], 'format' => $input['format']]]);
        $document->load(self::MATTER);

        return $this->decorate([$document])[0] + ['missing' => $generated['missing']];
    }

    public function batch(array $input): array
    {
        $updated = [];
        $failed = [];
        foreach (array_values(array_unique($input['ids'])) as $id) {
            try {
                if ($input['action'] === 'DELETE') {
                    $this->remove($id);
                } else {
                    $patch = [];
                    if ($input['action'] === 'RESPONSIBLE') {
                        $patch['responsibleId'] = $input['responsibleId'];
                    }
                    if ($input['action'] === 'SHARE' || $input['action'] === 'UNSHARE') {
                        $patch['shareWithClient'] = $input['action'] === 'SHARE';
                    }
                    $this->update($id, $patch);
                }
                $updated[] = $id;
            } catch (Throwable) {
                $failed[] = $id;
            }
        }

        $out = ['updated' => $updated, 'failed' => $failed];
        if ($input['action'] === 'SHARE') {
            $seen = PortalVisibility::visibleDocuments(Document::query()->whereIn('id', $updated)->get(['id', 'shareWithClient', 'contactId', 'matterId'])->all());
            $out['unseen'] = array_values(array_filter($updated, static fn (string $id) => ! isset($seen[$id])));
        }

        return $out;
    }

    public function createDraft(array $input): array
    {
        $this->assertLinks($input);
        $document = Document::query()->create([
            'tenantId' => Ctx::tenantId(),
            'kind' => 'STANDARD',
            'description' => $input['description'],
            'contentHtml' => Sanitize::cleanHtml($input['contentHtml']),
            'origin' => ($input['origin'] ?? null) === 'CAPTAIN' ? 'CAPTAIN' : null,
            'allowFields' => ($input['blankTemplate'] ?? false) === true,
            'matterId' => $input['matterId'] ?? null,
            'consultationId' => $input['consultationId'] ?? null,
            'contactId' => $input['contactId'] ?? null,
            'responsibleId' => $input['responsibleId'] ?? Ctx::userId(),
            'createdById' => Ctx::userId(),
            'shareWithClient' => false,
        ]);
        $this->audit->log(['action' => 'document.create', 'entity' => 'Document', 'entityId' => $document->id, 'after' => ['kind' => 'STANDARD']]);
        $document->load(self::MATTER);

        return $this->decorate([$document], true)[0];
    }

    public function createFromTemplate(array $input): array
    {
        $this->assertLinks(['contactId' => $input['clientId']] + $input);
        $template = $this->templates->get($input['templateId']);
        if (Js::truthy($template->storageKey)) {
            throw Errors::rule('DOCX_TEMPLATE', 'Use o gerador de documentos para este modelo Word.');
        }
        $html = Js::truthy($input['contentHtml'] ?? null)
            ? Sanitize::cleanHtml($input['contentHtml'])
            : $this->templates->renderHtml($template->contentHtml, ['clientId' => $input['clientId'], 'matterId' => $input['matterId'] ?? null, 'consultationId' => $input['consultationId'] ?? null]);
        $document = Document::query()->create([
            'tenantId' => Ctx::tenantId(),
            'kind' => 'STANDARD',
            'description' => $input['title'],
            'templateId' => $template->id,
            'contentHtml' => $html,
            'matterId' => $input['matterId'] ?? null,
            'consultationId' => $input['consultationId'] ?? null,
            'contactId' => $input['clientId'],
            'responsibleId' => $input['responsibleId'] ?? Ctx::userId(),
            'createdById' => Ctx::userId(),
        ]);
        $document->load(self::MATTER);

        return $this->decorate([$document], true)[0];
    }

    /** O `update` do Prisma sempre grava e renova `updatedAt`, mesmo quando os valores não mudam. */
    private static function persist(Document $document, array $data): void
    {
        $document->fill($data);
        $document->setUpdatedAt(Carbon::now());
        $document->save();
    }

    /** Com `$expectedKey` (editor), só troca se o arquivo ainda for aquele: não apaga o que outra pessoa enviou no meio. */
    public function replaceFile(string $id, ?UploadFile $file, array $input, ?string $expectedKey = null): array
    {
        $before = $this->find($id);
        if (! $this->canEdit($before)) {
            throw Errors::forbidden();
        }
        if (self::isSignedCopy($before)) {
            throw Errors::conflict('SIGNED_DOCUMENT_IMMUTABLE', 'A via assinada não pode ser substituída. Envie o novo arquivo como outro documento.');
        }
        if ($before->kind === 'LINK') {
            throw Errors::rule('DOCUMENT_IS_LINK', 'Este documento é um link.');
        }
        if (! $file) {
            throw Errors::field('file', 'Selecione um arquivo');
        }
        $this->assertLinks(self::changedLinks($before, $input));
        $previousName = $before->fileName;
        $previousSize = (int) ($before->sizeBytes ?? 0);
        $growth = $file->size - $previousSize;
        $this->limits->reserveStorage($growth);
        $fileName = Files::fixFileName($file->originalname);
        $key = $this->storage->key(Ctx::tenantId(), 'documents', $fileName);
        $mimeType = Files::detectContentType($file->buffer, $file->mimetype, $fileName);
        try {
            $this->storage->put($key, $file->buffer, $mimeType);
            $data = ['storageKey' => $key, 'fileName' => $fileName, 'mimeType' => $mimeType, 'sizeBytes' => $file->size, 'contentHtml' => null];
            foreach (['description', 'matterId', 'consultationId', 'contactId'] as $field) {
                if (array_key_exists($field, $input)) {
                    $data[$field] = $input[$field];
                }
            }
            if (($input['responsibleId'] ?? null) !== null) {
                $data['responsibleId'] = $input['responsibleId'];
            }
            $replaced = Db::tx(static function () use ($id, $before, $data, $expectedKey) {
                $row = Document::query()->where('id', $id)->whereNull('deletedAt')->lockForUpdate()->first(['id', 'storageKey', 'sizeBytes']);
                if (! $row) {
                    throw Errors::notFound('Documento não encontrado.');
                }
                if ($expectedKey !== null && $row->storageKey !== $expectedKey) {
                    throw Errors::conflict(self::FILE_CHANGED, 'O arquivo foi substituído por outra pessoa enquanto era editado.');
                }
                self::persist($before, $data);

                return $row;
            });
        } catch (Throwable $error) {
            try {
                $this->storage->remove($key);
            } catch (Throwable) {
            }
            if ($growth > 0) {
                $this->limits->addStorage(-$growth);
            }
            throw $error;
        }
        // Outra troca pode ter entrado entre a leitura e a gravação: a cota e a limpeza seguem o arquivo que saiu.
        $correction = $previousSize - (int) ($replaced->sizeBytes ?? 0) + min($growth, 0);
        if ($correction !== 0) {
            $this->limits->addStorage($correction);
        }
        if (Js::truthy($replaced->storageKey)) {
            try {
                $this->storage->remove($replaced->storageKey);
            } catch (Throwable) {
            }
        }
        $this->audit->log(['action' => 'document.replaceFile', 'entity' => 'Document', 'entityId' => $id, 'before' => ['fileName' => $previousName], 'after' => ['fileName' => $fileName]]);
        $before->load(self::MATTER);

        return $this->decorate([$before], true)[0];
    }

    /**
     * Grava como documento um arquivo gerado pelo sistema (o boleto de uma cobrança), sem requisição nem vínculo de
     * membro no contexto: roda em fila e em webhook. `sourceKey` identifica o arquivo e evita gravar o mesmo duas vezes
     * no escritório (índice único): com a mesma chave, devolve o documento que já existe. Conta no espaço usado, como
     * os demais documentos, e fica na auditoria.
     *
     * @param  array{contactId?: ?string, matterId?: ?string, restrictedMatterId?: ?string}  $links
     */
    public function storeGenerated(string $bytes, string $fileName, string $description, array $links, string $userId, string $sourceKey): Document
    {
        $existing = Document::query()->where('sourceKey', $sourceKey)->first();
        if ($existing) {
            return $existing;
        }
        $tenantId = Ctx::tenantId();
        $size = strlen($bytes);
        $name = Files::fixFileName($fileName);
        $mime = Files::detectContentType($bytes, null, $name);
        $this->limits->reserveStorage($size);
        $key = $this->storage->key($tenantId, 'documents', $name);
        try {
            $this->storage->put($key, $bytes, $mime);
            $document = Db::tx(fn () => Document::query()->create([
                'tenantId' => $tenantId, 'kind' => 'FILE', 'description' => mb_substr($description, 0, 200),
                'storageKey' => $key, 'fileName' => $name, 'mimeType' => $mime, 'sizeBytes' => $size,
                'contactId' => $links['contactId'] ?? null, 'matterId' => $links['matterId'] ?? null, 'restrictedMatterId' => $links['restrictedMatterId'] ?? null,
                'responsibleId' => $userId, 'createdById' => $userId, 'shareWithClient' => false, 'sourceKey' => $sourceKey,
            ]));
        } catch (Throwable $error) {
            try {
                $this->storage->remove($key);
            } catch (Throwable) {
            }
            $this->limits->addStorage(-$size);
            // Outra tentativa gravou o mesmo arquivo no meio do caminho: vale o que já está lá.
            $existing = Document::query()->where('sourceKey', $sourceKey)->first();
            if ($existing) {
                return $existing;
            }
            throw $error;
        }
        $this->audit->log(['action' => 'document.create', 'entity' => 'Document', 'entityId' => $document->id, 'after' => ['kind' => 'FILE', 'description' => $document->description, 'fileName' => $name, 'sourceKey' => $sourceKey]]);

        return $document;
    }

    /**
     * Arquivo que o editor de .docx (DocEditor) abre: chave atual no armazenamento, nome e se quem pede pode gravar.
     *
     * @return array{key: string, name: string, canEdit: bool}
     */
    public function editorFile(string $id): array
    {
        $document = $this->find($id);
        if ($document->kind === 'LINK' || ! Js::truthy($document->storageKey)) {
            throw Errors::notFound('Arquivo não encontrado.');
        }

        return [
            'key' => (string) $document->storageKey,
            'name' => (string) ($document->fileName ?: $document->description),
            'canEdit' => $this->canEdit($document) && ! self::isSignedCopy($document),
        ];
    }

    /**
     * Grava por cima do documento o .docx salvo no editor, pelo mesmo caminho do "Substituir arquivo". `$expectedKey` é o
     * arquivo que a pessoa estava editando: se outra o trocou ou excluiu o documento no meio, nada é sobrescrito e a
     * edição fica num documento à parte. Devolve o documento em que a edição ficou.
     */
    public function replaceFromEditor(string $id, string $expectedKey, string $bytes): string
    {
        $document = Document::query()->where('id', $id)->where(ActivityUtils::visibleDocumentWhere(Ctx::member()))->first();
        if (! $document) {
            throw Errors::notFound('Documento não encontrado.');
        }
        if (! $this->canEdit($document)) {
            throw Errors::forbidden();
        }
        $name = (string) ($document->fileName ?: self::fileBase($document->description).'.docx');
        try {
            if ($document->deletedAt !== null) {
                throw Errors::conflict(self::FILE_CHANGED, 'O documento foi excluído enquanto era editado.');
            }
            $this->replaceFile($id, new UploadFile($bytes, $name, Http::DOCX, strlen($bytes)), [], $expectedKey);

            return $id;
        } catch (AppError $error) {
            if ($error->errorCode !== self::FILE_CHANGED) {
                throw $error;
            }
        }

        return $this->keepEditedCopy($document, $name, $bytes);
    }

    /** Edição que não pode entrar no documento original: vira outro documento, com os mesmos vínculos. */
    private function keepEditedCopy(Document $original, string $name, string $bytes): string
    {
        $size = strlen($bytes);
        $suffix = ' (edição de '.(Ctx::get()->userName ?? 'Usuário').' em '.Carbon::now('America/Sao_Paulo')->format('d/m/Y H:i').')';
        $this->limits->reserveStorage($size);
        $key = $this->storage->key((string) $original->tenantId, 'documents', $name);
        try {
            $this->storage->put($key, $bytes, Http::DOCX);
            $copy = Document::query()->create([
                'tenantId' => $original->tenantId,
                'kind' => 'FILE',
                'description' => mb_substr((string) $original->description, 0, Schemas::DOCUMENT_DESCRIPTION_MAX - mb_strlen($suffix)).$suffix,
                'storageKey' => $key,
                'fileName' => $name,
                'mimeType' => Http::DOCX,
                'sizeBytes' => $size,
                'matterId' => $original->matterId,
                'restrictedMatterId' => $original->restrictedMatterId,
                'consultationId' => $original->consultationId,
                'contactId' => $original->contactId,
                'responsibleId' => Ctx::userId(),
                'createdById' => Ctx::userId(),
                'shareWithClient' => false,
            ]);
        } catch (Throwable $error) {
            try {
                $this->storage->remove($key);
            } catch (Throwable) {
            }
            $this->limits->addStorage(-$size);
            throw $error;
        }
        $this->audit->log(['action' => 'document.create', 'entity' => 'Document', 'entityId' => $copy->id, 'after' => ['kind' => 'FILE', 'description' => $copy->description, 'fileName' => $name, 'editedFrom' => $original->id]]);

        return $copy->id;
    }

    public function update(string $id, array $input): array
    {
        $document = $this->find($id);
        if (! $this->canEdit($document)) {
            throw Errors::forbidden();
        }
        $this->assertLinks(self::changedLinks($document, $input));
        $data = [];
        if (array_key_exists('description', $input)) {
            $data['description'] = $input['description'];
        }
        if ($document->kind === 'LINK' && Js::truthy($input['url'] ?? null)) {
            $data['url'] = $input['url'];
        }
        if ($document->kind === 'STANDARD' && ! Js::truthy($document->storageKey) && array_key_exists('contentHtml', $input)) {
            $data['contentHtml'] = Sanitize::cleanHtml($input['contentHtml'] ?? '');
        }
        if (array_key_exists('shareWithClient', $input)) {
            $data['shareWithClient'] = $input['shareWithClient'];
        }
        // Campos de vínculo: só alteram quando presentes no corpo (null desvincula).
        foreach (['matterId', 'consultationId', 'contactId'] as $field) {
            if (array_key_exists($field, $input)) {
                $data[$field] = $input[$field];
            }
        }
        if (Js::truthy($input['responsibleId'] ?? null)) {
            $data['responsibleId'] = $input['responsibleId'];
        }
        self::persist($document, $data);
        $document->load(self::MATTER);

        return $this->decorate([$document], true)[0];
    }

    /**
     * Via assinada gerada pela assinatura digital, descontinuada: o arquivo é o mesmo do PDF final guardado no arquivo
     * de evidências (`arquivo_descontinuado`), gravado em `tenants/<id>/signatures/`. O arquivo não é substituído nem apagado por aqui:
     * quem o remove é o expurgo do arquivo, quando nenhum documento ativo o usa.
     */
    private static function isSignedCopy(Document $document): bool
    {
        return Js::truthy($document->storageKey) && str_starts_with((string) $document->storageKey, "tenants/{$document->tenantId}/signatures/");
    }

    public function remove(string $id): void
    {
        $document = $this->find($id);
        if (! $this->canEdit($document)) {
            throw Errors::forbidden();
        }
        $removed = Document::query()->where('id', $id)->whereNull('deletedAt')->update(['deletedAt' => Carbon::now()]);
        if (! $removed) {
            throw Errors::notFound('Documento não encontrado.');
        }
        if ((int) $document->sizeBytes !== 0) {
            $this->limits->addStorage(-(int) $document->sizeBytes);
        }
        $this->audit->log(['action' => 'document.delete', 'entity' => 'Document', 'entityId' => $id, 'before' => ['kind' => $document->kind, 'description' => $document->description, 'fileName' => $document->fileName]]);
    }

    public function download(string $id): Response
    {
        return $this->send($this->find($id));
    }

    private function send(Document $document): Response
    {
        if ($document->kind === 'LINK') {
            return new RedirectResponse(Files::encodeUrl($document->url ?? '/'), 302);
        }
        if ($document->kind === 'STANDARD' && ! Js::truthy($document->storageKey)) {
            self::assertClean($document);

            return Http::sendFile($this->engine->htmlToPdf($document->contentHtml ?? '', ''), self::fileBase($document->description).'.pdf', Http::PDF);
        }
        if (! Js::truthy($document->storageKey)) {
            throw Errors::notFound('Arquivo não encontrado.');
        }
        try {
            $file = $this->storage->get($document->storageKey);
        } catch (Throwable) {
            throw Errors::notFound('Arquivo não encontrado no armazenamento.');
        }

        return Files::streamDownload($file, $document->fileName ?? 'arquivo', $document->mimeType);
    }

    public function export(string $id, string $format): Response
    {
        $document = $this->find($id);
        if ($document->kind !== 'STANDARD') {
            throw Errors::rule('DOCUMENT_NOT_STANDARD', 'Somente documentos padrão podem ser exportados.');
        }
        if (Js::truthy($document->storageKey)) {
            if ($document->mimeType !== ($format === 'pdf' ? Http::PDF : Http::DOCX)) {
                throw Errors::rule('FORMAT_UNAVAILABLE', 'Baixe o documento no formato em que foi gerado.');
            }

            return $this->send($document);
        }
        self::assertClean($document);
        $name = self::fileBase($document->description);
        if ($format === 'docx') {
            return Http::sendFile(CleanDocument::cleanDocx($this->engine->htmlToDocx($document->contentHtml ?? '', ''), self::officeName()), "$name.docx", Http::DOCX);
        }

        return Http::sendFile($this->engine->htmlToPdf($document->contentHtml ?? '', ''), "$name.pdf", Http::PDF);
    }

    /**
     * Minuta do Assistente só sai em DOCX/PDF limpo (base jurídica, Partes 1.2 e 11.4), salvo o modelo em branco pedido
     * expressamente. Documento feito de modelo do escritório sai como está: os campos a completar são do escritório.
     */
    private static function assertClean(Document $document): void
    {
        if ($document->allowFields || $document->origin !== 'CAPTAIN') {
            return;
        }
        CleanDocument::assertClean(CleanDocument::htmlText($document->contentHtml ?? ''));
    }

    /** Nome do escritório, autor dos arquivos gerados. */
    public static function officeName(): string
    {
        return (string) (Tenant::admin()->whereKey(Ctx::tenantId())->value('name') ?? '');
    }
}
