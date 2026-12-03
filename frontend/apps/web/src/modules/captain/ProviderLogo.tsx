import { cn } from '@orvya/ui/lib/utils';
import type { CaptainProvider } from './api';

const BRAND = '/brand/integrations';

/**
 * Logos oficiais das contas de IA: o Captain (a IA do Orvya, ícone do Captain do Chatwoot), o ChatGPT (openai.png e
 * openai-dark.png do Chatwoot) e o Claude (marca do simple-icons, CC0, na cor da Anthropic). No tema escuro, a versão
 * clara do Captain e do ChatGPT.
 */
export function ProviderLogo({ provider, size = 20, className }: { provider: CaptainProvider; size?: number; className?: string }) {
  const style = { width: size, height: size };
  if (provider === 'CLAUDE') return <img src={`${BRAND}/claude.svg`} alt="" aria-hidden style={style} className={cn('inline-block shrink-0', className)} />;
  const file = provider === 'CHATGPT' ? 'openai' : 'captain';
  return (
    <span className={cn('inline-flex shrink-0', className)} style={style} aria-hidden>
      <img src={`${BRAND}/${file}.png`} alt="" style={style} className="dark:hidden" />
      <img src={`${BRAND}/${file}-dark.png`} alt="" style={style} className="hidden dark:block" />
    </span>
  );
}
