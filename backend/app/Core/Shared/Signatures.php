<?php

namespace App\Core\Shared;

/** Regras e textos da Assinatura digital (packages/shared/src/signatures.ts). */
final class Signatures
{
    public const CONSENT_VERSION = '2026-10-20';

    public const CONSENT_TEXT = 'Conferi o documento apresentado e concordo em assiná-lo eletronicamente nesta plataforma. Declaro que os dados informados são verdadeiros e autorizo o registro do meu IP, do navegador, da data, da hora e, se eu permitir no navegador, da minha localização como evidências desta assinatura.';

    public const LOCATION_STATUSES = ['GRANTED', 'DENIED', 'UNAVAILABLE', 'TIMEOUT', 'UNSUPPORTED'];

    public const LOCATION_STATUS_LABELS = [
        'GRANTED' => 'Autorizada',
        'DENIED' => 'Não autorizada pelo signatário',
        'UNAVAILABLE' => 'Indisponível no aparelho',
        'TIMEOUT' => 'Não obtida a tempo',
        'UNSUPPORTED' => 'Navegador sem suporte',
    ];

    public const LOCATION_TIMEOUT_MS = 10_000;

    public const DEFAULT_EXPIRES_DAYS = 30;

    public const STALLED_DAYS = 7;

    public const MAX_EXPIRES_DAYS = 90;

    public const MAX_BYTES = 25 * 1024 * 1024;

    public const MAX_DOCUMENTS = 5;

    public const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

    public const MAX_PAGES = 500;

    public const MAX_SIGNERS = 20;

    public const MAX_FIELDS = 300;

    public const UPLOAD_DESCRIPTION = 'Enviado para assinatura';

    public const IMAGE_MAX_BYTES = 200 * 1024;

    public const IMAGE_MAX_SIDE = 2000;

    public const ID_PHOTO_MAX_BYTES = 4 * 1024 * 1024;

    public const ID_PHOTO_MAX_EDGE = 2000;

    public const ID_PHOTO_PNG_MAX_SIDE = 4096;

    public const ID_PHOTO_SIDES = ['FRONT', 'BACK'];

    public const ID_PHOTO_SIDE_LABELS = ['FRONT' => 'Frente', 'BACK' => 'Verso'];

    public const ID_DOCUMENT_LABELS = [
        'CNH' => 'CNH',
        'CIN' => 'Carteira de Identidade Nacional',
        'RG' => 'RG',
        'PASSPORT' => 'Passaporte',
        'RNE' => 'RNE/CRNM',
        'PROFESSIONAL' => 'Carteira profissional',
        'OTHER' => 'Documento de identificação',
    ];

    public const CODE_LENGTH = 6;

    public const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

    public const TOKEN_RE = '/^[A-Za-z0-9_-]{40,64}$/D';

    public const PUBLIC_CODE_RE = '/^[A-Z2-9]{12}$/D';

    public const DELIVERIES = ['LINK', 'EMAIL'];

    public const DEFAULT_DELIVERY = 'LINK';

    public const DELIVERY_LABELS = ['EMAIL' => 'Convite por e-mail', 'LINK' => 'Vou enviar o link'];

    public const ENVELOPE_STATUSES = ['DRAFT', 'IN_PROGRESS', 'COMPLETED', 'REFUSED', 'CANCELED', 'EXPIRED'];

    public const ENVELOPE_STATUS_LABELS = [
        'DRAFT' => 'Rascunho',
        'IN_PROGRESS' => 'Aguardando assinaturas',
        'COMPLETED' => 'Concluído',
        'REFUSED' => 'Recusado',
        'CANCELED' => 'Cancelado',
        'EXPIRED' => 'Expirado',
    ];

    public const SIGNER_STATUS_LABELS = [
        'PENDING' => 'Rascunho',
        'WAITING_TURN' => 'Aguardando a vez',
        'INVITED' => 'Link disponível',
        'VIEWED' => 'Abriu o documento',
        'SIGNED' => 'Assinou',
        'REFUSED' => 'Recusou',
    ];

    public const SEAL_STATUS_LABELS = [
        'PENDING' => 'Gerando o PDF assinado',
        'READY' => 'PDF assinado disponível',
        'FAILED' => 'Falha ao gerar o PDF assinado',
    ];

    public const FIELD_TYPES = ['SIGNATURE', 'INITIALS', 'DATE_SIGNED', 'FULL_NAME', 'CPF', 'TEXT'];

    public const FIELD_LABELS = [
        'SIGNATURE' => 'Assinatura',
        'INITIALS' => 'Rubrica',
        'DATE_SIGNED' => 'Data da assinatura',
        'FULL_NAME' => 'Nome',
        'CPF' => 'CPF',
        'TEXT' => 'Texto',
    ];

    public const FIELD_DEFAULT_SIZE = [
        'SIGNATURE' => ['w' => 170, 'h' => 50],
        'INITIALS' => ['w' => 60, 'h' => 34],
        'DATE_SIGNED' => ['w' => 100, 'h' => 20],
        'FULL_NAME' => ['w' => 170, 'h' => 20],
        'CPF' => ['w' => 110, 'h' => 20],
        'TEXT' => ['w' => 170, 'h' => 20],
    ];

    public const AUTO_FIELDS = ['DATE_SIGNED', 'FULL_NAME'];

    public const REFUSAL_REASONS = [
        'Não reconheço este documento',
        'O conteúdo está incorreto',
        'Não sou a pessoa indicada',
        'Prefiro assinar de outra forma',
        'Outro motivo',
    ];

    private const NAME_PARTICLES = ['da', 'das', 'de', 'do', 'dos', 'e'];

    public static function sendsLimitMessage(int|float $max): string
    {
        if ($max == 0) {
            return 'Seu plano não inclui envios pela Assinatura digital. Fale com o administrador do Orvya.';
        }
        $word = $max == 1 ? 'envio' : 'envios';

        return "Seu plano permite {$max} {$word} pela Assinatura digital por mês. Aguarde o próximo mês ou fale com o administrador do Orvya.";
    }

    public static function maskEmail(string $email): string
    {
        $parts = explode('@', $email);
        $user = $parts[0];
        $hostParts = explode('.', $parts[1] ?? '');
        $host = array_shift($hostParts);
        $mask = static fn (string $v) => $v !== '' ? mb_substr($v, 0, 1).str_repeat('*', max(2, mb_strlen($v) - 1)) : '';

        return $mask($user).'@'.$mask($host).($hostParts !== [] ? '.'.implode('.', $hostParts) : '');
    }

    public static function maskCpfDigits(string $cpf): string
    {
        $d = (string) preg_replace('/\D/', '', $cpf);
        if (strlen($d) !== 11) {
            return 'não informado';
        }

        return '***.'.substr($d, 3, 3).'.'.substr($d, 6, 3).'-**';
    }

    public static function maskName(string $name): string
    {
        $parts = array_values(array_filter(preg_split('/\s+/u', trim($name)) ?: [], static fn ($p) => $p !== ''));
        if (count($parts) <= 1) {
            return $parts[0] ?? '';
        }
        $rest = array_filter(array_slice($parts, 1), static fn ($p) => ! in_array(mb_strtolower($p), self::NAME_PARTICLES, true));

        return implode(' ', [$parts[0], ...array_map(static fn ($p) => mb_strtoupper(mb_substr($p, 0, 1)).'.', array_values($rest))]);
    }

    /** @param array{signerName: string, officeName: string, title: string, link: string} $input */
    public static function shareText(array $input): string
    {
        return "Olá, {$input['signerName']}. {$input['officeName']} enviou \"{$input['title']}\" para você assinar eletronicamente: {$input['link']}";
    }
}
