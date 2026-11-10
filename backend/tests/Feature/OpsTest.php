<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\OpsAlertEvent;
use App\Models\OpsAlertRule;
use App\Models\OpsOperation;
use App\Models\OutboundMessage;
use App\Models\Server;
use App\Models\ServerMetric;
use App\Modules\Ops\AgentClient;
use App\Modules\Ops\DockerSpec;
use App\Modules\Ops\OpsAlertsService;
use App\Modules\Ops\OpsDefaultsService;
use App\Modules\Ops\OpsDockerService;
use App\Modules\Ops\OpsMetricsService;
use App\Modules\Ops\OpsOperationsService;
use App\Core\Errors\AppError;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Porte de apps/api/test/ops.api.test.ts, com agente falso (Http::fake) que confere o HMAC. */
class OpsTest extends TestCase
{
    private const SECRET = 'segredo-de-teste-do-agente-0123456789abcdef';

    private const AGENT = 'http://agent.test:7070';

    /** @var list<array{method: string, path: string, actor: string, operationId: string, body: mixed}> */
    private array $seen = [];

    private array $jobs = [];

    private array $sa;

    private array $support;

    private string $serverId;

    private string $base;

    private array $containers;

    protected function setUp(): void
    {
        parent::setUp();
        $this->containers = [
            ['id' => str_repeat('a', 64), 'name' => 'orvya-postgres-1', 'state' => 'running', 'protected' => true, 'labels' => ['orvya.protected' => 'true', 'orvya.role' => 'database', 'com.docker.compose.project' => 'orvya']],
            ['id' => str_repeat('b', 64), 'name' => 'orvya-docker-socket-proxy-1', 'state' => 'running', 'protected' => true, 'labels' => ['orvya.protected' => 'true', 'orvya.role' => 'docker-proxy', 'com.docker.compose.project' => 'orvya']],
            ['id' => str_repeat('c', 64), 'name' => 'app-livre', 'state' => 'running', 'protected' => false, 'labels' => []],
        ];
        Http::fake(fn (ClientRequest $r) => $this->agent($r));
        $this->sa = $this->createSuperAdmin();
        $this->support = $this->createSuperAdmin('SUPPORT');
        $res = $this->sa['client']->post('/superadmin/ops/servers', ['name' => 'Fake '.self::uid(), 'hostname' => 'fake-host', 'agentUrl' => self::AGENT, 'agentKeyId' => 'fake', 'agentSecret' => self::SECRET]);
        $res->assertStatus(201);
        $this->serverId = $res->json('id');
        $this->base = "/superadmin/ops/servers/{$this->serverId}";
    }

    private function agentJson(int $status, mixed $body)
    {
        return Http::response($body, $status);
    }

    private function agent(ClientRequest $r)
    {
        $u = parse_url($r->url());
        $withQuery = $u['path'].(isset($u['query']) ? "?{$u['query']}" : '');
        $canonical = implode("\n", [$r->method(), AgentClient::canonicalPath($withQuery), $r->header('X-Orvya-Timestamp')[0], $r->header('X-Orvya-Nonce')[0], $r->header('X-Orvya-Actor')[0], $r->header('X-Orvya-Operation-Id')[0], hash('sha256', $r->body())]);
        if (! hash_equals(hash_hmac('sha256', $canonical, self::SECRET), $r->header('X-Orvya-Signature')[0])) {
            return $this->agentJson(401, ['error' => ['code' => 'AUTH_INVALID_SIGNATURE', 'message' => 'x', 'details' => new \stdClass]]);
        }
        $this->seen[] = ['method' => $r->method(), 'path' => $withQuery, 'actor' => $r->header('X-Orvya-Actor')[0], 'operationId' => $r->header('X-Orvya-Operation-Id')[0], 'body' => $r->body() !== '' ? json_decode($r->body(), true) : []];
        $p = $u['path'];
        $m = $r->method();
        if ($p === '/v1/info') {
            return $this->agentJson(200, ['hostname' => 'fake-host', 'os' => 'Ubuntu', 'kernel' => '6.8', 'cpuCount' => 4, 'agentVersion' => '1.0.0-test']);
        }
        if ($p === '/v1/metrics/current') {
            return $this->agentJson(200, ['at' => Carbon::now()->toIso8601ZuluString(), 'cpuPct' => 12.5, 'cpuPerCore' => [10, 15, 12, 13], 'load' => ['1' => 0.5, '5' => 0.4, '15' => 0.3], 'mem' => ['total' => 8e9, 'used' => 4e9, 'available' => 4e9], 'swap' => ['total' => 0, 'used' => 0], 'mounts' => [['mount' => '/', 'fs' => 'ext4', 'total' => 100e9, 'used' => 90e9, 'inodesTotal' => 1000, 'inodesUsed' => 100]], 'ifaces' => [['name' => 'eth0', 'rxBps' => 1000, 'txBps' => 2000]], 'containers' => ['running' => 3, 'total' => 3], 'uptimeSeconds' => 100]);
        }
        if ($p === '/v1/services') {
            return $this->agentJson(200, [['unit' => 'docker.service', 'activeState' => 'active', 'restartAllowed' => true, 'reinforced' => true], ['unit' => 'cron.service', 'activeState' => 'active', 'restartAllowed' => true, 'reinforced' => false], ['unit' => 'ssh.service', 'activeState' => 'active', 'restartAllowed' => false, 'reinforced' => false]]);
        }
        if (preg_match('#^/v1/services/[^/]+/restart$#', $p) || $p === '/v1/ops/backup' || $p === '/v1/ops/logrotate' || ($p === '/v1/docker/containers' && $m === 'POST') || (preg_match('#^/v1/docker/stacks/[^/]+$#', $p) && $m === 'PUT')) {
            $id = 'job_'.self::uid();
            $this->jobs[$id] = ['id' => $id, 'status' => 'SUCCEEDED', 'output' => "executado $p\n", 'exitCode' => 0, 'result' => ['ok' => true]];

            return $this->agentJson(202, ['jobId' => $id]);
        }
        if (preg_match('#^/v1/jobs/(job_\w+)$#', $p, $jm)) {
            return isset($this->jobs[$jm[1]]) ? $this->agentJson(200, $this->jobs[$jm[1]]) : $this->agentJson(404, ['error' => ['code' => 'NOT_FOUND', 'message' => 'Job não encontrado.']]);
        }
        if ($p === '/v1/docker/containers') {
            return $this->agentJson(200, $this->containers);
        }
        if ($p === '/v1/docker/containers/validate' || $p === '/v1/docker/stacks/validate') {
            return $this->agentJson(200, ['valid' => true, 'violations' => [], 'warnings' => []]);
        }
        if (preg_match('#^/v1/docker/containers/([^/]+)(?:/(start|stop|restart))?$#', $p, $cm)) {
            foreach ($this->containers as $c) {
                if ($c['id'] === $cm[1] || $c['name'] === $cm[1]) {
                    if (! isset($cm[2]) && $m === 'GET') {
                        return $this->agentJson(200, ['Id' => $c['id'], 'Name' => '/'.$c['name'], 'State' => ['Status' => $c['state'], 'Running' => true], 'Config' => ['Image' => 'img:1', 'Labels' => $c['labels'] ?: new \stdClass, 'Env' => ['LOG_LEVEL=info', 'DB_PASSWORD=x']], 'protected' => $c['protected']]);
                    }
                    if (isset($cm[2])) {
                        return $this->agentJson(200, ['ok' => true, 'id' => $c['id'], 'name' => $c['name'], 'state' => $cm[2] === 'stop' ? 'exited' : 'running']);
                    }
                    if ($m === 'DELETE') {
                        return $this->agentJson(200, ['ok' => true, 'id' => $c['id'], 'name' => $c['name']]);
                    }
                }
            }

            return $this->agentJson(404, ['error' => ['code' => 'NOT_FOUND', 'message' => 'Container não encontrado.']]);
        }

        return $this->agentJson(404, ['error' => ['code' => 'NOT_FOUND', 'message' => 'Rota não encontrada.']]);
    }

    public function test_permissoes_sem_papel_404_e_support_403_em_mutacoes(): void
    {
        $owner = $this->createTenantWithOwner()['client'];
        $owner->get('/superadmin/ops/servers')->assertStatus(404);
        $owner->get("{$this->base}/docker/containers")->assertStatus(404);
        $s = $this->support['client'];
        $s->get('/superadmin/ops/servers')->assertStatus(200);
        $s->get("{$this->base}/docker/containers")->assertStatus(200);
        $s->post("{$this->base}/docker/containers/app-livre/restart")->assertStatus(403);
        $s->post('/superadmin/ops/alert-rules', ['name' => 'xx', 'metric' => 'cpu', 'channel' => 'email', 'threshold' => 90])->assertStatus(403);
        $s->post("{$this->base}/ops/backup")->assertStatus(403);
    }

    public function test_inspect_mascara_env_por_papel(): void
    {
        $this->assertSame(['LOG_LEVEL=••••', 'DB_PASSWORD=••••'], $this->support['client']->get("{$this->base}/docker/containers/app-livre")->json('Config.Env'));
        $this->assertSame(['LOG_LEVEL=info', 'DB_PASSWORD=••••'], $this->sa['client']->get("{$this->base}/docker/containers/app-livre")->json('Config.Env'));
    }

    public function test_requisicoes_assinadas_com_o_ator(): void
    {
        $this->seen = [];
        $r = $this->sa['client']->get("{$this->base}/metrics/current");
        $r->assertStatus(200);
        $this->assertSame(12.5, $r->json('cpuPct'));
        $this->assertSame('GET', $this->seen[0]['method']);
        $this->assertSame('/v1/metrics/current', $this->seen[0]['path']);
        $this->assertSame($this->sa['user']->id, $this->seen[0]['actor']);
        $this->assertSame('/v1/x?a=1&b=2', AgentClient::canonicalPath('/v1/x?b=2&a=1'));
        $this->assertSame('/v1/x?a=b%20c&d=!*', AgentClient::canonicalPath('/v1/x?d=!*&a=b+c'));
    }

    public function test_segredo_cifrado_segredo_errado_e_agente_fora(): void
    {
        $s = Server::admin()->findOrFail($this->serverId);
        $this->assertStringStartsWith('v1:', (string) $s->agentSecretEnc);
        $this->assertStringNotContainsString(self::SECRET, (string) $s->agentSecretEnc);
        $bad = $this->sa['client']->post('/superadmin/ops/servers', ['name' => 'Ruim', 'hostname' => 'x', 'agentUrl' => self::AGENT, 'agentKeyId' => 'fake', 'agentSecret' => str_repeat('x', 40)]);
        $bad->assertStatus(502);
        $this->assertSame('AGENT_TEST_FAILED', $bad->json('error.code'));

        Http::swap(new \Illuminate\Http\Client\Factory);
        Http::fake(['down.test*' => Http::failedConnection()]);
        $down = Server::admin()->create(['name' => 'Fora', 'hostname' => 'x', 'agentUrl' => 'http://down.test', 'agentKeyId' => 'fake', 'agentSecretEnc' => \App\Core\Support\Crypto::encrypt(self::SECRET)]);
        $r = $this->sa['client']->get("/superadmin/ops/servers/{$down->id}/metrics/current");
        $r->assertStatus(503);
        $this->assertSame('AGENT_UNREACHABLE', $r->json('error.code'));
        $this->sa['client']->del("/superadmin/ops/servers/{$down->id}")->assertStatus(204);
        $this->assertSame('PRIMARY_SERVER', $this->sa['client']->del('/superadmin/ops/servers/primary')->json('error.code'));
    }

    public function test_spec_invalida_sem_chamar_o_agente(): void
    {
        $this->seen = [];
        $c = $this->sa['client'];
        $r = $c->post("{$this->base}/docker/containers", ['spec' => ['name' => 'teste-x', 'image' => 'nginx:1.27', 'privileged' => true]]);
        $r->assertStatus(422);
        $this->assertSame('SPEC_INVALID', $r->json('error.code'));
        $this->assertContains('PRIVILEGED_FORBIDDEN', array_column($r->json('error.details.violations'), 'rule'));
        $b = $c->post("{$this->base}/docker/containers", ['spec' => ['name' => 'teste-x', 'image' => 'nginx:1.27', 'mounts' => [['type' => 'bind', 'source' => '/', 'target' => '/host']]]]);
        $b->assertStatus(422);
        $this->assertSame(['mounts[0].source', 'BIND_FORBIDDEN'], [$b->json('error.details.violations.0.path'), $b->json('error.details.violations.0.rule')]);
        $h = $c->post("{$this->base}/docker/containers/validate", ['spec' => ['name' => 'teste-x', 'image' => 'nginx', 'networks' => ['host'], 'mounts' => [['type' => 'bind', 'source' => '/etc', 'target' => '/e']]]]);
        $this->assertFalse($h->json('valid'));
        $rules = array_column($h->json('violations'), 'rule');
        sort($rules);
        $this->assertSame(['BIND_FORBIDDEN', 'NETWORK_MODE_FORBIDDEN'], $rules);
        $this->assertSame([], array_filter($this->seen, static fn ($s) => $s['method'] === 'POST' && $s['path'] === '/v1/docker/containers'));
    }

    /** Resultados esperados obtidos executando o DockerSpec TypeScript de frontend/packages/shared com as mesmas entradas. */
    public function test_validador_docker_casos_de_paridade(): void
    {
        $ctx = ['hostMemBytes' => 8e9, 'cpuCount' => 4, 'bindMountAllowlist' => ['/srv/orvya/apps/'], 'protectedVolumes' => ['orvya_pgdata'], 'protectedNetworks' => ['orvya_internal', 'bridge', 'host', 'none'], 'allowedRegistries' => ['docker.io', 'ghcr.io'], 'allowedImagePatterns' => [], 'allowedCapAdd' => ['CHOWN']];
        $rules = static fn ($r) => array_column($r['violations'], 'rule');
        $this->assertSame([], $rules(DockerSpec::validateContainerSpec(['name' => 'ok-1', 'image' => 'nginx'], $ctx)));
        $this->assertSame(['PRIVILEGED_FORBIDDEN', 'CAP_FORBIDDEN', 'NAME_INVALID', 'REGISTRY_NOT_ALLOWED'], $rules(DockerSpec::validateContainerSpec(['name' => 'x', 'image' => 'evil.io/a', 'privileged' => true, 'capAdd' => ['SYS_ADMIN']], $ctx)));
        $this->assertSame(['BIND_TRAVERSAL', 'VOLUME_PROTECTED'], $rules(DockerSpec::validateContainerSpec(['name' => 'bind-1', 'image' => 'nginx', 'mounts' => [['type' => 'bind', 'source' => '/srv/orvya/apps/../../etc', 'target' => '/x'], ['type' => 'volume', 'source' => 'orvya_pgdata', 'target' => '/d']]], $ctx)));
        $this->assertSame(['HOST_PORT_RANGE', 'PUBLIC_PORT_NOT_CONFIRMED', 'MEMORY_TOO_HIGH', 'CPUS_INVALID'], $rules(DockerSpec::validateContainerSpec(['name' => 'port-1', 'image' => 'nginx', 'ports' => [['hostIp' => '0.0.0.0', 'hostPort' => 80, 'containerPort' => 80]], 'resources' => ['memoryMb' => 999999, 'cpus' => 9]], $ctx)));
        $compose = DockerSpec::validateCompose('proj', ['services' => ['web' => ['image' => 'nginx', 'ports' => ['8080:80'], 'volumes' => ['/:/h'], 'build' => '.']]], $ctx);
        $this->assertSame(['BUILD_FORBIDDEN', 'BIND_FORBIDDEN'], $rules($compose));
        $this->assertSame(['target' => 80, 'published' => '8080', 'host_ip' => '127.0.0.1', 'protocol' => 'tcp', 'mode' => 'host'], $compose['normalized']['services']['web']['ports'][0]);
        $this->assertSame(['SECRETS_FORBIDDEN', 'NETWORK_MODE_FORBIDDEN', 'ENV_FILE_FORBIDDEN'], $rules(DockerSpec::validateCompose('proj', ['services' => ['a' => ['image' => 'nginx', 'network_mode' => 'host', 'env_file' => 'x']], 'secrets' => new \stdClass], $ctx)));
        $this->assertSame(['INTERPOLATION_FORBIDDEN', 'PRIVILEGED_FORBIDDEN'], $rules(DockerSpec::validateCompose('proj', ['services' => ['a' => ['image' => 'nginx', 'privileged' => '${A:-true}']]], $ctx)));
        $this->assertSame(['registry' => 'docker.io', 'repo' => 'library/nginx', 'tag' => '1.27'], DockerSpec::parseImage('nginx:1.27'));
        $this->assertNull(DockerSpec::parseImage('NGINX'));
        $this->assertSame(['registry' => 'ghcr.io', 'repo' => 'a/b', 'tag' => 'latest'], DockerSpec::parseImage('ghcr.io/a/b'));
    }

    public function test_yaml_bloqueia_tags_chaves_duplicadas_e_bomba_de_alias(): void
    {
        $this->assertSame('YAML_INVALID', OpsDockerService::parseComposeYaml("a: !!php/object:x {}\n")['violations'][0]['rule'] ?? null);
        $this->assertSame('YAML_INVALID', OpsDockerService::parseComposeYaml("a: 1\na: 2\n")['violations'][0]['rule'] ?? null);
        $bomb = "a: &a [x,x,x,x,x,x,x,x,x,x]\n";
        foreach (range(98, 106) as $i) {
            $prev = chr($i - 1);
            $cur = chr($i);
            $bomb .= "$cur: &$cur [*$prev,*$prev,*$prev,*$prev,*$prev,*$prev,*$prev,*$prev,*$prev,*$prev]\n";
        }
        $this->assertSame('YAML_INVALID', OpsDockerService::parseComposeYaml($bomb)['violations'][0]['rule'] ?? null);
        $parsed = OpsDockerService::parseComposeYaml("services:\n  web:\n    image: nginx\nvolumes:\n  data: {}\n");
        $this->assertSame([], $parsed['violations']);
        $this->assertInstanceOf(\stdClass::class, $parsed['doc']['volumes']['data']);
        $this->assertSame(1024 * 1024 * 512, DockerSpec::parseBytes('512m'));
    }

    public function test_parar_protegido_exige_confirmacao_e_gera_operacao_e_auditoria(): void
    {
        $c = $this->sa['client'];
        $r = $c->post("{$this->base}/docker/containers/orvya-postgres-1/stop");
        $r->assertStatus(428);
        $this->assertSame('CONFIRMATION_REQUIRED', $r->json('error.code'));
        $c->post("{$this->base}/docker/containers/orvya-postgres-1/stop", ['confirmName' => 'orvya-postgres-1'])->assertStatus(428);
        $ok = $c->post("{$this->base}/docker/containers/orvya-postgres-1/stop", ['confirmName' => 'orvya-postgres-1', 'acknowledgeProtected' => true]);
        $ok->assertStatus(200);
        $op = OpsOperation::admin()->findOrFail($ok->json('operationId'));
        $this->assertSame(['docker.container.stop', 'orvya-postgres-1', 'SUCCEEDED', 'REINFORCED', $this->sa['user']->id, $this->serverId], [$op->kind, $op->target, $op->status, $op->confirmLevel, $op->actorId, $op->serverId]);
        $this->assertNotNull($op->durationMs);
        $actions = AuditLog::admin()->where('entityId', $op->id)->pluck('action')->sort()->values()->all();
        $this->assertSame(['docker.container.stop', 'docker.container.stop.result'], $actions);
        $stop = array_values(array_filter($this->seen, static fn ($s) => str_ends_with($s['path'], '/stop')));
        $this->assertSame($op->id, $stop[0]['operationId']);
    }

    public function test_recursos_protegidos(): void
    {
        $c = $this->sa['client'];
        $confirmed = ['confirmName' => 'orvya-postgres-1', 'acknowledgeProtected' => true];
        $c->post("{$this->base}/docker/containers/orvya-postgres-1/update-image", $confirmed)->assertStatus(423);
        $c->put("{$this->base}/docker/containers/orvya-postgres-1", $confirmed + ['spec' => ['image' => 'postgres:16']])->assertStatus(423);
        $s = $c->post("{$this->base}/docker/containers/orvya-docker-socket-proxy-1/stop", ['confirmName' => 'orvya-docker-socket-proxy-1', 'acknowledgeProtected' => true]);
        $s->assertStatus(423);
        $this->assertSame('RESOURCE_PROTECTED', $s->json('error.code'));
        $c->del("{$this->base}/docker/containers/orvya-postgres-1", ['force' => true])->assertStatus(423);
        $v = $c->del("{$this->base}/docker/volumes/orvya_pgdata");
        $v->assertStatus(423);
        $this->assertSame('VOLUME_PROTECTED', $v->json('error.code'));
        $c->put("{$this->base}/docker/stacks/orvya", ['yaml' => "services:\n  a:\n    image: nginx\n"])->assertStatus(423);
        $c->post("{$this->base}/docker/stacks/orvya/down")->assertStatus(423);
    }

    public function test_reinicio_de_servico(): void
    {
        $c = $this->sa['client'];
        $ssh = $c->post("{$this->base}/services/ssh.service/restart");
        $ssh->assertStatus(403);
        $this->assertSame('NOT_ALLOWED', $ssh->json('error.code'));
        $c->post("{$this->base}/services/evil.service/restart")->assertStatus(403);
        $c->post("{$this->base}/services/docker.service/restart")->assertStatus(428);
        $c->post("{$this->base}/services/docker.service/restart", ['confirmName' => 'docker.service'])->assertStatus(202);
    }

    public function test_idempotencia_e_operacao_longa(): void
    {
        $c = $this->sa['client'];
        $key = 'idem-'.self::uid();
        $calls = fn () => count(array_filter($this->seen, static fn ($s) => $s['path'] === '/v1/ops/backup'));
        $before = $calls();
        $a = $c->post("{$this->base}/ops/backup", [], ['Idempotency-Key' => $key]);
        $b = $c->post("{$this->base}/ops/backup", [], ['Idempotency-Key' => $key]);
        $a->assertStatus(202);
        $this->assertSame($a->json('operationId'), $b->json('operationId'));
        $this->assertSame(1, $calls() - $before);
        $op = $c->get('/superadmin/ops/operations/'.$a->json('operationId'));
        $this->assertSame('SUCCEEDED', $op->json('status'));
        $this->assertStringContainsString('executado /v1/ops/backup', $op->json('output'));
        $this->assertMatchesRegularExpression('/^job_/', $op->json('agentJobId'));
        $list = $c->get("/superadmin/ops/operations?serverId={$this->serverId}&kind=backup.run");
        $this->assertContains($a->json('operationId'), array_column($list->json('data'), 'id'));
        $this->assertSame([1, 30], [$list->json('page'), $list->json('pageSize')]);
    }

    public function test_stack_valida_implanta_e_faz_rollback(): void
    {
        $c = $this->sa['client'];
        $project = 'rel'.self::uid();
        $bad = $c->post("{$this->base}/docker/stacks/validate", ['project' => $project, 'yaml' => "services:\n  web:\n    image: nginx\n    privileged: true\n    volumes: [\"/etc:/e\"]\n"]);
        $this->assertFalse($bad->json('valid'));
        $paths = array_column($bad->json('violations'), 'path');
        $this->assertContains('services.web.privileged', $paths);
        $this->assertContains('services.web.volumes[0].source', $paths);
        $c->put("{$this->base}/docker/stacks/$project", ['yaml' => 'services: [unclosed'])->assertStatus(422);
        $yaml = "services:\n  web:\n    image: nginx:1.27\n    ports: [\"8090:80\"]\n";
        $dep = $c->put("{$this->base}/docker/stacks/$project", ['yaml' => $yaml]);
        $dep->assertStatus(202);
        $this->assertSame('SUCCEEDED', $c->get('/superadmin/ops/operations/'.$dep->json('operationId'))->json('status'));
        $sent = array_values(array_filter($this->seen, static fn ($s) => $s['path'] === "/v1/docker/stacks/$project"));
        $this->assertSame('nginx:1.27', $sent[0]['body']['compose']['services']['web']['image']);
        $this->assertSame([1], array_column($c->get("{$this->base}/docker/stacks/$project/versions")->json(), 'version'));
        $rb = $c->post("{$this->base}/docker/stacks/$project/rollback", ['version' => 1]);
        $rb->assertStatus(202);
        $c->get('/superadmin/ops/operations/'.$rb->json('operationId'));
        $versions = $c->get("{$this->base}/docker/stacks/$project/versions")->json();
        $this->assertSame([2, 1], array_column($versions, 'version'));
        $this->assertSame($yaml, $versions[0]['yaml']);
    }

    public function test_coleta_rollup_retencao_e_resolucao(): void
    {
        $metrics = app(OpsMetricsService::class);
        $server = Server::admin()->findOrFail($this->serverId);
        $metrics->pull($server);
        $raw = ServerMetric::admin()->where('serverId', $this->serverId)->where('resolution', 'RAW')->orderByDesc('at')->first();
        $this->assertSame([12.5, '90000000000', 0.5], [$raw->cpuPct, $raw->diskUsed, $raw->load1]);
        $this->assertSame('ONLINE', Server::admin()->findOrFail($this->serverId)->status);

        $s2 = Server::admin()->create(['name' => 'Retenção', 'hostname' => 'r', 'agentUrl' => self::AGENT, 'agentKeyId' => 'fake']);
        $now = Carbon::parse('2026-06-15T12:00:00.000Z')->utc();
        $at = static fn (int $ms) => Carbon::createFromTimestampMs($now->getTimestampMs() - $ms, 'UTC');
        $row = static fn (string $res, Carbon $d, int $cpu = 10) => ['serverId' => $s2->id, 'at' => $d, 'resolution' => $res, 'cpuPct' => $cpu, 'memUsed' => 1, 'memTotal' => 2, 'diskUsed' => 1, 'diskTotal' => 2, 'netRxBps' => 0, 'netTxBps' => 0, 'load1' => 0];
        $day = 86400000;
        $rows = [$row('RAW', $at(8 * $day)), $row('RAW', $at($day)), $row('5M', $at(31 * $day)), $row('5M', $at(10 * $day)), $row('1H', $at(400 * $day)), $row('1H', $at(100 * $day))];
        foreach (range(0, 9) as $i) {
            $rows[] = $row('RAW', $at(3 * 3600000 - $i * 60000), 10 + $i);
        }
        ServerMetric::insertRows($rows, 'admin');
        $before = ServerMetric::admin()->where('serverId', $s2->id)->where('resolution', '5M')->count();
        $metrics->rollup($s2->id, 'RAW', '5M', 300, $now);
        $fives = ServerMetric::admin()->where('serverId', $s2->id)->where('resolution', '5M')->orderBy('at')->get();
        $this->assertGreaterThan($before, $fives->count());
        $this->assertTrue($fives->contains(static fn ($f) => ($f->cpuPctMax ?? 0) >= 19));
        $this->assertSame(0, $metrics->rollup($s2->id, 'RAW', '5M', 300, $now));
        $metrics->prune($now);
        $left = ServerMetric::admin()->where('serverId', $s2->id)->get(['resolution', 'at']);
        $oldest = static fn (string $r) => $left->where('resolution', $r)->min(static fn ($l) => $l->at->getTimestampMs());
        $this->assertLessThanOrEqual(7 * $day, $now->getTimestampMs() - $oldest('RAW'));
        $this->assertLessThanOrEqual(30 * $day, $now->getTimestampMs() - $oldest('5M'));
        $this->assertLessThanOrEqual(365 * $day, $now->getTimestampMs() - $oldest('1H'));
        $this->assertCount(1, $left->where('resolution', '1H'));

        $this->assertSame('RAW', OpsMetricsService::pickResolution(3600000));
        $this->assertSame('RAW', OpsMetricsService::pickResolution(24 * 3600000));
        $this->assertSame('5M', OpsMetricsService::pickResolution(7 * $day));
        $this->assertSame('5M', OpsMetricsService::pickResolution(30 * $day));
        $this->assertSame('1H', OpsMetricsService::pickResolution(90 * $day));
        $iso = static fn (Carbon $d) => rawurlencode($d->format('Y-m-d\TH:i:s.v\Z'));
        $h = $this->sa['client']->get("/superadmin/ops/servers/{$s2->id}/metrics?from=".$iso($at(29 * $day)).'&to='.$iso($now));
        $this->assertSame('5M', $h->json('resolution'));
        $this->assertNotEmpty($h->json('points'));
        $this->sa['client']->get("/superadmin/ops/servers/{$s2->id}/metrics?from=".$iso($now).'&to='.$iso($at(1000)))->assertStatus(422);
    }

    public function test_maquina_de_estados(): void
    {
        $now = Carbon::parse('2026-06-15T12:00:00Z')->utc();
        $rule = (object) ['state' => 'OK', 'stateSince' => null, 'forSeconds' => 300, 'cooldownSeconds' => 3600, 'lastNotifiedAt' => null];
        $later = static fn (int $s) => $now->copy()->addSeconds($s);
        $ev = static fn (bool $l, bool $w, $v) => ['latest' => $l, 'window' => $w, 'value' => $v];
        $this->assertSame('OK', OpsAlertsService::nextState($rule, $ev(false, false, 1), $now)['state']);
        $p = OpsAlertsService::nextState($rule, $ev(true, false, 90), $now);
        $this->assertSame(['PENDING', ['from' => 'OK', 'to' => 'PENDING']], [$p['state'], $p['event']]);
        $pending = (object) array_merge((array) $rule, ['state' => 'PENDING', 'stateSince' => $now]);
        $this->assertSame('PENDING', OpsAlertsService::nextState($pending, $ev(true, true, 90), $later(120))['state']);
        $f = OpsAlertsService::nextState($pending, $ev(true, true, 90), $later(300));
        $this->assertSame(['FIRING', 'FIRING'], [$f['state'], $f['notify']]);
        $this->assertSame(['from' => 'PENDING', 'to' => 'OK'], OpsAlertsService::nextState($pending, $ev(false, false, 50), $later(60))['event']);
        $firing = (object) array_merge((array) $rule, ['state' => 'FIRING', 'stateSince' => $now, 'lastNotifiedAt' => $now]);
        $this->assertArrayNotHasKey('notify', OpsAlertsService::nextState($firing, $ev(true, true, 90), $later(600)));
        $this->assertSame('REPEAT', OpsAlertsService::nextState($firing, $ev(true, true, 90), $later(3600))['notify']);
        $res = OpsAlertsService::nextState($firing, $ev(false, false, 50), $later(60));
        $this->assertSame(['OK', ['from' => 'FIRING', 'to' => 'RESOLVED'], 'RESOLVED'], [$res['state'], $res['event'], $res['notify']]);
    }

    public function test_regra_de_disco_dispara_notifica_resolve_e_silencia(): void
    {
        $alerts = app(OpsAlertsService::class);
        $s = Server::admin()->create(['name' => 'Disco '.self::uid(), 'hostname' => 'd', 'agentUrl' => self::AGENT, 'agentKeyId' => 'fake', 'cpuCount' => 2]);
        $to = 'alerta-'.self::uid().'@teste.local';
        $created = $this->sa['client']->post('/superadmin/ops/alert-rules', ['name' => 'Disco / > 85%', 'serverId' => $s->id, 'metric' => 'disk', 'selector' => ['mount' => '/'], 'operator' => '>', 'threshold' => 85, 'forSeconds' => 300, 'severity' => 'WARNING', 'channel' => 'email', 'target' => $to, 'cooldownSeconds' => 3600]);
        $created->assertStatus(201);
        $id = $created->json('id');
        $t0 = Carbon::now()->subHour()->startOfSecond();
        $sample = static fn (Carbon $d, int $used) => ['serverId' => $s->id, 'at' => $d, 'resolution' => 'RAW', 'cpuPct' => 1, 'memUsed' => 1, 'memTotal' => 2, 'diskUsed' => $used, 'diskTotal' => 100, 'netRxBps' => 0, 'netTxBps' => 0, 'load1' => 0, 'details' => ['mounts' => [['mount' => '/', 'used' => $used, 'total' => 100, 'inodesUsed' => 1, 'inodesTotal' => 10]]]];
        $at = static fn (int $sec) => $t0->copy()->addSeconds($sec);
        ServerMetric::insertRows(array_map(static fn ($i) => $sample($t0->copy()->subSeconds(360)->addSeconds($i * 60), 90), range(0, 6)), 'admin');
        $rule = static fn () => OpsAlertRule::admin()->findOrFail($id);
        $mails = static fn () => OutboundMessage::admin()->where('to', $to)->where('template', 'ops.alert')->count();

        $alerts->evaluateRule($rule(), $at(-300));
        $this->assertSame('PENDING', $rule()->state);
        $alerts->evaluateRule($rule(), $at(-120));
        $this->assertSame('PENDING', $rule()->state);
        $this->assertSame(0, $mails());
        $alerts->evaluateRule($rule(), $at(0));
        $this->assertSame('FIRING', $rule()->state);
        $this->assertSame(1, $mails());
        $alerts->evaluateRule($rule(), $at(1));
        $this->assertSame(1, $mails());
        ServerMetric::insertRows([$sample($at(60), 50)], 'admin');
        $alerts->evaluateRule($rule(), $at(60));
        $this->assertSame('OK', $rule()->state);
        $this->assertSame(2, $mails());
        $events = $this->sa['client']->get("/superadmin/ops/alerts/events?ruleId=$id")->json('data');
        $this->assertSame(['FIRING>RESOLVED', 'PENDING>FIRING', 'OK>PENDING'], array_map(static fn ($e) => "{$e['fromState']}>{$e['toState']}", $events));
        $this->assertTrue($events[1]['notified']);

        $iso = static fn (Carbon $d) => $d->copy()->utc()->format('Y-m-d\TH:i:s.v\Z');
        $this->sa['client']->post("/superadmin/ops/alert-rules/$id/silence", ['until' => $iso(Carbon::now()->addHour())])->assertStatus(200);
        $this->sa['client']->post("/superadmin/ops/alert-rules/$id/silence", ['until' => $iso(Carbon::now()->subSecond())])->assertStatus(422);
        ServerMetric::insertRows(array_map(static fn ($i) => $sample($at(120 + $i * 60), 96), range(0, 6)), 'admin');
        $alerts->evaluateRule($rule(), $at(120));
        $alerts->evaluateRule($rule(), $at(480));
        $this->assertSame('FIRING', $rule()->state);
        $this->assertSame(2, $mails());
        $last = OpsAlertEvent::admin()->where('ruleId', $id)->orderByDesc('createdAt')->first();
        $this->assertSame(['FIRING', false], [$last->toState, $last->notified]);
        $this->assertContains($id, array_column($this->sa['client']->get('/superadmin/ops/alerts/firing')->json(), 'id'));
    }

    public function test_regras_validacao_e_webhook_assinado(): void
    {
        $c = $this->sa['client'];
        $bad = $c->post('/superadmin/ops/alert-rules', ['name' => 'x', 'metric' => 'cpu', 'channel' => 'webhook', 'target' => 'http://inseguro', 'forSeconds' => 10]);
        $bad->assertStatus(422);
        $paths = array_column($bad->json('error.details.fieldErrors'), 'path');
        foreach (['name', 'forSeconds', 'target'] as $p) {
            $this->assertContains($p, $paths);
        }
        $r = $c->post('/superadmin/ops/alert-rules', ['name' => 'Container parado', 'metric' => 'container_down', 'channel' => 'email', 'target' => '']);
        $r->assertStatus(422);
        $this->assertSame('selector.container', $r->json('error.details.fieldErrors.0.path'));

        $rule = OpsAlertRule::admin()->create(['name' => 'Webhook', 'metric' => 'cpu', 'operator' => '>', 'threshold' => 90, 'channel' => 'webhook', 'target' => 'https://hook.test/x']);
        $received = null;
        Http::swap(new \Illuminate\Http\Client\Factory);
        Http::fake(['hook.test/*' => function (ClientRequest $q) use (&$received) {
            $received = $q;

            return Http::response('ok');
        }]);
        $t = $c->post("/superadmin/ops/alert-rules/{$rule->id}/test");
        $this->assertSame(['webhook', true], [$t->json('delivered.0.channel'), $t->json('delivered.0.ok')]);
        $body = json_decode($received->body(), true);
        $this->assertSame(['Webhook', true, 'FIRING'], [$body['rule'], $body['test'], $body['state']]);
        $this->assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $received->header('X-Orvya-Signature')[0]);
    }

    public function test_agente_401_vira_502(): void
    {
        try {
            app(AgentClient::class)->call(['url' => self::AGENT, 'keyId' => 'fake', 'secret' => str_repeat('z', 40)], 'GET', '/v1/info');
            $this->fail('deveria lançar');
        } catch (AppError $e) {
            $this->assertSame([502, 'UPSTREAM_ERROR'], [$e->status, $e->errorCode]);
        }
    }

    public function test_credenciais_do_primario(): void
    {
        $client = app(AgentClient::class);
        $primary = (object) ['isPrimary' => true, 'agentUrl' => '', 'agentKeyId' => 'primary', 'agentSecretEnc' => null];
        config(['orvya.ops_agent.hmac_secret' => 'completa', 'orvya.ops_agent.hmac_read_secret' => 'leitura']);
        $this->assertSame(['primary', 'completa'], [$client->creds($primary)['keyId'], $client->creds($primary)['secret']]);
        config(['orvya.ops_agent.hmac_secret' => null]);
        $this->assertSame(['primary-read', 'leitura'], [$client->creds($primary)['keyId'], $client->creds($primary)['secret']]);
        config(['orvya.ops_agent.hmac_read_secret' => null]);
        try {
            $client->creds($primary);
            $this->fail('deveria lançar');
        } catch (AppError $e) {
            $this->assertSame('AGENT_NOT_CONFIGURED', $e->errorCode);
        }
    }

    private function runningOp(array $extra = []): OpsOperation
    {
        return OpsOperation::admin()->create($extra + ['serverId' => $this->serverId, 'actorId' => $this->sa['user']->id, 'kind' => 'stack.update', 'target' => 't', 'params' => new \stdClass, 'status' => 'RUNNING', 'agentJobId' => 'job_x', 'startedAt' => Carbon::now()]);
    }

    public function test_reconcile_conclui_e_hook_uma_vez(): void
    {
        $ops = app(OpsOperationsService::class);
        $hook = 'deploy-'.self::uid();
        $op = $this->runningOp(['params' => ['__hook' => $hook], 'agentJobId' => 'job_ok']);
        $this->jobs['job_ok'] = ['status' => 'SUCCEEDED', 'output' => 'ok', 'result' => []];
        $hits = 0;
        $ops->registerHook($hook, function () use (&$hits) {
            $hits++;
        });
        $done = $ops->poll($op->id);
        $this->assertSame('SUCCEEDED', $done->status);
        $this->assertSame(1, $hits);
        $this->assertSame('SUCCEEDED', $ops->poll($op->id)->status);
        $this->assertSame(1, $hits);
        $this->assertSame(1, AuditLog::admin()->where('entityId', $op->id)->where('action', 'ops.stack.update.result')->count());
    }

    public function test_chamada_perdida_vira_failed_e_job_seguido_reagenda(): void
    {
        $ops = app(OpsOperationsService::class);
        $lost = $this->runningOp(['agentJobId' => null, 'createdAt' => Carbon::parse('2000-01-01T00:00:00Z')]);
        $ops->reconcile();
        $done = OpsOperation::admin()->findOrFail($lost->id);
        $this->assertSame(['FAILED', 'Operação interrompida antes da resposta do agente.'], [$done->status, $done->error]);

        $this->jobs['job_run'] = ['status' => 'RUNNING', 'output' => 'parcial'];
        $op = $this->runningOp(['agentJobId' => 'job_run']);
        $this->assertNull($ops->handleExecute(['operationId' => $op->id, 'follow' => true, 'tick' => 1801]));
        $this->assertSame('parcial', OpsOperation::admin()->findOrFail($op->id)->output);
    }

    public function test_defaults_nao_duplicam(): void
    {
        $defaults = app(OpsDefaultsService::class);
        $defaults->ensure();
        $checks = \App\Models\OpsHttpCheck::admin()->count();
        $rules = OpsAlertRule::admin()->count();
        $defaults->ensure();
        $this->assertSame($checks, \App\Models\OpsHttpCheck::admin()->count());
        $this->assertSame($rules, OpsAlertRule::admin()->count());
    }

    public function test_metricas_de_integridade_e_backup(): void
    {
        $now = Carbon::parse('2026-10-29T12:00:00Z')->utc();
        $rule = static fn (string $metric, $t = 10, string $op = '>') => (object) ['metric' => $metric, 'threshold' => $t, 'operator' => $op];
        $alerts = app(OpsAlertsService::class);
        $server = Server::admin()->create(['name' => 'B '.self::uid(), 'hostname' => 'b', 'agentUrl' => 'http://backup.test', 'agentKeyId' => 'k', 'agentSecretEnc' => \App\Core\Support\Crypto::encrypt(self::SECRET)]);
        $rows = null;
        Http::swap(new \Illuminate\Http\Client\Factory);
        Http::fake(['backup.test/*' => function () use (&$rows) {
            return $rows === 'down' ? Http::response('', 500) : Http::response($rows);
        }]);
        foreach ([
            [[], true],
            [[['kind' => 'postgres', 'sizeBytes' => 20, 'createdAt' => '2026-10-29T12:00:00Z']], true],
            [[['kind' => 'bundle', 'sizeBytes' => 20, 'createdAt' => '2030-01-01T00:00:00Z']], true],
            [[['kind' => 'bundle', 'sizeBytes' => 20, 'createdAt' => '2026-10-29T12:00:00Z']], false],
            [[['kind' => 'bundle', 'sizeBytes' => 20, 'createdAt' => '2026-10-27T12:00:00Z']], true],
            ['down', true],
        ] as [$value, $expected]) {
            $rows = $value;
            $this->assertSame($expected, $alerts->evaluate($rule('backup_age', 26), $server, $now)['latest']);
        }
        // Regra de métrica desconhecida: falha de medição nunca conta como saudável.
        $this->assertSame(['latest' => true, 'window' => true, 'value' => null], \App\Modules\Ops\IntegrityMetrics::evaluateIntegrityMetric($rule('outra'), $now));
    }
}
