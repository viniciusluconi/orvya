import { useEffect, useRef, useState } from 'react';
import { Banner, Button, Field, FormStack, Modal, Spinner, TextInput, useToast } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { buttonVariants } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';

/** Situação de um login pelo servidor (serviço ai-login): o link e, no Codex, o código de uso único. */
export interface CliLoginView {
  id: string;
  provider: 'CLAUDE' | 'CODEX' | '';
  status: 'starting' | 'waiting' | 'completing' | 'done' | 'error' | 'expired' | 'cancelled';
  url: string | null;
  userCode: string | null;
  needsCode: boolean;
  error: string | null;
}

type Response<T> = { login: CliLoginView } & Partial<T>;

/** O motivo do erro: a mensagem do campo (ex.: "A Anthropic recusou este token") em vez de "Revise os campos indicados". */
const reason = (e: unknown) => (e instanceof ApiError && e.details?.fieldErrors?.[0]?.message) || errorMessage(e);

/**
 * Popup "Conectar com o Claude/ChatGPT" pelo servidor: o Orvya roda o `claude setup-token` ou o
 * `codex login --device-auth` num ambiente isolado e mostra aqui o link da conta da pessoa.
 * - Claude: abrir o link, entrar na conta e colar o código que o claude.ai mostra no fim.
 * - ChatGPT (Codex): abrir o link e digitar o código de uso único; o Orvya percebe sozinho quando o login termina.
 * A cada 2 s a tela consulta o login; ao concluir, a API já guardou a credencial e devolve a conta atualizada.
 *
 * `base` é a rota dos logins (`/captain/account/cli-login` no escritório, `/superadmin/captain/settings/cli-login`
 * no Motor); `onConnected` recebe a resposta final (com a conta ou as configurações).
 */
export function CliLoginModal<T>({ provider, base, onClose, onConnected }: {
  provider: 'CLAUDE' | 'CODEX';
  base: string;
  onClose: () => void;
  onConnected: (response: Response<T>) => void;
}) {
  const toast = useToast();
  const [login, setLogin] = useState<CliLoginView | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const current = useRef<string | null>(null);
  // Link novo ou nova tentativa depois de um código recusado: o código antigo não vale mais.
  const lastUrl = useRef<string | null>(null);
  useEffect(() => {
    if (login?.url && login.url !== lastUrl.current) {
      if (lastUrl.current) setCode('');
      lastUrl.current = login.url;
    }
    if (login?.status === 'starting' && login.error) setCode('');
  }, [login?.url, login?.status, login?.error]);
  const name = provider === 'CLAUDE' ? 'Claude' : 'ChatGPT';

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLogin(null);
    setFailure(null);
    setCode('');
    const poll = async (id: string) => {
      try {
        const r = await api.get<Response<T>>(`${base}/${id}`);
        if (!alive) return;
        setLogin(r.login);
        if (r.login.status === 'done') {
          current.current = null;
          onConnected(r);
          toast.success(`${name} conectado.`);
          return;
        }
        if (['error', 'expired', 'cancelled'].includes(r.login.status)) {
          current.current = null;
          return;
        }
      } catch (e) {
        if (!alive) return;
        setFailure(reason(e));
        current.current = null;
        return;
      }
      timer = setTimeout(() => void poll(id), 2000);
    };
    void (async () => {
      try {
        const r = await api.post<Response<T>>(base, { provider });
        if (!alive) {
          void api.del(`${base}/${r.login.id}`).catch(() => undefined);
          return;
        }
        current.current = r.login.id;
        setLogin(r.login);
        timer = setTimeout(() => void poll(r.login.id), 1000);
      } catch (e) {
        if (alive) setFailure(reason(e));
      }
    })();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      // Fechou o popup antes de concluir: o login no servidor é cancelado e o diretório apagado.
      if (current.current) void api.del(`${base}/${current.current}`).catch(() => undefined);
      current.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, provider, attempt]);

  const sendCode = async () => {
    if (!login) return;
    setSending(true);
    try {
      const r = await api.post<Response<T>>(`${base}/${login.id}/code`, { code: code.trim() });
      setLogin(r.login);
    } catch (e) {
      toast.error(reason(e));
    } finally {
      setSending(false);
    }
  };

  const ended = !!failure || (login && ['error', 'expired', 'cancelled'].includes(login.status));
  const waiting = login?.status === 'waiting' || login?.status === 'completing';
  return (
    <Modal open onClose={onClose} size="narrow" title={`Conectar com o ${name}`} description={`Entre na sua conta do ${name}. O login roda num ambiente isolado do Orvya, só para este escritório, e é apagado ao terminar.`}>
      <FormStack>
        {ended ? (
          <>
            <Banner tone="warning">{failure ?? login?.error ?? 'O login não foi concluído.'}</Banner>
            <Button className="self-start" onClick={() => setAttempt((n) => n + 1)}>Gerar novo link</Button>
          </>
        ) : !login || login.status === 'starting' ? (
          <>
            {login?.error && <Banner tone="warning">{login.error}</Banner>}
            <Spinner compact className="justify-start" label={login?.error ? 'Preparando nova tentativa…' : 'Gerando o link de login…'} />
          </>
        ) : waiting && login.url ? (
          <>
            {provider === 'CODEX' && login.userCode && (
              <div className="flex flex-col items-center gap-1 rounded-lg border border-border bg-muted/40 p-4">
                <span className="text-xs text-muted-foreground">Código de uso único (vale 15 minutos)</span>
                <span className="font-mono text-2xl font-semibold tracking-widest" aria-label={`Código ${login.userCode}`}>{login.userCode}</span>
                <button type="button" className="captain-link rounded px-1 text-xs font-medium" onClick={() => void navigator.clipboard?.writeText(login.userCode ?? '').then(() => toast.success('Código copiado.'))}>Copiar código</button>
              </div>
            )}
            <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-sm">
              {provider === 'CODEX' ? (
                <>
                  <li>Abra o link abaixo e entre na sua conta do ChatGPT.</li>
                  <li>Digite o código acima quando a OpenAI pedir.</li>
                  <li>Volte para cá: a conexão conclui sozinha.</li>
                </>
              ) : (
                <>
                  <li>Abra o link abaixo e entre na sua conta do Claude.</li>
                  <li>Autorize e copie o código que o Claude mostra no fim. Cada link gera um código próprio: use o deste link.</li>
                  <li>Cole o código aqui e clique em Concluir. O Orvya entrega o código ao terminal e guarda o token que ele gera.</li>
                </>
              )}
            </ol>
            <a href={login.url} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants(), 'self-start no-underline')}>
              Abrir o login do {name}
            </a>
            <p className="m-0 break-all text-xs text-muted-foreground">{login.url}</p>
            {provider === 'CLAUDE' && (
              <>
                <Field label="Código do Claude" htmlFor="cli-login-code" error={login.error ?? undefined}>
                  <TextInput id="cli-login-code" autoComplete="off" spellCheck={false} value={code} disabled={login.status === 'completing'} onChange={(e) => setCode(e.target.value)} />
                </Field>
                <Button className="self-start" loading={sending || login.status === 'completing'} disabled={!code.trim()} onClick={() => void sendCode()}>Concluir</Button>
              </>
            )}
            {provider === 'CODEX' && <Spinner compact className="justify-start" label="Aguardando você concluir o login…" />}
          </>
        ) : (
          <Spinner compact className="justify-start" label="Concluindo a conexão…" />
        )}
      </FormStack>
    </Modal>
  );
}
