import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { OriginCard } from './OriginCard';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  ['APPLE', 'Cadastro pela Apple'],
  ['GOOGLE', 'Cadastro pelo Google'],
  ['EMAIL', 'Cadastro por e-mail'],
])('origem do escritório: canal %s aparece como "%s"', async (channel, label) => {
  vi.spyOn(api, 'get').mockResolvedValue({ attribution: { channel, origin: {} }, howHeard: null } as never);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OriginCard tenantId="t1" />
    </QueryClientProvider>,
  );
  expect(await screen.findByText(label)).toBeTruthy();
});
