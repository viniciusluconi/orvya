import { beforeEach, expect, it, vi } from 'vitest';

const findFirst = vi.fn();
vi.mock('./engine/server/db', () => ({ db: { publicLookupEvent: { findFirst: (...args: unknown[]) => findFirst(...args) } } }));
const { stoppedBefore } = await import('./engine/server/publicCourts/events');

const input = { court: 'TJSP' as const, numberDigits: '10001230620228260100', message: `Coleta parcial${'.'.repeat(400)}` };
beforeEach(() => void findFirst.mockReset());

it('parada repetida: a mesma mensagem, na mesma instância, numa coleta que não seja a de agora há pouco', async () => {
  findFirst.mockResolvedValue({ id: 'evento' });
  expect(await stoppedBefore({ ...input, grade: 'G1' })).toBe(true);
  const { where } = findFirst.mock.calls[0][0];
  // O 1º grau é gravado sem o grau, e a mensagem, com 300 caracteres (`recordPublicEvent`).
  expect(where).toMatchObject({ court: 'TJSP', numberDigits: input.numberDigits, grade: null, message: input.message.slice(0, 300) });
  expect(Date.now() - where.createdAt.lt.getTime()).toBeGreaterThanOrEqual(20 * 60_000);
  await stoppedBefore({ ...input, grade: 'G2' });
  expect(findFirst.mock.calls[1][0].where.grade).toBe('G2');
});

it('sem registro anterior, ou com o banco fora, a coleta é tentada de novo', async () => {
  findFirst.mockResolvedValue(null);
  expect(await stoppedBefore(input)).toBe(false);
  findFirst.mockRejectedValue(new Error('banco'));
  expect(await stoppedBefore(input)).toBe(false);
});
