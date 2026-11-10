import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import { DEFAULT_CONFIG } from '../src/config';
import { sign } from '../src/hmac';
import { unsupportedConfig } from '../src/docker-ops';
import { AgentServer } from '../src/server';

const secret = 's'.repeat(48);
const readSecret = 'r'.repeat(48);
const opsNetworkId = 'f'.repeat(64);
let agent: AgentServer;
let fake: Server;
let base = '';
const calls: string[] = [];

const containers = [
  { Id: 'a'.repeat(64), Names: ['/orvya-postgres-1'], Image: 'postgres:16', State: 'running', Status: 'Up', Created: 1, Labels: { 'orvya.protected': 'true', 'com.docker.compose.project': 'orvya' }, Ports: [] },
  { Id: 'b'.repeat(64), Names: ['/orvya-docker-socket-proxy-1'], Image: 'tecnativa/docker-socket-proxy:0.3.0', State: 'running', Status: 'Up', Created: 1, Labels: { 'orvya.protected': 'true', 'orvya.role': 'docker-proxy' }, Ports: [] },
  { Id: 'c'.repeat(64), Names: ['/app-livre'], Image: 'nginx:1.27', State: 'running', Status: 'Up', Created: 1, Labels: {}, Ports: [{ PublicPort: 8088, PrivatePort: 80, Type: 'tcp', IP: '127.0.0.1' }] },
];

let raceLookups = 0;
before(async () => {
  fake = createServer((req, res) => {
    calls.push(`${req.method} ${req.url}`);
    const u = new URL(req.url!, 'http://x');
    const json = (s: number, b: unknown) => (res.writeHead(s, { 'Content-Type': 'application/json' }), res.end(JSON.stringify(b)));
    if (u.pathname === '/containers/json') return json(200, containers);
    const m = /^\/containers\/([^/]+)\/(json|stop|start|restart|stats)$/.exec(u.pathname);
    if (m) {
      const c = containers.find((x) => x.Id === m[1] || x.Names[0] === `/${m[1]}`);
      if (!c) return json(404, { message: 'No such container' });
      if (m[2] === 'json') return json(200, { Id: c.Id, Name: c.Names[0], State: { Running: true, Status: 'running' }, Config: { Labels: c.Labels, Env: ['A=1', 'DB_PASSWORD=x'], Image: c.Image } });
      if (m[2] === 'stats') return json(200, {});
      res.writeHead(204);
      return res.end();
    }
    if (req.method === 'DELETE') return (res.writeHead(204), res.end());
    if (u.pathname === '/volumes/orvya_pgdata') return json(200, { Name: 'orvya_pgdata', Labels: {} });
    if (u.pathname === '/volumes/dados-projeto') return json(200, { Name: 'dados-projeto', Labels: { 'com.docker.compose.project': 'orvya' } });
    // Corrida (REV-OPS-02): a primeira consulta resolve uma rede comum; depois o mesmo texto resolve orvya_ops.
    if (u.pathname === '/networks/corrida') return json(200, raceLookups++ === 0 ? { Id: 'd'.repeat(64), Name: 'corrida', Labels: {}, Containers: {} } : { Id: opsNetworkId, Name: 'orvya_ops', Labels: {}, Containers: {} });
    if (u.pathname === '/images/corrida%3A1/json' || u.pathname === '/images/corrida:1/json') return json(200, { Id: 'sha256:' + 'a'.repeat(64) });
    if (u.pathname === '/networks/rede-rotulada') return json(200, { Id: 'e'.repeat(64), Name: 'rede-rotulada', Labels: { 'orvya.protected': 'true' }, Containers: {} });
    if (u.pathname === `/networks/${opsNetworkId}` || u.pathname === '/networks/ffffffffffff') return json(200, { Id: opsNetworkId, Name: 'orvya_ops', Labels: {}, Containers: {} });
    json(404, { message: 'not found' });
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', () => r()));
  const port = (fake.address() as any).port;
  agent = new AgentServer({ cfg: { ...DEFAULT_CONFIG, listen: ['127.0.0.1:0'], dockerProxyUrl: `http://127.0.0.1:${port}` }, secret, readSecret, stateDir: null, log: () => undefined });
  await agent.listen();
  base = `http://127.0.0.1:${(agent.address() as any).port}`;
});
after(async () => {
  await agent.close();
  fake.close();
});

async function call(method: string, path: string, body?: unknown, o: { actor?: string; noSign?: boolean; keyId?: string; secret?: string } = {}) {
  const raw = body === undefined ? '' : JSON.stringify(body);
  const timestamp = String(Date.now());
  const nonce = randomBytes(16).toString('hex');
  const actor = o.actor ?? 'user_1';
  const headers: Record<string, string> = o.noSign
    ? {}
    : { 'X-Orvya-Key-Id': o.keyId ?? 'primary', 'X-Orvya-Timestamp': timestamp, 'X-Orvya-Nonce': nonce, 'X-Orvya-Actor': actor, 'X-Orvya-Operation-Id': '', 'X-Orvya-Signature': sign(o.secret ?? secret, { method, path, timestamp, nonce, actor, operationId: '', body: raw }) };
  if (raw) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + path, { method, headers, body: raw || undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test('sem assinatura → 401 AUTH_MISSING com envelope de erro', async () => {
  const r = await call('GET', '/v1/info', undefined, { noSign: true });
  assert.equal(r.status, 401);
  assert.equal(r.body.error.code, 'AUTH_MISSING');
  assert.ok('details' in r.body.error);
});

test('métricas atuais retornam números do /proc real', async () => {
  const r = await call('GET', '/v1/metrics/current');
  assert.equal(r.status, 200);
  assert.ok(r.body.cpuPct >= 0 && r.body.cpuPct <= 100);
  assert.ok(r.body.mem.total > 0);
  assert.ok(r.body.mounts.some((m: any) => m.mount === '/'));
  assert.deepEqual(r.body.containers, { running: 3, total: 3 });
});

test('parar container protegido sem confirmação → 428; com confirmação → 200', async () => {
  const r = await call('POST', `/v1/docker/containers/orvya-postgres-1/stop`, {});
  assert.equal(r.status, 428);
  assert.equal(r.body.error.code, 'CONFIRMATION_REQUIRED');
  const ok = await call('POST', `/v1/docker/containers/orvya-postgres-1/stop`, { confirm: 'orvya-postgres-1', acknowledgeProtected: true });
  assert.equal(ok.status, 200);
  assert.ok(calls.includes(`POST /containers/${'a'.repeat(64)}/stop?t=10`));
});

test('proxy do Docker: parar/remover → 423; reiniciar permitido', async () => {
  assert.equal((await call('POST', '/v1/docker/containers/orvya-docker-socket-proxy-1/stop', { confirm: 'orvya-docker-socket-proxy-1', acknowledgeProtected: true })).status, 423);
  assert.equal((await call('DELETE', '/v1/docker/containers/orvya-docker-socket-proxy-1', { force: true })).status, 423);
  assert.equal((await call('POST', '/v1/docker/containers/orvya-docker-socket-proxy-1/restart', {})).status, 200);
});

test('remover container protegido → 423; volume protegido → 423 VOLUME_PROTECTED', async () => {
  const r = await call('DELETE', '/v1/docker/containers/orvya-postgres-1', { force: true, confirm: 'orvya-postgres-1' });
  assert.equal(r.status, 423);
  const v = await call('DELETE', '/v1/docker/volumes/orvya_pgdata');
  assert.equal(v.status, 423);
  assert.equal(v.body.error.code, 'VOLUME_PROTECTED');
});

test('remoção de container comum força v=false', async () => {
  const r = await call('DELETE', '/v1/docker/containers/app-livre', { force: true });
  assert.equal(r.status, 200);
  assert.ok(calls.some((c) => c.startsWith(`DELETE /containers/${'c'.repeat(64)}`) && c.includes('v=false')));
});

test('criar container privilegiado ou com bind / → 422 SPEC_INVALID (agente é a autoridade)', async () => {
  const r = await call('POST', '/v1/docker/containers', { spec: { name: 'x1', image: 'nginx', privileged: true, mounts: [{ type: 'bind', source: '/', target: '/h' }] } });
  assert.equal(r.status, 422);
  assert.equal(r.body.error.code, 'SPEC_INVALID');
  const rules = r.body.error.details.violations.map((x: any) => x.rule);
  assert.ok(rules.includes('PRIVILEGED_FORBIDDEN') && rules.includes('BIND_FORBIDDEN'));
  const port = await call('POST', '/v1/docker/containers', { spec: { name: 'x2', image: 'nginx', ports: [{ hostPort: 8088, containerPort: 80 }] } });
  assert.equal(port.status, 409);
  assert.equal(port.body.error.code, 'PORT_IN_USE');
});

test('stack do projeto protegido → 423', async () => {
  const r = await call('PUT', '/v1/docker/stacks/orvya', { compose: { services: { a: { image: 'nginx' } } } });
  assert.equal(r.status, 423);
});

test('serviço fora da allowlist ou com restart:false → 403; docker.service exige nome → 428', async () => {
  assert.equal((await call('POST', '/v1/services/ssh.service/restart', {})).body.error.code, 'NOT_ALLOWED');
  assert.equal((await call('POST', '/v1/services/evil.service/restart', {})).status, 403);
  assert.equal((await call('POST', '/v1/services/docker.service/restart', {})).status, 428);
});

test('logs: fonte fora da allowlist → 403', async () => {
  assert.equal((await call('GET', '/v1/logs?source=file:shadow')).status, 403);
  assert.equal((await call('GET', '/v1/logs?source=journald:evil.service')).status, 403);
});

test('6º stream do mesmo ator → 429 TOO_MANY_STREAMS', async () => {
  const opened: AbortController[] = [];
  for (let i = 0; i < 5; i++) {
    const ac = new AbortController();
    opened.push(ac);
    const timestamp = String(Date.now());
    const nonce = randomBytes(16).toString('hex');
    const path = '/v1/logs/stream?source=file:syslog';
    const res = await fetch(base + path, { signal: ac.signal, headers: { 'X-Orvya-Key-Id': 'primary', 'X-Orvya-Timestamp': timestamp, 'X-Orvya-Nonce': nonce, 'X-Orvya-Actor': 'streamer', 'X-Orvya-Signature': sign(secret, { method: 'GET', path, timestamp, nonce, actor: 'streamer', operationId: '', body: '' }) } });
    assert.equal(res.status, 200);
  }
  const r = await call('GET', '/v1/logs/stream?source=file:syslog', undefined, { actor: 'streamer' });
  assert.equal(r.status, 429);
  assert.equal(r.body.error.code, 'TOO_MANY_STREAMS');
  opened.forEach((a) => a.abort());
});

test('nenhuma rota de execução arbitrária (varredura das rotas registradas)', () => {
  const forbidden = /exec|shell|command|cmd|terminal|attach|run$|eval|upload|reboot|kill/i;
  for (const r of agent.routes) assert.ok(!forbidden.test(r.re.source), `rota suspeita: ${r.method} ${r.re.source}`);
  assert.ok(agent.routes.length > 30);
});

test('rede protegida informada por ID ou label é recusada pelo que o Engine resolve', async () => {
  const body = (networks: string[]) => ({ spec: { name: 'teste-rede', image: 'nginx:1.27', networks } });
  for (const id of [opsNetworkId, 'ffffffffffff', 'rede-rotulada']) {
    const r = await call('POST', '/v1/docker/containers', body([id]));
    assert.equal(r.status, 422, id);
    assert.equal(r.body.error.details.violations[0].rule, 'NETWORK_PROTECTED');
  }
});

test('rede resolvida de novo na criação: troca entre checagem e create não alcança rede protegida', async () => {
  // Consulta espaçada: o limite de requisições do agente é global e o teste seguinte não pode herdar o balde vazio.
  const actor = 'user_corrida';
  const r = await call('POST', '/v1/docker/containers', { spec: { name: 'teste-corrida', image: 'corrida:1', pull: false, networks: ['corrida'] } }, { actor });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  let job: any;
  for (let i = 0; i < 30; i++) {
    await new Promise((d) => setTimeout(d, 100));
    job = (await call('GET', `/v1/jobs/${r.body.jobId}`, undefined, { actor })).body;
    if (job.status !== 'RUNNING' && job.status !== 'QUEUED') break;
  }
  assert.equal(job.status, 'FAILED', JSON.stringify(job));
  assert.ok(!calls.some((c) => c.startsWith('POST /containers/create?name=teste-corrida')), 'create não deve ser chamado');
});

test('volume com label do projeto é recusado na montagem e na remoção', async () => {
  const r = await call('POST', '/v1/docker/containers', { spec: { name: 'teste-volume', image: 'nginx:1.27', mounts: [{ type: 'volume', source: 'dados-projeto', target: '/d' }] } });
  assert.equal(r.status, 422);
  assert.equal(r.body.error.details.violations[0].rule, 'VOLUME_PROTECTED');
  assert.equal((await call('DELETE', '/v1/docker/volumes/dados-projeto')).status, 423);
  assert.equal((await call('DELETE', '/v1/docker/networks/ffffffffffff')).status, 423);
});

test('nomes da plataforma são reservados na criação', async () => {
  assert.equal((await call('POST', '/v1/docker/networks', { name: 'orvya_ops' })).status, 423);
  assert.equal((await call('POST', '/v1/docker/volumes', { name: 'orvya_pades-certificate' })).status, 423);
});

test('stack: rede externa protegida por ID é recusada antes do deploy', async () => {
  const compose = { services: { a: { image: 'nginx', networks: ['x'] } }, networks: { x: { external: true, name: opsNetworkId } } };
  const r = await call('PUT', '/v1/docker/stacks/relatorios', { compose });
  assert.equal(r.status, 422);
  assert.equal(r.body.error.details.violations[0].rule, 'NETWORK_PROTECTED');
});

test('container protegido não é recriado nem atualizado pelo painel', async () => {
  const id = 'a'.repeat(64);
  for (const [method, path] of [['POST', `/v1/docker/containers/${id}/update-image`], ['PUT', `/v1/docker/containers/${id}`]] as const) {
    const r = await call(method, path, { confirm: 'orvya-postgres-1', acknowledgeProtected: true, spec: { image: 'postgres:16' } });
    assert.equal(r.status, 423, path);
    assert.equal(r.body.error.code, 'RESOURCE_PROTECTED');
  }
});

test('recriação aponta a configuração que o ContainerSpec não preserva', () => {
  assert.deepEqual(unsupportedConfig({ Id: 'abcdefabcdefabcd', NetworkSettings: { Networks: { n: { Aliases: ['abcdefabcdef'] } } }, HostConfig: { ShmSize: 67108864 } }), []);
  assert.deepEqual(unsupportedConfig({ Id: 'x', NetworkSettings: { Networks: { n: { Aliases: ['postgres'] } } }, HostConfig: { CapDrop: ['ALL'], ReadonlyRootfs: true, Tmpfs: { '/tmp': '' }, ExtraHosts: ['a:1.1.1.1'] } }), ['aliases de rede', 'ExtraHosts', 'CapDrop', 'ReadonlyRootfs', 'Tmpfs']);
});

test('chave de leitura: só GET e sem valores de ambiente', async () => {
  const read = { keyId: 'primary-read', secret: readSecret };
  // O balde é global no servidor de teste: esperar a recarga evita 429 herdado dos testes anteriores.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal((await call('GET', '/v1/health', undefined, read)).status, 200);
  const stop = await call('POST', `/v1/docker/containers/${'c'.repeat(64)}/stop`, {}, read);
  assert.equal(stop.status, 401);
  assert.equal(stop.body.error.code, 'AUTH_SCOPE');
  const inspected = await call('GET', `/v1/docker/containers/${'c'.repeat(64)}`, undefined, read);
  assert.equal(inspected.status, 200, JSON.stringify(inspected.body));
  assert.deepEqual(inspected.body.Config.Env, ['A=••••', 'DB_PASSWORD=••••']);
  assert.equal((await call('GET', '/v1/health', undefined, { keyId: 'primary-read', secret })).status, 401);
});
