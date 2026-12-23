/** Hoje, nos testes, é terça-feira, 22/12/2026, 12h em Brasília. */
export const NOW = new Date('2026-12-22T15:00:00.000Z');

/** Fixa a data de hoje sem parar os temporizadores: as telas continuam carregando e animando de verdade. */
export const freezeToday = (now = NOW) =>
  jest.useFakeTimers({
    now,
    doNotFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'setImmediate',
      'clearImmediate',
      'queueMicrotask',
      'nextTick',
      'performance',
      'hrtime',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
    ],
  });
