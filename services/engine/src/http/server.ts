import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { HttpError, toErrorResponse } from './errors';
import { Binary, STREAMED, type Dispatch } from './types';

const MAX_BODY_BYTES = 64 * 1024 * 1024;

// Importações dinâmicas: cada grupo só carrega suas bibliotecas na primeira chamada.
const groups: [string, () => Promise<{ dispatch: Dispatch }>][] = [
  ['/v1/reports/', () => import('../routes/reports')],
  ['/v1/calculations/', () => import('../routes/calculations')],
  ['/v1/documents/', () => import('../routes/documents')],
  ['/v1/signatures/', () => import('../routes/signatures')],
  ['/v1/pdf/', () => import('../routes/pdf')],
  ['/v1/images/', () => import('../routes/images')],
  ['/v1/court/', () => import('../routes/court')],
  ['/v1/terminal/', () => import('../routes/terminal')],
];

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

function authorized(req: IncomingMessage): boolean {
  const expected = process.env.ENGINE_TOKEN;
  if (!expected) return false;
  const received = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1];
  return !!received && timingSafeEqual(digest(received), digest(expected));
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) {
      reject(new HttpError(413, 'PAYLOAD_TOO_LARGE', 'O corpo da requisição excede 64 MB.'));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, 'PAYLOAD_TOO_LARGE', 'O corpo da requisição excede 64 MB.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', reject);
    req.on('end', () => {
      if (!size) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks, size).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'INVALID_JSON', 'O corpo da requisição não é um JSON válido.'));
      }
    });
  });
}

function sendJson(res: ServerResponse, status: number, value: unknown) {
  const text = JSON.stringify(value ?? null);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text) });
  res.end(text);
}

function sendError(res: ServerResponse, error: unknown) {
  const { status, error: body } = toErrorResponse(error);
  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (status === 503) res.setHeader('Retry-After', '5');
  sendJson(res, status, { error: body });
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const path = (req.url ?? '/').split('?')[0];
  if (path === '/health') {
    if (req.method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
    return sendJson(res, 200, { status: 'ok', service: 'engine', uptimeSeconds: Math.round(process.uptime()) });
  }
  if (!authorized(req)) throw new HttpError(401, 'UNAUTHENTICATED', 'Credencial do serviço ausente ou inválida.');
  const group = path.startsWith('/v1/') ? groups.find(([prefix]) => path.startsWith(prefix)) : undefined;
  if (!group) throw new HttpError(404, 'NOT_FOUND', 'Rota não encontrada.');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
  }
  const body = await readBody(req);
  const client = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) client.abort();
  });
  const { dispatch } = await group[1]();
  const result = await dispatch({ path, body, signal: client.signal, res });
  if (result === STREAMED) return;
  if (result instanceof Binary) {
    res.writeHead(200, { 'Content-Type': result.contentType, 'Content-Length': result.data.length });
    res.end(result.data);
    return;
  }
  sendJson(res, 200, result);
}

export function startServer(port: number): Server {
  const server = createServer((req, res) => {
    handle(req, res).catch((error) => sendError(res, error));
  });
  // Terminal do Super Admin: `ws` e `ssh2` só carregam na primeira conexão.
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => undefined);
    import('../modules/terminal/terminal').then(({ upgrade }) => upgrade(req, socket, head), () => socket.destroy());
  });
  server.listen(port, '0.0.0.0', () => console.log(`engine: escutando na porta ${port}`));
  return server;
}
