import { act, render, renderHook, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { createMemoryRouter, MemoryRouter, RouterProvider, useBlocker } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { useUrlState } from './useUrlState';

describe('useUrlState', () => {
  it('não perde a escrita anterior quando duas chaves mudam antes de a rota renderizar', () => {
    const { result } = renderHook(
      () => ({ status: useUrlState('status', 'RECEIVED'), term: useUrlState('q', '') }),
      {
        wrapper: ({ children }) => (
          <MemoryRouter initialEntries={['/lista?status=ASSIGNED']}>{children}</MemoryRouter>
        ),
      },
    );
    act(() => {
      result.current.status[1]('RECEIVED');
      result.current.term[1]('despacho');
    });
    expect(result.current.status[0]).toBe('RECEIVED');
    expect(result.current.term[0]).toBe('despacho');
  });

  it('não reaplica uma mudança barrada pelo aviso de rascunho na escrita seguinte', async () => {
    const guard = { block: false };
    const setters: { tab?: (value: string) => void; q?: (value: string) => void } = {};
    function Page() {
      const [tab, setTab] = useUrlState('tab', 'A');
      const [q, setQ] = useUrlState('q', '');
      const blocker = useBlocker(() => guard.block);
      useEffect(() => {
        if (blocker.state === 'blocked') blocker.reset();
      }, [blocker]);
      setters.tab = setTab;
      setters.q = setQ;
      return <p>{`tab=${tab};q=${q}`}</p>;
    }
    const router = createMemoryRouter([{ path: '/lista', element: <Page /> }], {
      initialEntries: ['/lista'],
    });
    render(<RouterProvider router={router} />);
    guard.block = true;
    await act(async () => {
      setters.tab!('B');
      await Promise.resolve();
    });
    guard.block = false;
    await act(async () => {
      setters.q!('despacho');
      await Promise.resolve();
    });
    expect(await screen.findByText('tab=A;q=despacho')).toBeTruthy();
  });
});
