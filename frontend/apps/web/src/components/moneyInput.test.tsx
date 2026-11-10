import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { MoneyInput } from '@orvya/ui';

afterEach(cleanup);
function Harness({ initial, allowNegative }: { initial: string | null; allowNegative?: boolean }) {
  const [value, setValue] = useState<string | null>(initial);
  return <><MoneyInput aria-label="Valor" allowNegative={allowNegative} value={value} onChange={setValue} /><output>{String(value)}</output></>;
}

it('mostra e mantém o sinal de um saldo negativo ao editar', () => {
  render(<Harness initial="-500.00" allowNegative />);
  const input = screen.getByRole('textbox', { name: 'Valor' }) as HTMLInputElement;
  expect(input.value).toBe('-500,00');
  fireEvent.change(input, { target: { value: '-500,001' } });
  expect(input.value).toBe('-5.000,01');
  expect(screen.getByText('-5000.01')).toBeTruthy();
  fireEvent.change(input, { target: { value: '5.000,01' } });
  expect(screen.getByText('5000.01')).toBeTruthy();
});

it('continua sem sinal nos campos que só aceitam valores positivos', () => {
  render(<Harness initial={null} />);
  const input = screen.getByRole('textbox', { name: 'Valor' }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: '-1234' } });
  expect(input.value).toBe('12,34');
  expect(screen.getByText('12.34')).toBeTruthy();
});
