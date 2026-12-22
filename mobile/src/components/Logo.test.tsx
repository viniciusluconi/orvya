import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react-native';
import { AssistantSymbol, GOOGLE_SVG, GoogleMark, Logo, LogoSymbol } from './Logo';

const PUBLIC = join(__dirname, '../../../frontend/apps/web/public');
const drawn = () => JSON.stringify(screen.toJSON());

test('o logotipo mantém a proporção e se apresenta pelo nome', async () => {
  await render(<Logo width={88} />);
  const logo = screen.getByRole('image', { name: 'Orvya' });
  expect(logo).toHaveStyle({ width: 88 });
  expect(logo.props.style.height).toBeCloseTo(25.6, 1);
});

test('os símbolos ficam fora da leitura de tela', async () => {
  await render(
    <>
      <LogoSymbol />
      <GoogleMark />
      <AssistantSymbol />
    </>,
  );
  expect(screen.queryAllByRole('image')).toHaveLength(0);
});

test('a marca do Google é a do web', () => {
  const web = readFileSync(join(PUBLIC, 'google.svg'), 'utf8');
  expect(GOOGLE_SVG).toBe(
    web
      .replace(/ xmlns="[^"]*"/, '')
      .replace(/>\s+</g, '><')
      .trim(),
  );
});

test('o Assistente usa o degradê da marca, ou a cor pedida', async () => {
  await render(<AssistantSymbol />);
  expect(drawn()).toContain('RNSVGLinearGradient');
  expect(drawn().match(/"type":"RNSVGPath"/g)).toHaveLength(4);
  await screen.rerender(<AssistantSymbol color="white" />);
  expect(drawn()).not.toContain('RNSVGLinearGradient');
});
