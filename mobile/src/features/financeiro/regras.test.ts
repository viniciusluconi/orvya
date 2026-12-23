import { QueryClient } from '@tanstack/react-query';
import { ApiError, NetworkError } from '@/lib/errors';
import { refreshAreas } from '@/lib/refresh';
import { creationError, neutralError } from './charges';
import { isNegative, sameMoney, shareOf, sumMoney } from './money';

describe('contas com dinheiro', () => {
  test('soma decimais em texto sem erro de ponto flutuante', () => {
    expect(sumMoney(['0.1', '0.2'])).toBe('0.30');
    expect(sumMoney(['999999999999.99', '0.01', null, undefined, ''])).toBe('1000000000000.00');
    expect(sumMoney(['1500', '-200.10'])).toBe('1299.90');
    expect(sumMoney([])).toBe('0.00');
  });

  test('compara pelo valor, e não pelo texto', () => {
    expect(sameMoney('1500', '1500.00')).toBe(true);
    expect(sameMoney('12.5', '12.50')).toBe(true);
    expect(sameMoney('12.5', '12.51')).toBe(false);
    expect(sameMoney(null, '0.00')).toBe(true);
  });

  test('negativo e participação', () => {
    expect(isNegative('-0.01')).toBe(true);
    expect(isNegative('-0.00')).toBe(false);
    expect(isNegative(null)).toBe(false);
    expect(shareOf('25.00', '100')).toBe(0.25);
    expect(shareOf('25.00', '0.00')).toBe(0);
  });
});

describe('textos das recusas', () => {
  const text = (code: string, message: string) =>
    (neutralError(new ApiError(422, code, message)) as ApiError).message;

  test('nunca mostram nomes de serviços nem termos técnicos', () => {
    for (const message of [
      'O detalhamento não está disponível nas cobranças do Asaas.',
      'Credencie a conta na Efí Bank.',
      'efi: invalid client_id',
      'Webhook pendente.',
      'Falha na API do provedor.',
    ])
      expect(text('CHARGE_UNSUPPORTED', message)).toBe(
        'O serviço de cobrança não respondeu agora. Tente novamente em instantes.',
      );
  });

  test('o que explica o que corrigir continua como veio', () => {
    for (const message of [
      'A data de vencimento deve ser hoje ou futura.',
      'Informe o telefone do cliente para definir o pagador.',
      'O benefício não se aplica.',
    ])
      expect(text('DUE_DATE_PAST', message)).toBe(message);
  });

  test('guarda a situação, os campos e o código para o suporte', () => {
    const original = new ApiError(409, 'BILL_HAS_CHARGE', 'Texto do servidor', { fieldErrors: [] }, 'req_1');
    expect(neutralError(original)).toMatchObject({
      status: 409,
      code: 'BILL_HAS_CHARGE',
      message: 'Esta fatura tem uma cobrança em aberto. Cancele a cobrança antes.',
      details: { fieldErrors: [] },
      requestId: 'req_1',
    });
    const offline = new NetworkError();
    expect(neutralError(offline)).toBe(offline);
  });

  test('sem resposta ao criar, pede para conferir antes de repetir', () => {
    expect(creationError(new NetworkError(true))).toMatchObject({
      message: 'Não foi possível confirmar se foi salvo. Confira a lista antes de tentar de novo.',
    });
  });
});

test('gravar um lançamento renova também o histórico dele e o Início', async () => {
  const client = new QueryClient();
  const shown = [
    ['history', 'ENTRY', 'l-1'],
    ['workspace', 'summary'],
    ['billing', 'summary', null],
  ];
  for (const key of shown) client.setQueryData(key, {});
  await refreshAreas(client, 'financial');
  for (const key of shown) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  client.clear();
});
