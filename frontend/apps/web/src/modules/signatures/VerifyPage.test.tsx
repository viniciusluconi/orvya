import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import VerifyPage from './VerifyPage';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('mostra só a verificação, sem campanha nem painel da marca', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue([] as never);
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/verificar']}><FeedbackProvider><VerifyPage /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByRole('heading', { name: 'Verificar documento' })).toBeTruthy();
  expect(screen.queryByRole('complementary', { name: 'Orvya' })).toBeNull();
  expect(screen.queryByText(/Black/)).toBeNull();
  expect(get).not.toHaveBeenCalledWith('/plans', undefined, expect.anything());
});
