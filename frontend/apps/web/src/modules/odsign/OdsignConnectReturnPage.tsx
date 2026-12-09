import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, PageTitle, Spinner } from '@orvya/ui';
import { AccessCard, AccessPage } from '@/pages/access/AccessFrame';
import { CONNECT_CHANNEL, CONNECT_MESSAGE } from './useOdsignConnect';

const MESSAGES: Record<string, string> = {
  conectado: 'Você já pode fechar esta janela e voltar ao Orvya.',
  confirmar: 'A conta ODSign é outra: confirme na tela do Orvya.',
  cancelado: 'A conexão foi cancelada.',
  expirado: 'A tentativa de conexão venceu. Comece de novo pelo botão Conectar com ODSign.',
  sessao: 'A conexão começou em outra sessão do Orvya. Comece de novo pela tela do Orvya.',
  'sem-permissao': 'Só um administrador do escritório conecta o ODSign.',
  emissor: 'A resposta não veio do ODSign. Por segurança, a conexão não foi feita.',
  recusado: 'O ODSign recusou a conexão.',
  indisponivel: 'A conexão com o ODSign não está disponível no momento.',
  falhou: 'Não foi possível concluir a conexão com o ODSign. Tente de novo.',
};

/**
 * Volta da janela do ODSign (`/app/odsign/conexao?resultado=…&tentativa=…`, fora do menu do app e servida sem COOP):
 * avisa a tela que abriu a janela pelo BroadcastChannel e pelo postMessage (só para a própria origem) e tenta fechar.
 * Se a janela não fechar (fluxo na mesma aba, com a janela bloqueada), mostra o resultado e leva às configurações,
 * que terminam a conexão pela tentativa.
 */
export default function OdsignConnectReturnPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const result = params.get('resultado') ?? 'falhou';
  const attemptId = params.get('tentativa');
  const [stayed, setStayed] = useState(false);

  useEffect(() => {
    const message = { type: CONNECT_MESSAGE, attemptId, result };
    try {
      const channel = new BroadcastChannel(CONNECT_CHANNEL);
      channel.postMessage(message);
      channel.close();
    } catch {
      /* navegador sem BroadcastChannel: a tela consulta a tentativa */
    }
    try {
      window.opener?.postMessage(message, window.location.origin);
    } catch {
      /* vínculo cortado por COOP */
    }
    window.close();
    const t = window.setTimeout(() => setStayed(true), 600);
    return () => window.clearTimeout(t);
  }, [attemptId, result]);

  const settings = `/app/odsign/settings${attemptId ? `?tentativa=${encodeURIComponent(attemptId)}` : ''}`;
  return (
    <AccessPage brand="static">
      <AccessCard>
        {stayed ? (
          <div className="flex flex-col items-center gap-4 text-center">
            <PageTitle>{result === 'conectado' ? 'ODSign conectado' : 'Conexão com o ODSign'}</PageTitle>
            <p className="m-0 text-sm text-muted-foreground" role="status">
              {MESSAGES[result] ?? MESSAGES.falhou}
            </p>
            <Button onClick={() => navigate(settings, { replace: true })}>
              Ir para as configurações do ODSign
            </Button>
          </div>
        ) : (
          <Spinner label="Voltando ao Orvya…" />
        )}
      </AccessCard>
    </AccessPage>
  );
}
