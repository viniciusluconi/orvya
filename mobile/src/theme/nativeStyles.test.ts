import { alpha, colors, glassShadow, gradient, pillShadow, shadesOf } from '.';

// O que o React Native faz com o estilo antes de entregá-lo ao iPhone: um valor que ele não entende some, sem erro nenhum.
const processor = (name: string) =>
  jest.requireActual<{ default: (value: unknown) => Record<string, unknown>[] }>(
    `react-native/Libraries/StyleSheet/${name}`,
  ).default;
const processBackgroundImage = processor('processBackgroundImage');
const processBoxShadow = processor('processBoxShadow');

/** Os quatro bytes de uma cor, como o iPhone a recebe. */
const isNative = (color: unknown) =>
  Object.values((color as { dynamic: Record<string, unknown> }).dynamic).filter(Number.isInteger).length ===
  2;

test('o degradê chega ao iPhone com as duas versões de cada cor e no lugar pedido', () => {
  const { backgroundImage } = gradient('to bottom', alpha(colors.background, 0), [colors.background, '70%']);
  const [image] = processBackgroundImage(backgroundImage);
  expect(image).toMatchObject({ type: 'linear-gradient' });
  const stops = image.colorStops as { color: unknown; position: unknown }[];
  expect(stops).toHaveLength(2);
  expect(stops.every(({ color }) => isNative(color))).toBe(true);
  expect(stops[1].position).toBe('70%');
});

test('as sombras chegam ao iPhone, mais fortes no escuro', () => {
  for (const { boxShadow } of [glassShadow, pillShadow]) {
    const shadows = processBoxShadow(boxShadow);
    expect(shadows).toHaveLength(boxShadow.length);
    expect(shadows.every(({ color }) => isNative(color))).toBe(true);
    for (const { color } of boxShadow) {
      const [light, dark] = [shadesOf(color).light, shadesOf(color).dark].map((shade) =>
        Number(shade.split(', ')[3].slice(0, -1)),
      );
      expect(dark).toBeGreaterThan(light);
    }
  }
});
