import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Button, Card, Checkbox, Disclosure, Field, IconButton, PageHeader, RadioGroup, Select, Skeleton, Table, TextInput, useToast, type Column, type ToastId, COLUMN_WIDTH } from '@orvya/ui';
import { PLATFORM_ACCESS_PRESETS, PLATFORM_AREAS, PLATFORM_AREA_LABEL, PLATFORM_ROLE_LABEL, type PlatformArea } from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useMe, useRefreshMe } from '@/lib/auth';
import { ActionModal, ErrorCard, StatusBadge, useSaPerms } from '../ui';

import { AddButton } from '@/components/AddButton';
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

export default function AdminsPage() {
  const perms = useSaPerms();
  const me = useMe();
  const refresh = useRefreshMe();
  const toast = useToast();
  const qc = useQueryClient();
  const [add, setAdd] = useState(false);
  const [edit, setEdit] = useState<AdminRow | null>(null);
  const [remove, setRemove] = useState<AdminRow | null>(null);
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
      setRemove(null);
      after('Acesso de plataforma removido.', id, u.id);
    },
    onError: (e, _v, id) => toast.error(lastAdminMsg(e), { id }),
  });
  const cols: Column<AdminRow>[] = [
    {
      key: 'name',
      header: 'Nome', 
      render: (a) => (
        <span className="row gap-2">
          {a.name} {a.isPrimary && <StatusBadge status="TRIAL" label="Padrão · protegido" />} {!a.isActive && <StatusBadge status="INACTIVE" kind="generic" />}
        </span>
      ),
    },
    { key: 'email', header: 'E-mail', render: (a) => a.email },
    { key: 'role', header: 'Tipo de acesso', width: COLUMN_WIDTH.short, render: (a) => PLATFORM_ROLE_LABEL[a.platformRole] },
    { key: 'areas', header: 'Áreas de acesso', render: (a) => a.isPrimary || PLATFORM_AREAS.every((area) => a.platformAreas.includes(area)) ? 'Acesso total' : a.platformAreas.map((area) => PLATFORM_AREA_LABEL[area]).join(', ') },
    { key: 'last', header: 'Último login', width: COLUMN_WIDTH.dateTime, render: (a) => (a.lastLoginAt ? dateTime(a.lastLoginAt) : 'Nunca') },
    { key: 'granted', header: 'Concedido em', width: COLUMN_WIDTH.date, render: (a) => (a.grantedAt ? dateTime(a.grantedAt) : '—') },
    { key: 'by', header: 'Concedido por', width: COLUMN_WIDTH.person, render: (a) => a.grantedBy?.name ?? '—' },
  ];
  return (
    <>
      <PageHeader
        title="Administradores"
        subtitle="Quem pode entrar neste painel e o que cada pessoa pode fazer."
        actions={
          perms.canManageAdmins && (
            <AddButton label="Adicionar acesso" onClick={() => setAdd(true)} />
          )
        }
      />
      <p className="muted">O superadministrador padrão, criado no primeiro onboarding, sempre tem acesso total e não pode ser alterado, removido ou desativado. Somente superadministradores com acesso total podem gerenciar os demais acessos.</p>
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : !q.data ? (
        <Card>
          <Skeleton count={4} height={20} />
        </Card>
      ) : (
        <Table
          caption="Administradores da plataforma"
          columns={cols}
          rows={q.data}
          rowKey={(a) => a.id}
          actions={(a) =>
            perms.canManageAdmins && !a.isPrimary ? (
              <>
                <IconButton label="Editar acesso" onClick={() => setEdit(a)}>
                  <Icon name="edit" size={16} />
                </IconButton>
                <IconButton label="Remover" onClick={() => setRemove(a)}>
                  <Icon name="delete" size={16} />
                </IconButton>
              </>
            ) : null
          }
        />
      )}
      {add && <AddAdminModal onClose={() => setAdd(false)} onDone={(toastId) => { setAdd(false); after('Acesso de plataforma concedido.', toastId); }} />}
      {edit && <EditRoleModal a={edit} onClose={() => setEdit(null)} onDone={(toastId) => { const id = edit.id; setEdit(null); after('Acesso atualizado.', toastId, id); }} />}
      <ActionModal open={!!remove} onClose={() => setRemove(null)} title="Remover acesso de plataforma?" risk="danger" confirmLabel="Remover" loading={del.isPending} onConfirm={() => remove && del.mutate(remove)}>
        <p className="m-0">Remover acesso de plataforma de {remove?.name}? O usuário continuará com acesso aos escritórios dos quais participa.</p>
      </ActionModal>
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
    <ActionModal open onClose={onClose} title="Adicionar acesso de plataforma" risk="warning" confirmLabel="Adicionar acesso" loading={m.isPending} onConfirm={() => m.mutate()} disabled={!email || found === null || (needName && name.trim().length < 2) || platformAreas.length === 0}>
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
    </ActionModal>
  );
}

function EditRoleModal({ a, onClose, onDone }: { a: AdminRow; onClose: () => void; onDone: (toastId: ToastId) => void }) {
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
    <ActionModal open onClose={onClose} title={`Acesso de ${a.name}`} risk="warning" confirmLabel="Salvar" loading={m.isPending} onConfirm={() => m.mutate()} disabled={unchanged || platformAreas.length === 0}>
      <AccessPresets role={role} areas={platformAreas} onChange={(role, areas) => { setRole(role); setPlatformAreas(areas); }} />
      <Disclosure keepMounted title="Personalizar capacidades">
      <RadioGroup vertical value={role} onChange={setRole} options={[{ value: 'SUPER_ADMIN', label: 'Super Admin' }, { value: 'SUPPORT', label: 'Suporte (somente leitura)' }]} />
      <AreaFields value={platformAreas} onChange={setPlatformAreas} /></Disclosure>
    </ActionModal>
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
