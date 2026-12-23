import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { Button, TextInput, Tooltip } from '@orvya/ui';

afterEach(cleanup);

it('o botão que passa a explicar por que está desabilitado continua com o foco', () => {
  function Restore() {
    const [clean, setClean] = useState(false);
    return (
      <>
        <Button
          disabled={clean}
          title={clean ? 'Nenhum filtro alterado para restaurar.' : undefined}
          onClick={() => setClean(true)}
        >
          Restaurar padrão
        </Button>
        <button type="button" onClick={() => setClean(false)}>
          Alterar
        </button>
      </>
    );
  }
  render(<Restore />);
  const button = screen.getByRole('button', { name: 'Restaurar padrão' });
  act(() => button.focus());
  fireEvent.click(button);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(button.isConnected).toBe(true);
  expect(document.activeElement).toBe(button);
  // A dica some e o botão segue o mesmo, com o foco.
  fireEvent.click(screen.getByRole('button', { name: 'Alterar' }));
  expect(button.getAttribute('aria-disabled')).toBeNull();
  expect(document.activeElement).toBe(button);
});

it('sem texto, a dica não abre nem muda o elemento', () => {
  const Field = ({ title }: { title?: string }) => (
    <TextInput aria-label="Nome" aria-describedby="ajuda" title={title} />
  );
  const { rerender } = render(<Field />);
  const field = screen.getByRole('textbox', { name: 'Nome' });
  const attributes = () => field.getAttributeNames().sort().join();
  const before = attributes();
  expect(before).not.toContain('data-state');
  act(() => field.focus());
  fireEvent.pointerMove(field, { pointerType: 'mouse' });
  expect(screen.queryByRole('tooltip')).toBeNull();
  expect(field.getAttribute('aria-describedby')).toBe('ajuda');
  expect(attributes()).toBe(before);
  // A dica que chega com o campo já em foco não salta sobre a digitação, e o campo é o mesmo.
  rerender(<Field title="Ajuda do nome" />);
  expect(document.activeElement).toBe(field);
  expect(screen.queryByRole('tooltip')).toBeNull();
  act(() => field.blur());
  act(() => field.focus());
  expect(screen.getByRole('tooltip').textContent).toContain('Ajuda do nome');
});

it('passar por um botão sem dica não fecha a dica de fora', () => {
  render(
    <Tooltip content="Linha inteira">
      <div data-testid="linha">
        <Button>Abrir</Button>
      </div>
    </Tooltip>,
  );
  fireEvent.pointerMove(screen.getByTestId('linha'), { pointerType: 'mouse' });
  return screen.findByRole('tooltip').then(() => {
    fireEvent.pointerMove(screen.getByRole('button', { name: 'Abrir' }), { pointerType: 'mouse' });
    expect(screen.getByRole('tooltip').textContent).toContain('Linha inteira');
  });
});
