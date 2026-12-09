import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { Autocomplete, type AcOption } from '@orvya/ui';

afterEach(cleanup);

const options: AcOption[] = [
  { id: 'a', label: 'Ana' },
  { id: 'b', label: 'Bruno' },
];

it('permite trocar e limpar a seleção pela lista de opções', async () => {
  const change = vi.fn();
  const load = vi.fn().mockResolvedValue(options);
  function Picker() {
    const [value, setValue] = useState<AcOption | null>(options[0]);
    return (
      <Autocomplete
        aria-label="Cliente"
        value={value}
        load={load}
        onChange={(option) => {
          change(option);
          setValue(option);
        }}
      />
    );
  }
  render(<Picker />);
  const input = screen.getByRole<HTMLInputElement>('combobox', { name: 'Cliente' });
  expect(input.value).toBe('Ana');
  expect(screen.queryByRole('button', { name: 'Limpar seleção' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Mostrar opções' }));
  await screen.findByRole('option', { name: 'Bruno' });
  expect(load).toHaveBeenCalledWith('');
  expect(change).not.toHaveBeenCalled();
  const editor = screen.getByRole<HTMLInputElement>('combobox', { name: 'Cliente' });
  expect(screen.getAllByRole('combobox')).toEqual([editor]);
  expect(editor.closest('[data-slot="select-content"]')).toBeTruthy();
  fireEvent.change(editor, { target: { value: 'Br' } });
  expect(editor.value).toBe('Br');
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('option', { name: /Br\s*uno/ }));
  expect(input.value).toBe('Bruno');
  expect(change).toHaveBeenCalledExactlyOnceWith(options[1]);
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(document.activeElement).toBe(input);
  fireEvent.click(screen.getByRole('button', { name: 'Mostrar opções' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Limpar seleção' }));
  expect(input.value).toBe('');
  expect(change).toHaveBeenLastCalledWith(null);
  expect(document.activeElement).toBe(input);
});

it('o chevron respeita o mínimo de caracteres e fecha a lista sem alterar o valor', async () => {
  const load = vi.fn().mockResolvedValue(options);
  const change = vi.fn();
  render(<Autocomplete aria-label="Cliente" value={null} onChange={change} load={load} minChars={2} />);
  fireEvent.click(screen.getByRole('button', { name: 'Mostrar opções' }));
  expect(screen.getByText('Digite para pesquisar')).toBeTruthy();
  expect(load).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('combobox', { name: 'Cliente' }), { target: { value: 'Br' } });
  expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'Cliente' }).value).toBe('Br');
  await screen.findByRole('option', { name: /Br\s*uno/ });
  expect(load).toHaveBeenCalledExactlyOnceWith('Br');
  fireEvent.click(screen.getByRole('button', { name: 'Fechar opções' }));
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(change).not.toHaveBeenCalled();
});

it('não abre a lista de um campo desabilitado', () => {
  const load = vi.fn().mockResolvedValue(options);
  render(<Autocomplete aria-label="Cliente" value={null} onChange={vi.fn()} load={load} disabled />);
  const trigger = screen.getByRole<HTMLButtonElement>('button', { name: 'Mostrar opções' });
  expect(trigger.disabled).toBe(true);
  fireEvent.click(trigger);
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(load).not.toHaveBeenCalled();
});

it.each(['Enter', ' '])('abre o seletor pelo teclado com %s sem submeter o formulário', async (key) => {
  const load = vi.fn().mockResolvedValue(options);
  const change = vi.fn();
  render(<Autocomplete aria-label="Cliente" value={null} onChange={change} load={load} />);
  const input = screen.getByRole('combobox', { name: 'Cliente' });
  input.focus();
  expect(fireEvent.keyDown(input, { key })).toBe(false);
  expect(await screen.findByRole('option', { name: 'Ana' })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Cliente' }));
  expect(change).not.toHaveBeenCalled();
});
