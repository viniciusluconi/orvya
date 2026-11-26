import { Link, useLocation } from 'react-router-dom';
import { Button, Icon } from '@orvya/ui';
import { Tooltip, TooltipContent, TooltipTrigger } from '@orvya/ui/shadcn/tooltip';
import { cn } from '@orvya/ui/lib/utils';
import { useMe, usePerms, type Me } from '@/lib/auth';
import { useWelcomeOabReminder, WelcomeOabReminder } from '@/modules/onboarding/WelcomeOabReminder';

/** Aviso do rodapé do menu: o teste grátis (verde) ou a assinatura que pede ação (âmbar, o tom de atenção). */
export interface PlanNotice {
  tone: 'trial' | 'attention';
  title: string;
  detail?: string;
  action?: { label: string; to: string };
}

const PLAN_PATH = '/app/plan';

/**
 * Na frente do lembrete da OAB: o card ganha o fundo opaco do menu (o lembrete não aparece através dele) e a cor
 * translúcida do tom passa para a camada de baixo do texto (`tint`), com sombra para destacar a camada.
 */
const RAISED = 'relative z-10 bg-sidebar shadow-md before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-[inherit]';

/** Texto do período de teste: os dias em destaque e o complemento na linha de baixo. */
export function trialText(daysLeft: number | null): { title: string; detail?: string } {
  if (daysLeft === null) return { title: 'Teste grátis' };
  if (daysLeft <= 0) return { title: 'Teste grátis encerrado', detail: 'Contrate um plano para continuar' };
  return { title: `${daysLeft} ${daysLeft === 1 ? 'dia restante' : 'dias restantes'}`, detail: 'do seu teste grátis' };
}

/** Assinatura fora do teste que não está ativa, com a ação da página do plano (sem assinatura: contratar). */
const SUBSCRIPTION_NOTICE: Record<string, { title: string; detail: string; label: string }> = {
  PENDING_PAYMENT: { title: 'Pagamento pendente', detail: 'Conclua a contratação do plano', label: 'Concluir pagamento' },
  PAST_DUE: { title: 'Fatura vencida', detail: 'Regularize para manter o acesso', label: 'Regularizar' },
  SUSPENDED: { title: 'Assinatura suspensa', detail: 'Regularize para voltar a editar', label: 'Regularizar' },
  CANCELED: { title: 'Assinatura cancelada', detail: 'Contrate um plano para voltar a editar', label: 'Contratar' },
};
const NO_PLAN = { title: 'Nenhum plano ativo', detail: 'Contrate um plano para continuar', label: 'Contratar' };

/**
 * O que o fim do menu mostra. No teste grátis, os dias restantes para toda a equipe e o Contratar só para quem gerencia
 * o plano. Fora do teste, a assinatura que não está ativa, só para quem gerencia o plano (como era o Contratar do
 * cabeçalho). Nas telas do plano o botão sai, e o aviso da assinatura também: a própria página já o explica.
 */
export function planNotice(tenant: Me['tenant'], canManage: boolean, inPlanFlow: boolean): PlanNotice | null {
  if (!tenant) return null;
  if (tenant.status === 'TRIAL') {
    return { tone: 'trial', ...trialText(tenant.trialDaysLeft), action: canManage && !inPlanFlow ? { label: 'Contratar', to: PLAN_PATH } : undefined };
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
    tint: 'before:bg-success/10',
    text: 'text-success-soft-foreground dark:text-success',
    icon: 'text-success',
    button: 'bg-green-700 hover:bg-green-800 active:bg-green-800 dark:bg-green-400 dark:hover:bg-green-300 dark:active:bg-green-300',
  },
  attention: {
    surface: 'border-warning/30 bg-warning/10',
    tint: 'before:bg-warning/10',
    text: 'text-warning-soft-foreground dark:text-warning',
    icon: 'text-warning',
    button: undefined,
  },
} as const;

/**
 * Card do fim do menu lateral, com o ícone de atenção e a ação levando ao plano. No menu recuado vira um ícone de
 * 48 × 36 px, como os itens, com o texto na dica e o mesmo destino do botão.
 */
export function PlanCard({ tone, title, detail, action, raised = false }: PlanNotice & { raised?: boolean }) {
  const style = TONES[tone];
  // Na dica e no nome acessível: o complemento continua a frase ("12 dias restantes do seu teste grátis") ou, com
  // maiúscula, é outra frase ("Fatura vencida. Regularize…").
  const summary = !detail ? title : /^\p{Lu}/u.test(detail) ? `${title}. ${detail}` : `${title} ${detail}`;
  const named = action ? `${summary}. ${action.label}` : summary;
  const compactClass = cn('mx-auto mt-2 mb-3 hidden h-9 w-12 shrink-0 items-center justify-center rounded-sm border group-data-[collapsible=icon]:flex', style.surface, style.icon);
  return (
    <>
      <div data-slot="plan-card" data-tone={tone} data-raised={raised || undefined} className={cn('mx-2 mt-2 mb-1 grid shrink-0 gap-3 rounded-lg border p-3 group-data-[collapsible=icon]:hidden', style.surface, raised && [RAISED, style.tint])}>
        <p className={cn('flex gap-2 text-sm', style.text)}>
          <Icon name="exclamation-triangle" size="md" className={style.icon} />
          <span className="grid min-w-0 text-balance">
            <span className="font-normal">{title}</span>
            {detail && <> <span>{detail}</span></>}
          </span>
        </p>
        {action && (
          <Button asChild className={cn('w-full', style.button)}>
            <Link to={action.to}>{action.label}</Link>
          </Button>
        )}
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          {action ? (
            <Link to={action.to} data-slot="plan-compact" className={cn(compactClass, tone === 'trial' ? 'hover:bg-success/15' : 'hover:bg-warning/15')}>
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
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-64">{named}</TooltipContent>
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
export function OfficePlanCard({ raised = false }: { raised?: boolean }) {
  const notice = useOfficePlanNotice();
  return notice && <PlanCard {...notice} raised={raised} />;
}

/**
 * Fim do menu: com o lembrete da OAB e o card do plano juntos, o do plano fica sempre na frente e o da OAB atrás, como
 * uma gaveta que se abre ao passar o mouse na pilha (`group/notices`).
 */
export function OfficeNotices() {
  const notice = useOfficePlanNotice();
  const stacked = useWelcomeOabReminder().visible && !!notice;
  return (
    <div data-slot="office-notices" className="group/notices grid shrink-0">
      <WelcomeOabReminder stacked={stacked} />
      <OfficePlanCard raised={stacked} />
    </div>
  );
}
