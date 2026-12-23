import { ApiError } from '@/lib/errors';
import { charge, CARNET_ROW, DISPUTED, PANEL_INFO, PLAIN_INFO } from '../../../test/dados/cobrancas';
import { chargeError } from './api';
import {
  acceptsInstallments,
  adjustmentsSummary,
  chargeBody,
  chargeProblemLabels,
  chargeProblems,
  defaultAdjustments,
  installmentOptions,
  type ChargeValues,
} from './form-rules';
import { codesOf, eventText, eventTime, periodRange, shareText, statusOf } from './rules';

/** O valor em reais traz um espaço que não quebra a linha. */
const plain = (text: string) => text.replace(/\u00a0/g, ' ');

describe('situação', () => {
  test.each([
    [charge(), 'Aguardando pagamento', 'info'],
    [charge({ status: 'OVERDUE', group: 'OVERDUE' }), 'Vencida', 'danger'],
    [charge({ status: 'CONFIRMED', group: 'CONFIRMED' }), 'Confirmada', 'success'],
    [charge({ status: 'CANCELED', group: null }), 'Cancelada', 'neutral'],
    [DISPUTED, 'Contestada pelo cliente', 'neutral'],
    [charge({ status: 'ALGO_NOVO', group: null }), 'Situação não informada', 'neutral'],
    [{ ...charge(), canceled: true }, 'Cancelada', 'neutral'],
    [CARNET_ROW, 'Em dia', 'info'],
    [{ ...CARNET_ROW, status: 'PAID' }, 'Finalizado', 'success'],
  ])('%#: %s', (item, label, tone) => {
    expect(statusOf(item)).toEqual({ label, tone });
  });
});

test.each([
  ['this-month', { from: '2026-12-01', to: '2026-12-31' }],
  ['last-month', { from: '2026-11-01', to: '2026-11-30' }],
  ['next-month', { from: '2027-01-01', to: '2027-01-31' }],
  ['last-30', { from: '2026-11-23', to: '2026-12-22' }],
  ['this-year', { from: '2026-01-01', to: '2026-12-31' }],
  ['all', {}],
] as const)('período %s', (period, range) => {
  expect(periodRange(period, '2026-12-22')).toEqual(range);
});

test('mensagem para o cliente, com o valor, o vencimento e o link', () => {
  const link = 'https://pagar.exemplo.com.br/i/1';
  expect(plain(shareText(charge(), link))).toBe(
    `Olá! Segue o link para pagamento (R$ 1.250,00, vencimento 27/12/2026): ${link}`,
  );
  expect(plain(shareText(CARNET_ROW, link))).toBe(`Olá! Segue o carnê de pagamento (R$ 900,00): ${link}`);
});

describe('histórico', () => {
  test.each([
    ['Cobrança enviada por e-mail pela Efí', 'Cobrança enviada por e-mail pelo serviço de cobrança'],
    ['Pagamento confirmado na Efí Bank.', 'Pagamento confirmado no serviço de cobrança.'],
    ['Asaas confirmou o recebimento', 'serviço de cobrança confirmou o recebimento'],
    ['Baixa enviada ao provedor', 'Baixa enviada ao serviço de cobrança'],
    ['Cliente pediu para definir o benefício', 'Cliente pediu para definir o benefício'],
    ['Url de notificação alterada', null],
    ['Webhook entregue', null],
  ])('%s', (message, shown) => expect(eventText(message)).toBe(shown));

  test('o horário já vem em Brasília e não passa pelo fuso', () => {
    expect(eventTime('2026-10-28 23:16:52')).toBe('28/10/2026 - 23:16');
    expect(eventTime('2026-10-28 00:00:00')).toBe('28/10/2026');
    expect(eventTime(null)).toBe('');
  });
});

describe('códigos do lançamento de origem', () => {
  const NOW = Date.parse('2026-12-22T15:00:00Z');
  const entry = (dueDate: string, pixExpiresAt: string | null = null) => ({
    dueDate: `${dueDate}T00:00:00.000Z`,
    pixPayload: 'pix',
    pixExpiresAt,
    identificationField: 'linha',
  });
  test('valem enquanto o vencimento é o da emissão', () => {
    expect(codesOf(entry('2026-12-27'), charge(), NOW)).toEqual({ pix: 'pix', line: 'linha' });
  });
  test('valem na cobrança de um lançamento atrasado, que sai com o vencimento no dia da emissão', () => {
    const late = charge({ dateCreated: '2026-12-20', dueDate: '2026-12-20' });
    expect(codesOf(entry('2026-10-01'), late, NOW)).toEqual({ pix: 'pix', line: 'linha' });
  });
  test('não são oferecidos depois de um vencimento alterado', () => {
    expect(codesOf(entry('2026-12-22'), charge(), NOW)).toEqual({ pix: null, line: null });
  });
  test('o código PIX que já expirou não é oferecido', () => {
    expect(codesOf(entry('2026-12-27', '2026-12-21T02:59:59Z'), charge(), NOW)).toEqual({
      pix: null,
      line: 'linha',
    });
  });
});

describe('erros do serviço de cobrança', () => {
  const messageOf = (code: string, message: string, status = 422) =>
    (chargeError(new ApiError(status, code, message)) as ApiError).message;
  test.each([
    ['NOT_FOUND', 'Cobrança não encontrada no provedor da conta.', 404, 'Cobrança não encontrada.'],
    ['NOT_FOUND', 'Carnê não encontrado na Efí.', 404, 'Carnê não encontrado.'],
    [
      'CHARGE_UNSUPPORTED',
      'O detalhamento não está disponível nas cobranças do Asaas.',
      422,
      'Esta ação não está disponível nesta conta.',
    ],
    ['EFI_ERRO', 'Informe o CEP do cliente.', 422, 'Informe o CEP do cliente.'],
    [
      'UPSTREAM_ERROR',
      'Falha ao falar com a API da Efí.',
      502,
      'O serviço de cobrança não respondeu agora. Tente novamente em instantes.',
    ],
  ])('%s', (code, message, status, shown) => expect(messageOf(code, message, status)).toBe(shown));

  test('as recusas por campo também saem sem o nome do serviço', () => {
    const error = chargeError(
      new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [
          { path: 'billingType', message: 'Forma de pagamento não disponível nas cobranças do Asaas.' },
          { path: 'dueDate', message: 'A data de vencimento deve ser hoje ou futura.' },
        ],
      }),
    ) as ApiError;
    expect(error.fieldErrors).toEqual({
      billingType: 'Forma de pagamento não disponível nesta conta.',
      dueDate: 'A data de vencimento deve ser hoje ou futura.',
    });
  });
});

describe('nova cobrança', () => {
  const values = (changes: Partial<ChargeValues> = {}): ChargeValues => ({
    accountId: 'a-1',
    client: { id: 'p-marina', label: 'Marina Duarte' },
    billingType: 'BOLETO',
    value: '900.00',
    installments: 1,
    dueDate: '2026-12-28',
    description: '',
    adjustments: null,
    ...changes,
  });

  test('sem alteração, vão a multa, os juros e o desconto da conta', () => {
    expect(chargeBody(values(), PANEL_INFO)).toEqual({
      accountId: 'a-1',
      contactId: 'p-marina',
      billingType: 'BOLETO',
      value: '900.00',
      dueDate: '2026-12-28',
      installmentCount: 1,
      interestPct: 1,
      fine: { type: 'PERCENTAGE', value: 2 },
      discount: { type: 'PERCENTAGE', value: 5, dueDateLimitDays: 3 },
      description: null,
      postalService: false,
    });
  });

  test('o carnê vai sem desconto, mesmo que a conta tenha um', () => {
    expect(chargeBody(values({ billingType: 'CARNET' }), PANEL_INFO).discount).toEqual({
      type: 'PERCENTAGE',
      value: 0,
      dueDateLimitDays: 0,
    });
    const defaults = defaultAdjustments(PANEL_INFO.settings);
    expect(adjustmentsSummary(defaults, false)).toBe('juros de 1% ao mês, multa de 2%, desconto de 5%');
    expect(adjustmentsSummary(defaults, true)).toBe('juros de 1% ao mês, multa de 2%, sem desconto');
  });

  test('parcelas só nas formas que a conta divide', () => {
    expect(acceptsInstallments(PLAIN_INFO, 'PIX')).toBe(true);
    expect(acceptsInstallments(PANEL_INFO, 'PIX')).toBe(false);
    expect(acceptsInstallments(PANEL_INFO, 'CARNET')).toBe(true);
    expect(acceptsInstallments(PLAIN_INFO, null)).toBe(false);
    expect(acceptsInstallments(undefined, 'PIX')).toBe(false);
  });

  test('parcela abaixo de R$ 5,00 não pode ser escolhida', () => {
    const labels = (carnet: boolean) => installmentOptions('20.00', carnet).map(({ label }) => plain(label));
    expect(labels(false).slice(0, 2)).toEqual(['À vista (R$ 20,00)', '2x de R$ 10,00']);
    expect(labels(true)[0]).toBe('1x de R$ 20,00');
    const disabled = installmentOptions('20.00', false).map((option) => option.disabled);
    expect(disabled.slice(0, 5)).toEqual([false, false, false, false, true]);
  });

  test('mostra o que falta, na ordem da tela', () => {
    const problems = chargeProblems(
      values({ client: null, billingType: null, value: null, dueDate: null }),
      PLAIN_INFO,
    );
    expect(problems).toEqual({
      contactId: 'Selecione o cliente.',
      billingType: 'Selecione a forma de pagamento.',
      value: 'Obrigatório',
      dueDate: 'Obrigatório',
    });
    expect(chargeProblemLabels(problems)).toEqual(['Cliente', 'Valor', 'Forma de pagamento', 'Vencimento']);
  });

  test('confere o valor mínimo, a multa e o desconto', () => {
    expect(chargeProblems(values({ value: '4.99' }), PLAIN_INFO).value).toBe('Valor mínimo de R$ 5,00.');
    const adjusted = chargeProblems(
      values({
        adjustments: {
          interest: '1.00',
          fine: { type: 'FIXED', value: '900.00' },
          discount: { type: 'PERCENTAGE', value: '100.00', days: 0 },
        },
      }),
      PLAIN_INFO,
    );
    expect(adjusted).toEqual({
      'fine.value': 'A multa deve ser menor que o valor da parcela.',
      'discount.value': 'O desconto deve ser menor que 100%.',
    });
  });
});
