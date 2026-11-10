<?php

namespace App\Core\Http;

use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** Arquivo recebido em multipart, com os mesmos campos usados pelo código original. */
final class UploadFile
{
    public function __construct(
        public readonly string $buffer,
        public readonly string $originalname,
        public readonly string $mimetype,
        public readonly int $size,
    ) {}

    /** Primeiro arquivo do campo, ou null. Excedendo o limite responde 413. */
    public static function from(Request $request, string $field, ?int $maxBytes = null): ?self
    {
        $file = $request->file($field);
        if (is_array($file)) {
            $file = $file[0] ?? null;
        }

        return $file instanceof UploadedFile ? self::wrap($file, $maxBytes) : null;
    }

    /** @return list<self> */
    public static function many(Request $request, string $field, ?int $maxBytes = null, ?int $maxFiles = null): array
    {
        $files = $request->file($field);
        if ($files === null) {
            return [];
        }
        $files = is_array($files) ? array_values($files) : [$files];
        if ($maxFiles !== null && count($files) > $maxFiles) {
            throw new HttpException(400, 'Unexpected field');
        }

        return array_map(static fn (UploadedFile $f) => self::wrap($f, $maxBytes), $files);
    }

    public static function wrap(UploadedFile $file, ?int $maxBytes): self
    {
        if (! $file->isValid()) {
            if (in_array($file->getError(), [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
                throw new HttpException(413, 'File too large');
            }
            throw new HttpException(400, 'Upload inválido');
        }
        $size = (int) $file->getSize();
        if ($maxBytes !== null && $size > $maxBytes) {
            throw new HttpException(413, 'File too large');
        }

        return new self((string) file_get_contents($file->getRealPath()), $file->getClientOriginalName(), (string) $file->getClientMimeType(), $size);
    }
}
