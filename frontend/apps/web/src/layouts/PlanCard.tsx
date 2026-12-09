import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Icon, Tooltip } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { useMe, usePerms, type Me } from '@/lib/auth';
import { useWelcomeOabReminder, WelcomeOabReminder } from '@/modules/onboarding/WelcomeOabReminder';
import { TrialArt } from './cardArt';
import { CARD_ACTION, CARD_IMAGE, DeckCard } from './DeckCard';
import { NewsCard, useDismissNews, useNewsCards } from './NewsCards';
import { DECK_DISMISS_ALL, DECK_LEAVE_MS, DECK_NEXT, deckClass, type DeckSpot } from './noticeDeck';

/** Aviso do rodapé do menu: o teste grátis (verde) ou a assinatura que pede ação (âmbar, o tom de atenção). */
export interface PlanNotice {
  tone: 'trial' | 'attention';
  title: string;
  detail?: string;
  action?: { label: string; to: string };
}

const PLAN_PATH = '/app/plan';

/** Texto do período de teste: os dias em destaque e o complemento na linha de baixo. */
export function trialText(daysLeft: number | null): { title: string; detail?: string } {
  if (daysLeft === null) return { title: 'Teste grátis' };
  if (daysLeft <= 0) return { title: 'Teste grátis encerrado', detail: 'Contrate um plano para continuar' };
  return {
    title: `${daysLeft} ${daysLeft === 1 ? 'dia restante' : 'dias restantes'}`,
    detail: 'do seu teste grátis',
  };
}

/** Assinatura fora do teste que não está ativa, com a ação da página do plano (sem assinatura: contratar). */
const SUBSCRIPTION_NOTICE: Record<string, { title: string; detail: string; label: string }> = {
  PENDING_PAYMENT: {
    title: 'Pagamento pendente',
    detail: 'Conclua a contratação do plano',
    label: 'Concluir pagamento',
  },
  PAST_DUE: { title: 'Fatura vencida', detail: 'Regularize para manter o acesso', label: 'Regularizar' },
  SUSPENDED: {
    title: 'Assinatura suspensa',
    detail: 'Regularize para voltar a editar',
    label: 'Regularizar',
  },
  CANCELED: {
    title: 'Assinatura cancelada',
    detail: 'Contrate um plano para voltar a editar',
    label: 'Contratar',
  },
};
const NO_PLAN = {
  title: 'Nenhum plano ativo',
  detail: 'Contrate um plano para continuar',
  label: 'Contratar',
};

/**
 * O que o fim do menu mostra. No teste grátis, os dias restantes para toda a equipe e o Contratar só para quem gerencia
 * o plano. Fora do teste, a assinatura que não está ativa, só para quem gerencia o plano (como era o Contratar do
 * cabeçalho). Nas telas do plano o botão sai, e o aviso da assinatura também: a própria página já o explica.
 */
export function planNotice(tenant: Me['tenant'], canManage: boolean, inPlanFlow: boolean): PlanNotice | null {
  if (!tenant) return null;
  if (tenant.status === 'TRIAL') {
    return {
      tone: 'trial',
      ...trialText(tenant.trialDaysLeft),
      action: canManage && !inPlanFlow ? { label: 'Contratar', to: PLAN_PATH } : undefined,
    };
  }
  if (tenant.subscriptionStatus === 'ACTIVE' || !canManage || inPlanFlow) return null;
  const { label, ...text } = SUBSCRIPTION_NOTICE[tenant.subscriptionStatus ?? ''] ?? NO_PLAN;
  return { tone: 'attention', ...text, action: { label, to: PLAN_PATH } };
}

/*
 * Cor de status translúcida (misturada ao fundo do menu, como nos avisos), legível nos dois temas. Teste: texto no verde
 * dos badges no claro (5,8:1) e no verde de status no escuro (5,5:1); botão verde, escuro com texto branco no claro
 * (6,7:1) e claro com texto Marinho no escuro (5,4:1). Atenção: o mesmo desenho em âmbar (texto 5,5:1 nos dois temas)
 * com o botão primário, como nos avisos de atenção do app.
 */
const TONES = {
  trial: {
    surface: 'border-success/25 bg-success/10',
    text: 'text-success-soft-foreground dark:text-success',
    icon: 'text-success',
  },
  attention: {
    surface: 'border-warning/30 bg-warning/10',
    text: 'text-warning-soft-foreground dark:text-warning',
    icon: 'text-warning',
  },
} as const;

/** Aviso do plano numa frase: "12 dias restantes do seu teste grátis"; complemento com maiúscula é outra frase ("Fatura vencida. Regularize…"). */
export function noticeSummary(title: string, detail?: string) {
  if (!detail) return title;
  return /^\p{Lu}/u.test(detail) ? `${title}. ${detail}` : `${title} ${detail}`;
}

/**
 * Card do plano no fim do menu lateral, no desenho dos cards de novidades do Chatwoot (`DeckCard`): o título na cor do
 * tom (verde no teste, âmbar na assinatura que pede ação), o complemento em cinza e a ação levando ao plano no rodapé.
 * Não tem "Dispensar". No menu recuado vira um ícone de 48 × 36 px, como os itens, com o texto na dica e o mesmo
 * destino da ação.
 */
export function PlanCard({
  tone,
  title,
  detail,
  action,
  spot,
  onFront,
}: PlanNotice & { spot?: DeckSpot; onFront?: (keyboard: boolean) => void }) {
  const style = TONES[tone];
  const summary = noticeSummary(title, detail);
  const named = action ? `${summary}. ${action.label}` : summary;
  const compactClass = cn(
    'mx-auto mt-2 mb-3 hidden h-9 w-12 shrink-0 items-center justify-center rounded-sm border group-data-[collapsible=icon]:flex',
    style.surface,
    style.icon,
  );
  return (
    <>
      <DeckCard
        slot="plan-card"
        tone={tone}
        spot={spot}
        onFront={onFront}
        title={title}
        titleClass={style.text}
        description={detail}
        // No teste, a imagem leva aos planos, como o "Contratar" (atalho do mouse, fora do teclado e dos leitores de tela).
        media={
          tone === 'trial' &&
          action && (
            <Link to={action.to} className={CARD_IMAGE} tabIndex={-1} aria-hidden>
              <TrialArt />
            </Link>
          )
        }
        action={
          action && (
            <Link to={action.to} className={CARD_ACTION}>
              {action.label}
            </Link>
          )
        }
      />
      <Tooltip side="right" content={named}>
        {action ? (
          <Link
            to={action.to}
            data-slot="plan-compact"
            className={cn(compactClass, tone === 'trial' ? 'hover:bg-success/15' : 'hover:bg-warning/15')}
          >
            <Icon name="exclamation-triangle" size="lg" />
            <span className="sr-only">{named}</span>
          </Link>
        ) : (
          // Sem destino, o foco pelo teclado ainda abre a dica (o texto também fica para leitores de tela).
          <span data-slot="plan-compact" tabIndex={0} className={compactClass}>
            <Icon name="exclamation-triangle" size="lg" />
            <span className="sr-only">{summary}</span>
          </span>
        )}
      </Tooltip>
    </>
  );
}

/** Aviso do escritório atual (teste grátis ou assinatura que pede ação), ou nada. */
export function useOfficePlanNotice(): PlanNotice | null {
  const me = useMe();
  const perms = usePerms();
  const { pathname } = useLocation();
  return planNotice(me.tenant, perms.can('plan.manage'), pathname.startsWith(PLAN_PATH));
}

/** Card do escritório atual (teste grátis ou assinatura que pede ação). */
export function OfficePlanCard({
  spot,
  onFront,
}: {
  spot?: DeckSpot;
  onFront?: (keyboard: boolean) => void;
}) {
  const notice = useOfficePlanNotice();
  return notice && <PlanCard {...notice} spot={spot} onFront={onFront} />;
}

const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Fim do menu: o card do plano, o lembrete da OAB e as Novidades do Super Admin numa pilha (`noticeDeck`), no desenho do
 * Chatwoot. Na frente, a assinatura que pede ação (urgente); depois as Novidades (as mais novas primeiro) e o lembrete da
 * OAB; o teste grátis, que não se dispensa, fica por último. O clique na borda de um card de trás troca ele com o da
 * frente (a ordem fica assim até o próximo clique; um card novo entra no fundo), e a seta embaixo alterna os cards em
 * sequência: o da frente vai para o fundo e os outros avançam um nível. "Dispensar" faz o card subir, encolher e sumir
 * (500 ms) enquanto os outros avançam; "Dispensar tudo", no topo, faz isso com todos os que se dispensam.
 */
export function OfficeNotices() {
  const notice = useOfficePlanNotice();
  const oab = useWelcomeOabReminder();
  const news = useNewsCards();
  const dismissNews = useDismissNews();
  const urgent = notice?.tone === 'attention';
  const ids = [
    ...(notice && urgent ? ['plan'] : []),
    ...news.map((item) => `news:${item.id}`),
    ...(oab.visible ? ['oab'] : []),
    ...(notice && !urgent ? ['plan'] : []),
  ];
  const [order, setOrder] = useState<string[]>([]);
  const [leaving, setLeaving] = useState<string[]>([]);
  const deck = [...order.filter((id) => ids.includes(id)), ...ids.filter((id) => !order.includes(id))];
  const staying = deck.filter((id) => !leaving.includes(id));
  const stack = useRef<HTMLDivElement>(null);
  const focusFront = useRef(false);
  const spot = (id: string): DeckSpot => ({
    depth: Math.max(0, staying.indexOf(id)),
    behind: Math.max(0, staying.length - 1),
  });
  const bring = (id: string) => (keyboard: boolean) => {
    const index = staying.indexOf(id);
    if (index <= 0) return;
    focusFront.current = keyboard;
    const swapped = [...staying];
    [swapped[0], swapped[index]] = [swapped[index], swapped[0]];
    setOrder(swapped);
  };
  // A seta: o card da frente vai para o fundo e os outros avançam, na mesma transição da pilha.
  const next = () => {
    if (staying.length > 1) setOrder([...staying.slice(1), staying[0]]);
  };
  // O card sai animado e só então é dispensado (a novidade no servidor; o lembrete da OAB por uma semana).
  const dismissOne = (id: string) =>
    id === 'oab' ? Promise.resolve(oab.remindLater()) : dismissNews.mutateAsync(id.slice('news:'.length));
  const leave = (targets: string[]) => {
    if (!targets.length) return;
    setLeaving((previous) => [...new Set([...previous, ...targets])]);
    window.setTimeout(
      () => {
        void Promise.allSettled(targets.map(dismissOne)).then(() =>
          setLeaving((previous) => previous.filter((id) => !targets.includes(id))),
        );
      },
      reducedMotion() ? 0 : DECK_LEAVE_MS,
    );
  };
  const dismissible = staying.filter(
    (id) =>
      id === 'oab' || (id.startsWith('news:') && news.find((item) => `news:${item.id}` === id)?.dismissible),
  );
  // O título clicado some ao ir para a frente: pelo teclado, o foco passa para o card que veio para a frente. Pelo
  // mouse, não (o foco num card tira a sombra dele, pela regra de foco do styles/global.css).
  useLayoutEffect(() => {
    if (!focusFront.current) return;
    focusFront.current = false;
    stack.current?.querySelector<HTMLElement>('[data-deck="front"]')?.focus({ preventScroll: true });
  }, [order]);
  if (!deck.length) return null;
  return (
    <div ref={stack} data-slot="office-notices" className={deckClass(deck.length > 1)}>
      {staying.length > 1 && dismissible.length > 0 && (
        <button
          type="button"
          data-slot="office-notices-dismiss-all"
          className={DECK_DISMISS_ALL}
          onClick={() => leave(dismissible)}
        >
          <Icon name="times" size="xs" />
          Dispensar tudo
        </button>
      )}
      <WelcomeOabReminder
        spot={spot('oab')}
        leaving={leaving.includes('oab')}
        onFront={bring('oab')}
        onDismiss={() => leave(['oab'])}
      />
      <OfficePlanCard spot={spot('plan')} onFront={bring('plan')} />
      {news.map((item) => {
        const id = `news:${item.id}`;
        return (
          <NewsCard
            key={item.id}
            notice={item}
            spot={spot(id)}
            leaving={leaving.includes(id)}
            onFront={bring(id)}
            onDismiss={() => leave([id])}
          />
        );
      })}
      {staying.length > 1 && (
        <button
          type="button"
          data-slot="office-notices-next"
          aria-label="Mostrar o próximo card"
          className={DECK_NEXT}
          onClick={next}
        >
          <Icon name="angle-down" size="xs" />
        </button>
      )}
    </div>
  );
}
