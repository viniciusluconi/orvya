import {
  activityColors,
  alpha,
  colors,
  fonts,
  iconSize,
  iconStroke,
  layers,
  radius,
  SETTINGS_LOOK,
  shadesOf,
  size,
  space,
  tagColors,
  typography,
  wash,
  type Color,
} from '.';
import { contrast, READABLE } from './legible';
import { mix, themed } from './themed';

const light = (color: Color) => shadesOf(color).light;
const dark = (color: Color) => shadesOf(color).dark;
const SCHEMES = ['light', 'dark'] as const;

// Valores que o web mostra hoje na largura de um celular, medidos na tela. Se um destes mudar em packages/tokens, confira
// no web antes de aceitar aqui.
test('no claro, as cores da identidade em uso no web', () => {
  expect([colors.text, colors.link, colors.alert, colors.done].map(light)).toEqual([
    '#333333',
    '#2781F6',
    '#BA3630',
    '#067D4D',
  ]);
  expect(light(activityColors.TASK)).toBe(colors.primary);
  expect(light(activityColors.DEADLINE)).toBe(colors.danger);
});

test('no claro, os blocos são brancos, e a tela e o menu têm o fundo dos Ajustes no iPhone e branco no Android', () => {
  expect(layers.white.map(light)).toEqual(['#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF']);
  const page = SETTINGS_LOOK ? '#F2F2F7' : '#FFFFFF';
  expect([colors.background, colors.grouped, colors.sidebar].map(light)).toEqual([page, page, page]);
  for (const gray of layers.fill) {
    expect(contrast(light(gray), '#FFFFFF')).toBeGreaterThan(1);
    // Mais claro que o fundo dos Ajustes, que tem 1,12.
    expect(contrast(light(gray), '#FFFFFF')).toBeLessThan(1.1);
  }
  expect(light(colors.action)).toBe('#000000');
  expect(light(colors.border)).toBe('rgba(51, 51, 51, 0.08)');
});

test('no escuro, a tela é preta, e cada camada é mais clara que a de trás', () => {
  for (const family of [layers.white, layers.page, layers.fill]) {
    const tones = family.map(dark);
    expect(tones[0]).toBe('#000000');
    for (const [index, tone] of tones.slice(1).entries())
      expect(contrast(tone, '#000000')).toBeGreaterThan(contrast(tones[index], '#000000'));
  }
  expect(dark(colors.action)).toBe('#FFFFFF');
});

describe.each(SCHEMES)('leitura no tema %s', (scheme) => {
  const shade = (color: Color) => shadesOf(color)[scheme];
  // Até um campo dentro de um bloco de uma folha.
  const grounds = [...layers.white.slice(0, 3), layers.page[0], layers.page[1], ...layers.fill.slice(1, 3)];

  test.each(['text', 'muted', 'action', 'strong', 'attention', 'done', 'alert'] as const)(
    '%s se lê em qualquer fundo',
    (name) => {
      for (const ground of grounds)
        expect(contrast(shade(colors[name]), shade(ground))).toBeGreaterThan(
          name === 'done' ? 4.4 : READABLE,
        );
    },
  );

  test('o texto sobre cada fundo colorido', () => {
    const pairs: [Color, Color, number][] = [
      [colors.primaryText, colors.primary100, READABLE],
      [colors.text, colors.primarySoft, READABLE],
      [colors.muted, colors.primarySoft, READABLE],
      [colors.successText, colors.successSoft, READABLE],
      [colors.warningText, colors.warningSoft, READABLE],
      [colors.dangerText, colors.dangerSoft, READABLE],
      [colors.avatarText, colors.avatar, READABLE],
      [colors.onStrong, colors.strong, READABLE],
      [colors.inverse, colors.danger, READABLE],
      [colors.inverse, colors.success, READABLE],
      [colors.inverse, colors.gray, READABLE],
      // O azul da marca com texto branco, em letra maior e mais forte, igual ao do web.
      [colors.inverse, colors.primary, 3.5],
      [colors.link, layers.white[0], 3.5],
      [colors.link, layers.white[1], 3.5],
    ];
    for (const [front, back, least] of pairs)
      expect(contrast(shade(front), shade(back))).toBeGreaterThan(least);
  });

  test('cada etiqueta do escritório', () => {
    for (const { background, text } of Object.values(tagColors))
      expect(contrast(background, text)).toBeGreaterThan(READABLE);
  });
});

test('o fundo de uma atividade é claro no claro, também o da audiência, que é preta', () => {
  const seen = (color: Color) => {
    const [r, g, b, part] = light(wash(color))
      .match(/[\d.]+/g)!
      .map(Number);
    return [r, g, b].map((value) => Math.round(value * part + 255 * (1 - part)));
  };
  for (const color of Object.values(activityColors)) expect(Math.max(...seen(color))).toBeGreaterThan(232);
});

test('a mesma cor é sempre o mesmo valor, e a transparência vale para as duas versões', () => {
  expect(themed('#FFFFFF', '#000000')).toBe(layers.white[0]);
  expect(shadesOf(alpha(layers.white[0], 0.5))).toEqual({
    light: 'rgba(255, 255, 255, 0.5)',
    dark: 'rgba(0, 0, 0, 0.5)',
  });
  expect(shadesOf(alpha(alpha(colors.primary, 0.5), 0.5)).dark).toBe('rgba(39, 129, 246, 0.25)');
  // Numa folha de vidro não há fundo para esmaecer.
  expect(shadesOf(alpha('transparent', 0)).light).toBe('rgba(0, 0, 0, 0)');
  expect(mix('#FFFFFF', 0.5, '#000000')).toBe('#808080');
});

test('botões de 40, toque de 44 e cantos redondos, como no iOS', () => {
  expect(radius).toEqual({ badge: 6, control: 12, card: SETTINGS_LOOK ? 26 : 22, sheet: 34, pill: 999 });
  expect(size).toMatchObject({ small: 32, control: 40, touch: 44, large: 50 });
  expect(space).toEqual({ xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24 });
});

test('um tamanho de ícone por papel, com o mesmo traço nos botões', () => {
  expect(iconSize).toEqual({ button: 24, text: 20, small: 16 });
  expect(iconStroke.button).toBe(iconStroke.text);
});

test('a fonte é a do iPhone, só pelo peso, nunca em 700 e em seis tamanhos', () => {
  expect(Object.values(fonts).map(({ fontWeight }) => fontWeight)).toEqual(['400', '500', '600']);
  const styles = Object.values(typography);
  for (const style of styles) expect(style).not.toHaveProperty('fontFamily');
  expect([...new Set(styles.map(({ fontSize }) => fontSize))].sort((a, b) => a - b)).toEqual([
    11, 13, 15, 17, 20, 22,
  ]);
});
