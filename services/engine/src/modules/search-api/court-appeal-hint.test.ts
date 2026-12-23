import { expect, it, vi } from 'vitest';

const queryRaw = vi.fn();
vi.mock('./engine/server/db', () => ({ db: { $queryRaw: (...args: unknown[]) => queryRaw(...args) } }));
const { appealHint } = await import('./engine/server/publicCourts/appeal');

it('o sinal de recurso procura o número como está gravado, sem função sobre a coluna (que impede o índice)', async () => {
  queryRaw.mockResolvedValue([{ superior: true }]);
  expect(await appealHint('10001230620228260100')).toBe('G2');
  const [sql, ...values] = queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
  expect(sql.join('?')).not.toMatch(/regexp_replace|\w+\([^)]*"cnjNumber"/);
  // Só dígitos (como o cadastro grava) ou com a máscara dos registros antigos.
  expect(values).toEqual(expect.arrayContaining(['10001230620228260100', '1000123-06.2022.8.26.0100']));
});
