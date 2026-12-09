import { Icon, Tooltip } from '@orvya/ui';
import { useSidebar } from '@orvya/ui/shadcn/sidebar';
import { cn } from '@orvya/ui/lib/utils';
import { useMe } from '@/lib/auth';
import { OabArt } from '@/layouts/cardArt';
import { CARD_ACTION, CARD_IMAGE, DeckCard } from '@/layouts/DeckCard';
import type { DeckSpot } from '@/layouts/noticeDeck';
import { openWelcomeOab, useWelcomeOabAllowed, useWelcomeOabLater } from './welcomeOabState';

/** O lembrete aparece? Enquanto as boas-vindas estiverem pendentes, para quem pode informar a OAB e fora do "Lembrar depois". */
export function useWelcomeOabReminder() {
  const me = useMe();
  const allowed = useWelcomeOabAllowed();
  const [later, remindLater] = useWelcomeOabLater(me.user.id);
  return { visible: allowed && !!me.user.welcomeOabPending && !later, remindLater };
}

/**
 * Lembrete das boas-vindas no fim do menu, no desenho dos cards de novidades do Chatwoot (`DeckCard`): "Cadastrar OAB"
 * abre o modal (que também tem o "Não tenho OAB") e "Dispensar" lembra daqui a uma semana. Na pilha do fim do menu
 * (`spot`), a pilha faz a saída animada (`onDismiss`) e o clique na borda o traz para a frente (`onFront`). Não abre nada
 * sozinho. No menu recuado vira um ícone.
 */
export function WelcomeOabReminder({
  spot,
  leaving,
  onFront,
  onDismiss,
}: {
  spot?: DeckSpot;
  leaving?: boolean;
  onFront?: (keyboard: boolean) => void;
  onDismiss?: () => void;
}) {
  const { visible, remindLater } = useWelcomeOabReminder();
  if (!visible) return null;
  return <Reminder spot={spot} leaving={leaving} onFront={onFront} onDismiss={onDismiss ?? remindLater} />;
}

function Reminder({
  spot,
  leaving,
  onFront,
  onDismiss,
}: {
  spot?: DeckSpot;
  leaving?: boolean;
  onFront?: (keyboard: boolean) => void;
  onDismiss: () => void;
}) {
  const { isMobile, setOpenMobile } = useSidebar();
  const open = () => {
    // No celular o menu é uma gaveta: fecha antes, para o modal aparecer sozinho na tela.
    if (isMobile) setOpenMobile(false);
    openWelcomeOab();
  };
  return (
    <>
      <DeckCard
        slot="welcome-oab-reminder"
        spot={spot}
        leaving={leaving}
        onFront={onFront}
        title="Cadastre sua OAB"
        description="Trazemos os processos em que você atua."
        // A imagem abre o modal, como o "Cadastrar OAB" (atalho do mouse, fora do teclado e dos leitores de tela).
        media={
          <button
            type="button"
            className={cn(CARD_IMAGE, 'cursor-pointer')}
            tabIndex={-1}
            aria-hidden
            onClick={open}
          >
            <OabArt />
          </button>
        }
        action={
          <button type="button" className={CARD_ACTION} onClick={open}>
            Cadastrar OAB
          </button>
        }
        dismiss={{ onClick: onDismiss }}
      />
      <Tooltip side="right" content="Cadastre sua OAB para trazermos os processos em que você atua">
        {/* O foco do teclado é a linha com o anel claro do design system (styles/global.css), como nos demais controles. */}
        <button
          type="button"
          data-slot="welcome-oab-compact"
          onClick={open}
          className="relative mx-auto mt-2 mb-1 hidden size-8 shrink-0 items-center justify-center rounded-sm border bg-card text-primary-text shadow-sm hover:bg-accent group-data-[collapsible=icon]:flex"
        >
          <Icon name="id-card" size="lg" />
          <span className="sr-only">Cadastre sua OAB</span>
        </button>
      </Tooltip>
    </>
  );
}
