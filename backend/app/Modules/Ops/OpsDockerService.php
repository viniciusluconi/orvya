<?php

namespace App\Modules\Ops;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Support\Js;
use App\Models\OpsOperation;
use App\Models\OpsStack;
use App\Models\Server;
use App\Models\ServerMetric;
use App\Models\User;
use RuntimeException;
use stdClass;
use Symfony\Component\Yaml\Exception\ParseException;
use Symfony\Component\Yaml\Yaml;
use Throwable;

/** Docker Manager na api: validação/proteção em profundidade + OpsOperation/AuditLog (docker.service.ts). */
class OpsDockerService
{
    private const SECRET_ENV_KEY = '/(PASS|SECRET|TOKEN|KEY|PRIVATE|CREDENTIAL)/i';

    /** Limite de nós após expandir aliases: mesmo propósito de `maxAliasCount: 100` no leitor original. */
    private const MAX_YAML_NODES = 20000;

    public function __construct(private OpsServersService $servers, private OpsOperationsService $ops) {}

    public static function specInvalid(array $violations): AppError
    {
        return new AppError(422, 'SPEC_INVALID', 'A especificação contém configurações não permitidas.', ['violations' => $violations]);
    }

    public static function confirmRequired(string $name): AppError
    {
        return new AppError(428, 'CONFIRMATION_REQUIRED', "Recurso protegido: digite o nome \"$name\" e marque \"Entendo que isso pode interromper a plataforma\".", ['confirmName' => $name]);
    }

    /** Redação de env (`KEY=VAL`): segredos sempre; SUPPORT → todos os valores. */
    public static function redactEnv(mixed $env, bool $all): array
    {
        return array_map(static function ($e) use ($all) {
            $s = (string) $e;
            $i = strpos($s, '=');
            if ($i === false) {
                return $e;
            }
            $k = substr($s, 0, $i);

            return $all || preg_match(self::SECRET_ENV_KEY, $k) === 1 ? "$k=••••" : $e;
        }, is_array($env) ? array_values($env) : []);
    }

    /** Converte o YAML lido com objetos em arrays, com `stdClass` só para o mapa vazio, contando os nós expandidos. */
    private static function plain(mixed $value, int &$nodes): mixed
    {
        if (++$nodes > self::MAX_YAML_NODES) {
            throw new RuntimeException('muitos aliases ou nós.');
        }
        if ($value instanceof stdClass) {
            $vars = get_object_vars($value);
            if ($vars === []) {
                return $value;
            }
            $out = [];
            foreach ($vars as $k => $v) {
                $out[$k] = self::plain($v, $nodes);
            }

            return $out;
        }
        if (is_array($value)) {
            $out = [];
            foreach ($value as $k => $v) {
                $out[$k] = self::plain($v, $nodes);
            }

            return $out;
        }

        return $value;
    }

    /** Lê YAML de forma segura (sem tags customizadas, expansão de aliases limitada) e devolve o objeto. */
    public static function parseComposeYaml(string $yaml): array
    {
        if (strlen($yaml) > 256 * 1024) {
            return ['doc' => null, 'violations' => [['path' => '', 'rule' => 'TOO_LARGE', 'message' => 'Arquivo maior que 256 KB.']]];
        }
        try {
            $nodes = 0;

            return ['doc' => self::plain(Yaml::parse($yaml, Yaml::PARSE_OBJECT_FOR_MAP | Yaml::PARSE_EXCEPTION_ON_INVALID_TYPE), $nodes), 'violations' => []];
        } catch (ParseException|RuntimeException $e) {
            $message = explode("\n", $e->getMessage())[0];

            return ['doc' => null, 'violations' => [['path' => '', 'rule' => 'YAML_INVALID', 'message' => "YAML inválido: $message"]]];
        }
    }

    private static function redactSpec(mixed $spec): mixed
    {
        if (! is_array($spec)) {
            return $spec ?? new stdClass;
        }
        if (is_array($spec['env'] ?? null) && array_is_list($spec['env'])) {
            $spec['env'] = array_map(static function ($e) {
                $key = is_array($e) ? ($e['key'] ?? null) : null;

                return ['key' => $key] + (Js::truthy(is_array($e) ? ($e['keep'] ?? null) : null)
                    ? ['keep' => true]
                    : ['value' => preg_match(self::SECRET_ENV_KEY, (string) $key) === 1 ? '••••' : (is_array($e) ? ($e['value'] ?? null) : null)]);
            }, $spec['env']);
        }

        return $spec;
    }

    private function isSupport(): bool
    {
        return Ctx::get()->platformRole !== 'SUPER_ADMIN';
    }

    public function specContext(Server $server, bool $protectedProject = false): array
    {
        $memTotal = 0;
        $cpuCount = $server->cpuCount ?? 0;
        $last = ServerMetric::admin()->where('serverId', $server->id)->orderByDesc('at')->first(['memTotal', 'details']);
        if ($last) {
            $memTotal = (int) $last->memTotal;
        }
        if (! $cpuCount) {
            $cpuCount = (is_array($last?->details) ? ($last->details['cpuCount'] ?? null) : null) ?? 1;
        }

        return [
            'hostMemBytes' => $memTotal ?: 64 * 1024 ** 3,
            'cpuCount' => $cpuCount ?: 1,
            'bindMountAllowlist' => ['/srv/orvya/apps/'],
            'protectedVolumes' => [],
            'protectedNetworks' => [],
            'allowedRegistries' => ['docker.io', 'ghcr.io', 'quay.io', 'cgr.dev'],
            'allowedImagePatterns' => [],
            'allowedCapAdd' => ['NET_BIND_SERVICE', 'CHOWN', 'SETUID', 'SETGID', 'FOWNER', 'DAC_OVERRIDE', 'KILL'],
            'protectedProject' => $protectedProject,
        ];
    }

    public function call(string $serverId, string $method, string $path, ?array $query = null): mixed
    {
        return $this->servers->call($serverId, $method, $path, $query !== null ? ['query' => $query] : []);
    }

    public function inspect(string $serverId, string $id): mixed
    {
        $c = $this->servers->call($serverId, 'GET', '/v1/docker/containers/'.rawurlencode($id), ['query' => ['maskAll' => $this->isSupport() ? 'true' : null]]);
        if (is_array($c) && is_array($c['Config'] ?? null)) {
            $c['Config']['Env'] = self::redactEnv($c['Config']['Env'] ?? null, $this->isSupport());
        }

        // Também aqui: servidores secundários podem rodar um agente anterior à allowlist.
        return Js::truthy($c) ? DockerSpec::containerView($c, $this->isSupport()) : $c;
    }

    private function userNames(array $ids): array
    {
        return User::admin()->whereIn('id', array_values(array_unique($ids)))->pluck('name', 'id')->all();
    }

    public function listStacks(string $serverId): array
    {
        $server = $this->servers->get($serverId);
        $agentStacks = $this->servers->call($server, 'GET', '/v1/docker/stacks');
        $agentStacks = is_array($agentStacks) ? $agentStacks : [];
        $latest = [];
        foreach (OpsStack::admin()->where('serverId', $server->id)->orderByDesc('version')->get() as $v) {
            $latest[$v->project] ??= $v;
        }
        $users = $this->userNames(array_map(static fn ($v) => $v->deployedById, array_values($latest)));
        $byProject = [];
        foreach ($agentStacks as $s) {
            $byProject[$s['project']] ??= $s;
        }
        $projects = array_values(array_unique([...array_map('strval', array_keys($byProject)), ...array_map('strval', array_keys($latest))]));
        sort($projects, SORT_STRING);

        return array_map(static function ($p) use ($byProject, $latest, $users) {
            $a = $byProject[$p] ?? null;
            $v = $latest[$p] ?? null;
            $managed = (bool) $v || Js::truthy($a['managed'] ?? null);

            return [
                'project' => $p,
                'containers' => $a['containers'] ?? 0,
                'running' => $a['running'] ?? 0,
                'services' => $a['services'] ?? [],
                'managed' => $managed,
                'origin' => $managed ? 'MANAGED' : 'EXTERNAL',
                'protected' => in_array($p, DockerSpec::PROTECTED_PROJECTS, true) || Js::truthy($a['protected'] ?? null),
                'lastVersion' => $v?->version,
                'lastDeployedAt' => $v?->deployedAt,
                'lastDeployedBy' => $v ? ($users[$v->deployedById] ?? null) : null,
            ];
        }, $projects);
    }

    public function getStack(string $serverId, string $project): array
    {
        $server = $this->servers->get($serverId);
        $v = OpsStack::admin()->where('serverId', $server->id)->where('project', $project)->orderByDesc('version')->first();
        $agent = null;
        try {
            $agent = $this->servers->call($server, 'GET', '/v1/docker/stacks/'.rawurlencode($project));
        } catch (AppError $e) {
            if (! ($e->status === 404 && $v)) {
                throw $e;
            }
        }

        return ['project' => $project, 'managed' => (bool) $v || Js::truthy($agent['managed'] ?? null), 'protected' => in_array($project, DockerSpec::PROTECTED_PROJECTS, true), 'yaml' => $v?->yaml, 'version' => $v?->version, 'containers' => $agent['containers'] ?? []];
    }

    public function stackVersions(string $serverId, string $project): array
    {
        $server = $this->servers->get($serverId);
        $rows = OpsStack::admin()->where('serverId', $server->id)->where('project', $project)->orderByDesc('version')->get();
        $users = $this->userNames($rows->pluck('deployedById')->all());

        return $rows->map(static fn ($r) => array_merge($r->toArray(), ['deployedByName' => $users[$r->deployedById] ?? null]))->all();
    }

    public function validateContainer(string $serverId, mixed $spec): array
    {
        $server = $this->servers->get($serverId);
        $local = DockerSpec::validateContainerSpec($spec, $this->specContext($server));
        if ($local['violations'] !== []) {
            return ['valid' => false] + $local;
        }
        try {
            $a = $this->servers->call($server, 'POST', '/v1/docker/containers/validate', ['body' => ['spec' => Js::obj($spec)]]);

            return ['valid' => empty($a['violations']), 'violations' => $a['violations'] ?? [], 'warnings' => $a['warnings'] ?? []];
        } catch (Throwable) {
            return ['valid' => true] + $local;
        }
    }

    public function validateStack(string $serverId, string $project, string $yaml): array
    {
        $server = $this->servers->get($serverId);
        $parsed = self::parseComposeYaml($yaml);
        if ($parsed['violations'] !== []) {
            return ['valid' => false, 'violations' => $parsed['violations'], 'warnings' => []];
        }
        $isProtected = in_array($project, DockerSpec::PROTECTED_PROJECTS, true);
        $local = DockerSpec::validateCompose($project, $parsed['doc'], $this->specContext($server, $isProtected));
        if ($local['violations'] !== []) {
            return ['valid' => false, 'violations' => $local['violations'], 'warnings' => $local['warnings']];
        }
        try {
            $a = $this->servers->call($server, 'POST', '/v1/docker/stacks/validate', ['body' => ['project' => $project, 'compose' => $parsed['doc']]]);

            return ['valid' => Js::truthy($a['valid'] ?? null), 'violations' => $a['violations'] ?? [], 'warnings' => $a['warnings'] ?? []];
        } catch (Throwable) {
            return ['valid' => true, 'violations' => [], 'warnings' => $local['warnings']];
        }
    }

    /** Inspect resumido para proteção (nome, labels, projeto). */
    private function target(Server $server, string $id): array
    {
        $c = $this->servers->call($server, 'GET', '/v1/docker/containers/'.rawurlencode($id), ['query' => ['maskAll' => 'true']]);
        $labels = is_array($c['Config']['Labels'] ?? null) ? $c['Config']['Labels'] : [];

        return [
            'id' => $c['Id'],
            'name' => preg_replace('/^\//', '', (string) ($c['Name'] ?? $c['name'] ?? $id)),
            'image' => $c['Config']['Image'] ?? null,
            'state' => $c['State']['Status'] ?? null,
            'protected' => DockerSpec::hasPlatformLabels($labels),
            'proxy' => ($labels['orvya.role'] ?? null) === 'docker-proxy',
            'role' => $labels['orvya.role'] ?? null,
            'project' => $labels['com.docker.compose.project'] ?? null,
        ];
    }

    private function requireReinforced(string $name, array $body): void
    {
        $typed = $body['confirmName'] ?? $body['confirm'] ?? null;
        if ($typed !== $name || ($body['acknowledgeProtected'] ?? null) !== true) {
            throw self::confirmRequired($name);
        }
    }

    private static function pathId(string $id): string
    {
        return rawurlencode($id);
    }

    private static function confirmBody(array $body): array
    {
        return array_filter(['confirm' => $body['confirmName'] ?? $body['confirm'] ?? null, 'acknowledgeProtected' => $body['acknowledgeProtected'] ?? null], static fn ($v) => $v !== null);
    }

    public function containerAction(string $serverId, string $id, string $action, array $body, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);
        $t = $this->target($server, $id);
        $level = $action === 'start' ? 'NONE' : 'SIMPLE';
        if ($action === 'stop' && $t['proxy']) {
            throw new AppError(423, 'RESOURCE_PROTECTED', 'O proxy do Docker não pode ser parado pelo painel.');
        }
        if ($action === 'stop' && $t['protected']) {
            $this->requireReinforced($t['name'], $body);
            $level = 'REINFORCED';
        }
        $r = $this->ops->execute([
            'server' => $server,
            'kind' => "docker.container.$action",
            'target' => $t['name'],
            'confirmLevel' => $level,
            'idempotencyKey' => $idem,
            'before' => $t,
            'call' => ['method' => 'POST', 'path' => '/v1/docker/containers/'.self::pathId($t['id'])."/$action", 'body' => Js::obj(self::confirmBody($body))],
        ]);

        return array_merge(['operationId' => $r['operation']->id, 'status' => $r['operation']->status], is_array($r['result']) ? $r['result'] : []);
    }

    public function removeContainer(string $serverId, string $id, array $body, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);
        $t = $this->target($server, $id);
        if ($t['proxy']) {
            throw new AppError(423, 'RESOURCE_PROTECTED', 'O proxy do Docker não pode ser removido pelo painel.');
        }
        if ($t['protected']) {
            throw new AppError(423, 'RESOURCE_PROTECTED', 'Containers protegidos da plataforma não podem ser removidos pelo painel.');
        }
        $force = Js::truthy($body['force'] ?? null);
        $r = $this->ops->execute(['server' => $server, 'kind' => 'docker.container.remove', 'target' => $t['name'], 'confirmLevel' => 'SIMPLE', 'idempotencyKey' => $idem, 'before' => $t, 'params' => ['force' => $force], 'call' => ['method' => 'DELETE', 'path' => '/v1/docker/containers/'.self::pathId($t['id']), 'body' => ['force' => $force]]]);

        return ['operationId' => $r['operation']->id, 'status' => $r['operation']->status];
    }

    public function createContainer(string $serverId, mixed $spec, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);
        $v = DockerSpec::validateContainerSpec($spec, $this->specContext($server));
        if ($v['violations'] !== []) {
            throw self::specInvalid($v['violations']);
        }
        $r = $this->ops->execute(['server' => $server, 'kind' => 'docker.container.create', 'target' => $spec['name'], 'confirmLevel' => 'NONE', 'idempotencyKey' => $idem, 'params' => ['spec' => self::redactSpec($spec)], 'call' => ['method' => 'POST', 'path' => '/v1/docker/containers', 'body' => ['spec' => $spec]]]);

        return ['operationId' => $r['operation']->id, 'status' => $r['operation']->status, 'warnings' => $v['warnings']];
    }

    public function recreateContainer(string $serverId, string $id, array $body, ?string $idem = null, bool $updateImage = false): array
    {
        $server = $this->servers->get($serverId);
        $t = $this->target($server, $id);
        if ($t['proxy']) {
            throw new AppError(423, 'RESOURCE_PROTECTED', 'O proxy do Docker não pode ser recriado pelo painel.');
        }
        if ($t['protected']) {
            throw new AppError(423, 'RESOURCE_PROTECTED', 'Containers protegidos da plataforma são atualizados apenas pelo script de deploy.');
        }
        if (! $updateImage) {
            $spec = is_array($body['spec'] ?? null) ? $body['spec'] : [];
            $spec = ['name' => $spec['name'] ?? $t['name']] + $spec;
            $v = DockerSpec::validateContainerSpec($spec, $this->specContext($server));
            if ($v['violations'] !== []) {
                throw self::specInvalid($v['violations']);
            }
            $body['spec'] = $spec;
        }
        $agentBody = (array_key_exists('spec', $body) ? ['spec' => $body['spec']] : []) + self::confirmBody($body);
        $r = $this->ops->execute([
            'server' => $server,
            'kind' => $updateImage ? 'docker.container.update-image' : 'docker.container.recreate',
            'target' => $t['name'],
            'confirmLevel' => 'SIMPLE',
            'idempotencyKey' => $idem,
            'before' => $t,
            'params' => $updateImage ? ['image' => $t['image']] : ['spec' => self::redactSpec($body['spec'])],
            'call' => ['method' => $updateImage ? 'POST' : 'PUT', 'path' => '/v1/docker/containers/'.self::pathId($t['id']).($updateImage ? '/update-image' : ''), 'body' => Js::obj($agentBody)],
        ]);

        return ['operationId' => $r['operation']->id, 'status' => $r['operation']->status];
    }

    private static function out(array $r): array
    {
        return ['operationId' => $r['operation']->id, 'status' => $r['operation']->status];
    }

    public function pullImage(string $serverId, string $image, ?string $tag, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);
        $ref = Js::truthy($tag) ? "$image:$tag" : $image;
        $p = DockerSpec::parseImage($ref);
        $ctx = $this->specContext($server);
        if (! $p) {
            throw self::specInvalid([['path' => 'image', 'rule' => 'IMAGE_INVALID', 'message' => 'Referência de imagem inválida.']]);
        }
        if (! in_array($p['registry'], $ctx['allowedRegistries'], true)) {
            throw self::specInvalid([['path' => 'image', 'rule' => 'REGISTRY_NOT_ALLOWED', 'message' => "O registry {$p['registry']} não está na lista permitida."]]);
        }

        return self::out($this->ops->execute(['server' => $server, 'kind' => 'docker.image.pull', 'target' => $ref, 'idempotencyKey' => $idem, 'call' => ['method' => 'POST', 'path' => '/v1/docker/images/pull', 'body' => ['image' => $image] + ($tag !== null ? ['tag' => $tag] : [])]]));
    }

    public function removeImage(string $serverId, string $id, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);

        return self::out($this->ops->execute(['server' => $server, 'kind' => 'docker.image.remove', 'target' => $id, 'confirmLevel' => 'SIMPLE', 'idempotencyKey' => $idem, 'call' => ['method' => 'DELETE', 'path' => '/v1/docker/images/'.rawurlencode($id)]]));
    }

    public function pruneImages(string $serverId, string $mode, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);

        return self::out($this->ops->execute(['server' => $server, 'kind' => 'docker.image.prune', 'target' => $mode, 'confirmLevel' => 'SIMPLE', 'idempotencyKey' => $idem, 'params' => ['mode' => $mode], 'call' => ['method' => 'POST', 'path' => '/v1/docker/images/prune', 'body' => ['mode' => $mode]]]));
    }

    public function createVolume(string $serverId, array $body, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);
        if (DockerSpec::isProtectedVolume($body['name'])) {
            throw new AppError(423, 'VOLUME_PROTECTED', 'Nome reservado para volumes da plataforma.');
        }

        return self::out($this->ops->execute(['server' => $server, 'kind' => 'docker.volume.create', 'target' => $body['name'], 'idempotencyKey' => $idem, 'params' => $body, 'call' => ['method' => 'POST', 'path' => '/v1/docker/volumes', 'body' => $body]]));
    }

    public function removeVolume(string $serverId, string $name, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);
        if (DockerSpec::isProtectedVolume($name)) {
            throw new AppError(423, 'VOLUME_PROTECTED', 'Volumes da plataforma não podem ser removidos.');
        }

        return self::out($this->ops->execute(['server' => $server, 'kind' => 'docker.volume.remove', 'target' => $name, 'confirmLevel' => 'SIMPLE', 'idempotencyKey' => $idem, 'call' => ['method' => 'DELETE', 'path' => '/v1/docker/volumes/'.rawurlencode($name)]]));
    }

    public function createNetwork(string $serverId, array $body, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);
        if (DockerSpec::isProtectedNetwork($body['name'])) {
            throw new AppError(423, 'RESOURCE_PROTECTED', 'Nome reservado para redes da plataforma.');
        }

        return self::out($this->ops->execute(['server' => $server, 'kind' => 'docker.network.create', 'target' => $body['name'], 'idempotencyKey' => $idem, 'params' => $body, 'call' => ['method' => 'POST', 'path' => '/v1/docker/networks', 'body' => $body + ['driver' => 'bridge']]]));
    }

    public function removeNetwork(string $serverId, string $id, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);
        if (DockerSpec::isProtectedNetwork($id)) {
            throw new AppError(423, 'RESOURCE_PROTECTED', 'Redes da plataforma não podem ser removidas.');
        }

        return self::out($this->ops->execute(['server' => $server, 'kind' => 'docker.network.remove', 'target' => $id, 'confirmLevel' => 'SIMPLE', 'idempotencyKey' => $idem, 'call' => ['method' => 'DELETE', 'path' => '/v1/docker/networks/'.rawurlencode($id)]]));
    }

    public function deployStack(string $serverId, string $project, string $yaml, ?string $idem = null, ?int $fromVersion = null): array
    {
        $server = $this->servers->get($serverId);
        if (in_array($project, DockerSpec::PROTECTED_PROJECTS, true)) {
            throw new AppError(423, 'RESOURCE_PROTECTED', 'O projeto da plataforma é atualizado apenas pelo script de deploy.');
        }
        if (preg_match(DockerSpec::PROJECT_RE, $project) !== 1) {
            throw self::specInvalid([['path' => 'project', 'rule' => 'PROJECT_INVALID', 'message' => 'Nome de projeto inválido (minúsculas, números, _ e -).']]);
        }
        $parsed = self::parseComposeYaml($yaml);
        if ($parsed['violations'] !== []) {
            throw self::specInvalid($parsed['violations']);
        }
        $v = DockerSpec::validateCompose($project, $parsed['doc'], $this->specContext($server));
        if ($v['violations'] !== []) {
            throw self::specInvalid($v['violations']);
        }
        $r = $this->ops->execute([
            'server' => $server,
            'kind' => 'docker.stack.deploy',
            'target' => $project,
            'confirmLevel' => 'NONE',
            'idempotencyKey' => $idem,
            'hook' => 'stack.version',
            'params' => ['yaml' => $yaml] + ($fromVersion ? ['fromVersion' => $fromVersion] : []),
            'call' => ['method' => 'PUT', 'path' => '/v1/docker/stacks/'.rawurlencode($project), 'body' => ['compose' => $parsed['doc']]],
        ]);

        return ['operationId' => $r['operation']->id, 'status' => $r['operation']->status, 'warnings' => $v['warnings']];
    }

    public function rollbackStack(string $serverId, string $project, int $version, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);
        $v = OpsStack::admin()->where('serverId', $server->id)->where('project', $project)->where('version', $version)->first();
        if (! $v) {
            throw Errors::notFound('Versão não encontrada.');
        }

        return $this->deployStack($serverId, $project, $v->yaml, $idem, $version);
    }

    public function downStack(string $serverId, string $project, ?string $idem = null): array
    {
        $server = $this->servers->get($serverId);
        if (in_array($project, DockerSpec::PROTECTED_PROJECTS, true)) {
            throw new AppError(423, 'RESOURCE_PROTECTED', 'O projeto da plataforma não pode ser derrubado pelo painel.');
        }

        return self::out($this->ops->execute(['server' => $server, 'kind' => 'docker.stack.down', 'target' => $project, 'confirmLevel' => 'SIMPLE', 'idempotencyKey' => $idem, 'call' => ['method' => 'POST', 'path' => '/v1/docker/stacks/'.rawurlencode($project).'/down', 'body' => new stdClass]]));
    }

    /** Grava a versão implantada em OpsStack (versão incremental). */
    public function recordStackVersion(OpsOperation $op): void
    {
        $yaml = is_array($op->params) ? ($op->params['yaml'] ?? null) : null;
        if ($op->kind !== 'docker.stack.deploy' || ! is_string($yaml)) {
            return;
        }
        for ($attempt = 0; $attempt < 3; $attempt++) {
            $last = OpsStack::admin()->where('serverId', $op->serverId)->where('project', $op->target)->orderByDesc('version')->first();
            try {
                OpsStack::admin()->create(['serverId' => $op->serverId, 'project' => $op->target, 'version' => ($last?->version ?? 0) + 1, 'yaml' => $yaml, 'deployedById' => $op->actorId, 'operationId' => $op->id]);

                return;
            } catch (Throwable) {
                // corrida de versão: tenta de novo
            }
        }
    }
}
