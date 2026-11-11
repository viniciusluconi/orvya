import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { BulkBar, DataTable, TablePagination, type DataColumn, type DataTableProps } from './DataTable';
import { ClearFilters, SearchInput } from './FilterBar';
import { useListParams } from './useListParams';

afterEach(cleanup);

interface Office { id: string; name: string; plan: string; deleted?: boolean }
const OFFICES: Office[] = [
  { id: 'a', name: 'Alves Advocacia', plan: 'Smart' },
  { id: 'b', name: 'Barros & Lima', plan: 'Essencial' },
  { id: 'c', name: 'Costa Advogados', plan: 'Smart', deleted: true },
];
const COLUMNS: DataColumn<Office>[] = [
  { key: 'name', header: 'Escritório', sortKey: 'name', render: (o) => o.name },
  { key: 'plan', header: 'Plano', render: (o) => o.plan },
  { key: 'createdAt', header: 'Cadastro', sortKey: 'createdAt', align: 'right', render: () => '01/11/2026' },
];
const DEFAULT_SORT = { key: 'createdAt', dir: 'desc' } as const;

function Location() {
  const location = useLocation();
  return <output aria-label="Endereço">{location.search}</output>;
}

/** Listagem como nas telas do painel: filtros, ordenação e página na URL; seleção da página para ações em lote. */
function Listing({ total = 75, rows = OFFICES, ...props }: { total?: number; /** `null`: ainda não carregou. */ rows?: Office[] | null } & Omit<Partial<DataTableProps<Office>>, 'rows'>) {
  const list = useListParams(['q', 'status'] as const, { defaultSort: DEFAULT_SORT });
  const [selected, setSelected] = useState<string[]>([]);
  return (
    <>
      <SearchInput value={list.filters.q} placeholder="Nome do escritório" onChange={(q) => list.setFilter({ q })} />
      <button type="button" onClick={() => list.setFilter({ status: 'TRIAL' })}>Só em avaliação</button>
      <ClearFilters visible={list.hasFilters} onClear={list.clear} />
      <BulkBar count={selected.length} onClear={() => setSelected([])}><button type="button">Suspender</button></BulkBar>
      <DataTable<Office>
        caption="Escritórios"
        columns={COLUMNS}
        rows={rows ?? undefined}
        rowKey={(o) => o.id}
        sort={list.sort}
        onSort={list.setSort}
        selection={{ selected, onChange: setSelected, isSelectable: (o) => !o.deleted, rowLabel: (o) => o.name }}
        muted={(o) => !!o.deleted}
        empty={{ title: 'Nenhum escritório encontrado', description: 'Ajuste a busca ou os filtros.' }}
        {...props}
      />
      <TablePagination page={list.page} pageSize={list.pageSize} total={total} onPage={list.setPage} onPageSize={list.setPageSize} />
      <output aria-label="Consulta">{JSON.stringify(list.apiQuery)}</output>
      <Location />
    </>
  );
}

function renderListing(entry = '/superadmin/accounts', props: Parameters<typeof Listing>[0] = {}) {
  return render(<MemoryRouter initialEntries={[entry]}><FeedbackProvider><Listing {...props} /></FeedbackProvider></MemoryRouter>);
}

const address = () => new URLSearchParams(screen.getByLabelText('Endereço').textContent ?? '');
const query = () => JSON.parse(screen.getByLabelText('Consulta').textContent ?? '{}') as Record<string, string>;
const header = (name: string) => screen.getByRole('columnheader', { name: new RegExp(`^${name}`) });

describe('listagens do painel: ordenação', () => {
  it('parte da ordenação padrão e alterna a coluna entre crescente e decrescente, refletindo na URL e na consulta', () => {
    renderListing('/superadmin/accounts?page=3');
    expect(header('Cadastro').getAttribute('aria-sort')).toBe('descending');
    expect(query()).toEqual({ page: '3', pageSize: '30', sort: 'createdAt:desc' });
    // Coluna sem chave de ordenação não vira botão.
    expect(within(header('Plano')).queryByRole('button')).toBeNull();
    fireEvent.click(within(header('Escritório')).getByRole('button', { name: /clique para ordenar/ }));
    expect(address().get('sort')).toBe('name:asc');
    // Mudar a ordenação volta à primeira página.
    expect(address().get('page')).toBeNull();
    expect(header('Escritório').getAttribute('aria-sort')).toBe('ascending');
    expect(header('Cadastro').getAttribute('aria-sort')).toBeNull();
    fireEvent.click(within(header('Escritório')).getByRole('button', { name: /ordem crescente/ }));
    expect(address().get('sort')).toBe('name:desc');
    expect(header('Escritório').getAttribute('aria-sort')).toBe('descending');
    expect(query()).toMatchObject({ page: '1', sort: 'name:desc' });
  });

  it('lê a ordenação de um link compartilhado', () => {
    renderListing('/superadmin/accounts?sort=name:desc');
    expect(header('Escritório').getAttribute('aria-sort')).toBe('descending');
    expect(query().sort).toBe('name:desc');
  });
});

describe('listagens do painel: paginação e filtros', () => {
  it('pagina pelas setas e troca a quantidade por página voltando ao início', () => {
    renderListing('/superadmin/accounts?page=2');
    const pagination = within(screen.getByRole('navigation', { name: 'Paginação' }));
    expect(pagination.getByRole('status').textContent).toBe('Página 2 de 3 · 75 resultado(s)');
    fireEvent.click(pagination.getByRole('button', { name: 'Próxima página' }));
    expect(address().get('page')).toBe('3');
    expect(pagination.getByRole('button', { name: 'Próxima página' })).toHaveProperty('disabled', true);
    fireEvent.click(pagination.getByRole('button', { name: 'Página anterior' }));
    fireEvent.click(pagination.getByRole('button', { name: 'Página anterior' }));
    // A primeira página não fica na URL.
    expect(address().get('page')).toBeNull();
    expect(pagination.getByRole('button', { name: 'Página anterior' })).toHaveProperty('disabled', true);
    fireEvent.click(pagination.getByRole('button', { name: 'Próxima página' }));
    fireEvent.change(pagination.getByRole('combobox', { name: 'Resultados por página' }), { target: { value: '60' } });
    expect(address().get('pageSize')).toBe('60');
    expect(address().get('page')).toBeNull();
    expect(pagination.getByRole('status').textContent).toBe('Página 1 de 2 · 75 resultado(s)');
    expect(query()).toMatchObject({ page: '1', pageSize: '60' });
  });

  it('não oferece a troca de tamanho quando tudo cabe em uma página', () => {
    renderListing('/superadmin/accounts', { total: 3 });
    const pagination = within(screen.getByRole('navigation', { name: 'Paginação' }));
    expect(pagination.queryByRole('combobox', { name: 'Resultados por página' })).toBeNull();
    expect(pagination.getByRole('status').textContent).toBe('Página 1 de 1 · 3 resultado(s)');
    expect(pagination.getByRole('button', { name: 'Próxima página' })).toHaveProperty('disabled', true);
  });

  it('aplica a busca, volta à primeira página e limpa só os filtros', () => {
    renderListing('/superadmin/accounts?tab=offices&page=2&pageSize=60&sort=name:asc');
    expect(screen.queryByRole('button', { name: 'Limpar filtros' })).toBeNull();
    const search = screen.getByRole('searchbox', { name: 'Nome do escritório' });
    fireEvent.change(search, { target: { value: 'a' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    // Termos de uma letra não são enviados.
    expect(address().get('q')).toBeNull();
    fireEvent.change(search, { target: { value: '  silva ' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(address().get('q')).toBe('silva');
    expect(address().get('page')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Só em avaliação' }));
    expect(query()).toEqual({ q: 'silva', status: 'TRIAL', page: '1', pageSize: '60', sort: 'name:asc' });
    fireEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }));
    expect(address().get('q')).toBeNull();
    expect(address().get('status')).toBeNull();
    // Aba, tamanho e ordenação não são filtros e continuam.
    expect(address().get('tab')).toBe('offices');
    expect(address().get('pageSize')).toBe('60');
    expect(address().get('sort')).toBe('name:asc');
    expect(screen.queryByRole('button', { name: 'Limpar filtros' })).toBeNull();
    expect((search as HTMLInputElement).value).toBe('');
  });
});

describe('listagens do painel: seleção para ações em lote', () => {
  it('seleciona as linhas da página, exceto as que não aceitam a ação', () => {
    renderListing();
    const all = screen.getByRole('checkbox', { name: 'Selecionar todos desta página' });
    expect(screen.getByRole('checkbox', { name: 'Selecionar Costa Advogados' })).toHaveProperty('disabled', true);
    expect(screen.getByText('Costa Advogados').closest('tr')!.className).toContain('opacity-60');
    fireEvent.click(all);
    expect(all.getAttribute('aria-checked')).toBe('true');
    expect(within(screen.getByRole('region', { name: 'Ações em lote' })).getByText('2 selecionado(s)')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Selecionar Costa Advogados' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('Alves Advocacia').closest('tr')!.getAttribute('data-state')).toBe('selected');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar Barros & Lima' }));
    expect(all.getAttribute('aria-checked')).toBe('mixed');
    expect(screen.getByText('1 selecionado(s)')).toBeTruthy();
    fireEvent.click(all);
    expect(screen.getByText('2 selecionado(s)')).toBeTruthy();
    fireEvent.click(all);
    expect(all.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('region', { name: 'Ações em lote' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar Alves Advocacia' }));
    fireEvent.click(screen.getByRole('button', { name: 'Limpar seleção' }));
    expect(screen.queryByRole('region', { name: 'Ações em lote' })).toBeNull();
  });

  it('abre a linha pelo clique e pelo teclado, sem disparar ao usar os controles dela', () => {
    const onRowClick = vi.fn();
    const onMenu = vi.fn();
    renderListing('/superadmin/accounts', {
      onRowClick,
      rowLabel: (o) => `Abrir ${o.name}`,
      rowMenuLabel: (o) => `Ações para ${o.name}`,
      rowMenu: (o) => [{ label: 'Suspender', onClick: () => onMenu(o.id) }],
    });
    fireEvent.click(screen.getByText('Alves Advocacia'));
    expect(onRowClick).toHaveBeenLastCalledWith(OFFICES[0]);
    fireEvent.keyDown(screen.getByRole('row', { name: 'Abrir Barros & Lima' }), { key: 'Enter' });
    expect(onRowClick).toHaveBeenLastCalledWith(OFFICES[1]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar Alves Advocacia' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ações para Alves Advocacia' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Suspender' }));
    expect(onMenu).toHaveBeenCalledWith('a');
    expect(onRowClick).toHaveBeenCalledTimes(2);
  });
});

describe('listagens do painel: estados', () => {
  it('mostra o estado vazio próprio no lugar da tabela', () => {
    renderListing('/superadmin/accounts', { rows: [] });
    expect(screen.getByRole('heading', { name: 'Nenhum escritório encontrado' })).toBeTruthy();
    expect(screen.getByText('Ajuste a busca ou os filtros.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('enquanto carrega, mostra a tabela ocupada sem linhas e sem permitir selecionar', () => {
    renderListing('/superadmin/accounts', { rows: null, loading: true });
    const region = screen.getByRole('region', { name: 'Escritórios' });
    expect(region.getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText('Alves Advocacia')).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Selecionar todos desta página' })).toHaveProperty('disabled', true);
    expect(screen.queryByRole('heading', { name: 'Nenhum escritório encontrado' })).toBeNull();
  });

  it('troca a tabela pelo erro com nova tentativa e mantém as linhas já carregadas ao falhar uma atualização', () => {
    const onRetry = vi.fn();
    const view = renderListing('/superadmin/accounts', { rows: null, error: new Error('Falha de rede'), onRetry });
    expect(screen.getByText('Não foi possível carregar os dados.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(onRetry).toHaveBeenCalledOnce();
    view.rerender(<MemoryRouter initialEntries={['/superadmin/accounts']}><FeedbackProvider><Listing error={new Error('Falha de rede')} refreshing /></FeedbackProvider></MemoryRouter>);
    expect(screen.getByText('Alves Advocacia')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Escritórios' }).getAttribute('aria-busy')).toBe('true');
  });
});
