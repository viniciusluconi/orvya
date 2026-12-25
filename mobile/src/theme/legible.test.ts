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

test('a cor com transparência segue as mesmas regras, em qualquer formato', () => {
  for (const color of ['rgba(0, 0, 0, 0.87)', '#000000ff', '#000f', '#000000dd'])
    expect(both(paintOf({ color }, PAPER).color)).toEqual({ light: color, dark: shadesOf(colors.text).dark });
  for (const background of ['rgba(255, 255, 255, 1)', '#ffffffcc', '#fffc'])
    expect(both(paintOf({ background }, PAPER).background).dark).toMatch(/, 0\)$/);
  // Um amarelo quase transparente mal clareia o bloco: por cima, o texto continua claro.
  const faint = paintOf({ background: 'rgba(255, 255, 0, 0.1)' }, PAPER);
  expect(both(faint.color).dark).toBe(shadesOf(colors.text).dark);
  expect(both(paintOf({ background: 'rgba(255, 255, 0, 0.9)' }, PAPER).color).dark).toBe('#333333');
});

test('o que é transparente ou fora do formato passa como veio', () => {
  for (const color of ['transparent', 'rgba(1, 2, 3, 0)', '#12345'])
    expect(paintOf({ color, background: color }, PAPER)).toEqual({ color, background: color });
});
