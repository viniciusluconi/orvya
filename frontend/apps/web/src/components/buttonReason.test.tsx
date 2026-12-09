import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Button, Dropdown, IconButton, TextInput } from '@orvya/ui';
import { AddButton } from './AddButton';

afterEach(cleanup);

it('mantém focável o botão desabilitado com motivo, sem executar a ação', () => {
  const click = vi.fn();
  render(<AddButton label="Adicionar" disabled title="Escritório em modo somente leitura" onClick={click} />);
  const button = screen.getByRole('button', { name: 'Adicionar' });
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect((button as HTMLButtonElement).disabled).toBe(false);
  button.focus();
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  fireEvent.keyDown(button, { key: 'Enter' });
  expect(click).not.toHaveBeenCalled();
});

it('o motivo permanece alcançável sem que as setas abram um menu desabilitado', () => {
  const renderMenu = (disabled: boolean) => (
    <Dropdown
      items={[{ label: 'Processo' }]}
      trigger={(props) => (
        <Button
          {...props}
          disabled={disabled}
          title={disabled ? 'Escritório em modo somente leitura' : undefined}
        >
          Adicionar
        </Button>
      )}
    />
  );
  const { rerender } = render(renderMenu(true));
  const trigger = screen.getByRole('button', { name: 'Adicionar' });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
  rerender(renderMenu(false));
  fireEvent.keyDown(screen.getByRole('button', { name: 'Adicionar' }), { key: 'ArrowDown' });
  expect(screen.getByRole('menuitem', { name: 'Processo' })).toBeTruthy();
});

it('não envia o formulário pelo botão desabilitado com motivo', () => {
  const submit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
  render(
    <form onSubmit={submit}>
      <Button type="submit" disabled title="Preencha os dados obrigatórios">
        Salvar
      </Button>
    </form>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  expect(submit).not.toHaveBeenCalled();
});

it('segue com disabled nativo quando não há motivo próprio', () => {
  render(
    <>
      <Button disabled>Salvar</Button>
      <IconButton label="Excluir" disabled>
        x
      </IconButton>
    </>,
  );
  expect((screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Excluir' }) as HTMLButtonElement).disabled).toBe(true);
});

it('preserva a identificação do componente e seus estilos ao adicionar tooltip', () => {
  render(
    <>
      <Button title="Ajuda de salvar">Salvar</Button>
      <TextInput aria-label="Nome" title="Ajuda do nome" />
    </>,
  );
  expect(screen.getByRole('button', { name: 'Salvar' }).getAttribute('data-slot')).toBe('button');
  expect(screen.getByRole('textbox', { name: 'Nome' }).getAttribute('data-slot')).toBe('input');
});
