import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider, TooltipProvider } from '@orvya/ui';
import { SidebarProvider } from '@orvya/ui/shadcn/sidebar';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DeckSpot } from '@/layouts/noticeDeck';
import { WelcomeOabReminder } from './WelcomeOabReminder';
import { closeWelcomeOab, useWelcomeOabModalOpen } from './welcomeOabState';

const auth = vi.hoisted(() => ({
  pending: true,
  readOnly: false,
  impersonation: null as object | null,
  refresh: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: { id: 'user', welcomeOabPending: auth.pending },
    tenant: { id: 'office', readOnly: auth.readOnly },
    impersonation: auth.impersonation,
  }),
  usePerms: () => ({ can: () => true, feature: () => true }),
  useRefreshMe: () => auth.refresh,
}));

function ModalState() {
  return <span data-testid="modal">{useWelcomeOabModalOpen() ? 'aberto' : 'fechado'}</span>;
}

const clients: QueryClient[] = [];
function show(spot?: DeckSpot, onFront?: (keyboard: boolean) => void) {
  const client = new QueryClient();
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <TooltipProvider>
          <SidebarProvider>
            <WelcomeOabReminder spot={spot} onFront={onFront} />
            <ModalState />
          </SidebarProvider>
        </TooltipProvider>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}
const reminder = () => document.querySelector<HTMLElement>('[data-slot="welcome-oab-reminder"]');
const inner = () => reminder()!.firstElementChild as HTMLElement;

beforeEach(() => {
  Object.assign(auth, { pending: true, readOnly: false, impersonation: null });
  auth.refresh.mockReset();
  localStorage.clear();
  closeWelcomeOab();
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

it('lembra de cadastrar a OAB no card do Chatwoot e abre o modal só no clique', () => {
  show();
  expect(inner().className).toContain('bg-card');
  expect(inner().className).toContain('rounded-lg');
  // Título, texto em cinza e o rodapé com a ação à esquerda e o "Dispensar" à direita.
  expect(within(reminder()!).getByText('Cadastre sua OAB')).toBeTruthy();
  expect(within(reminder()!).getByText('Trazemos os processos em que você atua.').className).toContain(
    'text-muted-foreground',
  );
  expect(within(reminder()!).getByRole('button', { name: 'Dispensar' })).toBeTruthy();
  // O "Não tenho OAB" fica no modal.
  expect(within(reminder()!).queryByRole('button', { name: 'Não tenho OAB' })).toBeNull();
  expect(screen.getByTestId('modal').textContent).toBe('fechado');
  fireEvent.click(screen.getByRole('button', { name: 'Cadastrar OAB' }));
  expect(screen.getByTestId('modal').textContent).toBe('aberto');
});

it('a imagem do card (5:2) também abre o modal', () => {
  show();
  const art = reminder()!.querySelector<HTMLElement>('button[aria-hidden="true"]')!;
  expect(art.className).toContain('aspect-[5/2]');
  expect(art.getAttribute('tabindex')).toBe('-1');
  fireEvent.click(art);
  expect(screen.getByTestId('modal').textContent).toBe('aberto');
});

it('na pilha, atrás fica menor, mais alto e mais claro, e o clique na borda o traz para a frente', () => {
  const onFront = vi.fn();
  show({ depth: 1, behind: 1 }, onFront);
  expect(reminder()?.dataset.deck).toBe('back');
  for (const name of ['z-40', 'scale-[0.95]', '-translate-y-3', 'opacity-90'])
    expect(reminder()?.className).toContain(name);
  expect(inner().hasAttribute('inert')).toBe(true);
  const peek = within(reminder()!).getByRole('button', { name: 'Mostrar: Cadastre sua OAB' });
  fireEvent.click(peek, { detail: 1 });
  expect(onFront).toHaveBeenCalledWith(false);
  fireEvent.click(peek);
  expect(onFront).toHaveBeenLastCalledWith(true);

  cleanup();
  show({ depth: 0, behind: 1 });
  expect(reminder()?.dataset.deck).toBe('front');
  for (const name of ['z-50', 'scale-100', 'opacity-100']) expect(reminder()?.className).toContain(name);
  expect(inner().hasAttribute('inert')).toBe(false);
  expect(within(reminder()!).queryByRole('button', { name: 'Mostrar: Cadastre sua OAB' })).toBeNull();
  expect(within(reminder()!).getByRole('button', { name: 'Cadastrar OAB' })).toBeTruthy();
});

it('sozinho, fica fora da pilha, com as margens do menu', () => {
  show();
  expect(reminder()?.dataset.deck).toBeUndefined();
  expect(reminder()?.className).toContain('mx-2');
  expect(inner().hasAttribute('inert')).toBe(false);
});

it('"Dispensar" esconde por uma semana, inclusive depois de recarregar', () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Dispensar' }));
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
