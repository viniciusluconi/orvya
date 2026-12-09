import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useAllResultsSelection } from './useAllResultsSelection';
const { error, loading, success, dismiss } = vi.hoisted(() => ({
  error: vi.fn(),
  loading: vi.fn(() => 'select-all'),
  success: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock('@orvya/ui', () => ({ useToast: () => ({ error, loading, success, dismiss }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('seleciona IDs únicos e mantém os registros para as ações fora da página', async () => {
  const onChange = vi.fn();
  const selected: string[] = [];
  const { result } = renderHook(() =>
    useAllResultsSelection({
      scope: { q: 'cliente' },
      selected,
      onChange,
      loadAll: async () => [{ id: 'a' }, { id: 'b' }, { id: 'a' }],
    }),
  );
  await act(async () => {
    await result.current.selectAll();
  });
  expect(onChange).toHaveBeenCalledWith(['a', 'b']);
  expect(result.current.rows).toEqual([{ id: 'a' }, { id: 'b' }]);
  expect(result.current.loading).toBe(false);
  // O mesmo aviso vai de "selecionando" à confirmação.
  expect(loading).toHaveBeenCalledOnce();
  expect(success).toHaveBeenCalledWith('2 resultados selecionados.', { id: 'select-all' });
});

it.each(['filtros', 'seleção'])('descarta respostas pendentes quando mudam os %s', async (change) => {
  let resolve!: (rows: { id: string }[]) => void;
  const loadAll = vi.fn(
    () =>
      new Promise<{ id: string }[]>((r) => {
        resolve = r;
      }),
  );
  const onChange = vi.fn();
  const selected: string[] = ['old'];
  const { result, rerender } = renderHook(
    ({ scope, ids }) => useAllResultsSelection({ scope, selected: ids, onChange, loadAll }),
    { initialProps: { scope: 'a', ids: selected } },
  );
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.selectAll();
  });
  expect(result.current.loading).toBe(true);
  rerender({ scope: change === 'filtros' ? 'b' : 'a', ids: change === 'seleção' ? [] : selected });
  await act(async () => {
    resolve([{ id: 'late' }]);
    await pending;
  });
  expect(onChange).not.toHaveBeenCalled();
  expect(result.current.rows).toEqual([]);
  expect(error).not.toHaveBeenCalled();
  expect(success).not.toHaveBeenCalled();
  expect(dismiss).toHaveBeenCalledWith('select-all');
});

it('preserva a seleção anterior e informa uma falha na busca completa', async () => {
  const onChange = vi.fn();
  const selected = ['a'];
  const { result } = renderHook(() =>
    useAllResultsSelection({
      scope: 'a',
      selected,
      onChange,
      loadAll: async () => {
        throw new Error('Falha na busca');
      },
    }),
  );
  await act(async () => {
    await result.current.selectAll();
  });
  expect(onChange).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledWith('Não foi possível concluir a operação. Tente novamente.', {
    id: 'select-all',
  });
});
