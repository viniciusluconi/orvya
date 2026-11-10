<?php

namespace App\Modules\Ops;

use App\Core\Shared\Schemas\Common;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Schemas e rótulos do módulo ops (packages/shared/src/schemas/ops.ts e constantes dos controllers). */
final class Schemas
{
    public const OPS_RANGES = ['1h', '6h', '24h', '7d', '30d', '90d', '1y'];

    public const OPS_ALERT_METRICS = ['cpu', 'load1', 'mem', 'swap', 'disk', 'inodes', 'net_rx', 'net_tx', 'container_down', 'container_restarts', 'http_check', 'tls_expiry', 'agent_down'];

    /** @var array<string, array{label: string, unit: string, threshold: bool, selector?: string}> */
    public const OPS_ALERT_METRIC_INFO = [
        'cpu' => ['label' => 'CPU', 'unit' => '%', 'threshold' => true],
        'load1' => ['label' => 'Load (1 min, por núcleo)', 'unit' => '', 'threshold' => true],
        'mem' => ['label' => 'Memória', 'unit' => '%', 'threshold' => true],
        'swap' => ['label' => 'Swap', 'unit' => '%', 'threshold' => true],
        'disk' => ['label' => 'Disco', 'unit' => '%', 'threshold' => true, 'selector' => 'mount'],
        'inodes' => ['label' => 'Inodes', 'unit' => '%', 'threshold' => true, 'selector' => 'mount'],
        'net_rx' => ['label' => 'Rede (recebido)', 'unit' => 'Mbps', 'threshold' => true, 'selector' => 'iface'],
        'net_tx' => ['label' => 'Rede (enviado)', 'unit' => 'Mbps', 'threshold' => true, 'selector' => 'iface'],
        'container_down' => ['label' => 'Container parado', 'unit' => '', 'threshold' => false, 'selector' => 'container'],
        'container_restarts' => ['label' => 'Reinícios de container (10 min)', 'unit' => '', 'threshold' => true, 'selector' => 'container'],
        'http_check' => ['label' => 'Checagem HTTP falhando', 'unit' => '', 'threshold' => false, 'selector' => 'checkId'],
        'tls_expiry' => ['label' => 'Certificado TLS expira em', 'unit' => 'dias', 'threshold' => true, 'selector' => 'checkId'],
        'agent_down' => ['label' => 'Agente sem resposta', 'unit' => '', 'threshold' => false],
    ];

    public const OPS_SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'];

    public const OPS_SEVERITY_LABEL = ['INFO' => 'Informativo', 'WARNING' => 'Atenção', 'CRITICAL' => 'Crítico'];

    private const EMAIL_RE = '/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/D';

    private const NAME_RE = '/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,62}$/D';

    private static function name(): Schema
    {
        return Z::string()->trim()->min(2, 'Mínimo de 2 caracteres.')->max(80, 'Máximo de 80 caracteres.');
    }

    private static function httpUrl(): Schema
    {
        return Z::string()->trim()->url('Informe uma URL válida.')->refine(static fn ($u) => preg_match('/^https?:\/\//i', (string) $u) === 1, 'Use http:// ou https://.');
    }

    private static function datetime(): Schema
    {
        return Z::string()->datetime(['offset' => true]);
    }

    public static function serverCreate(): Schema
    {
        return Z::object([
            'name' => self::name(),
            'hostname' => Z::string()->trim()->min(1, 'Informe o hostname.')->max(253),
            'agentUrl' => self::httpUrl(),
            'agentKeyId' => Z::string()->trim()->regex('/^[\w.-]{1,64}$/D', 'Key id inválido (letras, números, _ . -).'),
            'agentSecret' => Z::string()->min(32, 'O segredo HMAC precisa de pelo menos 32 caracteres.')->max(512),
        ]);
    }

    public static function serverTest(): Schema
    {
        return self::serverCreate()->pick(['agentUrl', 'agentKeyId', 'agentSecret']);
    }

    public static function serverUpdate(): Schema
    {
        return Common::partialObject(self::serverCreate())->extend(['isActive' => Z::boolean()->optional()]);
    }

    public static function metricsQuery(): Schema
    {
        return Z::object([
            'range' => Z::enum(self::OPS_RANGES)->optional(),
            'from' => self::datetime()->optional(),
            'to' => self::datetime()->optional(),
            'series' => Z::string()->max(100)->optional(),
        ]);
    }

    public static function alertRule(): Schema
    {
        return Z::object([
            'name' => self::name(),
            'serverId' => Z::string()->max(64)->nullable()->optional(),
            'metric' => Z::enum(self::OPS_ALERT_METRICS, 'Selecione a métrica.'),
            'selector' => Z::object([
                'mount' => Z::string()->max(200)->optional(),
                'iface' => Z::string()->max(64)->optional(),
                'container' => Z::string()->max(128)->optional(),
                'checkId' => Z::string()->max(64)->optional(),
            ])->partial()->nullable()->optional(),
            'operator' => Z::enum(['>', '<'])->default('>'),
            'threshold' => Z::coerceNumber('Informe o limiar.')->finite()->default(0),
            'forSeconds' => Z::coerceNumber()->int()->min(60, 'Mínimo de 60 segundos.')->max(86400, 'Máximo de 86.400 segundos.')->default(300),
            'severity' => Z::enum(self::OPS_SEVERITIES)->default('WARNING'),
            'channel' => Z::enum(['email', 'webhook']),
            'target' => Z::string()->trim()->max(2000)->default(''),
            'cooldownSeconds' => Z::coerceNumber()->int()->min(60, 'Mínimo de 60 segundos.')->max(7 * 86400)->default(3600),
            'isActive' => Z::boolean()->default(true),
        ])->superRefine(static function ($v, $ctx) {
            if ($v['channel'] === 'webhook' && preg_match('/^https:\/\/[^\s]+$/iD', $v['target']) !== 1) {
                $ctx->addIssue(['path' => ['target'], 'message' => 'Informe uma URL https:// para o webhook.']);
            }
            if ($v['channel'] === 'email' && $v['target'] !== '') {
                foreach (array_map('trim', explode(',', $v['target'])) as $item) {
                    if ($item !== '' && preg_match(self::EMAIL_RE, $item) !== 1) {
                        $ctx->addIssue(['path' => ['target'], 'message' => "E-mail inválido: $item"]);
                        break;
                    }
                }
            }
            $info = self::OPS_ALERT_METRIC_INFO[$v['metric']] ?? null;
            if (($info['selector'] ?? null) === 'container' && ! ($v['selector']['container'] ?? null)) {
                $ctx->addIssue(['path' => ['selector', 'container'], 'message' => 'Informe o nome do container.']);
            }
        });
    }

    public static function alertSilence(): Schema
    {
        return Z::object(['until' => self::datetime()->nullable()]);
    }

    public static function alertEventsQuery(): Schema
    {
        return Z::object([
            'ruleId' => Z::string()->max(64)->optional(),
            'severity' => Z::enum(self::OPS_SEVERITIES)->optional(),
            'from' => self::datetime()->optional(),
            'to' => self::datetime()->optional(),
            'page' => Z::coerceNumber()->int()->min(1)->optional(),
            'pageSize' => Z::coerceNumber()->int()->optional(),
        ]);
    }

    public static function httpCheck(): Schema
    {
        return Z::object([
            'name' => self::name(),
            'url' => self::httpUrl(),
            'method' => Z::enum(['GET', 'HEAD'])->default('GET'),
            'expectedStatus' => Z::coerceNumber()->int()->min(100, 'Status inválido.')->max(599, 'Status inválido.')->default(200),
            'timeoutMs' => Z::coerceNumber()->int()->min(500, 'Mínimo de 500 ms.')->max(30000, 'Máximo de 30.000 ms.')->default(5000),
            'intervalSeconds' => Z::coerceNumber()->int()->min(30, 'Mínimo de 30 segundos.')->max(3600, 'Máximo de 3.600 segundos.')->default(60),
            'keyword' => Z::string()->trim()->max(200)->nullable()->optional()->transform(static fn ($v) => ($v === null || $v === '') ? null : $v),
            'checkTls' => Z::boolean()->default(true),
            'isActive' => Z::boolean()->default(true),
        ]);
    }

    public static function httpCheckUpdate(): Schema
    {
        return Common::partialObject(self::httpCheck());
    }

    public static function confirm(): Schema
    {
        return Z::object([
            'confirm' => Z::string()->max(200)->optional(),
            'confirmName' => Z::string()->max(200)->optional(),
            'acknowledgeProtected' => Z::boolean()->optional(),
            'force' => Z::boolean()->optional(),
        ]);
    }

    public static function dockerPrune(): Schema
    {
        return Z::object(['images' => Z::enum(['dangling', 'unused'])->nullable()->optional(), 'containers' => Z::boolean()->default(true), 'networks' => Z::boolean()->default(true)]);
    }

    public static function imagePull(): Schema
    {
        return Z::object(['image' => Z::string()->trim()->min(1, 'Informe a imagem.')->max(255), 'tag' => Z::string()->trim()->max(128)->optional()]);
    }

    public static function imagePrune(): Schema
    {
        return Z::object(['mode' => Z::enum(['dangling', 'unused'])->default('dangling')]);
    }

    public static function volumeCreate(): Schema
    {
        return Z::object(['name' => Z::string()->trim()->regex(self::NAME_RE, 'Nome inválido.'), 'labels' => Z::record(Z::string(), Z::string())->optional()]);
    }

    public static function networkCreate(): Schema
    {
        return Z::object([
            'name' => Z::string()->trim()->regex(self::NAME_RE, 'Nome inválido.'),
            'internal' => Z::boolean()->default(false),
            'attachable' => Z::boolean()->default(false),
            'subnet' => Z::string()->trim()->regex('/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/D', 'Subnet inválida (CIDR).')->optional()->or(Z::literal('')->transform(static fn () => Z::undefined())),
        ]);
    }

    public static function stackYaml(): Schema
    {
        return Z::object(['yaml' => Z::string()->min(1, 'Informe o docker-compose.yml.')->max(256 * 1024, 'Máximo de 256 KB.')]);
    }

    public static function stackValidate(): Schema
    {
        return self::stackYaml()->extend(['project' => Z::string()->trim()->max(64)]);
    }

    public static function stackRollback(): Schema
    {
        return Z::object(['version' => Z::coerceNumber()->int()->min(1)]);
    }

    public static function operationsQuery(): Schema
    {
        return Z::object([
            'serverId' => Z::string()->max(64)->optional(),
            'kind' => Z::string()->max(64)->optional(),
            'status' => Z::enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'REJECTED'])->optional(),
            'actorId' => Z::string()->max(64)->optional(),
            'from' => self::datetime()->optional(),
            'to' => self::datetime()->optional(),
            'page' => Z::coerceNumber()->int()->min(1)->optional(),
            'pageSize' => Z::coerceNumber()->int()->optional(),
        ]);
    }

    public static function logsQuery(): Schema
    {
        return Z::object([
            'source' => Z::string()->min(3, 'Informe a fonte.')->max(200),
            'q' => Z::string()->max(200)->optional(),
            'priority' => Z::string()->regex('/^[0-7](-[0-7])?$/D', 'Prioridade inválida (0–7).')->optional(),
            'since' => self::datetime()->optional(),
            'until' => self::datetime()->optional(),
            'cursor' => Z::string()->max(400)->optional(),
            'limit' => Z::coerceNumber()->int()->min(1)->max(1000)->optional(),
            'direction' => Z::enum(['backward', 'forward'])->optional(),
        ]);
    }

    public static function processesQuery(): Schema
    {
        return Z::object(['sort' => Z::enum(['cpu', 'mem'])->default('cpu'), 'limit' => Z::coerceNumber()->int()->min(1)->max(50)->default(15)]);
    }

    public static function rangeQuery(): Schema
    {
        return Z::object(['from' => self::datetime()->optional(), 'to' => self::datetime()->optional()]);
    }

    public static function specBody(): Schema
    {
        return Z::object(['spec' => Z::record(Z::string(), Z::unknown())])->passthrough();
    }

    public static function recreateBody(): Schema
    {
        return self::confirm()->extend(['spec' => Z::record(Z::string(), Z::unknown())]);
    }

    public static function dockerLogsQuery(): Schema
    {
        return Z::object([
            'tail' => Z::coerceNumber()->int()->min(1)->max(5000)->optional(),
            'since' => self::datetime()->optional(),
            'until' => self::datetime()->optional(),
            'stdout' => Z::enum(['true', 'false'])->optional(),
            'stderr' => Z::enum(['true', 'false'])->optional(),
            'q' => Z::string()->max(200)->optional(),
        ]);
    }

    public static function tabId(): Schema
    {
        return Z::union([Z::literal('default'), Z::string()->uuid()]);
    }

    public static function tabName(): Schema
    {
        return Z::string()->trim()->min(1)->max(40)->regex('/^[^\x00-\x1f\x7f]+$/D');
    }
}
