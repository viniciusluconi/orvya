import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { isHiddenFromAccessibility, render, screen } from '@testing-library/react-native';
import { parse } from 'react-native-svg';
import { Illustration, type IllustrationName } from './Illustration';
import { ILLUSTRATIONS } from './illustrations.generated';

const names = Object.keys(ILLUSTRATIONS) as IllustrationName[];

test('as ilustrações gravadas são as do web', () => {
  const script = join(__dirname, '../../scripts/gerar-ilustracoes.mjs');
  const { status, stderr } = spawnSync(process.execPath, [script, '--conferir'], { encoding: 'utf8' });
  expect({ status, stderr }).toEqual({ status: 0, stderr: '' });
});

test('nenhuma cena ficou com classe ou variável de cor do web', () => {
  for (const name of names) {
    expect(ILLUSTRATIONS[name]).not.toMatch(/class|style|var\(/);
    expect(parse(ILLUSTRATIONS[name])?.children.length).toBeGreaterThan(2);
  }
});

test('todas as cenas são desenhadas sem aviso', async () => {
  const problems = [jest.spyOn(console, 'error'), jest.spyOn(console, 'warn')];
  await render(
    <>
      {names.map((name) => (
        <Illustration key={name} name={name} />
      ))}
    </>,
  );
  expect(JSON.stringify(screen.toJSON()).match(/"type":"RNSVGSvgView"/g)).toHaveLength(names.length);
  for (const problem of problems) {
    expect(problem).not.toHaveBeenCalled();
    problem.mockRestore();
  }
});

test.each([
  ['full', 180, 120],
  ['compact', 120, 80],
] as const)('mede %s e fica fora da leitura de tela', async (size, width, height) => {
  await render(<Illustration name="empty" size={size} />);
  const root = screen.root;
  expect(root).toHaveStyle({ width, height });
  expect(isHiddenFromAccessibility(root)).toBe(true);
});
