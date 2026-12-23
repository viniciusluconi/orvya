import { plural } from '@/lib/format';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { lawsuitSearchResultsPath, UFS, welcomeOabSchema } from '@orvya/shared';
import { Button, Field, Modal, Select, TextInput, useToast } from '@orvya/ui';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { api, errorMessage } from '@/lib/api';
import { useMe, useRefreshMe } from '@/lib/auth';
import { useDismissal } from '@/lib/dismissals';
import { readSiteOab } from '@/pages/access/accessData';
import {
  closeWelcomeOab,
  useDeclineWelcomeOab,
  useWelcomeOabAllowed,
  useWelcomeOabModalOpen,
} from './welcomeOabState';

type Progress = {
  id: string;
  status: string;
  pending: boolean;
  found: number;
  imported: number;
  monitored?: number;
  monitoringFull?: boolean;
  failed: number;
  errorCode?: string | null;
  errorMessage?: string | null;
};

/**
 * Boas-vindas pela OAB: o modal abre só pelo lembrete do fim do menu (`WelcomeOabReminder`), nunca sozinho. A OAB que
 * veio da busca pública do site pelo cadastro (`?oab=&uf=`) importa direto, sem modal. Depois de iniciada, a busca
 * mostra o andamento no canto da tela.
 */
export default function WelcomeOabHost() {
  const me = useMe();
  const allowed = useWelcomeOabAllowed();
  if (!allowed) return null;
  return <Welcome key={`${me.user.id}:${me.tenant!.id}`} />;
}

function Welcome() {
  const me = useMe();
  const refresh = useRefreshMe();
  const qc = useQueryClient();
  const toast = useToast();
  const open = useWelcomeOabModalOpen() && !!me.user.welcomeOabPending;
  const decline = useDeclineWelcomeOab();
  const [params, setParams] = useSearchParams();
  const fromSite = readSiteOab(params.get('oab'), params.get('uf'));
  const autoStarted = useRef(false);
  const [oabNumber, setOabNumber] = useState(fromSite?.oab ?? '');
  const [oabUf, setOabUf] = useState(fromSite?.uf ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const queryKey = ['onboarding', 'welcome-oab', me.tenant!.id, me.user.id];
  const status = useQuery({
    queryKey,
    queryFn: async ({ signal }) =>
      (await api.get<{ search: Progress | null }>('/lawsuit-monitors/welcome-oab', undefined, { signal }))
        .search,
    refetchInterval: (query) => {
      const value = query.state.data;
      return value && (value.pending || ['QUEUED', 'RUNNING'].includes(value.status)) ? 3000 : false;
    },
  });
  const progress = status.data;
  useEffect(() => {
    if (!progress?.imported) return;
    void qc.invalidateQueries({ queryKey: ['matters'] });
    void qc.invalidateQueries({ queryKey: ['workspace'] });
  }, [progress?.imported, qc]);
  const start = useMutation({
    mutationFn: (input: { oabNumber: string; oabUf: string }) =>
      api.post<{ id: string }>('/lawsuit-monitors/welcome-oab', input),
    onSuccess: async () => {
      closeWelcomeOab();
      toast.success('Busca iniciada. Seus processos serão adicionados automaticamente.');
      await qc.invalidateQueries({ queryKey });
      await refresh();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  useEffect(() => {
    if (!fromSite) return;
    // A OAB sai da URL de qualquer jeito; só importa uma vez e só com as boas-vindas pendentes.
    const next = new URLSearchParams(params);
    next.delete('oab');
    next.delete('uf');
    setParams(next, { replace: true });
    if (!me.user.welcomeOabPending || autoStarted.current) return;
    autoStarted.current = true;
    start.mutate({ oabNumber: fromSite.oab, oabUf: fromSite.uf });
  }, [fromSite?.oab, fromSite?.uf, me.user.welcomeOabPending]);
  const busy = start.isPending || decline.isPending;
  const searching = progress && (progress.pending || ['QUEUED', 'RUNNING'].includes(progress.status));
  const partial = !searching && progress?.status !== 'FAILED' && progress?.errorCode === 'SEARCH_PARTIAL';
  // Uma falha, uma pausa ou uma busca parcial posterior ainda precisa ser vista, mesmo com o andamento já ocultado.
  const attention =
    progress?.status === 'FAILED' || progress?.status === 'PAUSED'
      ? progress.status
      : partial
        ? 'SEARCH_PARTIAL'
        : null;
  const [progressHidden, hideProgress] = useDismissal(
    progress ? `orvya.welcome-oab.hidden.${progress.id}${attention ? `.${attention}` : ''}` : null,
  );
  return (
    <>
      <Modal
        open={open}
        onClose={() => {
          if (!busy) closeWelcomeOab();
        }}
        title="Que bom ter você no Orvya!"
        size="narrow"
      >
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy) return;
            const parsed = welcomeOabSchema.safeParse({ oabNumber, oabUf });
            if (!parsed.success) {
              setErrors(
                Object.fromEntries(
                  parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message]),
                ),
              );
              return;
            }
            setErrors({});
            start.mutate(parsed.data);
          }}
        >
          <div className="grid gap-2 text-sm text-muted-foreground">
            <p className="m-0">
              Informe sua OAB e nós trazemos os processos em que você atua, já com o monitoramento.
            </p>
            <p className="m-0">
              A busca roda em segundo plano: você pode seguir usando o Orvya enquanto ela acontece.
            </p>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-4">
            <Field label="Número da OAB" htmlFor="welcome-oab-number" required error={errors.oabNumber}>
              <TextInput
                id="welcome-oab-number"
                autoComplete="off"
                placeholder="Ex.: 123456"
                maxLength={12}
                value={oabNumber}
                disabled={busy}
                onChange={(event) => setOabNumber(event.target.value)}
              />
            </Field>
            <Field label="Estado (UF)" htmlFor="welcome-oab-uf" required error={errors.oabUf}>
              <Select
                id="welcome-oab-uf"
                value={oabUf}
                disabled={busy}
                onChange={(event) => setOabUf(event.target.value)}
                options={UFS.map((uf) => ({ value: uf, label: uf }))}
                placeholder="UF"
              />
            </Field>
          </div>
          <p className="m-0 text-xs text-muted-foreground">
            Os processos já cadastrados não se repetem, e o monitoramento vai até o limite do seu plano.
          </p>
          <div className="grid gap-2">
            <Button type="submit" loading={start.isPending} disabled={decline.isPending}>
              Buscar meus processos
            </Button>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="ghost" disabled={busy} onClick={closeWelcomeOab}>
                Agora não
              </Button>
              <Button
                variant="link"
                size="sm"
                loading={decline.isPending}
                disabled={start.isPending}
                onClick={() => decline.mutate()}
              >
                Não tenho OAB
              </Button>
            </div>
          </div>
        </form>
      </Modal>
      {progress && !progressHidden && (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-4 bottom-14 z-30 grid w-80 max-w-[calc(100vw-2rem)] gap-2 rounded-lg border bg-popover p-4 text-popover-foreground shadow-none"
        >
          <div className="flex items-center gap-2 text-sm font-normal">
            {searching && <Spinner />}
            {searching
              ? 'Adicionando seus processos'
              : progress.status === 'PAUSED'
                ? 'Busca pela OAB pausada'
                : progress.status === 'FAILED'
                  ? 'A busca precisa de atenção'
                  : `Busca pela OAB concluída${partial ? ' em parte' : ''}`}
          </div>
          <p className="text-sm text-muted-foreground">
            {plural(progress.imported, 'adicionado', 'adicionados')} ·{' '}
            {plural(progress.found, 'encontrado', 'encontrados')}
            {progress.monitored ? ` · ${plural(progress.monitored, 'monitorado', 'monitorados')}` : ''}
            {progress.failed ? ` · ${plural(progress.failed, 'pendente', 'pendentes')}` : ''}
          </p>
          {progress.monitoringFull && (
            <p className="text-sm text-muted-foreground">
              Não há mais vagas de monitoramento no plano. Os demais processos ficam sem monitoramento.
            </p>
          )}
          {/* Na busca concluída, o aviso diz o que ficou de fora; na pausada e na em andamento, ele ainda não vale. */}
          {progress.status === 'FAILED' ? (
            <p className="text-sm text-muted-foreground">
              {progress.errorMessage ||
                'Não foi possível concluir a pesquisa. Tente novamente nos resultados.'}
            </p>
          ) : (
            !searching &&
            progress.status !== 'PAUSED' &&
            progress.errorMessage && <p className="text-sm text-muted-foreground">{progress.errorMessage}</p>
          )}
          {searching && <p className="text-xs text-muted-foreground">A busca segue em segundo plano.</p>}
          {!searching && progress.imported > 0 && progress.status !== 'FAILED' && (
            // Próximo passo do teste: o momento de valor é tratar a primeira publicação que chegou sozinha.
            <div className="grid gap-1 rounded-md bg-muted p-3">
              <p className="m-0 text-sm font-normal">Próximo passo: trate a primeira publicação</p>
              <p className="m-0 text-xs text-muted-foreground">
                Abra uma, confira a sugestão de prazo e crie a atividade.
              </p>
              <Link className="text-sm text-primary-text underline" to="/app/publications">
                Ver publicações recebidas
              </Link>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <Link
              className="text-sm text-primary-text underline"
              to={lawsuitSearchResultsPath({ id: progress.id, mode: 'OAB_BATCH' })}
            >
              Ver resultados
            </Link>
            <Button size="sm" variant="ghost" onClick={hideProgress}>
              Ocultar
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
