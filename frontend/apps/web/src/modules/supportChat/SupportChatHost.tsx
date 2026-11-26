import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@orvya/ui/lib/utils';
import { useMe } from '@/lib/auth';
import { SUPPORT_CHAT_PANEL_ID, callName, knownPhone } from './chat';
import { MessengerIcon } from './MessengerIcon';
import { useSupportChat } from './useSupportChat';
import './supportChat.css';

const loadPanel = () => import('./SupportChatPanel');
const SupportChatPanel = lazy(loadPanel);

/**
 * Espaço que o botão do chat ocupa no canto inferior direito (20 px da borda, 48 px do botão e 16 px de folga, onde o
 * painel começa), para os avisos que também ficam nesse canto subirem acima dele (`var(--support-chat-clearance, 0px)`).
 */
const CLEARANCE = '5.25rem';

/**
 * Chat de suporte dentro do app, só com ícone, no canto inferior direito (montado pelo AppShell com
 * `features.supportChat`), no formato do Messenger do helpdesk do Astrea: botão redondo de 48 px que cresce ao passar o
 * mouse e troca o balão pela seta girando. O botão é leve; o painel vem no primeiro clique (ou ao passar o mouse) e fica
 * montado depois de fechado, com o rascunho e a tela em que estava. Fechado, o botão mostra quantas respostas chegaram.
 */
export default function SupportChatHost() {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
  const chat = useSupportChat({ open, userId: me.user.id });
  const unread = chat.unread;

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--support-chat-clearance', CLEARANCE);
    return () => { root.style.removeProperty('--support-chat-clearance'); };
  }, []);

  const show = () => {
    setMounted(true);
    setOpen(true);
    if (chat.phase === 'failed') void chat.retry();
  };
  const close = useCallback(() => setOpen(false), []);
  // O foco volta ao botão depois que o painel fecha: um foco pendente do painel (o campo da pergunta que acabou de
  // aparecer) não fica num campo escondido.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) launcher.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const label = open
    ? 'Fechar o chat de suporte'
    : unread
      ? `Abrir o chat de suporte (${unread} ${unread === 1 ? 'mensagem nova' : 'mensagens novas'})`
      : 'Abrir o chat de suporte';

  return (
    <>
      {mounted && (
        <Suspense fallback={null}>
          <SupportChatPanel chat={chat} open={open} onClose={close} name={callName(me.user)} phone={knownPhone(chat.status?.phone) ?? knownPhone(me.user.phone)} />
        </Suspense>
      )}
      <button
        ref={launcher}
        type="button"
        data-slot="support-chat-launcher"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? SUPPORT_CHAT_PANEL_ID : undefined}
        onClick={() => (open ? close() : show())}
        onPointerEnter={() => void loadPanel()}
        onFocus={() => void loadPanel()}
        className={cn(
          'support-chat-launcher fixed right-5 bottom-5 z-45 flex size-12 items-center justify-center rounded-full bg-button-primary text-(--identity-primary-foreground)',
          // A sombra fica em supportChat.css (a regra global de foco do app a apagava com o foco no botão).
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-outline)',
          // No celular o painel ocupa a tela e tem o próprio fechar.
          open && 'max-[520px]:hidden',
        )}
      >
        {/* Os dois ícones (desenhos do Orvya no estilo do Messenger, MessengerIcon) ficam no botão e trocam girando
            (supportChat.css): o balão fechado, a seta aberto. */}
        <span aria-hidden data-launcher-icon="chat" className="support-chat-launcher-icon"><MessengerIcon name="launcher" size={27} /></span>
        <span aria-hidden data-launcher-icon="close" className="support-chat-launcher-icon"><MessengerIcon name="chevron-down" size={24} /></span>
        {!open && unread > 0 && (
          <span aria-hidden data-slot="support-chat-unread" className="pointer-events-none absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-background bg-destructive px-1 text-[11px] leading-none font-semibold text-(--identity-primary-foreground) tabular-nums">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
    </>
  );
}
