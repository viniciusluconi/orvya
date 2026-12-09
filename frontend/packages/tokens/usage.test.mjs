import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectTokenUsage } from './usage.mjs';

const tokens = { color: { primary: '#1971C2' } };
test('reprova cores literais e aliases ausentes', () => {
  const errors = inspectTokenUsage(
    [
      {
        path: 'component.css',
        source: '.a { color: #fff; background: rgb(0, 0, 0); border-color: var(--missing); }',
      },
    ],
    tokens,
  );
  assert.equal(errors.length, 2);
  assert.match(errors[1], /token inexistente --missing/);
});
test('aceita tokens, variáveis locais e fallback explícito', () => {
  assert.deepEqual(
    inspectTokenUsage(
      [
        {
          path: 'component.css',
          source:
            '.a { color: var(--color-primary); width: var(--local-width); height: var(--optional, auto); }',
        },
        { path: 'component.tsx', source: "const style = { '--local-width': '100%' };" },
      ],
      tokens,
    ),
    [],
  );
});
test('tabelas nativas ficam restritas à implementação central', () => {
  assert.match(
    inspectTokenUsage([{ path: 'pages/Page.tsx', source: '<table />' }], tokens)[0],
    /componente Table central/,
  );
  assert.deepEqual(inspectTokenUsage([{ path: 'ui/components/Table.tsx', source: '<table />' }], tokens), []);
  assert.deepEqual(
    inspectTokenUsage(
      [{ path: 'web/src/components/ui/table.tsx', source: '<table className="w-full" />' }],
      tokens,
    ),
    [],
  );
});

test('aceita variáveis de temas externos informados (ex.: Tailwind) sem liberar cores literais', () => {
  const files = [{ path: 'ui/alert.tsx', source: 'grid-cols-[calc(var(--spacing)*4)_1fr]' }];
  assert.deepEqual(inspectTokenUsage(files, tokens, ['spacing']), []);
  assert.match(inspectTokenUsage(files, tokens)[0], /token inexistente --spacing/);
  assert.match(
    inspectTokenUsage([{ path: 'ui/x.css', source: 'color: #ff0000;' }], tokens, ['spacing'])[0],
    /cor fora dos tokens/,
  );
});

test('aceita variáveis definidas em tempo de execução pelo Radix', () => {
  assert.deepEqual(
    inspectTokenUsage([{ path: 'ui/select.tsx', source: 'h-[var(--radix-select-trigger-height)]' }], tokens),
    [],
  );
});

test('token do catálogo que não é emitido para o destino é tratado como inexistente', () => {
  const catalog = { 'line-height': { paragraph: '1.4' }, space: { 2: '4px' } };
  const files = [
    { path: 'ui/overlay.tsx', source: 'leading-[var(--line-height-paragraph)] gap-[var(--space-2)]' },
  ];
  const exported = (name) => name.startsWith('space-');
  assert.deepEqual(inspectTokenUsage(files, catalog), []);
  const problems = inspectTokenUsage(files, catalog, [], { exported });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /token inexistente --line-height-paragraph/);
});

test('reprova CSS Modules e resíduos do GovBR-DS, sem confundir quebras de linha ou nomes parecidos', () => {
  const problems = inspectTokenUsage(
    [
      { path: 'pages/Results.tsx', source: "import styles from './Results.module.css';" },
      { path: 'pages/Old.tsx', source: '<br-modal title="x"></br-modal>' },
      {
        path: 'pages/old.css',
        source: '.t [data-slot="cell"]::part(cell) { --br-table-column-widths: 1fr; }',
      },
    ],
    tokens,
  );
  assert.equal(problems.filter((problem) => /CSS Module/.test(problem)).length, 1);
  assert.equal(problems.filter((problem) => /GovBR-DS/.test(problem)).length, 2);
  assert.deepEqual(
    inspectTokenUsage(
      [
        {
          path: 'pages/Ok.tsx',
          source: "import './global.css';\nconst a = <p>Linha<br />seguinte</p>; const brand = 'br-123';",
        },
      ],
      tokens,
    ),
    [],
  );
});
