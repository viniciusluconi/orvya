<?php

namespace App\Modules\Ops;

use App\Core\Database\Db;
use App\Models\OpsAlertRule;
use App\Models\OpsHttpCheck;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Regras de alerta e checagens HTTP padrão, criadas uma única vez quando as tabelas estão vazias (defaults.service.ts). */
class OpsDefaultsService
{
    public function __construct(private OpsServersService $servers) {}

    public function ensure(): void
    {
        $app = rtrim((string) config('orvya.app_url'), '/');
        $tls = str_starts_with($app, 'https://');
        $rules = OpsAlertRule::admin()->count() === 0 ? $this->defaultRules() : [];
        // Vários processos podem executar isto ao subir: a contagem e a criação precisam ser uma seção única.
        Db::adminTx(static function () use ($app, $tls, $rules) {
            Db::admin()->statement("SELECT pg_advisory_xact_lock(hashtext('ops-defaults'))");
            if (OpsHttpCheck::admin()->count() === 0) {
                OpsHttpCheck::insertRows([
                    ['name' => 'Web (APP_URL)', 'url' => "$app/", 'expectedStatus' => 200, 'checkTls' => $tls],
                    ['name' => 'API (healthz)', 'url' => "$app/api/v1/healthz", 'expectedStatus' => 200, 'checkTls' => $tls],
                ], 'admin');
            }
            if ($rules !== [] && OpsAlertRule::admin()->count() === 0) {
                OpsAlertRule::insertRows($rules, 'admin');
                Log::info(count($rules).' regras de alerta padrão criadas');
            }
        });
    }

    /** Fora da transação: a consulta ao agente pode levar segundos. */
    private function defaultRules(): array
    {
        $base = ['channel' => 'email', 'target' => '', 'cooldownSeconds' => 3600, 'operator' => '>'];
        $rule = static fn (array $r) => $r + $base + ['selector' => null, 'serverId' => null];
        $rules = [
            $rule(['name' => 'CPU acima de 90%', 'metric' => 'cpu', 'threshold' => 90, 'forSeconds' => 600, 'severity' => 'WARNING']),
            $rule(['name' => 'Memória acima de 90%', 'metric' => 'mem', 'threshold' => 90, 'forSeconds' => 300, 'severity' => 'WARNING']),
            $rule(['name' => 'Disco / acima de 85%', 'metric' => 'disk', 'selector' => ['mount' => '/'], 'threshold' => 85, 'forSeconds' => 300, 'severity' => 'WARNING']),
            $rule(['name' => 'Disco / acima de 95%', 'metric' => 'disk', 'selector' => ['mount' => '/'], 'threshold' => 95, 'forSeconds' => 300, 'severity' => 'CRITICAL']),
            $rule(['name' => 'Inodes / acima de 90%', 'metric' => 'inodes', 'selector' => ['mount' => '/'], 'threshold' => 90, 'forSeconds' => 300, 'severity' => 'WARNING']),
            $rule(['name' => 'ops-agent sem resposta', 'metric' => 'agent_down', 'threshold' => 0, 'forSeconds' => 180, 'severity' => 'CRITICAL', 'serverId' => OpsServersService::PRIMARY_ID]),
            $rule(['name' => 'Checagem HTTP falhando', 'metric' => 'http_check', 'threshold' => 0, 'forSeconds' => 120, 'severity' => 'CRITICAL']),
            $rule(['name' => 'Certificado TLS expira em menos de 14 dias', 'metric' => 'tls_expiry', 'operator' => '<', 'threshold' => 14, 'forSeconds' => 60, 'severity' => 'WARNING']),
        ];
        try {
            $list = $this->servers->call(OpsServersService::PRIMARY_ID, 'GET', '/v1/docker/containers', ['actor' => 'system:worker', 'timeoutMs' => 10000]);
            foreach (is_array($list) ? $list : [] as $c) {
                if (! empty($c['protected']) && ($c['state'] ?? null) === 'running') {
                    $rules[] = $rule(['name' => "Container {$c['name']} parado", 'metric' => 'container_down', 'selector' => ['container' => $c['name']], 'threshold' => 0, 'forSeconds' => 120, 'severity' => 'CRITICAL', 'serverId' => OpsServersService::PRIMARY_ID]);
                }
            }
        } catch (Throwable) {
            // agente indisponível: regras de container ficam para depois
        }

        return $rules;
    }
}
