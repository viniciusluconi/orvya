<?php

namespace App\Core\Shared\Schemas;

use App\Core\Shared\Dates;
use App\Core\Shared\Signatures as S;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;
use Illuminate\Support\Carbon;

/** Contratos da Assinatura digital (packages/shared/src/schemas/signatures.ts). */
final class Signatures
{
    private static function requiredText(int $min, int $max): Schema
    {
        return Z::string('Obrigatório')->trim()->min($min, "Use pelo menos {$min} caracteres.")->max($max);
    }

    private static function optionalText(int $max): Schema
    {
        return Z::string()->trim()->max($max)->nullish()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    private static function digits(?string $v): string
    {
        return (string) preg_replace('/\D/', '', (string) $v);
    }

    private static function batchIds(): Schema
    {
        return Z::array(Common::id())->min(1)->max(200);
    }

    private static function todayKey(): string
    {
        return Carbon::now('America/Sao_Paulo')->format('Y-m-d');
    }

    public static function listQuery(): Schema
    {
        return Common::listQuery()->extend([
            'status' => Z::enum(S::ENVELOPE_STATUSES)->optional(),
            'stalled' => Z::enum(['true', 'false', '1', '0'])->optional()->transform(static fn ($v) => $v === 'true' || $v === '1'),
            'documentId' => Common::id()->optional(),
            'matterId' => Common::id()->optional(),
            'personId' => Common::id()->optional(),
            'q' => Z::string()->trim()->max(200)->optional(),
        ]);
    }

    private static function cpfDigits(): Schema
    {
        return Z::string()->max(20)->nullish()
            ->transform(static function ($v) {
                $d = $v === null ? '' : self::digits($v);

                return Js::truthy($d) ? $d : null;
            })
            ->refine(static fn ($v) => $v === null || Validators::isValidCpf($v), 'Informe um CPF válido.');
    }

    private static function optionalEmail(): Schema
    {
        return Z::string()->max(254, 'Use no máximo 254 caracteres.')->nullish()
            ->transform(static fn ($v) => Js::truthy($v) ? mb_strtolower(Js::trim($v)) : null)
            ->refine(static fn ($v) => $v === null || Z::string()->email()->safeParse($v)['success'], 'Informe um e-mail válido.');
    }

    public static function signerInput(): Schema
    {
        return Z::object([
            'id' => Common::id()->optional(),
            'name' => self::requiredText(2, 120),
            'email' => self::optionalEmail(),
            'cpf' => self::cpfDigits(),
            'delivery' => Z::enum(S::DELIVERIES)->default(S::DEFAULT_DELIVERY),
            'requireEmailCode' => Z::boolean()->default(false),
            'requireIdPhotos' => Z::boolean()->default(false),
            'group' => Z::number()->int()->min(1)->max(S::MAX_SIGNERS)->default(1),
        ])->superRefine(static function ($value, $ctx) {
            if (($value['delivery'] === 'EMAIL' || $value['requireEmailCode']) && ! Js::truthy($value['email'])) {
                $ctx->addIssue([
                    'path' => ['email'],
                    'message' => $value['requireEmailCode'] ? 'Informe o e-mail para enviar o código de verificação.' : 'Informe o e-mail para enviar o convite.',
                ]);
            }
        });
    }

    /** @return array<string, Schema> */
    private static function envelopeShape(): array
    {
        return [
            'title' => self::requiredText(1, 200)->optional()->or(Z::literal('')->transform(static fn () => Z::undefined())),
            'message' => self::optionalText(2000),
            'matterId' => Common::id()->nullish(),
            'expiresInDays' => Z::number('Obrigatório')->int()
                ->min(1, 'O prazo é de pelo menos 1 dia.')
                ->max(S::MAX_EXPIRES_DAYS, 'O prazo é de no máximo '.S::MAX_EXPIRES_DAYS.' dias.'),
            'sequential' => Z::boolean()->default(false),
            'signers' => Z::array(self::signerInput())
                ->min(1, 'Informe pelo menos um signatário.')
                ->max(S::MAX_SIGNERS, 'Informe no máximo '.S::MAX_SIGNERS.' signatários.'),
        ];
    }

    private static function refineSigners(array $value, $ctx): void
    {
        foreach (['email' => 'Há signatários com o mesmo e-mail.', 'cpf' => 'Há signatários com o mesmo CPF.'] as $key => $message) {
            $values = array_values(array_filter(array_column($value['signers'], $key), Js::truthy(...)));
            if (count(array_unique($values)) !== count($values)) {
                $ctx->addIssue(['path' => ['signers'], 'message' => $message]);
            }
        }
    }

    private static function documentCount(Schema $item): Schema
    {
        return Z::array($item)
            ->min(1, 'Selecione pelo menos um documento.')
            ->max(S::MAX_DOCUMENTS, 'Envie no máximo '.S::MAX_DOCUMENTS.' documentos por envelope.');
    }

    public static function create(): Schema
    {
        return Z::object([
            'documentId' => Common::id()->optional(),
            'documentIds' => self::documentCount(Common::id())
                ->refine(static fn ($ids) => count(array_unique($ids)) === count($ids), 'Há documentos repetidos no envelope.')
                ->optional(),
            ...self::envelopeShape(),
        ])->superRefine(static function ($value, $ctx) {
            self::refineSigners($value, $ctx);
            if (Js::truthy($value['documentId'] ?? null) === Js::truthy($value['documentIds'] ?? null)) {
                $ctx->addIssue(['path' => ['documentIds'], 'message' => 'Selecione os documentos do envelope.']);
            }
        })->transform(static function ($value) {
            $documentId = $value['documentId'] ?? null;
            $documentIds = $value['documentIds'] ?? ($documentId ? [$documentId] : []);
            unset($value['documentId']);
            $value['documentIds'] = $documentIds;

            return $value;
        });
    }

    public static function upload(): Schema
    {
        return Z::object([
            'sources' => self::documentCount(Z::union([
                Z::object(['documentId' => Common::id()]),
                Z::object(['upload' => Z::number()->int()->min(0)->max(S::MAX_DOCUMENTS - 1)]),
            ]))->optional(),
            ...self::envelopeShape(),
        ])->superRefine(static fn ($value, $ctx) => self::refineSigners($value, $ctx));
    }

    public static function update(): Schema
    {
        return Z::object(self::envelopeShape())->superRefine(static fn ($value, $ctx) => self::refineSigners($value, $ctx));
    }

    public static function fieldInput(): Schema
    {
        return Z::object([
            'signerId' => Common::id(),
            'type' => Z::enum(S::FIELD_TYPES),
            'page' => Z::number()->int()->min(1),
            'x' => Z::number()->min(0)->max(20_000),
            'y' => Z::number()->min(0)->max(20_000),
            'w' => Z::number()->min(4)->max(20_000),
            'h' => Z::number()->min(4)->max(20_000),
            'required' => Z::boolean()->default(true),
            'label' => self::optionalText(80),
        ]);
    }

    public static function fields(): Schema
    {
        return Z::object([
            'version' => Z::number()->int()->min(0),
            'fields' => Z::array(self::fieldInput())->max(S::MAX_FIELDS, 'Use no máximo '.S::MAX_FIELDS.' campos.'),
        ]);
    }

    public static function cancel(): Schema
    {
        return Z::object(['reason' => self::requiredText(3, 500)]);
    }

    public static function batch(): Schema
    {
        return Z::discriminatedUnion('action', [
            Z::object(['ids' => self::batchIds(), 'action' => Z::literal('CANCEL'), 'reason' => self::requiredText(3, 500)]),
            Z::object(['ids' => self::batchIds(), 'action' => Z::literal('DELETE')]),
            Z::object(['ids' => self::batchIds(), 'action' => Z::enum(['SEND', 'RESEND', 'RETRY_SEAL'])]),
        ]);
    }

    public static function signerCode(): Schema
    {
        return Z::object(['code' => Z::string()->trim()->min(4)->max(12)->optional()]);
    }

    private static function pngDataUrl(): Schema
    {
        return Z::string()->max(300_000, 'Imagem da assinatura grande demais.');
    }

    public static function signerLocation(): Schema
    {
        return Z::discriminatedUnion('status', [
            Z::object([
                'status' => Z::literal('GRANTED'),
                'latitude' => Z::number()->finite()->min(-90)->max(90),
                'longitude' => Z::number()->finite()->min(-180)->max(180),
                'accuracy' => Z::number()->finite()->min(0)->max(1_000_000),
            ]),
            Z::object(['status' => Z::enum(array_values(array_diff(S::LOCATION_STATUSES, ['GRANTED'])))]),
        ]);
    }

    public static function signerBirthDate(): Schema
    {
        return Z::string('Informe a sua data de nascimento.')->trim()
            ->refine(static fn ($v) => $v !== '', 'Informe a sua data de nascimento.')
            ->refine(static fn ($v) => $v === '' || Dates::isValidISODate($v), 'Informe uma data de nascimento válida.')
            ->refine(static fn ($v) => ! Dates::isValidISODate($v) || ($v >= '1900-01-01' && $v <= self::todayKey()), 'Informe uma data de nascimento válida.');
    }

    public static function signerSign(): Schema
    {
        return Z::object([
            'cpf' => Z::string('Informe o seu CPF.')->trim()->max(20)
                ->refine(static fn ($v) => self::digits($v) !== '', 'Informe o seu CPF.')
                ->refine(static fn ($v) => self::digits($v) === '' || Validators::isValidCpf(self::digits($v)), 'Informe um CPF válido.'),
            'birthDate' => self::signerBirthDate(),
            'signature' => self::pngDataUrl()->optional(),
            'initials' => self::pngDataUrl()->optional(),
            'values' => Z::record(Common::id(), Z::string()->max(500))
                ->refine(static fn ($v) => count((array) $v) <= S::MAX_FIELDS, 'Use no máximo '.S::MAX_FIELDS.' campos.')
                ->default([]),
            'location' => self::signerLocation()->optional(),
            'consent' => Z::literal(true, 'Aceite a declaração para assinar.'),
        ]);
    }

    public static function signerIdPhoto(): Schema
    {
        return Z::object([
            'side' => Z::enum(S::ID_PHOTO_SIDES, 'Informe o lado do documento.'),
            'image' => Z::string()->max((int) ceil(S::ID_PHOTO_MAX_BYTES / 3) * 4 + 32, 'A foto é grande demais. Envie uma imagem menor.'),
        ]);
    }

    public static function signerRefuse(): Schema
    {
        return Z::object([
            'reason' => Z::enum(S::REFUSAL_REASONS, 'Escolha o motivo da recusa.'),
            'comment' => self::optionalText(500),
        ])->superRefine(static function ($value, $ctx) {
            if ($value['reason'] === 'Outro motivo' && (! Js::truthy($value['comment']) || Js::length($value['comment']) < 3)) {
                $ctx->addIssue(['path' => ['comment'], 'message' => 'Descreva o motivo da recusa.']);
            }
        });
    }

    public static function verify(): Schema
    {
        return Z::object([
            'code' => Z::string()->trim()->toUpperCase()->regex(S::PUBLIC_CODE_RE, 'Código inválido.')->optional(),
            'sha256' => Z::string()->trim()->toLowerCase()->regex('/^[a-f0-9]{64}$/D', 'Hash inválido.')->optional(),
        ])->refine(static fn ($v) => Js::truthy($v['code'] ?? null) || Js::truthy($v['sha256'] ?? null), 'Informe o código ou o arquivo.');
    }

    public static function certificate(): Schema
    {
        return Z::object([
            'certificate' => Z::string()->trim()
                ->min(1, 'Selecione o arquivo do certificado.')
                ->max((int) ceil((2 * 1024 * 1024) / 3) * 4 + 8, 'O arquivo do certificado é grande demais.')
                // Possessivo: mesma linguagem do original, sem retrocesso em arquivos de até 2,8 MB.
                ->regex('/^[A-Za-z0-9+\/]*+={0,2}$/D', 'Arquivo do certificado inválido.'),
            'password' => Z::string()->min(1, 'Informe a senha do certificado.')->max(500),
        ]);
    }
}
