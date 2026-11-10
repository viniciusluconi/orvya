// Gera dist/main.js. Os módulos do serviço entram no bundle; as dependências ficam em node_modules, onde as
// bibliotecas nativas e os dados do Tesseract são encontrados. Importações dinâmicas viram inicialização sob
// demanda (`__esm`), e cada grupo de rotas só carrega suas bibliotecas na primeira chamada.
import { build } from 'esbuild';
import { resolve } from 'node:path';

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: 'dist/main.js',
  packages: 'external',
  sourcemap: false,
  logLevel: 'info',
  legalComments: 'none',
  // Mesma semântica do `require` do build original (tsc, esModuleInterop) nos pacotes CommonJS.
  supported: { 'dynamic-import': false },
  alias: {
    '@nestjs/common': resolve('src/shims/nestjs-common.ts'),
    exceljs: resolve('src/shims/exceljs.ts'),
    '@orvya/shared': resolve('../../frontend/packages/shared/src'),
    '@orvya/tokens': resolve('../../frontend/packages/tokens/dist'),
  },
});
