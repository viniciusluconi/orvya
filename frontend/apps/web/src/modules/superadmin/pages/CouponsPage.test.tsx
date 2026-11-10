import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import CouponsPage from './CouponsPage';

const me = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/auth', () => ({ useMe: () => me.current }));

const coupon = {
  id: 'c1', code: 'BEMVINDO', description: 'Boas-vindas', discountType: 'PERCENT', discountValue: '20.00', validFrom: null, validUntil: null, maxRedemptions: 10, redeemedCount: 2,
  planCodes: ['SMART'], cycles: ['YEARLY'], isActive: true, available: true, createdAt: '2026-11-01T12:00:00Z', updatedAt: '2026-11-01T12:00:00Z',
};
const detail = { ...coupon, redemptions: [{ id: 'r1', tenant: { id: 't1', name: 'Escritório Alfa' }, planCode: 'SMART', cycle: 'YEARLY', createdAt: '2026-11-02T12:00:00Z', releasedAt: null, originalValue: '4390.00', discountValue: '878.00', finalValue: '3512.00' }] };

function renderPage() {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/superadmin/coupons') return { data: [coupon], page: 1, pageSize: 30, total: 1 } as never;
    if (path === '/superadmin/coupons/c1') return detail as never;
    if (path === '/superadmin/options/plans') return [{ code: 'SMART', name: 'Smart', isActive: true }, { code: 'VIP', name: 'VIP', isActive: true }, { code: 'OLD', name: 'Antigo', isActive: false }] as never;
    throw new Error(`GET inesperado: ${path}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/superadmin/coupons']}><FeedbackProvider><CouponsPage /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => { me.current = fixtures.me; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('cupons no Super Admin', () => {
  it('cria um cupom com o aviso das renovações e as restrições escolhidas', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(coupon);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar cupom' }));
    const dialog = await screen.findByRole('dialog', { name: 'Adicionar cupom' });
    expect(within(dialog).getByText('O desconto vale para todas as renovações enquanto o plano e o ciclo forem mantidos.')).toBeTruthy();
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Código/ }), { target: { value: 'promo10' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Desconto \(%\)/ }), { target: { value: '10' } });
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: 'VIP' }));
    expect(within(dialog).queryByRole('checkbox', { name: 'Antigo' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Mensal' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Criar cupom' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]).toEqual(['/superadmin/coupons', {
      code: 'PROMO10', discountType: 'PERCENT', discountValue: 10, description: null, validFrom: null, validUntil: null, maxRedemptions: null, planCodes: ['VIP'], cycles: ['MONTHLY'],
      isActive: true,
    }]);
  });

  it('recusa percentual acima do teto antes de enviar e mostra erro do servidor no campo', async () => {
    const post = vi.spyOn(api, 'post').mockRejectedValue(new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', { fieldErrors: [{ path: 'code', message: 'Já existe um cupom com este código.' }] }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar cupom' }));
    const dialog = await screen.findByRole('dialog', { name: 'Adicionar cupom' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Código/ }), { target: { value: 'REPETIDO' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Desconto \(%\)/ }), { target: { value: '96' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Criar cupom' }));
    expect(await within(dialog).findByText('O percentual máximo é 95%.')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Desconto \(%\)/ }), { target: { value: '15' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Criar cupom' }));
    expect(await within(dialog).findByText('Já existe um cupom com este código.')).toBeTruthy();
  });

  it('código e desconto ficam fixos na edição e nada do cadastro se perde ao salvar', async () => {
    const patch = vi.spyOn(api, 'patch').mockResolvedValue(coupon);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Editar BEMVINDO' }));
    const dialog = await screen.findByRole('dialog', { name: 'Editar cupom BEMVINDO' });
    expect(within(dialog).queryByRole('textbox', { name: /Código/ })).toBeNull();
    expect(within(dialog).getByText('20%')).toBeTruthy();
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Descrição/ }), { target: { value: 'Nova descrição' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar cupom' }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(patch.mock.calls[0][0]).toBe('/superadmin/coupons/c1');
    expect(patch.mock.calls[0][1]).toEqual({ description: 'Nova descrição', validFrom: null, validUntil: null, maxRedemptions: 10, planCodes: ['SMART'], cycles: ['YEARLY'], isActive: true });
  });

  it('desativar mantém as demais condições do cupom', async () => {
    const patch = vi.spyOn(api, 'patch').mockResolvedValue(coupon);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Desativar BEMVINDO' }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(patch.mock.calls[0][1]).toMatchObject({ isActive: false, planCodes: ['SMART'], cycles: ['YEARLY'], maxRedemptions: 10 });
  });

  it('mostra os usos e quem só consulta não altera', async () => {
    me.current = { ...fixtures.me, user: { ...fixtures.me.user, platformRole: 'SUPPORT', isPrimarySuperAdmin: false } };
    renderPage();
    expect(await screen.findByText('2 de 10')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Adicionar cupom' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Editar BEMVINDO' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ver usos de BEMVINDO' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cupom BEMVINDO' });
    expect(await within(dialog).findByText('Escritório Alfa')).toBeTruthy();
    expect(within(dialog).getByText('Usado')).toBeTruthy();
  });
});
