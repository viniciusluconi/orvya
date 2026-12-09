import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

/** O jsdom não tem `PointerEvent`: o `pointerType` vai direto no evento, como o navegador o entrega. */
function pointerDown(target: Element, pointerType: 'mouse' | 'touch' | 'pen') {
  const event = createEvent.pointerDown(target, { button: 0 });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  fireEvent(target, event);
}

describe('Select com o controle nativo, a lista do design system e o contrato de formulário', () => {
  it('o clique do mouse abre o menu compartilhado no lugar da lista do navegador, e a escolha grava no select', async () => {
    const change = vi.fn();
    render(
      <form>
        <Select name="type" aria-label="Tipo" defaultValue="c" options={options} onChange={change} />
      </form>,
    );
    const control = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Tipo' });
    expect(control.tagName).toBe('SELECT');
    pointerDown(control, 'mouse');
    // O padrão do mousedown é cancelado: a lista do navegador não abre.
    expect(fireEvent.mouseDown(control, { button: 0 })).toBe(false);
    const menu = await screen.findByRole('menu', { name: 'Tipo' });
    expect(menu.hasAttribute('data-native-select-menu')).toBe(true);
    expect(menu.getAttribute('data-slot')).toBe('dropdown-menu-content');
    const items = within(menu).getAllByRole('menuitemradio');
    expect(items.map((item) => item.textContent)).toEqual(['Água', 'Bloqueada', 'Café', 'Contrato']);
    expect(within(menu).getByRole('menuitemradio', { name: 'Café' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(within(menu).getByRole('menuitemradio', { name: 'Bloqueada' }).hasAttribute('data-disabled')).toBe(
      true,
    );
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Água' }));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(change).toHaveBeenCalledTimes(1);
    expect(control.value).toBe('a');
    expect(new FormData(control.form!).get('type')).toBe('a');
  });

  it('espaço, Enter, F4 e Alt+seta abrem o menu; as letras e as setas ficam com o select; no toque fica a lista do aparelho', async () => {
    render(<Select aria-label="Tipo" defaultValue="a" options={options} />);
    const control = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Tipo' });
    for (const key of ['c', 'ArrowDown', 'End']) expect(fireEvent.keyDown(control, { key })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    for (const event of [{ key: ' ' }, { key: 'Enter' }, { key: 'F4' }, { key: 'ArrowDown', altKey: true }]) {
      expect(fireEvent.keyDown(control, event)).toBe(false);
      expect(await screen.findByRole('menu')).toBeTruthy();
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    }
    for (const pointer of ['touch', 'pen'] as const) {
      pointerDown(control, pointer);
      expect(fireEvent.mouseDown(control, { button: 0 })).toBe(true);
      expect(screen.queryByRole('menu')).toBeNull();
    }
  });

  it('o menu leva o nome do rótulo do Field, e não o da âncora oculta', async () => {
    render(
      <Field label="Situação">
        <Select defaultValue="a" options={options} />
      </Field>,
    );
    const control = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Situação' });
    pointerDown(control, 'mouse');
    fireEvent.mouseDown(control, { button: 0 });
    const menu = await screen.findByRole('menu', { name: 'Situação' });
    expect(menu.getAttribute('aria-labelledby')).toBe(control.getAttribute('aria-labelledby'));
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(control);
  });

  it('preserva valor controlado, nome, erro, FormData e uma única opção vazia', () => {
    const change = vi.fn();
    function Form() {
      const [value, setValue] = useState('c');
      return (
        <form>
          <Field label="Tipo" required error="Obrigatório">
            <Select
              name="type"
              value={value}
              onChange={(event) => {
                change(event.target.value);
                setValue(event.target.value);
              }}
              placeholder="Selecione"
              options={[{ value: '', label: 'Selecione' }, ...options]}
            />
          </Field>
        </form>
      );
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
      return (
        <form onSubmit={handleSubmit(saved)}>
          <Field label="Tipo">
            <Select {...register('type', { required: true })} placeholder="Selecione" options={options} />
          </Field>
          <Button onClick={() => reset()}>Restaurar</Button>
          <Button onClick={() => setValue('type', 'd')}>Atualizar</Button>
          <Button type="submit">Salvar</Button>
        </form>
      );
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
    const view = (disabled: boolean, empty = false) => (
      <form>
        <Select
          ref={ref}
          aria-label="Tipo"
          disabled={disabled}
          defaultValue="a"
          options={empty ? [] : options}
        />
      </form>
    );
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

  it('a instrução fica escondida na lista e o ícone decorativo não altera o nome do campo', () => {
    render(
      <Field label="Tipo">
        <Select
          leadingIcon={<Icon name="user" />}
          placeholderOnly
          placeholder="Selecione um tipo"
          defaultValue="c"
          options={options}
        />
      </Field>,
    );
    const control = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Tipo' });
    expect(Array.from(control.options).find((option) => option.label === 'Selecione um tipo')?.hidden).toBe(
      true,
    );
    expect(control.selectedOptions[0].label).toBe('Café');
    fireEvent.change(control, { target: { value: 'a' } });
    expect(control.selectedOptions[0].label).toBe('Água');
  });

  it('dentro dos filtros, o seletor é o próprio <select> do painel', async () => {
    render(
      <FilterButton title="Filtros da página">
        {() => (
          <Field label="Tipo">
            <Select options={options} />
          </Field>
        )}
      </FilterButton>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Filtrar' }));
    const select = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Tipo' });
    expect(screen.getByRole('dialog', { name: 'Filtros da página' }).contains(select)).toBe(true);
    fireEvent.change(select, { target: { value: 'd' } });
    expect(select.value).toBe('d');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('o cadastro fica num botão ao lado, sem virar opção nem valor do formulário', async () => {
    const create = vi.fn(() => true);
    render(
      <form>
        <Select name="type" aria-label="Tipo" defaultValue="a" options={options} onCreate={create} />
      </form>,
    );
    const control = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Tipo' });
    expect(screen.queryByRole('option', { name: 'Cadastrar novo' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar novo' }));
    expect(create).toHaveBeenCalledExactlyOnceWith('');
    await waitFor(() => expect(document.activeElement).toBe(control));
    expect(new FormData(control.form!).get('type')).toBe('a');
  });

  it('o erro do cadastro aparece abaixo do campo e descreve o seletor', async () => {
    const create = vi.fn(() => {
      throw new Error('Esse nome já existe.');
    });
    render(<Select aria-label="Tipo" defaultValue="a" options={options} onCreate={create} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar novo' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Esse nome já existe.');
    expect(screen.getByRole('combobox', { name: 'Tipo' }).getAttribute('aria-describedby')).toContain(
      alert.id,
    );
  });
});
