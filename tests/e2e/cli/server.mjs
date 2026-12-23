import { spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * O que está em volta da CLI nos testes de navegador: o build do app, com a política de conteúdo de verdade da página
 * (infra/nginx/default.conf), as poucas respostas da API que a tela usa e a conexão do terminal levada ao serviço (cli.py).
 */
const root = fileURLToPath(new URL('../../../', import.meta.url));
const dist = join(root, 'frontend/apps/web/dist');
const KEY = 'chave-da-cli-nos-testes-de-navegador';
const PATH = '/superadmin/cli/servidor';
const page = readFileSync(join(root, 'infra/nginx/default.conf'), 'utf8')
  .split('location = /superadmin/cli {')[1]
  .split(/\n {2}\}/)[0];
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json' };
const ME = {
  sessionKind: 'APP',
  user: {
    id: 'pessoa7', name: 'Ana Prado', nickname: null, email: 'ana@exemplo.test', platformRole: 'SUPER_ADMIN',
    platformAreas: ['CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS'], isPrimarySuperAdmin: true, cliAccess: true, hasPhoto: false,
  },
  tenant: null, membership: null, memberships: [], impersonation: null, plan: null, features: {}, supportChat: null, preferences: null,
};
const sign = (kind, text) => createHmac('sha256', KEY).update(`${kind}.${text}`).digest('hex');
function ticket() {
  const data = { user: 'pessoa7', session: 'sessao', id: randomBytes(16).toString('hex'), until: Date.now() / 1000 + 60 };
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `ticket.${payload}.${sign('ticket', payload)}`;
}

export async function startCli() {
  let folder = '';
  const api = {
    'GET /api/v1/auth/csrf': () => ({}),
    'GET /api/v1/auth/me': () => ME,
    'GET /api/v1/superadmin/cli': () => ({ state: 'ready', path: PATH, version: 1 }),
    'POST /api/v1/superadmin/cli/ticket': () => ({ ticket: ticket() }),
    'POST /api/v1/superadmin/cli/event': () => ({ ok: true }),
  };
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://x');
    if (pathname === PATH) {
      const onward = http.request({ socketPath: `${folder}/gateway.sock`, path: request.url, method: request.method, headers: request.headers }, (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
        answer.pipe(response);
      });
      onward.on('error', () => response.destroy());
      return void request.pipe(onward);
    }
    if (pathname.startsWith('/api/')) {
      request.resume();
      const answer = api[`${request.method} ${pathname}`];
      response.writeHead(answer ? 200 : 404, { 'content-type': 'application/json', 'set-cookie': 'orvya_csrf=teste; Path=/' });
      return void response.end(JSON.stringify(answer ? answer() : { error: { code: 'NOT_FOUND', message: 'Não encontrado.' } }));
    }
    const file = join(dist, normalize(pathname));
    if (extname(pathname) && file.startsWith(dist) && existsSync(file)) {
      response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
      return void response.end(readFileSync(file));
    }
    const headers = { 'content-type': 'text/html; charset=utf-8' };
    if (pathname === '/superadmin/cli')
      for (const [, name, value] of page.matchAll(/add_header (\S+) "([^"]*)" always;/g)) headers[name] = value.replaceAll('$host', request.headers.host ?? '');
    response.writeHead(200, headers);
    response.end(readFileSync(join(dist, 'index.html')));
  });
  server.on('upgrade', (request, socket, head) => {
    const onward = net.connect({ path: `${folder}/gateway.sock` });
    const lines = [];
    for (let i = 0; i < request.rawHeaders.length; i += 2) lines.push(`${request.rawHeaders[i]}: ${request.rawHeaders[i + 1]}`);
    onward.write(`GET ${request.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
    onward.write(head);
    onward.pipe(socket).pipe(onward);
    onward.on('error', () => socket.destroy());
    socket.on('error', () => onward.destroy());
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const origin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  const service = spawn('python3', [join(root, 'tests/e2e/cli/cli.py'), origin, origin, KEY], { stdio: ['ignore', 'pipe', 'inherit'] });
  folder = await new Promise((resolve, reject) => {
    service.stdout.once('data', (data) => resolve(String(data).trim()));
    service.once('exit', (code) => reject(new Error(`cli.py terminou com ${code}`)));
  });
  return {
    origin,
    stop() {
      server.closeAllConnections();
      server.close();
      service.kill();
    },
  };
}
