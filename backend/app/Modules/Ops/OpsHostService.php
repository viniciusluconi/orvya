<?php

namespace App\Modules\Ops;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use stdClass;

/** Operações administrativas do host (allowlist) (host.service.ts). */
class OpsHostService
{
    public function __construct(private OpsServersService $servers, private OpsOperationsService $ops) {}

    private static function out(array $r): array
    {
        return ['operationId' => $r['operation']->id, 'status' => $r['operation']->status];
    }

    public function restartService(string $serverId, string $unit, ?string $confirmName, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);
        $services = $this->servers->call($server, 'GET', '/v1/services');
        $s = null;
        foreach (is_array($services) ? $services : [] as $x) {
            if (($x['unit'] ?? null) === $unit) {
                $s = $x;
                break;
            }
        }
        if (! $s || empty($s['restartAllowed'])) {
            throw Errors::forbidden("A unidade $unit não pode ser reiniciada pelo painel.", 'NOT_ALLOWED');
        }
        $reinforced = ! empty($s['reinforced']);
        if ($reinforced && $confirmName !== $unit) {
            throw new AppError(428, 'CONFIRMATION_REQUIRED', "Digite o nome da unidade ($unit) para confirmar.", ['confirmName' => $unit]);
        }

        return self::out($this->ops->execute([
            'server' => $server,
            'kind' => 'service.restart',
            'target' => $unit,
            'confirmLevel' => $reinforced ? 'REINFORCED' : 'SIMPLE',
            'idempotencyKey' => $idem,
            'before' => ['activeState' => $s['activeState'] ?? null, 'subState' => $s['subState'] ?? null, 'since' => $s['since'] ?? null],
            'call' => ['method' => 'POST', 'path' => '/v1/services/'.rawurlencode($unit).'/restart', 'body' => $confirmName !== null ? ['confirm' => $confirmName] : new stdClass],
        ]));
    }

    public function dockerPrune(string $serverId, array $body, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);

        return self::out($this->ops->execute(['server' => $server, 'kind' => 'docker.prune', 'target' => 'docker', 'confirmLevel' => 'SIMPLE', 'idempotencyKey' => $idem, 'params' => $body, 'call' => ['method' => 'POST', 'path' => '/v1/ops/docker-prune', 'body' => $body]]));
    }

    public function logrotate(string $serverId, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);

        return self::out($this->ops->execute(['server' => $server, 'kind' => 'logs.rotate', 'target' => 'logrotate', 'confirmLevel' => 'SIMPLE', 'idempotencyKey' => $idem, 'call' => ['method' => 'POST', 'path' => '/v1/ops/logrotate', 'body' => new stdClass]]));
    }

    public function backup(string $serverId, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);
        if (! $idem && $this->ops->running($server->id, 'backup.run')) {
            throw Errors::conflict('BACKUP_RUNNING', 'Já existe um backup em andamento.');
        }

        return self::out($this->ops->execute(['server' => $server, 'kind' => 'backup.run', 'target' => 'backup', 'confirmLevel' => 'SIMPLE', 'idempotencyKey' => $idem, 'call' => ['method' => 'POST', 'path' => '/v1/ops/backup', 'body' => new stdClass]]));
    }
}
