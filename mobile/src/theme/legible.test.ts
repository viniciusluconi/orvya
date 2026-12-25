import { colors, shadesOf, type Color } from '.';
import { contrast, paintOf, READABLE } from './legible';

const PAPER = { text: colors.text, block: '#2C2C2E' };
const both = (color?: Color) => shadesOf(color ?? 'nenhuma');

test('sem cor própria, o trecho segue a do bloco', () => {
  expect(paintOf({}, PAPER)).toEqual({});
});

test('preto e cinza, de um texto colado, viram o texto do app no escuro', () => {
  for (const color of ['#000000', '#000', 'rgb(0, 0, 0)', '#333333'])
    expect(both(paintOf({ color }, PAPER).color)).toEqual({ light: color, dark: shadesOf(colors.text).dark });
});

test('uma cor escura clareia até ser lida, sem mudar no claro', () => {
  for (const color of ['#000080', '#8b0000', '#006400', 'rgb(128, 0, 128)']) {
    const painted = both(paintOf({ color }, PAPER).color);
    expect(painted.light).toBe(color);
    expect(contrast(painted.dark, PAPER.block)).toBeGreaterThanOrEqual(READABLE);
  }
  // A que já se lê fica como veio.
  expect(both(paintOf({ color: '#ffd700' }, PAPER).color).dark).toBe('#ffd700');
});

test('sobre um marca-texto claro, o texto é escuro nos dois temas', () => {
  const { color, background } = paintOf({ background: '#ffff00' }, PAPER);
  expect(background).toBe('#ffff00');
  expect(both(color)).toEqual({ light: '#333333', dark: '#333333' });
  expect(both(paintOf({ color: '#ff0000', background: '#000080' }, PAPER).color).dark).toBe(
    shadesOf(colors.text).dark,
  );
});

test('o fundo branco de um texto colado some no escuro', () => {
  for (const background of ['#ffffff', '#fff', 'rgb(245, 245, 245)']) {
    const painted = paintOf({ color: '#000000', background }, PAPER);
    expect(both(painted.background).light).toBe(background);
    expect(both(painted.background).dark).toMatch(/, 0\)$/);
    expect(both(painted.color).dark).toBe(shadesOf(colors.text).dark);
  }
});

test('cor com transparência ou fora do formato passa como veio', () => {
  expect(paintOf({ color: 'rgba(1, 2, 3, 0.5)', background: 'rgba(1, 2, 3, 0.5)' }, PAPER)).toEqual({
    color: 'rgba(1, 2, 3, 0.5)',
    background: 'rgba(1, 2, 3, 0.5)',
  });
});
