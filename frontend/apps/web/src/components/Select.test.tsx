import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, Field, FilterButton, Icon, Select } from '@orvya/ui';

afterEach(cleanup);
const options = [
  { value: 'a', label: 'Água' },
  { value: 'b', label: 'Bloqueada', disabled: true },
  { value: 'c', label: 'Café' },
  { value: 'd', label: 'Contrato' },
];

describe('Select com lista padronizada e contrato de formulário', () => {
  it('abre a lista do app, ignora opções desabilitadas e envia o valor escolhido', () => {
    const change = vi.fn();
    render(<form><Select name="type" aria-label="Tipo" defaultValue="c" options={options} onChange={change} /></form>);
    const control = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Tipo' });
    fireEvent.click(control);
    const list = screen.getByRole('listbox');
    expect(list.closest('[data-slot="select-content"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: 'Bloqueada' }));
    expect(control.value).toBe('c');
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('option', { name: 'Água' }));
    expect(control.value).toBe('a');
    expect(new FormData(control.form!).get('type')).toBe('a');
    expect(list.isConnected).toBe(false);
    expect(document.body.hasAttribute('data-scroll-locked')).toBe(false);
  });
  it('filtra sem acentos e escolhe pelo teclado preservando o índice original', () => {
    const change = vi.fn();
    render(<Select aria-label="Tipo" defaultValue="a" options={options} onChange={change} />);
    const control = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Tipo' });
    fireEvent.click(control);
    const search = screen.getByRole('combobox', { name: 'Tipo' });
    expect(screen.getAllByRole('combobox')).toEqual([search]);
    expect(screen.getByRole('listbox').querySelector('input')).toBeNull();
    fireEvent.change(search, { target: { value: 'cafe' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option', { name: 'Café' })).toBeTruthy();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(control.value).toBe('c');
    expect(change).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(control);
    fireEvent.click(control);
    fireEvent.change(screen.getByRole('combobox', { name: 'Tipo' }), { target: { value: 'inexistente' } });
    expect(screen.getByText('Nenhuma opção encontrada')).toBeTruthy();
  });

  it('preserva valor controlado, nome, erro, FormData e uma única opção vazia', () => {
    const change = vi.fn();
    function Form() {
      const [value, setValue] = useState('c');
      return <form><Field label="Tipo" required error="Obrigatório"><Select name="type" value={value} onChange={(event) => { change(event.target.value); setValue(event.target.value); }} placeholder="Selecione" options={[{ value: '', label: 'Selecione' }, ...options]} /></Field></form>;
    }
    render(<Form />);
    const control = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Tipo' });
    expect(control.dataset.slot).toBe('native-select');
    expect(screen.getAllByRole('option', { name: 'Selecione' })).toHaveLength(1);
    expect(screen.getByRole<HTMLOptionElement>('option', { name: 'Bloqueada' }).disabled).toBe(true);
    fireEvent.change(control, { target: { value: 'a' } });
    expect(change).toHaveBeenCalledExactlyOnceWith('a');
    expect(new FormData(control.form!).get('type')).toBe('a');
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(control.getAttribute('aria-required')).toBe('true');
  });

  it('preserva register, setValue, reset, envio e foco de erro do React Hook Form', async () => {
    const saved = vi.fn();
    function Form() {
      const { register, handleSubmit, reset, setValue } = useForm({ defaultValues: { type: 'c' } });
      return <form onSubmit={handleSubmit(saved)}><Field label="Tipo"><Select {...register('type', { required: true })} placeholder="Selecione" options={options} /></Field><Button onClick={() => reset()}>Restaurar</Button><Button onClick={() => setValue('type', 'd')}>Atualizar</Button><Button type="submit">Salvar</Button></form>;
    }
    render(<Form />);
    const control = screen.getByRole<HTMLSelectElement>('combobox');
    expect(control.value).toBe('c');
    fireEvent.click(screen.getByText('Atualizar'));
    expect(control.value).toBe('d');
    fireEvent.change(control, { target: { value: 'a' } });
    fireEvent.click(screen.getByText('Salvar'));
    await waitFor(() => expect(saved).toHaveBeenCalledWith({ type: 'a' }, expect.anything()));
    fireEvent.click(screen.getByText('Restaurar'));
    expect(control.value).toBe('c');
    fireEvent.change(control, { target: { value: '' } });
    fireEvent.click(screen.getByText('Salvar'));
    await waitFor(() => expect(document.activeElement).toBe(control));
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it('preserva ref, disabled, opções assíncronas e reset nativo', () => {
    const ref = createRef<HTMLSelectElement>();
    const view = (disabled: boolean, empty = false) => <form><Select ref={ref} aria-label="Tipo" disabled={disabled} defaultValue="a" options={empty ? [] : options} /></form>;
    const { rerender } = render(view(true));
    expect(ref.current?.disabled).toBe(true);
    rerender(view(false, true));
    expect(ref.current?.options.length).toBe(0);
    rerender(view(false));
    fireEvent.change(ref.current!, { target: { value: 'd' } });
    expect(ref.current?.value).toBe('d');
    ref.current!.form!.reset();
    expect(ref.current?.value).toBe('a');
  });

  it('pesquisar não altera a seleção e o ícone decorativo não altera o nome do campo', () => {
    render(<Field label="Tipo"><Select leadingIcon={<Icon name="person" />} placeholderOnly placeholder="Selecione um tipo" defaultValue="c" options={options} /></Field>);
    const control = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Tipo' });
    fireEvent.click(control);
    expect(screen.queryByRole('option', { name: 'Selecione um tipo' })).toBeNull();
    const search = screen.getByRole<HTMLInputElement>('combobox', { name: 'Tipo' });
    fireEvent.change(search, { target: { value: 'agua' } });
    expect(search.value).toBe('agua');
    expect(control.selectedOptions[0].label).toBe('Café');
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(control.selectedOptions[0].label).toBe('Água');
    expect(control.value).toBe('a');
  });

  it('a busca de opções recebe o foco também dentro dos filtros; Escape fecha só a lista', async () => {
    render(<FilterButton title="Filtros da página">{() => <Field label="Tipo"><Select options={options} /></Field>}</FilterButton>);
    fireEvent.click(screen.getByRole('button', { name: 'Filtrar' }));
    const select = screen.getByRole('combobox', { name: 'Tipo' });
    fireEvent.click(select);
    const search = await screen.findByRole('combobox', { name: 'Tipo' });
    await waitFor(() => expect(document.activeElement).toBe(search));
    fireEvent.keyDown(search, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Filtros da página' }).contains(select)).toBe(true);
    expect(document.activeElement).toBe(select);
  });

  it('as setas pulam a opção desabilitada e alcançam o cadastro sem enviá-lo como valor', async () => {
    const create = vi.fn(() => true);
    render(<form><Select name="type" aria-label="Tipo" defaultValue="a" options={options} onCreate={create} /></form>);
    const control = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Tipo' });
    fireEvent.click(control);
    const search = screen.getByRole('combobox', { name: 'Tipo' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(search.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'Café' }).id);
    fireEvent.keyDown(search, { key: 'End' });
    expect(search.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'Cadastrar novo' }).id);
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(create).toHaveBeenCalledExactlyOnceWith('');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(new FormData(control.form!).get('type')).toBe('a');
    expect(document.activeElement).toBe(control);
  });
});
