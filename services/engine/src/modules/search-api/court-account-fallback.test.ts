import { describe, expect, it } from 'vitest';
import { publicRetryAfterAccount } from './engine/server/publicCourts/courts';
import { classifyEprocResult } from './engine/server/publicCourts/parsers';
import { parseTjmtDetail } from './engine/server/publicCourts/tjmt';
import { PUBLIC_SEALED_MESSAGE, PublicCourtError } from './engine/server/publicCourts/types';

describe('consulta pública com 2Captcha depois da conta da plataforma', () => {
  it('não tenta a consulta pública do Projudi do TJPR (reCAPTCHA Enterprise)', () => {
    for (const code of ['NOT_FOUND', 'LOGIN_REQUIRED', 'ACCOUNT_REFUSED', 'UNAVAILABLE'] as const)
      expect(publicRetryAfterAccount('TJPR_PROJUDI', new PublicCourtError(code))).toBe(false);
  });

  it('não tenta a consulta pública para processo em segredo de justiça', () => {
    expect(publicRetryAfterAccount('TJSC', new PublicCourtError('NOT_FOUND', PUBLIC_SEALED_MESSAGE))).toBe(false);
  });

  it('mantém a consulta pública do eproc quando a conta não conclui', () => {
    expect(publicRetryAfterAccount('TJSC', new PublicCourtError('NOT_FOUND'))).toBe(true);
    expect(publicRetryAfterAccount('TJPR', new PublicCourtError('LOGIN_REQUIRED'))).toBe(true);
  });

  it('não repete pelo mesmo limitador quando a conta parou em vaga, circuito ou limite', () => {
    for (const code of ['BUSY', 'CIRCUIT_OPEN', 'RATE_LIMITED', 'DAILY_LIMIT'] as const)
      expect(publicRetryAfterAccount('TJSC', new PublicCourtError(code))).toBe(false);
  });
});

describe('classificação de "não encontrado"', () => {
  it('TRF4: número fora da seção é "não encontrado", não página desconhecida', () => {
    const html =
      '<textarea id="txaInfraValidacao">O código do processo não corresponde a um processo cadastrado na SJ Paraná.</textarea>';
    expect(classifyEprocResult(html, '90007953220234047004').kind).toBe('NOT_FOUND');
  });

  it('TJMT: segredo de justiça é "não encontrado" com a mensagem própria', () => {
    try {
      parseTjmtDetail({ segredoJustica: true }, '1');
      throw new Error('esperava erro');
    } catch (error) {
      expect(error).toBeInstanceOf(PublicCourtError);
      expect((error as PublicCourtError).code).toBe('NOT_FOUND');
      expect((error as PublicCourtError).message).toBe(PUBLIC_SEALED_MESSAGE);
    }
  });
});
