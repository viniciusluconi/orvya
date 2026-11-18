import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { orvyaSite } from './scripts/site/plugin.mjs';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const publicDevUrl = process.env.DEV_APP_URL ? new URL(process.env.DEV_APP_URL) : undefined;

export default defineConfig({
  // O site público (páginas geradas no build, com ilhas) sai junto do build da SPA: `scripts/site/plugin.mjs`.
  plugins: [react(), tailwindcss(), ...orvyaSite(), ...(process.env.ORVYA_WEB_HMR === '1' ? [{
    name: 'orvya-live-design-tokens',
    configureServer(server: import('vite').ViteDevServer) {
      const sources = ['tokens.json', 'resolve.mjs', 'build.mjs'].map((file) => r(`../../packages/tokens/${file}`));
      const build = () => execFileSync(process.execPath, [sources[2]], { stdio: 'pipe' });
      build();
      server.watcher.add(sources);
      const changed = (file: string) => {
        if (!sources.includes(file)) return;
        try { build(); }
        catch (error) { server.config.logger.error(`Falha ao atualizar tokens: ${String(error)}`); }
      };
      server.watcher.on('change', changed);
      server.httpServer?.once('close', () => server.watcher.off('change', changed));
    },
  }] : [])],
  html: process.env.DEV_CSP_NONCE ? { cspNonce: process.env.DEV_CSP_NONCE } : undefined,
  resolve: {
    alias: {
      '@orvya/shared/calc': r('../../packages/shared/src/calc'),
      // Módulos do shared sem o índice (que leva os schemas e o zod): o site importa só o que usa.
      '@orvya/shared/src': r('../../packages/shared/src'),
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
      // Nos testes do site (Vitest), também a configuração do nginx e o catálogo do backend, conferidos com o site.
      allow: [r('.'), r('../../packages/ui'), r('../../packages/shared/src'), r('../../packages/tokens/dist'), r('../../node_modules'),
        ...(process.env.VITEST ? [r('../../../infra/nginx'), r('../../../backend/database/seeders')] : [])],
      // Os links do workspace em node_modules/.pnpm apontam para apps/api, apps/ops-agent e e2e.
      deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,dump,sql}', '**/.git/**', '**/.dev/**', '**/backups/**', '**/e2e/**', '**/node_modules/.pnpm/node_modules/@orvya/**'],
    },
    // No Docker Desktop (Windows/macOS), alterações em volume montado não geram eventos de arquivo no contêiner.
    watch: process.env.VITE_USE_POLLING === '1' ? { usePolling: true, interval: 300 } : undefined,
    allowedHosts: publicDevUrl ? [publicDevUrl.hostname, ...(process.env.DEV_ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim()).filter(Boolean)] : undefined,
    hmr: publicDevUrl?.protocol === 'https:' ? {
      protocol: 'wss',
      // Em instalações com mais de um domínio, conecta no mesmo host da página.
      host: process.env.DEV_HMR_SAME_ORIGIN === '1' ? undefined : publicDevUrl.hostname,
      // Evita o redirecionamento da raiz de cada domínio para sua área.
      path: process.env.DEV_HMR_SAME_ORIGIN === '1' ? '/__orvya_hmr' : undefined,
      clientPort: Number(publicDevUrl.port || 443),
    } : undefined,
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
        manualChunks(id: string) {
          if (/\/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'react';
          if (id.includes('/node_modules/@tanstack/')) return 'query';
          if (id.includes('/node_modules/recharts/')) return 'charts';
        },
      },
    },
  },
  // Formulários completos com primitivas Radix levam alguns segundos para renderizar no jsdom.
  test: { environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'], setupFiles: ['src/test/setup.ts'], testTimeout: 15_000 },
} as never);
