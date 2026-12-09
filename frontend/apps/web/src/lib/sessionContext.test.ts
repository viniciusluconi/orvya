import { afterEach, expect, it, vi } from 'vitest';
import { identityOf, sessionContext } from './sessionContext';
const office = (id: string) => ({
  user: { id: 'synthetic-user' },
  tenant: { id },
  sessionKind: 'APP',
  impersonation: null,
});
afterEach(() => {
  sessionContext.accept(null);
  vi.restoreAllMocks();
});
it('refetch da mesma identidade não invalida requisições em curso', () => {
  sessionContext.accept(office('a'));
  const generation = sessionContext.generation();
  sessionContext.accept(office('a'));
  expect(sessionContext.generation()).toBe(generation);
});
it('troca de escritório e bloqueio avançam a geração', () => {
  sessionContext.accept(office('a'));
  const generation = sessionContext.generation();
  sessionContext.accept(office('b'));
  expect(sessionContext.generation()).toBeGreaterThan(generation);
  expect(sessionContext.identity()).toBe(identityOf(office('b')));
  sessionContext.block('changed');
  expect(sessionContext.snapshot()).toBe('changed');
});
it('outra aba bloqueia operações até conferir a sessão', () => {
  const verify = vi.fn();
  const unsubscribe = sessionContext.listen(verify);
  window.dispatchEvent(
    new StorageEvent('storage', { key: 'orvya:session-context-change', newValue: 'synthetic-notice' }),
  );
  expect(verify).toHaveBeenCalledOnce();
  expect(sessionContext.snapshot()).toBe('changed');
  unsubscribe();
});
