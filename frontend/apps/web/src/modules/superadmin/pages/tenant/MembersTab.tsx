import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Checkbox,
  Field,
  FormModal,
  FormRow,
  Pagination,
  Select,
  Skeleton,
  Table,
  TextInput,
  useConfirm,
  useToast,
  type Column,
  RowMenu,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { AddButton } from '@/components/AddButton';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, StatusBadge, useSaPerms, type AdminPage } from '../../ui';
import type { MemberRow, TenantDetail } from '../../components/TenantActionModal';
import { PROFILE_LABEL } from '../../format';

export function MembersTab({ t }: { t: TenantDetail }) {
  const navigate = useNavigate();
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(30);
  const [add, setAdd] = useState(false);
  const [edit, setEdit] = useState<MemberRow | null>(null);
  const q = useQuery({
    queryKey: ['sa', 'tenant', t.id, 'members', page, pageSize],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<AdminPage<MemberRow>>(`/superadmin/tenants/${t.id}/members`, { page, pageSize }, { signal }),
    placeholderData: keepPreviousData,
  });
  const act = useMutation({
    mutationFn: ({ path, body, method }: { path: string; body?: unknown; method: 'post' | 'patch' }) =>
      method === 'post' ? api.post(path, body) : api.patch(path, body),
    onMutate: (v) =>
      toast.loading(v.path.endsWith('resend-invite') ? 'Reenviando convite…' : 'Atualizando usuário…'),
    onSuccess: (_r, v, id) => {
      toast.success(v.path.endsWith('resend-invite') ? 'Convite reenviado.' : 'Usuário atualizado.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'tenant', t.id] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const cols: Column<MemberRow>[] = [
    {
      key: 'name',
      header: 'Nome/E-mail',
      render: (m) => (
        <div>
          {/* Papel, e não situação: o selo com o tom direto (o StatusBadge fica para as situações). */}
          <span className="font-medium">{m.name}</span> {m.isOwner && <Badge tone="info">Titular</Badge>}
          <div className="muted">{m.email}</div>
        </div>
      ),
    },
    {
      key: 'profile',
      header: 'Perfil',
      width: COLUMN_WIDTH.short,
      render: (m) => PROFILE_LABEL[m.profile] ?? m.profile,
    },
    { key: 'admin', header: 'Admin', width: COLUMN_WIDTH.short, render: (m) => (m.isAdmin ? 'Sim' : 'Não') },
    {
      key: 'hon',
      header: 'Honorários',
      width: COLUMN_WIDTH.short,
      render: (m) => (m.canAccessHonoraries ? 'Sim' : 'Não'),
    },
    {
      key: 'fin',
      header: 'Financeiro',
      width: COLUMN_WIDTH.short,
      render: (m) => (m.canAccessFinancial ? 'Sim' : 'Não'),
    },
    {
      key: 'status',
      header: 'Status',
      width: COLUMN_WIDTH.status,
      render: (m) => <StatusBadge status={m.status} kind="generic" />,
    },
    {
      key: 'last',
      header: 'Último login',
      width: COLUMN_WIDTH.dateTime,
      render: (m) => (m.lastLoginAt ? dateTime(m.lastLoginAt) : 'Nunca'),
    },
  ];
  return (
    <>
      {perms.canWrite && !t.deletedAt && (
        <div className="mb-5 text-right">
          <AddButton label="Adicionar usuário" onClick={() => setAdd(true)} />
        </div>
      )}
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : !q.data ? (
        <Skeleton count={5} height={20} />
      ) : (
        <>
          <Table
            caption={`Pessoas de ${t.name}`}
            columns={cols}
            rows={q.data.data}
            rowKey={(m) => m.id}
            actions={(m) => (
              <RowMenu
                label="Ações do usuário"
                items={[
                  {
                    label: 'Alterar perfil e permissões',
                    onClick: () => setEdit(m),
                    hidden: !perms.canWrite,
                  },
                  {
                    label: 'Reenviar convite',
                    onClick: () =>
                      act.mutate({
                        method: 'post',
                        path: `/superadmin/tenants/${t.id}/members/${m.id}/resend-invite`,
                      }),
                    hidden: !perms.canWrite || m.status !== 'INVITED',
                  },
                  {
                    label: 'Desativar',
                    onClick: async () => {
                      if (
                        await confirm({
                          title: `Desativar ${m.name}?`,
                          message: 'A pessoa perde o acesso a este escritório. É possível reativar depois.',
                          confirmLabel: 'Desativar',
                          danger: true,
                        })
                      )
                        act.mutate({
                          method: 'patch',
                          path: `/superadmin/tenants/${t.id}/members/${m.id}`,
                          body: { status: 'INACTIVE' },
                        });
                    },
                    hidden: !perms.canWrite || m.status !== 'ACTIVE' || m.isOwner,
                  },
                  {
                    label: 'Reativar',
                    onClick: () =>
                      act.mutate({
                        method: 'patch',
                        path: `/superadmin/tenants/${t.id}/members/${m.id}`,
                        body: { status: 'ACTIVE' },
                      }),
                    hidden: !perms.canWrite || m.status !== 'INACTIVE',
                  },
                  {
                    label: 'Tornar titular',
                    onClick: async () => {
                      if (
                        await confirm({
                          title: `Tornar ${m.name} titular do escritório?`,
                          message:
                            'O novo titular será promovido a Coordenador e Administrador, com acesso ao financeiro e aos honorários.',
                          confirmLabel: 'Tornar titular',
                        })
                      )
                        act.mutate({
                          method: 'post',
                          path: `/superadmin/tenants/${t.id}/transfer-ownership`,
                          body: { newOwnerUserId: m.userId },
                        });
                    },
                    hidden: !perms.canWrite || m.isOwner || m.status !== 'ACTIVE',
                  },
                  {
                    label: 'Abrir cadastro do usuário',
                    onClick: () => navigate(`/superadmin/users/${m.userId}`),
                  },
                ]}
              />
            )}
          />
          <Pagination
            page={page}
            pageSize={pageSize}
            total={q.data.total}
            onPage={setPage}
            onPageSize={(x) => {
              setPageSize(x);
              setPage(1);
            }}
          />
        </>
      )}
      {add && <AddMemberModal t={t} onClose={() => setAdd(false)} />}
      {edit && <EditMemberModal t={t} m={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function AddMemberModal({ t, onClose }: { t: TenantDetail; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const perms = useSaPerms();
  const [v, setV] = useState({
    email: '',
    name: '',
    profile: 'COLLABORATOR',
    isAdmin: false,
    canAccessFinancial: false,
    canAccessHonoraries: false,
    exceedLimit: false,
  });
  const m = useMutation({
    mutationFn: () => api.post(`/superadmin/tenants/${t.id}/members`, { ...v, name: v.name || null }),
    onMutate: () => toast.loading('Adicionando usuário…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Usuário adicionado.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'tenant', t.id] });
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <FormModal
      open
      onClose={onClose}
      title="Adicionar usuário"
      confirmLabel="Adicionar usuário"
      onConfirm={() => m.mutate()}
      loading={m.isPending}
      disabled={!v.email}
    >
      <p className="muted m-0">E-mail existente cria o vínculo; e-mail novo recebe convite.</p>
      <FormRow>
        <Field label="E-mail" required htmlFor="am-email">
          <TextInput
            id="am-email"
            type="email"
            value={v.email}
            onChange={(e) => setV({ ...v, email: e.target.value })}
          />
        </Field>
        <Field label="Nome (novo usuário)" htmlFor="am-name">
          <TextInput id="am-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        </Field>
      </FormRow>
      <Field label="Perfil" htmlFor="am-profile">
        <Select
          id="am-profile"
          value={v.profile}
          onChange={(e) =>
            setV({
              ...v,
              profile: e.target.value,
              isAdmin: e.target.value === 'COLLABORATOR' ? false : v.isAdmin,
            })
          }
          options={Object.entries(PROFILE_LABEL).map(([value, label]) => ({ value, label }))}
        />
      </Field>
      <div className="row">
        <Checkbox
          label="Administrador"
          disabled={v.profile === 'COLLABORATOR'}
          checked={v.isAdmin}
          onCheckedChange={(checked) => setV({ ...v, isAdmin: checked === true })}
        />
        <Checkbox
          label="Financeiro"
          checked={v.canAccessFinancial}
          onCheckedChange={(checked) => setV({ ...v, canAccessFinancial: checked === true })}
        />
        <Checkbox
          label="Honorários"
          checked={v.canAccessHonoraries}
          onCheckedChange={(checked) => setV({ ...v, canAccessHonoraries: checked === true })}
        />
      </div>
      {perms.canBilling && (
        <Checkbox
          label="Exceder limite de usuários do plano"
          checked={v.exceedLimit}
          onCheckedChange={(checked) => setV({ ...v, exceedLimit: checked === true })}
        />
      )}
    </FormModal>
  );
}

function EditMemberModal({ t, m, onClose }: { t: TenantDetail; m: MemberRow; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [v, setV] = useState({
    profile: m.profile,
    isAdmin: m.isAdmin,
    canAccessFinancial: m.canAccessFinancial,
    canAccessHonoraries: m.canAccessHonoraries,
  });
  const mu = useMutation({
    mutationFn: () => api.patch(`/superadmin/tenants/${t.id}/members/${m.id}`, v),
    onMutate: () => toast.loading('Salvando perfil do usuário…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Usuário atualizado.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'tenant', t.id] });
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <FormModal
      open
      onClose={onClose}
      title={`Perfil de ${m.name}`}
      confirmLabel="Salvar"
      onConfirm={() => mu.mutate()}
      loading={mu.isPending}
    >
      <Field label="Perfil" htmlFor="em-profile">
        <Select
          id="em-profile"
          value={v.profile}
          onChange={(e) =>
            setV({
              ...v,
              profile: e.target.value,
              isAdmin: e.target.value === 'COLLABORATOR' ? false : v.isAdmin,
            })
          }
          options={Object.entries(PROFILE_LABEL).map(([value, label]) => ({ value, label }))}
        />
      </Field>
      <div className="row">
        <Checkbox
          label="Administrador"
          disabled={v.profile === 'COLLABORATOR'}
          checked={v.isAdmin}
          onCheckedChange={(checked) => setV({ ...v, isAdmin: checked === true })}
        />
        <Checkbox
          label="Financeiro"
          checked={v.canAccessFinancial}
          onCheckedChange={(checked) => setV({ ...v, canAccessFinancial: checked === true })}
        />
        <Checkbox
          label="Honorários"
          checked={v.canAccessHonoraries}
          onCheckedChange={(checked) => setV({ ...v, canAccessHonoraries: checked === true })}
        />
      </div>
    </FormModal>
  );
}
