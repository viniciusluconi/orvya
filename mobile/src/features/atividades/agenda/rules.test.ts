import { setTimeZone } from '@/lib/format';
import { activity, event } from '../../../../test/dados/atividades';
import {
  byDay,
  CLEARED,
  clockAt,
  layoutDay,
  periodLabel,
  queryOf,
  rangeOf,
  requestOf,
  savedFilters,
  stepped,
  type AgendaState,
} from './rules';

const TODAY = '2026-12-22';
const state = (changes: Partial<AgendaState> = {}): AgendaState => ({
  view: 'semana',
  day: TODAY,
  range: null,
  overdue: false,
  filters: CLEARED,
  visiting: false,
  ...changes,
});

afterEach(() => setTimeZone());

describe('período', () => {
  it('vai do domingo ao sábado, cobre as semanas do mês e, na lista, o mês', () => {
    expect(rangeOf(state())).toEqual({ from: '2026-12-20', to: '2026-12-26' });
    expect(rangeOf(state({ view: 'mes' }))).toEqual({ from: '2026-11-29', to: '2027-01-02' });
    expect(rangeOf(state({ view: 'lista' }))).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(rangeOf(state({ view: 'lista', overdue: true }))).toBeNull();
  });

  it('tem os textos do web', () => {
    expect(periodLabel(state(), TODAY)).toBe('20/12 – 26/12/2026');
    expect(periodLabel(state({ view: 'mes' }), TODAY)).toBe('Dezembro de 2026');
    expect(periodLabel(state({ view: 'lista', overdue: true }), TODAY)).toBe('Atividades atrasadas');
    const day = (iso: string) => state({ view: 'lista', range: { from: iso, to: iso } });
    expect(periodLabel(day(TODAY), TODAY)).toBe('Hoje, 22 de dezembro de 2026');
    expect(periodLabel(day('2026-12-24'), TODAY)).toBe('24 de dezembro de 2026');
  });

  it('anda uma semana, um mês ou o tamanho do período escolhido', () => {
    expect(stepped(state(), 1, TODAY)).toEqual({ day: '2026-12-29' });
    expect(stepped(state({ view: 'mes' }), 1, TODAY)).toEqual({ day: '2027-01-01' });
    expect(stepped(state({ view: 'mes', day: '2027-01-01' }), -1, TODAY)).toEqual({ day: TODAY });
    expect(
      stepped(state({ view: 'lista', range: { from: '2026-12-22', to: '2026-12-28' } }), 1, TODAY),
    ).toEqual({ day: '2026-12-29', range: { from: '2026-12-29', to: '2027-01-04' } });
  });
});

describe('consulta', () => {
  it('envia só os filtros que mudam o padrão', () => {
    expect(queryOf(state())).toEqual({
      view: 'calendar',
      from: '2026-12-20',
      to: '2026-12-26',
      status: 'OPEN',
      types: null,
      people: null,
      roles: null,
    });
    expect(
      queryOf(
        state({
          filters: {
            people: ['u1', 'u2'],
            roles: ['RESPONSIBLE'],
            types: ['TASK', 'DEADLINE'],
            status: 'ALL',
          },
        }),
      ),
    ).toMatchObject({ status: null, types: 'TASK,DEADLINE', people: 'u1,u2', roles: 'RESPONSIBLE' });
  });

  it('nas atrasadas, não limita a data e mantém pessoas e tipos', () => {
    const filters = { ...CLEARED, people: ['u1'], status: 'DONE' as const };
    expect(queryOf(state({ view: 'lista', overdue: true, filters }))).toMatchObject({
      from: null,
      to: null,
      status: 'OVERDUE',
      people: 'u1',
    });
  });

  it('em outro fuso, pede um dia a mais de cada lado e descarta o que sobra', () => {
    setTimeZone('America/Manaus');
    expect(queryOf(state())).toMatchObject({ from: '2026-12-19', to: '2026-12-27' });
    // 0h30 de domingo em Brasília ainda é sábado em Manaus: fora da semana da pessoa.
    const outside = event({ id: 'fora', startAt: '2026-12-20T03:30:00.000Z', dueDate: '2026-12-20' });
    const days = byDay([outside, activity()], { from: '2026-12-20', to: '2026-12-26' });
    expect([...days.keys()]).toEqual(['2026-12-22']);
  });
});

describe('endereço e preferências', () => {
  it('entende os atalhos e ignora o que não faz sentido', () => {
    expect(requestOf({ situacao: 'atrasadas' })).toEqual({ view: 'lista', overdue: true });
    expect(requestOf({ de: '2026-12-22', ate: '2026-12-28' })).toEqual({
      view: 'lista',
      day: '2026-12-22',
      range: { from: '2026-12-22', to: '2026-12-28' },
    });
    expect(requestOf({ visao: 'mes', dia: '2027-02-10' })).toEqual({ view: 'mes', day: '2027-02-10' });
    expect(requestOf({ visao: 'ano', dia: '2026-02-31', de: '2026-12-28', ate: '2026-12-01' })).toBeNull();
    expect(requestOf({})).toBeNull();
  });

  it('voltam ao padrão com um valor estranho guardado', () => {
    expect(savedFilters(undefined)).toEqual(CLEARED);
    expect(savedFilters({ filters: { types: ['ERRADO'], status: 'DONE', people: [1] } })).toEqual({
      ...CLEARED,
      status: 'DONE',
    });
  });
});

describe('grade do dia', () => {
  const at = (id: string, from: string, to: string | null) =>
    event({
      id,
      startAt: `2026-12-22T${from}:00.000Z`,
      endAt: to && `2026-12-${to}:00.000Z`,
    });

  it('divide a largura só entre os que se sobrepõem', () => {
    const { slots } = layoutDay([
      at('a', '12:00', '22T13:00'),
      at('b', '12:30', null),
      at('c', '13:00', '22T13:45'),
      at('d', '18:00', '22T18:10'),
      activity(),
    ]);
    expect(
      slots.map(({ activity: item, start, end, column, columns }) => [item.id, start, end, column, columns]),
    ).toEqual([
      ['a', 540, 600, 0, 2],
      ['b', 570, 630, 1, 2],
      ['c', 600, 645, 0, 2],
      // Dez minutos ocupam meia hora, para caber o toque.
      ['d', 900, 930, 0, 1],
    ]);
  });

  it('para na meia-noite o que termina no dia seguinte', () => {
    const { slots } = layoutDay([at('a', '01:00', '22T05:00')].map((item) => ({ ...item })));
    expect(slots[0]).toMatchObject({ start: 1320, end: 1440 });
  });

  it('no fim da noite, o bloco sobe para caber inteiro antes da meia-noite', () => {
    const late = (id: string, startAt: string, endAt: string | null) =>
      event({ id, startAt: `2026-12-23T${startAt}:00.000Z`, endAt: endAt && `2026-12-23T${endAt}:00.000Z` });
    // 23:45, 23:59 e 23:40 em Brasília.
    const { slots } = layoutDay([
      late('a', '02:45', '03:15'),
      late('b', '02:59', '03:29'),
      late('c', '02:40', null),
    ]);
    expect(slots.map(({ start, end }) => [start, end])).toEqual([
      [1410, 1440],
      [1410, 1440],
      [1410, 1440],
    ]);
    // Dividem a largura, para nenhum esconder o outro.
    expect(slots.map(({ column, columns }) => [column, columns])).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
    ]);
  });

  it('numa coluna estreita, a hora lotada mostra só a primeira', () => {
    const items = [
      at('a', '12:00', null),
      at('b', '12:15', null),
      at('c', '12:30', null),
      at('d', '15:00', null),
      at('e', '15:30', null),
    ];
    const { slots, hidden } = layoutDay(items, 2, 1);
    expect(slots.map(({ activity: item }) => item.id)).toEqual(['a', 'd', 'e']);
    expect(hidden).toEqual([{ hour: 9, count: 2 }]);
  });

  it('mostra quatro por hora e conta as demais', () => {
    const { slots, hidden } = layoutDay(
      Array.from({ length: 6 }, (_, index) => at(`x${index}`, '12:00', '22T12:30')),
    );
    expect(slots).toHaveLength(4);
    expect(hidden).toEqual([{ hour: 9, count: 2 }]);
  });

  it('arredonda o toque a cada 15 minutos, dentro do dia', () => {
    expect(clockAt(857)).toBe('14:15');
    expect(clockAt(-20)).toBe('00:00');
    expect(clockAt(1439)).toBe('23:45');
  });
});
