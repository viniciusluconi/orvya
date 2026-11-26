import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@orvya/ui';
import type { Me } from '@/lib/auth';
import { OfficePlanCard, PlanCard, planNotice, trialText } from './PlanCard';

const auth = vi.hoisted(() => ({ status: 'TRIAL', subscriptionStatus: 'TRIAL' as string | null, daysLeft: 12 as number | null, canManage: true }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ tenant: { id: 't1', name: 'Escritório', status: auth.status, trialEndsAt: null, trialDaysLeft: auth.daysLeft, readOnly: false, subscriptionStatus: auth.subscriptionStatus } }),
  usePerms: () => ({ can: (action: string) => action === 'plan.manage' && auth.canManage }),
  useRefreshMe: () => vi.fn(),
}));

afterEach(() => { cleanup(); Object.assign(auth, { status: 'TRIAL', subscriptionStatus: 'TRIAL', daysLeft: 12, canManage: true }); });

const renderAt = (ui: ReactElement, path = '/app/workspace') => render(<MemoryRouter initialEntries={[path]}><TooltipProvider>{ui}</TooltipProvider></MemoryRouter>);
const card = () => document.querySelector<HTMLElement>('[data-slot="plan-card"]');
const tenant = (status: string, subscriptionStatus: string | null, trialDaysLeft: number | null = null): Me['tenant'] =>
  ({ id: 't1', name: 'Escritório', status, trialEndsAt: null, trialDaysLeft, readOnly: false, subscriptionStatus });

it('escreve os dias restantes no plural, no singular e ao fim do teste', () => {
  expect(trialText(12)).toEqual({ title: '12 dias restantes', detail: 'do seu teste grátis' });
  expect(trialText(1)).toEqual({ title: '1 dia restante', detail: 'do seu teste grátis' });
  expect(trialText(0)).toEqual({ title: 'Teste grátis encerrado', detail: 'Contrate um plano para continuar' });
  expect(trialText(null)).toEqual({ title: 'Teste grátis' });
});

it('na frente do lembrete da OAB, o card fica por cima, opaco e com sombra, sem perder a cor do tom', () => {
  renderAt(<PlanCard tone="trial" title="7 dias restantes" detail="do seu teste grátis" raised />);
  const raised = card()!;
  expect(raised.dataset.raised).toBe('true');
  for (const name of ['z-10', 'bg-sidebar', 'shadow-md', 'before:bg-success/10']) expect(raised.className).toContain(name);
  expect(raised.className).not.toContain(' bg-success/10');
  cleanup();
  renderAt(<PlanCard tone="trial" title="7 dias restantes" detail="do seu teste grátis" />);
  expect(card()!.dataset.raised).toBeUndefined();
  expect(card()!.className).toContain('bg-success/10');
});

it('no teste, mostra os dias a toda a equipe e o Contratar só a quem gerencia o plano, fora da contratação', () => {
  const contract = { label: 'Contratar', to: '/app/plan' };
  expect(planNotice(tenant('TRIAL', 'TRIAL', 12), true, false)).toEqual({ tone: 'trial', title: '12 dias restantes', detail: 'do seu teste grátis', action: contract });
  // Contratado no teste e aguardando o pagamento: segue o card do teste, como antes no cabeçalho.
  expect(planNotice(tenant('TRIAL', 'PENDING_PAYMENT', 3), true, false)).toMatchObject({ tone: 'trial', title: '3 dias restantes', action: contract });
  expect(planNotice(tenant('TRIAL', 'TRIAL', 12), false, false)).toMatchObject({ tone: 'trial', action: undefined });
  expect(planNotice(tenant('TRIAL', 'TRIAL', 12), true, true)).toMatchObject({ tone: 'trial', action: undefined });
});

it('fora do teste, leva ao menu a assinatura que pede ação, só para quem gerencia o plano', () => {
  const notice = (subscription: string | null) => planNotice(tenant('ACTIVE', subscription), true, false);
  expect(notice('ACTIVE')).toBeNull();
  expect(notice('PENDING_PAYMENT')).toEqual({ tone: 'attention', title: 'Pagamento pendente', detail: 'Conclua a contratação do plano', action: { label: 'Concluir pagamento', to: '/app/plan' } });
  expect(planNotice(tenant('PAST_DUE', 'PAST_DUE'), true, false)).toMatchObject({ tone: 'attention', title: 'Fatura vencida', action: { label: 'Regularizar' } });
  expect(planNotice(tenant('SUSPENDED', 'SUSPENDED'), true, false)).toMatchObject({ title: 'Assinatura suspensa', action: { label: 'Regularizar' } });
  expect(planNotice(tenant('CANCELED', 'CANCELED'), true, false)).toMatchObject({ title: 'Assinatura cancelada', action: { label: 'Contratar' } });
  expect(notice(null)).toMatchObject({ tone: 'attention', title: 'Nenhum plano ativo', action: { label: 'Contratar' } });
  expect(planNotice(tenant('PAST_DUE', 'PAST_DUE'), false, false)).toBeNull();
  expect(planNotice(tenant('PAST_DUE', 'PAST_DUE'), true, true)).toBeNull();
  expect(planNotice(null, true, false)).toBeNull();
});

it('desenha o aviso com o ícone de atenção, a ação levando ao plano e o ícone do menu recuado', () => {
  renderAt(<PlanCard tone="trial" title="12 dias restantes" detail="do seu teste grátis" action={{ label: 'Contratar', to: '/app/plan' }} />);
  expect(card()!.dataset.tone).toBe('trial');
  expect(card()!.textContent).toContain('12 dias restantes do seu teste grátis');
  // No menu lateral, só ícones regulares (contorno), também no aviso do plano.
  expect(card()!.querySelector('[data-icon="exclamation-triangle"]')?.hasAttribute('data-filled')).toBe(false);
  expect(within(card()!).getByRole('link', { name: 'Contratar' }).getAttribute('href')).toBe('/app/plan');
  expect(screen.getByRole('link', { name: '12 dias restantes do seu teste grátis. Contratar' }).getAttribute('href')).toBe('/app/plan');
  cleanup();
  renderAt(<PlanCard tone="attention" title="Fatura vencida" detail="Regularize para manter o acesso" action={{ label: 'Regularizar', to: '/app/plan' }} />);
  expect(card()!.dataset.tone).toBe('attention');
  expect(within(card()!).getByRole('link', { name: 'Regularizar' }).getAttribute('href')).toBe('/app/plan');
  // Complemento com maiúscula é outra frase no nome do ícone recuado.
  expect(screen.getByRole('link', { name: 'Fatura vencida. Regularize para manter o acesso. Regularizar' })).toBeTruthy();
  cleanup();
  renderAt(<PlanCard tone="trial" title="1 dia restante" detail="do seu teste grátis" />);
  expect(screen.queryAllByRole('link')).toHaveLength(0);
  expect(document.querySelector('[data-slot="plan-compact"]')?.textContent).toBe('1 dia restante do seu teste grátis');
});

it('usa o escritório atual e some quando a assinatura está ativa', () => {
  renderAt(<OfficePlanCard />);
  expect(screen.getByRole('link', { name: 'Contratar' }).getAttribute('href')).toBe('/app/plan');
  cleanup();
  renderAt(<OfficePlanCard />, '/app/plan/checkout');
  expect(card()!.textContent).toContain('12 dias restantes');
  expect(screen.queryByRole('link', { name: 'Contratar' })).toBeNull();
  cleanup();
  Object.assign(auth, { status: 'PAST_DUE', subscriptionStatus: 'PAST_DUE', daysLeft: null });
  renderAt(<OfficePlanCard />);
  expect(card()!.textContent).toContain('Fatura vencida');
  cleanup();
  Object.assign(auth, { status: 'ACTIVE', subscriptionStatus: 'ACTIVE' });
  renderAt(<OfficePlanCard />);
  expect(card()).toBeNull();
});
