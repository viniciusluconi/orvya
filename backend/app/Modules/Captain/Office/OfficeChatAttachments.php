<?php

namespace App\Modules\Captain\Office;

use App\Core\Errors\Errors;
use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use Throwable;

/**
 * Arquivos anexados a uma mensagem do chat do Assistente (colados da área de transferência ou escolhidos no "+").
 *
 * - Imagens (PNG, JPEG, WebP, GIF) e PDFs vão ao modelo como conteúdo próprio (o Claude e a API Responses leem os dois);
 * - arquivos de texto (TXT, Markdown, CSV, JSON, XML) entram no texto da pergunta, cortados num tamanho seguro;
 * - os arquivos ficam cifrados (`Crypto::encryptBuffer`) no armazenamento do escritório e a mensagem guarda só nome, tipo, tamanho e a chave (em `parts`),
 *   para "Refazer" mandar o mesmo arquivo de novo. Mensagens antigas citam o nome dos anexos no histórico.
 */
final class OfficeChatAttachments
{
    public const MAX_FILES = 4;

    public const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

    public const PDF_TYPE = 'application/pdf';

    public const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv', 'application/json', 'text/xml', 'application/xml'];

    private const MAX_IMAGE = 5 * 1024 * 1024;

    private const MAX_PDF = 10 * 1024 * 1024;

    private const MAX_TEXT = 1024 * 1024;

    private const MAX_TOTAL = 20 * 1024 * 1024;

    /** Caracteres de cada arquivo de texto que entram na pergunta. */
    private const TEXT_CHARS = 30000;

    public function __construct(private StorageService $storage) {}

    /** Tipos aceitos, para a validação do corpo e para o seletor de arquivos do app. */
    public static function types(): array
    {
        return [...self::IMAGE_TYPES, self::PDF_TYPE, ...self::TEXT_TYPES];
    }

    /**
     * Confere e decodifica os anexos do corpo da mensagem.
     *
     * @param  list<array{name: string, type: string, data: string}>  $in
     * @return list<array{name: string, mime: string, bytes: string}>
     */
    public function parse(array $in): array
    {
        if (count($in) > self::MAX_FILES) {
            throw Errors::field('attachments', 'Anexe até '.self::MAX_FILES.' arquivos por mensagem.');
        }
        $out = [];
        $total = 0;
        foreach ($in as $file) {
            $name = self::cleanName((string) ($file['name'] ?? ''));
            $mime = strtolower(trim((string) ($file['type'] ?? '')));
            $bytes = base64_decode((string) ($file['data'] ?? ''), true);
            if ($bytes === false || $bytes === '') {
                throw Errors::field('attachments', "Não foi possível ler «{$name}».");
            }
            if (! in_array($mime, self::types(), true)) {
                throw Errors::field('attachments', "«{$name}»: envie imagens (PNG, JPEG, WebP, GIF), PDF ou arquivos de texto.");
            }
            $size = strlen($bytes);
            $max = in_array($mime, self::IMAGE_TYPES, true) ? self::MAX_IMAGE : ($mime === self::PDF_TYPE ? self::MAX_PDF : self::MAX_TEXT);
            if ($size > $max) {
                throw Errors::field('attachments', "«{$name}» passa de ".intdiv($max, 1024 * 1024).' MB.');
            }
            // O conteúdo precisa ser o que o tipo diz: o modelo recusa uma imagem que não é imagem.
            if (! self::matches($mime, $bytes)) {
                throw Errors::field('attachments', "«{$name}» não é um arquivo válido do tipo informado.");
            }
            $total += $size;
            if ($total > self::MAX_TOTAL) {
                throw Errors::field('attachments', 'Os anexos passam de '.intdiv(self::MAX_TOTAL, 1024 * 1024).' MB juntos.');
            }
            $out[] = ['name' => $name, 'mime' => $mime, 'bytes' => $bytes];
        }

        return $out;
    }

    /**
     * Guarda os arquivos e devolve o que fica na mensagem.
     *
     * @param  list<array{name: string, mime: string, bytes: string}>  $files
     * @return list<array{type: 'attachment', name: string, mime: string, size: int, key: string}>
     */
    public function store(?string $tenantId, array $files): array
    {
        $parts = [];
        foreach ($files as $file) {
            $key = $this->storage->key($tenantId, 'captain-chat', $file['name']);
            $this->storage->put($key, Crypto::encryptBuffer($file['bytes']));
            $parts[] = ['type' => 'attachment', 'name' => $file['name'], 'mime' => $file['mime'], 'size' => strlen($file['bytes']), 'key' => $key];
        }

        return $parts;
    }

    /**
     * Lê de volta os anexos guardados de uma mensagem (para "Refazer"). Um arquivo que sumiu do armazenamento fica de fora.
     *
     * @return list<array{name: string, mime: string, bytes: string}>
     */
    public function load(mixed $parts): array
    {
        $out = [];
        foreach (self::of($parts) as $p) {
            try {
                $out[] = ['name' => (string) $p['name'], 'mime' => (string) $p['mime'], 'bytes' => Crypto::decryptBuffer($this->storage->getBuffer((string) $p['key']))];
            } catch (Throwable) {
                continue;
            }
        }

        return $out;
    }

    /** Apaga os arquivos das mensagens (conversa excluída). Falha no armazenamento não impede a exclusão. */
    public function remove(iterable $partsList): void
    {
        foreach ($partsList as $parts) {
            foreach (self::of($parts) as $p) {
                try {
                    $this->storage->remove((string) $p['key']);
                } catch (Throwable) {
                    continue;
                }
            }
        }
    }

    /**
     * Separa o que vai ao modelo: imagens e PDFs como conteúdo próprio, e o texto dos arquivos de texto para a pergunta.
     *
     * @param  list<array{name: string, mime: string, bytes: string}>  $files
     * @return array{blocks: list<array{name: string, mime: string, data: string}>, text: string}
     */
    public static function forModel(array $files): array
    {
        $blocks = [];
        $text = '';
        foreach ($files as $file) {
            if (in_array($file['mime'], self::TEXT_TYPES, true)) {
                $body = mb_convert_encoding($file['bytes'], 'UTF-8', 'UTF-8');
                $cut = mb_strlen($body) > self::TEXT_CHARS ? mb_substr($body, 0, self::TEXT_CHARS)."\n[… arquivo cortado]" : $body;
                $text .= "\n\n[Arquivo anexado «{$file['name']}»]\n```\n{$cut}\n```";

                continue;
            }
            $blocks[] = ['name' => $file['name'], 'mime' => $file['mime'], 'data' => base64_encode($file['bytes'])];
        }

        return ['blocks' => $blocks, 'text' => $text];
    }

    /**
     * Os anexos guardados numa lista de `parts`.
     *
     * @return list<array{type: 'attachment', name: string, mime: string, size: int, key: string}>
     */
    public static function of(mixed $parts): array
    {
        return array_values(array_filter(is_array($parts) ? $parts : [], static fn ($p) => is_array($p) && ($p['type'] ?? null) === 'attachment' && isset($p['key'], $p['name'], $p['mime'])));
    }

    /** `parts` para a tela: sem a chave do armazenamento e sem o que é só do servidor, a página aberta (`page`) e a memória do trabalho (`memory`). */
    public static function view(mixed $parts): array
    {
        return array_map(static function ($p) {
            if (is_array($p) && ($p['type'] ?? null) === 'attachment') {
                unset($p['key']);
            }

            return $p;
        }, array_values(array_filter(is_array($parts) ? $parts : [], static fn ($p) => ! is_array($p) || ! in_array($p['type'] ?? null, ['page', OfficeChatMemory::TYPE], true))));
    }

    private static function cleanName(string $name): string
    {
        $name = trim(preg_replace('/[\x00-\x1F\x7F\/\\\\]+/u', ' ', $name) ?? '');

        return mb_substr($name !== '' ? $name : 'arquivo', 0, 120);
    }

    private static function matches(string $mime, string $bytes): bool
    {
        return match ($mime) {
            'image/png' => str_starts_with($bytes, "\x89PNG\r\n\x1A\n"),
            'image/jpeg' => str_starts_with($bytes, "\xFF\xD8\xFF"),
            'image/gif' => str_starts_with($bytes, 'GIF87a') || str_starts_with($bytes, 'GIF89a'),
            'image/webp' => str_starts_with($bytes, 'RIFF') && substr($bytes, 8, 4) === 'WEBP',
            self::PDF_TYPE => str_starts_with($bytes, '%PDF-'),
            // Texto: UTF-8 válido e sem bytes nulos (um binário renomeado para .txt fica de fora).
            default => ! str_contains($bytes, "\0") && mb_check_encoding($bytes, 'UTF-8'),
        };
    }
}
