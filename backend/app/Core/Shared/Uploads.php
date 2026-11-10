<?php

namespace App\Core\Shared;

/**
 * Limites de envio de arquivos (packages/shared/src/uploads.ts). O teto de um envio inteiro é o
 * `client_max_body_size` do nginx (30 MiB): acima dele o nginx responde 413 antes de a requisição chegar à API.
 */
final class Uploads
{
    public const UPLOAD_PROXY_MAX_BYTES = 30 * 1024 * 1024;

    public const UPLOAD_MAX_FILE_BYTES = 25 * 1024 * 1024;

    public const UPLOAD_MAX_FILES = 20;

    /** 1 MiB abaixo do nginx: reserva para os delimitadores e cabeçalhos do multipart. */
    public const UPLOAD_MAX_TOTAL_BYTES = 29 * 1024 * 1024;

    public const UPLOAD_TOO_LARGE_MESSAGE = 'O envio ultrapassa o limite de 29 MB. Envie menos arquivos por vez ou reduza o tamanho deles.';

    /** Propriedades do `FileDrop` nos envios de documentos e anexos. */
    public const UPLOAD_LIMITS = ['maxFiles' => self::UPLOAD_MAX_FILES, 'maxSize' => self::UPLOAD_MAX_FILE_BYTES, 'maxTotalSize' => self::UPLOAD_MAX_TOTAL_BYTES];
}
