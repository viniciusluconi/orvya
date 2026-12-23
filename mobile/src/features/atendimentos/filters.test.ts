import { appliedLabels, filterCount, filtersOfView, isFiltering, NO_FILTERS, queryOf } from './filters';

const tagName = (id: string) => ({ t1: 'Urgente', t2: 'Retorno' })[id] ?? '';
const labelsOf = (changes: Partial<typeof NO_FILTERS>) =>
  appliedLabels({ ...NO_FILTERS, ...changes }, tagName);

describe('filtros dos atendimentos', () => {
  test('a consulta só leva o que filtra', () => {
    expect(queryOf(NO_FILTERS)).toEqual({
      q: '',
      status: 'ACTIVE',
      waitingOn: null,
      from: null,
      to: null,
      clientId: undefined,
      tagIds: '',
      mine: null,
    });
    expect(
      queryOf({
        ...NO_FILTERS,
        status: 'ALL',
        waitingOn: 'NONE',
        client: { id: 'c1', label: 'Marina Prates' },
        tagIds: ['t1', 't2'],
        mine: true,
      }),
    ).toMatchObject({ status: 'ALL', waitingOn: 'NONE', clientId: 'c1', tagIds: 't1,t2', mine: true });
  });

  test('uma visão salva no web abre com os mesmos filtros', () => {
    expect(
      filtersOfView({
        q: 'contrato',
        status: 'CLOSED',
        waitingOn: 'CLIENT',
        clientId: 'c1',
        clientName: 'Marina Prates',
        from: '2026-01-01',
        tagIds: 't1,t2',
        mine: 'true',
        cols: 'resp',
      }),
    ).toEqual({
      q: 'contrato',
      status: 'CLOSED',
      waitingOn: 'CLIENT',
      client: { id: 'c1', label: 'Marina Prates' },
      from: '2026-01-01',
      to: null,
      tagIds: ['t1', 't2'],
      mine: true,
    });
    expect(filtersOfView({})).toEqual(NO_FILTERS);
    // Um valor que esta versão do app não conhece não derruba a lista.
    expect(filtersOfView({ status: 'OUTRA', waitingOn: 'X' })).toEqual(NO_FILTERS);
  });

  test('a situação padrão aparece como filtro, e tirá-la mostra todos', () => {
    const [status] = labelsOf({});
    expect(status).toEqual({ key: 'status', label: 'Situação: Ativos', without: { status: 'ALL' } });
    expect(labelsOf({ status: 'ALL' })).toEqual([]);
  });

  test('cada filtro tem o texto do web', () => {
    const text = (changes: Partial<typeof NO_FILTERS>) =>
      labelsOf({ status: 'ALL', ...changes }).map(({ label }) => label);
    expect(text({ from: '2026-12-01', to: '2026-12-10' })).toEqual(['Criados de 01/12/2026 a 10/12/2026']);
    expect(text({ from: '2026-12-01' })).toEqual(['Criados a partir de 01/12/2026']);
    expect(text({ to: '2026-12-10' })).toEqual(['Criados até 10/12/2026']);
    expect(text({ client: { id: 'c1', label: 'Marina Prates' } })).toEqual(['Cliente: Marina Prates']);
    expect(text({ waitingOn: 'NONE' })).toEqual(['Sem espera']);
    expect(text({ tagIds: ['t1', 't2'] })).toEqual(['Etiqueta: Urgente', 'Etiqueta: Retorno']);
  });

  test('tirar uma etiqueta mantém as outras, e juntas contam como um filtro', () => {
    const labels = labelsOf({ tagIds: ['t1', 't2'] });
    expect(labels[1].without).toEqual({ tagIds: ['t2'] });
    expect(filterCount(labels)).toBe(2);
  });

  test('"Meus atendimentos" e a pesquisa também restringem a lista', () => {
    expect(isFiltering(NO_FILTERS)).toBe(false);
    expect(isFiltering({ ...NO_FILTERS, mine: true })).toBe(true);
    expect(isFiltering({ ...NO_FILTERS, q: 'x' })).toBe(true);
  });
});
