import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import PlanFormPage from './PlanFormPage';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'actor', platformRole: 'SUPER_ADMIN', isPrimarySuperAdmin: true }, memberships: [] }),
}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function renderPage() {
  vi.spyOn(api, 'get').mockResolvedValue([]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/superadmin/plans/new']}><FeedbackProvider>
    <Routes>
      <Route path="/superadmin/plans/new" element={<PlanFormPage />} />
      <Route path="/superadmin/plans/:id" element={<p>Plano cadastrado</p>} />
    </Routes>
  </FeedbackProvider></MemoryRouter></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText(/^Nome\s*\*?$/), { target: { value: 'Plano de teste' } });
  return client;
}

const created = {
  id: 'plan1', code: 'TESTE', name: 'Plano de teste', isPublic: true, isActive: true, trialDays: 10,
  maxSignatureSends: -1, maxUsers: 1, storageBytes: '1073741824', monitoredLawsuits: 0, publicationNames: 0,
  whatsappEnabled: false, features: {}, prices: [{ cycle: 'MONTHLY', value: '199.00', promoValue: null }], addons: [], subscribers: 0,
};

describe('cadastro de planos', () => {
  it('salva a promoção manual de cada ciclo com o encerramento em Brasília', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(created);
    const client = renderPage();
    fireEvent.change(screen.getByLabelText('Preço mensal', { exact: true }), { target: { value: '199,00' } });
    fireEvent.change(screen.getByLabelText('Preço anual', { exact: true }), { target: { value: '1990,00' } });
    fireEvent.change(screen.getByLabelText('Preço promocional mensal', { exact: true }), { target: { value: '159,20' } });
    fireEvent.change(screen.getByLabelText('Preço promocional anual', { exact: true }), { target: { value: '995,00' } });
    fireEvent.change(document.getElementById('pl-monthly-until')!, { target: { value: '2027-02-28' } });
    fireEvent.change(document.getElementById('pl-yearly-until')!, { target: { value: '2027-02-28' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar plano' }));
    await screen.findByText('Plano cadastrado');
    expect(post).toHaveBeenCalledWith('/superadmin/plans', expect.objectContaining({ prices: [
      { cycle: 'MONTHLY', value: '199.00', promoValue: '159.20', promoEndsAt: '2027-03-01T03:00:00.000Z' },
      { cycle: 'YEARLY', value: '1990.00', promoValue: '995.00', promoEndsAt: '2027-03-01T03:00:00.000Z' },
    ] }));
    client.clear();
  });
  it('cria o plano no formulário comercial sem inventar identificador', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(created);
    const client = renderPage();
    fireEvent.change(screen.getByLabelText('Preço mensal', { exact: true }), { target: { value: '199,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar plano' }));
    await screen.findByText('Plano cadastrado');
    expect(post).toHaveBeenCalledWith('/superadmin/plans', expect.objectContaining({ code: undefined, name: 'Plano de teste', prices: [{ cycle: 'MONTHLY', value: '199.00', promoValue: null }] }));
    client.clear();
  });

  it('permite cadastrar depois de corrigir a falta de preço', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(created);
    const client = renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Criar plano' }));
    await screen.findByText('Informe ao menos um preço.');
    expect(post).not.toHaveBeenCalled();
    // Reenviar sem corrigir continua sujeito à validação completa.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Criar plano' })); });
    expect(screen.getByText('Informe ao menos um preço.')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Preço mensal', { exact: true }), { target: { value: '199,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar plano' }));
    await screen.findByText('Plano cadastrado');
    expect(post).toHaveBeenCalledTimes(1);
    client.clear();
  });

  it.each(['mensal', 'anual'])('permite reenviar depois de corrigir um erro de preço %s retornado pela API', async (cycle) => {
    const post = vi.spyOn(api, 'post').mockRejectedValueOnce(new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'prices.0.promoValue', message: 'O preço promocional deve ser menor que o preço.' }],
    })).mockResolvedValue(created);
    const client = renderPage();
    fireEvent.change(screen.getByLabelText(`Preço ${cycle}`, { exact: true }), { target: { value: '199,00' } });
    fireEvent.click(screen.getByText('Habilitar ou editar promoção'));
    fireEvent.change(screen.getByLabelText(`Preço promocional ${cycle}`, { exact: true }), { target: { value: '299,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar plano' }));
    await screen.findByText('O preço promocional deve ser menor que o preço.');
    expect(screen.getByLabelText(`Preço promocional ${cycle}`, { exact: true }).getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(screen.getByLabelText(`Preço promocional ${cycle}`, { exact: true }), { target: { value: '99,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar plano' }));
    await screen.findByText('Plano cadastrado');
    expect(post).toHaveBeenCalledTimes(2);
    client.clear();
  });
});
