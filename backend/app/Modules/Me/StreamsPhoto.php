<?php

namespace App\Modules\Me;

use Psr\Http\Message\StreamInterface;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Envia a foto em fluxo, sem carregar o objeto inteiro em memória. */
trait StreamsPhoto
{
    /** @param array{body: StreamInterface, contentType: ?string, size: ?int} $file */
    private function photoResponse(array $file): StreamedResponse
    {
        return new StreamedResponse(static function () use ($file) {
            $body = $file['body'];
            while (! $body->eof()) {
                echo $body->read(8192);
                flush();
            }
        }, 200, [
            'Content-Type' => $file['contentType'] ?? 'image/jpeg',
            'Cache-Control' => 'private, max-age=60',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }
}
