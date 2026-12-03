<?php

namespace App\Modules\Support;

use App\Core\Jobs\JobsService;
use App\Models\PushDevice;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Modules\Alerts\ApnsClient;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/**
 * Push das mensagens do Atendimento no app do iPhone (APNs): cada mensagem recebida que fica para a equipe vira um push
 * nos aparelhos de quem atende. Conversa com alguém da equipe atribuído avisa só essa pessoa; sem ninguém, quem pode
 * responder no Atendimento (os mesmos destinatários do aviso por e-mail, sem o agrupamento de 30 min). O toque abre a
 * conversa (`link` e `supportConversationId`, contrato do app em OrvyaKit/Sources/OrvyaKit/Push). Sem a chave do APNs,
 * nada é enfileirado; falha aqui nunca atrapalha a resposta à mensagem.
 */
class SupportPush
{
    public const JOB = 'push.support.send';

    private const BODY_MAX = 180;

    /** Mensagem mais antiga que isto (fila parada) não vira push: já chegaria fora de hora. */
    private const MAX_AGE_MINUTES = 30;

    public function __construct(private JobsService $jobs, private ApnsClient $apns) {}

    public function queue(SupportConversation $c, SupportMessage $m): void
    {
        if (! $this->apns->configured() || $m->direction !== 'IN') {
            return;
        }
        try {
            $this->jobs->enqueue(self::JOB, ['conversationId' => $c->id, 'messageId' => $m->id], [
                'jobId' => 'support-push-'.$m->id,
                'attempts' => 3,
                'backoff' => ['type' => 'exponential', 'delay' => 10_000],
                'removeOnComplete' => ['age' => 3600],
                'removeOnFail' => ['age' => 86400],
            ]);
        } catch (Throwable $e) {
            Log::warning('Push do Atendimento não enfileirado: '.$e->getMessage());
        }
    }

    /** @return list<string> ids de quem recebe o push desta conversa */
    public static function recipientIds(SupportConversation $c): array
    {
        $team = SupportNotifier::recipientIds();
        if ($c->mode === 'HUMAN' && $c->assignedToId) {
            return in_array($c->assignedToId, $team, true) ? [$c->assignedToId] : [];
        }

        return $team;
    }

    /**
     * Job `push.support.send`.
     *
     * @param  array{conversationId: string, messageId: string}  $data
     * @return array{sent: int, removed: int}
     */
    public function sendJob(array $data): array
    {
        $result = ['sent' => 0, 'removed' => 0];
        if (! $this->apns->configured()) {
            return $result;
        }
        $m = SupportMessage::admin()->where('id', (string) $data['messageId'])->first();
        if (! $m || $m->direction !== 'IN' || $m->createdAt->lt(Carbon::now()->subMinutes(self::MAX_AGE_MINUTES))) {
            return $result;
        }
        $c = SupportConversation::admin()->with('contact')->where('id', $m->conversationId)->first();
        if (! $c) {
            return $result;
        }
        $ids = self::recipientIds($c);
        if ($ids === []) {
            return $result;
        }
        $devices = PushDevice::admin()->whereIn('userId', $ids)->where('platform', 'IOS')
            ->whereHas('session', static fn ($s) => $s->whereNull('revokedAt')->whereNull('impersonatedBy')->where('absoluteExpiresAt', '>', Carbon::now()))
            ->get(['id', 'token', 'environment']);
        $payload = $this->payload($c, $m);
        $retry = null;
        foreach ($devices as $device) {
            $response = $this->apns->send($device->environment, $device->token, $payload, $m->id);
            $status = $response['status'];
            if ($status === 200) {
                $result['sent']++;
            } elseif ($status === 410 || ($status === 400 && in_array($response['reason'], ['BadDeviceToken', 'DeviceTokenNotForTopic'], true))) {
                PushDevice::admin()->where('id', $device->id)->where('token', $device->token)->delete();
                $result['removed']++;
            } elseif ($status === 429 || $status >= 500 || in_array($response['reason'], ['ExpiredProviderToken', 'InvalidProviderToken'], true)) {
                $retry = "APNs respondeu $status".($response['reason'] ? " ({$response['reason']})" : '');
            } else {
                Log::warning("Push do Atendimento recusado pelo APNs: $status ".($response['reason'] ?? ''));
            }
        }
        if ($retry !== null) {
            // Nova tentativa do job inteiro: quem já recebeu ganha o mesmo push, que substitui o anterior (apns-collapse-id).
            throw new RuntimeException($retry);
        }

        return $result;
    }

    /** @return array<string, mixed> */
    private function payload(SupportConversation $c, SupportMessage $m): array
    {
        $title = $c->contact ? SupportContactsService::title($c->contact, null) : 'Atendimento';
        $body = trim((string) preg_replace('/\s+/u', ' ', (string) ($m->body ?? '')));
        if ($body === '') {
            $body = SupportMedia::TYPE_LABELS[$m->type] ?? 'Nova mensagem';
        }
        if (mb_strlen($body) > self::BODY_MAX) {
            $body = rtrim(mb_substr($body, 0, self::BODY_MAX - 1)).'…';
        }

        return [
            'aps' => [
                'alert' => ['title' => mb_strimwidth($title, 0, 120, '…'), 'subtitle' => 'Atendimento', 'body' => $body],
                'sound' => 'default',
                'thread-id' => 'support-'.$c->id,
            ],
            'link' => '/superadmin/support?conversation='.$c->id,
            'supportConversationId' => $c->id,
        ];
    }
}
