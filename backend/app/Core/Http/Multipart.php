<?php

namespace App\Core\Http;

use Illuminate\Http\UploadedFile;

/**
 * Interpreta `multipart/form-data` a partir do corpo bruto (REV-003).
 *
 * Com o parser nativo do PHP, um campo de arquivo repetido sem `[]` (`files`, `files`) mantinha só o último arquivo,
 * e o restante sumia sem erro; o multer do original recebe todos. Com `enable_post_data_reading = Off`, o
 * `ParseRequest` usa esta classe: os arquivos com o mesmo nome viram lista, como no multer. O resto segue a
 * semântica do PHP, que o código já espera: nomes com ponto ou espaço viram sublinhado antes do primeiro `[`,
 * `nome[]` e `nome[chave]` aninham, os campos de texto vêm de `parse_str` (o último vence), arquivo acima de
 * `upload_max_filesize` chega com `UPLOAD_ERR_INI_SIZE` (413 no `UploadFile`), e `max_file_uploads` limita a
 * quantidade.
 */
final class Multipart
{
    /** @var list<string> */
    private static array $temporary = [];

    /**
     * @return array{fields: array<string, mixed>, files: array<string, mixed>}
     */
    public static function parse(string $body, string $boundary): array
    {
        $delimiter = '--'.$boundary;
        $pairs = [];
        $files = [];
        $fileCount = 0;
        $maxFiles = (int) ini_get('max_file_uploads') ?: 20;
        $maxSize = self::iniBytes((string) ini_get('upload_max_filesize'));

        $pos = strpos($body, $delimiter);
        if ($pos === false) {
            return ['fields' => [], 'files' => []];
        }
        $pos += strlen($delimiter);
        while (true) {
            if (substr($body, $pos, 2) === '--') {
                break; // delimitador final
            }
            if (substr($body, $pos, 2) === "\r\n") {
                $pos += 2;
            }
            $headerEnd = strpos($body, "\r\n\r\n", $pos);
            if ($headerEnd === false) {
                break;
            }
            $headers = self::headers(substr($body, $pos, $headerEnd - $pos));
            $contentStart = $headerEnd + 4;
            $next = strpos($body, "\r\n".$delimiter, $contentStart);
            if ($next === false) {
                break; // corpo truncado: descarta a parte incompleta, como o PHP
            }
            $content = substr($body, $contentStart, $next - $contentStart);
            $pos = $next + 2 + strlen($delimiter);

            $disposition = $headers['content-disposition'] ?? '';
            $name = self::param($disposition, 'name');
            if ($name === null || $name === '') {
                continue;
            }
            $filename = self::param($disposition, 'filename');
            if ($filename === null) {
                $pairs[] = rawurlencode($name).'='.rawurlencode($content);

                continue;
            }
            if ($filename === '' || $fileCount >= $maxFiles) {
                continue; // campo de arquivo vazio, ou acima de max_file_uploads: o PHP também ignora
            }
            $fileCount++;
            $file = self::file($content, basename(str_replace('\\', '/', $filename)), $headers['content-type'] ?? null, $maxSize);
            self::assign($files, $name, $file);
        }
        $fields = [];
        parse_str(implode('&', $pairs), $fields);

        return ['fields' => $fields, 'files' => $files];
    }

    /** @return array<string, string> */
    private static function headers(string $raw): array
    {
        $out = [];
        foreach (explode("\r\n", $raw) as $line) {
            $colon = strpos($line, ':');
            if ($colon !== false) {
                $out[strtolower(trim(substr($line, 0, $colon)))] = trim(substr($line, $colon + 1));
            }
        }

        return $out;
    }

    private static function param(string $disposition, string $key): ?string
    {
        if (preg_match('/(?:^|;)\s*'.$key.'="((?:[^"\\\\]|\\\\.)*)"/i', $disposition, $m)) {
            return stripcslashes($m[1]);
        }
        if (preg_match('/(?:^|;)\s*'.$key.'=([^;\s]*)/i', $disposition, $m)) {
            return $m[1];
        }

        return null;
    }

    private static function file(string $content, string $filename, ?string $type, int $maxSize): UploadedFile
    {
        $size = strlen($content);
        $path = tempnam(sys_get_temp_dir(), 'orvya_up');
        $tooLarge = $maxSize > 0 && $size > $maxSize;
        if (! $tooLarge) {
            file_put_contents($path, $content);
        }
        if (self::$temporary === []) {
            register_shutdown_function(static function (): void {
                foreach (self::$temporary as $tmp) {
                    if (is_file($tmp)) {
                        @unlink($tmp);
                    }
                }
                self::$temporary = [];
            });
        }
        self::$temporary[] = $path;

        return new UploadedFile($path, $filename, $type, $tooLarge ? UPLOAD_ERR_INI_SIZE : UPLOAD_ERR_OK, true);
    }

    /** Aninha como o `$_FILES` do PHP; nome simples repetido vira lista (multer). @param array<string, mixed> $files */
    private static function assign(array &$files, string $name, UploadedFile $file): void
    {
        [$base, $segments] = self::segments($name);
        if ($segments === []) {
            if (! array_key_exists($base, $files)) {
                $files[$base] = $file;
            } elseif (is_array($files[$base]) && array_is_list($files[$base])) {
                $files[$base][] = $file;
            } else {
                $files[$base] = [$files[$base], $file];
            }

            return;
        }
        $node = &$files[$base];
        foreach ($segments as $segment) {
            if (! is_array($node)) {
                $node = [];
            }
            if ($segment === '') {
                $node[] = null;
                $node = &$node[array_key_last($node)];
            } else {
                $node = &$node[$segment];
            }
        }
        $node = $file;
    }

    /** Nome e índices como o PHP os interpreta (ponto e espaço viram sublinhado antes do primeiro `[`). @return array{0: string, 1: list<string>} */
    private static function segments(string $name): array
    {
        $open = strpos($name, '[');
        if ($open === false || $open === 0 || ! preg_match('/^(\[[^\]]*\])+$/D', substr($name, $open))) {
            return [strtr($name, ['.' => '_', ' ' => '_', '[' => '_']), []];
        }
        preg_match_all('/\[([^\]]*)\]/', substr($name, $open), $m);

        return [strtr(substr($name, 0, $open), ['.' => '_', ' ' => '_']), $m[1]];
    }

    public static function iniBytes(string $value): int
    {
        $value = trim($value);
        $number = (int) $value;

        return match (strtolower(substr($value, -1))) {
            'g' => $number * 1024 ** 3,
            'm' => $number * 1024 ** 2,
            'k' => $number * 1024,
            default => $number,
        };
    }
}
