import {
  activityColors,
  alpha,
  colors,
  fonts,
  iconSize,
  iconStroke,
  radius,
  size,
  space,
  typography,
} from '.';

// Valores que o web mostra hoje na largura de um celular, medidos na tela. Se um destes mudar em packages/tokens, confira
// no web antes de aceitar aqui.
test('cores da identidade em uso no web', () => {
  expect(colors).toMatchObject({ background: '#FFFFFF', text: '#333333', primary: '#2781F6' });
  expect(activityColors.TASK).toBe(colors.primary);
  expect(activityColors.DEADLINE).toBe(colors.danger);
});

test('fundo branco, cinza do iPhone atrás dos blocos, botões pretos e divisórias bem claras', () => {
  expect(colors).toMatchObject({ grouped: '#F2F2F7', action: '#000000', border: alpha(colors.text, 0.08) });
});

test('botões de 40, toque de 44 e cantos redondos, como no iOS', () => {
  expect(radius).toEqual({ badge: 6, control: 12, card: 22, sheet: 34, pill: 999 });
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
