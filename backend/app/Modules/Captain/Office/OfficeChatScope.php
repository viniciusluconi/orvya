<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Models\CaptainChat;
use App\Models\CaptainChatMessage;

/**
 * A conversa em que o Assistente está respondendo, para as ferramentas que usam os arquivos dela: os anexos que a pessoa
 * mandou e os arquivos que o Assistente entregou (peças, boletos, documentos assinados), inclusive os desta mesma
 * resposta, que ainda não foram gravados. {@see OfficeChat} entra na conversa antes de responder; fora do chat (tarefas,
 * Playground) não há conversa e não há arquivos.
 *
 * Os arquivos ficam cifrados no armazenamento do escritório (`captain-chat`), como gravados por
 * {@see OfficeChatAttachments} e {@see OfficeDocuments}.
 */
final class OfficeChatScope
{
    private static ?string $chatId = null;

    /** @var list<array<string, mixed>> Cartões da resposta em andamento (a referência ao estado do chat). */
    private static array $pending = [];

    /** @param list<array<string, mixed>> $proposals os cartões da resposta, por referência */
    public static function enter(string $chatId, array &$proposals): void
    {
        self::$chatId = $chatId;
        self::$pending = &$proposals;
    }

    public static function chatId(): ?string
    {
        return self::$chatId;
    }

    /**
     * Arquivos da conversa, do mais recente para o mais antigo.
     *
     * @return list<array{name: string, mime: string, key: string, size: int, origin: string, card: ?array<string, mixed>, documentId: ?string}>
     */
    public static function files(): array
    {
        if (self::$chatId === null || Ctx::userId() === null) {
            return [];
        }
        $out = [];
        $add = static function (array $f, string $origin, ?array $card = null) use (&$out): void {
            $key = (string) ($f['key'] ?? '');
            $name = (string) ($f['name'] ?? '');
            if ($key === '' || $name === '' || ! self::ownKey($key) || isset($out[$key])) {
                return;
            }
            $mime = (string) ($f['mime'] ?? '');
            $out[$key] = ['name' => $name, 'mime' => $mime, 'key' => $key, 'size' => (int) ($f['size'] ?? 0), 'origin' => $origin, 'card' => $card, 'documentId' => is_string($f['documentId'] ?? null) ? $f['documentId'] : null];
        };
        foreach (array_reverse(self::$pending) as $p) {
            foreach (is_array($p['files'] ?? null) ? array_reverse($p['files']) : [] as $f) {
                $add($f, 'gerado', $p);
            }
        }
        $chat = CaptainChat::query()->where('id', self::$chatId)->where('userId', Ctx::userId())->first(['id']);
        if ($chat === null) {
            return array_values($out);
        }
        $messages = CaptainChatMessage::query()->where('chatId', $chat->id)->latest('createdAt')->limit(200)->get(['role', 'parts', 'proposals']);
        foreach ($messages as $m) {
            if ($m->role === 'USER') {
                foreach (array_reverse(OfficeChatAttachments::of($m->parts)) as $a) {
                    $add($a, 'anexo');
                }

                continue;
            }
            foreach (is_array($m->proposals) ? array_reverse($m->proposals) : [] as $p) {
                foreach (is_array($p['files'] ?? null) ? array_reverse($p['files']) : [] as $f) {
                    $add($f, 'gerado', $p);
                }
            }
        }

        return array_values($out);
    }

    /** Chave de um arquivo do chat deste escritório (as outras não são lidas). */
    public static function ownKey(string $key): bool
    {
        return Ctx::tenantId() !== null && str_starts_with($key, 'tenants/'.Ctx::tenantId().'/captain-chat/') && ! str_contains($key, '..');
    }
}
