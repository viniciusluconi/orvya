import { cn } from '@orvya/ui/lib/utils';
import type { CaptainProvider } from './api';

const BRAND = '/brand/integrations';

/**
 * Logos das contas de IA: o Amicus (a IA do Orvya, assets/brand/orvya-ia, em azul nos dois temas), o ChatGPT (openai.png
 * e openai-dark.png do Chatwoot) e o Claude (marca do simple-icons, CC0, na cor da Anthropic). No tema escuro, a versão
 * clara do ChatGPT.
 */
export function ProviderLogo({ provider, size = 20, className }: { provider: CaptainProvider; size?: number; className?: string }) {
  const style = { width: size, height: size };
  if (provider !== 'CHATGPT') {
    const file = provider === 'CLAUDE' ? 'claude' : 'amicus';
    return <img src={`${BRAND}/${file}.svg`} alt="" aria-hidden style={style} className={cn('inline-block shrink-0', className)} />;
  }
  return (
    <span className={cn('inline-flex shrink-0', className)} style={style} aria-hidden>
      <img src={`${BRAND}/openai.png`} alt="" style={style} className="dark:hidden" />
      <img src={`${BRAND}/openai-dark.png`} alt="" style={style} className="hidden dark:block" />
    </span>
  );
}
