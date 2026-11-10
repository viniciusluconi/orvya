<?php

namespace App\Modules\Ops;

use App\Core\Support\Js;
use stdClass;

/**
 * Validador de specs Docker (espelho de apps/ops-agent/src/spec.ts, via schemas/ops.ts). O agente continua sendo a autoridade.
 * Listas e objetos JSON/YAML chegam como arrays; o objeto vazio é `stdClass`, como devolvem `AgentClient` e `parseComposeYaml`.
 */
final class DockerSpec
{
    public const NAME_RE = '/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,62}$/D';

    public const PROJECT_RE = '/^[a-z0-9][a-z0-9_-]{1,40}$/D';

    public const ENV_KEY_RE = '/^[A-Za-z_][A-Za-z0-9_]*$/D';

    private const IMAGE_RE = '/^(?:[a-z0-9.-]+(?::\d+)?\/)?[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*(?::[\w][\w.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/D';

    public const FORBIDDEN_BIND = ['/', '/etc', '/proc', '/sys', '/dev', '/root', '/home', '/boot', '/usr', '/bin', '/sbin', '/lib', '/lib64', '/var/lib/docker', '/var/run/docker.sock', '/run/docker.sock', '/run', '/var/run', '/var/lib/orvya-ops'];

    private const RESERVED_LABEL = '/^(orvya\.|com\.docker\.compose\.)/';

    public const PROTECTED_PROJECTS = ['orvya'];

    public const PROTECTED_NETWORKS = ['dockerproxy', 'bridge', 'host', 'none'];

    private const APPS_NETWORK = 'orvya_apps';

    private const FORBIDDEN_SECOPT = '/unconfined|no-new-privileges[=:]false|label[=:]disable/i';

    private const SPEC_KEYS = ['name', 'image', 'pull', 'command', 'entrypoint', 'user', 'workingDir', 'env', 'ports', 'mounts', 'networks', 'labels', 'restartPolicy', 'resources', 'healthcheck', 'logging'];

    private const FORBIDDEN_KEYS = [
        'privileged' => ['PRIVILEGED_FORBIDDEN', 'Containers privilegiados não são permitidos.'],
        'Privileged' => ['PRIVILEGED_FORBIDDEN', 'Containers privilegiados não são permitidos.'],
        'capAdd' => ['CAP_FORBIDDEN', 'Capabilities adicionais não são permitidas neste formulário.'],
        'CapAdd' => ['CAP_FORBIDDEN', 'Capabilities adicionais não são permitidas neste formulário.'],
        'networkMode' => ['NETWORK_MODE_FORBIDDEN', 'Use a lista de redes; network_mode não é permitido.'],
        'NetworkMode' => ['NETWORK_MODE_FORBIDDEN', 'Use a lista de redes; network_mode não é permitido.'],
        'pid' => ['PID_HOST_FORBIDDEN', 'Namespace de PID do host não é permitido.'],
        'PidMode' => ['PID_HOST_FORBIDDEN', 'Namespace de PID do host não é permitido.'],
        'ipc' => ['IPC_HOST_FORBIDDEN', 'Namespace IPC do host não é permitido.'],
        'IpcMode' => ['IPC_HOST_FORBIDDEN', 'Namespace IPC do host não é permitido.'],
        'uts' => ['UTS_HOST_FORBIDDEN', 'Namespace UTS do host não é permitido.'],
        'usernsMode' => ['USERNS_HOST_FORBIDDEN', 'userns_mode não é permitido.'],
        'devices' => ['DEVICES_FORBIDDEN', 'Acesso a dispositivos do host não é permitido.'],
        'Devices' => ['DEVICES_FORBIDDEN', 'Acesso a dispositivos do host não é permitido.'],
        'deviceCgroupRules' => ['DEVICES_FORBIDDEN', 'Regras de cgroup de dispositivo não são permitidas.'],
        'deviceRequests' => ['DEVICES_FORBIDDEN', 'DeviceRequests não são permitidos.'],
        'securityOpt' => ['SECURITY_OPT_FORBIDDEN', 'security_opt não é permitido.'],
        'sysctls' => ['SYSCTLS_FORBIDDEN', 'sysctls não são permitidos.'],
        'cgroupParent' => ['CGROUP_PARENT_FORBIDDEN', 'cgroup_parent não é permitido.'],
        'runtime' => ['RUNTIME_FORBIDDEN', 'Somente o runtime padrão (runc) é permitido.'],
        'volumesFrom' => ['VOLUMES_FROM_FORBIDDEN', 'volumes_from não é permitido.'],
        'binds' => ['BIND_OUTSIDE_ALLOWLIST', 'Use "mounts"; Binds não são aceitos.'],
        'Binds' => ['BIND_OUTSIDE_ALLOWLIST', 'Use "mounts"; Binds não são aceitos.'],
        'HostConfig' => ['UNKNOWN_FIELD', 'HostConfig não é aceito; use os campos do formulário.'],
        'build' => ['BUILD_FORBIDDEN', 'Build de imagens não é permitido no servidor.'],
    ];

    private const TOP_KEYS = ['version', 'name', 'services', 'volumes', 'networks'];

    private const SERVICE_KEYS = [
        'image', 'command', 'entrypoint', 'environment', 'ports', 'expose', 'volumes', 'networks', 'labels', 'restart', 'deploy', 'healthcheck',
        'depends_on', 'user', 'working_dir', 'logging', 'mem_limit', 'memswap_limit', 'cpus', 'pids_limit', 'container_name', 'hostname', 'stop_grace_period',
        'stop_signal', 'init', 'read_only', 'tmpfs', 'cap_drop', 'cap_add', 'security_opt', 'ulimits', 'extra_hosts', 'tty', 'stdin_open', 'pull_policy', 'shm_size', 'privileged',
    ];

    private const SERVICE_FORBIDDEN = [
        'build' => ['BUILD_FORBIDDEN', 'build: não é permitido (imagens não são construídas no servidor).'],
        'env_file' => ['ENV_FILE_FORBIDDEN', 'env_file lê arquivos do host; use environment.'],
        'secrets' => ['SECRETS_FORBIDDEN', 'secrets com arquivo do host não são permitidos; use environment.'],
        'configs' => ['CONFIGS_FORBIDDEN', 'configs com arquivo do host não são permitidos.'],
        'devices' => ['DEVICES_FORBIDDEN', 'Acesso a dispositivos do host não é permitido.'],
        'device_cgroup_rules' => ['DEVICES_FORBIDDEN', 'Regras de cgroup de dispositivo não são permitidas.'],
        'sysctls' => ['SYSCTLS_FORBIDDEN', 'sysctls não são permitidos.'],
        'cgroup_parent' => ['CGROUP_PARENT_FORBIDDEN', 'cgroup_parent não é permitido.'],
        'volumes_from' => ['VOLUMES_FROM_FORBIDDEN', 'volumes_from não é permitido.'],
        'extends' => ['EXTENDS_FORBIDDEN', 'extends lê arquivos do host e não é permitido.'],
        'gpus' => ['DEVICES_FORBIDDEN', 'GPUs não são permitidas.'],
        'network_mode' => ['NETWORK_MODE_FORBIDDEN', 'network_mode não é permitido; use networks.'],
        'pid' => ['PID_HOST_FORBIDDEN', 'pid não é permitido.'],
        'ipc' => ['IPC_HOST_FORBIDDEN', 'ipc não é permitido.'],
        'uts' => ['UTS_HOST_FORBIDDEN', 'uts não é permitido.'],
        'userns_mode' => ['USERNS_HOST_FORBIDDEN', 'userns_mode não é permitido.'],
        'runtime' => ['RUNTIME_FORBIDDEN', 'Somente o runtime padrão (runc) é permitido.'],
        'cgroup' => ['CGROUP_PARENT_FORBIDDEN', 'cgroup não é permitido.'],
    ];

    private static function v(string $path, string $rule, string $message): array
    {
        return ['path' => $path, 'rule' => $rule, 'message' => $message];
    }

    /** typeof === 'object' e não nulo (lista inclusive). */
    private static function isObjectLike(mixed $x): bool
    {
        return is_array($x) || $x instanceof stdClass;
    }

    /** Array.isArray: objeto vazio é `stdClass`; `[]` é lista. Mapa não vazio tem chaves não sequenciais. */
    private static function isList(mixed $x): bool
    {
        return is_array($x) && array_is_list($x);
    }

    private static function entries(mixed $x): array
    {
        return is_array($x) ? $x : [];
    }

    private static function at(mixed $x, string $k): mixed
    {
        return is_array($x) ? ($x[$k] ?? null) : null;
    }

    private static function isInteger(mixed $n): bool
    {
        return is_int($n) || (is_float($n) && is_finite($n) && floor($n) === $n);
    }

    private static function str(mixed $x): string
    {
        if (is_bool($x)) {
            return $x ? 'true' : 'false';
        }
        if ($x === null) {
            return 'null';
        }

        return is_scalar($x) ? (string) $x : '[object Object]';
    }

    public static function normalizePath(string $p): string
    {
        $abs = str_starts_with($p, '/');
        $out = [];
        foreach (explode('/', $p) as $seg) {
            if ($seg === '' || $seg === '.') {
                continue;
            }
            if ($seg === '..') {
                array_pop($out);
            } else {
                $out[] = $seg;
            }
        }
        $joined = ($abs ? '/' : '').implode('/', $out);

        return $joined !== '' ? $joined : ($abs ? '/' : '.');
    }

    private static function platformName(string $name): bool
    {
        foreach (self::PROTECTED_PROJECTS as $p) {
            if (str_starts_with($name, $p.'_')) {
                return true;
            }
        }

        return false;
    }

    public static function isProtectedVolume(string $name, array $extra = []): bool
    {
        return self::platformName($name) || in_array($name, $extra, true);
    }

    public static function isProtectedNetwork(string $name, array $extra = []): bool
    {
        return $name !== self::APPS_NETWORK && (self::platformName($name) || in_array($name, self::PROTECTED_NETWORKS, true) || in_array($name, $extra, true));
    }

    public static function hasPlatformLabels(mixed $labels, array $projects = []): bool
    {
        $labels = self::entries($labels);

        return ($labels['orvya.protected'] ?? null) === 'true' || in_array($labels['com.docker.compose.project'] ?? '', [...self::PROTECTED_PROJECTS, ...$projects], true);
    }

    /** @return array{registry: string, repo: string, tag: string}|null */
    public static function parseImage(string $ref): ?array
    {
        if ($ref === '' || mb_strlen($ref) > 255 || preg_match(self::IMAGE_RE, $ref) !== 1) {
            return null;
        }
        $rest = explode('@', $ref)[0];
        $registry = 'docker.io';
        $first = explode('/', $rest)[0];
        if (str_contains($rest, '/') && (str_contains($first, '.') || str_contains($first, ':') || $first === 'localhost')) {
            $registry = $first;
            $rest = substr($rest, strlen($first) + 1);
        }
        $ci = strrpos($rest, ':');
        $hasTag = $ci !== false && $ci > 0;
        $repo = $hasTag ? substr($rest, 0, $ci) : $rest;
        $tag = $hasTag ? substr($rest, $ci + 1) : 'latest';

        return ['registry' => $registry, 'repo' => $registry === 'docker.io' && ! str_contains($repo, '/') ? "library/$repo" : $repo, 'tag' => $tag];
    }

    private static function glob(string $pattern, string $s): bool
    {
        return preg_match('/^'.implode('.*', array_map(static fn ($x) => preg_quote($x, '/'), explode('*', $pattern))).'$/D', $s) === 1;
    }

    private static function checkImage(string $path, mixed $image, array $ctx, array &$out): void
    {
        if (! is_string($image) || Js::trim($image) === '') {
            $out[] = self::v($path, 'IMAGE_REQUIRED', 'Informe a imagem.');

            return;
        }
        $p = self::parseImage(Js::trim($image));
        if (! $p) {
            $out[] = self::v($path, 'IMAGE_INVALID', 'Referência de imagem inválida.');

            return;
        }
        if (! in_array($p['registry'], $ctx['allowedRegistries'], true)) {
            $out[] = self::v($path, 'REGISTRY_NOT_ALLOWED', "O registry {$p['registry']} não está na lista permitida (".implode(', ', $ctx['allowedRegistries']).').');

            return;
        }
        if ($ctx['allowedImagePatterns'] !== []) {
            foreach ($ctx['allowedImagePatterns'] as $g) {
                if (self::glob($g, "{$p['registry']}/{$p['repo']}")) {
                    return;
                }
            }
            $out[] = self::v($path, 'IMAGE_NOT_ALLOWED', 'A imagem não corresponde a nenhum padrão permitido.');
        }
    }

    private static function checkBind(string $path, mixed $source, array $ctx, array &$out): void
    {
        if (! is_string($source) || $source === '') {
            $out[] = self::v($path, 'BIND_SOURCE_REQUIRED', 'Informe a origem do bind mount.');

            return;
        }
        if (! str_starts_with($source, '/')) {
            $out[] = self::v($path, 'BIND_RELATIVE', 'A origem do bind mount precisa ser um caminho absoluto.');

            return;
        }
        if (in_array('..', explode('/', $source), true)) {
            $out[] = self::v($path, 'BIND_TRAVERSAL', 'Caminhos com ".." não são permitidos.');

            return;
        }
        $norm = self::normalizePath($source);
        $trimmed = strlen($norm) > 1 ? rtrim($norm, '/') : $norm;
        $forbidden = false;
        foreach (self::FORBIDDEN_BIND as $f) {
            if ($trimmed === $f || ($f !== '/' && str_ends_with($f, '.sock') && str_starts_with($trimmed, $f))) {
                $forbidden = true;
                break;
            }
        }
        if ($forbidden || preg_match('/docker\.sock$/D', $trimmed) === 1) {
            $out[] = self::v($path, 'BIND_FORBIDDEN', "O caminho $trimmed nunca pode ser montado.");

            return;
        }
        $withSlash = "$trimmed/";
        foreach ($ctx['bindMountAllowlist'] as $pre) {
            if (str_starts_with($withSlash, str_ends_with($pre, '/') ? $pre : "$pre/")) {
                return;
            }
        }
        $out[] = self::v($path, 'BIND_OUTSIDE_ALLOWLIST', 'Bind mount fora de '.implode(', ', $ctx['bindMountAllowlist']).' não é permitido.');
    }

    private static function checkLabels(string $path, mixed $labels, array &$out): void
    {
        if ($labels === null) {
            return;
        }
        $entries = [];
        if (self::isList($labels)) {
            foreach ($labels as $l) {
                $parts = explode('=', self::str($l));
                $entries[] = [$parts[0], implode('=', array_slice($parts, 1))];
            }
        } elseif (is_array($labels)) {
            foreach ($labels as $k => $val) {
                $entries[] = [(string) $k, $val];
            }
        } elseif (! ($labels instanceof stdClass)) {
            $out[] = self::v($path, 'LABELS_INVALID', 'Labels inválidas.');
        }
        foreach ($entries as [$k, $val]) {
            if (preg_match(self::RESERVED_LABEL, $k) === 1) {
                $out[] = self::v("$path.$k", 'LABEL_RESERVED', 'Labels com prefixo orvya. ou com.docker.compose. são reservadas.');
            }
            if (! is_string($val) && ! is_int($val) && ! is_float($val) && ! is_bool($val)) {
                $out[] = self::v("$path.$k", 'LABEL_INVALID', 'O valor da label precisa ser texto.');
            }
        }
    }

    private static function checkCaps(string $path, mixed $caps, array $ctx, array &$out, bool $present): void
    {
        if (! $present) {
            return;
        }
        if (! self::isList($caps)) {
            $out[] = self::v($path, 'CAP_INVALID', 'Lista de capabilities inválida.');

            return;
        }
        foreach ($caps as $i => $c) {
            $name = preg_replace('/^CAP_/', '', strtoupper(self::str($c)));
            if (! in_array($name, $ctx['allowedCapAdd'], true)) {
                $out[] = self::v("{$path}[$i]", 'CAP_FORBIDDEN', "A capability $name não é permitida.");
            }
        }
    }

    private static function checkNetworkName(string $path, string $name, array $ctx, array &$out): void
    {
        if ($name === 'host' || str_starts_with($name, 'container:') || str_starts_with($name, 'service:')) {
            $out[] = self::v($path, 'NETWORK_MODE_FORBIDDEN', "O modo de rede $name não é permitido.");

            return;
        }
        if ($name === 'none') {
            return;
        }
        if (! ($ctx['protectedProject'] ?? false) && self::isProtectedNetwork($name, $ctx['protectedNetworks']) && $name !== 'bridge') {
            $out[] = self::v($path, 'NETWORK_PROTECTED', "A rede $name é exclusiva da plataforma.");
        }
    }

    private static function checkVolumeName(string $path, string $name, array $ctx, array &$out): void
    {
        if (! ($ctx['protectedProject'] ?? false) && self::isProtectedVolume($name, $ctx['protectedVolumes'])) {
            $out[] = self::v($path, 'VOLUME_PROTECTED', "O volume $name é exclusivo da plataforma.");
        }
    }

    private static function jsNum(mixed $x): int|float
    {
        return $x === null ? NAN : Js::number($x);
    }

    private static function checkPort(string $path, ?string $hostIp, mixed $hostPort, mixed $containerPort, bool $isPublic, array &$out, array &$warnings): void
    {
        $cp = self::jsNum($containerPort);
        if (! self::isInteger($cp) || $cp < 1 || $cp > 65535) {
            $out[] = self::v("$path.containerPort", 'PORT_INVALID', 'Porta do container inválida (1–65535).');
        }
        if ($hostPort !== null && $hostPort !== '') {
            $hp = self::jsNum($hostPort);
            if (! self::isInteger($hp) || $hp < 1024 || $hp > 65535) {
                $out[] = self::v("$path.hostPort", 'HOST_PORT_RANGE', 'A porta do host deve estar entre 1024 e 65535 (80/443 pertencem ao proxy).');
            }
        }
        $ip = $hostIp ?? '127.0.0.1';
        if ($ip === '0.0.0.0' || $ip === '::') {
            if (! $isPublic) {
                $out[] = self::v("$path.hostIp", 'PUBLIC_PORT_NOT_CONFIRMED', 'Para expor em 0.0.0.0 marque "Expor publicamente".');
            } else {
                $warnings[] = self::v("$path.hostIp", 'PUBLIC_PORT', 'A porta ficará acessível publicamente.');
            }
        } elseif (preg_match('/^(127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+)$/D', $ip) !== 1) {
            $out[] = self::v("$path.hostIp", 'HOST_IP_INVALID', 'IP do host inválido.');
        }
    }

    private static function checkResources(string $path, array $r, array $ctx, array &$out): void
    {
        if (array_key_exists('memoryBytes', $r) && $r['memoryBytes'] !== null) {
            $m = $r['memoryBytes'];
            if (! is_finite((float) $m) || $m < 6 * 1024 * 1024) {
                $out[] = self::v("$path.memory", 'MEMORY_INVALID', 'Limite de memória inválido (mínimo 6 MB).');
            } elseif ($m > $ctx['hostMemBytes'] * 0.8) {
                $out[] = self::v("$path.memory", 'MEMORY_TOO_HIGH', 'O limite de memória não pode passar de 80% da RAM do host.');
            }
        }
        if (array_key_exists('cpus', $r) && $r['cpus'] !== null && (! is_finite((float) $r['cpus']) || $r['cpus'] <= 0 || $r['cpus'] > $ctx['cpuCount'])) {
            $out[] = self::v("$path.cpus", 'CPUS_INVALID', "CPUs deve ser maior que 0 e no máximo {$ctx['cpuCount']}.");
        }
        if (array_key_exists('pids', $r) && $r['pids'] !== null && (! self::isInteger($r['pids']) || $r['pids'] < 1 || $r['pids'] > 4096)) {
            $out[] = self::v("$path.pidsLimit", 'PIDS_INVALID', 'Limite de PIDs entre 1 e 4096.');
        }
    }

    public static function parseBytes(mixed $x): int|float|null
    {
        if ($x === null || $x === '') {
            return null;
        }
        if (is_int($x) || is_float($x)) {
            return $x;
        }
        if (preg_match('/^(\d+(?:\.\d+)?)\s*([bkmg]?)i?b?$/iD', Js::trim(self::str($x)), $m) !== 1) {
            return NAN;
        }
        $mult = ['' => 1, 'b' => 1, 'k' => 1024, 'm' => 1024 ** 2, 'g' => 1024 ** 3][strtolower($m[2])];

        return (int) floor(((float) $m[1]) * $mult + 0.5);
    }

    private static function keysOf(mixed $x): array
    {
        return is_array($x) ? array_map('strval', array_keys($x)) : [];
    }

    /** @return array{violations: list<array>, warnings: list<array>} */
    public static function validateContainerSpec(mixed $spec, array $ctx): array
    {
        $out = [];
        $warnings = [];
        if (! ($spec instanceof stdClass) && (! is_array($spec) || ($spec !== [] && array_is_list($spec)))) {
            return ['violations' => [self::v('', 'SPEC_INVALID', 'Especificação inválida.')], 'warnings' => $warnings];
        }
        $s = is_array($spec) ? $spec : [];
        foreach ($s as $k => $val) {
            $k = (string) $k;
            if (isset(self::FORBIDDEN_KEYS[$k])) {
                if ($k === 'privileged' && $val === false) {
                    continue;
                }
                $out[] = self::v($k, self::FORBIDDEN_KEYS[$k][0], self::FORBIDDEN_KEYS[$k][1]);
            } elseif (! in_array($k, self::SPEC_KEYS, true)) {
                $out[] = self::v($k, 'UNKNOWN_FIELD', "Campo não suportado: $k.");
            }
        }
        if (! is_string($s['name'] ?? null) || preg_match(self::NAME_RE, $s['name']) !== 1) {
            $out[] = self::v('name', 'NAME_INVALID', 'Nome inválido (letras, números, _ . -; 2–63 caracteres).');
        }
        self::checkImage('image', $s['image'] ?? null, $ctx, $out);
        foreach (['command', 'entrypoint'] as $k) {
            if (array_key_exists($k, $s)) {
                $bad = ! self::isList($s[$k]) || count($s[$k]) > 100;
                if (! $bad) {
                    foreach ($s[$k] as $x) {
                        $bad = $bad || ! is_string($x);
                    }
                }
                if ($bad) {
                    $out[] = self::v($k, 'COMMAND_INVALID', 'Informe o comando como lista de argumentos.');
                }
            }
        }
        if (array_key_exists('user', $s) && (! is_string($s['user']) || preg_match('/^[\w.-]{0,32}(:[\w.-]{0,32})?$/D', $s['user']) !== 1)) {
            $out[] = self::v('user', 'USER_INVALID', 'Usuário inválido.');
        }
        if (array_key_exists('workingDir', $s) && (! is_string($s['workingDir']) || ($s['workingDir'] !== '' && ! str_starts_with($s['workingDir'], '/')))) {
            $out[] = self::v('workingDir', 'WORKDIR_INVALID', 'Diretório de trabalho deve ser absoluto.');
        }
        if (array_key_exists('env', $s)) {
            if (! self::isList($s['env'])) {
                $out[] = self::v('env', 'ENV_INVALID', 'Variáveis inválidas.');
            } else {
                $seen = [];
                foreach ($s['env'] as $i => $e) {
                    $key = self::at($e, 'key');
                    if (! is_string($key) || preg_match(self::ENV_KEY_RE, $key) !== 1) {
                        $out[] = self::v("env[$i].key", 'ENV_KEY_INVALID', 'Chave inválida (letras, números e _; não inicia com número).');
                    } elseif (isset($seen[$key])) {
                        $out[] = self::v("env[$i].key", 'ENV_KEY_DUPLICATE', 'Chave repetida.');
                    } else {
                        $seen[$key] = true;
                    }
                    $value = self::at($e, 'value');
                    if (! Js::truthy(self::at($e, 'keep')) && $value !== null && ! is_string($value)) {
                        $out[] = self::v("env[$i].value", 'ENV_VALUE_INVALID', 'O valor precisa ser texto.');
                    }
                }
            }
        }
        if (array_key_exists('ports', $s)) {
            if (! self::isList($s['ports'])) {
                $out[] = self::v('ports', 'PORTS_INVALID', 'Portas inválidas.');
            } else {
                foreach ($s['ports'] as $i => $p) {
                    $hostIp = self::at($p, 'hostIp');
                    self::checkPort("ports[$i]", is_string($hostIp) ? $hostIp : null, self::at($p, 'hostPort'), self::at($p, 'containerPort'), Js::truthy(self::at($p, 'public')), $out, $warnings);
                    $proto = self::at($p, 'protocol');
                    if ($proto !== null && ! in_array($proto, ['tcp', 'udp'], true)) {
                        $out[] = self::v("ports[$i].protocol", 'PROTOCOL_INVALID', 'Protocolo deve ser tcp ou udp.');
                    }
                }
            }
        }
        if (array_key_exists('mounts', $s)) {
            if (! self::isList($s['mounts'])) {
                $out[] = self::v('mounts', 'MOUNTS_INVALID', 'Montagens inválidas.');
            } else {
                foreach ($s['mounts'] as $i => $m) {
                    $p = "mounts[$i]";
                    $target = self::at($m, 'target');
                    if (! is_string($target) || ! str_starts_with($target, '/')) {
                        $out[] = self::v("$p.target", 'MOUNT_TARGET_INVALID', 'Destino deve ser um caminho absoluto.');
                    }
                    $type = self::at($m, 'type');
                    $source = self::at($m, 'source');
                    if ($type === 'bind') {
                        self::checkBind("$p.source", $source, $ctx, $out);
                    } elseif ($type === 'volume') {
                        if (! is_string($source) || preg_match(self::NAME_RE, $source) !== 1) {
                            $out[] = self::v("$p.source", 'VOLUME_NAME_INVALID', 'Nome de volume inválido.');
                        } else {
                            self::checkVolumeName("$p.source", $source, $ctx, $out);
                        }
                    } elseif ($type !== 'tmpfs') {
                        $out[] = self::v("$p.type", 'MOUNT_TYPE_INVALID', 'Tipo deve ser volume, bind ou tmpfs.');
                    }
                }
            }
        }
        if (array_key_exists('networks', $s)) {
            if (! self::isList($s['networks'])) {
                $out[] = self::v('networks', 'NETWORKS_INVALID', 'Redes inválidas.');
            } else {
                foreach ($s['networks'] as $i => $n) {
                    if (! is_string($n) || $n === '') {
                        $out[] = self::v("networks[$i]", 'NETWORK_INVALID', 'Rede inválida.');
                    } else {
                        self::checkNetworkName("networks[$i]", $n, $ctx, $out);
                    }
                }
            }
        }
        if (array_key_exists('labels', $s)) {
            self::checkLabels('labels', $s['labels'], $out);
        }
        if (array_key_exists('restartPolicy', $s) && ! in_array(self::at($s['restartPolicy'], 'name'), ['no', 'on-failure', 'unless-stopped', 'always'], true)) {
            $out[] = self::v('restartPolicy.name', 'RESTART_POLICY_INVALID', 'Política de reinício inválida.');
        }
        if (array_key_exists('resources', $s)) {
            $r = self::entries($s['resources']);
            $checks = [];
            if (array_key_exists('memoryMb', $r)) {
                $checks['memoryBytes'] = self::jsNum($r['memoryMb']) * 1024 * 1024;
            }
            if (array_key_exists('cpus', $r)) {
                $checks['cpus'] = self::jsNum($r['cpus']);
            }
            if (array_key_exists('pidsLimit', $r)) {
                $checks['pids'] = self::jsNum($r['pidsLimit']);
            }
            self::checkResources('resources', $checks, $ctx, $out);
        }
        if (array_key_exists('healthcheck', $s) && $s['healthcheck'] !== null) {
            $t = self::at($s['healthcheck'], 'test');
            if (! self::isList($t) || ! in_array($t[0] ?? null, ['CMD', 'CMD-SHELL', 'NONE'], true)) {
                $out[] = self::v('healthcheck.test', 'HEALTHCHECK_INVALID', 'O teste deve iniciar com CMD, CMD-SHELL ou NONE.');
            }
        }
        if (array_key_exists('logging', $s) && ! in_array(self::at($s['logging'], 'driver'), ['json-file', 'local'], true)) {
            $out[] = self::v('logging.driver', 'LOG_DRIVER_FORBIDDEN', 'Driver de log deve ser json-file ou local.');
        }

        return ['violations' => $out, 'warnings' => $warnings];
    }

    /** Campos presentes na origem: chave ausente continua ausente no JSON, como `undefined`. */
    private static function pick(mixed $src, array $keys): array
    {
        $out = [];
        foreach ($keys as $k) {
            if (is_array($src) && array_key_exists($k, $src)) {
                $out[$k] = $src[$k];
            }
        }

        return $out;
    }

    /** Resposta do detalhe por allowlist: `maskAll` omite comando, entrypoint, healthcheck e labels que não são da plataforma. */
    public static function containerView(mixed $c, bool $maskAll): array
    {
        $cfg = self::entries(self::at($c, 'Config'));
        $hc = self::at($c, 'HostConfig');
        $st = self::at($c, 'State');
        $labels = [];
        foreach (self::entries($cfg['Labels'] ?? null) as $k => $v) {
            if (! $maskAll || preg_match(self::RESERVED_LABEL, (string) $k) === 1) {
                $labels[$k] = $v;
            }
        }
        $state = self::pick($st, ['Status', 'Running', 'StartedAt', 'FinishedAt', 'ExitCode']);
        if (Js::truthy(self::at($st, 'Health'))) {
            $state['Health'] = self::pick(self::at($st, 'Health'), ['Status']);
        }
        $config = self::pick($cfg, ['Image', 'User', 'WorkingDir', 'Tty', 'Env']);
        $config['Labels'] = Js::obj($labels);
        if (! $maskAll) {
            $config += self::pick($cfg, ['Cmd', 'Entrypoint', 'Healthcheck']);
        }
        $networks = [];
        foreach (array_keys(self::entries(self::at(self::at($c, 'NetworkSettings'), 'Networks'))) as $n) {
            $networks[$n] = new stdClass;
        }

        return self::pick($c, ['Id', 'Name', 'Created', 'Image', 'RestartCount']) + [
            'State' => Js::obj($state),
            'Config' => Js::obj($config),
            'HostConfig' => Js::obj(self::pick($hc, ['PortBindings', 'RestartPolicy', 'Memory', 'NanoCpus', 'PidsLimit'])),
            'Mounts' => array_map(static fn ($m) => Js::obj(self::pick($m, ['Type', 'Name', 'Source', 'Destination', 'RW'])), array_values(self::entries(self::at($c, 'Mounts')))),
            'NetworkSettings' => ['Networks' => Js::obj($networks)],
        ] + self::pick($c, ['name', 'protected', 'project', 'role', 'managed']);
    }

    /** @return array{hostIp?: string, hostPort?: string, containerPort: string, protocol: string}|null */
    private static function parsePortShort(string $s): ?array
    {
        $slash = explode('/', $s);
        $proto = $slash[1] ?? 'tcp';
        $parts = explode(':', $slash[0]);
        if (count($parts) === 1) {
            return ['containerPort' => $parts[0], 'protocol' => $proto];
        }
        if (count($parts) === 2) {
            return ['hostPort' => $parts[0], 'containerPort' => $parts[1], 'protocol' => $proto];
        }
        if (count($parts) === 3) {
            return ['hostIp' => $parts[0], 'hostPort' => $parts[1], 'containerPort' => $parts[2], 'protocol' => $proto];
        }

        return null;
    }

    private static function composeResourceName(string $project, string $name, mixed $def): string
    {
        $defName = self::at($def, 'name');
        if ($defName !== null) {
            return self::str($defName);
        }
        $external = self::at($def, 'external');
        $extName = self::at($external, 'name');
        if ($extName !== null) {
            return self::str($extName);
        }

        return Js::truthy($external) ? $name : "{$project}_{$name}";
    }

    private static function checkInterpolation(string $path, mixed $value, array &$out): void
    {
        if (is_string($value)) {
            if (str_contains($value, '$')) {
                $out[] = self::v($path, 'INTERPOLATION_FORBIDDEN', 'Interpolação com $ só é permitida em environment.');
            }

            return;
        }
        if (! is_array($value)) {
            return;
        }
        foreach ($value as $k => $item) {
            $p = "$path.$k";
            if (str_contains((string) $k, '$')) {
                $out[] = self::v($p, 'INTERPOLATION_FORBIDDEN', 'Interpolação com $ só é permitida em environment.');
            }
            self::checkInterpolation($p, $item, $out);
        }
    }

    /** @return array{violations: list<array>, warnings: list<array>, normalized?: array} */
    public static function validateCompose(string $project, mixed $doc, array $ctx): array
    {
        $out = [];
        $warnings = [];
        if (preg_match(self::PROJECT_RE, $project) !== 1) {
            $out[] = self::v('project', 'PROJECT_INVALID', 'Nome de projeto inválido (minúsculas, números, _ e -; 2–41 caracteres).');
        }
        if (! ($doc instanceof stdClass) && (! is_array($doc) || ($doc !== [] && array_is_list($doc)))) {
            return ['violations' => [...$out, self::v('', 'COMPOSE_INVALID', 'O arquivo precisa ser um objeto YAML com "services".')], 'warnings' => $warnings];
        }
        $d = is_array($doc) ? $doc : [];
        foreach ($d as $k => $val) {
            $k = (string) $k;
            if (str_starts_with($k, 'x-')) {
                continue;
            }
            if ($k !== 'services') {
                self::checkInterpolation($k, $val, $out);
            }
            if ($k === 'secrets' || $k === 'configs') {
                $out[] = self::v($k, strtoupper($k).'_FORBIDDEN', "$k de nível superior lê arquivos do host e não é permitido.");
            } elseif ($k === 'include') {
                $out[] = self::v($k, 'INCLUDE_FORBIDDEN', 'include lê arquivos do host e não é permitido.');
            } elseif (! in_array($k, self::TOP_KEYS, true)) {
                $out[] = self::v($k, 'UNKNOWN_FIELD', "Chave não suportada: $k.");
            }
        }
        if (array_key_exists('name', $d) && $d['name'] !== $project) {
            $out[] = self::v('name', 'PROJECT_MISMATCH', 'O campo name deve ser igual ao projeto.');
        }
        $services = $d['services'] ?? null;
        if (! is_array($services) || array_is_list($services)) {
            $out[] = self::v('services', 'SERVICES_REQUIRED', 'Defina ao menos um serviço.');

            return ['violations' => $out, 'warnings' => $warnings];
        }
        if (count($services) > 30) {
            $out[] = self::v('services', 'TOO_MANY_SERVICES', 'Máximo de 30 serviços por stack.');
        }

        $topVolumes = self::isObjectLike($d['volumes'] ?? null) ? self::entries($d['volumes']) : [];
        foreach ($topVolumes as $name => $def) {
            $name = (string) $name;
            $p = "volumes.$name";
            self::checkVolumeName($p, self::composeResourceName($project, $name, $def), $ctx, $out);
            if (Js::truthy(self::at($def, 'driver_opts'))) {
                $out[] = self::v("$p.driver_opts", 'VOLUME_DRIVER_OPTS_FORBIDDEN', 'driver_opts não é permitido (pode montar caminhos do host).');
            }
            $driver = self::at($def, 'driver');
            if (Js::truthy($driver) && $driver !== 'local') {
                $out[] = self::v("$p.driver", 'VOLUME_DRIVER_FORBIDDEN', 'Somente o driver local é permitido.');
            }
            self::checkLabels("$p.labels", self::at($def, 'labels'), $out);
        }
        $topNetworks = self::isObjectLike($d['networks'] ?? null) ? self::entries($d['networks']) : [];
        foreach ($topNetworks as $name => $def) {
            $name = (string) $name;
            $p = "networks.$name";
            self::checkNetworkName($p, self::composeResourceName($project, $name, $def), $ctx, $out);
            $driver = self::at($def, 'driver');
            if (Js::truthy($driver) && ! in_array($driver, ['bridge', 'overlay'], true)) {
                $out[] = self::v("$p.driver", 'NETWORK_DRIVER_FORBIDDEN', 'Somente redes bridge são permitidas.');
            }
            if (Js::truthy(self::at($def, 'driver_opts'))) {
                $out[] = self::v("$p.driver_opts", 'NETWORK_DRIVER_OPTS_FORBIDDEN', 'driver_opts não é permitido.');
            }
            self::checkLabels("$p.labels", self::at($def, 'labels'), $out);
        }

        foreach ($services as $svcName => $svc) {
            $svcName = (string) $svcName;
            $base = "services.$svcName";
            if (preg_match('/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/D', $svcName) !== 1) {
                $out[] = self::v($base, 'SERVICE_NAME_INVALID', 'Nome de serviço inválido.');
            }
            if ($svc instanceof stdClass) {
                $svc = [];
            }
            if (! is_array($svc) || ($svc !== [] && array_is_list($svc))) {
                $out[] = self::v($base, 'SERVICE_INVALID', 'Serviço inválido.');

                continue;
            }
            foreach ($svc as $k => $val) {
                $k = (string) $k;
                if (str_starts_with($k, 'x-')) {
                    continue;
                }
                if ($k !== 'environment') {
                    self::checkInterpolation("$base.$k", $val, $out);
                }
                if (isset(self::SERVICE_FORBIDDEN[$k])) {
                    $out[] = self::v("$base.$k", self::SERVICE_FORBIDDEN[$k][0], self::SERVICE_FORBIDDEN[$k][1]);
                } elseif (! in_array($k, self::SERVICE_KEYS, true)) {
                    $out[] = self::v("$base.$k", 'UNKNOWN_FIELD', "Chave não suportada: $k.");
                }
            }
            if (array_key_exists('privileged', $svc) && $svc['privileged'] !== false) {
                $out[] = self::v("$base.privileged", 'PRIVILEGED_FORBIDDEN', 'Containers privilegiados não são permitidos.');
            }
            self::checkImage("$base.image", $svc['image'] ?? null, $ctx, $out);
            self::checkCaps("$base.cap_add", $svc['cap_add'] ?? null, $ctx, $out, array_key_exists('cap_add', $svc));
            if (array_key_exists('security_opt', $svc)) {
                if (! self::isList($svc['security_opt'])) {
                    $out[] = self::v("$base.security_opt", 'SECURITY_OPT_FORBIDDEN', 'security_opt inválido.');
                } else {
                    foreach ($svc['security_opt'] as $i => $o) {
                        if (preg_match(self::FORBIDDEN_SECOPT, self::str($o)) === 1) {
                            $out[] = self::v("$base.security_opt[$i]", 'SECURITY_OPT_FORBIDDEN', 'A opção '.self::str($o).' não é permitida.');
                        }
                    }
                }
            }
            if (array_key_exists('environment', $svc) && ! self::isObjectLike($svc['environment'])) {
                $out[] = self::v("$base.environment", 'ENV_INVALID', 'environment inválido.');
            }
            $logDriver = self::at($svc['logging'] ?? null, 'driver');
            if ($logDriver !== null && ! in_array($logDriver, ['json-file', 'local'], true)) {
                $out[] = self::v("$base.logging.driver", 'LOG_DRIVER_FORBIDDEN', 'Driver de log deve ser json-file ou local.');
            }
            if ($logDriver === null) {
                $svc['logging'] = ['driver' => 'json-file', 'options' => array_merge(['max-size' => '10m', 'max-file' => '3'], self::entries(self::at($svc['logging'] ?? null, 'options')))];
            }
            self::checkLabels("$base.labels", $svc['labels'] ?? null, $out);
            $deploy = $svc['deploy'] ?? null;
            self::checkLabels("$base.deploy.labels", self::at($deploy, 'labels'), $out);
            if (Js::truthy($deploy)) {
                foreach (self::keysOf($deploy) as $k) {
                    if (! in_array($k, ['resources', 'labels', 'restart_policy', 'replicas'], true)) {
                        $out[] = self::v("$base.deploy.$k", 'UNKNOWN_FIELD', "Chave não suportada: deploy.$k.");
                    }
                }
                if (Js::truthy(self::at(self::at(self::at($deploy, 'resources'), 'reservations'), 'devices'))) {
                    $out[] = self::v("$base.deploy.resources.reservations.devices", 'DEVICES_FORBIDDEN', 'Dispositivos não são permitidos.');
                }
            }
            $lim = self::at(self::at($deploy, 'resources'), 'limits');
            $cpus = $svc['cpus'] ?? self::at($lim, 'cpus');
            $pids = $svc['pids_limit'] ?? self::at($lim, 'pids');
            $checks = [];
            $mem = self::parseBytes($svc['mem_limit'] ?? self::at($lim, 'memory'));
            if ($mem !== null) {
                $checks['memoryBytes'] = $mem;
            }
            if ($cpus !== null) {
                $checks['cpus'] = self::jsNum($cpus);
            }
            if ($pids !== null) {
                $checks['pids'] = $pids;
            }
            self::checkResources($base, $checks, $ctx, $out);
            if (($svc['pids_limit'] ?? null) === null && self::at($lim, 'pids') === null) {
                $svc['pids_limit'] = 512;
            }

            if (array_key_exists('ports', $svc)) {
                if (! self::isList($svc['ports'])) {
                    $out[] = self::v("$base.ports", 'PORTS_INVALID', 'ports deve ser uma lista.');
                } else {
                    foreach ($svc['ports'] as $i => $p) {
                        $pp = "$base.ports[$i]";
                        $hostIp = null;
                        $published = null;
                        $protocol = 'tcp';
                        if (is_string($p) || is_int($p) || is_float($p)) {
                            $r = self::parsePortShort((string) $p);
                            if (! $r) {
                                $out[] = self::v($pp, 'PORT_INVALID', 'Porta inválida.');

                                continue;
                            }
                            $hostIp = $r['hostIp'] ?? null;
                            $published = $r['hostPort'] ?? null;
                            $target = $r['containerPort'];
                            $protocol = $r['protocol'];
                        } elseif (is_array($p)) {
                            $hostIp = isset($p['host_ip']) ? self::str($p['host_ip']) : null;
                            $published = array_key_exists('published', $p) ? self::str($p['published']) : null;
                            $target = array_key_exists('target', $p) ? self::str($p['target']) : 'undefined';
                            $protocol = $p['protocol'] ?? 'tcp';
                        } else {
                            $out[] = self::v($pp, 'PORT_INVALID', 'Porta inválida.');

                            continue;
                        }
                        if (($published !== null && str_contains($published, '-')) || str_contains($target, '-')) {
                            $out[] = self::v($pp, 'PORT_RANGE_FORBIDDEN', 'Faixas de portas não são permitidas.');

                            continue;
                        }
                        self::checkPort($pp, $hostIp, $published, $target, $hostIp === '0.0.0.0', $out, $warnings);
                        $svc['ports'][$i] = ['target' => Js::number($target)] + (Js::truthy($published) ? ['published' => $published] : []) + ['host_ip' => $hostIp ?? '127.0.0.1', 'protocol' => $protocol, 'mode' => 'host'];
                    }
                }
            }
            if (array_key_exists('volumes', $svc)) {
                if (! self::isList($svc['volumes'])) {
                    $out[] = self::v("$base.volumes", 'MOUNTS_INVALID', 'volumes deve ser uma lista.');
                } else {
                    foreach ($svc['volumes'] as $i => $m) {
                        $mp = "$base.volumes[$i]";
                        $source = null;
                        if (is_string($m)) {
                            $parts = explode(':', $m);
                            $source = count($parts) > 1 ? $parts[0] : null;
                            $type = ($source === null || $source === '') ? 'volume' : (preg_match('/^[\/.~$]/', $source) === 1 ? 'bind' : 'volume');
                        } elseif (is_array($m)) {
                            $type = $m['type'] ?? 'volume';
                            $source = $m['source'] ?? null;
                            $propagation = self::at($m['bind'] ?? null, 'propagation');
                            if (Js::truthy($propagation) && str_contains(self::str($propagation), 'shared')) {
                                $out[] = self::v("$mp.bind.propagation", 'BIND_PROPAGATION_FORBIDDEN', 'Propagação compartilhada não é permitida.');
                            }
                        } else {
                            $out[] = self::v($mp, 'MOUNT_INVALID', 'Montagem inválida.');

                            continue;
                        }
                        if ($type === 'bind') {
                            self::checkBind("$mp.source", $source, $ctx, $out);
                        } elseif ($type === 'volume') {
                            if (Js::truthy($source)) {
                                $source = self::str($source);
                                if (! array_key_exists($source, $topVolumes)) {
                                    $out[] = self::v("$mp.source", 'VOLUME_UNDECLARED', "Declare o volume $source em volumes:.");
                                }
                                self::checkVolumeName("$mp.source", self::composeResourceName($project, $source, $topVolumes[$source] ?? null), $ctx, $out);
                            }
                        } elseif ($type !== 'tmpfs') {
                            $out[] = self::v("$mp.type", 'MOUNT_TYPE_INVALID', 'Tipo de montagem não permitido (npipe/cluster).');
                        }
                    }
                }
            }
            if (array_key_exists('networks', $svc)) {
                $names = self::isList($svc['networks']) ? $svc['networks'] : self::keysOf($svc['networks']);
                foreach ($names as $n) {
                    $n = self::str($n);
                    if ($n !== 'default' && ! array_key_exists($n, $topNetworks)) {
                        $out[] = self::v("$base.networks.$n", 'NETWORK_UNDECLARED', "Declare a rede $n em networks:.");
                    }
                    self::checkNetworkName("$base.networks.$n", self::composeResourceName($project, $n, $topNetworks[$n] ?? null), $ctx, $out);
                }
            }
            $labels = [];
            if (self::isList($svc['labels'] ?? null)) {
                foreach ($svc['labels'] as $l) {
                    $parts = explode('=', self::str($l));
                    $labels[$parts[0]] = implode('=', array_slice($parts, 1));
                }
            } else {
                $labels = self::entries($svc['labels'] ?? null);
            }
            $svc['labels'] = array_merge($labels, ['orvya.managed' => 'true', 'orvya.stack' => $project]);
            $services[$svcName] = $svc;
        }
        $d['services'] = $services;
        $d['name'] = $project;

        return ['violations' => $out, 'warnings' => $warnings, 'normalized' => $d];
    }
}
