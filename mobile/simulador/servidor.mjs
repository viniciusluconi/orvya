// Servidor de mentira para o app no simulador (testes de tela e capturas): responde com o que foi gravado do ambiente
// local de demonstração, em que pessoas, processos e valores são fictícios. Não existe no app publicado.
//
//   node simulador/servidor.mjs            # http://localhost:8099
//
// As respostas vêm de simulador/dados.json, gravado por scripts/previa.mjs. As datas andam junto com o dia de hoje: o que
// era "hoje" na gravação continua sendo hoje.
import { readFile } from 'node:fs/promises';
import http from 'node:http';

const port = Number(process.env.PORT ?? 8099);
const file = new URL(process.env.DADOS ?? './dados.json', import.meta.url);
const { recordedOn, answers } = JSON.parse(await readFile(file, 'utf8'));

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const days = Math.round((Date.parse(today) - Date.parse(recordedOn)) / 86_400_000);

/** Soma dias a todas as datas de um texto, no formato da API (2026-12-22) e no dos textos (22/12/2026). */
export function shift(text, by) {
  if (!by) return text;
  const move = (iso) => {
    const date = new Date(`${iso}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + by);
    return date.toISOString().slice(0, 10);
  };
  return text
    .replace(/\b20[2-9]\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)/g, move)
    .replace(/\b(0[1-9]|[12]\d|3[01])\/(0[1-9]|1[0-2])\/(20[2-9]\d)\b/g, (_all, day, month, year) =>
      move(`${year}-${month}-${day}`).split('-').reverse().join('/'),
    );
}

const recorded = Object.entries(answers).map(([key, body]) => {
  const [method, address, sent = ''] = key.split(' ');
  const url = new URL(address, 'http://servidor');
  return { method, path: url.pathname, query: url.searchParams, sent, body };
});

/** Resposta gravada para o pedido: a do mesmo endereço, com mais parâmetros iguais. */
function find(method, url, sent) {
  let best = null;
  let score = -1;
  for (const answer of recorded) {
    if (answer.method !== method || answer.path !== url.pathname) continue;
    let points = answer.sent === sent ? 50 : 0;
    for (const [name, value] of url.searchParams) if (answer.query.get(name) === value) points += 2;
    for (const [name, value] of answer.query) if (url.searchParams.get(name) !== value) points -= 1;
    if (points > score || !best) [best, score] = [answer, points];
  }
  return best;
}

const read = (request) =>
  new Promise((resolve) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => resolve(body));
  });

http
  .createServer(async (request, response) => {
    const sent = await read(request);
    const url = new URL(shift(decodeURI(request.url), -days), 'http://servidor');
    url.pathname = url.pathname.replace(/^\/api\/v1/, '');
    const { pathname: path } = url;
    const reply = (status, body, headers = {}) => {
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      response.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
    };

    if (path === '/auth/csrf')
      return reply(200, { csrfToken: 'protecao' }, { 'Set-Cookie': 'orvya_csrf=protecao; Path=/' });
    if (path === '/auth/login')
      return reply(200, find('GET', new URL('/auth/me', url), '')?.body, {
        'Set-Cookie': 'orvya_sid=sessao-ficticia-do-simulador-123456; Path=/; HttpOnly',
      });
    if (path === '/auth/logout') return reply(204);
    if (path === '/events/stream') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      response.write(': aberto\n\n');
      return undefined;
    }

    const answer = find(request.method, url, shift(sent, -days));
    if (answer) {
      const { body } = answer;
      if (body?.arquivo) {
        response.writeHead(200, { 'Content-Type': body.tipo, 'Content-Disposition': body.nome ?? 'inline' });
        return response.end(Buffer.from(body.arquivo, 'base64'));
      }
      return reply(200, shift(JSON.stringify(body), days));
    }
    // Gravações que o roteiro não prevê: aceitas sem efeito, para um toque a mais não derrubar as capturas.
    if (request.method !== 'GET') return reply(200, {});
    console.log(`sem resposta gravada: ${request.method} ${path}${url.search}`);
    return reply(404, { error: { code: 'NOT_FOUND', message: 'Recurso não encontrado.' } });
  })
  .listen(port, () =>
    console.log(`Servidor do simulador em http://localhost:${port} (${days} dia(s) depois)`),
  );
