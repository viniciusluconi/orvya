<?php

namespace App\Core\Http;

use Symfony\Component\HttpFoundation\Response;

/** Respostas de arquivo e carimbos de nome, como `core/http.ts`. */
final class Http
{
    public const PDF = 'application/pdf';

    public const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    public const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

    public const CSV = 'text/csv; charset=utf-8';

    public const ICS = 'text/calendar; charset=utf-8';

    /** Envia um arquivo gerado (PDF/XLSX/DOCX/CSV) com nome seguro. */
    public static function sendFile(string $buffer, string $fileName, string $contentType): Response
    {
        return new Response($buffer, 200, [
            'Content-Type' => $contentType,
            'Content-Disposition' => "attachment; filename*=UTF-8''".rawurlencode($fileName),
            'Content-Length' => (string) strlen($buffer),
        ]);
    }

    public static function stamp(): string
    {
        return gmdate('Ymd-Hi');
    }
}
