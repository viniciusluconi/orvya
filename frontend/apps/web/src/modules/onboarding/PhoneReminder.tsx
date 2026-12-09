import { Icon, Tooltip } from '@orvya/ui';
import { useSidebar } from '@orvya/ui/shadcn/sidebar';
import { cn } from '@orvya/ui/lib/utils';
import { useMe } from '@/lib/auth';
import { PhoneArt } from '@/layouts/cardArt';
import { CARD_ACTION, CARD_IMAGE, DeckCard } from '@/layouts/DeckCard';
import type { DeckSpot } from '@/layouts/noticeDeck';
import { openPhoneReminder, usePhoneReminderAllowed, usePhoneReminderLater } from './phoneReminderState';

/** O lembrete aparece? Para quem está sem celular na conta e fora do "Dispensar" dos últimos 30 dias. */
export function usePhoneReminder() {
  const me = useMe();
  const allowed = usePhoneReminderAllowed();
  const [later, remindLater] = usePhoneReminderLater(me.user.id);
  return { visible: allowed && !later, remindLater };
}

/**
 * Lembrete do celular no fim do menu, no desenho dos cards de novidades do Chatwoot (`DeckCard`): "Informar celular"
 * abre o modal do perfil e "Dispensar" lembra daqui a 30 dias. Na pilha do fim do menu (`spot`), a pilha faz a saída
 * animada (`onDismiss`) e o clique na borda o traz para a frente (`onFront`). Não abre nada sozinho nem trava o uso.
 * No menu recuado vira um ícone.
 */
export function PhoneReminder({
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
  const { visible, remindLater } = usePhoneReminder();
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
    openPhoneReminder();
  };
  return (
    <>
      <DeckCard
        slot="phone-reminder"
        spot={spot}
        leaving={leaving}
        onFront={onFront}
        title="Informe seu celular"
        description="Para falarmos com você sobre a sua conta."
        // A imagem abre o modal, como o "Informar celular" (atalho do mouse, fora do teclado e dos leitores de tela).
        media={
          <button
            type="button"
            className={cn(CARD_IMAGE, 'cursor-pointer')}
            tabIndex={-1}
            aria-hidden
            onClick={open}
          >
            <PhoneArt />
          </button>
        }
        action={
          <button type="button" className={CARD_ACTION} onClick={open}>
            Informar celular
          </button>
        }
        dismiss={{ onClick: onDismiss }}
      />
      <Tooltip side="right" content="Informe seu celular para falarmos com você sobre a sua conta">
        {/* O foco do teclado é a linha com o anel claro do design system (styles/global.css), como nos demais controles. */}
        <button
          type="button"
          data-slot="phone-reminder-compact"
          onClick={open}
          className="relative mx-auto mt-2 mb-1 hidden size-8 shrink-0 items-center justify-center rounded-sm border bg-card text-primary-text shadow-sm hover:bg-accent group-data-[collapsible=icon]:flex"
        >
          <Icon name="mobile" size="lg" />
          <span className="sr-only">Informe seu celular</span>
        </button>
      </Tooltip>
    </>
  );
}
