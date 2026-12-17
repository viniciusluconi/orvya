import { Link, useLocation } from 'react-router-dom';
import { Icon, IconButton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { HEADER_ICON_GLYPH, HEADER_ICON_LOOK } from '@/layouts/headerIconButton';
import { CaptainMark } from '@/modules/captain/icons';
import { useCaptainFeature } from './api';
import { useOptionalCaptainAssistant } from './assistant/CaptainAssistant';
import type { ChatMention } from './chat/api';

/** Página do chat do Assistente (aberta pelo cabeçalho e pelo menu do celular). */
export const CAPTAIN_CHAT_PATH = '/app/captain';

/** O que chega preenchido na caixa do chat vindo de outra tela (no estado da navegação, fora da URL). */
export interface CaptainChatPrefill {
  mention?: ChatMention;
  skill?: string;
  text?: string;
}

/**
 * "Conversar no chat do Assistente" a partir de um item (processo, publicação…): abre o chat com o item já citado. O item vai
 * no estado da navegação, e não na URL, para nomes de partes não ficarem no endereço nem no histórico.
 */
export function CaptainChatLink({
  prefill,
  children,
  className,
}: {
  prefill: CaptainChatPrefill;
  children: string;
  className?: string;
}) {
  const feature = useCaptainFeature('copilot');
  const assistant = useOptionalCaptainAssistant();
  if (!feature.visible) return null;
  return (
    <Link
      to={CAPTAIN_CHAT_PATH}
      state={{ captain: prefill }}
      // Abre o assistente no modo escolhido pela pessoa (barra lateral, flutuante ou tela cheia), já com o item citado.
      onClick={(e) => {
        if (!assistant || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        assistant.openCaptain({ prefill });
      }}
      // O desenho do "Experimente o Assistente" do menu lateral (a marca, o nome em degradê com brilho no hover e o rastro
      // que contorna o item), na altura compacta dos botões (11/12/2026; antes, um link azul com o ícone de conversa).
      className={cn(
        'captain-nav-item relative inline-flex h-(--control-h-sm) items-center gap-2 self-start rounded-md px-2.5 text-sm no-underline',
        className,
      )}
    >
      <Icon name="captain" className="captain-mark" aria-hidden />
      <span className="captain-text captain-shine">{children}</span>
    </Link>
  );
}

/**
 * "Assistente" na barra superior (o nome era "Copilot" até 09/12/2026): botão só com a marca do Assistente, no mesmo desenho
 * do sino e do tema (`HEADER_ICON_LOOK`; antes, uma pílula azul-clara com o nome ao lado), que leva ao painel do
 * Assistente (conversas guardadas, @ para citar itens do escritório, / para as habilidades). O nome fica na dica e no
 * rótulo acessível. O rosto animado do Assistente fica no painel, não aqui: um canvas de WebGL por página inteira não se
 * paga num botão de 22 px. Some quando o Assistente não está disponível ou o chat está desligado no escritório.
 */
export function CaptainHeaderButton({ className }: { className?: string }) {
  const feature = useCaptainFeature('copilot');
  const { pathname } = useLocation();
  if (!feature.visible) return null;
  const here = pathname === CAPTAIN_CHAT_PATH || pathname.startsWith(`${CAPTAIN_CHAT_PATH}/`);
  return (
    <IconButton
      asChild
      label="Assistente"
      className={cn(HEADER_ICON_LOOK, HEADER_ICON_GLYPH, here && 'bg-action-hover', className)}
    >
      <Link to={CAPTAIN_CHAT_PATH} aria-current={here ? 'page' : undefined} className="no-underline">
        <CaptainMark size={22} />
      </Link>
    </IconButton>
  );
}
