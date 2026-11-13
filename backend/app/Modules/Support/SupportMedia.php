<?php

namespace App\Modules\Support;

use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use finfo;
use Illuminate\Support\Str;

/**
 * Arquivos do atendimento: formatos e limites aceitos (os da Cloud API, porte de `WhatsAppChat::MEDIA` do ODSign), o
 * tipo conferido pelo conteúdo e a cópia cifrada (`Crypto::encryptBuffer`) no armazenamento da plataforma, em
 * `platform/support/<conversa>/<in|out>-<id>`.
 */
class SupportMedia
{
    /**
     * Arquivos aceitos (rótulo, tamanho máximo em MB e formatos). O documento fica em 25 MB (limite de envio do Orvya;
     * a Meta aceita até 100 MB).
     */
    public const TYPES = [
        'image' => ['label' => 'Imagem', 'max' => 5, 'mimes' => ['image/jpeg', 'image/png', 'image/webp']],
        'video' => ['label' => 'Vídeo', 'max' => 16, 'mimes' => ['video/mp4', 'video/3gpp']],
        'audio' => ['label' => 'Áudio', 'max' => 16, 'mimes' => ['audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4', 'audio/ogg']],
        'document' => ['label' => 'Documento', 'max' => 25, 'mimes' => ['application/pdf', 'text/plain', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation']],
    ];

    /** Extensão de cada formato aceito (seletor de arquivos e conteúdos que o finfo não identifica sozinho). */
    public const EXTENSIONS = [
        'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp', 'mp4' => 'video/mp4', '3gp' => 'video/3gpp',
        'mp3' => 'audio/mpeg', 'm4a' => 'audio/mp4', 'ogg' => 'audio/ogg', 'opus' => 'audio/ogg', 'aac' => 'audio/aac', 'amr' => 'audio/amr',
        'pdf' => 'application/pdf', 'txt' => 'text/plain', 'doc' => 'application/msword', 'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'xls' => 'application/vnd.ms-excel', 'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'ppt' => 'application/vnd.ms-powerpoint', 'pptx' => 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ];

    /** Outros nomes que os navegadores e o finfo dão aos mesmos formatos. */
    private const ALIASES = ['image/jpg' => 'image/jpeg', 'image/pjpeg' => 'image/jpeg', 'video/3gp' => 'video/3gpp', 'audio/x-m4a' => 'audio/mp4', 'audio/m4a' => 'audio/mp4', 'audio/mp3' => 'audio/mpeg', 'audio/x-mpeg' => 'audio/mpeg', 'audio/x-hx-aac-adts' => 'audio/aac', 'audio/x-aac' => 'audio/aac', 'audio/opus' => 'audio/ogg', 'application/x-pdf' => 'application/pdf'];

    /** Conteúdo que o finfo não distingue (Office em zip ou OLE, binário desconhecido): vale a extensão. */
    private const GENERIC = ['application/zip', 'application/octet-stream', 'application/x-ole-storage', 'application/cdfv2', 'application/vnd.ms-office'];

    /** Maior arquivo recebido que o atendimento baixa do provedor (bytes). */
    public const MAX_DOWNLOAD = 25 * 1024 * 1024;

    /** Maior arquivo enviado pela equipe (o documento; o limite de cada tipo vale antes). */
    public const MAX_UPLOAD = 25 * 1024 * 1024;

    public const TYPE_LABELS = [
        'image' => 'Imagem', 'video' => 'Vídeo', 'audio' => 'Áudio', 'document' => 'Documento', 'sticker' => 'Figurinha',
        'location' => 'Localização', 'contacts' => 'Contato', 'reaction' => 'Reação', 'unsupported' => 'Mensagem não suportada',
    ];

    public function __construct(private StorageService $storage) {}

    /**
     * Tipo da mensagem (image, video, audio, document) e formato pelo conteúdo do arquivo; a extensão só desempata o que
     * o conteúdo não identifica (Office em zip ou OLE, m4a lido como vídeo). Null: o canal não aceita.
     *
     * @return array{0: string, 1: string}|null
     */
    public static function detect(string $contents, string $fileName): ?array
    {
        $ext = strtolower(pathinfo($fileName, PATHINFO_EXTENSION));
        $detected = strtolower((string) (new finfo(FILEINFO_MIME_TYPE))->buffer($contents));
        $mime = self::ALIASES[$detected] ?? $detected;
        if ((in_array($detected, self::GENERIC, true) || ($mime === 'video/mp4' && $ext === 'm4a')) && isset(self::EXTENSIONS[$ext])) {
            $mime = self::EXTENSIONS[$ext];
        }
        foreach (self::TYPES as $type => $def) {
            if (in_array($mime, $def['mimes'], true)) {
                return [$type, $mime];
            }
        }

        return null;
    }

    /** @return array<string, array{label: string, maxMb: int, accept: string}> o que o seletor de arquivos aceita, por tipo */
    public static function rules(): array
    {
        $out = [];
        foreach (self::TYPES as $type => $def) {
            $exts = array_keys(array_intersect(self::EXTENSIONS, $def['mimes']));
            $out[$type] = ['label' => $def['label'], 'maxMb' => $def['max'], 'accept' => implode(',', [...$def['mimes'], ...array_map(static fn ($e) => '.'.$e, $exts)])];
        }

        return $out;
    }

    /** Nome do arquivo como a pessoa vê (sem caminho nem caracteres de controle). */
    public static function fileName(string $original, string $mime): string
    {
        $name = trim((string) preg_replace('/[\x00-\x1F\x7F\/\\\\:*?"<>|]+/u', ' ', basename(str_replace('\\', '/', $original))));
        $ext = array_search($mime, self::EXTENSIONS, true) ?: 'bin';

        return mb_substr($name !== '' && $name !== '.' ? $name : 'arquivo.'.$ext, -120);
    }

    public static function key(string $conversationId, string $direction, string $messageId): string
    {
        return 'platform/support/'.$conversationId.'/'.($direction === 'IN' ? 'in' : 'out').'-'.$messageId;
    }

    /** Guarda a cópia cifrada. */
    public function put(string $key, string $contents): void
    {
        $this->storage->put($key, Crypto::encryptBuffer($contents));
    }

    public function get(string $key): string
    {
        return Crypto::decryptBuffer($this->storage->getBuffer($key));
    }

    public function remove(string $key): void
    {
        $this->storage->remove($key);
    }

    /** Formatos que o navegador mostra na própria página (imagem, vídeo e áudio); o resto só baixa. */
    public static function inline(string $mime): bool
    {
        return in_array($mime, ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/3gpp'], true) || str_starts_with($mime, 'audio/');
    }

    /** Extensão do formato (para o nome do arquivo baixado). */
    public static function extension(string $mime): string
    {
        return array_search($mime, self::EXTENSIONS, true) ?: Str::after($mime, '/');
    }
}
