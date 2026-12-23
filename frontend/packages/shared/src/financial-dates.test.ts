import { expect, it } from 'vitest';
import { accountSchema, transferSchema } from './schemas/financial';

const issues = (startDate: string) =>
  accountSchema.safeParse({ name: 'Conta', startDate }).error?.issues.map((i) => i.path[0]) ?? [];

it('datas do financeiro recusam ano impossível, como a API', () => {
  expect(issues('0026-12-10')).toContain('startDate');
  expect(issues('2026-02-30')).toContain('startDate');
  expect(issues('1998-05-01')).toEqual([]);
  expect(transferSchema.safeParse({ date: '0026-12-10' }).error?.issues.map((i) => i.path[0])).toContain(
    'date',
  );
});
