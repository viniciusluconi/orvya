import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { RouteLoading } from './RouteLoading';

afterEach(cleanup);

const nextPaint = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

it('aguarda a consulta da rota e a imagem que a resposta coloca na página', async () => {
  let resolveImage!: (src: string) => void;
  const response = new Promise<string>((resolve) => {
    resolveImage = resolve;
  });
  function Page() {
    const query = useQuery({ queryKey: ['imagem'], queryFn: () => response });
    return query.data ? <img src={query.data} alt="Capa" /> : null;
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <div id="page-loading-bar" />
      <RouteLoading />
      <Page />
    </QueryClientProvider>,
  );
  const fill = () =>
    Number(document.getElementById('page-loading-bar')!.style.getPropertyValue('--page-loading-progress'));
  await act(async () => {
    await nextPaint();
    await nextPaint();
  });
  const fetching = fill();
  expect(fetching).toBeLessThan(1);
  expect(Number(screen.getByRole('progressbar').getAttribute('aria-valuenow'))).toBeCloseTo(fetching * 100);

  resolveImage('/capa.png');
  const image = await screen.findByRole('img', { name: 'Capa' });
  await act(async () => {
    await nextPaint();
    await nextPaint();
  });
  const loadingImage = fill();
  expect(loadingImage).toBeGreaterThan(fetching);
  expect(loadingImage).toBeLessThan(1);
  await act(async () => {
    await nextPaint();
    await nextPaint();
  });
  expect(fill()).toBe(loadingImage);

  Object.defineProperty(image, 'complete', { value: true });
  fireEvent.load(image);
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
  expect(fill()).toBe(1);
});

it('reinicia a medição se a mesma rota volta a aguardar conteúdo', async () => {
  const client = new QueryClient();
  const page = (loading: boolean) => (
    <QueryClientProvider client={client}>
      <RouteLoading />
      {loading && <div data-slot="page-loading" />}
    </QueryClientProvider>
  );
  const { rerender } = render(page(false));
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
  rerender(page(true));
  const progress = await screen.findByRole('progressbar');
  expect(Number(progress.getAttribute('aria-valuenow'))).toBeLessThan(100);
  rerender(page(false));
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
});
