import { Link, useLocation } from 'react-router-dom';
import { Tooltip } from '@orvya/ui';
import { useCaptainFeature, useCaptainStatus } from './api';
import { useOptionalCaptainAssistant } from './assistant/CaptainAssistant';
import { CAPTAIN_CHAT_PATH } from './CaptainChatButton';
import { CaptainMark } from './icons';

/** O saldo também muda fora desta aba (triagem automática, outras pessoas do escritório): conferido a cada 5 minutos. */
const REFRESH_MS = 5 * 60_000;

/** Créditos inteiros, sem casas nem ponto de milhar ("2003"), arredondando para baixo. */
const whole = (value: number) => String(Math.max(0, Math.floor(value)));

/**
 * Saldo de créditos do Assistente no mês, no cabeçalho principal, ao lado da pesquisa (22/12/2026, a pedido do dono; antes,
 * no topo do chat): só a marca e o número, sem borda nem fundo; o ponteiro escurece os dois. Em amarelo a partir de 20% e
 * em vermelho quando acabou. A dica mostra o saldo e o total ("Créditos de IA: 2003/5000"). O clique abre um novo chat no
 * modo escolhido pela pessoa (barra lateral, flutuante ou tela cheia). Só aparece para quem usa o Assistente.
 */
export function CaptainCreditsBadge() {
  const { data: status } = useCaptainStatus(true, REFRESH_MS);
  const chat = useCaptainFeature('copilot');
  const assistant = useOptionalCaptainAssistant();
  const { pathname } = useLocation();
  const credits = status?.credits;
  if (!status?.available || !credits || !(status.canUse || credits.blocked)) return null;
  const left = whole(credits.left);
  const onChatPage = pathname === CAPTAIN_CHAT_PATH || pathname.startsWith(`${CAPTAIN_CHAT_PATH}/`);
  const state = credits.blocked ? 'blocked' : credits.low ? 'low' : undefined;
  const content = (
    <>
      <CaptainMark size={20} className="" />
      {credits.blocked ? (
        'Sem créditos'
      ) : (
        <>
          {left}
          <span className="sr-only"> {left === '1' ? 'crédito de IA restante' : 'créditos de IA restantes'}</span>
        </>
      )}
    </>
  );
  return (
    <Tooltip content={`Créditos de IA: ${left}/${whole(credits.total)}`} side="bottom">
      {chat.visible ? (
        <Link
          to={CAPTAIN_CHAT_PATH}
          data-state={state}
          className="captain-credits no-underline"
          onClick={(e) => {
            if (!assistant || e.metaKey || e.ctrlKey || e.shiftKey) return;
            e.preventDefault();
            // Na tela cheia, continua nela; o pedido vazio também sai das listas de conversas e de habilidades.
            assistant.openCaptain({ chat: null, prefill: {}, mode: onChatPage ? 'full' : undefined });
          }}
        >
          {content}
          <span className="sr-only">, abrir novo chat</span>
        </Link>
      ) : (
        <span data-state={state} className="captain-credits">
          {content}
        </span>
      )}
    </Tooltip>
  );
}
