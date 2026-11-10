<?php

namespace App\Core\Services;

use App\Core\Context\Ctx;
use App\Core\Database\Casts\DecimalValue;
use App\Models\AuditLog;
use DateTimeInterface;
use Illuminate\Contracts\Support\Arrayable;
use Illuminate\Support\Carbon;

/** Trilha de auditoria. Em transação de escritório, informe a conexão 'pgsql' para gravar no mesmo commit. */
class AuditService
{
    private const SECRET_KEYS = '/pass(word)?|secret|token|apiKey|key(Enc)?$|hash/i';

    /** Remove segredos de snapshots antes de gravar. */
    public static function redact(mixed $value): mixed
    {
        if ($value === null) {
            return null;
        }
        if ($value instanceof DateTimeInterface) {
            return Carbon::instance($value)->utc()->format('Y-m-d\TH:i:s.v\Z');
        }
        if ($value instanceof Arrayable) {
            $value = $value->toArray();
        }
        if (is_object($value)) {
            $value = get_object_vars($value);
        }
        if (is_array($value)) {
            $out = [];
            foreach ($value as $key => $item) {
                $out[$key] = is_string($key) && preg_match(self::SECRET_KEYS, $key) ? '[REDACTED]' : self::redact($item);
            }

            return $out;
        }

        return $value;
    }

    /**
     * @param array{action: string, entity?: string|null, entityId?: string|null, before?: mixed, after?: mixed, reason?: string|null, tenantId?: string|null} $input
     */
    public function log(array $input, string $connection = 'admin'): AuditLog
    {
        $c = Ctx::get();
        $tenantId = array_key_exists('tenantId', $input) ? $input['tenantId'] : $c->tenantId;

        return AuditLog::on($connection)->create([
            'tenantId' => $tenantId,
            'actorId' => $c->userId,
            'actorRole' => $c->platformRole && $c->platformRole !== 'NONE' ? $c->platformRole : $c->member?->profile,
            'impersonatorId' => $c->impersonatedBy,
            'action' => $input['action'],
            'entity' => $input['entity'] ?? null,
            'entityId' => $input['entityId'] ?? null,
            'before' => self::redact($input['before'] ?? null),
            'after' => self::redact($input['after'] ?? null),
            'reason' => $input['reason'] ?? null,
            'requestId' => $c->requestId,
            'ip' => $c->ip,
            'userAgent' => $c->userAgent !== null ? mb_substr($c->userAgent, 0, 300) : null,
        ]);
    }
}
