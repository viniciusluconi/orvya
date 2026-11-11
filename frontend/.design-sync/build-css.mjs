// design-sync: compiles the app's real stylesheet (Tailwind v4 + shadcn preset +
// @orvya/tokens + Inter + Outfit + Font Awesome) into one static CSS file with its fonts,
// for the design-sync converter (cfg.cssEntry). Mirrors apps/web's production
// build: same vite + @tailwindcss/vite, same root (apps/web, so automatic source
// detection covers the app) and the same @source '../../packages/ui/src'.
// Output: packages/ui/.ds-dist/css/ds.css (+ font files next to it).
// Run from frontend/ (after build-dist.mjs): node .design-sync/build-css.mjs
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const web = join(root, 'apps/web');
const out = join(root, 'packages/ui/.ds-dist/css');
const req = createRequire(join(web, 'package.json'));
const imp = (m) => import(pathToFileURL(req.resolve(m)).href);
const { build } = await imp('vite');
const tailwindcss = (await imp('@tailwindcss/vite')).default;

rmSync(out, { recursive: true, force: true });
const stage = join(root, 'packages/ui/.ds-dist/css-src');
mkdirSync(stage, { recursive: true });
const entry = join(stage, 'ds.css');
// Same order as apps/web/src/main.tsx.
writeFileSync(entry, `@import "${join(web, 'src/styles/shadcn.css')}";\n@import "${join(web, 'src/styles/global.css')}";\n`);

const r = (p) => join(root, p);
await build({
  root: web,
  configFile: false,
  publicDir: false,
  base: './',
  logLevel: 'warn',
  plugins: [tailwindcss()],
  resolve: {
    alias: {
      '@orvya/tokens/layout.css': r('packages/tokens/dist/layout.css'),
      '@orvya/tokens/identity.css': r('packages/tokens/dist/identity.css'),
      '@orvya/tokens/tokens.css': r('packages/tokens/dist/tokens.css'),
    },
  },
  build: {
    outDir: out,
    emptyOutDir: true,
    assetsDir: '.',
    cssCodeSplit: true,
    minify: false,
    cssMinify: false,
    assetsInlineLimit: 0,
    rollupOptions: { input: { ds: entry }, output: { assetFileNames: '[name][extname]' } },
  },
});
// Drop the empty JS chunk vite emits for a CSS-only entry.
for (const f of readdirSync(out)) if (f.endsWith('.js')) rmSync(join(out, f));
console.error(`build-css: ${readdirSync(out).length} files -> packages/ui/.ds-dist/css`);
