import { expense, honorary, RECEIVED, SUCCESS } from '../../../test/dados/cobrancas';
import {
  changesOf,
  expenseBody,
  expenseProblems,
  expenseValuesOf,
  honoraryBody,
  honoraryProblems,
  honoraryValuesOf,
  isOpen,
  nextInstallment,
  problemLabels,
  statusOf,
  type HonoraryLine,
  type HonoraryValues,
} from './rules';

const values = (changes: Partial<HonoraryValues> = {}): HonoraryValues => ({
  ...honoraryValuesOf(honorary()),
  ...changes,
});

test('a mesma situação muda de gênero conforme o tipo', () => {
  expect(statusOf('honoraries', 'BILLED')).toEqual({ label: 'Faturado', tone: 'info' });
  expect(statusOf('expenses', 'BILLED')).toEqual({ label: 'Faturada', tone: 'info' });
  expect(statusOf('expenses', 'NOVA_SITUACAO')).toEqual({ label: '—', tone: 'neutral' });
});

test('só o que ainda não foi faturado pode mudar', () => {
  expect(isOpen(honorary())).toBe(true);
  expect(isOpen(SUCCESS)).toBe(true);
  expect(isOpen(RECEIVED)).toBe(false);
  // A fatura pode ter sido criada antes de a situação chegar à tela.
  expect(isOpen(honorary({ billId: 'f-9' }))).toBe(false);
  expect(isOpen(expense({ status: 'ADVANCED', kind: 'ADVANCE' }))).toBe(true);
});

describe('a parcela seguinte', () => {
  const line = { dueDate: '2027-01-31', value: '100.00', description: 'Mensal', recurringMonthly: true };
  /** Vencimentos de `count` parcelas criadas em seguida. */
  const add = (lines: (typeof line)[], count: number) => {
    const all: HonoraryLine[] = [...lines];
    for (let index = 0; index < count; index++) all.push(nextInstallment(all));
    return all.map(({ dueDate }) => dueDate);
  };

  test('repete o valor e a descrição um mês depois, sem a repetição mensal', () => {
    expect(nextInstallment([line])).toEqual({ ...line, dueDate: '2027-02-28', recurringMonthly: false });
  });

  test('volta ao dia da primeira depois de um mês mais curto', () => {
    expect(add([line], 4)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
    // Também com uma parcela retirada do meio.
    expect(add([line, { ...line, dueDate: '2027-04-30' }], 1)).toContain('2027-05-31');
  });

  test('segue a última quando a pessoa mudou o dia dela', () => {
    expect(add([line, { ...line, dueDate: '2027-02-10' }], 2).slice(2)).toEqual(['2027-03-10', '2027-04-10']);
  });
});

describe('conferência', () => {
  test('mostra de uma vez tudo o que falta no honorário de valor fixo', () => {
    const problems = honoraryProblems(
      values({
        link: null,
        client: null,
        responsibleId: null,
        items: [{ dueDate: null, value: null, description: ' ', recurringMonthly: false }],
      }),
    );
    expect(problems).toEqual({
      matterId: 'Obrigatório',
      clientId: 'Obrigatório',
      responsibleId: 'Obrigatório',
      'items.0.dueDate': 'Obrigatório',
      'items.0.value': 'Obrigatório',
      'items.0.description': 'Obrigatório',
    });
    expect(problemLabels(problems)).toEqual([
      'Processo ou atendimento',
      'Cliente',
      'Responsável',
      'Vencimento',
      'Valor',
      'Descrição',
    ]);
  });

  test('confere o percentual do honorário por êxito', () => {
    const success = (successPct: string) =>
      honoraryProblems(values({ success: true, successPct, description: 'Acordo' })).successPct;
    expect(success('')).toBe('Obrigatório');
    expect(success('0')).toBe('Informe o percentual');
    expect(success('101')).toBe('Percentual inválido');
    expect(success('1,,5')).toBe('Percentual inválido');
    expect(success('12,5')).toBeUndefined();
  });

  test('valor zerado não passa', () => {
    const [line] = values().items;
    expect(honoraryProblems(values({ items: [{ ...line, value: '0.00' }] }))).toEqual({
      'items.0.value': 'Informe um valor maior que zero',
    });
  });

  test('a despesa não precisa de processo', () => {
    expect(expenseProblems({ ...expenseValuesOf(expense()), link: null })).toEqual({});
  });
});

describe('envio', () => {
  test('o vínculo vai no campo do processo ou no do atendimento', () => {
    expect(honoraryBody(values())).toMatchObject({ matterId: 'm-1', consultationId: null });
    const link = { id: 'at-1', label: 'Atendimento', kind: 'CONSULTATION' };
    expect(honoraryBody(values({ link }))).toMatchObject({ matterId: null, consultationId: 'at-1' });
  });

  test('a edição leva só o que mudou', () => {
    const before = honoraryValuesOf(honorary());
    const after = { ...before, items: [{ ...before.items[0], value: '1750.00' }] };
    expect(changesOf(honoraryBody(before), honoraryBody(after))).toEqual({ value: '1750.00' });
    // "1500" e "1500.00" são o mesmo valor.
    expect(
      changesOf(
        honoraryBody(before),
        honoraryBody({ ...before, items: [{ ...before.items[0], value: '1500.00' }] }),
      ),
    ).toEqual({});
  });

  test('editar um item de um processo que a pessoa não vê não mexe no vínculo', () => {
    const before = expenseValuesOf(expense({ matter: null }));
    expect(before.link).toEqual({ id: 'm-1', label: 'Processo', kind: 'MATTER' });
    const after = { ...before, items: [{ ...before.items[0], description: 'Custas finais' }] };
    expect(changesOf(expenseBody(before), expenseBody(after))).toEqual({ description: 'Custas finais' });
  });

  test('o percentual aceita vírgula', () => {
    const before = honoraryValuesOf(SUCCESS);
    expect(before.successPct).toBe('12,5');
    expect(changesOf(honoraryBody(before), honoraryBody({ ...before, successPct: '20' }))).toEqual({
      successPct: 20,
    });
  });
});
