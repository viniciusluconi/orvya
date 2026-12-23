import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { EfiCertificateCard } from './EfiCertificateCard';
import type { EfiCertificate } from './efiCertificate';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const certificate = (x: Partial<EfiCertificate> = {}): EfiCertificate => ({
  accountId: 'a',
  environment: 'PRODUCTION',
  required: true,
  present: true,
  fingerprint: 'abc',
  expiresAt: '2027-12-01T12:00:00.000Z',
  expiringSoon: false,
  expired: false,
  available: true,
  statementSyncedAt: '2026-12-22T12:00:00.000Z',
  ...x,
});

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FeedbackProvider>
        <EfiCertificateCard accountId="a" canEdit />
      </FeedbackProvider>
    </QueryClientProvider>,
  );

it('mostra o que falta no extrato', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(
    certificate({ statementWarnings: ['A Efí recusou a consulta de Pix enviados.'] }),
  );
  mount();
  expect(await screen.findByText('A Efí recusou a consulta de Pix enviados.')).toBeTruthy();
});
