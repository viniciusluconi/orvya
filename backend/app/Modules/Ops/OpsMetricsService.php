<?php

namespace App\Modules\Ops;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Support\Js;
use App\Models\OpsAlertEvent;
use App\Models\OpsHttpCheckResult;
use App\Models\Server;
use App\Models\ServerMetric;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Coleta, rollup, retenção e consulta de métricas (metrics.service.ts). */
class OpsMetricsService
{
    private const RANGE_MS = ['1h' => 3600000, '6h' => 21600000, '24h' => 86400000, '7d' => 604800000, '30d' => 2592000000, '90d' => 7776000000, '1y' => 31536000000];

    public const RETENTION_DAYS = ['RAW' => 7, '5M' => 30, '1H' => 365];

    private const MAX_POINTS = 2000;

    private const VIRTUAL_IFACE = '/^(docker\d*|br-|virbr|cni|flannel|cali|vxlan|tun|tap|wg)/';

    private const DATE_SQL = 'Y-m-d H:i:s.v';

    public function __construct(private OpsServersService $servers) {}

    private static function n(mixed $v): int|float
    {
        if ((is_int($v) || is_float($v)) && is_finite((float) $v)) {
            return $v;
        }
        $x = $v === null ? 0 : Js::number($v);

        return is_nan((float) $x) ? 0 : $x;
    }

    private static function big(mixed $v): int
    {
        return (int) max(0, floor(self::n($v) + 0.5));
    }

    private static function round(float|int $x, int $factor): float|int
    {
        return floor($x * $factor + 0.5) / $factor;
    }

    private static function pct(mixed $a, mixed $b): float|int
    {
        $bb = (float) ($b ?? 0);

        return $bb > 0 ? floor(((float) ($a ?? 0) / $bb) * 1000 + 0.5) / 10 : 0;
    }

    /** Escolha da resolução: ≤ 24h → RAW; ≤ 30 dias → 5M; acima → 1H. */
    public static function pickResolution(int|float $spanMs): string
    {
        if ($spanMs <= 24 * 3600000 + 1000) {
            return 'RAW';
        }
        if ($spanMs <= 30 * 86400000 + 1000) {
            return '5M';
        }

        return '1H';
    }

    /** Converte a resposta de /v1/metrics/current numa linha ServerMetric (RAW). */
    public static function metricRow(string $serverId, mixed $m): array
    {
        $m = is_array($m) ? $m : [];
        $mounts = is_array($m['mounts'] ?? null) ? $m['mounts'] : [];
        $root = null;
        foreach ($mounts as $x) {
            if (($x['mount'] ?? null) === '/') {
                $root = $x;
                break;
            }
        }
        $root ??= $mounts[0] ?? null;
        $ifaces = is_array($m['ifaces'] ?? null) ? $m['ifaces'] : [];
        $rx = 0;
        $tx = 0;
        foreach ($ifaces as $i) {
            if (preg_match(self::VIRTUAL_IFACE, (string) ($i['name'] ?? '')) !== 1) {
                $rx += self::n($i['rxBps'] ?? null);
                $tx += self::n($i['txBps'] ?? null);
            }
        }

        return [
            'serverId' => $serverId,
            'at' => Js::truthy($m['at'] ?? null) ? Carbon::parse($m['at'])->utc() : Carbon::now(),
            'resolution' => 'RAW',
            'cpuPct' => self::n($m['cpuPct'] ?? null),
            'memUsed' => self::big($m['mem']['used'] ?? null),
            'memTotal' => self::big($m['mem']['total'] ?? null),
            'memAvailable' => self::big($m['mem']['available'] ?? null),
            'swapUsed' => self::big($m['swap']['used'] ?? null),
            'swapTotal' => self::big($m['swap']['total'] ?? null),
            'diskUsed' => self::big($root['used'] ?? null),
            'diskTotal' => self::big($root['total'] ?? null),
            'netRxBps' => self::big($rx),
            'netTxBps' => self::big($tx),
            'load1' => self::n($m['load']['1'] ?? null),
            'load5' => self::n($m['load']['5'] ?? null),
            'load15' => self::n($m['load']['15'] ?? null),
            'details' => [
                'mounts' => array_map(static fn ($x) => ['mount' => $x['mount'] ?? null, 'fs' => $x['fs'] ?? null, 'used' => self::n($x['used'] ?? null), 'total' => self::n($x['total'] ?? null), 'inodesUsed' => self::n($x['inodesUsed'] ?? null), 'inodesTotal' => self::n($x['inodesTotal'] ?? null)], $mounts),
                'ifaces' => array_map(static fn ($i) => ['name' => $i['name'] ?? null, 'rxBps' => self::n($i['rxBps'] ?? null), 'txBps' => self::n($i['txBps'] ?? null)], $ifaces),
                'containers' => $m['containers'] ?? null,
                'cpuCount' => is_array($m['cpuPerCore'] ?? null) ? count($m['cpuPerCore']) : null,
                'uptimeSeconds' => $m['uptimeSeconds'] ?? null,
            ],
        ];
    }

    public function pullAll(): array
    {
        $this->servers->ensurePrimary();
        $list = Server::admin()->where('isActive', true)->get();
        $ok = 0;
        foreach ($list as $s) {
            try {
                $this->pull($s);
                $ok++;
            } catch (Throwable $e) {
                Log::warning("coleta de {$s->name} falhou: {$e->getMessage()}");
                $this->servers->markFailure($s);
            }
        }

        return ['servers' => $list->count(), 'ok' => $ok];
    }

    public function pull(Server $s): mixed
    {
        $m = $this->servers->call($s, 'GET', '/v1/metrics/current', ['actor' => 'system:worker', 'timeoutMs' => 15000]);
        $this->store($s, $m);

        return $m;
    }

    /** Grava a amostra RAW (no máx. 1 por ~50 s) e marca o servidor como ONLINE. */
    public function store(Server $s, mixed $m, bool $force = true): void
    {
        if (! $force) {
            $last = ServerMetric::admin()->where('serverId', $s->id)->where('resolution', 'RAW')->orderByDesc('at')->first(['at']);
            if ($last && Js::now() - $last->at->getTimestampMs() < 50000) {
                $this->servers->markSeen($s);

                return;
            }
        }
        ServerMetric::admin()->create(self::metricRow($s->id, $m));
        $this->servers->markSeen($s);
    }

    /** Métricas atuais (proxy do agente); também registra a amostra se o worker ainda não coletou. */
    public function current(string $id): mixed
    {
        $s = $this->servers->get($id);
        try {
            $m = $this->servers->call($s, 'GET', '/v1/metrics/current', ['timeoutMs' => 15000]);
            $this->store($s, $m, false);

            return $m;
        } catch (Throwable $e) {
            $this->servers->markFailure($s);
            throw $e;
        }
    }

    /** Agrega RAW → 5M e 5M → 1H para baldes completos ainda não agregados. */
    public function rollupAll(?Carbon $now = null): array
    {
        $now ??= Carbon::now();
        $rows = 0;
        foreach (Server::admin()->pluck('id') as $id) {
            $rows += $this->rollup($id, 'RAW', '5M', 300, $now);
            $rows += $this->rollup($id, '5M', '1H', 3600, $now);
        }

        return ['rows' => $rows];
    }

    public function rollup(string $serverId, string $from, string $to, int $bucketSec, ?Carbon $now = null): int
    {
        $now ??= Carbon::now();
        $lastTo = ServerMetric::admin()->where('serverId', $serverId)->where('resolution', $to)->orderByDesc('at')->first(['at']);
        $next = $lastTo ? $lastTo->at->copy()->addSeconds($bucketSec) : null;
        $q = ServerMetric::admin()->where('serverId', $serverId)->where('resolution', $from);
        if ($next) {
            $q->where('at', '>=', $next);
        }
        $firstFrom = $q->orderBy('at')->first(['at']);
        if (! $firstFrom) {
            return 0;
        }
        $bucketMs = $bucketSec * 1000;
        $floor = static fn (Carbon $d) => (int) (floor($d->getTimestampMs() / $bucketMs) * $bucketMs);
        $startMs = $next ? $next->getTimestampMs() : $floor($firstFrom->at);
        $endMs = $floor($now);
        if ($startMs >= $endMs) {
            return 0;
        }
        $start = Carbon::createFromTimestampMs($startMs, 'UTC')->format(self::DATE_SQL);
        $end = Carbon::createFromTimestampMs($endMs, 'UTC')->format(self::DATE_SQL);

        return Db::admin()->affectingStatement(<<<'SQL'
            INSERT INTO "ServerMetric" ("serverId","at","resolution","cpuPct","cpuPctMax","memUsed","memTotal","memAvailable","swapUsed","swapTotal","diskUsed","diskTotal","netRxBps","netTxBps","load1","load5","load15","details")
            SELECT "serverId", date_bin(?::interval, "at", TIMESTAMP '2000-01-01') AS b, ?,
              avg("cpuPct"), max(coalesce("cpuPctMax","cpuPct")),
              avg("memUsed")::bigint, max("memTotal"), avg("memAvailable")::bigint, avg("swapUsed")::bigint, max("swapTotal"),
              max("diskUsed"), max("diskTotal"), avg("netRxBps")::bigint, avg("netTxBps")::bigint,
              avg("load1"), avg("load5"), avg("load15"),
              (array_agg("details" ORDER BY "at" DESC))[1]
            FROM "ServerMetric"
            WHERE "serverId" = ? AND "resolution" = ? AND "at" >= ?::timestamp AND "at" < ?::timestamp
            GROUP BY "serverId", b
            SQL, ["$bucketSec seconds", $to, $serverId, $from, $start, $end]);
    }

    /** Retenção: RAW > 7 dias, 5M > 30 dias, 1H > 365 dias; resultados de checagens > 30 dias. */
    public function prune(?Carbon $now = null): array
    {
        $now ??= Carbon::now();
        $ago = static fn (int $d) => $now->copy()->subDays($d);
        $out = [];
        foreach (self::RETENTION_DAYS as $res => $days) {
            $out[$res] = ServerMetric::admin()->where('resolution', $res)->where('at', '<', $ago($days))->delete();
        }
        $out['httpResults'] = OpsHttpCheckResult::admin()->where('at', '<', $ago(30))->delete();
        $out['alertEvents'] = OpsAlertEvent::admin()->where('createdAt', '<', $ago(365))->delete();

        return $out;
    }

    /** Série histórica com downsampling (máx. ~2.000 pontos). */
    public function history(string $id, array $q): array
    {
        $s = $this->servers->get($id);
        $to = Js::truthy($q['to'] ?? null) ? Carbon::parse($q['to'])->utc() : Carbon::now();
        $from = Js::truthy($q['from'] ?? null) ? Carbon::parse($q['from'])->utc() : Carbon::createFromTimestampMs($to->getTimestampMs() - (self::RANGE_MS[$q['range'] ?? '1h'] ?? self::RANGE_MS['1h']), 'UTC');
        $span = $to->getTimestampMs() - $from->getTimestampMs();
        if (! ($span > 0)) {
            throw Errors::rule('INVALID_RANGE', 'O início do intervalo deve ser anterior ao fim.');
        }
        if ($span > 400 * 86400000) {
            throw Errors::rule('INVALID_RANGE', 'Intervalo máximo de 400 dias.');
        }
        $order = ['RAW', '5M', '1H'];
        $chosen = self::pickResolution($span);
        $resolution = $chosen;
        $rows = $this->series($s->id, $chosen, $from, $to, $span);
        // instalação recente: rollups ainda vazios → usa a resolução mais fina disponível
        for ($i = array_search($chosen, $order, true) - 1; $rows === [] && $i >= 0; $i--) {
            $resolution = $order[$i];
            $rows = $this->series($s->id, $resolution, $from, $to, $span);
        }

        return [
            'resolution' => $resolution,
            'from' => $from->format('Y-m-d\TH:i:s.v\Z'),
            'to' => $to->format('Y-m-d\TH:i:s.v\Z'),
            'points' => array_map(static function ($r) {
                $d = is_string($r->details) ? (json_decode($r->details, true) ?: []) : [];
                $mounts = [];
                foreach ($d['mounts'] ?? [] as $m) {
                    $mounts[$m['mount']] = self::pct($m['used'] ?? 0, $m['total'] ?? 0);
                }

                return [
                    'at' => Carbon::parse($r->b, 'UTC')->format('Y-m-d\TH:i:s.v\Z'),
                    'cpuPct' => self::round((float) $r->cpu, 10),
                    'cpuPctMax' => $r->cpumax !== null ? self::round((float) $r->cpumax, 10) : null,
                    'memPct' => self::pct($r->memused, $r->memtotal),
                    'swapPct' => self::pct($r->swapused, $r->swaptotal),
                    'diskPct' => self::pct($r->diskused, $r->disktotal),
                    'netRxBps' => (float) $r->rx,
                    'netTxBps' => (float) $r->tx,
                    'load1' => self::round((float) $r->load1, 100),
                    'mounts' => Js::obj($mounts),
                ];
            }, $rows),
        ];
    }

    private function series(string $serverId, string $resolution, Carbon $from, Carbon $to, int|float $span): array
    {
        $step = $resolution === 'RAW' ? 60 : ($resolution === '5M' ? 300 : 3600);
        $bucket = max($step, (int) ceil($span / 1000 / self::MAX_POINTS / $step) * $step);

        return Db::admin()->select(<<<'SQL'
            SELECT date_bin(?::interval, "at", TIMESTAMP '2000-01-01') AS b,
              avg("cpuPct") AS cpu, max(coalesce("cpuPctMax","cpuPct")) AS cpumax,
              avg("memUsed") AS memused, max("memTotal") AS memtotal, avg("swapUsed") AS swapused, max("swapTotal") AS swaptotal,
              max("diskUsed") AS diskused, max("diskTotal") AS disktotal,
              avg("netRxBps") AS rx, avg("netTxBps") AS tx, avg("load1") AS load1,
              (array_agg("details" ORDER BY "at" DESC))[1] AS details
            FROM "ServerMetric"
            WHERE "serverId" = ? AND "resolution" = ? AND "at" >= ?::timestamp AND "at" <= ?::timestamp
            GROUP BY b ORDER BY b
            SQL, ["$bucket seconds", $serverId, $resolution, $from->format(self::DATE_SQL), $to->format(self::DATE_SQL)]);
    }
}
