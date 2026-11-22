import { Coachmark } from '@orvya/ui';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import {
  Modal,
  MultiSelectFilter,
  Pagination,
  ProgressBar,
  SearchField,
  Table,
  TextInput,
} from '@orvya/ui';
import { useDebounced } from '@/lib/useDebounced';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('contratos compartilhados da interface', () => {
  it('coachmarks não cobrem ações quando o alvo está oculto ou fora da tela', () => {
    const target = document.createElement('div');
    target.id = 'coach-target';
    document.body.append(target);
    const bounds = vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect());
    const { unmount } = render(
      <Coachmark target="#coach-target" title="Dica" onDismiss={vi.fn()}>
        Ajuda
      </Coachmark>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    bounds.mockReturnValue(new DOMRect(10, 10, 20, 20));
    fireEvent(window, new Event('resize'));
    expect(screen.getByRole('dialog', { name: 'Dica' })).toBeTruthy();
    bounds.mockReturnValue(new DOMRect(-100, 10, 20, 20));
    fireEvent(window, new Event('resize'));
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();
    target.remove();
  });

  it('o filtro só publica a seleção ao aplicar e descarta o rascunho ao cancelar', () => {
    const change = vi.fn();
    render(
      <MultiSelectFilter
        label="Pessoas"
        value={[]}
        options={[{ value: 'ana', label: 'Ana' }]}
        onChange={change}
      />,
    );
    fireEvent.click(screen.getByRole('combobox', { name: /^Pessoas: / }));
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: /^Pessoas: / }));
    fireEvent.change(document.activeElement!, { target: { value: 'ana' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ana' }));
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(screen.getByRole('combobox', { name: /^Pessoas: / }));
    expect(screen.getByRole('checkbox', { name: 'Ana' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ana' }));
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(change).toHaveBeenCalledWith(['ana']);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('o modo imediato preserva valores fora das opções visíveis', () => {
    const change = vi.fn();
    render(
      <MultiSelectFilter
        immediate
        label="Status"
        value={['outra-pagina']}
        options={[{ value: 'ativo', label: 'Ativo' }]}
        onChange={change}
      />,
    );
    fireEvent.click(screen.getByRole('combobox', { name: /^Status: / }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ativo' }));
    expect(change).toHaveBeenCalledWith(['outra-pagina', 'ativo']);
  });

  it('ações e links dentro da linha não disparam a navegação da linha', () => {
    const open = vi.fn();
    const action = vi.fn();
    render(
      <Table
        rows={[{ id: '1' }]}
        rowKey={(r) => r.id}
        onRowClick={open}
        columns={[
          {
            key: 'name',
            header: 'Nome',
            render: () => (
              <a href="#contato" onClick={action}>
                Contato
              </a>
            ),
          },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Contato' }));
    expect(action).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByText('Contato').closest('tr')!, { key: 'Enter' });
    expect(open).toHaveBeenCalledWith({ id: '1' });
  });

  it('o drawer ignora controles ocultos e bloqueia scroll até fechar', () => {
    const close = vi.fn();
    const { unmount } = render(
      <Modal open placement="drawer" title="Detalhe" onClose={close}>
        <TextInput aria-label="Oculto" hidden />
        <TextInput aria-label="Nome" />
      </Modal>,
    );
    const input = screen.getByRole('textbox', { name: 'Nome' });
    const closeButton = screen.getByRole('button', { name: 'Fechar' });
    // O foco inicial fica no painel, sem ativar nenhum controle.
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
    expect(document.body.hasAttribute('data-scroll-locked')).toBe(true);
    // O ciclo de Tab fica dentro do painel e ignora o controle oculto; o fechar abre o ciclo, no cabeçalho.
    act(() => closeButton.focus());
    fireEvent.keyDown(closeButton, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(document.activeElement).toBe(closeButton);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(close).toHaveBeenCalledOnce();
    unmount();
    expect(document.body.hasAttribute('data-scroll-locked')).toBe(false);
  });

  it('a busca composta mantém o valor controlado e as ações acessíveis', () => {
    function View() {
      const [value, setValue] = useState('inicial');
      return (
        <SearchField
          inputLabel="Pesquisar registros"
          value={value}
          onChange={(value) => setValue(value)}
          actions={<button onClick={() => setValue('')}>Limpar</button>}
        />
      );
    }
    render(<View />);
    const input = screen.getByRole('searchbox', { name: 'Pesquisar registros' }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'novo' } });
    expect(input.value).toBe('novo');
    fireEvent.click(screen.getByRole('button', { name: 'Limpar' }));
    expect(input.value).toBe('');
  });

  it('a paginação só aparece com mais de 30 itens e oferece 60 e 100 linhas quando há itens para elas', () => {
    const { container, rerender } = render(<Pagination page={1} pageSize={30} total={30} onPage={vi.fn()} onPageSize={vi.fn()} />);
    expect(container.innerHTML).toBe('');
    rerender(<Pagination page={1} pageSize={30} total={45} onPage={vi.fn()} onPageSize={vi.fn()} />);
    const options = () => {
      fireEvent.click(screen.getByRole('combobox', { name: 'Linhas por página' }));
      const labels = screen.getAllByRole('option').map(option => option.textContent);
      fireEvent.keyDown(screen.getByRole('combobox', { name: 'Linhas por página' }), { key: 'Escape' });
      return labels;
    };
    expect(options()).toEqual(['30 por página', '60 por página']);
    expect(screen.getByRole('status').textContent).toBe('Mostrando 1–30 de 45');
    expect((screen.getByRole('button', { name: 'Página anterior' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Próxima página' }) as HTMLButtonElement).disabled).toBe(false);
    rerender(<Pagination page={2} pageSize={30} total={250} onPage={vi.fn()} onPageSize={vi.fn()} />);
    expect(options()).toEqual(['30 por página', '60 por página', '100 por página']);
    expect(screen.getByRole('button', { name: 'Página 2' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: 'Página 9' })).toBeTruthy();
    rerender(<Pagination page={9} pageSize={30} total={250} onPage={vi.fn()} onPageSize={vi.fn()} />);
    expect((screen.getByRole('button', { name: 'Próxima página' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('o progresso limita valores inválidos e fornece nome acessível', () => {
    const { rerender } = render(<ProgressBar label="Armazenamento" value={140} />);
    expect(screen.getByRole('progressbar', { name: 'Armazenamento' }).getAttribute('aria-valuenow')).toBe(
      '100',
    );
    rerender(<ProgressBar label="Armazenamento" value={NaN} />);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
  });

  it('o debounce cancela buscas antigas e limpa o timer ao desmontar', () => {
    vi.useFakeTimers();
    function View({ value }: { value: string }) {
      return <output>{useDebounced(value, 350)}</output>;
    }
    const { rerender, unmount } = render(<View value="a" />);
    rerender(<View value="ab" />);
    act(() => vi.advanceTimersByTime(200));
    rerender(<View value="abc" />);
    act(() => vi.advanceTimersByTime(200));
    expect(screen.getByRole('status').textContent).toBe('a');
    act(() => vi.advanceTimersByTime(150));
    expect(screen.getByRole('status').textContent).toBe('abc');
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
