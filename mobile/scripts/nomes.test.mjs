import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

/** Pares da mesma pasta cujos nomes, sem a extensão, só mudam em maiúsculas e minúsculas. */
function collisions(folder) {
  const seen = new Map();
  const found = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) found.push(...collisions(join(folder, entry.name)));
    const name = entry.name.split('.')[0];
    const other = seen.get(name.toLowerCase());
    if (other && other !== name) found.push(join(folder, `${other} × ${name}`));
    seen.set(name.toLowerCase(), name);
  }
  return found;
}

// O Metro esgota uma extensão antes de passar à outra: ao lado de "barra.ts", "barra.android.tsx" nunca seria usado.
test('a variante do Android tem a mesma extensão da comum', () => {
  const root = join(import.meta.dirname, '../src');
  const files = new Set(readdirSync(root, { recursive: true }));
  const variants = [...files].filter((name) => name.includes('.android.'));
  assert.ok(variants.length > 5);
  assert.deepEqual(
    variants.filter((name) => !files.has(name.replace('.android.', '.'))),
    [],
  );
});

// O disco do Mac não diferencia maiúsculas: "./EntryForm" e "./entryForm" abririam o mesmo arquivo, e só lá.
test('nenhum arquivo difere de outro só em maiúsculas e minúsculas', () => {
  const root = join(import.meta.dirname, '..');
  assert.deepEqual(
    ['src', 'test', 'scripts'].flatMap((folder) => collisions(join(root, folder))),
    [],
  );
});
