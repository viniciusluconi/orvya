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
it('outra aba aberta na mesma conta e escritório não bloqueia nem descarta o que está em curso', () => {
  const verify = vi.fn();
  const unsubscribe = sessionContext.listen(verify);
  const notice = () => localStorage.getItem('orvya:session-context-change');
  const fromOtherTab = (newValue: string | null) =>
    window.dispatchEvent(new StorageEvent('storage', { key: 'orvya:session-context-change', newValue }));
  sessionContext.accept(office('a'), true);
  const same = notice();
  const generation = sessionContext.generation();
  fromOtherTab(same);
  expect(sessionContext.snapshot()).toBeNull();
  expect(sessionContext.generation()).toBe(generation);
  expect(verify).not.toHaveBeenCalled();
  // O aviso não leva os identificadores da conta nem do escritório.
  expect(same).not.toContain('office');
  // Troca de escritório na outra aba: bloqueia; a volta ao mesmo escritório confere de novo a sessão.
  sessionContext.accept(office('b'), true);
  const other = notice();
  sessionContext.accept(office('a'));
  fromOtherTab(other);
  expect(sessionContext.snapshot()).toBe('changed');
  expect(verify).toHaveBeenCalledTimes(1);
  fromOtherTab(same);
  expect(verify).toHaveBeenCalledTimes(2);
  unsubscribe();
});
