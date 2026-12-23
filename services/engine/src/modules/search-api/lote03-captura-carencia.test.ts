import { expect, it } from 'vitest';
import { captureSince } from './publication-capture.service';

const DAY = 86_400_000;

it('pesquisa editada: depois da carência, a leitura retoma de onde parou, e não de 48 horas depois da edição', () => {
  // Lida até 10/12 às 8h; termos editados às 9h, com a captura de volta só em 12/12 às 9h.
  const lastSyncAt = new Date('2026-12-10T11:00:00Z');
  const activeFrom = new Date('2026-12-12T12:00:00Z');
  expect(captureSince({ lastSyncAt, activeFrom })).toEqual(new Date(lastSyncAt.getTime() - 7 * DAY));
  // Lida uma vez depois da carência, volta a regra de sempre: nada antes do novo início.
  expect(captureSince({ lastSyncAt: new Date('2026-12-12T13:00:00Z'), activeFrom })).toEqual(activeFrom);
});

it('nome novo continua começando no fim da carência', () => {
  const activeFrom = new Date('2026-12-12T12:00:00Z');
  expect(captureSince({ lastSyncAt: null, activeFrom })).toEqual(activeFrom);
});
