import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Checkbox, Disclosure, Field, RadioGroup, Select, TextInput, useConfirm, useToast, type ToastId } from '@orvya/ui';
import { useQuery as useAuditQuery } from '@tanstack/react-query';
import { ShieldCheckIcon } from '@orvya/ui/icons';
import { PLATFORM_ACCESS_PRESETS, PLATFORM_AREAS, PLATFORM_AREA_LABEL, PLATFORM_ROLE_LABEL, type PlatformArea } from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useMe, useRefreshMe } from '@/lib/auth';
import { useSaPerms } from '../../ui';
import { activityPath } from '../../paths';
import { AdminPageHeader, DataTable, DrawerForm, Footnote, InitialsAvatar, StatCard, StatGrid, ToneBadge, type DataColumn } from '../../kit';

interface AdminRow {
  id: string;
  name: string;
  email: string;
  platformRole: 'SUPER_ADMIN' | 'SUPPORT';
  isPrimary: boolean;
  platformAreas: PlatformArea[];
  isActive: boolean;
  lastLoginAt: string | null;
  grantedAt: string | null;
  grantedBy: { id: string; name: string } | null;
}

const lastAdminMsg = (e: unknown) => (e instanceof ApiError && e.code === 'LAST_SUPER_ADMIN' ? 'Não é possível remover o último Super Admin.' : errorMessage(e));

/** Equipe Superadmin: quem entra no painel, com qual papel e em quais áreas. */
export default function TeamPage() {
  const perms = useSaPerms();
  const me = useMe();
  const refresh = useRefreshMe();
  const toast = useToast();
  const qc = useQueryClient();
  const [add, setAdd] = useState(false);
  const [edit, setEdit] = useState<AdminRow | null>(null);
  const q = useQuery({ queryKey: ['sa', 'admins'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<AdminRow[]>('/superadmin/admins', undefined, { signal }) });
  const after = async (msg: string, toastId: ToastId, userId?: string) => {
    toast.success(msg, { id: toastId });
    qc.invalidateQueries({ queryKey: ['sa', 'admins'] });
    if (userId === me.user.id) await refresh();
  };
  const del = useMutation({
    mutationFn: (u: AdminRow) => api.del(`/superadmin/admins/${u.id}`),
    onMutate: () => toast.loading('Removendo acesso de plataforma…'),
    onSuccess: (_r, u, id) => {
      setEdit(null);
      after('Acesso de plataforma removido.', id, u.id);
    },
    onError: (e, _v, id) => toast.error(lastAdminMsg(e), { id }),
  });
  const audit = useAuditQuery({
    queryKey: ['sa', 'audit-logs', 'impersonations-30d'],
    queryFn: ({ signal }) => api.get<{ total: number }>('/superadmin/audit-logs', { action: 'tenant.impersonate.start', from: new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10), pageSize: '20' }, { signal }),
    enabled: perms.canPlatform,
  });
  const rows = q.data ?? [];
  const active7d = rows.filter((a) => a.lastLoginAt && Date.now() - new Date(a.lastLoginAt).getTime() <= 7 * 86400000).length;
  const columns: DataColumn<AdminRow>[] = [
    {
      key: 'member', header: 'Membro',
      render: (a) => (
        <span className="flex min-w-60 items-center gap-3">
          <InitialsAvatar name={a.name} />
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-1">
              {a.name}
              {a.id === me.user.id && <Badge tone="info">Você</Badge>}
              {a.isPrimary && <Badge tone="neutral">Padrão · protegido</Badge>}
              {!a.isActive && <ToneBadge tone="danger">Inativo</ToneBadge>}
            </span>
            <span className="block truncate text-xs text-muted-foreground">{a.email}</span>
          </span>
        </span>
      ),
    },
    {
      key: 'access', header: 'Acesso',
      render: (a) => {
        const full = a.isPrimary || PLATFORM_AREAS.every((area) => a.platformAreas.includes(area));
        return (
          <span className="block">
            <span className="block text-sm font-semibold">{PLATFORM_ROLE_LABEL[a.platformRole]}{full ? ' · acesso total' : ''}</span>
            <span className="mt-1 flex flex-wrap gap-1">
              {PLATFORM_AREAS.map((area) => {
                const on = a.isPrimary || a.platformAreas.includes(area);
                return <span key={area} className={on ? 'rounded-sm bg-primary-soft px-1.5 py-0.5 text-[11px] text-primary-soft-foreground' : 'rounded-sm bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground line-through'}>{PLATFORM_AREA_LABEL[area]}</span>;
              })}
            </span>
          </span>
        );
      },
    },
    { key: 'last', header: 'Último acesso', render: (a) => <span className="whitespace-nowrap">{a.lastLoginAt ? dateTime(a.lastLoginAt) : 'Nunca'}</span> },
    { key: 'granted', header: 'Concedido', hideBelow: 'lg', render: (a) => a.grantedAt ? <span className="whitespace-nowrap">{dateTime(a.grantedAt)}<span className="block text-xs text-muted-foreground">{a.grantedBy?.name ? `por ${a.grantedBy.name}` : ''}</span></span> : '—' },
  ];
  return (
    <>
      <AdminPageHeader
        title="Equipe Superadmin"
        subtitle="Quem pode entrar neste painel e o que cada pessoa pode fazer."
        actions={perms.canManageAdmins ? <Button onClick={() => setAdd(true)}>Adicionar membro</Button> : undefined}
      />
      <StatGrid columns={3}>
        <StatCard label="Membros da equipe" loading={q.isLoading} tone="accent" icon={<ShieldCheckIcon />} value={rows.length} detail={`${rows.filter((a) => a.platformRole === 'SUPPORT').length} de suporte (somente leitura)`} />
        <StatCard label="Ativos em 7 dias" loading={q.isLoading} value={active7d} detail={`de ${rows.length} membro(s)`} />
        <StatCard label="Acessos de atendimento em 30 dias" loading={audit.isLoading} value={perms.canPlatform ? audit.data?.total ?? '—' : '—'} detail="entradas como escritório" to={perms.canPlatform ? activityPath({ period: '30d', action: 'tenant.impersonate' }) : undefined} />
      </StatGrid>
      <DataTable
        caption="Equipe Superadmin"
        columns={columns}
        rows={q.data}
        rowKey={(a) => a.id}
        loading={q.isLoading}
        error={q.error}
        onRetry={q.refetch}
        rowActions={(a) => perms.canManageAdmins && !a.isPrimary ? <Button size="sm" variant="outline" onClick={() => setEdit(a)}>Permissões</Button> : null}
        empty={{ title: 'Nenhum membro além do administrador padrão', description: 'Adicione pessoas da equipe com o perfil de acesso de cada uma.' }}
      />
      <Footnote>O superadministrador padrão, criado na instalação, sempre tem acesso total e não pode ser alterado nem removido. Só quem tem acesso total gerencia a equipe; o último Super Admin ativo não pode ser rebaixado nem removido, e ninguém remove o próprio acesso.</Footnote>
      {add && <AddAdminModal onClose={() => setAdd(false)} onDone={(toastId) => { setAdd(false); after('Acesso de plataforma concedido.', toastId); }} />}
      {edit && <EditRoleModal a={edit} self={edit.id === me.user.id} removing={del.isPending} onRemove={() => del.mutate(edit)} onClose={() => setEdit(null)} onDone={(toastId) => { const id = edit.id; setEdit(null); after('Acesso atualizado.', toastId, id); }} />}
    </>
  );
}

function AddAdminModal({ onClose, onDone }: { onClose: () => void; onDone: (toastId: ToastId) => void }) {
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<'SUPER_ADMIN' | 'SUPPORT'>('SUPPORT');
  const [platformAreas, setPlatformAreas] = useState<PlatformArea[]>(['CLIENTS']);
  const [found, setFound] = useState<{ id: string; name: string; platformRole: string } | null | 'none'>(null);
  const currentEmail = useRef(email);
  currentEmail.current = email;
  const lookup = async () => {
    const requested = email.trim().toLowerCase();
    if (!requested) return;
    try {
      const r = await api.get<{ user: { id: string; name: string; platformRole: string } | null }>('/superadmin/admins/lookup', { email: email.trim().toLowerCase() });
      if (currentEmail.current.trim().toLowerCase() === requested) setFound(r.user ?? 'none');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const m = useMutation({
    mutationFn: () => api.post('/superadmin/admins', { email: email.trim().toLowerCase(), name: found === 'none' ? name : null, role, platformAreas }),
    onMutate: () => toast.loading('Concedendo acesso de plataforma…'),
    onSuccess: (_r, _v, id) => onDone(id),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const needName = found === 'none';
  return (
    <DrawerForm open onClose={onClose} title="Adicionar à equipe" submitLabel="Adicionar acesso" saving={m.isPending} onSubmit={() => m.mutate()} disabled={!email || found === null || (needName && name.trim().length < 2) || platformAreas.length === 0}>
      <Field label="E-mail" required htmlFor="ad-email">
        <div className="row flex-nowrap">
          <TextInput id="ad-email" type="email" value={email} onChange={(e) => { setEmail(e.target.value); setFound(null); }} onBlur={lookup} />
          <Button variant="outline" onClick={lookup}>
            Verificar
          </Button>
        </div>
      </Field>
      {found && found !== 'none' && (
        <p className="m-0">
          Usuário encontrado: {found.name}
          {found.platformRole !== 'NONE' ? ` (já é ${PLATFORM_ROLE_LABEL[found.platformRole]})` : ''}
        </p>
      )}
      {needName && (
        <Field label="Nome" required htmlFor="ad-name" hint="Usuário novo: receberá convite para definir a senha (link válido por 7 dias).">
          <TextInput id="ad-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      )}
      <AccessPresets role={role} areas={platformAreas} onChange={(role, areas) => { setRole(role); setPlatformAreas(areas); }} />
      <Disclosure keepMounted title="Personalizar capacidades">
      <Field label="Tipo de acesso" required>
        <RadioGroup value={role} onChange={setRole} options={[{ value: 'SUPER_ADMIN', label: 'Super Admin' }, { value: 'SUPPORT', label: 'Suporte (somente leitura)' }]} />
      </Field>
      <AreaFields value={platformAreas} onChange={setPlatformAreas} /></Disclosure>
    </DrawerForm>
  );
}

function EditRoleModal({ a, self, removing, onRemove, onClose, onDone }: { a: AdminRow; self: boolean; removing: boolean; onRemove: () => void; onClose: () => void; onDone: (toastId: ToastId) => void }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [role, setRole] = useState(a.platformRole);
  const [platformAreas, setPlatformAreas] = useState(a.platformAreas);
  const unchanged = role === a.platformRole && platformAreas.length === a.platformAreas.length && platformAreas.every((area) => a.platformAreas.includes(area));
  const m = useMutation({
    mutationFn: () => api.patch(`/superadmin/admins/${a.id}`, { role, platformAreas }),
    onMutate: () => toast.loading('Salvando acesso…'),
    onSuccess: (_r, _v, id) => onDone(id),
    onError: (e, _v, id) => toast.error(lastAdminMsg(e), { id }),
  });
  return (
    <DrawerForm
      open
      onClose={onClose}
      title={`Permissões · ${a.name}`}
      submitLabel="Salvar permissões"
      saving={m.isPending}
      disabled={unchanged || platformAreas.length === 0}
      onSubmit={async () => {
        const losesFull = self && !PLATFORM_AREAS.every((area) => platformAreas.includes(area));
        if (self && (role !== 'SUPER_ADMIN' || losesFull) && !(await confirm({ title: 'Reduzir o seu próprio acesso?', message: 'Você deixará de gerenciar a equipe e algumas áreas do painel. Só outra pessoa com acesso total poderá devolver o acesso.', confirmLabel: 'Reduzir meu acesso', danger: true }))) return;
        m.mutate();
      }}
    >
      <AccessPresets role={role} areas={platformAreas} onChange={(role, areas) => { setRole(role); setPlatformAreas(areas); }} />
      <Disclosure keepMounted title="Personalizar capacidades">
      <RadioGroup vertical value={role} onChange={setRole} options={[{ value: 'SUPER_ADMIN', label: 'Super Admin' }, { value: 'SUPPORT', label: 'Suporte (somente leitura)' }]} />
      <AreaFields value={platformAreas} onChange={setPlatformAreas} /></Disclosure>
    <section aria-label="Zona de perigo" className="mt-6 rounded-md border border-destructive/30 bg-destructive/5 p-4">
        <h3 className="m-0 text-sm font-semibold text-destructive">Revogar acesso ao painel</h3>
        <p className="mt-1 mb-3 text-sm text-muted-foreground">{self ? 'Você não pode remover o próprio acesso; peça a outra pessoa com acesso total.' : `${a.name} continua com acesso aos escritórios dos quais participa. As sessões abertas no painel são encerradas.`}</p>
        <Button size="sm" variant="destructive" disabled={self || removing} loading={removing} onClick={async () => { if (await confirm({ title: `Revogar o acesso de ${a.name}?`, message: 'A pessoa deixa de entrar no painel imediatamente.', confirmLabel: 'Revogar acesso', danger: true })) onRemove(); }}>Revogar acesso</Button>
      </section>
    </DrawerForm>
  );
}

function AreaFields({ value, onChange }: { value: PlatformArea[]; onChange: (areas: PlatformArea[]) => void }) {
  return (
    <fieldset className="stack-sm m-0 border-0 p-0">
      <legend>Áreas de acesso</legend>
      <p className="muted m-0">Selecione ao menos uma área. Selecionar as quatro áreas concede acesso total ao painel.</p>
      {PLATFORM_AREAS.map((area) => <Checkbox key={area} label={PLATFORM_AREA_LABEL[area]} checked={value.includes(area)} onCheckedChange={(checked) => onChange(PLATFORM_AREAS.filter((item) => item === area ? (checked === true) : value.includes(item)))} />)}
    </fieldset>
  );
}

function AccessPresets({ role, areas, onChange }: { role: string; areas: PlatformArea[]; onChange: (role: 'SUPER_ADMIN' | 'SUPPORT', areas: PlatformArea[]) => void }) {
  const selected = Object.entries(PLATFORM_ACCESS_PRESETS).find(([, p]) => p.role === role && p.areas.length === areas.length && p.areas.every(area => areas.includes(area)))?.[0] ?? '';
  return <Field label="Perfil de acesso" hint={selected ? PLATFORM_ACCESS_PRESETS[selected as keyof typeof PLATFORM_ACCESS_PRESETS].description : 'Acesso personalizado; revise as capacidades em detalhes.'}><Select aria-label="Perfil de acesso" value={selected} placeholder="Personalizado" options={Object.entries(PLATFORM_ACCESS_PRESETS).map(([value, preset]) => ({ value, label: preset.label }))} onChange={e => { const p = PLATFORM_ACCESS_PRESETS[e.target.value as keyof typeof PLATFORM_ACCESS_PRESETS]; if (p) onChange(p.role, [...p.areas]); }} /></Field>;
}
