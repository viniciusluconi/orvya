import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@orvya/ui';
import type { Me } from '@/lib/auth';
import { OfficeNotices, OfficePlanCard, PlanCard, planNotice, trialText } from './PlanCard';

const auth = vi.hoisted(() => ({
  status: 'TRIAL',
  subscriptionStatus: 'TRIAL' as string | null,
  daysLeft: 12 as number | null,
  canManage: true,
}));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    tenant: {
      id: 't1',
      name: 'Escritório',
      status: auth.status,
      trialEndsAt: null,
      trialDaysLeft: auth.daysLeft,
      readOnly: false,
      subscriptionStatus: auth.subscriptionStatus,
    },
  }),
  usePerms: () => ({ can: (action: string) => action === 'plan.manage' && auth.canManage }),
  useRefreshMe: () => vi.fn(),
}));

// O lembrete da OAB de mentira: só o título, que chama `onFront` como o de verdade.
const oab = vi.hoisted(() => ({ visible: false, later: vi.fn() }));
vi.mock('@/modules/onboarding/WelcomeOabReminder', () => ({
  useWelcomeOabReminder: () => ({ visible: oab.visible, remindLater: oab.later }),
  WelcomeOabReminder: ({
    spot,
    leaving,
    onFront,
  }: {
    spot?: { depth: number };
    leaving?: boolean;
    onFront?: (keyboard: boolean) => void;
  }) =>
    oab.visible ? (
      <div data-slot="welcome-oab-reminder" data-depth={spot?.depth} data-leaving={leaving || undefined}>
        <button type="button" onClick={(e) => onFront?.(e.detail === 0)}>
          Cadastre sua OAB
        </button>
      </div>
    ) : null,
}));

// O lembrete do celular de mentira: só o título, que chama `onFront` como o de verdade.
const phone = vi.hoisted(() => ({ visible: false, later: vi.fn() }));
vi.mock('@/modules/onboarding/PhoneReminder', () => ({
  usePhoneReminder: () => ({ visible: phone.visible, remindLater: phone.later }),
  PhoneReminder: ({
    spot,
    leaving,
    onFront,
  }: {
    spot?: { depth: number };
    leaving?: boolean;
    onFront?: (keyboard: boolean) => void;
  }) =>
    phone.visible ? (
      <div data-slot="phone-reminder" data-depth={spot?.depth} data-leaving={leaving || undefined}>
        <button type="button" onClick={(e) => onFront?.(e.detail === 0)}>
          Informe seu celular
        </button>
      </div>
    ) : null,
}));

// As Novidades de mentira: só o título, que chama `onFront` como o card de verdade.
const news = vi.hoisted(() => ({
  items: [] as { id: string; title: string; dismissible: boolean }[],
  dismiss: vi.fn(async () => undefined),
}));
vi.mock('./NewsCards', () => ({
  useNewsCards: () => news.items,
  useDismissNews: () => ({ mutateAsync: news.dismiss }),
  NewsCard: ({
    notice,
    spot,
    leaving,
    onFront,
  }: {
    notice: { id: string; title: string };
    spot?: { depth: number };
    leaving?: boolean;
    onFront?: (keyboard: boolean) => void;
  }) => (
    <div data-slot="news-card" data-depth={spot?.depth} data-leaving={leaving || undefined}>
      <button type="button" onClick={(e) => onFront?.(e.detail === 0)}>
        {notice.title}
      </button>
    </div>
  ),
}));

/** Desfaz a troca do `matchMedia` feita por `telaEstreita`. */
let restoreMatchMedia: (() => void) | null = null;

afterEach(() => {
  cleanup();
  restoreMatchMedia?.();
  restoreMatchMedia = null;
  oab.visible = false;
  oab.later.mockReset();
  phone.visible = false;
  phone.later.mockReset();
  news.items = [];
  news.dismiss.mockClear();
  Object.assign(auth, { status: 'TRIAL', subscriptionStatus: 'TRIAL', daysLeft: 12, canManage: true });
});

/**
 * Tela estreita (abaixo de 1280 px), onde o card do fim do menu mostra o teste grátis: desde 09/12/2026 o aviso do
 * teste mora na barra superior e `useOfficePlanNotice` esconde o card do teste onde o cabeçalho o cabe. O
 * `src/test/setup.ts` simula desktop — toda consulta `min-width` casa —, então os casos do card do teste trocam o
 * `matchMedia` por este. `semAnimacao` liga o "prefers-reduced-motion", para a saída do card dispensado não esperar os
 * 500 ms da transição.
 */
function telaEstreita(semAnimacao = false) {
  const previous = window.matchMedia;
  restoreMatchMedia = () => {
    window.matchMedia = previous;
  };
  window.matchMedia = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? semAnimacao : false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const renderAt = (ui: ReactElement, path = '/app/workspace') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <TooltipProvider>{ui}</TooltipProvider>
    </MemoryRouter>,
  );
const card = () => document.querySelector<HTMLElement>('[data-slot="plan-card"]');
const tenant = (
  status: string,
  subscriptionStatus: string | null,
  trialDaysLeft: number | null = null,
): Me['tenant'] => ({
  id: 't1',
  name: 'Escritório',
  status,
  trialEndsAt: null,
  trialDaysLeft,
  readOnly: false,
  subscriptionStatus,
});

it('escreve os dias restantes no plural, no singular e ao fim do teste', () => {
  expect(trialText(12)).toEqual({ title: '12 dias restantes', detail: 'do seu teste grátis' });
  expect(trialText(1)).toEqual({ title: '1 dia restante', detail: 'do seu teste grátis' });
  expect(trialText(0)).toEqual({
    title: 'Teste grátis encerrado',
    detail: 'Contrate um plano para continuar',
  });
  expect(trialText(null)).toEqual({ title: 'Teste grátis' });
});

it('no card do Chatwoot: título na cor do tom, complemento em cinza e "Contratar" no rodapé; atrás, menor, mais alto e mais claro', () => {
  const onFront = vi.fn();
  const contract = { label: 'Contratar', to: '/app/plan' };
  renderAt(
    <PlanCard
      tone="trial"
      title="7 dias restantes"
      detail="do seu teste grátis"
      action={contract}
      spot={{ depth: 0, behind: 1 }}
      onFront={onFront}
    />,
  );
  const front = card()!;
  expect(front.dataset.deck).toBe('front');
  for (const name of ['z-50', 'scale-100', 'translate-y-0', 'opacity-100'])
    expect(front.className).toContain(name);
  expect((front.firstElementChild as HTMLElement).className).toContain('bg-card');
  expect(within(front).getByText('7 dias restantes').className).toContain('text-success-soft-foreground');
  expect(within(front).getByText('do seu teste grátis').className).toContain('text-muted-foreground');
  expect(within(front).getByRole('link', { name: 'Contratar' }).getAttribute('href')).toBe('/app/plan');
  // A imagem do teste (5:2) leva aos planos, como o "Contratar", fora do teclado e dos leitores de tela.
  const art = front.querySelector<HTMLElement>('a[aria-hidden="true"]')!;
  expect(art.getAttribute('href')).toBe('/app/plan');
  expect(art.getAttribute('tabindex')).toBe('-1');
  expect(art.className).toContain('aspect-[5/2]');
  // Não se dispensa.
  expect(within(front).queryByRole('button')).toBeNull();
  cleanup();

  renderAt(
    <PlanCard
      tone="trial"
      title="7 dias restantes"
      detail="do seu teste grátis"
      action={contract}
      spot={{ depth: 2, behind: 2 }}
      onFront={onFront}
    />,
  );
  const back = card()!;
  expect(back.dataset.deck).toBe('back');
  for (const name of ['z-30', 'scale-[0.9]', '-translate-y-6', 'opacity-70'])
    expect(back.className).toContain(name);
  expect((back.firstElementChild as HTMLElement).hasAttribute('inert')).toBe(true);
  fireEvent.click(within(back).getByRole('button', { name: 'Mostrar: 7 dias restantes' }), { detail: 1 });
  expect(onFront).toHaveBeenCalledWith(false);
  cleanup();

  renderAt(<PlanCard tone="trial" title="7 dias restantes" detail="do seu teste grátis" />);
  expect(card()!.dataset.deck).toBeUndefined();
  expect(card()!.className).toContain('mx-2');
});

it('na pilha, as Novidades vêm na frente, depois os lembretes da OAB e do celular, e o teste grátis por último; o clique na borda troca com o da frente', () => {
  telaEstreita();
  oab.visible = true;
  phone.visible = true;
  news.items = [{ id: 'n1', title: 'Nova agenda', dismissible: true }];
  renderAt(<OfficeNotices />);
  const reminder = () => document.querySelector<HTMLElement>('[data-slot="welcome-oab-reminder"]')!;
  const newsCard = () => document.querySelector<HTMLElement>('[data-slot="news-card"]')!;
  expect(document.querySelector('[data-slot="office-notices"]')!.className).toContain('pt-8');
  const phoneCard = () => document.querySelector<HTMLElement>('[data-slot="phone-reminder"]')!;
  expect(newsCard().dataset.depth).toBe('0');
  expect(reminder().dataset.depth).toBe('1');
  expect(phoneCard().dataset.depth).toBe('2');
  expect(card()!.dataset.deck).toBe('back');
  expect(card()!.className).toContain('scale-[0.85]');
  // Pelo teclado (clique sem `detail`), o teste vem para a frente e o foco vai com ele.
  fireEvent.click(within(card()!).getByRole('button', { name: 'Mostrar: 12 dias restantes' }));
  expect(card()!.dataset.deck).toBe('front');
  expect(newsCard().dataset.depth).toBe('3');
  expect(reminder().dataset.depth).toBe('1');
  expect(phoneCard().dataset.depth).toBe('2');
  expect(document.activeElement).toBe(card());
  // Pelo mouse, a novidade volta para a frente.
  fireEvent.click(screen.getByRole('button', { name: 'Nova agenda' }), { detail: 1 });
  expect(newsCard().dataset.depth).toBe('0');
  expect(card()!.dataset.deck).toBe('back');
});

it('a seta embaixo alterna os cards em sequência: o da frente vai para o fundo e os outros avançam', () => {
  telaEstreita();
  oab.visible = true;
  news.items = [{ id: 'n1', title: 'Nova agenda', dismissible: true }];
  renderAt(<OfficeNotices />);
  const reminder = () => document.querySelector<HTMLElement>('[data-slot="welcome-oab-reminder"]')!;
  const newsCard = () => document.querySelector<HTMLElement>('[data-slot="news-card"]')!;
  // Espaço embaixo para a metade de baixo da seta, que fica sobre a borda do card da frente; só o ícone, um pouco transparente.
  expect(document.querySelector('[data-slot="office-notices"]')!.className).toContain('pb-4');
  const next = screen.getByRole('button', { name: 'Mostrar o próximo card' });
  for (const name of ['opacity-60', 'bg-transparent', 'border-0']) expect(next.className).toContain(name);
  expect(next.className).not.toContain('outline');
  fireEvent.click(next);
  expect(reminder().dataset.depth).toBe('0');
  expect(card()!.className).toContain('scale-[0.95]');
  expect(newsCard().dataset.depth).toBe('2');
  fireEvent.click(next);
  expect(card()!.dataset.deck).toBe('front');
  expect(newsCard().dataset.depth).toBe('1');
  expect(reminder().dataset.depth).toBe('2');
  fireEvent.click(next);
  expect(newsCard().dataset.depth).toBe('0');
});

it('a assinatura que pede ação fica na frente das Novidades', () => {
  Object.assign(auth, { status: 'PAST_DUE', subscriptionStatus: 'PAST_DUE', daysLeft: null });
  news.items = [{ id: 'n1', title: 'Nova agenda', dismissible: true }];
  renderAt(<OfficeNotices />);
  expect(card()!.dataset.deck).toBe('front');
  expect(document.querySelector<HTMLElement>('[data-slot="news-card"]')!.dataset.depth).toBe('1');
});

it('"Dispensar tudo" tira as Novidades e os lembretes da OAB e do celular, e o teste grátis fica', async () => {
  telaEstreita(true);
  oab.visible = true;
  phone.visible = true;
  news.items = [{ id: 'n1', title: 'Nova agenda', dismissible: true }];
  renderAt(<OfficeNotices />);
  fireEvent.click(screen.getByRole('button', { name: 'Dispensar tudo' }));
  expect(document.querySelector<HTMLElement>('[data-slot="news-card"]')!.dataset.leaving).toBe('true');
  expect(document.querySelector<HTMLElement>('[data-slot="welcome-oab-reminder"]')!.dataset.leaving).toBe(
    'true',
  );
  expect(document.querySelector<HTMLElement>('[data-slot="phone-reminder"]')!.dataset.leaving).toBe('true');
  // O teste grátis vem para a frente enquanto os outros saem.
  expect(card()!.dataset.deck).toBe('front');
  await waitFor(() => expect(news.dismiss).toHaveBeenCalledWith('n1'));
  expect(oab.later).toHaveBeenCalled();
  expect(phone.later).toHaveBeenCalled();
});

it('no teste, mostra os dias a toda a equipe e o Contratar só a quem gerencia o plano, fora da contratação', () => {
  const contract = { label: 'Contratar', to: '/app/plan' };
  expect(planNotice(tenant('TRIAL', 'TRIAL', 12), true, false)).toEqual({
    tone: 'trial',
    title: '12 dias restantes',
    detail: 'do seu teste grátis',
    action: contract,
  });
  // Contratado no teste e aguardando o pagamento: segue o card do teste, como antes no cabeçalho.
  expect(planNotice(tenant('TRIAL', 'PENDING_PAYMENT', 3), true, false)).toMatchObject({
    tone: 'trial',
    title: '3 dias restantes',
    action: contract,
  });
  expect(planNotice(tenant('TRIAL', 'TRIAL', 12), false, false)).toMatchObject({
    tone: 'trial',
    action: undefined,
  });
  expect(planNotice(tenant('TRIAL', 'TRIAL', 12), true, true)).toMatchObject({
    tone: 'trial',
    action: undefined,
  });
});

it('fora do teste, leva ao menu a assinatura que pede ação, só para quem gerencia o plano', () => {
  const notice = (subscription: string | null) => planNotice(tenant('ACTIVE', subscription), true, false);
  expect(notice('ACTIVE')).toBeNull();
  expect(notice('PENDING_PAYMENT')).toEqual({
    tone: 'attention',
    title: 'Pagamento pendente',
    detail: 'Conclua a contratação do plano',
    action: { label: 'Concluir pagamento', to: '/app/plan' },
  });
  expect(planNotice(tenant('PAST_DUE', 'PAST_DUE'), true, false)).toMatchObject({
    tone: 'attention',
    title: 'Fatura vencida',
    action: { label: 'Regularizar' },
  });
  expect(planNotice(tenant('SUSPENDED', 'SUSPENDED'), true, false)).toMatchObject({
    title: 'Assinatura suspensa',
    action: { label: 'Regularizar' },
  });
  expect(planNotice(tenant('CANCELED', 'CANCELED'), true, false)).toMatchObject({
    title: 'Assinatura cancelada',
    action: { label: 'Contratar' },
  });
  expect(notice(null)).toMatchObject({
    tone: 'attention',
    title: 'Nenhum plano ativo',
    action: { label: 'Contratar' },
  });
  expect(planNotice(tenant('PAST_DUE', 'PAST_DUE'), false, false)).toBeNull();
  expect(planNotice(tenant('PAST_DUE', 'PAST_DUE'), true, true)).toBeNull();
  expect(planNotice(null, true, false)).toBeNull();
});

it('desenha o aviso com o ícone de atenção, a ação levando ao plano e o ícone do menu recuado', () => {
  renderAt(
    <PlanCard
      tone="trial"
      title="12 dias restantes"
      detail="do seu teste grátis"
      action={{ label: 'Contratar', to: '/app/plan' }}
    />,
  );
  expect(card()!.dataset.tone).toBe('trial');
  // O título e o complemento, como nos cards de novidades do Chatwoot.
  expect(within(card()!).getByText('12 dias restantes')).toBeTruthy();
  expect(within(card()!).getByText('do seu teste grátis')).toBeTruthy();
  // No menu lateral, só ícones regulares (contorno), também no aviso do plano.
  expect(
    document.querySelector('[data-slot="plan-compact"] [data-icon="exclamation-triangle"] svg path'),
  ).toBeTruthy();
  expect(within(card()!).getByRole('link', { name: 'Contratar' }).getAttribute('href')).toBe('/app/plan');
  expect(
    screen
      .getByRole('link', { name: '12 dias restantes do seu teste grátis. Contratar' })
      .getAttribute('href'),
  ).toBe('/app/plan');
  cleanup();
  renderAt(
    <PlanCard
      tone="attention"
      title="Fatura vencida"
      detail="Regularize para manter o acesso"
      action={{ label: 'Regularizar', to: '/app/plan' }}
    />,
  );
  expect(card()!.dataset.tone).toBe('attention');
  expect(within(card()!).getByRole('link', { name: 'Regularizar' }).getAttribute('href')).toBe('/app/plan');
  // Complemento com maiúscula é outra frase no nome do ícone recuado.
  expect(
    screen.getByRole('link', { name: 'Fatura vencida. Regularize para manter o acesso. Regularizar' }),
  ).toBeTruthy();
  cleanup();
  renderAt(<PlanCard tone="trial" title="1 dia restante" detail="do seu teste grátis" />);
  expect(screen.queryAllByRole('link')).toHaveLength(0);
  expect(document.querySelector('[data-slot="plan-compact"]')?.textContent).toBe(
    '1 dia restante do seu teste grátis',
  );
});

it('usa o escritório atual e some quando a assinatura está ativa', () => {
  // No desktop o teste grátis fica na barra superior, e não no card do fim do menu (09/12/2026).
  renderAt(<OfficePlanCard />);
  expect(card()).toBeNull();
  cleanup();
  telaEstreita();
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
