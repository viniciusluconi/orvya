import './styles/kit.css';
import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader, Skeleton } from '@orvya/ui';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import NotFoundPage from '@/pages/NotFoundPage';
import { ErrorCard } from '../../ui';
import { cliPath } from '../../paths';
import { Terminal } from './icons';
import { UiInput } from './kit/fields';
import { UiCard, UiCopyField, UiEmptyState } from './kit/page';
import { UiAlert } from './kit/UiAlert';
import { UiButton } from './kit/UiButton';
import { UiModal } from './kit/UiModal';
import { UiToaster } from './kit/UiToaster';
import { Connection } from './lib/connection';
import { HttpError, ticket } from './lib/http';
import { preferences } from './lib/preferences';
import type { Reason } from './lib/protocol';
import { enterFullscreen, leaveFullscreen } from './lib/screen';
import { clockOf, minutesOf } from './lib/text';
import { toast } from './lib/toast';

interface CliState {
  state: 'missing' | 'outdated' | 'ready';
  path: string;
}

const load = () => import('./components/CliWorkspace');
const CliWorkspace = lazy(load);
const INSTALL = 'sudo bash scripts/install-cli-agent.sh';
const reload = () => window.location.reload();

/** O endereço com que o navegador carregou este documento: navegar dentro do app não o muda. */
const loadedAt = () => {
  const entry = performance.getEntriesByType?.('navigation')[0];
  return entry ? new URL(entry.name).pathname : cliPath;
};

/**
 * Super Admin › CLI (docs/modulos/cli.md). A política de conteúdo desta página é mais fechada que a das outras (infra/nginx/default.conf),
 * e o navegador só a aplica numa carga completa: ao entrar vindo de outra tela do painel e ao sair, a página recarrega.
 */
export default function CliPage() {
  const allowed = useMe().user.cliAccess === true;
  const [own] = useState(() => loadedAt() === cliPath);
  useEffect(() => {
    if (allowed && !own) window.location.replace(cliPath);
  }, [allowed, own]);
  useEffect(
    () => () => {
      if (allowed && own && window.location.pathname !== cliPath) reload();
    },
    [allowed, own],
  );
  if (!allowed) return <NotFoundPage />;
  return (
    <>
      <PageHeader title="CLI" subtitle="O terminal do servidor do aplicativo, como root." />
      {own ? <CliEntry /> : <Skeleton count={4} height={22} />}
    </>
  );
}

function CliEntry() {
  const q = useQuery({
    queryKey: ['sa', 'cli'],
    queryFn: ({ signal }) => api.get<CliState>('/superadmin/cli', undefined, { signal }),
    // Com a CLI aberta, a situação não muda por baixo dela.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data) return <Skeleton count={4} height={22} />;
  const { state, path } = q.data;
  return (
    <div className="ods-scope">
      {state === 'ready' ? (
        <CliDoor path={path} />
      ) : (
        <UiCard
          title={
            state === 'missing' ? 'Falta instalar a CLI no servidor' : 'A CLI do servidor é de outra versão'
          }
        >
          <div className="space-y-6">
            <p>
              {state === 'missing'
                ? 'O terminal é aberto por um serviço que roda no próprio servidor, fora dos contêineres.'
                : 'O serviço instalado no servidor não é o desta versão do Orvya.'}{' '}
              Como root, na pasta do Orvya, rode o instalador e siga o que ele mostrar no fim:
            </p>
            <UiCopyField value={INSTALL} what="Comando" />
            <UiButton onClick={reload}>Conferir de novo</UiButton>
          </div>
        </UiCard>
      )}
      <UiToaster />
    </div>
  );
}

const REASONS: Record<Reason, () => string> = {
  asked: () => 'CLI bloqueada. Os terminais continuam abertos no servidor.',
  idle: () =>
    `CLI bloqueada depois de ${minutesOf(preferences.idle)} sem uso. Os terminais continuam abertos no servidor.`,
  elsewhere: () =>
    'A CLI foi aberta em outra tela, com os mesmos terminais. Para trazê-los de volta para cá, digite a senha.',
  expired: () => 'A conexão ficou fora do ar por tempo demais. Digite a senha para voltar aos terminais.',
  restart: () =>
    'O serviço da CLI reiniciou no servidor, e os terminais foram encerrados. Digite a senha para abrir outros.',
  lost: () =>
    'A sessão do root terminou no servidor, e os terminais foram encerrados. Digite a senha para abrir outros.',
  access: () => 'Seu acesso à CLI acabou: a sessão do Orvya terminou ou a CLI foi desligada para você.',
  ended: () => '',
};

/**
 * A entrada do terminal do servidor. Pede só a senha do root, que vai direto ao serviço do host pela conexão da CLI, sem passar
 * pelo app nem ficar guardada; certa, a CLI abre por cima de tudo, em tela cheia.
 */
function CliDoor({ path }: { path: string }) {
  const formId = useId();
  const [asking, setAsking] = useState(true);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [session, setSession] = useState(false);
  /** Por que a CLI se fechou, no alto da janela da senha. */
  const [notice, setNotice] = useState('');
  const [connection, setConnection] = useState<Connection | null>(null);
  const current = useRef<Connection | null>(null);
  const field = `${formId}-senha`;

  // A pausa depois de muitas senhas erradas, contada na tela.
  const [wait, setWait] = useState(0);
  const waiting = wait > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setWait((left) => Math.max(0, left - 1)), 1000);
    return () => clearInterval(timer);
  }, [waiting]);

  // ---------------------------------------------------------------- o serviço do servidor
  /** O que falta no servidor para a CLI funcionar, conferido antes de pedir a senha. */
  const [fault, setFault] = useState('');
  const check = useCallback(async () => {
    try {
      const pass = await ticket();
      const answer = await fetch(path, {
        headers: { 'X-Orvya-CLI': pass },
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
      }).catch(() => null);
      await answer?.text();
      const status = answer?.status ?? 0;
      if (!status || status >= 500)
        setFault('O serviço da CLI não respondeu. No servidor, confira com systemctl status orvya-cli.');
      else if (!answer!.headers.has('X-Orvya-CLI'))
        setFault(
          'O nginx do servidor ainda não encaminha a CLI. O instalador mostra o trecho que falta no arquivo do site.',
        );
      else if (status === 404)
        setFault(
          'O serviço da CLI foi instalado para outro endereço. Confira o APP_URL e rode o instalador de novo.',
        );
      else if (status === 403)
        setFault(
          'O serviço da CLI não reconheceu este aplicativo: a chave ou o relógio dos dois não confere. Rode o instalador de novo.',
        );
      else setFault('');
    } catch (e) {
      if (e instanceof HttpError && e.status) setFault(e.message);
    }
  }, [path]);
  useEffect(() => {
    void check();
    void load();
  }, [check]);
  useEffect(() => () => current.current?.dispose(), []);

  // ---------------------------------------------------------------- entrar
  const ask = (reason = '') => {
    setNotice(reason);
    setError('');
    setAsking(true);
  };
  const dismiss = () => {
    setAsking(false);
    setPassword('');
    setError('');
    setNotice('');
  };
  const enter = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || busy || waiting) return;
    setBusy(true);
    setError('');
    const link = new Connection(path);
    const answer = await link.enter(password);
    setPassword('');
    setBusy(false);
    if (answer.ok) {
      current.current = link;
      setConnection(link);
      dismiss();
      if (preferences.fullscreen) void enterFullscreen(() => !!current.current);
      return;
    }
    link.dispose();
    setSession(answer.reason === 'session');
    if (answer.reason === 'blocked') setWait(answer.seconds ?? 0);
    else if (answer.reason === 'password')
      setError(
        answer.left
          ? `A senha do root não confere. ${answer.left === 1 ? 'Resta 1 tentativa' : `Restam ${answer.left} tentativas`} antes de uma pausa de 15 minutos.`
          : 'A senha do root não confere.',
      );
    else if (answer.reason === 'failed')
      setError('O servidor não abriu o terminal. Os motivos ficam em journalctl -u "orvya-cli*".');
    else {
      setError(answer.message ?? '');
      void check();
    }
    setTimeout(() => document.getElementById(field)?.focus());
  };

  // ---------------------------------------------------------------- sair
  const closed = (reason: Reason) => {
    current.current?.dispose();
    current.current = null;
    setConnection(null);
    void leaveFullscreen();
    if (reason === 'ended') return toast('CLI encerrada.');
    setSession(reason === 'access');
    ask(REASONS[reason]());
  };

  return (
    <>
      <div className="space-y-6">
        {fault && (
          <UiAlert
            tone="warning"
            title="A CLI ainda não está pronta neste servidor"
            action={
              <UiButton variant="text" onClick={() => void check()}>
                Conferir de novo
              </UiButton>
            }
          >
            {fault}
          </UiAlert>
        )}
        <UiCard>
          <UiEmptyState
            title="Terminal do servidor"
            description="Entre com a senha do root para abrir os terminais, em tela cheia. O que você deixar rodando continua no servidor e volta na próxima entrada."
            icon={<Terminal size={48} />}
          >
            <UiButton variant="primary" onClick={() => ask()}>
              Entrar na CLI
            </UiButton>
          </UiEmptyState>
        </UiCard>
      </div>
      <UiModal
        open={asking}
        onClose={dismiss}
        title="Entrar na CLI"
        size="sm"
        dismissible={!busy}
        footer={
          <>
            <UiButton variant="ghost" disabled={busy} onClick={dismiss}>
              Cancelar
            </UiButton>
            {session ? (
              <UiButton variant="primary" onClick={reload}>
                Entrar de novo no Orvya
              </UiButton>
            ) : (
              <UiButton
                variant="primary"
                type="submit"
                form={formId}
                loading={busy}
                disabled={!password || waiting}
              >
                Entrar
              </UiButton>
            )}
          </>
        }
      >
        {session ? (
          <p className="ods-modal-text">{notice || error}</p>
        ) : (
          <form id={formId} className="space-y-6" onSubmit={(e) => void enter(e)}>
            {notice ? (
              <UiAlert tone="info">{notice}</UiAlert>
            ) : (
              fault && <UiAlert tone="warning">{fault}</UiAlert>
            )}
            {/* Nenhum gerenciador de senhas deve guardar a senha do root: o campo não se apresenta como o de uma conta. */}
            <UiInput
              id={field}
              value={password}
              onChange={setPassword}
              type="password"
              label="Senha do root"
              help="A do servidor, e não a do Orvya. Ela vai direto a ele e não fica guardada."
              error={waiting ? `Muitas senhas erradas. Espere ${clockOf(wait)} para tentar de novo.` : error}
              autofocus
              autoComplete="one-time-code"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={1000}
              data-1p-ignore
              data-lpignore="true"
              data-bwignore="true"
              data-form-type="other"
              readOnly={busy}
            />
          </form>
        )}
      </UiModal>
      {connection && (
        <Suspense fallback={null}>
          <CliWorkspace connection={connection} onClosed={closed} />
        </Suspense>
      )}
    </>
  );
}
