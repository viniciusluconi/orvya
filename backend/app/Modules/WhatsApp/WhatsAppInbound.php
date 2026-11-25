<?php

namespace App\Modules\WhatsApp;

use App\Core\Jobs\JobsService;
use App\Core\Support\Phone;
use App\Modules\Support\SupportContactsService;
use App\Modules\Support\SupportConversationsService;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Mensagens recebidas no WhatsApp da plataforma (campo "messages" do webhook), com o BSUID e o `id` dos botões e da
 * lista.
 *
 * Cada mensagem entra na conversa pelo núcleo (SupportConversationsService::receive), que responde pela fila. O
 * arquivo recebido vem da Meta pela fila (`whatsapp.media.fetch`), na hora: a Meta só guarda os recebidos por 7 dias.
 * Desde 04/2026 o webhook traz o BSUID (`from_user_id`) e, para quem usa nome de usuário, pode chegar sem o `from`.
 */
class WhatsAppInbound
{
    /** Texto guardado de cada mensagem recebida. */
    public const MAX_TEXT = 1000;

    public function __construct(
        private SupportConversationsService $conversations,
        private SupportContactsService $contacts,
        private WhatsAppChannel $channel,
        private WhatsAppSettings $settings,
        private JobsService $jobs,
    ) {}

    /** @param  array<string, mixed>  $value  valor do campo "messages" (metadata, contacts, messages) */
    public function receive(array $value): void
    {
        $phoneId = is_string($value['metadata']['phone_number_id'] ?? null) ? $value['metadata']['phone_number_id'] : null;
        $contacts = array_values(array_filter((array) ($value['contacts'] ?? []), 'is_array'));
        foreach ((array) ($value['messages'] ?? []) as $message) {
            if (! is_array($message)) {
                continue;
            }
            try {
                $this->store($message, $phoneId, $contacts);
            } catch (Throwable $e) {
                // Uma mensagem com problema não derruba as demais do lote. O texto nunca vai para o log.
                $wamid = is_string($message['id'] ?? null) ? $message['id'] : null;
                $this->settings->recordFailure('messages', $wamid, $e->getMessage());
                Log::warning('WhatsApp: mensagem recebida não gravada', ['wamid' => $wamid, 'error' => $e->getMessage()]);
            }
        }
    }

    /**
     * @param  array<string, mixed>  $msg
     * @param  list<array<string, mixed>>  $contacts  contatos do evento (perfil, wa_id, user_id e nome de usuário)
     */
    private function store(array $msg, ?string $phoneId, array $contacts): void
    {
        $wamid = is_string($msg['id'] ?? null) && $msg['id'] !== '' ? $msg['id'] : null;
        $from = is_scalar($msg['from'] ?? null) ? (string) preg_replace('/\D+/', '', (string) $msg['from']) : '';
        $bsuid = is_string($msg['from_user_id'] ?? null) && MetaClient::isBsuid($msg['from_user_id']) ? $msg['from_user_id'] : null;
        $profile = $this->profile($contacts, $from, $bsuid);
        $bsuid ??= is_string($profile['user_id'] ?? null) && MetaClient::isBsuid($profile['user_id']) ? $profile['user_id'] : null;
        if (! $wamid || ($from === '' && ! $bsuid)) {
            return;
        }
        $type = is_string($msg['type'] ?? null) ? mb_substr($msg['type'], 0, 20) : 'unknown';
        if ($type === 'system') {
            $this->system($msg, $bsuid);
        }
        $phone = $from !== '' ? Phone::fromWaId($from) : null;
        $key = $this->channel->keyFor($phone, $bsuid);
        if (! $key) {
            return;
        }
        $interactive = $this->interactive($type, $msg);
        $m = $this->conversations->receive(WhatsAppChannel::KEY, $key, [
            'phone' => $phone,
            'bsuid' => $bsuid,
            'waId' => $from !== '' ? $from : null,
            'username' => is_string($profile['profile']['username'] ?? null) ? $profile['profile']['username'] : null,
            'profileName' => is_string($profile['profile']['name'] ?? null) ? $profile['profile']['name'] : null,
        ], [
            'wamid' => mb_substr($wamid, 0, 200),
            'type' => $type,
            'body' => $this->text($type, $msg),
            'media' => $media = $this->media($type, $msg),
            'interactive' => $interactive,
            'contextWamid' => is_string($msg['context']['id'] ?? null) ? mb_substr($msg['context']['id'], 0, 200) : null,
            'phoneNumberId' => $phoneId,
            'waId' => $from !== '' ? $from : null,
            'bsuid' => $bsuid,
        ]);
        if ($m && ! empty($media['id'])) {
            try {
                $this->jobs->enqueue('whatsapp.media.fetch', ['messageId' => $m->id], ['jobId' => 'wa-media-'.$m->id, 'attempts' => 3, 'backoff' => ['type' => 'exponential', 'delay' => 60000]]);
            } catch (Throwable $e) {
                Log::warning('WhatsApp: download do arquivo recebido não enfileirado', ['message' => $m->id, 'error' => $e->getMessage()]);
            }
        }
    }

    /**
     * Contato do evento que corresponde à mensagem (pelo número ou pelo BSUID).
     *
     * @param  list<array<string, mixed>>  $contacts
     * @return array<string, mixed>
     */
    private function profile(array $contacts, string $from, ?string $bsuid): array
    {
        foreach ($contacts as $c) {
            $wa = is_scalar($c['wa_id'] ?? null) ? (string) preg_replace('/\D+/', '', (string) $c['wa_id']) : '';
            if (($from !== '' && $wa === $from) || ($bsuid && ($c['user_id'] ?? null) === $bsuid)) {
                return $c;
            }
        }

        return $contacts[0] ?? [];
    }

    /** A pessoa trocou de número ou de BSUID (mensagem de sistema): o BSUID novo fica no mesmo contato. */
    private function system(array $msg, ?string $bsuid): void
    {
        $system = is_array($msg['system'] ?? null) ? $msg['system'] : [];
        $previous = is_string($system['previous_user_id'] ?? null) ? $system['previous_user_id'] : null;
        $current = is_string($system['user_id'] ?? null) ? $system['user_id'] : $bsuid;
        if (in_array($system['type'] ?? null, ['user_changed_number', 'user_changed_user_id'], true) && $previous && $current && MetaClient::isBsuid($previous) && MetaClient::isBsuid($current)) {
            $this->contacts->changeBsuid($previous, $current);
        }
    }

    /** Texto da mensagem; arquivo: a legenda ou o nome do documento. */
    private function text(string $type, array $msg): ?string
    {
        $m = is_array($msg[$type] ?? null) ? $msg[$type] : [];
        $text = match ($type) {
            'text' => $m['body'] ?? null,
            'button' => $m['text'] ?? $m['payload'] ?? null,
            'interactive' => $m['button_reply']['title'] ?? $m['list_reply']['title'] ?? null,
            'image', 'video', 'document' => $m['caption'] ?? ($type === 'document' ? ($m['filename'] ?? null) : null),
            'location' => trim(((string) ($m['name'] ?? '')).' '.((string) ($m['address'] ?? ''))) ?: null,
            'contacts' => $msg['contacts'][0]['name']['formatted_name'] ?? null,
            'reaction' => $m['emoji'] ?? null,
            'system' => $m['body'] ?? null,
            default => null,
        };

        return is_string($text) && trim($text) !== '' ? mb_substr(trim($text), 0, self::MAX_TEXT) : null;
    }

    /**
     * Mensagem que a Cloud API não repassa (`unsupported`): a Meta manda só o tipo (`unsupported.type`: interactive,
     * button, list, hsm, edit, poll_creation…) e o código do erro (131051 tipo não suportado; 131060 indisponível), sem o
     * conteúdo. É o que chega, por exemplo, quando outra empresa envia um modelo ou mensagem com botões para o número.
     *
     * @return array{unsupported: string|null, code: string|null}
     */
    private static function unsupported(array $msg): array
    {
        $kind = $msg['unsupported']['type'] ?? null;
        $code = $msg['errors'][0]['code'] ?? null;

        return ['unsupported' => is_string($kind) && $kind !== '' ? mb_substr($kind, 0, 30) : null, 'code' => is_scalar($code) ? mb_substr((string) $code, 0, 10) : null];
    }

    /**
     * Botão de modelo (`button`: payload e texto) ou de mensagem interativa (`button_reply`/`list_reply`: id e título);
     * na mensagem não suportada, o tipo que a Meta informa.
     *
     * @return array<string, string|null>|null
     */
    private function interactive(string $type, array $msg): ?array
    {
        if ($type === 'unsupported') {
            return self::unsupported($msg);
        }
        if ($type === 'button' && is_array($msg['button'] ?? null)) {
            return ['type' => 'button', 'id' => is_string($msg['button']['payload'] ?? null) ? mb_substr($msg['button']['payload'], 0, 256) : null, 'title' => is_string($msg['button']['text'] ?? null) ? mb_substr($msg['button']['text'], 0, 60) : null];
        }
        if ($type !== 'interactive' || ! is_array($msg['interactive'] ?? null)) {
            return null;
        }
        $kind = (string) ($msg['interactive']['type'] ?? '');
        $reply = is_array($msg['interactive'][$kind] ?? null) ? $msg['interactive'][$kind] : [];

        return ['type' => mb_substr($kind, 0, 20), 'id' => is_string($reply['id'] ?? null) ? mb_substr($reply['id'], 0, 256) : null, 'title' => is_string($reply['title'] ?? null) ? mb_substr($reply['title'], 0, 60) : null];
    }

    /**
     * Arquivo recebido (id na Meta, formato, nome do documento e se o áudio é mensagem de voz) e a localização.
     *
     * @return array<string, mixed>|null
     */
    private function media(string $type, array $msg): ?array
    {
        $m = is_array($msg[$type] ?? null) ? $msg[$type] : [];
        $text = static fn (string $key) => is_string($m[$key] ?? null) && trim($m[$key]) !== '' ? mb_substr(trim($m[$key]), 0, 200) : null;

        return match ($type) {
            'image', 'video', 'audio', 'document', 'sticker' => $text('id') ? array_filter(['type' => $type, 'id' => $text('id'), 'mime' => $text('mime_type'), 'name' => $type === 'document' ? $text('filename') : null, 'voice' => $type === 'audio' && ! empty($m['voice']) ? true : null], static fn ($v) => $v !== null) : null,
            'location' => is_numeric($m['latitude'] ?? null) && is_numeric($m['longitude'] ?? null) ? array_filter(['type' => 'location', 'lat' => (float) $m['latitude'], 'lng' => (float) $m['longitude'], 'name' => $text('name')], static fn ($v) => $v !== null) : null,
            default => null,
        };
    }
}
