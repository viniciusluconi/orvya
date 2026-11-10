<?php

namespace App\Modules\Signatures;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Core\Services\GoogleMapsService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Models\Document;
use App\Models\SignatureArtifact;
use App\Models\SignatureEnvelope;
use App\Models\SignatureEnvelopeDocument;
use App\Models\SignatureSigner;
use App\Models\User;
use App\Modules\Alerts\AlertsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as LaravelDB;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/** Selo PAdES, avisos finais e manutenção (seal.service.ts). */
class SignatureSealService
{
    public function __construct(
        private SignaturesService $signatures,
        private AuditService $audit,
        private AlertsService $alerts,
        private MailService $mail,
        private GoogleMapsService $maps,
        private EngineClient $engine,
        private Pades $pades,
    ) {}

    public function sealJob(array $data): void
    {
        Ctx::runAsTenant($data['tenantId'], fn () => $this->seal($data['envelopeId']));
    }

    public function retry(string $id): array
    {
        $this->signatures->find($id, true);
        Db::tx(function () use ($id) {
            SignaturesService::signatureLock($id);
            $e = SignatureEnvelope::query()->findOrFail($id);
            if ($e->status !== 'COMPLETED' || $e->sealStatus !== 'FAILED') {
                throw Errors::conflict('SIGNATURE_STATE', 'O selo deste envelope não pode ser reprocessado agora.');
            }
            $e->update(['sealStatus' => 'PENDING', 'attempts' => 0, 'nextAttemptAt' => Evidence::nowMs(), 'lastError' => null]);
            $this->audit->log(['action' => 'signature.retry', 'entity' => 'SignatureEnvelope', 'entityId' => $id], 'pgsql');
        });
        $this->signatures->jobs->enqueue('signature.seal', ['tenantId' => Ctx::tenantId(), 'envelopeId' => $id]);

        return ['ok' => true];
    }

    public function maintenance(): array
    {
        $failed = 0;
        // Cada linha isolada: um envelope com erro não derruba o ciclo dos demais escritórios.
        $attempt = static function (string $step, $row, callable $run) use (&$failed) {
            try {
                Ctx::runAsTenant($row->tenantId, $run);
            } catch (Throwable $e) {
                $failed++;
                Log::error("signature.maintenance {$step} {$row->id}: {$e->getMessage()}");
            }
        };
        $now = static fn () => Evidence::dbTime(Evidence::nowMs());
        // A varredura global só lê ids; todo o acesso e as mutações rodam com RLS do escritório.
        foreach (SignatureEnvelope::admin()->where('status', 'IN_PROGRESS')->where('expiresAt', '<=', $now())->limit(100)->get(['id', 'tenantId']) as $row) {
            $attempt('expiração', $row, fn () => Db::tx(function () use ($row) {
                SignaturesService::signatureLock($row->id);
                $e = SignatureEnvelope::query()->findOrFail($row->id);
                if ($e->status !== 'IN_PROGRESS' || ! $e->expiresAt || $e->expiresAt->gt(Evidence::nowMs())) {
                    return;
                }
                $e->update(['status' => 'EXPIRED']);
                Evidence::appendEvidence($row->id, 'EXPIRED', 'Prazo para assinatura encerrado.', [], ['actor' => 'system']);
                $this->audit->log(['action' => 'signature.expire', 'entity' => 'SignatureEnvelope', 'entityId' => $row->id, 'tenantId' => $row->tenantId], 'pgsql');
            }));
        }
        foreach (SignatureEnvelope::admin()->where(['status' => 'COMPLETED', 'sealStatus' => 'PENDING'])->where('nextAttemptAt', '<=', $now())->limit(20)->get(['id', 'tenantId']) as $row) {
            $attempt('selo', $row, fn () => $this->seal($row->id));
        }
        foreach (SignatureEnvelope::admin()->where('sealStatus', 'READY')->where('finalNoticeDueAt', '<=', $now())->orderBy('finalNoticeDueAt')->limit(20)->get(['id', 'tenantId']) as $row) {
            $attempt('avisos finais', $row, fn () => $this->deliverFinal($row->id));
        }
        $invites = SignatureSigner::admin()->where(['status' => 'INVITED', 'delivery' => 'EMAIL'])->whereNull('lastInviteAt')
            ->whereHas('envelope', static fn ($q) => $q->where('status', 'IN_PROGRESS')->where('expiresAt', '>', Evidence::dbTime(Evidence::nowMs())))
            ->limit(100)->get(['id', 'tenantId']);
        foreach ($invites as $row) {
            $attempt('convite', $row, fn () => $this->signatures->invite($row->id));
        }
        if ($failed > 0) {
            Log::error("signature.maintenance: {$failed} falha(s) neste ciclo.");
        }

        return ['failed' => $failed];
    }

    /**
     * Avisos do selo concluído: alerta, e-mails e baixa do marcador na mesma transação administrativa.
     * `finalNoticeDueAt` sobrevive a uma queda depois do commit READY e a manutenção o retoma.
     */
    public function deliverFinal(string $id): void
    {
        $afterCommit = [];
        try {
            Db::adminTx(function () use ($id, &$afterCommit) {
                SignaturesService::signatureLock($id, 'admin');
                $e = SignatureEnvelope::admin()->with(['signers', 'documents'])->find($id);
                if (! $e?->finalNoticeDueAt || $e->sealStatus !== 'READY') {
                    return;
                }
                if (Js::truthy($e->createdById)) {
                    $this->alerts->notifyInTransaction($e->createdById, [
                        'category' => 'OTHER',
                        'title' => 'Envelope concluído',
                        'body' => $e->documents->count() > 1 ? "Os PDFs assinados de “{$e->title}” estão disponíveis." : "O PDF assinado de “{$e->title}” está disponível.",
                        'link' => "/app/assinaturas/{$id}",
                        'prefKey' => 'signatures',
                        'email' => true,
                        'tenantId' => $e->tenantId,
                    ], 'admin', $afterCommit);
                }
                foreach ($e->signers as $signer) {
                    if (! Js::truthy($signer->email) || ! Js::truthy($signer->tokenEnc)) {
                        continue;
                    }
                    $out = $this->mail->persist([
                        'tenantId' => $e->tenantId,
                        'to' => $signer->email,
                        'subject' => 'Seu documento foi assinado — Orvya',
                        'template' => 'signature.completed',
                        'html' => MailTemplates::mailTemplate(
                            'signature.completed', 'Documento assinado',
                            '<p>Olá, '.MailTemplates::escapeHtml($signer->name).'.</p><p>Todos os participantes concluíram a assinatura do documento. Sua via final está disponível pelo link pessoal abaixo por <strong>30 dias após a conclusão</strong>.</p><p>Baixe e guarde sua via em um local protegido. Para dúvidas sobre o conteúdo ou sobre o prazo de acesso, fale com o escritório responsável.</p>',
                            ['label' => 'Baixar documento assinado', 'url' => SignaturesService::baseUrl().'/assinar/'.Crypto::decrypt($signer->tokenEnc)],
                        ),
                    ], 'admin', "signature.completed:{$id}:{$signer->id}");
                    $afterCommit[] = fn () => $this->mail->enqueuePersisted($out);
                }
                $e->update(['finalNoticeDueAt' => null]);
            });
        } catch (Throwable $err) {
            // Adia só este envelope, para uma falha repetida não ocupar a vez dos demais na varredura.
            try {
                SignatureEnvelope::admin()->findOrFail($id)->update(['finalNoticeDueAt' => Evidence::nowMs()->addMinutes(15)]);
            } catch (Throwable) {
            }
            throw $err;
        }
        // Falha aqui não perde nada: a varredura de e-mails retoma o que ficou no banco.
        foreach ($afterCommit as $enqueue) {
            try {
                $enqueue();
            } catch (Throwable $err) {
                Log::warning("Aviso do selo {$id} na fila durável: {$err->getMessage()}");
            }
        }
    }

    private static function b64(?string $bytes): ?string
    {
        return $bytes === null ? null : base64_encode($bytes);
    }

    public function seal(string $id): void
    {
        $storage = $this->signatures->storage;
        // Lease persistido: recupera queda do worker sem segurar transação durante o DSS.
        $claim = Db::tx(function () use ($id) {
            SignaturesService::signatureLock($id);
            $e = SignatureEnvelope::query()->find($id);
            if (! $e || $e->status !== 'COMPLETED' || $e->sealStatus !== 'PENDING' || ($e->nextAttemptAt && $e->nextAttemptAt->gt(Evidence::nowMs()))) {
                return null;
            }
            SignatureEnvelope::query()->where('id', $id)->update(['attempts' => LaravelDB::raw('"attempts" + 1'), 'nextAttemptAt' => Evidence::dbTime(Evidence::nowMs()->addMinutes(15))]);

            return SignatureEnvelope::query()->findOrFail($id)->attempts;
        });
        if ($claim === null) {
            return;
        }
        $keys = [];
        try {
            $e = SignatureEnvelope::query()->with([
                'artifacts', 'fields', 'tenant:id,name',
                'documents' => static fn ($q) => $q->orderBy('position')->with('document'),
                'signers' => static fn ($q) => $q->orderBy('position')->with('idPhotos'),
                'evidences' => static fn ($q) => $q->orderBy('seq'),
            ])->findOrFail($id);
            $artifact = static fn (string $kind, int $position) => $e->artifacts->first(static fn ($a) => $a->kind === $kind && $a->position === $position);
            $documents = $e->documents->map(static fn ($d) => ['row' => $d, 'original' => $artifact('ORIGINAL', $d->position), 'prepared' => $artifact('PREPARED', $d->position)])->values()->all();
            $missing = array_filter($documents, static fn ($d) => ! $d['original'] || ! $d['prepared']);
            if ($documents === [] || $missing !== [] || ! $e->completedAt || Evidence::verifyChain($id, $e->evidences) !== null) {
                throw new RuntimeException('A trilha de evidências não confere.');
            }
            $files = array_map(static fn ($d) => $storage->getBuffer($d['prepared']->storageKey), $documents);
            foreach ($documents as $i => $d) {
                if (Evidence::sha256($files[$i]) !== $d['prepared']->sha256) {
                    throw new RuntimeException('O PDF preparado não confere com o hash registrado.');
                }
            }
            $health = $this->pades->health();
            if (($health['certificateReady'] ?? null) === false) {
                throw new RuntimeException('Instale o certificado do selo em Integrações da plataforma.');
            }
            if (Carbon::parse($health['certificateNotAfter'])->lte(Evidence::nowMs())) {
                throw new RuntimeException('O certificado do selo expirou.');
            }
            $level = Js::truthy($health['tsa'] ?? false) ? 'B-LT' : 'B-B';
            $sealInfo = [
                'level' => $level,
                'holder' => Pades::subjectName($health['certificateSubject']),
                'icpBrasil' => Pades::isIcpBrasilSubject($health['certificateSubject']),
                'isTest' => $health['certificateIsTest'],
                'tsa' => $health['tsa'],
            ];
            $signers = [];
            foreach ($e->signers as $s) {
                // Endereço e minimapa da localização autorizada; sem a chave, só as coordenadas.
                $geo = null;
                if ($s->signedLocationStatus === 'GRANTED' && $s->signedLatitude !== null && $s->signedLongitude !== null) {
                    $enriched = $this->maps->enrich(['lat' => $s->signedLatitude, 'lng' => $s->signedLongitude]);
                    if ($enriched !== []) {
                        $geo = ['address' => $enriched['address'] ?? null, 'map' => self::b64($enriched['map'] ?? null)];
                    }
                }
                $photos = [];
                foreach ($s->idPhotos as $photo) {
                    $image = $storage->getBuffer($photo->storageKey);
                    if (Evidence::sha256($image) !== $photo->sha256) {
                        throw new RuntimeException('A foto do documento não confere com o hash registrado.');
                    }
                    $photos[] = ['side' => $photo->side, 'sha256' => $photo->sha256, 'uploadedAt' => Evidence::iso($photo->uploadedAt), 'image' => base64_encode($image)];
                }
                $signers[] = [
                    'id' => $s->id,
                    'name' => $s->name, 'email' => $s->email, 'cpf' => $s->cpf, 'birthDate' => Evidence::iso($s->birthDate),
                    'status' => $s->status, 'delivery' => $s->delivery, 'group' => $s->group,
                    'viewedAt' => Evidence::iso($s->viewedAt), 'signedAt' => Evidence::iso($s->signedAt), 'refusedAt' => Evidence::iso($s->refusedAt),
                    'refusalReason' => $s->refusalReason, 'signedIp' => $s->signedIp, 'signedUserAgent' => $s->signedUserAgent,
                    'consentSha256' => $s->consentSha256, 'consentVersion' => $s->consentVersion,
                    'signedLocationStatus' => $s->signedLocationStatus, 'signedLatitude' => $s->signedLatitude,
                    'signedLongitude' => $s->signedLongitude, 'signedLocationAccuracy' => $s->signedLocationAccuracy,
                    'codeVerifiedAt' => Evidence::iso($s->codeVerifiedAt),
                    'signatureImage' => self::b64($s->signatureImage), 'signatureImageSha256' => $s->signatureImageSha256,
                    'initialsImage' => self::b64($s->initialsImage), 'initialsImageSha256' => $s->initialsImageSha256,
                    'requireIdPhotos' => $s->requireIdPhotos,
                    'idPhotos' => $photos,
                    'geo' => $geo,
                ];
            }
            $operatorIds = $e->evidences->map(static fn ($ev) => is_string($ev->actor) && str_starts_with($ev->actor, 'office:') ? substr($ev->actor, 7) : null)->filter()->unique()->values()->all();
            $operators = User::admin()->whereIn('id', $operatorIds)->get(['id', 'email'])->pluck('email', 'id')->all();
            $authPoints = [];
            foreach ($signers as $s) {
                $authPoints[$s['id']] = $this->engine->json('/v1/signatures/auth-points', ['signer' => [
                    'delivery' => $s['delivery'], 'codeVerifiedAt' => $s['codeVerifiedAt'], 'birthDate' => $s['birthDate'], 'cpf' => $s['cpf'],
                    'idPhotos' => array_map(static fn ($p) => ['side' => $p['side']], $s['idPhotos']),
                    'signatureImageSha256' => $s['signatureImageSha256'], 'signedLocationStatus' => $s['signedLocationStatus'],
                ]])['points'];
            }
            $evidences = $e->evidences->map(static fn ($ev) => ['type' => $ev->type, 'text' => $ev->text, 'actor' => $ev->actor, 'ip' => $ev->ip, 'payload' => $ev->payload, 'occurredAt' => Evidence::iso($ev->occurredAt)])->values()->all();
            $signerRefs = array_map(static fn ($s) => ['id' => $s['id'], 'name' => $s['name'], 'email' => $s['email']], $signers);
            $summary = array_map(static fn ($d) => ['title' => $d['row']->title, 'publicCode' => $d['row']->publicCode, 'originalSha256' => $d['original']->sha256, 'preparedSha256' => $d['prepared']->sha256], $documents);
            $signerIndex = array_flip(array_column($signers, 'id'));
            $fields = $e->fields->map(static fn ($f) => [
                'signerIndex' => $signerIndex[$f->signerId], 'type' => $f->type, 'page' => $f->page,
                'x' => $f->x, 'y' => $f->y, 'w' => $f->w, 'h' => $f->h, 'value' => $f->value,
            ])->values()->all();
            $combined = $artifact('COMBINED', 0);
            $base = function (array $document) use ($e, $id, $evidences, $signerRefs, $operators, $authPoints, $signers, $summary, $sealInfo, $combined) {
                $events = $this->engine->json('/v1/signatures/evidence/log', [
                    'evidences' => $evidences, 'publicCode' => $document['row']->publicCode, 'originalSha256' => $document['original']->sha256,
                    'signers' => $signerRefs, 'operators' => $operators === [] ? new \stdClass : $operators, 'authPoints' => $authPoints === [] ? new \stdClass : $authPoints,
                ])['events'];

                return [
                    'envelopeId' => $id,
                    'title' => $document['row']->title,
                    'publicCode' => $document['row']->publicCode,
                    'officeName' => $e->tenant->name,
                    'createdAt' => Evidence::iso($e->createdAt),
                    'sentAt' => Evidence::iso($e->sentAt),
                    'completedAt' => Evidence::iso($e->completedAt),
                    'originalSha256' => $document['original']->sha256,
                    'preparedSha256' => $document['prepared']->sha256,
                    'presentedSha256' => $combined?->sha256,
                    'documents' => $summary,
                    'sequential' => $e->sequential,
                    'signers' => $signers,
                    'fields' => [],
                    'chainIntact' => true,
                    'verifyUrl' => SignaturesService::baseUrl().'/verificar?code='.$document['row']->publicCode,
                    'seal' => $sealInfo,
                    'events' => $events,
                ];
            };
            $maxBytes = 40 * 1024 * 1024;
            $tooLarge = 'O PDF final excede 40 MB. Prepare um novo envelope com fotos menores.';
            // Os campos usam a numeração das páginas lidas pelo signatário; cada via conta as suas.
            $offset = 0;
            $composed = [];
            foreach ($documents as $i => $document) {
                $first = $offset;
                $offset += $document['row']->pages;
                $input = $base($document);
                $input['fields'] = array_values(array_map(static fn ($f) => ['page' => $f['page'] - $first] + $f, array_filter($fields, static fn ($f) => $f['page'] > $first && $f['page'] <= $offset)));
                $pdf = $this->engine->binary('/v1/signatures/compose', ['preparedBase64' => base64_encode($files[$i]), 'input' => $input, 'maxBytes' => $maxBytes], 180);
                if (strlen($pdf) > $maxBytes) {
                    throw new RuntimeException($tooLarge);
                }
                $composed[] = $pdf;
            }
            $reportPdf = $this->engine->binary('/v1/signatures/report', ['input' => $base($documents[0])], 180);
            if (strlen($reportPdf) > $maxBytes) {
                throw new RuntimeException($tooLarge);
            }
            $finals = [];
            foreach ($composed as $i => $pdf) {
                $finals[] = $this->pades->sign($pdf, $level, $i ? "{$id}-{$claim}-final-{$i}" : "{$id}-{$claim}-final");
            }
            $report = $this->pades->sign($reportPdf, $level, "{$id}-{$claim}-report");
            foreach ([...$finals, $report] as $sealed) {
                if ($sealed['level'] !== $level) {
                    throw new RuntimeException('O nível do selo diverge do solicitado. Confira o carimbo do tempo.');
                }
            }
            foreach ([...$finals, $report] as $sealed) {
                $v = $this->pades->validate($sealed['pdf']);
                $list = $v['signatures'] ?? [];
                $last = $list === [] ? null : $list[array_key_last($list)];
                if (($v['sha256'] ?? null) !== $sealed['sha256'] || ($v['indication'] ?? null) !== 'TOTAL_PASSED' || ! $last
                    || ($last['indication'] ?? null) !== 'TOTAL_PASSED' || (! ($last['coversWholeDocument'] ?? false) && ! in_array($sealed['level'], ['B-LT', 'B-LTA'], true))) {
                    throw new RuntimeException('Não foi possível validar a integridade do selo PAdES.');
                }
            }
            $sealedBytes = array_sum(array_map(static fn ($f) => strlen($f['pdf']), $finals)) + strlen($report['pdf']);
            $this->signatures->limits->assert('storageBytes', $sealedBytes);
            $finalKeys = array_map(static fn () => $storage->key($e->tenantId, 'signatures', 'signed.pdf'), $finals);
            $reportKey = $storage->key($e->tenantId, 'signatures', 'report.pdf');
            array_push($keys, ...$finalKeys, ...[$reportKey]);
            foreach ($finals as $i => $final) {
                $storage->put($finalKeys[$i], $final['pdf'], 'application/pdf');
            }
            $storage->put($reportKey, $report['pdf'], 'application/pdf');
            Db::tx(function () use ($id, $e, $claim, $finals, $finalKeys, $report, $reportKey, $documents, $sealInfo) {
                SignaturesService::signatureLock($id);
                $current = SignatureEnvelope::query()->findOrFail($id);
                if ($current->attempts !== $claim || $current->sealStatus !== 'PENDING') {
                    throw new RuntimeException('Outra execução assumiu o selo deste envelope.');
                }
                $rows = [];
                foreach ($finals as $position => $final) {
                    $rows[] = ['tenantId' => $e->tenantId, 'envelopeId' => $id, 'kind' => 'FINAL', 'position' => $position, 'storageKey' => $finalKeys[$position], 'sha256' => $final['sha256'], 'sizeBytes' => strlen($final['pdf']), 'mimeType' => 'application/pdf'];
                }
                $rows[] = ['tenantId' => $e->tenantId, 'envelopeId' => $id, 'kind' => 'REPORT', 'position' => 0, 'storageKey' => $reportKey, 'sha256' => $report['sha256'], 'sizeBytes' => strlen($report['pdf']), 'mimeType' => 'application/pdf'];
                SignatureArtifact::insertRows($rows);
                $signedDocumentId = null;
                foreach ($finals as $position => $final) {
                    $row = $documents[$position]['row'];
                    $source = $row->document;
                    $d = Document::query()->create([
                        'tenantId' => $e->tenantId,
                        'kind' => 'FILE',
                        'description' => "{$row->title} — Assinado",
                        'fileName' => "{$row->title}-assinado.pdf",
                        'storageKey' => $finalKeys[$position],
                        'mimeType' => 'application/pdf',
                        'sizeBytes' => strlen($final['pdf']),
                        'matterId' => $source->matterId,
                        'restrictedMatterId' => $source->restrictedMatterId,
                        'consultationId' => $source->consultationId,
                        'contactId' => $source->contactId,
                        'responsibleId' => $source->responsibleId,
                        'createdById' => $source->createdById,
                        'shareWithClient' => false,
                    ]);
                    SignatureEnvelopeDocument::query()->where('id', $row->id)->update(['signedDocumentId' => $d->id]);
                    $signedDocumentId ??= $d->id;
                }
                $current->update([
                    'sealStatus' => 'READY',
                    'sealInfo' => $sealInfo,
                    'signedDocumentId' => $signedDocumentId,
                    'lastError' => null,
                    'nextAttemptAt' => null,
                    // A folga deixa a entrega logo abaixo agir primeiro; a manutenção só cobre a falha dela.
                    'finalNoticeDueAt' => Evidence::nowMs()->addMinutes(5),
                ]);
                SignatureSigner::query()->where(['envelopeId' => $id, 'status' => 'SIGNED'])->update(['tokenExpiresAt' => Evidence::dbTime(Evidence::nowMs()->addDays(30))]);
                Evidence::appendEvidence($id, 'SEALED', 'PDF final e relatório selados e validados.', [
                    'finalSha256' => $finals[0]['sha256'],
                    'reportSha256' => $report['sha256'],
                    ...(count($finals) > 1 ? ['finals' => array_map(static fn ($f) => $f['sha256'], $finals)] : []),
                    ...$sealInfo,
                ], ['actor' => 'system']);
                $this->audit->log(['action' => 'signature.seal', 'entity' => 'SignatureEnvelope', 'entityId' => $id, 'tenantId' => $e->tenantId, 'after' => ['finalSha256' => $finals[0]['sha256'], 'isTest' => $sealInfo['isTest']]], 'pgsql');
            });
            $keys = [];
            $this->signatures->limits->addStorage($sealedBytes);
            try {
                $this->deliverFinal($id);
            } catch (Throwable $err) {
                Log::warning("Avisos do selo {$id}: {$err->getMessage()}");
            }
        } catch (Throwable $err) {
            foreach ($keys as $key) {
                try {
                    $storage->remove($key);
                } catch (Throwable) {
                }
            }
            $message = mb_substr($err->getMessage(), 0, 500);
            Db::tx(function () use ($id, $claim, $message) {
                SignaturesService::signatureLock($id);
                $e = SignatureEnvelope::query()->findOrFail($id);
                if ($e->sealStatus === 'READY' || $e->attempts !== $claim) {
                    return;
                }
                $e->update([
                    'sealStatus' => $claim >= 8 ? 'FAILED' : 'PENDING',
                    'lastError' => $message,
                    'nextAttemptAt' => Evidence::nowMs()->addMilliseconds(min(3600000, 30000 * 2 ** $claim)),
                ]);
                Evidence::appendEvidence($id, 'SEAL_FAILED', 'Não foi possível gerar o selo. Nova tentativa agendada.', ['attempt' => $claim, 'message' => $message], ['actor' => 'system']);
                $this->audit->log(['action' => 'signature.seal.failed', 'entity' => 'SignatureEnvelope', 'entityId' => $id, 'after' => ['attempt' => $claim], 'tenantId' => Ctx::tenantId()], 'pgsql');
            });
            Log::warning("Selo {$id}: {$message}");
        }
    }
}
