import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: '@nestjs/common', replacement: path('./src/shims/nestjs-common.ts') },
      { find: 'exceljs', replacement: path('./src/shims/exceljs.ts') },
      { find: /^@orvya\/shared$/, replacement: path('../../frontend/packages/shared/src/index.ts') },
      { find: /^@orvya\/shared\/(.*)$/, replacement: path('../../frontend/packages/shared/src/') + '$1' },
      { find: /^@orvya\/tokens\/flat\.json$/, replacement: path('../../frontend/packages/tokens/dist/flat.json') },
    ],
  },
  test: {
    globals: false,
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    testTimeout: 30000,
    pool: 'forks',
    maxWorkers: 1,
    fileParallelism: false,
  },
});
