import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { Cdp } from './courtBrowserCdp';
import { PAGE_FETCH } from './courtBrowserPage';

/**
 * Container `court-browser`: navegador de verdade (Chromium sem modificações, com tela virtual Xvfb)
 * para os tribunais cujo firewall não aceita o cliente HTTP do Node. O Akamai do PJe do TRF3 derruba
 * o pedido depois do TLS pela assinatura do cliente (cookie não adianta: o Node cai de novo) e o F5
 * do eproc do TRF6 entrega um desafio em JavaScript. Aqui o tráfego sai pela pilha de rede do
 * próprio Chromium e o desafio roda como no navegador de qualquer pessoa.
 *
 * Não há disfarce: sem plugin stealth, sem alterar `navigator`, sem trocar IP e sem resolver
 * CAPTCHA (um desafio que o navegador não vence continua sendo recusa do tribunal). Só atende a
 * consulta pública já usada pelos conectores, em hosts `*.jus.br` por HTTPS, e fica numa rede só
 * com o app e o worker (sem banco nem segredos, sem o `.env`).
 *
 * Uma sessão por consulta, num contexto anônimo do navegador (cookies próprios, descartados ao
 * fechar). O primeiro pedido de cada origem abre a página (o navegador vence o desafio e recebe os
 * cookies) e os pedidos seguem por `fetch` dentro da própria página, com a rede e os cookies do
 * Chromium.
 *
 * - `GET /health` → `{ ok, browser }` (healthcheck);
 * - `POST /fetch` `{ session, url, method?, headers?, body?, referer?, timeoutMs? }` →
 *   `{ status, url, redirected, headers, body }` (corpo em base64, já decodificado); 503 com todas as
 *   vagas ocupadas, 504 no tempo esgotado, 502 em falha do navegador, 400 no pedido inválido;
 * - `DELETE /session/<id>` fecha a sessão (também expira sozinha, ver `IDLE_MS`).
 */

const PORT = 3200;
const DEBUG_PORT = 9222;
const DISPLAY = ':99';
const MAX_SESSIONS = Math.max(1, Number(process.env.COURT_BROWSER_SESSIONS) || 2);
const IDLE_MS = 2 * 60_000;
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 120_000;
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
/** Cabeçalhos que o navegador define (ou proíbe) no `fetch`; o resto passa. */
const DROPPED_HEADERS =
  /^(?:cookie|host|user-agent|referer|origin|accept-language|accept-encoding|content-length|connection|keep-alive|upgrade|te|trailer|transfer-encoding|dnt|via|expect|date|(?:sec|proxy)-.*)$/i;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let xvfb: ChildProcess | null = null;
let chromium: ChildProcess | null = null;
let cdp: Cdp | null = null;
let starting: Promise<Cdp> | null = null;

function stopBrowser(): void {
  cdp?.close();
  cdp = null;
  starting = null;
  for (const session of sessions.values()) session.dead = true;
  sessions.clear();
  chromium?.kill('SIGKILL');
  chromium = null;
}

async function launchBrowser(): Promise<Cdp> {
  if (!xvfb || xvfb.exitCode !== null) {
    // Sem root, o Xvfb não cria o diretório dos sockets X11 (o /tmp é um tmpfs).
    mkdirSync('/tmp/.X11-unix', { recursive: true, mode: 0o1777 });
    xvfb = spawn('Xvfb', [DISPLAY, '-screen', '0', '1366x900x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
    xvfb.on('exit', () => {
      xvfb = null;
    });
    await sleep(800);
  }
  chromium = spawn(
    process.env.CHROMIUM_PATH || 'chromium',
    [
      '--no-sandbox', // o container não tem namespaces de usuário; a contenção é a do container (sem capacidades, rede própria)
      `--remote-debugging-port=${DEBUG_PORT}`,
      '--user-data-dir=/tmp/chromium-profile',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-background-networking',
      '--lang=pt-BR',
      '--window-size=1366,900',
      'about:blank',
    ],
    {
      stdio: 'ignore',
      env: {
        ...process.env,
        DISPLAY,
        XDG_CONFIG_HOME: '/tmp/orvya-browser/config',
        XDG_CACHE_HOME: '/tmp/orvya-browser/cache',
      },
    },
  );
  const child = chromium;
  child.on('exit', () => {
    if (chromium === child) stopBrowser();
  });
  for (let attempt = 0; attempt < 40; attempt++) {
    await sleep(500);
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
      const { webSocketDebuggerUrl } = (await response.json()) as { webSocketDebuggerUrl?: string };
      if (webSocketDebuggerUrl) {
        const client = await Cdp.connect(webSocketDebuggerUrl, () => {
          if (cdp === client) stopBrowser();
        });
        cdp = client;
        return client;
      }
    } catch {
      // Ainda subindo.
    }
  }
  stopBrowser();
  throw new HttpError(502, 'O navegador não iniciou.');
}

function ensureBrowser(): Promise<Cdp> {
  if (cdp) return Promise.resolve(cdp);
  starting ??= launchBrowser().finally(() => {
    starting = null;
  });
  return starting;
}

type Session = {
  id: string;
  contextId: string;
  targetId: string;
  cdpSession: string;
  /** Origem da página aberta (o `fetch` interno só atende a mesma origem). */
  origin: string | null;
  lastUsed: number;
  /** Pedidos da mesma sessão andam um por vez. */
  chain: Promise<unknown>;
  active: number;
  dead: boolean;
};

const sessions = new Map<string, Session>();
const openingSessions = new Map<string, Promise<Session>>();
let opening = 0;

async function openSession(id: string): Promise<Session> {
  if (sessions.size + opening >= MAX_SESSIONS) throw new HttpError(503, 'Navegador ocupado.');
  opening++;
  try {
    const client = await ensureBrowser();
    const { browserContextId } = await client.send<{ browserContextId: string }>(
      'Target.createBrowserContext',
      {},
      undefined,
      10_000,
    );
    try {
      const { targetId } = await client.send<{ targetId: string }>(
        'Target.createTarget',
        { url: 'about:blank', browserContextId },
        undefined,
        10_000,
      );
      const { sessionId } = await client.send<{ sessionId: string }>(
        'Target.attachToTarget',
        { targetId, flatten: true },
        undefined,
        10_000,
      );
      await client.send('Page.enable', {}, sessionId, 10_000);
      const session: Session = {
        id,
        contextId: browserContextId,
        targetId,
        cdpSession: sessionId,
        origin: null,
        lastUsed: Date.now(),
        chain: Promise.resolve(),
        active: 0,
        dead: false,
      };
      sessions.set(id, session);
      return session;
    } catch (error) {
      await client
        .send('Target.disposeBrowserContext', { browserContextId }, undefined, 5_000)
        .catch(() => undefined);
      throw error;
    }
  } finally {
    opening--;
  }
}

async function closeSession(id: string): Promise<void> {
  await openingSessions.get(id)?.catch(() => undefined);
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  session.dead = true;
  await cdp
    ?.send('Target.disposeBrowserContext', { browserContextId: session.contextId }, undefined, 5_000)
    .catch(() => undefined);
}

setInterval(() => {
  const limit = Date.now() - IDLE_MS;
  for (const session of sessions.values())
    if (session.active === 0 && session.lastUsed < limit) void closeSession(session.id);
}, 15_000).unref();

async function evaluate<T>(session: Session, expression: string, awaitPromise = false): Promise<T> {
  const client = await ensureBrowser();
  const result = await client.send<{
    result?: { value?: T };
    exceptionDetails?: { text?: string; exception?: { description?: string } };
  }>('Runtime.evaluate', { expression, awaitPromise, returnByValue: true }, session.cdpSession);
  if (result.exceptionDetails)
    throw new HttpError(
      502,
      result.exceptionDetails.exception?.description?.split('\n')[0] ??
        result.exceptionDetails.text ??
        'Erro na página.',
    );
  return result.result?.value as T;
}

/**
 * Página de desafio do F5 (`/TSPD/`, sem formulário) ainda por vencer: roda sozinha em JavaScript e o
 * servidor só espera a página terminar. Testado em 16/10/2026: o desafio do Cloudflare (TJPB), o do
 * AWS WAF (TRT3 e TRT19) e o Anubis (TRT23) não terminam neste navegador (85 s), então não há espera
 * para eles: a página de desafio volta ao conector, que a trata como `BLOCKED`. Nada é clicado nem
 * resolvido.
 */
const CHALLENGE_PENDING = `(() => {
  const h = document.documentElement ? document.documentElement.outerHTML : '';
  return /\\/TSPD\\//.test(h) && (/bobcmn/.test(h) || !/<form\\b/i.test(h));
})()`;

/**
 * Abre a página no navegador e espera o carregamento e o desafio do firewall (Akamai e F5 rodam
 * o JavaScript e gravam os cookies); depois disso os pedidos saem por `fetch` na mesma origem.
 * Devolve o endereço onde a página parou: o portal pode levar a outra origem (redirecionamento ou
 * script, como a SPA nova do PJe do TJRN e do TRF3 em 19/10/2026).
 */
async function warmUp(session: Session, url: URL, deadline: number): Promise<URL> {
  const client = await ensureBrowser();
  const navigation = await client.send<{ errorText?: string }>(
    'Page.navigate',
    { url: url.toString() },
    session.cdpSession,
  );
  if (navigation.errorText)
    throw new HttpError(502, `O navegador não abriu a página (${navigation.errorText}).`);
  session.origin = url.origin;
  let loaded = false;
  while (Date.now() < deadline) {
    await sleep(500);
    if (!loaded)
      loaded = (await evaluate<string>(session, 'document.readyState').catch(() => 'loading')) === 'complete';
    if (loaded && !(await evaluate<boolean>(session, CHALLENGE_PENDING).catch(() => true))) {
      // Deixa o JavaScript do firewall terminar de gravar os cookies.
      await sleep(1_000);
      const landed = new URL(await evaluate<string>(session, 'location.href').catch(() => url.toString()));
      session.origin = landed.origin;
      return landed;
    }
  }
  throw new HttpError(403, 'O desafio do firewall não terminou.');
}

type FetchRequest = {
  session: string;
  url: URL;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body: string | null;
  referer: string | null;
  timeoutMs: number;
};

async function run(request: FetchRequest): Promise<unknown> {
  const deadline = Date.now() + request.timeoutMs;
  let session = sessions.get(request.session);
  if (session?.dead) session = undefined;
  if (!session) {
    let pending = openingSessions.get(request.session);
    if (!pending) {
      pending = openSession(request.session).finally(() => openingSessions.delete(request.session));
      openingSessions.set(request.session, pending);
    }
    session = await pending;
  }
  const active = session;
  if (active.active >= 8) throw new HttpError(503, 'Fila da sessão do navegador ocupada.');
  active.active++;
  const job = active.chain.then(async () => {
    if (active.dead) throw new HttpError(502, 'A sessão do navegador foi encerrada.');
    active.lastUsed = Date.now();
    // Origem nova (ou primeiro pedido): abre a página para vencer o desafio e receber os cookies.
    if (active.origin !== request.url.origin) {
      const landed = await warmUp(
        active,
        request.method === 'GET' ? request.url : new URL('/', request.url),
        deadline,
      );
      // A página foi parar noutra origem: o `fetch` daqui ao endereço pedido seria entre origens e o
      // CORS o recusaria ("Failed to fetch", lido como falha de conexão). Volta o destino como
      // redirecionamento seguido, e `CourtSession` aplica a regra dele (outro endereço, PDPJ).
      if (landed.protocol === 'https:' && landed.origin !== request.url.origin)
        return {
          status: 200,
          url: landed.toString(),
          redirected: true,
          headers: [['content-type', 'text/html']],
          body: '',
        };
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new HttpError(504, 'Tempo esgotado.');
    const referer =
      request.referer && new URL(request.referer).origin === request.url.origin ? request.referer : null;
    const call = `${PAGE_FETCH}(${JSON.stringify({ ...request, url: request.url.toString(), referer, timeoutMs: remaining, maxBytes: MAX_BODY_BYTES })})`;
    const result = await evaluate<{ body: string }>(active, call, true);
    if (Buffer.byteLength(result.body) > (MAX_BODY_BYTES * 4) / 3 + 8)
      throw new HttpError(502, 'A resposta do tribunal é grande demais.');
    active.lastUsed = Date.now();
    return result;
  });
  active.chain = job.catch(() => undefined);
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      job,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => {
            // Fecha o contexto para cancelar também o fetch/CDP que perdeu o consumidor.
            void closeSession(active.id);
            reject(new HttpError(504, 'Tempo esgotado.'));
          },
          Math.max(1, deadline - Date.now()),
        );
      }),
    ]);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    // `fetch` rejeitado na página (rede, TLS, recusa do firewall) ou navegador caído.
    throw new HttpError(502, error instanceof Error ? error.message : 'Falha no navegador.');
  } finally {
    clearTimeout(timer);
    active.active--;
    active.lastUsed = Date.now();
  }
}

function parseRequest(raw: unknown): FetchRequest {
  if (!raw || typeof raw !== 'object') throw new HttpError(400, 'Pedido inválido.');
  const input = raw as Record<string, unknown>;
  const session =
    typeof input.session === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(input.session) ? input.session : null;
  let url: URL;
  try {
    url = new URL(String(input.url));
  } catch {
    throw new HttpError(400, 'Endereço inválido.');
  }
  if (!session) throw new HttpError(400, 'Sessão inválida.');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !/^[a-z0-9.-]+\.jus\.br$/i.test(url.hostname)
  )
    throw new HttpError(400, 'Só há consulta a endereços https://*.jus.br.');
  const method =
    input.method === 'POST' ? 'POST' : input.method === undefined || input.method === 'GET' ? 'GET' : null;
  if (!method) throw new HttpError(400, 'Método inválido.');
  const headers: Record<string, string> = {};
  if (input.headers && typeof input.headers === 'object')
    for (const [name, value] of Object.entries(input.headers as Record<string, unknown>))
      if (typeof value === 'string' && /^[A-Za-z0-9-]+$/.test(name) && !DROPPED_HEADERS.test(name))
        headers[name] = value;
  const body = typeof input.body === 'string' ? input.body : null;
  if (method === 'GET' && body !== null) throw new HttpError(400, 'GET não leva corpo.');
  const referer = typeof input.referer === 'string' ? input.referer : null;
  if (referer) {
    try {
      new URL(referer);
    } catch {
      throw new HttpError(400, 'Referência inválida.');
    }
  }
  const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(5_000, Number(input.timeoutMs) || DEFAULT_TIMEOUT_MS));
  return { session, url, method, headers, body, referer, timeoutMs };
}

function readJson(request: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_REQUEST_BYTES) {
        reject(new HttpError(413, 'Pedido grande demais.'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'JSON inválido.'));
      }
    });
    request.on('error', reject);
    request.on('aborted', () => reject(new HttpError(400, 'Pedido interrompido.')));
  });
}

function sendJson(response: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  response.end(text);
}

const server = http.createServer((request, response) => {
  void (async () => {
    try {
      const url = new URL(request.url ?? '/', 'http://court-browser');
      if (request.method === 'GET' && url.pathname === '/health')
        return sendJson(response, 200, {
          ok: true,
          browser: cdp !== null,
          sessions: sessions.size,
          commands: cdp?.pendingCount ?? 0,
          rssMb: Math.round(process.memoryUsage().rss / 1_048_576),
        });
      if (request.method === 'POST' && url.pathname === '/fetch') {
        const query = parseRequest(await readJson(request));
        const disconnected = () => {
          if (!response.writableEnded) void closeSession(query.session);
        };
        response.once('close', disconnected);
        try {
          return sendJson(response, 200, await run(query));
        } finally {
          response.removeListener('close', disconnected);
        }
      }
      const close =
        request.method === 'DELETE' ? /^\/session\/([A-Za-z0-9-]{8,64})$/.exec(url.pathname) : null;
      if (close) {
        await closeSession(close[1]);
        return sendJson(response, 200, { ok: true });
      }
      sendJson(response, 404, { error: 'Não encontrado.' });
    } catch (error) {
      const known = error instanceof HttpError ? error : null;
      if (!known) console.error('[court-browser]', error instanceof Error ? error.message : error);
      sendJson(response, known?.status ?? 500, { error: known?.message ?? 'Erro interno.' });
    }
  })();
});

server.requestTimeout = MAX_TIMEOUT_MS + 30_000;
server.listen(PORT, process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1', () =>
  console.log(`[court-browser] ouvindo na porta ${PORT} (até ${MAX_SESSIONS} sessões)`),
);

function shutdown(): void {
  server.close();
  stopBrowser();
  xvfb?.kill('SIGKILL');
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
