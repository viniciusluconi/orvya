import { Link } from 'react-router-dom';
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
 * no topo do chat): só a marca, numa pílula com a mesma borda da pesquisa. Em amarelo a partir de 20% e
 * em vermelho quando acabou. Sem dica no hover. O clique abre um novo chat sempre na
 * barra lateral, na largura padrão (23/12/2026, pedido do dono). Só aparece para quem usa o Assistente.
 */
export function CaptainCreditsBadge() {
  const { data: status } = useCaptainStatus(true, REFRESH_MS);
  const chat = useCaptainFeature('copilot');
  const assistant = useOptionalCaptainAssistant();
  const credits = status?.credits;
  if (!status?.available || !credits || !(status.canUse || credits.blocked)) return null;
  const left = whole(credits.left);
  const state = credits.blocked ? 'blocked' : credits.low ? 'low' : undefined;
  const content = (
    <>
      <CaptainMark size={20} className="" />
      {/* Só o ícone aparece: o saldo fica para o leitor de tela. */}
      <span className="sr-only">{credits.blocked ? 'Sem créditos de IA' : `Créditos de IA: ${left}`}</span>
    </>
  );
  return chat.visible ? (
    <Link
      to={CAPTAIN_CHAT_PATH}
      data-state={state}
      className="captain-credits no-underline"
      onClick={(e) => {
        if (!assistant || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        // Sempre na barra lateral e na largura padrão, qualquer que seja o último modo; o pedido vazio também sai das
        // listas de conversas e de habilidades.
        assistant.openCaptain({ chat: null, prefill: {}, mode: 'side', resetWidth: true });
      }}
    >
      {content}
      <span className="sr-only">, abrir novo chat</span>
    </Link>
  ) : (
    <span data-state={state} className="captain-credits">
      {content}
    </span>
  );
}
