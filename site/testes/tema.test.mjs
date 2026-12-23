import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ler, TEMA } from './apoio.mjs';

const arquivos = readdirSync(TEMA, { recursive: true }).filter((f) => /\.(php|js|css|svg|html)$/.test(f));
const texto = new Map(arquivos.map((f) => [f, readFileSync(TEMA + f, 'utf8')]));
const php = [...texto].filter(([f]) => f.endsWith('.php'));

test('o tema não leva ícones de licença restrita', () => {
  const restritos = [...texto].filter(([, t]) => /SF Symbols|Font Awesome Pro/.test(t.replaceAll('%20', ' '))).map(([f]) => f);
  assert.deepEqual(restritos, []);
});

test('toda função do tema é usada em algum lugar dele', () => {
  const tudo = php.map(([, t]) => t).join('\n');
  const sem = [...tudo.matchAll(/^function (orvya_\w+)\(/gm)].map((m) => m[1]).filter((nome) => {
    const usos = tudo.match(new RegExp(`\\b${nome}\\b`, 'g')).length;
    return usos < 2;
  });
  assert.deepEqual(sem, []);
});

test('os arquivos que o tema carrega existem nele', () => {
  const funcoes = texto.get('functions.php');
  const modulos = [...funcoes.matchAll(/'([\w-]+\.astro_[\w.-]+\.js)'/g)].map((m) => `assets/js/orvya/${m[1]}`);
  assert.ok(modulos.length >= 4);
  for (const m of modulos) assert.ok(texto.has(m), `${m} não está no tema`);
  for (const [f, t] of texto) {
    if (!f.startsWith('assets/js/orvya/')) continue;
    for (const m of t.matchAll(/(?:from|import\()\s*[`'"]\.\/([\w.-]+\.js)/g)) {
      assert.ok(texto.has(`assets/js/orvya/${m[1]}`), `${f} importa ${m[1]}, que não está no tema`);
    }
  }
});

test('o PHP do tema não tem erro de sintaxe', () => {
  for (const [f] of php) execFileSync('php', ['-l', TEMA + f], { stdio: 'pipe' });
});

test('os cartões de /planos/, que ficam no WordPress, usam os mesmos ícones das lojas', () => {
  const doTema = [...texto.get('parts/store-buttons.php').matchAll(/src="(data:[^"]+)"/g)].map((m) => m[1]);
  assert.equal(doTema.length, 2);
  const paginas = JSON.parse(ler('site/conteudo/textos/2026-12-23.json'));
  const pares = (caminho) => paginas.find((p) => p.caminho === caminho).pares;
  const trocas = pares('/planos/').filter((x) => x.antes.startsWith('data:'));
  assert.ok(trocas.every((x) => /Font%20Awesome%20Pro/.test(x.antes) && x.conteudo === 5));
  assert.deepEqual(trocas.map((x) => x.depois), doTema);
  assert.ok(pares('/blog/orvya-para-android-ja-esta-no-google-play/').some((x) => x.depois === doTema[1]));
});
