<?php

namespace App\Modules\Superadmin;

use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Core\Services\SettingsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Aplica os prazos de `retention` em lotes pequenos. Nunca toca em linha ainda em processamento:
 * WebhookEvent pendente ou FAILED e e-mail com tentativas restantes. OutboundMessage segue `webhookDays`.
 */
class RetentionService
{
    private const BATCH = 1000;

    private const MAX_BATCHES = 200;

    private const DEFAULTS = ['auditDays' => 730, 'webhookDays' => 180];

    private const SESSION_GRACE_DAYS = 30;

    public function __construct(private SettingsService $settings, private AuditService $audit) {}

    /** @param callable(): int $run */
    private function drain(callable $run): int
    {
        $total = 0;
        for ($batch = 0; $batch < self::MAX_BATCHES; $batch++) {
            $removed = $run();
            $total += $removed;
            if ($removed < self::BATCH) {
                break;
            }
        }

        return $total;
    }

    public function purge(?Carbon $now = null): array
    {
        // As colunas de data no PostgreSQL são comparadas em UTC; o parâmetro SQL não inclui o fuso.
        $now = ($now ?? Carbon::now())->copy()->utc();
        $this->settings->invalidate('retention');
        $days = $this->settings->get('retention', []);
        if (! is_array($days)) {
            throw new \UnexpectedValueException('Configuração de retenção inválida; expurgo suspenso.');
        }
        $days += self::DEFAULTS;
        foreach (['webhookDays' => 14, 'auditDays' => 180] as $key => $min) {
            if (filter_var($days[$key], FILTER_VALIDATE_INT, ['options' => ['min_range' => $min, 'max_range' => 3650]]) === false) {
                throw new \UnexpectedValueException("Prazo de retenção inválido ($key); expurgo suspenso.");
            }
        }
        $webhookBefore = $now->copy()->subDays((int) $days['webhookDays']);
        $sessionBefore = $now->copy()->subDays(self::SESSION_GRACE_DAYS);
        $auditBefore = $now->copy()->subDays((int) $days['auditDays']);
        $limit = self::BATCH;
        $db = Db::admin();
        $steps = [
            'webhookEvents' => fn () => $db->delete("DELETE FROM \"WebhookEvent\" WHERE id IN (SELECT id FROM \"WebhookEvent\" WHERE \"receivedAt\" < ? AND status NOT IN ('RECEIVED', 'PROCESSING', 'FAILED') LIMIT $limit FOR UPDATE SKIP LOCKED)", [$webhookBefore]),
            'outboundMessages' => fn () => $db->delete("DELETE FROM \"OutboundMessage\" WHERE id IN (SELECT id FROM \"OutboundMessage\" WHERE \"createdAt\" < ? AND (status IN ('SENT', 'CANCELED') OR (status = 'FAILED' AND attempts >= 5)) LIMIT $limit FOR UPDATE SKIP LOCKED)", [$webhookBefore]),
            'sessions' => fn () => $db->delete("DELETE FROM \"Session\" WHERE id IN (SELECT id FROM \"Session\" WHERE \"expiresAt\" < ? LIMIT $limit FOR UPDATE SKIP LOCKED)", [$sessionBefore]),
        ];
        if (config('orvya.audit_log_purge_enabled')) {
            $steps['auditLogs'] = fn () => $db->delete("DELETE FROM \"AuditLog\" WHERE id IN (SELECT id FROM \"AuditLog\" WHERE \"createdAt\" < ? LIMIT $limit FOR UPDATE SKIP LOCKED)", [$auditBefore]);
        }
        $removed = [];
        $failed = 0;
        foreach ($steps as $name => $step) {
            try {
                $removed[$name] = $this->drain($step);
            } catch (Throwable $e) {
                $failed++;
                Log::error("retention.purge: falha em $name: {$e->getMessage()}");
            }
        }
        if (array_filter($removed)) {
            $this->audit->log(['action' => 'retention.purge', 'entity' => 'Retention', 'after' => $removed, 'tenantId' => null]);
        }

        return $removed + ['failed' => $failed];
    }
}
