<?php

namespace App\Modules\Support\Inbox;

use App\Core\Jobs\JobsService;
use App\Models\PushDevice;
use App\Models\SupportContact;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Modules\Alerts\ApnsClient;
use App\Modules\Alerts\FcmClient;
use App\Modules\Support\SupportMedia;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/**
 * Push das respostas do suporte no chat do app (Fase 2 das caixas de website): a resposta da equipe ou do Captain numa
 * conversa de widget cujo contato é um usuário do Orvya confirmado pelo HMAC (caixa com "o identificador é o usuário
 * do Orvya") vira push nos aparelhos dele. O toque abre o chat do suporte (`supportChat: 1` e `link`, contrato dos
 * apps em OrvyaKit/Push e no Android em push/). Sem APNs nem FCM, nada é enfileirado.
 */
class WidgetPush
{
    public const JOB = 'push.widget.send';

    private const BODY_MAX = 180;

    private const MAX_AGE_MINUTES = 30;

    public function __construct(private JobsService $jobs, private ApnsClient $apns, private FcmClient $fcm) {}

    private function enabled(): bool
    {
        return $this->apns->configured() || $this->fcm->configured();
    }

    public function queue(SupportConversation $c, SupportMessage $m): void
    {
        if (! $this->enabled() || $m->direction !== 'OUT' || ! in_array($m->author, ['TEAM', 'AI'], true)) {
            return;
        }
        try {
            $this->jobs->enqueue(self::JOB, ['conversationId' => $c->id, 'messageId' => $m->id], [
                'jobId' => 'widget-push-'.$m->id,
                'attempts' => 3,
                'backoff' => ['type' => 'exponential', 'delay' => 10_000],
                'removeOnComplete' => ['age' => 3600],
                'removeOnFail' => ['age' => 86400],
            ]);
        } catch (Throwable $e) {
            Log::warning('Push do chat do suporte não enfileirado: '.$e->getMessage());
        }
    }

    /** Usuário do Orvya da conversa (só com a identidade confirmada pelo HMAC). */
    public static function userOf(SupportConversation $c): ?string
    {
        $contact = SupportContact::admin()->where('id', $c->contactId)->first(['id', 'userId', 'userLink']);

        return $contact && $contact->userId && in_array($contact->userLink, ['WIDGET', 'VERIFIED'], true) ? $contact->userId : null;
    }

    /**
     * Job `push.widget.send`.
     *
     * @param  array{conversationId: string, messageId: string}  $data
     * @return array{sent: int, removed: int}
     */
    public function sendJob(array $data): array
    {
        $result = ['sent' => 0, 'removed' => 0];
        $m = SupportMessage::admin()->where('id', (string) $data['messageId'])->first();
        if (! $m || $m->direction !== 'OUT' || $m->status === 'failed' || $m->createdAt->lt(Carbon::now()->subMinutes(self::MAX_AGE_MINUTES))) {
            return $result;
        }
        // Já lida no widget aberto: o push seria repetido.
        if ($m->status === 'read') {
            return $result;
        }
        $c = SupportConversation::admin()->where('id', $m->conversationId)->first();
        $userId = $c && $c->channel === WebsiteChannel::KEY ? self::userOf($c) : null;
        if (! $userId) {
            return $result;
        }
        $devices = PushDevice::admin()->where('userId', $userId)
            ->whereHas('session', static fn ($s) => $s->whereNull('revokedAt')->whereNull('impersonatedBy')->where('absoluteExpiresAt', '>', Carbon::now()))
            ->get(['id', 'token', 'environment', 'platform', 'sessionId']);
        [$title, $body] = self::text($m);
        $retry = null;
        foreach ($devices as $device) {
            if ($device->platform === 'ANDROID') {
                if (! $this->fcm->configured()) {
                    continue;
                }
                try {
                    $outcome = $this->fcm->send($device->token, ['kind' => 'support.chat', 'supportChat' => '1', 'messageId' => $m->id, 'title' => $title, 'body' => $body, 'userId' => $userId]);
                    if ($outcome === 'removed') {
                        PushDevice::admin()->where('id', $device->id)->where('token', $device->token)->delete();
                        $result['removed']++;
                    } else {
                        $result['sent']++;
                    }
                } catch (Throwable) {
                    $retry = 'Falha no envio pelo FCM.';
                }

                continue;
            }
            if (! $this->apns->configured()) {
                continue;
            }
            $response = $this->apns->send($device->environment, $device->token, [
                'aps' => ['alert' => ['title' => $title, 'body' => $body], 'sound' => 'default', 'thread-id' => 'support-chat'],
                'link' => '/app/support?chat=1',
                'supportChat' => 1,
            ], $m->id);
            $status = $response['status'];
            if ($status === 200) {
                $result['sent']++;
            } elseif ($status === 410 || ($status === 400 && in_array($response['reason'], ['BadDeviceToken', 'DeviceTokenNotForTopic'], true))) {
                PushDevice::admin()->where('id', $device->id)->where('token', $device->token)->delete();
                $result['removed']++;
            } elseif ($status === 429 || $status >= 500 || in_array($response['reason'], ['ExpiredProviderToken', 'InvalidProviderToken'], true)) {
                $retry = "APNs respondeu $status".($response['reason'] ? " ({$response['reason']})" : '');
            }
        }
        if ($retry !== null) {
            throw new RuntimeException($retry);
        }

        return $result;
    }

    /** @return array{0: string, 1: string} título e texto do push */
    public static function text(SupportMessage $m): array
    {
        $title = $m->author === 'AI' ? 'Captain · Suporte Orvya' : 'Suporte Orvya';
        $body = trim((string) preg_replace('/\s+/u', ' ', (string) ($m->body ?? '')));
        if ($body === '') {
            $body = SupportMedia::TYPE_LABELS[$m->type] ?? 'Nova mensagem';
        }
        if (mb_strlen($body) > self::BODY_MAX) {
            $body = rtrim(mb_substr($body, 0, self::BODY_MAX - 1)).'…';
        }

        return [$title, $body];
    }
}
