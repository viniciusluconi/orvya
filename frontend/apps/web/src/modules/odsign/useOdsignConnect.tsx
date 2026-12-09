import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Modal, useToast, ModalActions } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { ODSIGN_KEY, type OdsignAttempt } from './api';

/** Conectar, criar conta no ODSign (cadastro direto) ou trocar de conta (login de novo). */
export type ConnectMode = 'connect' | 'signup' | 'switch';

/** Canal entre a página de retorno (/app/odsign/conexao) e a tela que abriu a janela. */
export const CONNECT_CHANNEL = 'orvya:odsign';
export const CONNECT_MESSAGE = 'odsign:oauth';
const WINDOW_NAME = 'odsign-connect';
const POLL_MS = 2000;
const MAX_WAIT_MS = 10 * 60 * 1000;

/** Janela de 520 × 720, centralizada sobre a do Orvya. */
function popupFeatures() {
  const width = 520;
  const height = 720;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  return `popup,width=${width},height=${height},left=${left},top=${top}`;
}

/**
 * "Conectar com ODSign" no estilo do Entrar com o Google: a janela abre em branco no próprio clique (o navegador não
 * bloqueia), o Orvya cria a tentativa e leva a janela ao login e ao consentimento do ODSign. Enquanto isso, um aviso
 * espera com "Abrir de novo" e "Cancelar". A volta chega pelo BroadcastChannel e pelo postMessage da página de retorno
 * (conferindo a origem e a tentativa) e, como rede de segurança, pela consulta da tentativa a cada 2 s, por até 10 min.
 * Nada aqui depende de `window.opener` nem do `closed` da janela: um COOP no caminho (o do próprio Orvya, o login do
 * Google dentro do ODSign) corta o vínculo e faz `closed` dizer `true` com ela aberta. Bloqueada a janela, o fluxo
 * segue na mesma aba e volta às configurações. Conta ODSign diferente da do espelho: confirmação antes de gravar.
 */
export function useOdsignConnect() {
  const toast = useToast();
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState<{ attemptId: string; url: string } | null>(null);
  const [confirming, setConfirming] = useState<OdsignAttempt | null>(null);
  const [deciding, setDeciding] = useState(false);
  const settled = useRef<string | null>(null);

  const finish = useCallback(
    (attempt: OdsignAttempt) => {
      if (settled.current === `${attempt.id}:${attempt.status}`) return;
      settled.current = `${attempt.id}:${attempt.status}`;
      setWaiting(null);
      if (attempt.status === 'CONFIRM') {
        setConfirming(attempt);
        return;
      }
      setConfirming(null);
      if (attempt.status === 'CONNECTED') {
        void qc.invalidateQueries({ queryKey: ODSIGN_KEY });
        void refreshMe();
        const r = attempt.result;
        toast.success(
          r?.accountName
            ? `ODSign conectado: ${r.accountName}${r.planName ? ` (plano ${r.planName})` : ''}`
            : 'ODSign conectado.',
        );
      } else if (attempt.status === 'CANCELED') {
        toast.info(attempt.message ?? 'A conexão foi cancelada.');
      } else if (attempt.status === 'FAILED') {
        toast.error(attempt.message ?? 'Não foi possível conectar o ODSign.');
      }
    },
    [qc, refreshMe, toast],
  );

  const check = useCallback(
    async (attemptId: string) => {
      try {
        const attempt = await api.get<OdsignAttempt>(`/odsign/oauth/attempts/${attemptId}`);
        if (attempt.status !== 'PENDING') finish(attempt);
      } catch {
        // A próxima consulta tenta de novo; a espera vence em 10 min.
      }
    },
    [finish],
  );

  const start = useCallback(
    async (mode: ConnectMode) => {
      // No próprio clique, antes de qualquer espera: senão o navegador bloqueia a janela.
      const popup = window.open('', WINDOW_NAME, popupFeatures());
      setBusy(true);
      try {
        const r = await api.post<{ attemptId: string; authorizeUrl: string }>('/odsign/oauth/start', {
          mode,
        });
        settled.current = null;
        if (popup) {
          popup.location.href = r.authorizeUrl;
          setWaiting({ attemptId: r.attemptId, url: r.authorizeUrl });
        } else {
          // Janela bloqueada: o fluxo segue nesta aba e a volta traz às configurações.
          window.location.assign(r.authorizeUrl);
        }
      } catch (e) {
        popup?.close();
        toast.error(errorMessage(e));
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );

  // Espera pela volta: canal, mensagem da janela e a consulta periódica.
  useEffect(() => {
    if (!waiting) return;
    const { attemptId } = waiting;
    const onResult = (data: unknown) => {
      const d = data as { type?: string; attemptId?: string } | null;
      if (d?.type === CONNECT_MESSAGE && d.attemptId === attemptId) void check(attemptId);
    };
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CONNECT_CHANNEL) : null;
    if (channel) channel.onmessage = (e) => onResult(e.data);
    const onMessage = (e: MessageEvent) => {
      if (e.origin === window.location.origin) onResult(e.data);
    };
    window.addEventListener('message', onMessage);
    const poll = window.setInterval(() => void check(attemptId), POLL_MS);
    const deadline = window.setTimeout(() => {
      setWaiting(null);
      toast.error('A tentativa de conexão venceu. Comece de novo pelo botão Conectar com ODSign.');
    }, MAX_WAIT_MS);
    return () => {
      channel?.close();
      window.removeEventListener('message', onMessage);
      window.clearInterval(poll);
      window.clearTimeout(deadline);
    };
  }, [waiting, check, toast]);

  /** Volta pela mesma aba (janela bloqueada) ou de uma página recarregada: `?tentativa=` nas configurações. */
  const resume = useCallback(
    (attemptId: string) => {
      settled.current = null;
      void check(attemptId);
    },
    [check],
  );

  const cancel = async () => {
    const current = waiting?.attemptId ?? confirming?.id;
    setWaiting(null);
    if (!current) return;
    setDeciding(true);
    try {
      finish(await api.post<OdsignAttempt>(`/odsign/oauth/attempts/${current}/cancel`));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setDeciding(false);
      setConfirming(null);
    }
  };

  const confirm = async () => {
    if (!confirming) return;
    setDeciding(true);
    try {
      finish(await api.post<OdsignAttempt>(`/odsign/oauth/attempts/${confirming.id}/confirm`));
    } catch (e) {
      toast.error(errorMessage(e));
      setConfirming(null);
    } finally {
      setDeciding(false);
    }
  };

  const dialogs = (
    <>
      <Modal
        open={!!waiting}
        onClose={() => void cancel()}
        title="Conclua a conexão na janela do ODSign"
        description="Entre no ODSign (ou crie a conta) e clique em Permitir. Esta tela segue sozinha quando você terminar."
        size="narrow"
        footer={
          <ModalActions
            onCancel={() => void cancel()}
            cancelLoading={deciding}
            confirmLabel="Abrir de novo"
            onConfirm={() => {
              if (waiting) window.open(waiting.url, WINDOW_NAME, popupFeatures());
            }}
          />
        }
      >
        <p className="m-0 text-sm text-muted-foreground">
          Não encontrou a janela? Ela pode ter ficado atrás desta.
        </p>
      </Modal>
      <Modal
        open={!!confirming}
        onClose={() => void cancel()}
        title="A conta ODSign é outra"
        size="narrow"
        footer={
          <ModalActions
            onCancel={() => void cancel()}
            cancelDisabled={deciding}
            confirmLabel="Conectar mesmo assim"
            onConfirm={() => void confirm()}
            loading={deciding}
          />
        }
      >
        <p className="m-0 text-sm">
          Você autorizou a conta <strong>{confirming?.result?.accountName ?? 'nova'}</strong>, mas os
          envelopes do Orvya são
          {confirming?.result?.previousAccountName ? (
            <>
              {' '}
              da conta <strong>{confirming.result.previousAccountName}</strong>
            </>
          ) : (
            ' de outra conta ODSign'
          )}
          . Os envelopes antigos podem não abrir mais pela conta nova. Eles continuam na lista do Orvya, com
          os vínculos.
        </p>
      </Modal>
    </>
  );

  return { start, resume, busy: busy || !!waiting, dialogs };
}
