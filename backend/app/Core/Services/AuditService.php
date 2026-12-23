<?php

namespace App\Core\Services;

use App\Core\Context\Ctx;
use App\Models\AuditLog;
use DateTimeInterface;
use Illuminate\Contracts\Support\Arrayable;
use Illuminate\Support\Carbon;

/** Trilha de auditoria. Em transação de escritório, informe a conexão 'pgsql' para gravar no mesmo commit. */
class AuditService
{
    // `pass(?!port)`: senha some do log, mas o passaporte do contato (documentos) fica, para o histórico poder restaurá-lo.
    private const SECRET_KEYS = '/pass(?!port)(word)?|secret|token|apiKey|key(Enc)?$|hash/i';

    /** Origens da alteração, para o histórico de cada campo. */
    public const SOURCES = ['PERSON', 'CAPTAIN', 'MONITOR', 'IMPORT', 'SYSTEM'];

    /** Origem marcada por `as` para tudo o que for auditado dentro dela. */
    private static ?string $source = null;

    /**
     * Executa `$fn` com a origem marcada (Assistente, monitoramento, importação): o que for auditado lá dentro sai com ela.
     * Sem marcação, a origem é a pessoa (com usuário no contexto) ou o sistema (rotinas).
     *
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    public static function as(string $source, callable $fn): mixed
    {
        $previous = self::$source;
        self::$source = $source;
        try {
            return $fn();
        } finally {
            self::$source = $previous;
        }
    }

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
     * @param  array{action: string, entity?: string|null, entityId?: string|null, before?: mixed, after?: mixed, reason?: string|null, tenantId?: string|null, source?: string|null}  $input
     */
    public function log(array $input, string $connection = 'admin'): AuditLog
    {
        return AuditLog::on($connection)->create(self::row($input));
    }

    /**
     * Vários registros de uma vez, para rotinas que mudam muitas fichas.
     *
     * @param  list<array{action: string, entity?: string|null, entityId?: string|null, before?: mixed, after?: mixed, reason?: string|null, tenantId?: string|null, source?: string|null}>  $inputs
     */
    public function logMany(array $inputs, string $connection = 'admin'): void
    {
        AuditLog::insertRows(array_map(self::row(...), $inputs), $connection);
    }

    /**
     * @param  array{action: string, entity?: string|null, entityId?: string|null, before?: mixed, after?: mixed, reason?: string|null, tenantId?: string|null, source?: string|null}  $input
     * @return array<string, mixed>
     */
    private static function row(array $input): array
    {
        $c = Ctx::get();
        $tenantId = array_key_exists('tenantId', $input) ? $input['tenantId'] : $c->tenantId;

        return [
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
            'source' => $input['source'] ?? self::$source ?? ($c->userId ? 'PERSON' : 'SYSTEM'),
        ];
    }
}
