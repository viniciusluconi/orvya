import { Button } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { CaptainMark } from '@/modules/captain/icons';

/**
 * Botões "Conectar com o ChatGPT/Claude" e "Desconectar do ChatGPT/Claude/Amicus": fundo preto, texto e logo brancos
 * (o padrão dos botões de login das marcas). O logo fica numa caixa de 20 px, com 10 px até o texto. O PNG do ChatGPT tem
 * cerca de 1/6 de margem de cada lado, então vai em 24 px (a margem transparente passa da caixa), e o SVG do Claude e a
 * marca do Amicus, sem margem, em 16 px: os desenhos ficam com uns 16 px visíveis.
 */
const CONNECT_BUTTON = 'gap-2.5! pr-5! pl-4! border-transparent bg-black! text-white! hover:bg-neutral-800! dark:border-white/25';

const NAME = { CHATGPT: 'ChatGPT', CLAUDE: 'Claude', AMICUS: 'Amicus' } as const;

export function ConnectAiButton({ provider, onClick, className, action = 'connect', loading, disabled, title }: {
  provider: 'CHATGPT' | 'CLAUDE' | 'AMICUS';
  onClick: () => void;
  className?: string;
  action?: 'connect' | 'disconnect';
  loading?: boolean;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <Button className={cn(CONNECT_BUTTON, className)} onClick={onClick} loading={loading} disabled={disabled} title={title}>
      <span className="flex size-5 shrink-0 items-center justify-center" aria-hidden>
        {provider === 'CHATGPT' && <img src="/brand/integrations/openai-dark.png" alt="" className="size-6 max-w-none shrink-0" />}
        {provider === 'CLAUDE' && <img src="/brand/integrations/claude-white.svg" alt="" className="size-4" />}
        {provider === 'AMICUS' && <CaptainMark size={16} className="text-white" />}
      </span>
      {action === 'connect' ? `Conectar com o ${NAME[provider]}` : `Desconectar do ${NAME[provider]}`}
    </Button>
  );
}
