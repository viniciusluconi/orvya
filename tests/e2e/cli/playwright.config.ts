import { defineConfig } from '@playwright/test';

/** A CLI do Super Admin no navegador, sem o app inteiro (docs/modulos/cli.md): só precisa do build do frontend e do python3. */
export default defineConfig({
  testDir: '.',
  timeout: 60_000,
  workers: 1,
  outputDir: process.env.CLI_OUTPUT ?? '../test-results/cli',
  use: { locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', screenshot: 'only-on-failure' },
});
