import { Button, Icon, IconButton } from '@orvya/ui';
import { useSidebar } from '@orvya/ui/shadcn/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@orvya/ui/shadcn/tooltip';
import { closeButtonClass, cn } from '@orvya/ui/lib/utils';
import { useMe } from '@/lib/auth';
import { openWelcomeOab, useDeclineWelcomeOab, useWelcomeOabAllowed, useWelcomeOabLater } from './welcomeOabState';

/** O lembrete aparece? Enquanto as boas-vindas estiverem pendentes, para quem pode informar a OAB e fora do "Lembrar depois". */
export function useWelcomeOabReminder() {
  const me = useMe();
  const allowed = useWelcomeOabAllowed();
  const [later, remindLater] = useWelcomeOabLater(me.user.id);
  return { visible: allowed && !!me.user.welcomeOabPending && !later, remindLater };
}

/*
 * Gaveta atrás do card do teste grátis (`stacked`): fechada, só o título aparece acima dele, um pouco mais estreita;
 * ao passar o mouse ou com o foco do teclado na pilha (`group/notices`), ela se abre e mostra o texto e as ações. Em
 * tela de toque não há passar o mouse: fica sempre aberta.
 */
const OPEN_ON_HOVER = 'group-hover/notices:grid-rows-[1fr] group-focus-within/notices:grid-rows-[1fr] pointer-coarse:grid-rows-[1fr] [@media(hover:none)]:grid-rows-[1fr]';
const WIDEN_ON_HOVER = 'group-hover/notices:mx-2 group-focus-within/notices:mx-2 pointer-coarse:mx-2 [@media(hover:none)]:mx-2';

/**
 * Lembrete das boas-vindas no fim do menu: cartão branco com sombra, do mesmo desenho do card do teste grátis, que fica
 * sempre por cima dele quando os dois aparecem. Não abre nada sozinho: "Cadastrar OAB" abre o modal, o × lembra daqui
 * a uma semana e "Não tenho OAB" encerra as boas-vindas. No menu recuado vira um ícone.
 */
export function WelcomeOabReminder({ stacked = false }: { stacked?: boolean }) {
  const { visible, remindLater } = useWelcomeOabReminder();
  if (!visible) return null;
  return <Reminder stacked={stacked} onLater={remindLater} />;
}

function Reminder({ stacked, onLater }: { stacked: boolean; onLater: () => void }) {
  const decline = useDeclineWelcomeOab();
  const { isMobile, setOpenMobile } = useSidebar();
  const open = () => {
    // No celular o menu é uma gaveta: fecha antes, para o modal aparecer sozinho na tela.
    if (isMobile) setOpenMobile(false);
    openWelcomeOab();
  };
  return (
    <>
      <div
        data-slot="welcome-oab-reminder"
        data-stacked={stacked || undefined}
        className={cn(
          'relative mx-2 mt-2 mb-1 grid shrink-0 rounded-lg border bg-card p-3 text-card-foreground shadow-md group-data-[collapsible=icon]:hidden motion-safe:transition-[margin] motion-safe:duration-200',
          // Atrás do card do teste grátis: a borda de baixo fica escondida sob ele, com o texto acima da sobreposição.
          stacked && cn('mx-3 -mb-5 pb-5', WIDEN_ON_HOVER),
        )}
      >
        <IconButton label="Lembrar depois" className={cn(closeButtonClass, 'absolute! top-1.5 right-1.5')} onClick={onLater}>
          <Icon name="times" size="sm" />
        </IconButton>
        <p className="m-0 flex items-center gap-2 pr-6 text-sm">
          <Icon name="id-card" size="md" className="text-primary-text" />
          <span className="font-normal">Cadastre sua OAB</span>
        </p>
        <div data-slot="welcome-oab-body" className={cn('grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200', stacked ? cn('grid-rows-[0fr]', OPEN_ON_HOVER) : 'grid-rows-[1fr]')}>
          <div className="min-h-0 overflow-hidden">
            <div className="grid gap-3 pt-1">
              <p className="m-0 pl-7 text-sm text-balance text-muted-foreground">Trazemos os processos em que você atua.</p>
              <div className="grid gap-1">
                <Button type="button" className="w-full" onClick={open}>Cadastrar OAB</Button>
                <Button type="button" variant="link" size="sm" loading={decline.isPending} onClick={() => decline.mutate()}>Não tenho OAB</Button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-slot="welcome-oab-compact"
            onClick={open}
            className="relative mx-auto mt-2 mb-1 hidden h-9 w-12 shrink-0 items-center justify-center rounded-sm border bg-card text-primary-text shadow-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none group-data-[collapsible=icon]:flex"
          >
            <Icon name="id-card" size="lg" />
            <span className="sr-only">Cadastre sua OAB</span>
          </button>
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-64">Cadastre sua OAB para trazermos os processos em que você atua</TooltipContent>
      </Tooltip>
    </>
  );
}
