import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider, TooltipProvider } from '@orvya/ui';
import { SidebarProvider } from '@orvya/ui/shadcn/sidebar';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DeckSpot } from '@/layouts/noticeDeck';
import { PhoneReminder } from './PhoneReminder';
import { closePhoneReminder, usePhoneReminderModalOpen } from './phoneReminderState';

const auth = vi.hoisted(() => ({
  phone: null as string | null,
  impersonation: null as object | null,
  refresh: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: { id: 'user', phone: auth.phone },
    tenant: { id: 'office', readOnly: false },
    impersonation: auth.impersonation,
  }),
  usePerms: () => ({ can: () => true, feature: () => true }),
  useRefreshMe: () => auth.refresh,
}));

function ModalState() {
  return <span data-testid="modal">{usePhoneReminderModalOpen() ? 'aberto' : 'fechado'}</span>;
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
            <PhoneReminder spot={spot} onFront={onFront} />
            <ModalState />
          </SidebarProvider>
        </TooltipProvider>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}
const reminder = () => document.querySelector<HTMLElement>('[data-slot="phone-reminder"]');
const inner = () => reminder()!.firstElementChild as HTMLElement;

beforeEach(() => {
  Object.assign(auth, { phone: null, impersonation: null });
  auth.refresh.mockReset();
  localStorage.clear();
  closePhoneReminder();
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

it('lembra do celular no card do Chatwoot e abre o modal só no clique', () => {
  show();
  expect(inner().className).toContain('bg-card');
  expect(inner().className).toContain('rounded-lg');
  // Título, texto em cinza e o rodapé com a ação à esquerda e o "Dispensar" à direita.
  expect(within(reminder()!).getByText('Informe seu celular')).toBeTruthy();
  expect(within(reminder()!).getByText('Para falarmos com você sobre a sua conta.').className).toContain(
    'text-muted-foreground',
  );
  expect(within(reminder()!).getByRole('button', { name: 'Dispensar' })).toBeTruthy();
  expect(screen.getByTestId('modal').textContent).toBe('fechado');
  fireEvent.click(screen.getByRole('button', { name: 'Informar celular' }));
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
  const peek = within(reminder()!).getByRole('button', { name: 'Mostrar: Informe seu celular' });
  fireEvent.click(peek, { detail: 1 });
  expect(onFront).toHaveBeenCalledWith(false);
  fireEvent.click(peek);
  expect(onFront).toHaveBeenLastCalledWith(true);

  cleanup();
  show({ depth: 0, behind: 1 });
  expect(reminder()?.dataset.deck).toBe('front');
  expect(inner().hasAttribute('inert')).toBe(false);
  expect(within(reminder()!).getByRole('button', { name: 'Informar celular' })).toBeTruthy();
});

it('"Dispensar" esconde por 30 dias, inclusive depois de recarregar', () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Dispensar' }));
  expect(reminder()).toBeNull();
  const until = Number(localStorage.getItem('orvya.phone-reminder.later.user'));
  expect(until - Date.now()).toBeGreaterThan(29 * 24 * 60 * 60 * 1000);
  cleanup();
  show();
  expect(reminder()).toBeNull();
  // Passados os 30 dias, volta.
  localStorage.setItem('orvya.phone-reminder.later.user', String(Date.now() - 1));
  cleanup();
  show();
  expect(reminder()).toBeTruthy();
});

it('some quando a conta já tem celular e em impersonação; nunca trava o uso', () => {
  auth.phone = '45999991234';
  show();
  expect(reminder()).toBeNull();
  cleanup();
  Object.assign(auth, { phone: null, impersonation: { by: 'suporte' } });
  show();
  expect(reminder()).toBeNull();
  // Sem lembrete não há nada por cima da tela: o modal só abre pelo clique no card.
  expect(screen.getByTestId('modal').textContent).toBe('fechado');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
