import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { RouteLoading } from './RouteLoading';

afterEach(cleanup);

const nextPaint = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

it('aguarda a consulta da rota e a imagem que a resposta coloca na página', async () => {
  let resolveImage!: (src: string) => void;
  const response = new Promise<string>(resolve => { resolveImage = resolve; });
  function Page() {
    const query = useQuery({ queryKey: ['imagem'], queryFn: () => response });
    return query.data ? <img src={query.data} alt="Capa" /> : null;
  }
  render(<QueryClientProvider client={new QueryClient()}><RouteLoading /><Page /></QueryClientProvider>);
  await act(async () => { await nextPaint(); await nextPaint(); });
  expect(screen.getByRole('progressbar')).toBeTruthy();

  resolveImage('/capa.png');
  const image = await screen.findByRole('img', { name: 'Capa' });
  await act(async () => { await nextPaint(); await nextPaint(); });
  expect(screen.getByRole('progressbar')).toBeTruthy();

  Object.defineProperty(image, 'complete', { value: true });
  fireEvent.load(image);
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
});
