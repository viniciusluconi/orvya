import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ler } from './apoio.mjs';

const regras = ler('site/htaccess');

test('o site manda o navegador usar sempre a conexão segura', () => {
  const hsts = regras.match(/^\s*Header always set Strict-Transport-Security "max-age=(\d+)"$/m);
  assert.ok(hsts, 'falta o cabeçalho Strict-Transport-Security');
  assert.ok(Number(hsts[1]) >= 31536000);
});

test('a porta remota antiga do WordPress, que o site não usa, fica fechada', () => {
  assert.match(regras, /<Files "xmlrpc\.php">\n\s*Require all denied\n<\/Files>/);
});

test('o bloco que o WordPress reescreve continua no fim do arquivo', () => {
  assert.ok(regras.indexOf('Strict-Transport-Security') < regras.indexOf('# BEGIN WordPress'));
  assert.ok(regras.trimEnd().endsWith('# END WordPress'));
});
