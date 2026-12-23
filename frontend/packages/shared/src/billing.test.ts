import { describe, expect, it } from 'vitest';
import { honoraryCreateSchema, honoraryUpdateSchema } from './schemas/billing';

const messages = (result: { error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((issue) => issue.message) ?? [];

describe('honorários: mensagens de validação em português', () => {
  it.each([
    [0, 'Informe o percentual'],
    [150, 'Percentual inválido'],
    [Number('1.2.3'), 'Percentual inválido'],
  ])('percentual %s na edição', (successPct, message) => {
    expect(messages(honoraryUpdateSchema.safeParse({ successPct }))).toEqual([message]);
  });

  it('descrição longa demais no cadastro com % no êxito', () => {
    const result = honoraryCreateSchema.safeParse({
      kind: 'SUCCESS_PERCENTAGE',
      successPct: 20,
      description: 'x'.repeat(1001),
      matterId: 'm',
      clientId: 'c',
      responsibleId: 'r',
    });
    expect(messages(result)).toEqual(['Máximo de 1000 caracteres']);
  });
});
