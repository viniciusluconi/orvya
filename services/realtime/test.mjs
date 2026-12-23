// node --test services/realtime/test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { encodeCommand, frame, preamble, RespReader, retryAfterMs, retryFrame } from './lib.mjs';

test('codifica comandos RESP com bytes UTF-8', () => {
  assert.equal(encodeCommand(['SUBSCRIBE', 'canal:é']).toString('binary'), '*2\r\n$9\r\nSUBSCRIBE\r\n$8\r\ncanal:\xc3\xa9\r\n');
});

test('lê respostas RESP em pedaços, inclusive mensagens de pub/sub', () => {
  const r = new RespReader();
  const payload = '{"type":"alert.created","payload":{"t":"ação"}}';
  const raw = Buffer.from(`+OK\r\n*3\r\n$9\r\nsubscribe\r\n$5\r\ncanal\r\n:1\r\n*3\r\n$7\r\nmessage\r\n$5\r\ncanal\r\n$${Buffer.byteLength(payload)}\r\n${payload}\r\n-ERR x\r\n`);
  const out = [];
  for (let i = 0; i < raw.length; i += 7) {
    r.push(raw.subarray(i, i + 7));
    for (let m = r.next(); m !== undefined; m = r.next()) out.push(m);
  }
  assert.deepEqual(out, ['OK', ['subscribe', 'canal', 1], ['message', 'canal', payload], { error: 'ERR x' }]);
});

test('quadros SSE iguais aos do EventStream PHP', () => {
  assert.equal(frame('{"type":"alert.read","payload":{}}'), 'event: alert.read\ndata: {"type":"alert.read","payload":{}}\n\n');
  assert.equal(frame('{"payload":1}'), 'event: message\ndata: {"payload":1}\n\n');
  assert.equal(frame('texto'), 'data: texto\n\n');
  assert.equal(frame('[1,2]'), 'data: [1,2]\n\n');
  assert.equal(preamble(new Date('2026-11-10T01:02:03.456Z')), 'retry: 5000\nevent: ready\ndata: {"at":"2026-11-10T01:02:03.456Z"}\n\n');
});

test('retry do SSE a partir do Retry-After do 503', () => {
  assert.equal(retryAfterMs('10'), 10000);
  assert.equal(retryAfterMs('2.5'), 2500);
  assert.equal(retryAfterMs(null), 10000);
  assert.equal(retryAfterMs(''), 10000);
  assert.equal(retryAfterMs('Wed, 21 Oct 2015 07:28:00 GMT'), 10000);
  assert.equal(retryAfterMs('0'), 10000);
  assert.equal(retryFrame(10000), 'retry: 10000\n\n');
});

// ---------------------------------------------------------------- relay de ponta a ponta (PHP e Redis falsos)


const IDENTITY = { userId: 'u1', tenantId: 't1', sessionId: 's1', channel: 'events:t1:u1' };

/** PHP falso: `authorize` e `check` respondem o que o teste mandar; o padrão é liberar. */
async function fakePhp() {
  const state = { authorize: { status: 200, body: IDENTITY }, check: { status: 200, body: { ok: true } }, checks: 0, authorizations: 0, hold: null };
  const server = http.createServer((req, res) => {
    const authorizing = req.url.startsWith('/api/v1/events/authorize');
    const answer = authorizing ? (state.authorizations++, state.authorize) : (state.checks++, state.check);
    const headers = { 'content-type': 'application/json' };
    if (answer.status === 503) headers['retry-after'] = '10';
    req.resume();
    const reply = () => { res.writeHead(answer.status, headers); res.end(JSON.stringify(answer.body)); };
    if (authorizing && state.hold) state.hold.then(reply);
    else reply();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { state, port: server.address().port, close: () => server.close() };
}

/** Redis falso: confirma SUBSCRIBE e publica mensagens no canal assinado. */
async function fakeRedis() {
  const sockets = new Set();
  const subscribed = [];
  const server = net.createServer((socket) => {
    sockets.add(socket);
    const reader = new RespReader();
    socket.on('data', (chunk) => {
      reader.push(chunk);
      for (let cmd = reader.next(); cmd !== undefined; cmd = reader.next()) {
        if (Array.isArray(cmd) && cmd[0] === 'SUBSCRIBE') for (const ch of cmd.slice(1)) { subscribed.push(ch); socket.write(`*3\r\n$9\r\nsubscribe\r\n$${Buffer.byteLength(ch)}\r\n${ch}\r\n:1\r\n`); }
      }
    });
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const publish = (channel, message) => { for (const s of sockets) s.write(encodeCommand(['message', channel, message])); };
  return { subscribed, publish, port: server.address().port, close: () => { for (const s of sockets) s.destroy(); server.close(); } };
}

/** Porta livre agora: sorteada, às vezes caía numa em uso, e o relay não subia. */
async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function startRelay(env = {}) {
  const php = await fakePhp();
  const redis = await fakeRedis();
  const port = await freePort();
  const child = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
    env: { ...process.env, PORT: String(port), APP_INTERNAL_URL: `http://127.0.0.1:${php.port}`, REALTIME_TOKEN: 't', REDIS_HOST: '127.0.0.1', REDIS_PORT: String(redis.port), REDIS_PREFIX: 'p:', HEARTBEAT_MS: '200', CHECK_TTL_MS: '0', ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  const stop = () => { child.kill('SIGTERM'); php.close(); redis.close(); };
  const deadline = Date.now() + 20_000;
  while (!out.includes('redis conectado') || !out.includes('ouvindo')) {
    // Sem fechar os servidores falsos, a falha deixaria o processo dos testes aberto para sempre.
    if (Date.now() > deadline) { stop(); throw new Error(`relay não subiu: ${out}`); }
    await new Promise((r) => setTimeout(r, 20));
  }
  return { php, redis, port, child, stop };
}

/** Abre o stream e junta o corpo; `until` encerra a leitura antes do fim. */
function openStream(port, { until, timeoutMs = 3000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/v1/events/stream', headers: { cookie: 'orvya_sid=x' } }, (res) => {
      let body = '';
      const done = (ended) => { clearTimeout(timer); resolve({ status: res.statusCode, type: res.headers['content-type'], body, ended }); };
      const timer = setTimeout(() => { req.destroy(); done(false); }, timeoutMs);
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (until?.(body)) { req.destroy(); done(false); } });
      res.on('end', () => done(true));
    });
    req.on('error', (err) => (err.code === 'ECONNRESET' ? null : reject(err)));
  });
}

const waitFor = async (fn, ms = 3000) => {
  const deadline = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > deadline) throw new Error('condição não atingida');
    await new Promise((r) => setTimeout(r, 20));
  }
};

test('manutenção durante o stream: o 503 da checagem encerra com retry, sem entregar o evento, e o relay segue de pé', async () => {
  const relay = await startRelay({ HEARTBEAT_MS: '60000' });
  try {
    const pending = openStream(relay.port);
    await waitFor(() => relay.redis.subscribed.includes('p:events:t1:u1'));
    relay.php.state.check = { status: 503, body: { error: { code: 'DATABASE_MAINTENANCE', message: 'O banco de dados está em manutenção.' } } };
    relay.redis.publish('p:events:t1:u1', '{"type":"alert.created","payload":{"title":"durante"}}');
    const during = await pending;
    assert.equal(during.ended, true, 'o stream é encerrado');
    assert.match(during.body, /^retry: 5000\nevent: ready\n/);
    assert.doesNotMatch(during.body, /alert\.created/);
    assert.match(during.body, /\nretry: 10000\n\n$/, 'instrução de reconexão no Retry-After da manutenção');

    // Depois da manutenção a reconexão volta a funcionar e os eventos chegam.
    relay.php.state.check = { status: 200, body: { ok: true } };
    const after = openStream(relay.port, { until: (b) => b.includes('alert.created') });
    await waitFor(() => relay.redis.subscribed.filter((c) => c === 'p:events:t1:u1').length >= 2);
    relay.redis.publish('p:events:t1:u1', '{"type":"alert.created","payload":{"title":"depois"}}');
    const back = await after;
    assert.match(back.body, /event: alert\.created\ndata: .*"depois"/);
  } finally {
    relay.stop();
  }
});

test('manutenção no heartbeat: o 503 encerra o stream com retry', async () => {
  const relay = await startRelay({ HEARTBEAT_MS: '150' });
  try {
    relay.php.state.check = { status: 503, body: { error: { code: 'DATABASE_MAINTENANCE', message: 'x' } } };
    const r = await openStream(relay.port);
    assert.equal(r.ended, true);
    assert.doesNotMatch(r.body, /heartbeat/);
    assert.match(r.body, /\nretry: 10000\n\n$/);
  } finally {
    relay.stop();
  }
});

test('abertura durante a manutenção: 200 com retry em vez do 503, que faria o EventSource desistir', async () => {
  const relay = await startRelay();
  try {
    relay.php.state.authorize = { status: 503, body: { error: { code: 'DATABASE_MAINTENANCE', message: 'x' } } };
    const r = await openStream(relay.port);
    assert.equal(r.status, 200);
    assert.match(r.type, /^text\/event-stream/);
    assert.equal(r.body, 'retry: 10000\n\n');
    assert.equal(r.ended, true);

    relay.php.state.authorize = { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'x' } } };
    assert.equal((await openStream(relay.port)).status, 401, 'os demais erros do guard seguem repassados');
  } finally {
    relay.stop();
  }
});

test('PHP fora do ar na abertura: 200 com retry, para a aba voltar sozinha', async () => {
  const relay = await startRelay();
  try {
    relay.php.state.authorize = { status: 502, body: '' };
    const refused = await openStream(relay.port);
    relay.php.close();
    const down = await openStream(relay.port);
    for (const r of [refused, down]) {
      assert.equal(r.status, 200);
      assert.match(r.type, /^text\/event-stream/);
      const ms = Number(/^retry: (\d+)\n\n$/.exec(r.body)?.[1]);
      assert.ok(ms >= 10000 && ms <= 20000, r.body);
    }
  } finally {
    relay.stop();
  }
});

test('sessão revogada continua encerrando sem retry', async () => {
  const relay = await startRelay({ HEARTBEAT_MS: '150' });
  try {
    relay.php.state.check = { status: 200, body: { ok: false } };
    const r = await openStream(relay.port);
    assert.equal(r.ended, true);
    assert.equal(r.body.match(/retry:/g).length, 1, 'só o retry da abertura');
  } finally {
    relay.stop();
  }
});

test('relay cheio: 200 com retry de 10 a 20 s, como o pool PHP, em vez do 503', async () => {
  const relay = await startRelay({ MAX_STREAMS: '1' });
  try {
    const first = openStream(relay.port, { until: (b) => b.includes('event: ready') && b.includes('heartbeat') });
    await waitFor(() => relay.redis.subscribed.length >= 1);
    const busy = await openStream(relay.port);
    assert.equal(busy.status, 200);
    assert.match(busy.type, /^text\/event-stream/);
    const ms = Number(/^retry: (\d+)\n\n$/.exec(busy.body)?.[1]);
    assert.ok(ms >= 10000 && ms <= 20000, busy.body);
    await first;
  } finally {
    relay.stop();
  }
});

test('conexão fechada durante a autorização não fica presa nem conta no limite', async () => {
  const relay = await startRelay({ MAX_STREAMS: '1', HEARTBEAT_MS: '60000' });
  try {
    let release;
    relay.php.state.hold = new Promise((resolve) => { release = resolve; });
    const req = http.get({ host: '127.0.0.1', port: relay.port, path: '/api/v1/events/stream' });
    req.on('error', () => {});
    await waitFor(() => relay.php.state.authorizations === 1);
    req.destroy();
    await new Promise((r) => setTimeout(r, 100));
    release();
    relay.php.state.hold = null;
    await new Promise((r) => setTimeout(r, 200));
    const health = await (await fetch(`http://127.0.0.1:${relay.port}/healthz`)).json();
    assert.deepEqual(health, { ok: true, streams: 0, channels: 0 });
    const next = await openStream(relay.port, { until: (b) => b.includes('event: ready') });
    assert.match(next.body, /event: ready/, 'a vaga continua livre');
  } finally {
    relay.stop();
  }
});

test('com o cache de checagem ligado, o evento logo depois de uma checagem boa ainda é conferido', async () => {
  const relay = await startRelay({ HEARTBEAT_MS: '60000', CHECK_TTL_MS: '5000' });
  try {
    const pending = openStream(relay.port);
    await waitFor(() => relay.redis.subscribed.includes('p:events:t1:u1'));
    relay.redis.publish('p:events:t1:u1', '{"type":"alert.created","payload":{"title":"antes"}}');
    await waitFor(() => relay.php.state.checks >= 1);
    await new Promise((r) => setTimeout(r, 100));
    relay.php.state.check = { status: 503, body: { error: { code: 'DATABASE_MAINTENANCE', message: 'x' } } };
    relay.redis.publish('p:events:t1:u1', '{"type":"alert.created","payload":{"title":"durante"}}');
    const r = await pending;
    assert.match(r.body, /"antes"/);
    assert.doesNotMatch(r.body, /"durante"/, 'o evento durante a manutenção não sai pela checagem guardada');
    assert.match(r.body, /\nretry: 10000\n\n$/);
  } finally {
    relay.stop();
  }
});

test('o 503 não fica guardado: terminada a manutenção, o stream novo da mesma sessão recebe os eventos', async () => {
  const relay = await startRelay({ HEARTBEAT_MS: '100', CHECK_TTL_MS: '5000' });
  try {
    relay.php.state.check = { status: 503, body: { error: { code: 'DATABASE_MAINTENANCE', message: 'x' } } };
    const during = await openStream(relay.port);
    assert.match(during.body, /\nretry: 10000\n\n$/);
    relay.php.state.check = { status: 200, body: { ok: true } };
    const after = await openStream(relay.port, { until: (b) => b.includes('heartbeat'), timeoutMs: 2000 });
    assert.equal(after.ended, false, 'o stream novo segue aberto');
    assert.match(after.body, /: heartbeat \d+/);
  } finally {
    relay.stop();
  }
});
