<?php

namespace App\Modules\Ops;

use App\Core\Database\Db;
use App\Models\OutboundMessage;
use App\Models\WebhookEvent;
use App\Modules\Signatures\Pades;
use Illuminate\Support\Carbon;
use RuntimeException;
use Throwable;

/** Alertas de integridade operacional (integrity-metrics.ts). Falha de medição não equivale a estado saudável. */
final class IntegrityMetrics
{
    public const INTEGRITY_METRICS = ['mail_age', 'webhook_age', 'signature_expiry', 'index_failures'];

    /** @return array{latest: bool, window: bool, value: int|float|null} */
    public static function evaluateIntegrityMetric(object $rule, Carbon $now): array
    {
        try {
            $nowMs = $now->getTimestampMs();
            if ($rule->metric === 'mail_age') {
                $row = OutboundMessage::admin()->where('channel', 'EMAIL')->whereIn('status', ['QUEUED', 'SENDING', 'FAILED'])->orderBy('createdAt')->orderBy('id')->first(['createdAt']);
                $value = $row ? max(0, ($nowMs - $row->createdAt->getTimestampMs()) / 60000) : 0;
            } elseif ($rule->metric === 'webhook_age') {
                $row = WebhookEvent::admin()->whereIn('status', ['RECEIVED', 'PROCESSING', 'FAILED'])->orderBy('receivedAt')->orderBy('id')->first(['receivedAt']);
                $value = $row ? max(0, ($nowMs - $row->receivedAt->getTimestampMs()) / 60000) : 0;
            } elseif ($rule->metric === 'signature_expiry') {
                $health = app(Pades::class)->health();
                if (($health['certificateReady'] ?? null) === false) {
                    throw new RuntimeException('Custódia indisponível');
                }
                $value = (Carbon::parse($health['certificateNotAfter'])->getTimestampMs() - $nowMs) / 86400000;
            } elseif ($rule->metric === 'index_failures') {
                // Uma tentativa antiga falha não mantém o alarme após recuperação da série.
                $rows = Db::admin()->select('SELECT DISTINCT ON ("indexCode") "status" FROM "IndexSyncJob" ORDER BY "indexCode" ASC, "startedAt" DESC, "id" DESC');
                $value = count(array_filter($rows, static fn ($r) => $r->status === 'FAILED'));
            } else {
                throw new RuntimeException('Métrica não suportada');
            }
            if (! is_finite((float) $value)) {
                throw new RuntimeException('Medição inválida');
            }
            $latest = $rule->operator === '<' ? $value < $rule->threshold : $value > $rule->threshold;

            return ['latest' => $latest, 'window' => $latest, 'value' => $value];
        } catch (Throwable) {
            return ['latest' => true, 'window' => true, 'value' => null];
        }
    }
}
