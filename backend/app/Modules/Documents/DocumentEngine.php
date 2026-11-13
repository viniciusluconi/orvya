<?php

namespace App\Modules\Documents;

use App\Core\Errors\AppError;
use App\Core\Services\EngineClient;

/**
 * Funções puras de docx.ts, docx-pdf.ts e html-export.ts, no serviço Node (`/v1/documents/*`, ver services/engine/README.md).
 * Os erros do serviço (arquivo inválido, modelo inválido, PDF indisponível) chegam como `AppError`, com os códigos do original.
 */
class DocumentEngine
{
    public function __construct(private EngineClient $engine) {}

    /** @return array{variables: list<string>, custom: list<string>} */
    public function inspectDocx(string $bytes): array
    {
        return $this->engine->json('/v1/documents/docx/inspect', ['fileBase64' => base64_encode($bytes)]);
    }

    /**
     * Preenche o modelo; com `$logo`, o serviço insere a imagem no lugar de ${Logo_escritório} (se o modelo a usar).
     *
     * @param  array<string, string>  $values  vai como objeto: nome de variável própria pode ser numérico
     * @param  array{bytes: string, extension: 'png'|'jpeg'|'gif'}|null  $logo
     */
    public function fillDocx(string $template, array $values, ?array $logo = null): string
    {
        $body = ['templateBase64' => base64_encode($template), 'values' => (object) $values];
        if ($logo !== null) {
            $body['logo'] = ['base64' => base64_encode($logo['bytes']), 'extension' => $logo['extension']];
        }

        return $this->engine->binary('/v1/documents/docx/fill', $body);
    }

    public function docxToPdf(string $bytes): string
    {
        return $this->engine->binary('/v1/documents/docx/pdf', ['fileBase64' => base64_encode($bytes)]);
    }

    /** No original, a resposta só depende do LibreOffice local: com o serviço fora do ar, o PDF também está indisponível. */
    public function pdfAvailable(): bool
    {
        try {
            return (bool) ($this->engine->json('/v1/documents/capabilities')['pdf'] ?? false);
        } catch (AppError $error) {
            if ($error->errorCode === 'ENGINE_UNAVAILABLE') {
                return false;
            }
            throw $error;
        }
    }

    public function htmlToPdf(string $html, string $title): string
    {
        return $this->engine->binary('/v1/documents/html/pdf', ['html' => $html, 'title' => $title]);
    }

    public function htmlToDocx(string $html, string $title): string
    {
        return $this->engine->binary('/v1/documents/html/docx', ['html' => $html, 'title' => $title]);
    }
}
