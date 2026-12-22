import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const publicDevUrl = process.env.DEV_APP_URL ? new URL(process.env.DEV_APP_URL) : undefined;

/**
 * Arquivos que o PDF.js busca pelo nome, de uma pasta, quando um PDF precisa (visualizador de documentos): as fontes que
 * o PDF não traz, os decodificadores de JPEG 2000 e JBIG2 das digitalizações, perfis de cor e os mapas de caracteres
 * CJK. No build são copiados para junto dos assets; no desenvolvimento (e no HMR), servidos do pacote. O QuickJS só roda
 * scripts de formulários de PDF, que o app nunca executa. Mesmo arranjo do LibreDesk.
 */
const PDFJS_ASSETS_URL = '/assets/pdfjs/';
const PDFJS_ASSET_DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];
const PDFJS_TYPES: Record<string, string> = {
  '.wasm': 'application/wasm',
  '.js': 'text/javascript',
  '.ttf': 'font/ttf',
};

function pdfjsAssets() {
  const source = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const wanted = (file: string) => !path.basename(file).startsWith('quickjs');
  return {
    name: 'orvya-pdfjs-assets',
    configureServer(server: import('vite').ViteDevServer) {
      server.middlewares.use(PDFJS_ASSETS_URL, (req, res, next) => {
        let name: string;
        try {
          name = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\/+/, '');
        } catch {
          return next();
        }
        const file = path.join(source, name);
        const inside = PDFJS_ASSET_DIRS.some((dir) => file.startsWith(path.join(source, dir) + path.sep));
        if (!inside || !wanted(file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        res.setHeader('Content-Type', PDFJS_TYPES[path.extname(file)] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        fs.createReadStream(file).pipe(res);
      });
    },
    writeBundle(options: { dir?: string }) {
      if (!options.dir) return;
      for (const dir of PDFJS_ASSET_DIRS)
        fs.cpSync(path.join(source, dir), path.join(options.dir, PDFJS_ASSETS_URL, dir), {
          recursive: true,
          filter: wanted,
        });
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    pdfjsAssets(),
    ...(process.env.ORVYA_WEB_HMR === '1'
      ? [
          {
            name: 'orvya-live-design-tokens',
            configureServer(server: import('vite').ViteDevServer) {
              const sources = ['tokens.json', 'resolve.mjs', 'build.mjs'].map((file) =>
                r(`../../packages/tokens/${file}`),
              );
              const build = () => execFileSync(process.execPath, [sources[2]], { stdio: 'pipe' });
              build();
              server.watcher.add(sources);
              const changed = (file: string) => {
                if (!sources.includes(file)) return;
                try {
                  build();
                } catch (error) {
                  server.config.logger.error(`Falha ao atualizar tokens: ${String(error)}`);
                }
              };
              server.watcher.on('change', changed);
              server.httpServer?.once('close', () => server.watcher.off('change', changed));
            },
          },
        ]
      : []),
  ],
  // O PDF.js vai como ESM puro (sem dependências), sem pré-empacotar; o docx-preview leva o JSZip (CommonJS) e é
  // pré-empacotado já na subida: descobrir os dois só no primeiro documento aberto recarregaria a página de todos.
  optimizeDeps: { include: ['docx-preview'], exclude: ['pdfjs-dist'] },
  html: process.env.DEV_CSP_NONCE ? { cspNonce: process.env.DEV_CSP_NONCE } : undefined,
  resolve: {
    alias: {
      '@orvya/shared/calc': r('../../packages/shared/src/calc'),
      '@orvya/shared': r('../../packages/shared/src/index.ts'),
      '@orvya/ui/shadcn': r('../../packages/ui/src/shadcn'),
      '@orvya/ui/lib': r('../../packages/ui/src/lib'),
      '@orvya/ui/hooks': r('../../packages/ui/src/hooks'),
      '@orvya/ui/icons': r('../../packages/ui/src/icons.tsx'),
      '@orvya/ui': r('../../packages/ui/src/index.ts'),
      '@orvya/tokens/layout.css': r('../../packages/tokens/dist/layout.css'),
      '@orvya/tokens/identity.css': r('../../packages/tokens/dist/identity.css'),
      '@orvya/tokens/tokens.css': r('../../packages/tokens/dist/tokens.css'),
      '@orvya/tokens': r('../../packages/tokens/dist/tokens.ts'),
      '@': r('./src'),
    },
    dedupe: ['react', 'react-dom'],
  },
  server: {
    // Este checkout pode alimentar a interface pública em HMR: /@fs serve só o app, os pacotes e as dependências.
    fs: {
      strict: true,
      allow: [
        r('.'),
        r('../../packages/ui'),
        r('../../packages/shared/src'),
        r('../../packages/tokens/dist'),
        r('../../node_modules'),
      ],
      // Os links do workspace em node_modules/.pnpm apontam para apps/api, apps/ops-agent e e2e.
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem,key,p12,pfx,dump,sql}',
        '**/.git/**',
        '**/.dev/**',
        '**/backups/**',
        '**/e2e/**',
        '**/node_modules/.pnpm/node_modules/@orvya/**',
      ],
    },
    // No Docker Desktop (Windows/macOS), alterações em volume montado não geram eventos de arquivo no contêiner.
    watch: process.env.VITE_USE_POLLING === '1' ? { usePolling: true, interval: 300 } : undefined,
    allowedHosts: publicDevUrl
      ? [
          publicDevUrl.hostname,
          ...(process.env.DEV_ALLOWED_HOSTS ?? '')
            .split(',')
            .map((host) => host.trim())
            .filter(Boolean),
        ]
      : undefined,
    hmr:
      publicDevUrl?.protocol === 'https:'
        ? {
            protocol: 'wss',
            // Em instalações com mais de um domínio, conecta no mesmo host da página.
            host: process.env.DEV_HMR_SAME_ORIGIN === '1' ? undefined : publicDevUrl.hostname,
            // Evita o redirecionamento da raiz de cada domínio para sua área.
            path: process.env.DEV_HMR_SAME_ORIGIN === '1' ? '/__orvya_hmr' : undefined,
            clientPort: Number(publicDevUrl.port || 443),
          }
        : undefined,
    proxy: {
      '/api': { target: `http://127.0.0.1:${process.env.API_PORT ?? 3000}`, ws: true },
      // Em HMR (ORVYA_WEB_HMR=1) esta interface é a pública da instalação: a caixa do Mailpit
      // guarda links de convite e redefinição de senha e só é acessada por túnel.
      ...(process.env.ORVYA_WEB_HMR === '1' ? {} : { '/mailpit': 'http://127.0.0.1:8025' }),
    },
  },
  build: {
    manifest: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // Mantém dependências compartilhadas fora de chunks de módulos opcionais (como gráficos).
        onlyExplicitManualChunks: true,
        // Console Admin em assets/sa/: o nginx só entrega essa pasta a superadministradores (src/modules/superadmin/Area.tsx).
        // Vai para lá o pedaço carregado só pelo Console (a entrada `Area.tsx`, que leva junto o que só ela usa, e a tela de
        // índices, aberta só por ele) ou feito só de módulos dele. O esquema `search-api` do pacote compartilhado só é usado
        // em execução pelo Console (o app importa só os tipos).
        chunkFileNames(chunk: { moduleIds: string[] }) {
          const admin = (id: string) =>
            id.includes('/src/modules/superadmin/') ||
            /\/src\/layouts\/(SuperAdmin|superAdminNav)/.test(id) ||
            id.includes('/packages/shared/src/schemas/search-api.');
          const own = chunk.moduleIds.filter((id) => !id.includes('/node_modules/'));
          const entry = (file: string) => chunk.moduleIds.some((id) => id.endsWith(file));
          const onlyAdmin =
            entry('/src/modules/superadmin/Area.tsx') ||
            entry('/src/modules/calculations/IndicesPage.tsx') ||
            (own.length && own.every(admin));
          return onlyAdmin ? 'assets/sa/[name]-[hash].js' : 'assets/[name]-[hash].js';
        },
        manualChunks(id: string) {
          if (/\/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id))
            return 'react';
          if (id.includes('/node_modules/@tanstack/')) return 'query';
          if (id.includes('/node_modules/recharts/')) return 'charts';
        },
      },
    },
  },
  // Formulários completos com primitivas Radix levam alguns segundos para renderizar no jsdom.
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
    testTimeout: 15_000,
  },
} as never);
