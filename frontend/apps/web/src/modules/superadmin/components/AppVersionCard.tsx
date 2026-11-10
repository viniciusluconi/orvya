import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, TextInput, useConfirm, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { ME_KEY } from '@/lib/auth';
import { useSaPerms } from '../ui';

const KEY = 'app.version';
interface Release { id: string; version: string; status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED'; error?: string; }
type SettingsMap = Record<string, { value: { version?: string } | null; release?: Release } | undefined>;
const active = (release?: Release) => release && ['QUEUED', 'RUNNING'].includes(release.status);

/** Versão do aplicativo, sincronizada com as imagens e os containers. */
export function AppVersionCard() {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['sa', 'settings'],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<SettingsMap>('/superadmin/settings', undefined, { signal }),
    refetchInterval: query => active(query.state.data?.[KEY]?.release) ? 2000 : false,
  });
  const saved = q.data?.[KEY]?.value?.version ?? '';
  const release = q.data?.[KEY]?.release;
  const busy = !!active(release);
  const initial = release && release.status !== 'SUCCEEDED' ? release.version : saved;
  const [version, setVersion] = useState(initial);
  useEffect(() => setVersion(initial), [initial]);
  const observed = useRef<Release | undefined>(undefined);
  useEffect(() => {
    if (release?.id === observed.current?.id && active(observed.current) && !active(release)) {
      if (release?.status === 'SUCCEEDED') {
        toast.success(`Versão ${release.version} aplicada ao app e aos containers.`);
        void qc.invalidateQueries({ queryKey: ME_KEY });
        void qc.invalidateQueries({ queryKey: ['sa', 'system'] });
      } else if (release?.status === 'FAILED') toast.error(release.error ?? 'Não foi possível atualizar a versão.');
    }
    observed.current = release;
  }, [release, toast, qc]);
  const m = useMutation({
    mutationFn: (value: string) => api.put<{ release?: Release }>(`/superadmin/settings/${encodeURIComponent(KEY)}`, { value: { version: value } }),
    onMutate: () => toast.loading('Solicitando atualização da versão…'),
    onSuccess: (result, _v, id) => {
      if (result.release?.status === 'FAILED') toast.error(result.release.error ?? 'Não foi possível atualizar a versão.', { id });
      else if (result.release?.status === 'SUCCEEDED') toast.success('Versão aplicada ao app e aos containers.', { id });
      else toast.info('Atualização da versão solicitada. Acompanhe o andamento neste painel.', { id });
      void qc.invalidateQueries({ queryKey: ['sa', 'settings'] });
      void qc.invalidateQueries({ queryKey: ME_KEY });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (!q.data?.[KEY]) return null;
  const trimmed = version.trim();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!trimmed || trimmed === saved || busy) return;
    if (await confirm({ title: `Aplicar a versão ${trimmed}?`, message: 'A aplicação e os containers serão atualizados e podem ficar indisponíveis por alguns instantes.', confirmLabel: 'Aplicar versão' })) m.mutate(trimmed);
  };
  return (
    <Card compact>
      <form className="flex flex-wrap items-center gap-3" onSubmit={submit}>
        <label htmlFor="sa-app-version" className="text-sm font-normal">Versão do app</label>
        <TextInput id="sa-app-version" className="w-36" value={version} maxLength={32} disabled={!perms.canWrite || busy || m.isPending} onChange={(e) => setVersion(e.target.value)} />
        <Button type="submit" loading={m.isPending || busy} disabled={!perms.canWrite || busy || !trimmed || trimmed === saved}>Salvar</Button>
        <p className="w-full text-sm text-muted-foreground">Atualiza a versão do app e dos containers. A aplicação pode ficar indisponível por alguns instantes.</p>
        {release && <p className={`w-full text-sm ${release.status === 'FAILED' ? 'text-destructive' : 'text-muted-foreground'}`} role="status">
          {busy ? `Aplicando versão ${release.version}…${q.isError ? ' Reconectando ao aplicativo.' : ''}`
            : release.status === 'SUCCEEDED' ? `Versão ${release.version} aplicada ao app e aos containers.`
            : release.error ?? 'Não foi possível atualizar a versão. Tente novamente.'}
          {busy && release.error && <> {release.error}</>}
        </p>}
      </form>
    </Card>
  );
}
