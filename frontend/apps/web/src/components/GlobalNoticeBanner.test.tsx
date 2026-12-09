import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { NOTICE_DEFAULTS, type PlatformNotice } from '@orvya/shared';
import { api } from '@/lib/api';
import { NoticeBanner, useGlobalNotice } from './GlobalNoticeBanner';

vi.mock('@/lib/auth', () => ({ useMe: () => ({ user: { id: 'user-1' } }) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const notice = (id: string, patch = {}): PlatformNotice => ({
  ...NOTICE_DEFAULTS,
  id,
  text: `Aviso ${id}`,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...patch,
});
function Host() {
  const global = useGlobalNotice();
  // A medida que o cabeçalho desce (`topOffset` do shell): a variável da faixa ou nada.
  return (
    <div data-testid="host" data-offset={global.height}>
      {global.banner}
    </div>
  );
}
function renderHost(client: QueryClient) {
  return render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <Host />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

it('renderiza a aparência, ícone e link e respeita a proibição de fechar', () => {
  render(
    <NoticeBanner
      notice={notice('1', {
        fontSize: 18,
        dismissible: false,
        hasButton: true,
        buttonText: 'Detalhes',
        buttonUrl: 'https://example.com',
      })}
    />,
  );
  expect(screen.getByRole('region').style.fontSize).toBe('18px');
  expect(screen.getByRole('region').querySelector('[data-icon="info-circle"]')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Detalhes' }).getAttribute('href')).toBe('https://example.com');
  expect(screen.queryByRole('button', { name: 'Fechar aviso' })).toBeNull();
});

it('não permite fechar a prévia nem reenviar durante o fechamento', () => {
  const item = notice('1', { dismissible: true });
  const dismiss = vi.fn();
  const { rerender } = render(<NoticeBanner preview notice={item} onDismiss={dismiss} />);
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Fechar aviso' });
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  rerender(<NoticeBanner notice={item} dismissing onDismiss={dismiss} />);
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(dismiss).not.toHaveBeenCalled();
});

it('fecha apenas o aviso atual e apresenta o próximo sem empilhar faixas', async () => {
  const first = notice('1');
  const second = notice('2');
  let items = [first, second];
  vi.spyOn(api, 'get').mockImplementation(async () => items as never);
  const post = vi.spyOn(api, 'post').mockImplementation(async () => {
    items = [second];
    return undefined as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderHost(client);
  await screen.findByText(first.text);
  expect(screen.queryByText(second.text)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Fechar aviso' }));
  await screen.findByText(second.text);
  expect(post).toHaveBeenCalledWith('/notices/1/dismiss');
  expect(screen.getAllByRole('region', { name: 'Aviso da plataforma' })).toHaveLength(1);
  // 36 px no computador e 52 px no celular, pela variável de styles/global.css.
  expect(screen.getByTestId('host').getAttribute('data-offset')).toBe('var(--notice-banner-h)');
  client.clear();
});

it('remove o banner e seu espaço ao vencer, sem aguardar outra consulta', async () => {
  vi.useFakeTimers();
  const item = notice('1', { expiresAt: new Date(Date.now() + 60_000).toISOString() });
  vi.spyOn(api, 'get').mockResolvedValue([item]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['notices', 'user-1'], [item]);
  renderHost(client);
  expect(screen.getByText(item.text)).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_001);
  });
  expect(screen.queryByRole('region', { name: 'Aviso da plataforma' })).toBeNull();
  expect(screen.getByTestId('host').getAttribute('data-offset')).toBe('0px');
  client.clear();
});

it('mantém o aviso quando o servidor recusa o fechamento', async () => {
  vi.spyOn(api, 'get').mockResolvedValue([notice('1')]);
  vi.spyOn(api, 'post').mockRejectedValue(new Error('Falha ao fechar'));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderHost(client);
  await screen.findByText('Aviso 1');
  fireEvent.click(screen.getByRole('button', { name: 'Fechar aviso' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Fechar aviso' }).hasAttribute('disabled')).toBe(false),
  );
  expect(screen.getByText('Aviso 1')).toBeTruthy();
  client.clear();
});
