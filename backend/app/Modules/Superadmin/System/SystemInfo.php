<?php

namespace App\Modules\Superadmin\System;

use Illuminate\Support\Facades\Cache;

/**
 * Uso da máquina (CPU, RAM, disco e rede) e detalhes do servidor. Dentro do Docker, /proc é global (CPU, memória,
 * uptime e kernel), mas a rede, o nome do host e o sistema seriam os do contêiner: por isso o docker-compose monta,
 * somente leitura, a rede do host em /host/proc-net, /etc/hostname, /etc/hosts e /etc/os-release em /host/etc e o
 * resolv.conf do systemd-resolved em /host/resolve. Sem as montagens, os valores do contêiner são mostrados como tal.
 */
class SystemInfo
{
    public function __construct(protected HostAgent $agent, protected string $root = '/') {}

    /**
     * Uso atual com histórico curto em cache para os gráficos do Painel: uma amostra nova a cada ~5 s, até 60 pontos.
     *
     * @return array<string, mixed>
     */
    public function resources(): array
    {
        $history = (array) Cache::get('sa:system:resources', []);
        $last = $history ? end($history) : null;
        if (! $last || time() - $last['t'] >= 4) {
            $history[] = $this->sample();
            $history = array_slice($history, -60);
            Cache::put('sa:system:resources', $history, 3600);
        }
        $current = end($history);
        $load = function_exists('sys_getloadavg') ? array_map(static fn ($v) => round($v, 2), sys_getloadavg() ?: []) : null;

        return [
            'cpu' => ['percent' => $current['cpu'], 'cores' => $this->cpuCores(), 'load' => $load],
            'memory' => ['percent' => $current['mem'], 'usedMb' => $current['memUsedMb'], 'totalMb' => $current['memTotalMb']],
            'disk' => ['percent' => $current['disk'], 'usedGb' => $current['diskUsedGb'], 'totalGb' => $current['diskTotalGb']],
            'network' => ['rxBps' => $current['rx'] ?? null, 'txBps' => $current['tx'] ?? null, 'rxTotal' => $current['rxTotal'] ?? null, 'txTotal' => $current['txTotal'] ?? null, 'interface' => $current['iface'] ?? null, 'host' => $current['netHost'] ?? false],
            'history' => array_map(static fn ($h) => ['t' => $h['t'], 'cpu' => $h['cpu'], 'mem' => $h['mem'], 'disk' => $h['disk'], 'rx' => $h['rx'] ?? null, 'tx' => $h['tx'] ?? null], $history),
        ];
    }

    /** @return array<string, mixed> */
    protected function sample(): array
    {
        $mem = $this->memory();
        $memUsed = $mem ? $mem['totalMb'] - $mem['availableMb'] : null;
        $total = @disk_total_space($this->root) ?: null;
        $free = @disk_free_space($this->root);
        $used = $total && $free !== false ? $total - $free : null;

        return [
            't' => time(),
            ...$this->networkRates(),
            'cpu' => $this->cpuPercent(),
            'mem' => $mem && $mem['totalMb'] ? round($memUsed / $mem['totalMb'] * 100, 1) : null,
            'memUsedMb' => $memUsed,
            'memTotalMb' => $mem['totalMb'] ?? null,
            'disk' => $total && $used !== null ? round($used / $total * 100, 1) : null,
            'diskUsedGb' => $used !== null ? round($used / 1073741824, 1) : null,
            'diskTotalGb' => $total ? round($total / 1073741824, 1) : null,
        ];
    }

    /** @return array{totalMb: int, availableMb: int}|null */
    public function memory(): ?array
    {
        $info = @file_get_contents('/proc/meminfo');
        if (! $info) {
            return null;
        }
        preg_match('/MemTotal:\s+(\d+)/', $info, $t);
        preg_match('/MemAvailable:\s+(\d+)/', $info, $a);

        return isset($t[1], $a[1]) ? ['totalMb' => (int) round((int) $t[1] / 1024), 'availableMb' => (int) round((int) $a[1] / 1024)] : null;
    }

    /** % de CPU pelo delta de /proc/stat entre a leitura anterior (em cache) e a atual. */
    protected function cpuPercent(): ?float
    {
        $now = $this->cpuTimes();
        if (! $now) {
            return null;
        }
        $prev = Cache::get('sa:system:cpu-times');
        if (! is_array($prev) || $prev['at'] < microtime(true) - 60) {
            usleep(250_000);
            $prev = $now;
            $now = $this->cpuTimes() ?? $now;
        }
        Cache::put('sa:system:cpu-times', $now, 300);
        $total = $now['total'] - $prev['total'];
        $idle = $now['idle'] - $prev['idle'];

        return $total > 0 ? round(max(0, min(100, (1 - $idle / $total) * 100)), 1) : 0.0;
    }

    /** @return array{total: int, idle: int, at: float}|null */
    protected function cpuTimes(): ?array
    {
        $line = (@file('/proc/stat') ?: [])[0] ?? null;
        if (! $line || ! str_starts_with($line, 'cpu ')) {
            return null;
        }
        // user nice system idle iowait irq softirq steal (guest já está contido em user)
        $v = array_slice(array_pad(array_map('intval', preg_split('/\s+/', trim(substr($line, 4))) ?: []), 8, 0), 0, 8);

        return ['total' => array_sum($v), 'idle' => $v[3] + $v[4], 'at' => microtime(true)];
    }

    /**
     * Tráfego de rede em bytes/s pelo delta dos contadores da interface principal do host.
     *
     * @return array<string, mixed>
     */
    protected function networkRates(): array
    {
        $host = is_readable('/host/proc-net/dev');
        $now = $this->netCounters($host ? '/host/proc-net' : '/proc/net');
        if (! $now) {
            return [];
        }
        $prev = Cache::get('sa:system:net-bytes');
        Cache::put('sa:system:net-bytes', $now, 300);
        $rate = null;
        if (is_array($prev) && $prev['iface'] === $now['iface'] && ($dt = $now['at'] - $prev['at']) > 0 && $dt < 120) {
            // contador zerado (reinício) resulta em delta negativo: trata como 0
            $rate = static fn ($k) => (int) round(max(0, $now[$k] - $prev[$k]) / $dt);
        }

        return ['rx' => $rate ? $rate('rx') : null, 'tx' => $rate ? $rate('tx') : null, 'rxTotal' => $now['rx'], 'txTotal' => $now['tx'], 'iface' => $now['iface'], 'netHost' => $host];
    }

    /**
     * Contadores da interface da rota padrão (ou soma das interfaces físicas, se não houver).
     *
     * @return array{iface: string, rx: int, tx: int, at: float}|null
     */
    protected function netCounters(string $dir): ?array
    {
        $dev = @file($dir.'/dev');
        if (! $dev) {
            return null;
        }
        $ifaces = [];
        foreach (array_slice($dev, 2) as $line) {
            [$name, $data] = array_pad(explode(':', $line, 2), 2, '');
            $v = preg_split('/\s+/', trim($data)) ?: [];
            if (count($v) >= 9) {
                $ifaces[trim($name)] = ['rx' => (int) $v[0], 'tx' => (int) $v[8]];
            }
        }
        $default = null;
        foreach (array_slice(@file($dir.'/route') ?: [], 1) as $line) {
            $c = preg_split('/\s+/', trim($line)) ?: [];
            if (($c[1] ?? null) === '00000000' && isset($ifaces[$c[0]])) {
                $default = $c[0];
                break;
            }
        }
        $pick = $default
            ? [$default => $ifaces[$default]]
            : array_filter($ifaces, static fn ($k) => ! preg_match('/^(lo|docker|br-|veth|virbr|cni|flannel|tun|tap)/', (string) $k), ARRAY_FILTER_USE_KEY);
        if (! $pick) {
            return null;
        }

        return ['iface' => implode('+', array_keys($pick)), 'rx' => array_sum(array_column($pick, 'rx')), 'tx' => array_sum(array_column($pick, 'tx')), 'at' => microtime(true)];
    }

    public function cpuCores(): ?int
    {
        $stat = @file_get_contents('/proc/stat');

        return $stat ? (preg_match_all('/^cpu\d+\s/m', $stat) ?: null) : null;
    }

    /**
     * Detalhes do servidor (VPS): nome do host, sistema, kernel, CPU, IPs, DNS e tempo ligado.
     *
     * @return array<string, mixed>
     */
    public function vps(): array
    {
        // A chave muda quando o agente grava um novo estado (nome do host ou DNS alterados pelo painel).
        $static = Cache::remember('sa:system:vps:'.$this->agent->stateMtime(), 600, function () {
            $hostEtc = is_readable('/host/etc/os-release');
            $os = $this->osRelease($hostEtc ? '/host/etc/os-release' : '/etc/os-release');
            $netDir = is_readable('/host/proc-net/fib_trie') ? '/host/proc-net' : '/proc/net';
            $iface = $this->netCounters($netDir)['iface'] ?? null;
            preg_match('/^Linux version (\S+)/', (string) @file_get_contents('/proc/version'), $k);
            preg_match('/^model name\s*:\s*(.+)$/m', (string) @file_get_contents('/proc/cpuinfo'), $cpu);

            return [
                'hostname' => $this->hostname($hostEtc),
                'os' => $os ? $os.($hostEtc ? '' : ' (contêiner)') : null,
                'kernel' => isset($k[1]) ? 'Linux '.$k[1] : null,
                'cpu' => isset($cpu[1]) ? trim((string) preg_replace('/\s+/', ' ', $cpu[1])) : null,
                'cores' => $this->cpuCores(),
                'ipv4' => $this->publicIpv4($netDir),
                'ipv6' => $iface && ! str_contains($iface, '+') ? $this->globalIpv6($netDir, $iface) : null,
                'dns' => $this->dnsServers(),
                'hostMounted' => $hostEtc,
            ];
        });
        $uptime = (float) explode(' ', (string) @file_get_contents('/proc/uptime'))[0];

        return $static + ['uptimeSeconds' => $uptime > 0 ? (int) $uptime : null];
    }

    /**
     * Servidores DNS do host: o resolv.conf do systemd-resolved montado em /host/resolve ou, sem a montagem, o último
     * estado gravado pelo agente. O resolv.conf do contêiner aponta para o DNS interno do Docker e não serve.
     *
     * @return string[]
     */
    protected function dnsServers(): array
    {
        preg_match_all('/^nameserver\s+(\S+)/m', (string) @file_get_contents('/host/resolve/resolv.conf'), $m);
        $servers = array_values(array_filter($m[1] ?? [], static fn ($ip) => (bool) filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_RES_RANGE)));

        return $servers ?: ($this->agent->state()['dns'] ?? []);
    }

    protected function osRelease(string $file): ?string
    {
        preg_match('/^PRETTY_NAME="?([^"\n]+)"?/m', (string) @file_get_contents($file), $m);

        return $m[1] ?? null;
    }

    /** Nome completo (FQDN) do host: /etc/hostname + o nome com domínio em /etc/hosts. */
    protected function hostname(bool $hostEtc): ?string
    {
        $short = trim((string) @file_get_contents($hostEtc ? '/host/etc/hostname' : '/etc/hostname')) ?: (gethostname() ?: null);
        if (! $short || ! $hostEtc) {
            return $short;
        }
        foreach (@file('/host/etc/hosts') ?: [] as $line) {
            $names = preg_split('/\s+/', trim((string) preg_replace('/#.*/', '', $line))) ?: [];
            array_shift($names);
            if (in_array($short, $names, true)) {
                foreach ($names as $n) {
                    if (str_starts_with($n, $short.'.')) {
                        return $n;
                    }
                }
            }
        }

        return $short;
    }

    /** Primeiro IPv4 público local do host (fib_trie lista os endereços "/32 host LOCAL"). */
    protected function publicIpv4(string $dir): ?string
    {
        preg_match_all('/\|-- (\d+\.\d+\.\d+\.\d+)\n\s+\/32 host LOCAL/', (string) @file_get_contents($dir.'/fib_trie'), $m);
        foreach (array_unique($m[1] ?? []) as $ip) {
            if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
                return $ip;
            }
        }

        return null;
    }

    /** IPv6 global (escopo 00) da interface principal. */
    protected function globalIpv6(string $dir, string $iface): ?string
    {
        foreach (@file($dir.'/if_inet6') ?: [] as $line) {
            $c = preg_split('/\s+/', trim($line)) ?: [];
            if (count($c) >= 6 && $c[5] === $iface && $c[3] === '00' && ($bin = @hex2bin($c[0]))) {
                return inet_ntop($bin) ?: null;
            }
        }

        return null;
    }

    /**
     * Ambiente da aplicação para o cartão Sistema.
     *
     * @return array<string, mixed>
     */
    public function details(): array
    {
        return [
            'laravel' => app()->version(),
            'php' => PHP_VERSION,
            'environment' => app()->environment(),
            'debug' => (bool) config('app.debug'),
        ];
    }
}
