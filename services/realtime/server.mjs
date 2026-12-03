// Relay de tempo real do Orvya (REV-001): atende `GET /api/v1/events/stream` sem um processo PHP por conexão, e o
// `GET /api/v1/widget/stream` dos visitantes do widget das caixas de website.
//
// Uma única conexão com o Redis assina os canais dos usuários conectados (contagem de referências) e repassa as
// mensagens às abas. As regras de sessão ficam no PHP: na abertura, `GET /api/v1/events/authorize` (com o cookie
// do navegador, pelo guard normal); no heartbeat de 25 s e antes de cada evento, `POST /api/v1/internal/realtime/check`
// (só o `canStream`, sem renovar a sessão). Falha de autorização encerra o stream, como no original.
// Durante a manutenção de banco o PHP responde 503 a essas rotas: o stream é encerrado com `retry` (nenhum evento é
// entregue) e a abertura responde 200 só com o `retry`, para o EventSource continuar tentando até a manutenção acabar.
// O protocolo é o do EventStream PHP: `retry: 5000`, `event: ready`, eventos `event: <tipo>` e `: heartbeat <ms>`.
import http from 'node:http';
import net from 'node:net';
import { encodeCommand, frame, preamble, RespReader, retryAfterMs, retryFrame } from './lib.mjs';

const PORT = Number(process.env.PORT ?? 3400);
const APP = (process.env.APP_INTERNAL_URL ?? 'http://nginx:8090').replace(/\/$/, '');
const TOKEN = process.env.REALTIME_TOKEN ?? '';
const REDIS_HOST = process.env.REDIS_HOST ?? 'redis';
const REDIS_PORT = Number(process.env.REDIS_PORT ?? 6379);
const REDIS_PASSWORD = process.env.REDIS_PASSWORD ?? '';
const PREFIX = process.env.REDIS_PREFIX ?? 'orvya_php:';
const HEARTBEAT_MS = Number(process.env.HEARTBEAT_MS ?? 25000);
const MAX_STREAMS = Number(process.env.MAX_STREAMS ?? 5000);
const AUTH_TIMEOUT_MS = 10000;

const log = (msg) => process.stdout.write(`${new Date().toISOString()} realtime ${msg}\n`);

// ---------------------------------------------------------------- Redis (só SUBSCRIBE/UNSUBSCRIBE)

const listeners = new Map(); // canal completo → Set<fn(message)>
let socket = null;
let ready = false;
let retryDelay = 500;

function send(args) {
  if (socket && ready) socket.write(encodeCommand(args));
}

function connectRedis() {
  const reader = new RespReader();
  const s = net.createConnection({ host: REDIS_HOST, port: REDIS_PORT });
  socket = s;
  ready = false;
  s.setKeepAlive(true, 30000);
  s.on('connect', () => {
    if (REDIS_PASSWORD) s.write(encodeCommand(['AUTH', REDIS_PASSWORD]));
    ready = true;
    retryDelay = 500;
    // Reassina tudo depois de uma queda: mensagens do intervalo se perdem, como no original (a tela relê na reconexão).
    if (listeners.size) s.write(encodeCommand(['SUBSCRIBE', ...listeners.keys()]));
    log(`redis conectado, ${listeners.size} canais`);
  });
  s.on('data', (chunk) => {
    reader.push(chunk);
    for (let msg = reader.next(); msg !== undefined; msg = reader.next()) {
      if (msg && msg.error) { log(`redis: ${msg.error}`); continue; }
      if (Array.isArray(msg) && msg[0] === 'message') {
        for (const fn of listeners.get(msg[1]) ?? []) fn(msg[2]);
      }
    }
  });
  s.on('error', (err) => log(`redis erro: ${err.message}`));
  s.on('close', () => {
    if (socket !== s) return;
    ready = false;
    setTimeout(connectRedis, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 10000);
  });
}

function subscribe(channel, fn) {
  const full = PREFIX + channel;
  let set = listeners.get(full);
  if (!set) {
    set = new Set();
    listeners.set(full, set);
    send(['SUBSCRIBE', full]);
  }
  set.add(fn);
  return () => {
    set.delete(fn);
    if (!set.size) {
      listeners.delete(full);
      send(['UNSUBSCRIBE', full]);
    }
  };
}

// ---------------------------------------------------------------- PHP (autorização)

const FORWARDED = ['cookie', 'user-agent', 'x-forwarded-for', 'x-real-ip', 'x-forwarded-proto', 'x-orvya-context', 'accept-language'];

async function authorize(req) {
  const headers = { accept: 'application/json', 'x-realtime-token': TOKEN };
  for (const name of FORWARDED) if (req.headers[name]) headers[name] = req.headers[name];
  return fetch(`${APP}/api/v1/events/authorize`, { headers, signal: AbortSignal.timeout(AUTH_TIMEOUT_MS) });
}

// Os heartbeats das várias abas da mesma sessão compartilham uma checagem boa por alguns segundos. Cada evento
// tem checagem própria (só aproveita uma que ainda esteja em andamento), como o stream PHP: um evento publicado
// logo depois do início da manutenção ou de uma revogação não sai por uma resposta guardada. Recusa e 503 não ficam
// guardados, para não encerrar o stream aberto logo depois que a manutenção termina.
const CHECK_TTL_MS = Number(process.env.CHECK_TTL_MS ?? 5000);
const checks = new Map(); // sessionId → { at, pending, promise }

function canStream(identity, { fresh = false } = {}) {
  const cached = checks.get(identity.sessionId);
  if (cached && (cached.pending || (!fresh && Date.now() - cached.at < CHECK_TTL_MS))) return cached.promise;
  const entry = { at: Date.now(), pending: true, promise: null };
  entry.promise = checkSession(identity).then((verdict) => {
    entry.pending = false;
    if (!verdict.ok && checks.get(identity.sessionId) === entry) checks.delete(identity.sessionId);
    return verdict;
  });
  checks.set(identity.sessionId, entry);
  if (checks.size > 10000) for (const [key, value] of checks) if (!value.pending && Date.now() - value.at >= CHECK_TTL_MS) checks.delete(key);
  return entry.promise;
}

/** `{ ok: true }`, `{ ok: false }` (encerra) ou `{ ok: false, retryMs }` (503 do PHP: encerra pedindo reconexão). */
async function checkSession(identity) {
  try {
    const res = await fetch(`${APP}/api/v1/internal/realtime/check`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'x-realtime-token': TOKEN },
      body: JSON.stringify({ sessionId: identity.sessionId, userId: identity.userId, tenantId: identity.tenantId }),
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
    });
    if (res.status === 503) {
      res.body?.cancel().catch(() => {});
      return { ok: false, retryMs: retryAfterMs(res.headers.get('retry-after')) };
    }
    return { ok: res.ok && (await res.json()).ok === true };
  } catch {
    return { ok: false }; // falha de consulta encerra sem enviar payload, como no original
  }
}

// ---------------------------------------------------------------- HTTP

let active = 0;

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no',
};

async function stream(req, res) {
  if (active >= MAX_STREAMS) {
    // Como o pool PHP cheio (SseCapacity): um 503 faria o EventSource desistir de vez; o `retry` espalha as reconexões.
    res.writeHead(200, SSE_HEADERS);
    res.end(retryFrame(10000 + Math.floor(Math.random() * 10001)));
    return;
  }
  let auth;
  try {
    auth = await authorize(req);
  } catch (err) {
    res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: { code: 'UPSTREAM_ERROR', message: 'Tempo real indisponível. Tente de novo em instantes.' } }));
    log(`autorização falhou: ${err.message}`);
    return;
  }
  if (auth.status === 503) {
    // Manutenção de banco: um 503 faria o EventSource desistir de vez; o 200 com `retry` o mantém tentando.
    const retryMs = retryAfterMs(auth.headers.get('retry-after'));
    await auth.arrayBuffer().catch(() => {});
    res.writeHead(200, SSE_HEADERS);
    res.end(retryFrame(retryMs));
    return;
  }
  if (!auth.ok) {
    // 401, 403, 404, 409 do guard: a mesma resposta que o stream PHP daria.
    const headers = { 'content-type': auth.headers.get('content-type') ?? 'application/json' };
    const requestId = auth.headers.get('x-request-id');
    if (requestId) headers['x-request-id'] = requestId;
    res.writeHead(auth.status, headers);
    res.end(Buffer.from(await auth.arrayBuffer()));
    return;
  }
  const identity = await auth.json();
  active++;
  res.writeHead(200, SSE_HEADERS);
  res.write(preamble());

  let closed = false;
  let queue = Promise.resolve(); // mantém a ordem: cada evento espera a checagem do anterior
  const close = (retryMs) => {
    if (closed) return;
    closed = true;
    active--;
    clearInterval(timer);
    unsubscribe();
    res.end(retryMs ? retryFrame(retryMs) : undefined);
  };
  const authorized = (then, fresh) => {
    queue = queue.then(async () => {
      if (closed) return;
      const verdict = await canStream(identity, { fresh });
      if (!verdict.ok) return close(verdict.retryMs);
      if (!closed) then();
    });
  };
  const unsubscribe = subscribe(identity.channel, (message) => authorized(() => res.write(frame(message)), true));
  const timer = setInterval(() => authorized(() => res.write(`: heartbeat ${Date.now()}\n\n`)), HEARTBEAT_MS);
  req.on('close', () => close());
  res.on('error', () => close());
}

// ---------------------------------------------------------------- widget das caixas de website

// `GET /api/v1/widget/stream?websiteToken=…&token=…`: o visitante do widget (sem sessão nem cookie). O PHP confere os
// dois tokens em `GET /api/v1/widget/stream/authorize` e devolve o canal do visitante; os eventos só avisam que algo
// mudou (o widget busca pela API). O heartbeat não consulta o PHP: o token não é revogado (a caixa desligada responde
// 503 na próxima consulta do widget). Falha: 503, e o widget consulta a cada poucos segundos.
async function widgetStream(req, res) {
  if (active >= MAX_STREAMS) {
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end('{}');
    return;
  }
  const query = new URL(req.url ?? '/', 'http://relay').searchParams;
  let auth;
  try {
    const params = new URLSearchParams({ websiteToken: query.get('websiteToken') ?? '', token: query.get('token') ?? '' });
    auth = await fetch(`${APP}/api/v1/widget/stream/authorize?${params}`, {
      headers: { accept: 'application/json', 'x-realtime-token': TOKEN, 'x-forwarded-for': req.headers['x-forwarded-for'] ?? '' },
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
    });
  } catch (err) {
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end('{}');
    log(`widget: autorização falhou: ${err.message}`);
    return;
  }
  if (!auth.ok) {
    await auth.arrayBuffer().catch(() => {});
    res.writeHead(auth.status === 503 ? 503 : 404, { 'content-type': 'application/json' });
    res.end('{}');
    return;
  }
  const { channel } = await auth.json();
  if (typeof channel !== 'string' || !channel.startsWith('widget:')) {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{}');
    return;
  }
  active++;
  res.writeHead(200, SSE_HEADERS);
  res.write(preamble());
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    active--;
    clearInterval(timer);
    unsubscribe();
    res.end();
  };
  const unsubscribe = subscribe(channel, (message) => { if (!closed) res.write(frame(message)); });
  const timer = setInterval(() => { if (!closed) res.write(`: heartbeat ${Date.now()}\n\n`); }, HEARTBEAT_MS);
  req.on('close', close);
  res.on('error', close);
}

const server = http.createServer((req, res) => {
  const path = (req.url ?? '').split('?')[0];
  if (req.method === 'GET' && path === '/healthz') {
    res.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: ready, streams: active, channels: listeners.size }));
    return;
  }
  if (req.method === 'GET' && path === '/api/v1/events/stream') {
    stream(req, res).catch((err) => { log(`stream: ${err.message}`); if (!res.headersSent) res.writeHead(500); res.end(); });
    return;
  }
  if (req.method === 'GET' && path === '/api/v1/widget/stream') {
    widgetStream(req, res).catch((err) => { log(`widget: ${err.message}`); if (!res.headersSent) res.writeHead(500); res.end(); });
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Registro não encontrado.' } }));
});
server.keepAliveTimeout = 65000;
server.requestTimeout = 0; // streams longos
server.headersTimeout = 30000;

if (!TOKEN) log('aviso: REALTIME_TOKEN vazio; o PHP recusará as autorizações');
connectRedis();
server.listen(PORT, () => log(`ouvindo na porta ${PORT}`));
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => { server.close(); socket?.destroy(); process.exit(0); });
}
