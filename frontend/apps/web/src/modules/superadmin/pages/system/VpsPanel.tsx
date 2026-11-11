import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, Field, Skeleton, TextInput, useConfirm, useToast, type BadgeTone } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { AdminCard, KeyValues } from '../../kit';
import type { HostRequest, VpsData } from './types';

const REQUEST_TONE: Record<HostRequest['status'], BadgeTone> = { pending: 'info', running: 'warning', success: 'success', failed: 'danger' };

function uptime(seconds: number | null): string {
  if (!seconds) return '—';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return [d ? `${d} dia(s)` : null, h ? `${h} h` : null, !d ? `${m} min` : null].filter(Boolean).join(' ');
}

/**
 * Configurações › Servidor: detalhes da VPS e alteração do nome do host e dos servidores DNS. O pedido vai para o
 * agente no servidor (scripts/host-agent.sh), que valida de novo, aplica com backup e devolve o resultado.
 */
export function VpsPanel() {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['sa', 'system', 'vps'],
    queryFn: ({ signal }) => api.get<VpsData>('/superadmin/system/vps', undefined, { signal }),
    refetchInterval: (query) => (query.state.data?.requests.some((r) => r.status === 'pending' || r.status === 'running') ? 3000 : false),
  });
  const [hostname, setHostname] = useState<string | null>(null);
  const [servers, setServers] = useState<string[] | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const d = q.data;
  useEffect(() => {
    if (!d) return;
    setHostname((h) => h ?? d.vps.hostname ?? '');
    setServers((s) => s ?? [...d.vps.dns, '', '', '', ''].slice(0, d.agent.maxDns));
  }, [d]);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['sa', 'system', 'vps'] });
  const send = useMutation({
    mutationFn: (body: { op: 'hostname'; hostname: string } | { op: 'dns'; servers: string[] }) => api.post<{ message: string }>(`/superadmin/system/vps/${body.op}`, body.op === 'hostname' ? { hostname: body.hostname } : { servers: body.servers }),
    onMutate: () => { setErrors({}); return toast.loading('Enviando o pedido ao servidor…'); },
    onSuccess: (r, _v, id) => { toast.success(r.message, { id }); refresh(); },
    onError: (e, _v, id) => { setErrors(e instanceof ApiError ? e.fieldErrors : {}); toast.error(errorMessage(e), { id }); },
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!d || hostname === null || servers === null) return <Skeleton count={8} height={24} />;
  const busy = d.requests.some((r) => r.status === 'pending' || r.status === 'running');
  const canEdit = perms.canWrite && d.agent.installed;
  const v = d.vps;
  return (
    <div className="stack">
      {!d.agent.installed && (
        <Banner tone="warning" title="Agente do servidor não instalado">
          Para alterar o nome do host e o DNS pelo painel, rode uma vez como root, na pasta da instalação: <code>sudo scripts/install-host-agents.sh</code>.
        </Banner>
      )}
      {!v.hostMounted && <Banner tone="info">Sem as montagens do servidor no contêiner (docker-compose.yml), os dados abaixo são os do contêiner.</Banner>}
      <AdminCard title="Detalhes da VPS" flush>
        <KeyValues divided items={[
          ['Nome do host', v.hostname ?? '—'],
          ['Sistema', v.os ?? '—'],
          ['Kernel', v.kernel ?? '—'],
          ['Processador', v.cpu ? `${v.cpu}${v.cores ? ` · ${v.cores} vCPU${v.cores > 1 ? 's' : ''}` : ''}` : '—'],
          ['IPv4 público', v.ipv4 ?? '—'],
          ['IPv6', v.ipv6 ?? '—'],
          ['Servidores DNS', v.dns.length ? v.dns.join(', ') : '—'],
          ['Ligado há', uptime(v.uptimeSeconds)],
        ]} />
      </AdminCard>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <AdminCard title="Nome do host">
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault();
            if (!canEdit || busy) return;
            if (await confirm({ title: 'Alterar o nome do host?', message: `O servidor passa a se chamar ${hostname.trim().toLowerCase()}. Os contêineres usam o novo nome quando forem recriados (por exemplo, na próxima troca de versão).`, confirmLabel: 'Alterar' })) send.mutate({ op: 'hostname', hostname });
          }}>
            <Field label="Nome do host (ou nome completo com domínio)" htmlFor="vps-hostname" error={errors.hostname} hint="Ex.: app.suaempresa.com.br. Letras, números, hífens e pontos.">
              <TextInput id="vps-hostname" value={hostname} maxLength={253} disabled={!canEdit} onChange={(e) => setHostname(e.target.value)} />
            </Field>
            {perms.canWrite && <Button type="submit" disabled={!canEdit || busy || !hostname.trim() || hostname.trim().toLowerCase() === (v.hostname ?? '')} loading={send.isPending && send.variables?.op === 'hostname'}>Salvar nome do host</Button>}
          </form>
        </AdminCard>
        <AdminCard title="Servidores DNS">
          <form className="space-y-3" onSubmit={async (e) => {
            e.preventDefault();
            if (!canEdit || busy) return;
            const list = servers.map((s) => s.trim()).filter(Boolean);
            if (await confirm({ title: 'Alterar os servidores DNS?', message: `O servidor passa a usar ${list.join(', ')}. Se a resolução de nomes falhar com os novos servidores, a configuração anterior é restaurada.`, confirmLabel: 'Alterar' })) send.mutate({ op: 'dns', servers: list });
          }}>
            {servers.map((s, i) => (
              <Field key={i} label={`Servidor ${i + 1}`} htmlFor={`vps-dns-${i}`} error={errors[`servers.${i}`] ?? (i === 0 ? errors.servers : undefined)}>
                <TextInput id={`vps-dns-${i}`} value={s} maxLength={45} placeholder={i === 0 ? '1.1.1.1' : ''} disabled={!canEdit} onChange={(e) => setServers(servers.map((x, j) => (j === i ? e.target.value : x)))} />
              </Field>
            ))}
            {perms.canWrite && <Button type="submit" disabled={!canEdit || busy || !servers.some((x) => x.trim())} loading={send.isPending && send.variables?.op === 'dns'}>Salvar DNS</Button>}
          </form>
        </AdminCard>
      </div>

      <AdminCard title="Pedidos ao servidor" flush>
        {d.requests.length ? (
          <ul className="m-0 list-none divide-y divide-border p-0 text-sm">
            {d.requests.map((r) => (
              <li key={r.id} className="px-5 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{r.label}</strong>
                  <span className="text-muted-foreground">→ {r.value ?? '—'}</span>
                  <Badge tone={REQUEST_TONE[r.status]}>{r.statusLabel}</Badge>
                  <span className="ml-auto text-xs text-muted-foreground">{r.at ? dateTime(r.at) : ''}{r.user ? ` · ${r.user}` : ''}</span>
                </div>
                {r.log && <pre className="m-0 mt-2 max-h-48 overflow-auto rounded-md bg-neutral-950 p-3 text-[11px] leading-relaxed text-neutral-100">{r.log}</pre>}
              </li>
            ))}
          </ul>
        ) : <p className="m-0 px-5 py-4 text-sm text-muted-foreground">Nenhum pedido enviado.</p>}
      </AdminCard>
    </div>
  );
}
