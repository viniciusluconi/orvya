<?php

namespace App\Modules\Signatures;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\RateLimitService;
use App\Core\Services\StorageService;
use App\Core\Shared\Permissions;
use App\Core\Shared\Signatures as S;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Core\Support\RequestIntent;
use App\Models\Document;
use App\Models\SignatureArtifact;
use App\Models\SignatureEnvelope;
use App\Models\SignatureEnvelopeDocument;
use App\Models\SignatureEvidence;
use App\Models\SignatureField;
use App\Models\SignatureSigner;
use App\Models\Tenant;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Arr;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as LaravelDB;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Envelopes do escritório (signatures.service.ts). */
class SignaturesService
{
    private const SIGNER_SUMMARY = ['id', 'envelopeId', 'position', 'name', 'email', 'cpf', 'delivery', 'group', 'requireEmailCode', 'requireIdPhotos', 'status', 'signedAt', 'viewedAt', 'invitedAt', 'refusalReason'];

    public function __construct(
        public StorageService $storage,
        private AuditService $audit,
        public JobsService $jobs,
        private MailService $mail,
        private RateLimitService $rate,
        public PlanLimitsService $limits,
        private EngineClient $engine,
    ) {}

    /** @return array<string, mixed> */
    public static function envelopeInclude(): array
    {
        return [
            'documents' => static fn ($q) => $q->orderBy('position'),
            'signers' => static fn ($q) => $q->orderBy('position'),
            'fields',
            'artifacts',
        ];
    }

    public static function signatureLock(string $id, string $connection = 'pgsql'): void
    {
        ($connection === 'admin' ? Db::admin() : Db::app())->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["signature:{$id}"]);
    }

    public static function randomCode(int $length): string
    {
        $alphabet = S::CODE_ALPHABET;
        $out = '';
        for ($i = 0; $i < $length; $i++) {
            $out .= $alphabet[random_int(0, strlen($alphabet) - 1)];
        }

        return $out;
    }

    public static function publicCode(): string
    {
        return self::randomCode(12);
    }

    public static function baseUrl(): string
    {
        return rtrim((string) config('orvya.app_url'), '/');
    }

    private static function titleFromFileName(?string $fileName): string
    {
        return (string) preg_replace('/\.(pdf|docx)$/iD', '', $fileName ?? 'Documento');
    }

    private static function artifactOf(SignatureEnvelope $e, string $kind, int $position = 0): ?SignatureArtifact
    {
        return $e->artifacts->first(static fn ($a) => $a->kind === $kind && $a->position === $position);
    }

    /** O PDF que quem assina lê: os documentos em sequência ou, com um documento só, o preparado. */
    public static function presentedArtifact(SignatureEnvelope $e): ?SignatureArtifact
    {
        return self::artifactOf($e, 'COMBINED') ?? self::artifactOf($e, 'PREPARED');
    }

    private function visible(): \Closure
    {
        $documents = ActivityUtils::visibleEnvelopeDocumentsWhere(Ctx::member());

        return static function ($q) use ($documents) {
            $q->whereNull('deletedAt')->where($documents);
        };
    }

    public function canManage(SignatureEnvelope $e): bool
    {
        return $e->createdById === Ctx::userId() || Permissions::can(Ctx::member(), 'records.editOthers');
    }

    public function find(string $id, bool $manage = false): SignatureEnvelope
    {
        $e = SignatureEnvelope::query()->where('id', $id)->where($this->visible())->with(self::envelopeInclude())->first();
        if (! $e) {
            throw Errors::notFound('Envelope não encontrado.');
        }
        if ($manage && ! $this->canManage($e)) {
            throw Errors::forbidden();
        }

        return $e;
    }

    public function view(SignatureEnvelope $e): array
    {
        return [
            'id' => $e->id,
            'title' => $e->title,
            'message' => $e->message,
            'status' => $e->status,
            'documentId' => $e->documentId,
            'signedDocumentId' => $e->signedDocumentId,
            'documents' => $e->documents->map(static fn ($d) => [
                'position' => $d->position, 'title' => $d->title, 'documentId' => $d->documentId,
                'signedDocumentId' => $d->signedDocumentId, 'publicCode' => $d->publicCode, 'pages' => $d->pages,
            ])->values()->all(),
            'publicCode' => $e->publicCode,
            'sequential' => $e->sequential,
            'activeGroup' => $e->activeGroup,
            'expiresInDays' => $e->expiresInDays,
            'expiresAt' => Evidence::iso($e->expiresAt),
            'sentAt' => Evidence::iso($e->sentAt),
            'completedAt' => Evidence::iso($e->completedAt),
            'createdAt' => Evidence::iso($e->createdAt),
            'fieldsVersion' => $e->fieldsVersion,
            'pages' => $e->pages,
            'fields' => $e->fields->values()->all(),
            'sealStatus' => $e->sealStatus,
            'sealInfo' => $e->sealInfo,
            'lastError' => $e->lastError,
            'canceledAt' => Evidence::iso($e->canceledAt),
            'cancelReason' => $e->cancelReason,
            'refusedReason' => $e->refusedReason,
            'canManage' => $this->canManage($e),
            'artifacts' => $e->artifacts->map(static fn ($a) => ['kind' => $a->kind, 'position' => $a->position, 'sha256' => $a->sha256, 'sizeBytes' => $a->sizeBytes])->values()->all(),
            'signers' => $e->signers->map(static fn ($s) => [
                'id' => $s->id, 'name' => $s->name, 'email' => $s->email, 'cpf' => $s->cpf, 'delivery' => $s->delivery,
                'group' => $s->group, 'requireEmailCode' => $s->requireEmailCode, 'requireIdPhotos' => $s->requireIdPhotos,
                'status' => $s->status, 'signedAt' => Evidence::iso($s->signedAt), 'viewedAt' => Evidence::iso($s->viewedAt),
                'invitedAt' => Evidence::iso($s->invitedAt), 'refusalReason' => $s->refusalReason,
            ])->values()->all(),
        ];
    }

    public function get(string $id): array
    {
        $e = $this->find($id);
        $evidences = SignatureEvidence::query()->where('envelopeId', $id)->orderBy('seq')->get();

        return [
            ...$this->view($e),
            'chainIntact' => Evidence::verifyChain($id, $evidences) === null,
            // A evidência completa tem dados pessoais: só quem administra o envelope a inspeciona.
            'evidences' => $this->canManage($e) ? $evidences->map(static fn ($row) => Arr::except($row->toArray(), ['payload']))->values()->all() : [],
        ];
    }

    public function list(array $q): array
    {
        $where = function ($query) use ($q) {
            $query->where($this->visible());
            if (Js::truthy($q['documentId'] ?? null)) {
                $query->whereHas('documents', static fn ($d) => $d->where('documentId', $q['documentId']));
            }
            if (Js::truthy($q['matterId'] ?? null)) {
                $query->whereHas('documents.document', static fn ($d) => $d->where('matterId', $q['matterId']));
            }
            if (Js::truthy($q['q'] ?? null)) {
                $term = '%'.Db::likeEscape($q['q']).'%';
                $query->where(static fn ($or) => $or->where('title', 'ilike', $term)->orWhereHas('documents', static fn ($d) => $d->where('title', 'ilike', $term)));
            }
            if ($q['stalled'] ?? false) {
                $query->where('status', 'IN_PROGRESS')->where('sentAt', '<', Evidence::dbTime(Evidence::nowMs()->subDays(S::STALLED_DAYS)));
            } elseif (Js::truthy($q['status'] ?? null)) {
                $query->where('status', $q['status']);
            }
        };
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        $include = self::envelopeInclude();
        $include['signers'] = static fn ($s) => $s->select(self::SIGNER_SUMMARY)->orderBy('position');
        $rows = SignatureEnvelope::query()->where($where)->with($include)->orderByDesc('createdAt')->orderByDesc('id')->offset($offset)->limit($q['limit'] + 1)->get();
        $total = SignatureEnvelope::query()->where($where)->count();

        return Pagination::toPage($rows->map(fn ($e) => $this->view($e))->all(), $offset, $q['limit'], $total);
    }

    public function assertFeature(): void
    {
        $features = (array) ($this->limits->limits()['features'] ?? []);
        if (($features['signatures'] ?? null) === false) {
            throw Errors::forbidden('Seu plano não inclui Assinatura digital.', 'FEATURE_DISABLED');
        }
    }

    public function replayCreate(string $key, mixed $payload): ?array
    {
        $this->assertFeature();
        $receipt = Db::tx(static fn () => RequestIntent::find($key, 'signature.create', $payload));

        return $receipt ? $this->get($receipt['ids'][0]) : null;
    }

    public function hasEnvelopeForDocument(string $documentId): bool
    {
        return SignatureEnvelopeDocument::query()->where('documentId', $documentId)->count() > 0;
    }

    public function create(array $input, ?string $key = null, mixed $requestPayload = null): array
    {
        $requestPayload ??= $input;
        $this->assertFeature();
        if (Js::truthy($key)) {
            $previous = $this->replayCreate($key, $requestPayload);
            if ($previous) {
                return $previous;
            }
        }
        $found = Document::query()->whereIn('id', $input['documentIds'])->whereNull('deletedAt')->where(ActivityUtils::visibleDocumentWhere(Ctx::member()))->get()->keyBy('id');
        $docs = array_map(static fn ($id) => $found->get($id), $input['documentIds']);
        if ($docs === [] || array_filter($docs, static fn ($d) => ! Js::truthy($d?->storageKey) || ! Js::truthy($d?->fileName)) !== []) {
            throw Errors::rule('SIGNATURE_DOCUMENT', 'Selecione um documento PDF ou DOCX.');
        }
        if (array_key_exists('matterId', $input)) {
            foreach ($docs as $d) {
                if ($d->matterId !== $input['matterId']) {
                    throw Errors::field('matterId', 'O envelope usa o vínculo do documento de origem.');
                }
            }
        }
        $tooLarge = static fn () => Errors::rule('SIGNATURE_TOO_LARGE', 'Os documentos do envelope excedem '.(S::MAX_TOTAL_BYTES / 1024 / 1024).' MB somados.');
        $items = [];
        $sourceBytes = 0;
        foreach ($docs as $document) {
            $this->rate->hit('signature:prepare:'.Ctx::tenantId(), 30, 600);
            $source = $this->storage->getBuffer($document->storageKey);
            $sourceBytes += strlen($source);
            if ($sourceBytes > S::MAX_TOTAL_BYTES) {
                throw $tooLarge();
            }
            $prepared = $this->engine->json('/v1/signatures/prepare', ['fileBase64' => base64_encode($source), 'name' => $document->fileName], 180);
            $items[] = ['document' => $document, 'source' => $source, 'pdf' => base64_decode($prepared['pdfBase64']), 'pages' => $prepared['pages']];
        }
        if (array_sum(array_map(static fn ($i) => count($i['pages']), $items)) > S::MAX_PAGES) {
            throw Errors::rule('SIGNATURE_INVALID', 'Os documentos do envelope têm mais de '.S::MAX_PAGES.' páginas somados.');
        }
        $preparedBytes = array_sum(array_map(static fn ($i) => strlen($i['pdf']), $items));
        if ($preparedBytes > S::MAX_TOTAL_BYTES) {
            throw $tooLarge();
        }
        $combined = count($items) > 1 ? $this->engine->binary('/v1/signatures/combine', ['filesBase64' => array_map(static fn ($i) => base64_encode($i['pdf']), $items)], 180) : null;
        $tenantId = Ctx::tenantId();
        $reserved = $sourceBytes + $preparedBytes + ($combined === null ? 0 : strlen($combined));
        $this->limits->reserveStorage($reserved);
        $stored = array_map(fn ($i) => $i + [
            'originalKey' => $this->storage->key($tenantId, 'signatures', $i['document']->fileName),
            'preparedKey' => $this->storage->key($tenantId, 'signatures', 'prepared.pdf'),
            'originalSha256' => Evidence::sha256($i['source']),
            'preparedSha256' => Evidence::sha256($i['pdf']),
            'publicCode' => self::publicCode(),
        ], $items);
        $combinedKey = $combined !== null ? $this->storage->key($tenantId, 'signatures', 'combined.pdf') : null;
        $presentedSha256 = $combined !== null ? Evidence::sha256($combined) : $stored[0]['preparedSha256'];
        $keys = [...array_merge(...array_map(static fn ($i) => [$i['originalKey'], $i['preparedKey']], $stored)), ...($combinedKey ? [$combinedKey] : [])];
        $first = $stored[0];
        $removeObjects = function () use ($keys) {
            foreach ($keys as $k) {
                try {
                    $this->storage->remove($k);
                } catch (Throwable) {
                    // Equivale ao Promise.allSettled do original.
                }
            }
        };
        try {
            foreach ($stored as $i) {
                $this->storage->put($i['originalKey'], $i['source'], $i['document']->mimeType ?? 'application/octet-stream');
                $this->storage->put($i['preparedKey'], $i['pdf'], 'application/pdf');
            }
            if ($combined !== null) {
                $this->storage->put($combinedKey, $combined, 'application/pdf');
            }
            $receipt = Db::tx(fn () => RequestIntent::accept($key, 'signature.create', $requestPayload, function () use ($tenantId, $input, $first, $stored, $combined, $combinedKey, $presentedSha256) {
                $e = SignatureEnvelope::query()->create([
                    'tenantId' => $tenantId,
                    'documentId' => $first['document']->id,
                    'createdById' => Ctx::userId(),
                    'title' => self::titleFromFileName($first['document']->fileName),
                    'message' => $input['message'],
                    'sequential' => $input['sequential'],
                    'expiresInDays' => $input['expiresInDays'],
                    'publicCode' => $first['publicCode'],
                    'pages' => array_merge(...array_map(static fn ($i) => $i['pages'], $stored)),
                ]);
                SignatureEnvelopeDocument::insertRows(array_map(static fn ($i, $position) => [
                    'tenantId' => $tenantId,
                    'envelopeId' => $e->id,
                    'position' => $position,
                    'documentId' => $i['document']->id,
                    'title' => self::titleFromFileName($i['document']->fileName),
                    'publicCode' => $i['publicCode'],
                    'pages' => count($i['pages']),
                ], $stored, array_keys($stored)));
                foreach ($input['signers'] as $position => $s) {
                    unset($s['id']);
                    SignatureSigner::query()->create([...$s, 'tenantId' => $tenantId, 'envelopeId' => $e->id, 'position' => $position, 'group' => $input['sequential'] ? $s['group'] : 1]);
                }
                $artifacts = [];
                foreach ($stored as $position => $i) {
                    $artifacts[] = ['tenantId' => $tenantId, 'envelopeId' => $e->id, 'kind' => 'ORIGINAL', 'position' => $position, 'storageKey' => $i['originalKey'], 'sha256' => $i['originalSha256'], 'sizeBytes' => strlen($i['source']), 'mimeType' => $i['document']->mimeType ?? 'application/octet-stream'];
                    $artifacts[] = ['tenantId' => $tenantId, 'envelopeId' => $e->id, 'kind' => 'PREPARED', 'position' => $position, 'storageKey' => $i['preparedKey'], 'sha256' => $i['preparedSha256'], 'sizeBytes' => strlen($i['pdf']), 'mimeType' => 'application/pdf'];
                }
                if ($combined !== null) {
                    $artifacts[] = ['tenantId' => $tenantId, 'envelopeId' => $e->id, 'kind' => 'COMBINED', 'position' => 0, 'storageKey' => $combinedKey, 'sha256' => $presentedSha256, 'sizeBytes' => strlen($combined), 'mimeType' => 'application/pdf'];
                }
                SignatureArtifact::insertRows($artifacts);
                $payload = ['originalSha256' => $first['originalSha256'], 'preparedSha256' => $first['preparedSha256']];
                if ($combined !== null) {
                    $payload['presentedSha256'] = $presentedSha256;
                    $payload['documents'] = array_map(static fn ($i) => ['originalSha256' => $i['originalSha256'], 'preparedSha256' => $i['preparedSha256'], 'pages' => count($i['pages'])], $stored);
                }
                Evidence::appendEvidence($e->id, 'CREATED', 'Envelope criado.', $payload, $this->meta());
                $this->audit->log(['action' => 'signature.create', 'entity' => 'SignatureEnvelope', 'entityId' => $e->id], 'pgsql');

                return [$e->id];
            }));
            if ($receipt['replayed']) {
                $removeObjects();
                $this->limits->addStorage(-$reserved);
            }

            return $this->get($receipt['ids'][0]);
        } catch (Throwable $e) {
            // Só remove os objetos se nenhum envelope confirmado os referencia.
            if (SignatureArtifact::query()->where('storageKey', $first['originalKey'])->count() === 0) {
                $removeObjects();
                $this->limits->addStorage(-$reserved);
            }
            throw $e;
        }
    }

    /** @return array{actor: ?string, ip: ?string, userAgent: ?string} */
    public function meta(?string $actor = null): array
    {
        $ctx = Ctx::get();

        return ['actor' => $actor ?? "office:{$ctx->userId}", 'ip' => $ctx->ip, 'userAgent' => $ctx->userAgent];
    }

    private function draft(SignatureEnvelope $e): void
    {
        if ($e->status !== 'DRAFT') {
            throw Errors::conflict('SIGNATURE_STATE', 'Somente rascunhos podem ser editados.');
        }
    }

    public function update(string $id, array $input): array
    {
        $this->find($id, true);
        $tenantId = Ctx::tenantId();
        Db::tx(function () use ($id, $input, $tenantId) {
            self::signatureLock($id);
            $e = SignatureEnvelope::query()->with('document:id,fileName')->findOrFail($id);
            $this->draft($e);
            $old = SignatureSigner::query()->where('envelopeId', $id)->pluck('id')->all();
            $kept = array_values(array_filter(array_map(static fn ($s) => $s['id'] ?? null, $input['signers']), Js::truthy(...)));
            if (count(array_unique($kept)) !== count($kept) || array_diff($kept, $old) !== []) {
                throw Errors::field('signers', 'Signatário inválido.');
            }
            SignatureSigner::query()->where('envelopeId', $id)->whereNotIn('id', $kept)->delete();
            foreach ($input['signers'] as $position => $s) {
                $signerId = $s['id'] ?? null;
                unset($s['id']);
                $values = [...$s, 'group' => $input['sequential'] ? $s['group'] : 1, 'position' => $position];
                if (Js::truthy($signerId)) {
                    SignatureSigner::query()->findOrFail($signerId)->update($values);
                } else {
                    SignatureSigner::query()->create([...$values, 'tenantId' => $tenantId, 'envelopeId' => $id]);
                }
            }
            SignatureEnvelope::query()->where('id', $id)->update([
                'title' => self::titleFromFileName($e->document->fileName),
                'message' => $input['message'],
                'sequential' => $input['sequential'],
                'expiresInDays' => $input['expiresInDays'],
                'fieldsVersion' => LaravelDB::raw('"fieldsVersion" + 1'),
            ]);
            Evidence::appendEvidence($id, 'UPDATED', 'Rascunho atualizado.', [], $this->meta());
        });

        return $this->get($id);
    }

    public function fields(string $id, array $input): array
    {
        $this->find($id, true);
        Db::tx(function () use ($id, $input) {
            self::signatureLock($id);
            $e = SignatureEnvelope::query()->with('signers')->findOrFail($id);
            $this->draft($e);
            if ($e->fieldsVersion !== $input['version']) {
                throw Errors::conflict('SIGNATURE_VERSION', 'O envelope foi alterado. Recarregue o editor.');
            }
            $signerIds = $e->signers->pluck('id')->all();
            foreach ($input['fields'] as $f) {
                $p = $e->pages[$f['page'] - 1] ?? null;
                if (! in_array($f['signerId'], $signerIds, true) || ! $p || $f['x'] + $f['w'] > $p['w'] + 0.1 || $f['y'] + $f['h'] > $p['h'] + 0.1) {
                    throw Errors::field('fields', 'Posicione todos os campos dentro das páginas e escolha um signatário válido.');
                }
            }
            SignatureField::query()->where('envelopeId', $id)->delete();
            if ($input['fields'] !== []) {
                SignatureField::insertRows(array_map(static fn ($f) => [...$f, 'tenantId' => Ctx::tenantId(), 'envelopeId' => $id], $input['fields']));
            }
            SignatureEnvelope::query()->where('id', $id)->update(['fieldsVersion' => LaravelDB::raw('"fieldsVersion" + 1')]);
            Evidence::appendEvidence($id, 'FIELDS_UPDATED', 'Campos do documento atualizados.', ['count' => count($input['fields'])], $this->meta());
        });

        return $this->get($id);
    }

    public function send(string $id): array
    {
        $this->assertFeature();
        $this->find($id, true);
        $l = $this->limits->limits();
        Db::tx(function () use ($id, $l) {
            self::signatureLock($id);
            $e = SignatureEnvelope::query()->with([...self::envelopeInclude(), 'document:id,fileName'])->findOrFail($id);
            $this->draft($e);
            if ($e->signers->isEmpty()) {
                throw Errors::rule('SIGNATURE_SIGNERS', 'Adicione pelo menos um signatário.');
            }
            Db::app()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [Ctx::tenantId().':signature-quota']);
            $month = Carbon::parse(Carbon::now('America/Sao_Paulo')->format('Y-m').'-01T00:00:00-03:00')->utc();
            $used = SignatureEnvelope::query()->where('tenantId', Ctx::tenantId())->where('quotaConsumedAt', '>=', Evidence::dbTime($month))->count();
            if ($l['maxSignatureSends'] >= 0 && $used >= $l['maxSignatureSends']) {
                throw Errors::planLimit(S::sendsLimitMessage($l['maxSignatureSends']));
            }
            $now = Evidence::nowMs();
            $expiresAt = $now->copy()->addDays($e->expiresInDays);
            $activeGroup = $e->signers->min('group');
            foreach ($e->signers as $s) {
                $token = Crypto::token();
                $active = ! $e->sequential || $s->group === $activeGroup;
                $s->update([
                    'tokenHash' => Crypto::sha256($token),
                    'tokenEnc' => Crypto::encrypt($token),
                    'tokenExpiresAt' => $expiresAt,
                    'status' => $active ? 'INVITED' : 'WAITING_TURN',
                    'invitedAt' => $active ? $now : null,
                ]);
            }
            $e->update([
                'title' => self::titleFromFileName($e->document->fileName),
                'status' => 'IN_PROGRESS', 'activeGroup' => $activeGroup, 'sentAt' => $now, 'expiresAt' => $expiresAt, 'quotaConsumedAt' => $now,
            ]);
            Evidence::appendEvidence($id, 'SENT', 'Envelope enviado para assinatura.', ['expiresAt' => Evidence::iso($expiresAt), 'fieldsVersion' => $e->fieldsVersion], $this->meta());
            $this->audit->log(['action' => 'signature.send', 'entity' => 'SignatureEnvelope', 'entityId' => $id], 'pgsql');
        });
        $this->queueInvites($id);

        return $this->get($id);
    }

    public function queueInvites(string $envelopeId): void
    {
        $rows = SignatureSigner::query()->where(['envelopeId' => $envelopeId, 'status' => 'INVITED', 'delivery' => 'EMAIL'])->whereNull('lastInviteAt')->get(['id']);
        foreach ($rows as $s) {
            try {
                $this->jobs->enqueue('signature.invite', ['tenantId' => Ctx::tenantId(), 'signerId' => $s->id]);
            } catch (Throwable $e) {
                Log::warning('Falha ao enfileirar convite: '.$e->getMessage());
            }
        }
    }

    public function inviteJob(array $data): void
    {
        Ctx::runAsTenant($data['tenantId'], fn () => $this->invite($data['signerId']));
    }

    /**
     * O convite automático pode rodar mais de uma vez: a chave por token garante um e-mail só.
     * `manual` é o reenvio pedido pelo escritório, sempre entregue.
     */
    public function invite(string $signerId, bool $manual = false): void
    {
        $s = SignatureSigner::query()->where('id', $signerId)->with('envelope')->first();
        if (! Js::truthy($s?->email) || ! Js::truthy($s->tokenEnc) || ! in_array($s->status, ['INVITED', 'VIEWED'], true)
            || $s->envelope->status !== 'IN_PROGRESS' || ! $s->tokenExpiresAt || $s->tokenExpiresAt->lte(Evidence::nowMs())) {
            return;
        }
        $url = self::baseUrl().'/assinar/'.Crypto::decrypt($s->tokenEnc);
        $office = Tenant::query()->where('id', $s->tenantId)->first(['name']);
        $esc = MailTemplates::escapeHtml(...);
        $until = $s->tokenExpiresAt->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y, H:i:s');
        $message = [
            'tenantId' => Ctx::tenantId(),
            'to' => $s->email,
            'subject' => 'Documento disponível para assinatura — Orvya',
            'template' => 'signature.invite',
            'html' => MailTemplates::mailTemplate(
                'signature.invite', 'Documento para assinatura',
                '<p>Olá, '.$esc($s->name).'.</p><p>O escritório <strong>'.$esc($office->name ?? 'responsável').'</strong> disponibilizou um documento para sua análise e assinatura no Orvya.</p><p>Leia o conteúdo e as instruções na página de assinatura antes de confirmar. Se tiver dúvidas ou não reconhecer o pedido, entre em contato com o escritório.</p><p>Este convite está disponível até <strong>'.$esc($until).' (horário de Brasília)</strong>.</p>',
                ['label' => 'Ler e assinar', 'url' => $url],
            ),
        ];
        if ($manual) {
            $this->mail->send($message);
        } else {
            $this->mail->enqueuePersisted($this->mail->persist($message, 'admin', "signature.invite:{$s->id}:{$s->tokenHash}"));
        }
        $s->update(['lastInviteAt' => Evidence::nowMs()]);
    }

    /** @return array{e: SignatureEnvelope, s: SignatureSigner} */
    private function signerAwaiting(string $id, string $signerId): array
    {
        $e = $this->find($id, true);
        $s = $e->signers->firstWhere('id', $signerId);
        if (! Js::truthy($s?->tokenEnc) || ! in_array($s->status, ['INVITED', 'VIEWED'], true) || $e->status !== 'IN_PROGRESS' || ! $e->expiresAt || $e->expiresAt->lte(Evidence::nowMs())) {
            throw Errors::rule('SIGNATURE_LINK', 'O link deste signatário ainda não está disponível ou expirou.');
        }

        return ['e' => $e, 's' => $s];
    }

    public function resend(string $id, string $signerId): array
    {
        $this->signerAwaiting($id, $signerId);
        $this->rate->hit("signature:link:{$id}:{$signerId}", 5, 600);
        $this->invite($signerId, true);
        $this->audit->log(['action' => 'signature.resend', 'entity' => 'SignatureEnvelope', 'entityId' => $id, 'after' => ['signerId' => $signerId]]);

        return ['ok' => true];
    }

    /** O link é capacidade de assinar: sai só por POST, fora do modo somente leitura, e cada revelação entra na cadeia. */
    public function link(string $id, string $signerId): array
    {
        if (Ctx::get()->impersonationMode === 'READ_ONLY') {
            throw new AppError(403, 'IMPERSONATION_READ_ONLY', 'Modo somente leitura: alterações estão bloqueadas.');
        }
        ['e' => $e, 's' => $s] = $this->signerAwaiting($id, $signerId);
        if ($s->delivery !== 'LINK') {
            throw Errors::rule('SIGNATURE_LINK_EMAIL', 'Este signatário recebe o convite por e-mail. Use o reenvio do convite.');
        }
        $this->rate->hit("signature:link:{$id}:{$signerId}", 60, 600);
        Db::tx(function () use ($id, $signerId, $s) {
            self::signatureLock($id);
            $current = SignatureEnvelope::query()->findOrFail($id);
            if ($current->status !== 'IN_PROGRESS') {
                throw Errors::rule('SIGNATURE_LINK', 'O link deste signatário ainda não está disponível ou expirou.');
            }
            Evidence::appendEvidence($id, 'LINK_REVEALED', "Link de assinatura de {$s->name} obtido pelo escritório.", ['signerId' => $signerId], $this->meta());
            $this->audit->log(['action' => 'signature.link', 'entity' => 'SignatureEnvelope', 'entityId' => $id, 'after' => ['signerId' => $signerId]], 'pgsql');
        });
        $office = Tenant::query()->where('id', Ctx::tenantId())->first(['name']);
        $link = self::baseUrl().'/assinar/'.Crypto::decrypt($s->tokenEnc);

        return ['link' => $link, 'shareText' => S::shareText(['signerName' => $s->name, 'officeName' => $office->name ?? 'Escritório', 'title' => $e->title, 'link' => $link])];
    }

    public function cancel(string $id, string $reason): array
    {
        $this->find($id, true);
        Db::tx(function () use ($id, $reason) {
            self::signatureLock($id);
            $e = SignatureEnvelope::query()->findOrFail($id);
            if (! in_array($e->status, ['DRAFT', 'IN_PROGRESS'], true)) {
                throw Errors::conflict('SIGNATURE_STATE', 'Este envelope não pode ser cancelado.');
            }
            $e->update(['status' => 'CANCELED', 'cancelReason' => $reason, 'canceledAt' => Evidence::nowMs()]);
            Evidence::appendEvidence($id, 'CANCELED', 'Envelope cancelado pelo escritório.', ['reason' => $reason], $this->meta());
            $this->audit->log(['action' => 'signature.cancel', 'entity' => 'SignatureEnvelope', 'entityId' => $id, 'reason' => $reason], 'pgsql');
        });

        return $this->get($id);
    }

    public function remove(string $id): array
    {
        $this->find($id, true);
        $removed = Db::tx(function () use ($id) {
            self::signatureLock($id);
            $e = SignatureEnvelope::query()->with('artifacts')->findOrFail($id);
            if ($e->status === 'IN_PROGRESS') {
                throw Errors::rule('SIGNATURE_STATE', 'Cancele o envelope antes de excluí-lo.');
            }
            // Rascunho: apaga o envelope e deixa o cascade levar as evidências; o gatilho
            // signature_evidence_immutable recusa apagar evidência enquanto o envelope existir.
            $isDraft = $e->status === 'DRAFT';
            $artifacts = $isDraft ? $e->artifacts->all() : [];
            if ($isDraft) {
                SignatureEnvelope::query()->where('id', $id)->delete();
            } else {
                $e->update(['deletedAt' => Evidence::nowMs()]);
            }
            $this->audit->log(['action' => 'signature.delete', 'entity' => 'SignatureEnvelope', 'entityId' => $id], 'pgsql');

            return $artifacts;
        });
        foreach ($removed as $a) {
            $this->storage->remove($a->storageKey);
        }
        if ($removed !== []) {
            $this->limits->addStorage(-array_sum(array_map(static fn ($a) => $a->sizeBytes, $removed)));
        }

        return ['ok' => true];
    }

    /** @return array{bytes: string, name: string, mime: string} */
    public function file(string $id, string $kind, int $position = 0): array
    {
        // O relatório traz IP, localização e fotos de documento de todos os signatários.
        $e = $this->find($id, $kind === 'REPORT');
        $a = $kind === 'PRESENTED' ? self::presentedArtifact($e) : self::artifactOf($e, $kind, $position);
        if (! $a) {
            throw Errors::notFound('Arquivo ainda não disponível.');
        }
        $this->audit->log(['action' => 'signature.download', 'entity' => 'SignatureEnvelope', 'entityId' => $id, 'after' => ['kind' => $kind, 'position' => $position]]);
        $document = $e->documents->firstWhere('position', $position) ?? $e->documents->values()->get($position);
        $title = in_array($kind, ['ORIGINAL', 'PREPARED', 'FINAL'], true) ? ($document->title ?? $e->title) : $e->title;

        return [
            'bytes' => $this->storage->getBuffer($a->storageKey),
            'name' => $title.'-'.strtolower($kind).'.'.($kind === 'ORIGINAL' && $a->mimeType !== 'application/pdf' ? 'docx' : 'pdf'),
            'mime' => $a->mimeType,
        ];
    }
}
