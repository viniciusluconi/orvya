import assert from 'node:assert/strict';
import { test } from 'node:test';
import { containerView, isProtectedNetwork, isProtectedVolume, parseImage, toEngineCreate, validateCompose, validateContainerSpec, type SpecContext } from '../src/spec';

const ctx: SpecContext = {
  hostMemBytes: 8 * 1024 ** 3,
  cpuCount: 4,
  bindMountAllowlist: ['/srv/orvya/apps/'],
  protectedVolumes: ['orvya_pgdata'],
  protectedNetworks: ['orvya_internal', 'bridge', 'host', 'none'],
  allowedRegistries: ['docker.io', 'ghcr.io', 'quay.io'],
  allowedImagePatterns: [],
  allowedCapAdd: ['NET_BIND_SERVICE', 'CHOWN'],
};
const ok = { name: 'relatorios-worker', image: 'ghcr.io/exemplo/relatorios:1.4.2' };
const rules = (spec: unknown) => validateContainerSpec(spec, ctx).violations.map((v) => `${v.path}:${v.rule}`);

test('spec mínima válida', () => assert.deepEqual(rules(ok), []));

test('exemplo completo do doc 06 é válido', () => {
  const spec = {
    ...ok,
    pull: true,
    command: ['node', 'dist/worker.js'],
    env: [{ key: 'LOG_LEVEL', value: 'info' }, { key: 'API_TOKEN', keep: true }],
    ports: [{ hostIp: '127.0.0.1', hostPort: 8081, containerPort: 8080, protocol: 'tcp' }],
    mounts: [{ type: 'volume', source: 'relatorios_data', target: '/data' }, { type: 'bind', source: '/srv/orvya/apps/relatorios/config', target: '/app/config', readOnly: true }],
    networks: ['orvya_apps'],
    labels: { 'traefik.enable': 'false' },
    restartPolicy: { name: 'unless-stopped' },
    resources: { memoryMb: 512, cpus: 0.5, pidsLimit: 256 },
    healthcheck: { test: ['CMD', 'wget', '-qO-', 'http://localhost:8080/health'], intervalSeconds: 30 },
  };
  assert.deepEqual(rules(spec), []);
  const body = toEngineCreate(spec as any, { 'orvya.managed': 'true' }, { API_TOKEN: 'segredo' });
  assert.ok(body.Env.includes('API_TOKEN=segredo'));
  assert.equal(body.HostConfig.Privileged, false);
  assert.equal(body.HostConfig.PidsLimit, 256);
  assert.deepEqual(body.HostConfig.PortBindings['8080/tcp'], [{ HostIp: '127.0.0.1', HostPort: '8081' }]);
});

test('privileged, network_mode host, capAdd e devices são rejeitados', () => {
  assert.ok(rules({ ...ok, privileged: true }).includes('privileged:PRIVILEGED_FORBIDDEN'));
  assert.deepEqual(rules({ ...ok, privileged: false }), []);
  assert.ok(rules({ ...ok, networkMode: 'host' }).includes('networkMode:NETWORK_MODE_FORBIDDEN'));
  assert.ok(rules({ ...ok, networks: ['host'] }).includes('networks[0]:NETWORK_MODE_FORBIDDEN'));
  assert.ok(rules({ ...ok, capAdd: ['SYS_ADMIN'] }).includes('capAdd:CAP_FORBIDDEN'));
  assert.ok(rules({ ...ok, devices: ['/dev/sda'] }).includes('devices:DEVICES_FORBIDDEN'));
  assert.ok(rules({ ...ok, pid: 'host' }).includes('pid:PID_HOST_FORBIDDEN'));
  assert.ok(rules({ ...ok, HostConfig: { Privileged: true } }).includes('HostConfig:UNKNOWN_FIELD'));
  assert.ok(rules({ ...ok, whatever: 1 }).includes('whatever:UNKNOWN_FIELD'));
});

test('bind mounts: /, /etc, docker.sock, traversal e fora da allowlist', () => {
  const bind = (source: string) => rules({ ...ok, mounts: [{ type: 'bind', source, target: '/x' }] });
  assert.ok(bind('/').includes('mounts[0].source:BIND_FORBIDDEN'));
  assert.ok(bind('/etc').includes('mounts[0].source:BIND_FORBIDDEN'));
  assert.ok(bind('/etc/').includes('mounts[0].source:BIND_FORBIDDEN'));
  assert.ok(bind('/var/run/docker.sock').includes('mounts[0].source:BIND_FORBIDDEN'));
  assert.ok(bind('/srv/orvya/apps/../../../etc').includes('mounts[0].source:BIND_TRAVERSAL'));
  assert.ok(bind('/srv/outro').includes('mounts[0].source:BIND_OUTSIDE_ALLOWLIST'));
  assert.ok(bind('/srv/orvya/apps').length === 0 || bind('/srv/orvya/apps')[0].endsWith('BIND_OUTSIDE_ALLOWLIST') === false);
  assert.deepEqual(bind('/srv/orvya/apps/x'), []);
  assert.ok(bind('relativo').includes('mounts[0].source:BIND_RELATIVE'));
});

test('bind resolve symlink para fora da allowlist', () => {
  const r = validateContainerSpec({ ...ok, mounts: [{ type: 'bind', source: '/srv/orvya/apps/link', target: '/x' }] }, { ...ctx, realpath: () => '/etc' });
  assert.equal(r.violations[0].rule, 'BIND_FORBIDDEN');
});

test('imagem: registry fora da allowlist, referência inválida e padrões', () => {
  assert.ok(rules({ ...ok, image: 'registry.malicioso.io/x:1' }).includes('image:REGISTRY_NOT_ALLOWED'));
  assert.ok(rules({ ...ok, image: 'UPPER/Case' }).includes('image:IMAGE_INVALID'));
  assert.ok(rules({ ...ok, image: '' }).includes('image:IMAGE_REQUIRED'));
  assert.deepEqual(rules({ ...ok, image: 'nginx:1.27-alpine' }), []);
  assert.deepEqual(parseImage('nginx'), { registry: 'docker.io', repo: 'library/nginx', tag: 'latest' });
  assert.deepEqual(parseImage('localhost:5000/a/b:2'), { registry: 'localhost:5000', repo: 'a/b', tag: '2' });
  const strict = validateContainerSpec({ ...ok, image: 'nginx' }, { ...ctx, allowedImagePatterns: ['ghcr.io/exemplo/*'] });
  assert.equal(strict.violations[0].rule, 'IMAGE_NOT_ALLOWED');
});

test('portas, labels, recursos, volume protegido e rede protegida', () => {
  assert.ok(rules({ ...ok, ports: [{ hostPort: 80, containerPort: 80 }] }).includes('ports[0].hostPort:HOST_PORT_RANGE'));
  assert.ok(rules({ ...ok, ports: [{ hostIp: '0.0.0.0', hostPort: 8080, containerPort: 80 }] }).includes('ports[0].hostIp:PUBLIC_PORT_NOT_CONFIRMED'));
  const pub = validateContainerSpec({ ...ok, ports: [{ hostIp: '0.0.0.0', hostPort: 8080, containerPort: 80, public: true }] }, ctx);
  assert.equal(pub.violations.length, 0);
  assert.equal(pub.warnings[0].rule, 'PUBLIC_PORT');
  assert.ok(rules({ ...ok, labels: { 'orvya.protected': 'true' } }).includes('labels.orvya.protected:LABEL_RESERVED'));
  assert.ok(rules({ ...ok, resources: { memoryMb: 7000 } }).includes('resources.memory:MEMORY_TOO_HIGH'));
  assert.ok(rules({ ...ok, resources: { cpus: 8 } }).includes('resources.cpus:CPUS_INVALID'));
  assert.ok(rules({ ...ok, resources: { pidsLimit: 5000 } }).includes('resources.pidsLimit:PIDS_INVALID'));
  assert.ok(rules({ ...ok, mounts: [{ type: 'volume', source: 'orvya_pgdata', target: '/d' }] }).includes('mounts[0].source:VOLUME_PROTECTED'));
  assert.ok(rules({ ...ok, networks: ['orvya_internal'] }).includes('networks[0]:NETWORK_PROTECTED'));
  assert.ok(rules({ ...ok, env: [{ key: '1BAD', value: 'x' }] }).includes('env[0].key:ENV_KEY_INVALID'));
  assert.ok(rules({ ...ok, name: '-x' }).includes('name:NAME_INVALID'));
  assert.ok(rules({ ...ok, logging: { driver: 'syslog' } }).includes('logging.driver:LOG_DRIVER_FORBIDDEN'));
});

// ------------------------------------------------------------------ compose
const crules = (doc: unknown, project = 'relatorios') => validateCompose(project, doc, ctx).violations.map((v) => `${v.path}:${v.rule}`);
const svc = (extra: Record<string, unknown> = {}) => ({ services: { web: { image: 'nginx:1.27', ...extra } } });

test('compose válido é normalizado (host_ip 127.0.0.1, labels do agente, pids)', () => {
  const r = validateCompose('relatorios', { services: { web: { image: 'nginx:1.27', ports: ['8080:80'], volumes: ['dados:/data'] } }, volumes: { dados: {} } }, ctx);
  assert.deepEqual(r.violations, []);
  const web = r.normalized!.services.web;
  assert.deepEqual(web.ports[0], { target: 80, published: '8080', host_ip: '127.0.0.1', protocol: 'tcp', mode: 'host' });
  assert.equal(web.labels['orvya.managed'], 'true');
  assert.equal(web.pids_limit, 512);
  assert.equal(r.normalized!.name, 'relatorios');
});

test('compose: build, privileged, network_mode, env_file, devices, sysctls, volumes_from, extends', () => {
  assert.ok(crules(svc({ build: '.' })).includes('services.web.build:BUILD_FORBIDDEN'));
  assert.ok(crules(svc({ privileged: true })).includes('services.web.privileged:PRIVILEGED_FORBIDDEN'));
  // O Compose converte estas formas em privileged: true (conferido com docker compose config).
  for (const value of ['yes', 'on', 'TRUE', 'True', 'y', 1]) assert.ok(crules(svc({ privileged: value })).includes('services.web.privileged:PRIVILEGED_FORBIDDEN'), String(value));
  assert.ok(!crules(svc({ privileged: false })).includes('services.web.privileged:PRIVILEGED_FORBIDDEN'));
  assert.ok(crules(svc({ network_mode: 'host' })).includes('services.web.network_mode:NETWORK_MODE_FORBIDDEN'));
  assert.ok(crules(svc({ env_file: '.env' })).includes('services.web.env_file:ENV_FILE_FORBIDDEN'));
  assert.ok(crules(svc({ devices: ['/dev/kvm'] })).includes('services.web.devices:DEVICES_FORBIDDEN'));
  assert.ok(crules(svc({ sysctls: { a: 1 } })).includes('services.web.sysctls:SYSCTLS_FORBIDDEN'));
  assert.ok(crules(svc({ volumes_from: ['x'] })).includes('services.web.volumes_from:VOLUMES_FROM_FORBIDDEN'));
  assert.ok(crules(svc({ extends: { file: '/etc/x' } })).includes('services.web.extends:EXTENDS_FORBIDDEN'));
  assert.ok(crules(svc({ pid: 'host' })).includes('services.web.pid:PID_HOST_FORBIDDEN'));
  assert.ok(crules(svc({ cap_add: ['ALL'] })).includes('services.web.cap_add[0]:CAP_FORBIDDEN'));
  assert.deepEqual(crules(svc({ cap_add: ['NET_BIND_SERVICE'] })), []);
  assert.ok(crules(svc({ security_opt: ['seccomp:unconfined'] })).includes('services.web.security_opt[0]:SECURITY_OPT_FORBIDDEN'));
  assert.ok(crules(svc({ runtime: 'nvidia' })).includes('services.web.runtime:RUNTIME_FORBIDDEN'));
});

test('compose: binds proibidos (curto e longo), driver_opts e volumes/redes protegidos', () => {
  assert.ok(crules(svc({ volumes: ['/:/host'] })).includes('services.web.volumes[0].source:BIND_FORBIDDEN'));
  assert.ok(crules(svc({ volumes: ['/var/run/docker.sock:/var/run/docker.sock'] })).includes('services.web.volumes[0].source:BIND_FORBIDDEN'));
  assert.ok(crules(svc({ volumes: ['./cfg:/cfg'] })).includes('services.web.volumes[0].source:BIND_RELATIVE'));
  assert.ok(crules(svc({ volumes: [{ type: 'bind', source: '/etc', target: '/e' }] })).includes('services.web.volumes[0].source:BIND_FORBIDDEN'));
  assert.ok(crules({ ...svc({ volumes: ['pg:/d'] }), volumes: { pg: { external: true, name: 'orvya_pgdata' } } }).includes('services.web.volumes[0].source:VOLUME_PROTECTED'));
  assert.ok(crules({ ...svc(), volumes: { x: { driver_opts: { type: 'none', o: 'bind', device: '/etc' } } } }).includes('volumes.x.driver_opts:VOLUME_DRIVER_OPTS_FORBIDDEN'));
  assert.ok(crules({ ...svc({ networks: ['int'] }), networks: { int: { external: true, name: 'orvya_internal' } } }).includes('services.web.networks.int:NETWORK_PROTECTED'));
  assert.ok(crules(svc({ ports: ['0.0.0.0:80:80'] })).includes('services.web.ports[0].hostPort:HOST_PORT_RANGE'));
});

test('compose: chaves de nível superior, labels reservadas, registry, projeto inválido e limite de serviços', () => {
  assert.ok(crules({ ...svc(), secrets: { s: { file: '/etc/shadow' } } }).includes('secrets:SECRETS_FORBIDDEN'));
  assert.ok(crules({ ...svc(), include: ['/etc/x.yml'] }).includes('include:INCLUDE_FORBIDDEN'));
  assert.ok(crules(svc({ labels: ['com.docker.compose.project=orvya'] })).some((r) => r.endsWith('LABEL_RESERVED')));
  assert.ok(crules(svc({ image: 'evil.example.com/x' })).includes('services.web.image:REGISTRY_NOT_ALLOWED'));
  assert.ok(crules(svc(), 'Inválido').includes('project:PROJECT_INVALID'));
  const many = { services: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`s${i}`, { image: 'nginx' }])) };
  assert.ok(crules(many).includes('services:TOO_MANY_SERVICES'));
  assert.ok(crules({}).includes('services:SERVICES_REQUIRED'));
});

test('recursos da plataforma são protegidos por regra, sem depender das listas do contexto', () => {
  const bare = { ...ctx, protectedVolumes: [], protectedNetworks: [] };
  const net = (name: string) => validateContainerSpec({ ...ok, networks: [name] }, bare).violations.map((x) => x.rule);
  const vol = (source: string) => validateContainerSpec({ ...ok, mounts: [{ type: 'volume', source, target: '/x' }] }, bare).violations.map((x) => x.rule);
  for (const n of ['orvya_ops', 'orvya_internal', 'orvya_signing', 'orvya_court-search', 'dockerproxy']) assert.deepEqual(net(n), ['NETWORK_PROTECTED'], n);
  for (const n of ['orvya_pgdata-local', 'orvya_miniodata', 'orvya_pades-certificate', 'orvya_database-control', 'orvya_redisdata']) assert.deepEqual(vol(n), ['VOLUME_PROTECTED'], n);
  assert.deepEqual(net('orvya_apps'), []);
  assert.deepEqual(net('bridge'), []);
  assert.deepEqual(net('minha_rede'), []);
  assert.deepEqual(vol('relatorios_data'), []);
  assert.ok(isProtectedNetwork('extra', ['extra']));
  assert.ok(isProtectedVolume('extra', ['extra']));
  assert.ok(!isProtectedVolume('orvyax_dados'));
});

test('compose: external.name legado não contorna a proteção', () => {
  const doc = { services: { a: { image: 'nginx', networks: ['x'], volumes: ['y:/d'] } }, networks: { x: { external: { name: 'orvya_ops' } } }, volumes: { y: { external: { name: 'orvya_pgdata-local' } } } };
  const r = crules(doc);
  assert.ok(r.includes('networks.x:NETWORK_PROTECTED'));
  assert.ok(r.includes('volumes.y:VOLUME_PROTECTED'));
});

test('compose: $ é rejeitado fora de environment, em qualquer forma', () => {
  const svc = (extra: object) => ({ services: { a: { image: 'nginx', ...extra } } });
  assert.ok(crules(svc({ privileged: '${A:-true}' })).includes('services.a.privileged:INTERPOLATION_FORBIDDEN'));
  assert.ok(crules(svc({ volumes: ['${X:-/etc}:/h'] })).includes('services.a.volumes.0:INTERPOLATION_FORBIDDEN'));
  assert.ok(crules(svc({ volumes: [{ type: 'bind', source: '/srv/orvya/apps/${X:-..}/..', target: '/h' }] })).includes('services.a.volumes.0.source:INTERPOLATION_FORBIDDEN'));
  assert.ok(crules(svc({ command: ['sh', '-c', 'echo $$HOME'] })).includes('services.a.command.2:INTERPOLATION_FORBIDDEN'));
  assert.ok(crules({ ...svc({}), networks: { n: { name: '${X}' } } }).includes('networks.n.name:INTERPOLATION_FORBIDDEN'));
  assert.deepEqual(crules(svc({ environment: { A: '${B:-x}', C: 'p$w' } })), []);
  assert.deepEqual(crules(svc({ environment: ['A=$B'] })), []);
  assert.deepEqual(crules({ ...svc({}), 'x-nota': { a: '${B}' } }), []);
});

test('detalhe do container: allowlist retira argumentos para quem só lê', () => {
  const raw = {
    Id: 'a', Name: '/orvya-redis-1', Path: 'redis-server', Args: ['--requirepass', 'segredo'], RestartCount: 2, GraphDriver: { Data: { LowerDir: '/var/lib' } }, ResolvConfPath: '/x',
    State: { Status: 'running', Running: true, Health: { Status: 'healthy', Log: [{ Output: 'segredo' }] } },
    Config: { Image: 'redis:7', Cmd: ['redis-server', '--requirepass', 'segredo'], Entrypoint: ['docker-entrypoint.sh'], Healthcheck: { Test: ['CMD', 'segredo'] }, Env: ['A=••••'], Labels: { 'orvya.protected': 'true', 'traefik.auth': 'segredo' } },
    HostConfig: { Memory: 1, Binds: ['/a:/b'], PortBindings: {} },
    Mounts: [{ Type: 'volume', Name: 'orvya_redisdata', Source: '/s', Destination: '/data', RW: true, Propagation: '' }],
    NetworkSettings: { Networks: { orvya_internal: { IPAddress: '172.1.1.1' } }, Ports: {} },
    protected: true,
  };
  const masked = containerView(raw, true) as any;
  assert.ok(!JSON.stringify(masked).includes('segredo'));
  assert.equal(masked.RestartCount, 2);
  assert.equal(masked.Config.Labels['orvya.protected'], 'true');
  assert.equal(masked.State.Health.Status, 'healthy');
  assert.equal(masked.Args, undefined);
  assert.equal(masked.GraphDriver, undefined);
  assert.deepEqual(Object.keys(masked.NetworkSettings.Networks), ['orvya_internal']);
  const full = containerView(raw, false) as any;
  assert.deepEqual(full.Config.Cmd, raw.Config.Cmd);
  assert.deepEqual(full.Config.Healthcheck, raw.Config.Healthcheck);
  assert.equal(full.Args, undefined);
  assert.equal(full.Config.Labels['traefik.auth'], 'segredo');
});
