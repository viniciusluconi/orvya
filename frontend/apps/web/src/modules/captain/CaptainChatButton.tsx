import { Link, useLocation } from 'react-router-dom';
import { Icon, IconButton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { CaptainMark } from '@/widget/icons';
import { useCaptainFeature } from './api';
import type { ChatMention } from './chat/api';

/** Página do chat do Captain (aberta pelo cabeçalho e pelo menu do celular). */
export const CAPTAIN_CHAT_PATH = '/app/captain';

/** O que chega preenchido na caixa do chat vindo de outra tela (no estado da navegação, fora da URL). */
export interface CaptainChatPrefill {
  mention?: ChatMention;
  skill?: string;
  text?: string;
}

/**
 * "Conversar no chat do Captain" a partir de um item (processo, publicação…): abre o chat com o item já citado. O item vai
 * no estado da navegação, e não na URL, para nomes de partes não ficarem no endereço nem no histórico.
 */
export function CaptainChatLink({ prefill, children, className }: { prefill: CaptainChatPrefill; children: string; className?: string }) {
  const feature = useCaptainFeature('copilot');
  if (!feature.visible) return null;
  return (
    <Link
      to={CAPTAIN_CHAT_PATH}
      state={{ captain: prefill }}
      className={cn('captain-link inline-flex items-center gap-1.5 self-start rounded-md px-1.5 py-1 text-sm font-medium no-underline', className)}
    >
      <Icon name="comment-dot" size="sm" aria-hidden />
      {children}
    </Link>
  );
}

/**
 * "Perguntar ao Captain" na barra superior: leva à página do chat do Captain (conversas guardadas, @ para citar itens do
 * escritório, / para as habilidades). Some quando o Captain não está disponível ou o chat está desligado no escritório.
 */
export function CaptainCopilotButton({ className }: { className?: string }) {
  const feature = useCaptainFeature('copilot');
  const { pathname } = useLocation();
  if (!feature.visible) return null;
  const here = pathname === CAPTAIN_CHAT_PATH || pathname.startsWith(`${CAPTAIN_CHAT_PATH}/`);
  return (
    <IconButton asChild size="icon-sm" label="Perguntar ao Captain" className={cn(className, here && 'bg-action-hover')}>
      <Link to={CAPTAIN_CHAT_PATH} aria-current={here ? 'page' : undefined}>
        <CaptainMark size={20} />
      </Link>
    </IconButton>
  );
}
