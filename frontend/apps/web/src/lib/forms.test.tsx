import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider, Field, TextInput } from '@orvya/ui';
import { useFormErrors } from './forms';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
function Form({ hiddenError = false }: { hiddenError?: boolean }) {
  const { errors, setErrors, clear } = useFormErrors();
  return (
    <main>
      {hiddenError && (
        <div hidden>
          <input aria-label="CNJ em outra aba" aria-invalid="true" />
        </div>
      )}
      <Field label="Inscrição" error={errors.oab}>
        <TextInput onChange={() => clear('oab')} />
      </Field>
      <Field label="Estado" error={errors.uf}>
        <TextInput onChange={() => clear('uf')} />
      </Field>
      <button onClick={() => setErrors({ oab: 'Informe a inscrição', uf: 'Informe o estado' })}>
        Validar
      </button>
      <button onClick={() => setErrors({ uf: 'Informe o estado' })}>Revalidar estado</button>
    </main>
  );
}
const frame = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(32);
  });
};
it('preserva o foco durante a correção e volta ao primeiro erro na próxima validação', async () => {
  vi.useFakeTimers();
  render(
    <FeedbackProvider>
      <Form />
    </FeedbackProvider>,
  );
  fireEvent.click(screen.getByText('Validar'));
  await frame();
  const input = screen.getByRole('textbox', { name: 'Inscrição' });
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: '1' } });
  await frame();
  expect(document.activeElement).toBe(input);
  act(() => screen.getByRole('textbox', { name: 'Estado' }).focus());
  fireEvent.click(screen.getByText('Validar'));
  await frame();
  expect(document.activeElement).toBe(input);
});
it('ignora campos inválidos de abas ocultas ao focar a validação atual', async () => {
  vi.useFakeTimers();
  render(
    <FeedbackProvider>
      <Form hiddenError />
    </FeedbackProvider>,
  );
  fireEvent.click(screen.getByText('Validar'));
  await frame();
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Inscrição' }));
});
it('foca o erro restante quando uma nova validação reduz a lista de erros', async () => {
  vi.useFakeTimers();
  render(
    <FeedbackProvider>
      <Form />
    </FeedbackProvider>,
  );
  fireEvent.click(screen.getByText('Validar'));
  await frame();
  fireEvent.click(screen.getByText('Revalidar estado'));
  await frame();
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Estado' }));
});
