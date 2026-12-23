// Prévia do app no navegador, só para desenvolvimento: junta na mesma origem o Metro (telas) e um servidor do Orvya
// (API), para os cookies da sessão funcionarem como no web. Não faz parte do app publicado.
//
//   EXPO_PUBLIC_ORVYA_URL=http://localhost:8090 npx expo start --web --port 8081
//   node scripts/previa.mjs            # abre em http://localhost:8090
//
// ORVYA_API troca o servidor (padrão: http://localhost:8088, o do docker compose).
// GRAVAR=simulador/dados.json guarda as respostas para o simulador (simulador/servidor.mjs). Use só com a base de
// demonstração, que é fictícia: o arquivo vai para o repositório.
import { writeFileSync } from 'node:fs';
import http from 'node:http';

const port = Number(process.env.PORT ?? 8090);
const metro = new URL(process.env.METRO ?? 'http://localhost:8081');
const api = new URL(process.env.ORVYA_API ?? 'http://localhost:8088');
const output = process.env.GRAVAR;

const answers = {};
/** Chaves de acesso não vão para o arquivo, nem as de demonstração. */
const redact = (key, value) => (/token$|secret|password/i.test(key) && value ? 'removido' : value);
/** Leituras: as consultas e as pesquisas feitas por POST. */
const isRead = (method, path) => method === 'GET' || (method === 'POST' && /\/search$/.test(path));

function record(request, sent, answer, body) {
  const path = decodeURI(request.url).replace(/^\/api\/v1/, '');
  if (answer.statusCode !== 200 || !isRead(request.method, path.split('?')[0])) return;
  if (/^\/(?:auth\/csrf|events\/stream)/.test(path)) return;
  const type = answer.headers['content-type'] ?? '';
  const key = [request.method, path, sent].filter(Boolean).join(' ');
  answers[key] = type.includes('json')
    ? JSON.parse(body.toString(), redact)
    : { arquivo: body.toString('base64'), tipo: type, nome: answer.headers['content-disposition'] };
  const recordedOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  // Uma resposta por linha: o arquivo fica pequeno, e a comparação entre gravações, legível.
  const lines = Object.entries(answers).map(
    ([name, answer]) => `${JSON.stringify(name)}: ${JSON.stringify(answer)}`,
  );
  writeFileSync(output, `{"recordedOn": "${recordedOn}", "answers": {\n${lines.join(',\n')}\n}}\n`);
}

http
  .createServer((request, response) => {
    const isApi = request.url.startsWith('/api/');
    const target = isApi ? api : metro;
    const recording = isApi && output;
    const headers = { ...request.headers, host: target.host };
    if (recording) headers['accept-encoding'] = 'identity';
    const upstream = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: request.url,
        method: request.method,
        headers,
      },
      (answer) => {
        response.writeHead(answer.statusCode, answer.headers);
        answer.pipe(response);
        if (!recording) return;
        const chunks = [];
        answer.on('data', (chunk) => chunks.push(chunk));
        answer.on('end', () =>
          record(request, Buffer.concat(sent).toString(), answer, Buffer.concat(chunks)),
        );
      },
    );
    const sent = [];
    if (recording) request.on('data', (chunk) => sent.push(chunk));
    upstream.on('error', () => response.writeHead(502).end());
    request.pipe(upstream);
  })
  .listen(port, () => console.log(`Prévia em http://localhost:${port}`));
