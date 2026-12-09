import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CodeInput } from '@orvya/ui';

afterEach(cleanup);

it('aceita seis dígitos sem perder zeros e permite o preenchimento automático do código', () => {
  const change = vi.fn();
  render(<CodeInput value="" onChange={change} hint="Consulte seu e-mail." />);
  const input = screen.getByRole('textbox', { name: 'Código de confirmação' }) as HTMLInputElement;
  expect(input.inputMode).toBe('numeric');
  expect(input.autocomplete).toBe('one-time-code');
  expect(input.maxLength).toBe(6);
  expect(input.getAttribute('aria-describedby')).toBe(screen.getByText('Consulte seu e-mail.').id);
  fireEvent.change(input, { target: { value: '0a1234567' } });
  expect(change).toHaveBeenCalledWith('012345');
});

it('associa a falha ao campo nomeado e respeita o bloqueio durante o envio', () => {
  render(
    <CodeInput
      label="Código de acesso"
      error="Código expirado."
      disabled
      value="012345"
      onChange={vi.fn()}
    />,
  );
  const input = screen.getByRole('textbox', { name: 'Código de acesso' }) as HTMLInputElement;
  expect(input.disabled).toBe(true);
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(input.getAttribute('aria-describedby')).toBe(screen.getByText('Código expirado.').id);
});
