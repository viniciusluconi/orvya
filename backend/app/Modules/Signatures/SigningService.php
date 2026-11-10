<?php

namespace App\Modules\Signatures;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\RateLimitService;
use App\Core\Shared\Signatures as S;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Models\SignatureArtifact;
use App\Models\SignatureEnvelope;
use App\Models\SignatureEnvelopeDocument;
use App\Models\SignatureEvidence;
use App\Models\SignatureIdPhoto;
use App\Models\SignatureSigner;
use App\Models\Tenant;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as LaravelDB;
use Throwable;

/** Página pública do signatário e verificação pública (signing.service.ts). */
class SigningService
{
    public function __construct(
        private SignaturesService $signatures,
        private RateLimitService $rate,
        private MailService $mail,
        private AuditService $audit,
        private EngineClient $engine,
    ) {}

    private static function consentHash(): string
    {
        return Evidence::sha256(S::CONSENT_VERSION."\n".S::CONSENT_TEXT);
    }

    /** A consulta privilegiada só traduz o token opaco em escritório; o resto do trabalho usa RLS. */
    private function resolve(string $token, callable $work, bool $write = false): mixed
    {
        if (! preg_match(S::TOKEN_RE, $token)) {
            throw Errors::notFound('Link de assinatura inválido.');
        }
        $this->rate->hit('signature:public:ip:'.(Ctx::get()->ip ?? 'unknown'), $write ? 120 : 1200, 600);
        $hash = Evidence::sha256($token);
        if ($write) {
            $this->rate->hit("signature:public:{$hash}", 60, 600);
        }
        $row = SignatureSigner::admin()->where('tokenHash', $hash)->first(['tenantId']);
        if (! $row) {
            throw Errors::notFound('Link de assinatura inválido.');
        }

        return Ctx::runAsTenant($row->tenantId, $work, ['userId' => null, 'member' => null]);
    }

    private function locked(string $token, callable $work, bool $active = true): mixed
    {
        return Db::tx(function () use ($token, $work, $active) {
            $hash = Evidence::sha256($token);
            $found = SignatureSigner::query()->where('tokenHash', $hash)->first(['envelopeId']);
            if (! $found) {
                throw Errors::notFound();
            }
            SignaturesService::signatureLock($found->envelopeId);
            $s = SignatureSigner::query()->where('tokenHash', $hash)->firstOrFail();
            $e = SignatureEnvelope::query()->with(SignaturesService::envelopeInclude())->findOrFail($s->envelopeId);
            $s->setRelation('envelope', $e);
            $now = Evidence::nowMs();
            if (! $s->tokenExpiresAt || $s->tokenExpiresAt->lte($now)) {
                throw Errors::rule('SIGNATURE_EXPIRED', 'Este link de assinatura expirou.');
            }
            if ($active) {
                $tenant = Tenant::query()->where('id', Ctx::tenantId())->first(['status']);
                if (! $tenant || in_array($tenant->status, ['SUSPENDED', 'CANCELED'], true)) {
                    throw Errors::rule('SIGNATURE_UNAVAILABLE', 'Este envelope está indisponível.');
                }
                if ($e->expiresAt && $e->expiresAt->lte($now)) {
                    throw Errors::rule('SIGNATURE_EXPIRED', 'O prazo para assinar este envelope terminou.');
                }
                if ($e->status !== 'IN_PROGRESS' || $s->status === 'SIGNED' || $s->status === 'REFUSED') {
                    throw Errors::conflict('SIGNATURE_STATE', 'Este envelope não está disponível para assinatura.');
                }
                if ($s->status === 'WAITING_TURN') {
                    throw Errors::rule('SIGNATURE_WAITING', 'Aguarde a assinatura dos participantes anteriores.');
                }
                if ($e->sequential && $s->group !== $e->activeGroup) {
                    throw Errors::rule('SIGNATURE_WAITING', 'Aguarde a sua vez.');
                }
            }

            return $work($s);
        });
    }

    private function meta(SignatureSigner $s): array
    {
        return $this->signatures->meta("signer:{$s->id}");
    }

    private function codeConfirmed(SignatureSigner $s, ?string $proof): bool
    {
        if (! $s->codeVerifiedAt || ! $s->codeExpiresAt || $s->codeExpiresAt->lte(Evidence::nowMs()) || $proof === null || $proof === '' || strlen($proof) > 2048) {
            return false;
        }
        try {
            $value = json_decode(Crypto::decrypt($proof), true, 16, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return false;
        }

        return is_array($value) && ($value['purpose'] ?? null) === 'signature-email' && ($value['tokenHash'] ?? null) === $s->tokenHash
            && ($value['verifiedAt'] ?? null) === Evidence::iso($s->codeVerifiedAt) && ($value['expiresAt'] ?? null) === Evidence::iso($s->codeExpiresAt);
    }

    private function requireCode(SignatureSigner $s, ?string $proof): void
    {
        if ($s->requireEmailCode && ! $this->codeConfirmed($s, $proof)) {
            throw Errors::rule('SIGNATURE_CODE_REQUIRED', 'Confirme o código enviado ao seu e-mail antes de continuar.');
        }
    }

    public function state(string $token, ?string $proof): array
    {
        return $this->resolve($token, fn () => $this->locked($token, function (SignatureSigner $s) use ($proof) {
            $e = $s->envelope;
            $now = Evidence::nowMs();
            if ($e->status === 'IN_PROGRESS' && in_array($s->status, ['INVITED', 'VIEWED'], true) && ! $s->viewedAt && $e->expiresAt && $e->expiresAt->gt($now)) {
                $s->update(['viewedAt' => $now, 'status' => 'VIEWED']);
                Evidence::appendEvidence($e->id, 'VIEWED', 'Signatário abriu o documento.', ['signerId' => $s->id], $this->meta($s));
            }
            $office = Tenant::query()->where('id', Ctx::tenantId())->first(['name']);
            // Fotos anteriores à conferência automática precisam ser refeitas.
            $photos = SignatureIdPhoto::query()->where('signerId', $s->id)->get(['side', 'sha256', 'analysis'])
                ->filter(static fn ($p) => Js::truthy($p->analysis))
                ->map(static fn ($p) => ['side' => $p->side, 'sha256' => $p->sha256, 'kind' => $p->analysis['kind'] ?? null])->values()->all();

            return [
                'title' => $e->title,
                'message' => $e->message,
                'officeName' => $office?->name,
                'status' => $e->status,
                'signerStatus' => $s->status,
                'signerName' => $s->name,
                'email' => Js::truthy($s->email) ? S::maskEmail($s->email) : null,
                'sequential' => $e->sequential,
                'expiresAt' => Evidence::iso($e->expiresAt),
                'pages' => $e->pages,
                'fields' => $e->fields->filter(static fn ($f) => $f->signerId === $s->id)->map(static fn ($f) => [
                    'id' => $f->id, 'type' => $f->type, 'page' => $f->page, 'x' => $f->x, 'y' => $f->y,
                    'w' => $f->w, 'h' => $f->h, 'required' => $f->required, 'label' => $f->label,
                ])->values()->all(),
                'requireEmailCode' => $s->requireEmailCode,
                'codeVerified' => $this->codeConfirmed($s, $proof),
                'requireIdPhotos' => $s->requireIdPhotos,
                'idPhotos' => $photos,
                'consentText' => S::CONSENT_TEXT,
                'sealStatus' => $e->sealStatus,
                'publicCode' => $e->publicCode,
                // Só depois do selo: quem assina lê as páginas em sequência, sem divisão por documento.
                'documents' => $s->status === 'SIGNED' && $e->status === 'COMPLETED' && $e->sealStatus === 'READY'
                    ? $e->documents->map(static fn ($d) => ['position' => $d->position, 'title' => $d->title, 'publicCode' => $d->publicCode])->values()->all()
                    : [],
            ];
        }, false));
    }

    /** @return array{bytes: string, name: string} */
    public function document(string $token): array
    {
        return $this->resolve($token, fn () => $this->locked($token, function (SignatureSigner $s) {
            if ($s->envelope->status !== 'IN_PROGRESS' || $s->status === 'WAITING_TURN') {
                throw Errors::rule('SIGNATURE_STATE', 'O documento está indisponível.');
            }
            $artifact = SignaturesService::presentedArtifact($s->envelope);
            if (! $artifact) {
                throw Errors::notFound();
            }

            return ['bytes' => $this->signatures->storage->getBuffer($artifact->storageKey), 'name' => "{$s->envelope->title}.pdf"];
        }, false));
    }

    public function code(string $token, ?string $code): array
    {
        return $this->resolve($token, function () use ($token, $code) {
            $result = $this->locked($token, function (SignatureSigner $s) use ($code) {
                if (! $s->requireEmailCode || ! Js::truthy($s->email)) {
                    throw Errors::rule('SIGNATURE_CODE', 'Este signatário não exige código por e-mail.');
                }
                $now = Evidence::nowMs();
                if ($code !== null && $code !== '') {
                    $valid = Js::truthy($s->codeHash) && $s->codeExpiresAt && $s->codeExpiresAt->gt($now) && $s->codeAttempts < 5
                        && Crypto::safeEqual($s->codeHash, Evidence::sha256($s->tokenHash.':'.mb_strtoupper($code)));
                    if (! $valid) {
                        SignatureSigner::query()->where('id', $s->id)->update(['codeAttempts' => LaravelDB::raw('"codeAttempts" + 1')]);

                        return ['invalid' => true];
                    }
                    $s->update(['codeVerifiedAt' => $now, 'codeHash' => null]);
                    Evidence::appendEvidence($s->envelopeId, 'CODE_VERIFIED', 'Código de e-mail confirmado.', ['signerId' => $s->id], $this->meta($s));

                    return [
                        'verified' => true,
                        'proof' => Crypto::encrypt(json_encode(['purpose' => 'signature-email', 'tokenHash' => $s->tokenHash, 'verifiedAt' => Evidence::iso($now), 'expiresAt' => Evidence::iso($s->codeExpiresAt)])),
                        'proofExpiresAt' => $s->codeExpiresAt,
                    ];
                }
                if ($s->codeSentAt && $now->getTimestampMs() - $s->codeSentAt->getTimestampMs() < 60_000) {
                    throw Errors::rateLimited('Aguarde um minuto antes de pedir outro código.');
                }
                $this->rate->hit("signature:otp:{$s->id}", 5, 3600);
                $generated = SignaturesService::randomCode(S::CODE_LENGTH);
                $s->update([
                    'codeHash' => Evidence::sha256("{$s->tokenHash}:{$generated}"),
                    'codeExpiresAt' => $now->copy()->addMilliseconds(600_000),
                    'codeAttempts' => 0,
                    'codeSentAt' => $now,
                    'codeVerifiedAt' => null,
                ]);
                Evidence::appendEvidence($s->envelopeId, 'CODE_SENT', 'Código de verificação solicitado.', ['signerId' => $s->id], $this->meta($s));

                return ['to' => $s->email, 'code' => $generated];
            });
            if (isset($result['invalid'])) {
                throw Errors::rule('SIGNATURE_CODE_INVALID', 'Código inválido, expirado ou bloqueado. Solicite um novo código.');
            }
            if (isset($result['to'])) {
                $this->mail->send([
                    'tenantId' => Ctx::tenantId(),
                    'to' => $result['to'],
                    'subject' => 'Código para assinar no Orvya',
                    'template' => 'signature.code',
                    'html' => MailTemplates::mailTemplate(
                        'signature.code', 'Código de verificação',
                        '<p>Informe este código na página de assinatura que você está utilizando:</p>'.MailTemplates::mailCode($result['code']).'<p>O código é válido por <strong>10 minutos</strong>. Não compartilhe este código com outras pessoas.</p><p>Se não solicitou esta verificação, ignore a mensagem e entre em contato com o escritório responsável se precisar de ajuda.</p>',
                    ),
                ]);
            }

            return [
                'ok' => true, 'verified' => isset($result['verified']),
                ...(isset($result['proof']) ? ['proof' => $result['proof'], 'proofExpiresAt' => $result['proofExpiresAt']] : []),
            ];
        }, true);
    }

    /** @return array{bytes: string, mimeType: string} */
    private function decodeImage(string $data, bool $photo = false): array
    {
        $r = $this->engine->json('/v1/signatures/image/decode', ['data' => $data, 'photo' => $photo]);

        return ['bytes' => base64_decode($r['base64']), 'mimeType' => $r['mimeType']];
    }

    /** @param list<string> $images */
    private function pngValid(array $images): bool
    {
        return (bool) ($this->engine->json('/v1/signatures/png/validate', ['imagesBase64' => array_map(base64_encode(...), $images)])['valid'] ?? false);
    }

    public function photo(string $token, array $input, ?string $proof): array
    {
        $image = $this->decodeImage($input['image'], true);

        return $this->resolve($token, function () use ($token, $input, $proof, $image) {
            // Confere o código e a exigência antes de gastar a análise (OCR + rosto, alguns segundos).
            $expectedCpf = $this->locked($token, function (SignatureSigner $s) use ($proof) {
                $this->requireCode($s, $proof);
                if (! $s->requireIdPhotos) {
                    throw Errors::rule('SIGNATURE_PHOTO', 'Este envelope não solicita documento pessoal.');
                }

                return $s->cpf;
            });
            try {
                $analysis = $this->engine->json('/v1/signatures/id-document/analyze', ['imageBase64' => base64_encode($image['bytes'])], 120);
            } catch (Throwable) {
                throw Errors::upstream('Não foi possível conferir a foto agora. Tente novamente em instantes.');
            }
            $problem = $this->engine->json('/v1/signatures/id-document/problem', ['analysis' => $analysis, 'side' => $input['side'], 'expectedCpf' => $expectedCpf])['problem'] ?? null;
            if ($problem !== null) {
                throw Errors::rule('ID_PHOTO_REJECTED', $problem);
            }
            $key = $this->signatures->storage->key(Ctx::tenantId(), 'signature-id-photos', 'photo.'.($image['mimeType'] === 'image/png' ? 'png' : 'jpg'));
            // Valida a descompressão do PNG antes de aceitar uma imagem que o selo vai embutir.
            if ($image['mimeType'] === 'image/png' && ! $this->pngValid([$image['bytes']])) {
                throw Errors::rule('IMAGE_INVALID', 'A foto está corrompida.');
            }
            $size = strlen($image['bytes']);
            $this->signatures->limits->assert('storageBytes', $size);
            $this->signatures->storage->put($key, $image['bytes'], $image['mimeType']);
            $previous = null;
            try {
                $this->locked($token, function (SignatureSigner $s) use ($proof, $input, $image, $key, $size, $analysis, &$previous) {
                    $this->requireCode($s, $proof);
                    if (! $s->requireIdPhotos) {
                        throw Errors::rule('SIGNATURE_PHOTO', 'Este envelope não solicita documento pessoal.');
                    }
                    $where = ['signerId' => $s->id, 'side' => $input['side']];
                    $old = SignatureIdPhoto::query()->where($where)->first(['storageKey', 'size']);
                    $previous = $old ? ['storageKey' => $old->storageKey, 'size' => $old->size] : null;
                    $sha = Evidence::sha256($image['bytes']);
                    $data = [
                        'tenantId' => Ctx::tenantId(), 'envelopeId' => $s->envelopeId, 'signerId' => $s->id, 'side' => $input['side'],
                        'storageKey' => $key, 'sha256' => $sha, 'mimeType' => $image['mimeType'], 'size' => $size,
                        'uploadedAt' => Evidence::nowMs(), 'analysis' => $analysis,
                    ];
                    SignatureIdPhoto::upsertOne($where, $data, $data);
                    Evidence::appendEvidence($s->envelopeId, 'ID_PHOTO_UPLOADED', 'Foto do documento pessoal enviada.', [
                        'signerId' => $s->id, 'side' => $input['side'], 'sha256' => $sha,
                        'document' => ['kind' => $analysis['kind'] ?? null, 'face' => $analysis['face'] ?? null, 'cpfMatched' => count($analysis['cpfs'] ?? []) > 0],
                    ], $this->meta($s));
                });
            } catch (Throwable $e) {
                try {
                    $this->signatures->storage->remove($key);
                } catch (Throwable) {
                }
                throw $e;
            }
            if ($previous) {
                $this->signatures->storage->remove($previous['storageKey']);
            }
            $this->signatures->limits->addStorage($size - ($previous['size'] ?? 0));

            return ['ok' => true, 'side' => $input['side'], 'kind' => $analysis['kind'] ?? null];
        }, true);
    }

    public function sign(string $token, array $input, ?string $proof): array
    {
        return $this->resolve($token, function () use ($token, $input, $proof) {
            $image = Js::truthy($input['signature'] ?? null) ? $this->decodeImage($input['signature']) : null;
            $initials = Js::truthy($input['initials'] ?? null) ? $this->decodeImage($input['initials']) : null;
            $pngs = array_values(array_filter([$image['bytes'] ?? null, $initials['bytes'] ?? null], static fn ($b) => $b !== null));
            if ($pngs !== [] && ! $this->pngValid($pngs)) {
                throw Errors::rule('IMAGE_INVALID', 'A assinatura está corrompida. Desenhe novamente.');
            }
            $envelopeId = $this->locked($token, function (SignatureSigner $s) use ($input, $proof, $image, $initials) {
                $this->requireCode($s, $proof);
                $cpf = (string) preg_replace('/\D/', '', $input['cpf']);
                if (Js::truthy($s->cpf) && $s->cpf !== $cpf) {
                    throw Errors::field('cpf', 'O CPF não corresponde ao informado pelo escritório.');
                }
                // Com a foto do documento, a assinatura desenhada é dispensada (o carimbo usa o nome).
                if ($s->requireIdPhotos) {
                    $checked = SignatureIdPhoto::query()->where('signerId', $s->id)->get(['side', 'analysis'])->filter(static fn ($p) => Js::truthy($p->analysis));
                    if ($checked->count() !== 2) {
                        throw Errors::rule('SIGNATURE_PHOTOS', 'Fotografe a frente e o verso do documento pessoal.');
                    }
                    $cpfs = $checked->flatMap(static fn ($p) => $p->analysis['cpfs'] ?? [])->all();
                    if ($cpfs !== [] && ! in_array($cpf, $cpfs, true)) {
                        throw Errors::field('cpf', 'O CPF informado não corresponde ao do documento fotografado.');
                    }
                } elseif (! $image) {
                    throw Errors::field('signature', 'Desenhe ou digite a sua assinatura.');
                }
                $fields = $s->envelope->fields->filter(static fn ($f) => $f->signerId === $s->id)->values();
                if (! $s->requireIdPhotos && $fields->contains(static fn ($f) => $f->type === 'INITIALS') && ! $initials) {
                    throw Errors::rule('SIGNATURE_INITIALS', 'Informe a sua rubrica.');
                }
                $now = Evidence::nowMs();
                foreach ($fields as $f) {
                    $value = match ($f->type) {
                        'FULL_NAME' => $s->name,
                        'CPF' => $cpf,
                        'DATE_SIGNED' => Evidence::iso($now),
                        'TEXT' => Js::trim((string) ($input['values'][$f->id] ?? '')),
                        default => null,
                    };
                    if ($f->type === 'TEXT' && $f->required && $value === '') {
                        throw Errors::field("values.{$f->id}", 'Preencha '.(Js::truthy($f->label) ? $f->label : 'o campo de texto').'.');
                    }
                    // Só value e filledAt: o gatilho signature_fields_frozen recusa qualquer outra coluna depois do envio.
                    $f->update(['value' => $value, 'filledAt' => $now]);
                }
                $loc = $input['location'] ?? null;
                $granted = ($loc['status'] ?? null) === 'GRANTED';
                $ctx = Ctx::get();
                $imageSha = $image ? Evidence::sha256($image['bytes']) : null;
                $birth = Carbon::parse($input['birthDate'].'T00:00:00Z')->utc();
                $s->update([
                    'status' => 'SIGNED',
                    'signedAt' => $now,
                    'cpf' => $cpf,
                    'birthDate' => $birth,
                    'signatureImage' => $image['bytes'] ?? null,
                    'signatureImageSha256' => $imageSha,
                    ...($initials ? ['initialsImage' => $initials['bytes']] : []),
                    'initialsImageSha256' => $initials ? Evidence::sha256($initials['bytes']) : null,
                    'consentVersion' => S::CONSENT_VERSION,
                    'consentSha256' => self::consentHash(),
                    'signedIp' => $ctx->ip === null ? null : mb_substr($ctx->ip, 0, 100),
                    'signedUserAgent' => $ctx->userAgent === null ? null : mb_substr($ctx->userAgent, 0, 500),
                    'signedLocationStatus' => $loc['status'] ?? 'UNAVAILABLE',
                    'signedLatitude' => $granted ? $loc['latitude'] : null,
                    'signedLongitude' => $granted ? $loc['longitude'] : null,
                    'signedLocationAccuracy' => $granted ? $loc['accuracy'] : null,
                ]);
                Evidence::appendEvidence($s->envelopeId, 'SIGNED', 'Signatário assinou o documento.', [
                    'signerId' => $s->id,
                    'cpfSha256' => Evidence::sha256($cpf),
                    'birthDateSha256' => Evidence::sha256($input['birthDate']),
                    ...($imageSha !== null ? ['signatureImageSha256' => $imageSha] : []),
                    'consentVersion' => S::CONSENT_VERSION,
                    'consentSha256' => self::consentHash(),
                    'location' => $loc ?? ['status' => 'UNAVAILABLE'],
                    ...(($presented = SignaturesService::presentedArtifact($s->envelope)) ? ['preparedSha256' => $presented->sha256] : []),
                ], $this->meta($s));
                $remaining = SignatureSigner::query()->where('envelopeId', $s->envelopeId)->where('status', '<>', 'SIGNED')->get(['group']);
                if ($remaining->isEmpty()) {
                    $s->envelope->update(['status' => 'COMPLETED', 'completedAt' => $now, 'sealStatus' => 'PENDING', 'nextAttemptAt' => $now]);
                    Evidence::appendEvidence($s->envelopeId, 'COMPLETED', 'Todos os signatários assinaram. Aguardando o selo do PDF.', [], ['actor' => 'system']);
                } elseif ($s->envelope->sequential && ! $remaining->contains(static fn ($r) => $r->group === $s->group)) {
                    $next = $remaining->min('group');
                    $s->envelope->update(['activeGroup' => $next]);
                    SignatureSigner::query()->where(['envelopeId' => $s->envelopeId, 'group' => $next, 'status' => 'WAITING_TURN'])->update(['status' => 'INVITED', 'invitedAt' => Evidence::dbTime($now)]);
                    Evidence::appendEvidence($s->envelopeId, 'GROUP_ACTIVATED', 'Próximo grupo liberado para assinatura.', ['group' => $next], ['actor' => 'system']);
                }
                $this->audit->log(['action' => 'signature.sign', 'entity' => 'SignatureEnvelope', 'entityId' => $s->envelopeId, 'after' => ['signerId' => $s->id], 'tenantId' => Ctx::tenantId()], 'pgsql');

                return $s->envelopeId;
            });
            $this->signatures->queueInvites($envelopeId);
            try {
                $this->signatures->jobs->enqueue('signature.seal', ['tenantId' => Ctx::tenantId(), 'envelopeId' => $envelopeId]);
            } catch (Throwable) {
                // A manutenção retoma o selo pendente.
            }

            return ['ok' => true];
        }, true);
    }

    public function refuse(string $token, array $input, ?string $proof): array
    {
        return $this->resolve($token, fn () => $this->locked($token, function (SignatureSigner $s) use ($input, $proof) {
            $this->requireCode($s, $proof);
            $reason = $input['reason'] === 'Outro motivo' ? $input['comment'] : $input['reason'];
            $s->update(['status' => 'REFUSED', 'refusedAt' => Evidence::nowMs(), 'refusalReason' => $reason]);
            $s->envelope->update(['status' => 'REFUSED', 'refusedReason' => $reason]);
            Evidence::appendEvidence($s->envelopeId, 'REFUSED', 'Signatário recusou o documento.', ['signerId' => $s->id, 'reason' => $reason], $this->meta($s));
            $this->audit->log(['action' => 'signature.refuse', 'entity' => 'SignatureEnvelope', 'entityId' => $s->envelopeId, 'reason' => $reason, 'tenantId' => Ctx::tenantId()], 'pgsql');

            return ['ok' => true];
        }), true);
    }

    /** @return array{bytes: string, name: string} */
    public function final(string $token, int $position = 0): array
    {
        return $this->resolve($token, fn () => $this->locked($token, function (SignatureSigner $s) use ($position) {
            $e = $s->envelope;
            $a = $e->artifacts->first(static fn ($x) => $x->kind === 'FINAL' && $x->position === $position);
            if ($s->status !== 'SIGNED' || $e->status !== 'COMPLETED' || $e->sealStatus !== 'READY' || ! $a) {
                throw Errors::notFound('O PDF assinado ainda não está disponível.');
            }
            $title = $e->documents->values()->get($position)->title ?? $e->title;

            return ['bytes' => $this->signatures->storage->getBuffer($a->storageKey), 'name' => "{$title}-assinado.pdf"];
        }, false));
    }

    public function verify(array $input): array
    {
        $this->rate->hit('signature:verify:ip:'.(Ctx::get()->ip ?? 'unknown'), 120, 600);
        // Cada documento do envelope tem a sua via, o seu código e o seu hash.
        $code = $input['code'] ?? null;
        $sha = $input['sha256'] ?? null;
        $found = Js::truthy($code)
            ? SignatureEnvelopeDocument::admin()->where('publicCode', $code)->first(['envelopeId', 'tenantId', 'position'])
            : SignatureArtifact::admin()->where(['kind' => 'FINAL', 'sha256' => $sha])->first(['envelopeId', 'tenantId', 'position']);
        if (! $found) {
            throw Errors::notFound('Documento não encontrado.');
        }

        return Ctx::runAsTenant($found->tenantId, function () use ($found, $sha) {
            $e = SignatureEnvelope::query()->with(SignaturesService::envelopeInclude())->findOrFail($found->envelopeId);
            if ($e->status !== 'COMPLETED' || $e->sealStatus !== 'READY') {
                throw Errors::notFound('A via assinada ainda não está disponível.');
            }
            $events = SignatureEvidence::query()->where('envelopeId', $e->id)->orderBy('seq')->get();
            $document = $e->documents->firstWhere('position', $found->position);
            $final = $e->artifacts->first(static fn ($a) => $a->kind === 'FINAL' && $a->position === $found->position);
            $actual = $final ? Evidence::sha256($this->signatures->storage->getBuffer($final->storageKey)) : null;

            return [
                'title' => $document->title ?? $e->title,
                'publicCode' => $document->publicCode ?? $e->publicCode,
                'completedAt' => Evidence::iso($e->completedAt),
                'sealInfo' => $e->sealInfo,
                'chainIntact' => Evidence::verifyChain($e->id, $events) === null,
                'fileIntact' => $actual === $final?->sha256,
                'fileMatches' => Js::truthy($sha) ? $sha === $final?->sha256 && $actual === $final?->sha256 : null,
                'sha256' => $final?->sha256,
                'signers' => $e->signers->map(static fn ($s) => [
                    'name' => S::maskName($s->name),
                    'email' => Js::truthy($s->email) ? S::maskEmail($s->email) : null,
                    'cpf' => Js::truthy($s->cpf) ? S::maskCpfDigits($s->cpf) : null,
                    'signedAt' => Evidence::iso($s->signedAt),
                ])->values()->all(),
            ];
        });
    }
}
