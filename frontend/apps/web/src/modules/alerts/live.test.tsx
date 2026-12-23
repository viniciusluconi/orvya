import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth', () => ({ useMe: () => ({ user: { id: 'u1' }, tenant: { id: 't1' } }) }));
import { useLiveEvents } from './live';

class FakeEventSource extends EventTarget {
  static opened: FakeEventSource[] = [];
  readyState = 1;
  constructor() {
    super();
    FakeEventSource.opened.push(this);
  }
  close() {
    this.readyState = 2;
  }
  /** Como o navegador: `CLOSED` depois de um erro HTTP; `CONNECTING` quando ele mesmo vai tentar de novo. */
  fail(readyState: number) {
    this.readyState = readyState;
    this.dispatchEvent(new Event('error'));
  }
}
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

beforeEach(() => {
  vi.useFakeTimers();
  FakeEventSource.opened = [];
  vi.stubGlobal('EventSource', FakeEventSource);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('reabre o tempo real quando o servidor responde com erro, com espera crescente', () => {
  const onEvent = vi.fn();
  const { unmount } = renderHook(() => useLiveEvents(onEvent), { wrapper });
  const { opened } = FakeEventSource;
  expect(opened).toHaveLength(1);
  opened[0].fail(0);
  act(() => vi.advanceTimersByTime(600_000));
  expect(opened).toHaveLength(1);

  opened[0].fail(2);
  act(() => vi.advanceTimersByTime(30_000));
  expect(opened).toHaveLength(2);
  opened[1].fail(2);
  act(() => vi.advanceTimersByTime(30_000));
  expect(opened).toHaveLength(2);
  act(() => vi.advanceTimersByTime(30_000));
  expect(opened).toHaveLength(3);
  opened[2].dispatchEvent(new MessageEvent('ready', { data: '{}' }));
  expect(onEvent).toHaveBeenCalledWith('ready', null);

  // Depois de uma conexão boa, a espera volta ao começo; sem ninguém ouvindo, não reabre.
  opened[2].fail(2);
  act(() => vi.advanceTimersByTime(30_000));
  expect(opened).toHaveLength(4);
  opened[3].fail(2);
  unmount();
  act(() => vi.advanceTimersByTime(600_000));
  expect(opened).toHaveLength(4);
});
