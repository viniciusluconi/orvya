import { expect, it } from 'vitest';
import {
  CLASSIC_LAYOUT,
  encodeLayout,
  HOME_BLOCKS,
  HOME_ZONES,
  hideBlock,
  moveBlock,
  NEW_USER_LAYOUT,
  placeBlock,
  resolveLayout,
  showBlock,
  visibleBlocks,
  type HomeLayout,
} from './homeLayout';

const id = (ms: number) => `c${ms.toString(36).padStart(8, '0')}${'a'.repeat(16)}`;
const OLD = id(Date.UTC(2026, 11, 17));
const NEW = id(Date.UTC(2026, 11, 24));

it('abre os quatro blocos para quem já usava e começa as contas novas com os cards e as atividades', () => {
  const legacy = { showLawsuitsWidget: true, showNumbersWidget: true };
  expect(resolveLayout(legacy, OLD, true)).toEqual(CLASSIC_LAYOUT);
  expect(resolveLayout(legacy, NEW, true)).toEqual(NEW_USER_LAYOUT);
  expect(resolveLayout(null, 'outro-id', true)).toEqual(CLASSIC_LAYOUT);
});

it('grava e lê qualquer combinação de lugar e ordem, também por cima da anterior', () => {
  let config: Record<string, boolean> = { showNumbersWidget: true };
  const orders = HOME_BLOCKS.flatMap((a) =>
    HOME_BLOCKS.filter((b) => b !== a).map((b) => [a, b, ...HOME_BLOCKS.filter((c) => c !== a && c !== b)]),
  );
  for (const order of orders)
    for (let n = 0; n < 256; n++) {
      const layout: HomeLayout = { top: [], main: [], side: [], bottom: [] };
      order.forEach((block, i) => layout[HOME_ZONES[(n >> (i * 2)) & 3]].push(block));
      config = { ...config, ...encodeLayout(layout) };
      expect(resolveLayout(config, NEW, true)).toEqual(layout);
    }
});

it('sem o calendário, os cards ocupam a lateral e o restante segue na principal; ao voltar, a página é a de antes', () => {
  const off = hideBlock(CLASSIC_LAYOUT, 'calendar');
  expect(off).toEqual({ top: [], main: ['finance', 'activities'], side: ['summary'], bottom: [] });
  expect(showBlock(off, 'calendar')).toEqual(CLASSIC_LAYOUT);
});

it('nunca oculta o último bloco', () => {
  let layout: HomeLayout = CLASSIC_LAYOUT;
  for (const block of HOME_BLOCKS) layout = hideBlock(layout, block);
  expect(visibleBlocks(layout)).toEqual(['calendar']);
});

it('sem acesso ao Financeiro, o bloco não aparece e a página nunca fica vazia', () => {
  expect(visibleBlocks(resolveLayout(null, OLD, false))).not.toContain('finance');
  const only: HomeLayout = { top: ['finance'], main: [], side: [], bottom: [] };
  expect(resolveLayout(encodeLayout(only), OLD, false)).toEqual(NEW_USER_LAYOUT);
});

it('leva o bloco para a posição pedida, sem repetir', () => {
  expect(placeBlock(CLASSIC_LAYOUT, 'calendar', 'main', 1)).toEqual({
    top: [],
    main: ['summary', 'calendar', 'finance', 'activities'],
    side: [],
    bottom: [],
  });
});

it('as setas levam o bloco a todos os lugares', () => {
  const press = (keys: string[]) => keys.reduce((l, key) => moveBlock(l, 'finance', key), CLASSIC_LAYOUT);
  expect(press(['ArrowUp']).main).toEqual(['finance', 'summary', 'activities']);
  expect(press(['ArrowUp', 'ArrowUp']).top).toEqual(['finance']);
  expect(press(['ArrowRight']).side).toEqual(['calendar', 'finance']);
  expect(press(['ArrowRight', 'ArrowLeft']).main).toEqual(['summary', 'activities', 'finance']);
  expect(press(['ArrowDown']).main).toEqual(['summary', 'activities', 'finance']);
  expect(press(['ArrowDown', 'ArrowDown']).bottom).toEqual(['finance']);
  expect(press(['ArrowLeft'])).toBe(CLASSIC_LAYOUT);
});
