import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider, TooltipProvider } from '@orvya/ui';
import { SidebarProvider } from '@orvya/ui/shadcn/sidebar';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { WelcomeOabReminder } from './WelcomeOabReminder';
import { closeWelcomeOab, useWelcomeOabModalOpen } from './welcomeOabState';

const auth = vi.hoisted(() => ({ pending: true, readOnly: false, impersonation: null as object | null, refresh: vi.fn() }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'user', welcomeOabPending: auth.pending }, tenant: { id: 'office', readOnly: auth.readOnly }, impersonation: auth.impersonation }),
  usePerms: () => ({ can: () => true, feature: () => true }),
  useRefreshMe: () => auth.refresh,
}));

function ModalState() {
  return <span data-testid="modal">{useWelcomeOabModalOpen() ? 'aberto' : 'fechado'}</span>;
}

const clients: QueryClient[] = [];
function show(stacked = false) {
  const client = new QueryClient(); clients.push(client);
  return render(
    <QueryClientProvider client={client}><FeedbackProvider><TooltipProvider><SidebarProvider>
      <WelcomeOabReminder stacked={stacked} /><ModalState />
    </SidebarProvider></TooltipProvider></FeedbackProvider></QueryClientProvider>,
  );
}
const reminder = () => document.querySelector<HTMLElement>('[data-slot="welcome-oab-reminder"]');

beforeEach(() => { Object.assign(auth, { pending: true, readOnly: false, impersonation: null }); auth.refresh.mockReset(); localStorage.clear(); closeWelcomeOab(); });
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); });

it('lembra de cadastrar a OAB num cartão branco com sombra e abre o modal só no clique', () => {
  show();
  expect(reminder()?.className).toContain('bg-card');
  expect(reminder()?.className).toContain('shadow-md');
  expect(within(reminder()!).getByText('Cadastre sua OAB')).toBeTruthy();
  expect(screen.getByTestId('modal').textContent).toBe('fechado');
  fireEvent.click(screen.getByRole('button', { name: 'Cadastrar OAB' }));
  expect(screen.getByTestId('modal').textContent).toBe('aberto');
});

it('com o teste grátis, fica atrás dele como gaveta fechada e se abre ao passar o mouse ou com o foco', () => {
  show(true);
  expect(reminder()?.dataset.stacked).toBe('true');
  expect(reminder()?.className).toContain('-mb-5');
  expect(reminder()?.className).not.toContain('z-10');
  const body = document.querySelector<HTMLElement>('[data-slot="welcome-oab-body"]')!;
  expect(body.className).toContain('grid-rows-[0fr]');
  expect(body.className).toContain('group-hover/notices:grid-rows-[1fr]');
  expect(body.className).toContain('group-focus-within/notices:grid-rows-[1fr]');
  // Sem mouse (toque), fica aberta.
  expect(body.className).toContain('pointer-coarse:grid-rows-[1fr]');
});

it('sozinho, aparece aberto', () => {
  show();
  expect(document.querySelector<HTMLElement>('[data-slot="welcome-oab-body"]')!.className).toContain('grid-rows-[1fr]');
  expect(document.querySelector<HTMLElement>('[data-slot="welcome-oab-body"]')!.className).not.toContain('grid-rows-[0fr]');
});

it('"Lembrar depois" esconde por uma semana, inclusive depois de recarregar', () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Lembrar depois' }));
  expect(reminder()).toBeNull();
  const until = Number(localStorage.getItem('orvya.welcome-oab.later.user'));
  expect(until - Date.now()).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);
  cleanup();
  show();
  expect(reminder()).toBeNull();
  // Passada a semana, volta.
  localStorage.setItem('orvya.welcome-oab.later.user', String(Date.now() - 1));
  cleanup();
  show();
  expect(reminder()).toBeTruthy();
});

it('"Não tenho OAB" encerra as boas-vindas no servidor', async () => {
  const del = vi.spyOn(api, 'del').mockResolvedValue(undefined as never);
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Não tenho OAB' }));
  await waitFor(() => expect(del).toHaveBeenCalledWith('/lawsuit-monitors/welcome-oab'));
  await waitFor(() => expect(auth.refresh).toHaveBeenCalled());
});

it('some depois das boas-vindas, em impersonação e no escritório somente leitura', () => {
  auth.pending = false;
  show();
  expect(reminder()).toBeNull();
  cleanup();
  Object.assign(auth, { pending: true, impersonation: { by: 'suporte' } });
  show();
  expect(reminder()).toBeNull();
  cleanup();
  Object.assign(auth, { impersonation: null, readOnly: true });
  show();
  expect(reminder()).toBeNull();
});
