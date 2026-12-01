import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { SettingsDrawer } from './SettingsDrawer';
import type { SupportSettings } from './types';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const SETTINGS: SupportSettings = { hours: 'dias úteis, das 9h às 18h', defaultHours: 'dias úteis, das 9h às 18h', retentionDays: 365, supportEmail: 'suporte@orvya.net' };

function renderDrawer(settings: SupportSettings = SETTINGS, canEdit = true) {
  vi.spyOn(api, 'get').mockResolvedValue(settings as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const onClose = vi.fn();
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><SettingsDrawer canEdit={canEdit} onClose={onClose} /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return { onClose };
}

const drawer = async () => within(await screen.findByRole('dialog', { name: 'Ajustes do atendimento' }));

describe('Atendimento › Ajustes', () => {
  it('com o horário padrão, salvar manda o horário vazio', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue(SETTINGS as never);
    const { onClose } = renderDrawer();
    const dialog = await drawer();
    await dialog.findByLabelText('Horário da equipe');
    expect(dialog.queryByRole('switch')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/support/settings', { hours: null }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('o horário digitado entra na prévia da resposta e é salvo sem os espaços das pontas', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({ ...SETTINGS, hours: 'de segunda a sábado' } as never);
    renderDrawer();
    const dialog = await drawer();
    fireEvent.change(await dialog.findByLabelText('Horário da equipe'), { target: { value: '  de segunda a sábado ' } });
    expect(dialog.getByText(/responde por aqui em de segunda a sábado/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/support/settings', { hours: 'de segunda a sábado' }));
  });

  it('sem platform.write, só leitura', async () => {
    renderDrawer(SETTINGS, false);
    const dialog = await drawer();
    expect((await dialog.findByLabelText('Horário da equipe') as HTMLInputElement).readOnly).toBe(true);
    expect((dialog.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
