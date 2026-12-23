import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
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

it('mostra o motivo da recusa do certificado', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(certificate({ present: false }));
  vi.spyOn(api, 'upload').mockRejectedValue(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'certificate', message: 'Este certificado está vencido.' }],
    }),
  );
  const { container } = mount();
  await screen.findByRole('button', { name: /Enviar certificado/ });
  fireEvent.change(container.querySelector('input[type=file]')!, {
    target: { files: [new File(['x'], 'c.p12')] },
  });
  expect(await screen.findByText('Este certificado está vencido.')).toBeTruthy();
  expect(screen.queryByText('Revise os campos indicados')).toBeNull();
});

it('oferece tentar de novo quando a consulta falha', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockRejectedValueOnce(new ApiError(403, 'FORBIDDEN', 'Sem acesso a esta conta.'))
    .mockResolvedValue(certificate({ present: false }));
  mount();
  expect(await screen.findByText('Sem acesso a esta conta.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByRole('button', { name: /Enviar certificado/ })).toBeTruthy();
  expect(get).toHaveBeenCalledTimes(2);
});
