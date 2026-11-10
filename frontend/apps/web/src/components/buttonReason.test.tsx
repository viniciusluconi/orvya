import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Button, IconButton, TextInput } from '@orvya/ui';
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

it('não envia o formulário pelo botão desabilitado com motivo', () => {
  const submit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
  render(<form onSubmit={submit}><Button type="submit" disabled title="Preencha os dados obrigatórios">Salvar</Button></form>);
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  expect(submit).not.toHaveBeenCalled();
});

it('segue com disabled nativo quando não há motivo próprio', () => {
  render(<><Button disabled>Salvar</Button><IconButton label="Excluir" disabled>x</IconButton></>);
  expect((screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Excluir' }) as HTMLButtonElement).disabled).toBe(true);
});


it('preserva a identificação do componente e seus estilos ao adicionar tooltip', () => {
  render(<><Button title="Ajuda de salvar">Salvar</Button><TextInput aria-label="Nome" title="Ajuda do nome" /></>);
  expect(screen.getByRole('button', { name: 'Salvar' }).getAttribute('data-slot')).toBe('button');
  expect(screen.getByRole('textbox', { name: 'Nome' }).getAttribute('data-slot')).toBe('input');
});
