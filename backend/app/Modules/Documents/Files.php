<?php

namespace App\Modules\Documents;

use App\Core\Http\UploadFile;
use App\Core\Support\Js;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Normalizer;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** Nomes, tipos e entrega de arquivos enviados (files.ts); reutilizado por faturamento, financeiro, portal e assinaturas. */
final class Files
{
    private const BINARY = 'application/octet-stream';

    /** Contêineres ZIP e OLE não se distinguem pelos bytes iniciais: a extensão escolhe o tipo. */
    private const ZIP_TYPES = [
        'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'pptx' => 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'odt' => 'application/vnd.oasis.opendocument.text',
        'ods' => 'application/vnd.oasis.opendocument.spreadsheet',
        'odp' => 'application/vnd.oasis.opendocument.presentation',
    ];

    private const OLE_TYPES = [
        'doc' => 'application/msword',
        'xls' => 'application/vnd.ms-excel',
        'ppt' => 'application/vnd.ms-powerpoint',
    ];

    /**
     * Tipos que o navegador nunca executa. O `Content-Type` nasce do que o cliente declarou no upload e vira o tipo do blob
     * aberto na origem do app: HTML, SVG, XML e JavaScript ficam de fora e saem como binário, inclusive nos arquivos antigos.
     */
    private const SAFE_TYPES = [
        'application/pdf', 'application/rtf', 'application/zip', 'application/x-zip-compressed',
        'application/gzip', 'application/x-7z-compressed', 'application/vnd.rar', 'application/x-rar-compressed',
        'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/tiff',
        'text/plain', 'text/csv',
        'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/webm',
        'video/mp4', 'video/webm', 'video/ogg', 'video/quicktime',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet', 'application/vnd.oasis.opendocument.presentation',
        'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
    ];

    /** No PHP o nome já chega em bytes UTF-8; só bytes que não formam UTF-8 são lidos como latin1, como a saída do original. */
    public static function fixFileName(string $name): string
    {
        return mb_check_encoding($name, 'UTF-8') ? $name : mb_convert_encoding($name, 'UTF-8', 'ISO-8859-1');
    }

    /** Nome seguro para compor chaves no storage. */
    public static function safeName(string $name): string
    {
        $plain = (string) preg_replace('/[\x{0300}-\x{036f}]/u', '', (string) Normalizer::normalize($name, Normalizer::FORM_D));
        $plain = (string) preg_replace('/[^A-Za-z0-9_.\- ]+/u', '_', $plain);
        $plain = substr((string) preg_replace('/\s+/', '_', $plain), -120);

        return $plain !== '' ? $plain : 'arquivo';
    }

    /** `Content-Type` seguro para servir: da allowlist, sem parâmetros; o resto vira binário. */
    public static function safeContentType(?string $mime): string
    {
        $type = mb_strtolower(Js::trim(explode(';', (string) $mime)[0]), 'UTF-8');

        return in_array($type, self::SAFE_TYPES, true) ? $type : self::BINARY;
    }

    private static function sniff(string $bytes, string $claimed, ?string $fileName): ?string
    {
        $ascii = static fn (int $start, int $end) => substr($bytes, $start, $end - $start);
        $hex = static fn (int $length) => bin2hex(substr($bytes, 0, $length));
        $container = static function (array $types, string $fallback) use ($claimed, $fileName) {
            $parts = explode('.', (string) $fileName);
            $extension = mb_strtolower(end($parts), 'UTF-8');

            return $types[$extension] ?? (in_array($claimed, $types, true) ? $claimed : $fallback);
        };
        // Mesma tolerância da preparação do PDF para assinatura: `%PDF-` no primeiro kilobyte.
        if (str_contains(substr($bytes, 0, 1024), '%PDF-')) {
            return 'application/pdf';
        }
        if ($hex(8) === '89504e470d0a1a0a') {
            return 'image/png';
        }
        if ($hex(3) === 'ffd8ff') {
            return 'image/jpeg';
        }
        if (in_array($ascii(0, 6), ['GIF87a', 'GIF89a'], true)) {
            return 'image/gif';
        }
        if ($ascii(0, 4) === 'RIFF' && $ascii(8, 12) === 'WEBP') {
            return 'image/webp';
        }
        if ($ascii(0, 2) === 'BM' && bin2hex(substr($bytes, 6, 4)) === '00000000') {
            return 'image/bmp';
        }
        if (in_array($hex(4), ['49492a00', '4d4d002a'], true)) {
            return 'image/tiff';
        }
        if (in_array($hex(4), ['504b0304', '504b0506'], true)) {
            return $container(self::ZIP_TYPES, 'application/zip');
        }
        if ($hex(8) === 'd0cf11e0a1b11ae1') {
            return $container(self::OLE_TYPES, self::BINARY);
        }
        if ($ascii(0, 5) === '{\\rtf') {
            return 'application/rtf';
        }
        if ($hex(2) === '1f8b') {
            return 'application/gzip';
        }
        if ($hex(6) === '377abcaf271c') {
            return 'application/x-7z-compressed';
        }
        if ($ascii(0, 4) === 'Rar!') {
            return 'application/vnd.rar';
        }

        return null;
    }

    /**
     * Tipo gravado no upload, pelos bytes. Sem assinatura conhecida, o tipo declarado só vale para texto e mídia, que não têm
     * assinatura única; declarar PDF, imagem ou Office sem os bytes vira binário.
     */
    public static function detectContentType(string $bytes, ?string $declared = null, ?string $fileName = null): string
    {
        $claimed = self::safeContentType($declared);

        return self::sniff($bytes, $claimed, $fileName) ?? (preg_match('/^(?:text|audio|video)\//', $claimed) ? $claimed : self::BINARY);
    }

    /** `encodeURIComponent`: deixa `!~*'()` sem escapar, ao contrário de `rawurlencode`. */
    public static function encodeUriComponent(string $value): string
    {
        return strtr(rawurlencode($value), ['%21' => '!', '%2A' => '*', '%27' => "'", '%28' => '(', '%29' => ')']);
    }

    /** O `encodeUrl` do `res.redirect` do Express: escapa o que não pode ir no cabeçalho e preserva o que já está escapado. */
    public static function encodeUrl(string $url): string
    {
        return (string) preg_replace_callback('/(?:[^\x21\x23-\x3B\x3D\x3F-\x5F\x61-\x7A\x7C\x7E]|%(?:[^0-9A-Fa-f]|[0-9A-Fa-f][^0-9A-Fa-f]|$))+/Du', static fn (array $m) => strtr(self::encodeUriComponent($m[0]), [
            '%3B' => ';', '%2C' => ',', '%2F' => '/', '%3F' => '?', '%3A' => ':', '%40' => '@', '%26' => '&', '%3D' => '=', '%2B' => '+', '%24' => '$', '%23' => '#',
        ]), $url);
    }

    /**
     * Faz o streaming de um objeto do storage como download.
     *
     * @param array{body: \Psr\Http\Message\StreamInterface, contentType?: ?string, size?: ?int} $file
     */
    public static function streamDownload(array $file, string $fileName, ?string $mime = null): StreamedResponse
    {
        $headers = [
            'Content-Type' => self::safeContentType(Js::truthy($mime) ? $mime : ($file['contentType'] ?? null)),
            'Content-Disposition' => "attachment; filename*=UTF-8''".self::encodeUriComponent($fileName),
            // `attachment` não protege conteúdo lido por fetch; estes valem para abertura direta.
            'Content-Security-Policy' => 'sandbox',
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'private, no-store',
        ];
        if (! empty($file['size'])) {
            $headers['Content-Length'] = (string) $file['size'];
        }
        $body = $file['body'];
        $stream = static function () use ($body) {
            // Sair do laço com o cliente desconectado fecha também a leitura na origem S3.
            while (! $body->eof()) {
                echo $body->read(65536);
                if (connection_aborted()) {
                    break;
                }
                flush();
            }
            $body->close();
        };

        return new class($stream, 200, $headers) extends StreamedResponse
        {
            /** O Symfony acrescentaria `charset=UTF-8` a `text/*`, e o tipo servido não leva parâmetros. */
            public function prepare(\Symfony\Component\HttpFoundation\Request $request): static
            {
                $type = $this->headers->get('Content-Type');
                parent::prepare($request);
                $this->headers->set('Content-Type', $type);

                return $this;
            }
        };
    }

    /**
     * Arquivos do multipart, como o `AnyFilesInterceptor`: o limite de quantidade vale para o envio inteiro, e o de tamanho
     * para cada arquivo, inclusive nos campos que a rota depois ignora.
     *
     * @return list<array{fieldname: string, file: UploadFile}>
     */
    public static function anyFiles(Request $request, int $maxBytes, int $maxFiles): array
    {
        $entries = array_filter(Arr::dot($request->allFiles()));
        if (count($entries) > $maxFiles) {
            throw new HttpException(400, 'Too many files');
        }
        $out = [];
        foreach (array_keys($entries) as $path) {
            $out[] = ['fieldname' => explode('.', (string) $path)[0], 'file' => UploadFile::from($request, (string) $path, $maxBytes)];
        }

        return $out;
    }
}
