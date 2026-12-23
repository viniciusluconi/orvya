import { envelopeDetail, recipient } from '../../../test/dados/documentos';
import { ApiError, errorMessage, NetworkError } from '@/lib/errors';
import { formatPhone, recipientStatus, signatureCount, voidable, waitingText } from './labels';
import { neutralError, withoutProvider } from './service';

const messageOf = (
  code: string,
  text: string,
  status = 502,
  details?: ApiError['details'],
  missing?: string,
) => errorMessage(neutralError(new ApiError(status, code, text, details), missing));

describe('textos do serviço de assinaturas', () => {
  test('nenhuma recusa mostra o texto de fora nem a marca dele', () => {
    const codes = [
      'ODSIGN_NOT_CONNECTED',
      'ODSIGN_RECONNECT_REQUIRED',
      'ODSIGN_UNAUTHORIZED',
      'ODSIGN_ACCOUNT_INACTIVE',
      'ODSIGN_FORBIDDEN',
      'ODSIGN_NOT_FOUND',
      'ODSIGN_ENVELOPE_NOT_FOUND',
      'ODSIGN_VALIDATION',
      'ODSIGN_RATE_LIMITED',
      'ODSIGN_UNAVAILABLE',
      'ODSIGN_TIMEOUT',
      'ODSIGN_OAUTH_UNAVAILABLE',
      'ODSIGN_DELETE_IN_PROGRESS',
      'ODSIGN_CODIGO_NOVO',
      'FEATURE_DISABLED',
    ];
    for (const code of codes) {
      const text = messageOf(code, 'O ODSign recusou: veja o plano no app do ODSign.');
      expect(text).not.toMatch(/od\s?sign|plano/i);
      expect(text.length).toBeGreaterThan(10);
    }
  });

  test('o motivo de um campo aparece quando não traz a marca', () => {
    const field = (message: string) => ({ fieldErrors: [{ path: 'envelope', message }] });
    expect(messageOf('ODSIGN_VALIDATION', 'x', 422, field('Falta um destinatário.'))).toBe(
      'Falta um destinatário.',
    );
    expect(messageOf('ODSIGN_VALIDATION', 'x', 422, field('Limite do ODSign atingido.'))).toBe(
      'Revise os dados do envelope e tente de novo.',
    );
  });

  test('os erros do próprio Orvya passam como vieram, com os campos', () => {
    const error = neutralError(
      new ApiError(422, 'VALIDATION_ERROR', 'Revise', {
        fieldErrors: [{ path: 'matterId', message: 'Processo não encontrado.' }],
      }),
    );
    expect((error as ApiError).fieldErrors).toEqual({ matterId: 'Processo não encontrado.' });
    const offline = new NetworkError();
    expect(neutralError(offline)).toBe(offline);
    expect(messageOf('ODSIGN_NOT_FOUND', 'x', 404, undefined, 'O arquivo ainda não está disponível.')).toBe(
      'O arquivo ainda não está disponível.',
    );
  });

  test('textos soltos com a marca não passam', () => {
    expect(withoutProvider('Enviado pelo OD Sign')).toBeNull();
    expect(withoutProvider('Enviado')).toBe('Enviado');
    expect(withoutProvider(null)).toBeNull();
  });
});

describe('regras dos envelopes', () => {
  test('quem está na vez, com o nome de quem enviou no lugar de "me"', () => {
    expect(waitingText({ waitingFor: 'Helena', senderName: 'Carla' })).toBe('Aguardando Helena');
    expect(waitingText({ waitingFor: 'me', senderName: 'Carla' })).toBe('Aguardando Carla');
    expect(waitingText({ waitingFor: 'me', senderName: null })).toBe('Aguardando o remetente');
    expect(waitingText({ waitingFor: null, senderName: null })).toBe('Aguardando os destinatários');
  });

  test('só em curso ou a corrigir dá para anular', () => {
    expect(
      ['created', 'sent', 'delivered', 'correct', 'completed', 'voided'].map((status) =>
        voidable(status as never),
      ),
    ).toEqual([false, true, true, true, false, false]);
  });

  test('a situação de cada destinatário, com a data quando há', () => {
    const texts = (changes: Parameters<typeof recipient>[0]) => recipientStatus(recipient(changes)).text;
    expect(texts({})).toBe('Assinado em 20/12/2026 | 15:10');
    expect(texts({ type: 'viewer' })).toBe('Visualizado em 20/12/2026 | 15:10');
    expect(texts({ status: 'completed', signedAt: null })).toBe('Cópia entregue');
    expect(texts({ status: 'sent', sentAt: null })).toBe('Enviado');
    expect(texts({ status: 'created', statusLabel: null })).toBe('Aguardando a vez');
  });

  test('conta quem precisa agir; o celular sai no formato do web', () => {
    expect(signatureCount(envelopeDetail().recipients)).toEqual({ total: 2, done: 1 });
    expect(signatureCount([{ type: 'cc', status: 'completed' }])).toEqual({ total: 0, done: 0 });
    expect(formatPhone('5511987654321')).toBe('+55 11 98765-4321');
    expect(formatPhone('551134567890')).toBe('+55 11 3456-7890');
    expect(formatPhone('+14155550100')).toBe('+14155550100');
  });
});
