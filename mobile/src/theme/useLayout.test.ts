import { renderHook } from '@testing-library/react-native';
import { onTablet } from '../../test/janela';
import { controlsSpace, useLayout } from './useLayout';

test('o arranjo segue a largura da janela, e não o aparelho', async () => {
  const layout = async () => (await renderHook(() => useLayout())).result.current;
  expect(await layout()).toEqual({ wide: false, docked: false });
  for (const [width, wide, docked] of [
    // iPad dividido em três, em pé (mini e 11"), deitado e o de 13" em pé.
    [375, false, false],
    [744, true, false],
    [834, true, false],
    [1194, true, true],
    [1032, true, true],
  ] as const) {
    onTablet(width);
    expect(await layout()).toEqual({ wide, docked });
  }
});

test('em janela, no iPadOS 26, sobra lugar para os botões dela', () => {
  const screen = { width: 1376, height: 1032 };
  const small = { width: 900, height: 1032 };
  expect(controlsSpace(26, screen, screen)).toBe(0);
  expect(controlsSpace(26, small, screen)).toBeGreaterThan(60);
  expect(controlsSpace(18, small, screen)).toBe(0);
  expect(controlsSpace(null, small, screen)).toBe(0);
});
