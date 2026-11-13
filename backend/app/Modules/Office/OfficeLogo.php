<?php

namespace App\Modules\Office;

/**
 * Logotipo do escritório (Configurações › Escritório), inserido no lugar de ${Logo_escritório} nos modelos em Word.
 * O formato vem da assinatura do arquivo, e não do tipo informado pelo navegador: PNG, JPEG ou GIF, os que o motor
 * dos modelos (services/engine, docx.ts) insere no documento.
 */
final class OfficeLogo
{
    public const MAX_BYTES = 1024 * 1024;

    public const MIME = ['png' => 'image/png', 'jpeg' => 'image/jpeg', 'gif' => 'image/gif'];

    /** @return 'png'|'jpeg'|'gif'|null */
    public static function format(string $bytes): ?string
    {
        return match (true) {
            str_starts_with($bytes, "\x89PNG\r\n\x1a\n") => 'png',
            str_starts_with($bytes, "\xFF\xD8\xFF") => 'jpeg',
            str_starts_with($bytes, 'GIF87a'), str_starts_with($bytes, 'GIF89a') => 'gif',
            default => null,
        };
    }
}
