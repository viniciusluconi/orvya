import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import SettingsTab from './SettingsTab';

const access = vi.hoisted(() => ({ admin: true }));
vi.mock('@/lib/auth', () => ({ usePerms: () => ({ can: () => access.admin, readOnly: false }) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  access.admin = true;
});

function openSettings() {
  const billing = {
    nextInvoiceNumber: 8,
    taxes: [],
    simplesNacional: true,
    serviceType: 'Serviço antigo',
    notes: 'Observações antigas',
  };
  vi.spyOn(api, 'get').mockImplementation(
    async (path) => (path === '/office/billing-settings' ? billing : []) as never,
  );
  render(
    <MemoryRouter initialEntries={['/app/financial/settings?section=billing']}>
      <QueryClientProvider client={new QueryClient()}>
        <FeedbackProvider>
          <SettingsTab />
        </FeedbackProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

it('edita somente os campos de faturamento exibidos no Financeiro', async () => {
  const save = vi.spyOn(api, 'put').mockResolvedValue({});
  openSettings();
  await screen.findByText('Próxima fatura');
  expect(screen.queryByText('Serviço antigo')).toBeNull();
  expect(screen.queryByText('Observações antigas')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Editar dados do faturamento' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.queryByLabelText('Tipo de serviço')).toBeNull();
  expect(dialog.queryByLabelText('Observações')).toBeNull();
  fireEvent.change(dialog.getByLabelText(/Próxima fatura/), { target: { value: '9' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith('/office/billing-settings', {
      nextInvoiceNumber: 9,
      taxes: [],
      simplesNacional: true,
    }),
  );
});

it('o acesso direto sem permissão administrativa não consulta o faturamento', async () => {
  access.admin = false;
  openSettings();
  // As seções ficam num menu suspenso aberto pelo título da seção: sem permissão, abre em Contas e não lista Faturamento.
  const sections = await screen.findByRole('button', { name: 'Configurações do financeiro: Contas' });
  fireEvent.keyDown(sections, { key: 'Enter' });
  const menu = await screen.findByRole('menu', { name: 'Configurações do financeiro' });
  expect(within(menu).getByRole('menuitem', { name: /Contas/ })).toBeTruthy();
  expect(within(menu).queryByRole('menuitem', { name: /Faturamento/ })).toBeNull();
  expect(screen.queryByText('Próxima fatura')).toBeNull();
  expect(api.get).not.toHaveBeenCalledWith('/office/billing-settings', undefined, expect.anything());
});
