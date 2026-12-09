import { createServer } from 'vite';

const fullReload = process.env.DEV_FULL_RELOAD === '1';
const publicUrl = new URL(process.env.APP_URL || 'http://127.0.0.1:5173');
const publicHost = publicUrl.hostname;
// IPs e localhost já são aceitos pelo Vite; nomes de máquina usados na rede entram em DEV_ALLOWED_HOSTS.
const extraHosts = (process.env.DEV_ALLOWED_HOSTS ?? '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean);
const server = await createServer({
  clearScreen: false,
  html: process.env.DEV_CSP_NONCE ? { cspNonce: process.env.DEV_CSP_NONCE } : undefined,
  server: {
    host: process.env.DEV_HOST || '127.0.0.1',
    port: Number(process.env.DEV_WEB_PORT || 5173),
    strictPort: true,
    allowedHosts: [publicHost, ...extraHosts],
    hmr:
      publicUrl.protocol === 'https:'
        ? { protocol: 'wss', host: publicHost, clientPort: Number(publicUrl.port || 443) }
        : undefined,
    warmup: {
      clientFiles: [
        './src/main.tsx',
        './src/pages/public/LoginPage.tsx',
        './src/modules/workspace/WorkspacePage.tsx',
      ],
    },
    watch: { ignored: ['**/.dev/**', '**/playwright-report*/**', '**/test-results*/**'] },
  },
  plugins: [
    {
      name: 'orvya-development-info',
      configureServer(server) {
        server.middlewares.use('/__orvya_dev', (_request, response) => {
          response.setHeader('Content-Type', 'application/json');
          response.setHeader('Cache-Control', 'no-store');
          response.end(
            JSON.stringify({
              mode: 'development',
              profile: process.env.DEV_DATA_PROFILE,
              database: new URL(process.env.DATABASE_URL).pathname.slice(1),
              fullReload,
            }),
          );
        });
      },
    },
    ...(fullReload
      ? [
          {
            name: 'orvya-dev-full-reload',
            handleHotUpdate(context) {
              context.server.ws.send({ type: 'full-reload' });
              return [];
            },
          },
        ]
      : []),
  ],
});
await server.listen();
server.printUrls();
process.send?.({ type: 'ready' });
process.on('message', (message) => {
  if (message?.type === 'api-ready') server.ws.send({ type: 'full-reload' });
});
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await server.close();
  process.exit(0);
}
process.on('SIGINT', close);
process.on('SIGTERM', close);
process.on('disconnect', close);
