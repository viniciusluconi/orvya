import { useEffect } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import type { CaptainChatPrefill } from '../CaptainChatButton';
import { CaptainFullHost, useCaptainAssistantRoute } from '../assistant/CaptainAssistant';

/**
 * Tela cheia do Assistente (/app/captain/:chatId?), como a do Breeze: a conversa é a mesma da barra lateral e da janela
 * flutuante (assistant/CaptainAssistant.tsx); aqui só entra a moldura e a URL escolhe a conversa. Quem chega com um item
 * no estado da navegação (links antigos) abre a conversa nova com ele citado.
 */
export default function CaptainChatPage() {
  const { chatId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { syncFromRoute, openCaptain } = useCaptainAssistantRoute();
  const prefill = (location.state as { captain?: CaptainChatPrefill } | null)?.captain;

  useEffect(() => {
    syncFromRoute(chatId ?? null);
  }, [chatId, syncFromRoute]);

  useEffect(() => {
    if (!prefill) return;
    openCaptain({ prefill, mode: 'full' });
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, [prefill, openCaptain, navigate, location.pathname, location.search]);

  return (
    <>
      <h1 className="sr-only">Assistente</h1>
      <CaptainFullHost />
    </>
  );
}
