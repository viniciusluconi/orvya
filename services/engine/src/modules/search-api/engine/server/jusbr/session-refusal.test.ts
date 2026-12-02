import { describe, expect, it } from 'vitest';
import { blockingRefusal } from './session';
import { JUSBR_TIMING } from './timing';

describe('suspensão do JUS.BR', () => {
  const now = Date.parse('2026-11-04T03:00:00Z');

  it('a suspensão por 401 repetido (FORBIDDEN) volta a ser tentada sozinha depois do prazo', () => {
    const recent = { code: 'FORBIDDEN' as const, at: now - JUSBR_TIMING.forbiddenRetryMs + 1 };
    const stale = { code: 'FORBIDDEN' as const, at: now - JUSBR_TIMING.forbiddenRetryMs };
    expect(blockingRefusal(recent, now)).toEqual(recent);
    expect(blockingRefusal(stale, now)).toBeNull();
  });

  it('o certificado recusado volta a ser tentado sozinho depois do prazo', () => {
    const recent = { code: 'CERTIFICATE_REFUSED' as const, at: now - JUSBR_TIMING.certificateRetryMs + 1 };
    const stale = { code: 'CERTIFICATE_REFUSED' as const, at: now - JUSBR_TIMING.certificateRetryMs };
    expect(blockingRefusal(recent, now)).toEqual(recent);
    expect(blockingRefusal(stale, now)).toBeNull();
  });

  it('senha, segundo fator e ação na conta continuam bloqueando até salvar ou testar no painel', () => {
    for (const code of ['LOGIN_REFUSED', 'TOTP_REQUIRED', 'ACTION_REQUIRED'] as const) {
      const refused = { code, at: now - 7 * 24 * 60 * 60_000 };
      expect(blockingRefusal(refused, now)).toEqual(refused);
    }
    expect(blockingRefusal(null, now)).toBeNull();
  });
});
