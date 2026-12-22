// Prévia do app no navegador, só para desenvolvimento: junta na mesma origem o Metro (telas) e um servidor do Orvya
// (API), para os cookies da sessão funcionarem como no web. Não faz parte do app publicado.
//
//   EXPO_PUBLIC_ORVYA_URL=http://localhost:8090 npx expo start --web --port 8081
//   node scripts/previa.mjs            # abre em http://localhost:8090
//
// ORVYA_API troca o servidor (padrão: http://localhost:8088, o do docker compose).
import http from 'node:http';

const port = Number(process.env.PORT ?? 8090);
const metro = new URL(process.env.METRO ?? 'http://localhost:8081');
const api = new URL(process.env.ORVYA_API ?? 'http://localhost:8088');

http
  .createServer((request, response) => {
    const target = request.url.startsWith('/api/') ? api : metro;
    const upstream = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: request.url,
        method: request.method,
        headers: { ...request.headers, host: target.host },
      },
      (answer) => {
        response.writeHead(answer.statusCode, answer.headers);
        answer.pipe(response);
      },
    );
    upstream.on('error', () => response.writeHead(502).end());
    request.pipe(upstream);
  })
  .listen(port, () => console.log(`Prévia em http://localhost:${port}`));
