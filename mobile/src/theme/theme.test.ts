import { activityColors, colors, fonts, radius, size, space } from '.';

// Valores que o web mostra hoje na largura de um celular, medidos na tela. Se um destes mudar em packages/tokens, confira
// no web antes de aceitar aqui.
test('cores da identidade em uso no web', () => {
  expect(colors).toMatchObject({
    background: '#FFFFFF',
    primary: '#2781F6',
    border: '#CCCCCC',
  });
  expect(activityColors.TASK).toBe(colors.primary);
  expect(activityColors.DEADLINE).toBe(colors.danger);
});

test('controles de 38, como no web, toque de 44 e cantos mais redondos, como no iOS', () => {
  expect(radius).toMatchObject({ badge: 4, control: 12, card: 16, sheet: 34, pill: 999 });
  expect(size).toMatchObject({ control: 38, touch: 44 });
  expect(space).toEqual({ xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24 });
});

test('cada peso da Inter é um arquivo próprio', () => {
  expect(Object.values(fonts)).toEqual([
    'Inter-Light',
    'Inter-Regular',
    'Inter-Medium',
    'Inter-SemiBold',
    'Inter-Italic',
  ]);
});
