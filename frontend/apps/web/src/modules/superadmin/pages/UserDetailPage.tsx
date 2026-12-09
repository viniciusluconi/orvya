import { DescriptionList, EmptyState, COLUMN_WIDTH } from '@orvya/ui';
import { Tooltip } from '@orvya/ui';
import { TabPanel } from '@orvya/ui';
import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Avatar,
  BackLink,
  Button,
  Card,
  CopyButton,
  Field,
  FormModal,
  Icon,
  Modal,
  RadioGroup,
  RowMenu,
  Skeleton,
  Table,
  Tabs,
  TextInput,
  useToast,
  useConfirm,
  type Column,
  type ToastId,
} from '@orvya/ui';
import {
  PLATFORM_ROLE_LABEL,
  SIGNUP_GOAL_LABELS,
  SIGNUP_PROCESS_VOLUME_LABELS,
  SIGNUP_SOURCE_LABELS,
  type SignupGoal,
  type SignupProcessVolume,
  type SignupSource,
} from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useQueryFilters, ErrorCard, StatusBadge, TenantLink, useSaPerms } from '../ui';
import { AuditList } from '../components/shared';
import { PROFILE_LABEL } from '../format';
import { UserStatusBadge as UserStatus } from './accounts/UsersTab';
import { accountsPath } from '../paths';
import { HeroHeader } from '../kit';
import { UserDevicesTab } from './UserDevicesTab';
import { Badge } from '@orvya/ui';

interface UserDetail {
  user: {
    id: string;
    name: string;
    email: string;
    platformRole: string;
    isPrimary: boolean;
    isActive: boolean;
    lockedUntil: string | null;
    lastLoginAt: string | null;
    createdAt: string;
    failedLoginCount: number;
    signupSources?: SignupSource[];
    signupSourceOther?: string | null;
    signupProcessVolume?: SignupProcessVolume | null;
    signupGoal?: SignupGoal | null;
    emailVerifiedAt?: string | null;
  };
  memberships: {
    id: string;
    tenantId: string;
    tenantName: string;
    profile: string;
    isAdmin: boolean;
    canAccessFinancial: boolean;
    canAccessHonoraries: boolean;
    status: string;
    isOwner: boolean;
  }[];
  sessions: {
    id: string;
    createdAt: string;
    lastSeenAt: string;
    ip: string | null;
    userAgent: string | null;
    tenantName: string | null;
    impersonation: boolean;
  }[];
}
const yn = (b: boolean) => (b ? 'Sim' : 'Não');

const ua = (s: string | null) => {
  if (!s) return '—';
  const b = /Edg\//.test(s)
    ? 'Edge'
    : /Chrome\//.test(s)
      ? 'Chrome'
      : /Firefox\//.test(s)
        ? 'Firefox'
        : /Safari\//.test(s)
          ? 'Safari'
          : 'Navegador';
  const os = /Windows/.test(s)
    ? 'Windows'
    : /Mac OS/.test(s)
      ? 'macOS'
      : /Android/.test(s)
        ? 'Android'
        : /iPhone|iPad/.test(s)
          ? 'iOS'
          : /Linux/.test(s)
            ? 'Linux'
            : '';
  return `${b}${os ? ` · ${os}` : ''}`;
};

type UserModal = 'edit' | 'reset' | 'revoke' | 'unlock' | 'toggle' | null;

export default function UserDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const f = useQueryFilters({ tab: 'tenants' });
  const tab = ['tenants', 'sessions', 'devices', 'audit'].includes(f.values.tab) ? f.values.tab : 'tenants';
  const setTab = (key: string) => f.set({ tab: key });
  const [modal, setModal] = useState<UserModal>(null);
  const [revokeOne, setRevokeOne] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['sa', 'user', id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<UserDetail>(`/superadmin/users/${id}`, undefined, { signal }),
  });
  const done = (msg: string, toastId: ToastId) => {
    toast.success(msg, { id: toastId });
    qc.invalidateQueries({ queryKey: ['sa', 'user', id] });
    qc.invalidateQueries({ queryKey: ['sa', 'users'] });
    setModal(null);
    setRevokeOne(null);
  };
  const revoke = useMutation({
    mutationFn: (sessionId: string | null) =>
      api.post<{ revoked: number }>(`/superadmin/users/${id}/sessions/revoke`, { sessionId }),
    onMutate: (sessionId) => toast.loading(sessionId ? 'Encerrando sessão…' : 'Encerrando sessões…'),
    onSuccess: (r, _v, toastId) =>
      done(`${r?.revoked ?? 0} ${r?.revoked === 1 ? 'sessão encerrada' : 'sessões encerradas'}.`, toastId),
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });
  const unlock = useMutation({
    mutationFn: () => api.post(`/superadmin/users/${id}/unlock`),
    onMutate: () => toast.loading('Desbloqueando usuário…'),
    onSuccess: (_r, _v, toastId) => done('Usuário desbloqueado.', toastId),
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });
  const toggle = useMutation({
    mutationFn: (isActive: boolean) => api.patch(`/superadmin/users/${id}`, { isActive }),
    onMutate: (isActive) => toast.loading(isActive ? 'Reativando usuário…' : 'Desativando usuário…'),
    onSuccess: (_r, isActive, toastId) =>
      done(isActive ? 'Usuário reativado.' : 'Usuário desativado.', toastId),
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/superadmin/users/${id}`),
    onMutate: () => toast.loading('Excluindo conta…'),
    onSuccess: (_r, _v, toastId) => {
      toast.success('Conta excluída imediatamente.', { id: toastId });
      qc.removeQueries({ queryKey: ['sa', 'user', id] });
      qc.invalidateQueries({ queryKey: ['sa'] });
      navigate(accountsPath('users'));
    },
    onError: (error, _v, toastId) => toast.error(errorMessage(error), { id: toastId }),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  if (!d) return <Skeleton count={8} height={20} />;
  const u = d.user;
  const canManage = perms.canWrite && (u.platformRole === 'NONE' || perms.canManageAdmins);
  const locked = !!u.lockedUntil && new Date(u.lockedUntil) > new Date();
  const mCols: Column<UserDetail['memberships'][number]>[] = [
    {
      key: 't',
      header: 'Escritório',
      render: (m) => (
        <span className="font-medium">
          <TenantLink tenant={{ id: m.tenantId, name: m.tenantName }} />
        </span>
      ),
    },
    {
      key: 'p',
      header: 'Perfil',
      width: COLUMN_WIDTH.short,
      render: (m) => PROFILE_LABEL[m.profile] ?? m.profile,
    },
    { key: 'a', header: 'Admin', width: COLUMN_WIDTH.short, render: (m) => yn(m.isAdmin) },
    { key: 'f', header: 'Financeiro', width: COLUMN_WIDTH.short, render: (m) => yn(m.canAccessFinancial) },
    { key: 'h', header: 'Honorários', width: COLUMN_WIDTH.short, render: (m) => yn(m.canAccessHonoraries) },
    {
      key: 's',
      header: 'Status',
      width: COLUMN_WIDTH.status,
      render: (m) => <StatusBadge status={m.status} kind="generic" />,
    },
    { key: 'o', header: 'Titular', width: COLUMN_WIDTH.person, render: (m) => yn(m.isOwner) },
  ];
  const sCols: Column<UserDetail['sessions'][number]>[] = [
    { key: 'c', header: 'Criada', width: COLUMN_WIDTH.date, render: (s) => dateTime(s.createdAt) },
    {
      key: 'l',
      header: 'Último acesso',
      width: COLUMN_WIDTH.dateTime,
      render: (s) => dateTime(s.lastSeenAt),
    },
    { key: 'ip', header: 'IP', width: COLUMN_WIDTH.code, render: (s) => s.ip ?? '—' },
    {
      key: 'ua',
      header: 'Navegador',
      render: (s) => (
        <Tooltip content={s.userAgent ?? ''}>
          <span>{ua(s.userAgent)}</span>
        </Tooltip>
      ),
    },
    { key: 't', header: 'Escritório ativo', render: (s) => s.tenantName ?? '—' },
    {
      key: 'i',
      header: 'Acesso de atendimento',
      render: (s) => (s.impersonation ? <Badge tone="caution">Em atendimento</Badge> : '—'),
    },
  ];
  return (
    <>
      <HeroHeader
        back={<BackLink to={accountsPath('users')} label="Contas e usuários" />}
        avatar={<Avatar name={u.name} size="xl" decorative />}
        title={u.name}
        badges={
          <>
            <UserStatus u={u} />
            {u.platformRole !== 'NONE' && (
              <Badge tone="info">{PLATFORM_ROLE_LABEL[u.platformRole] ?? u.platformRole}</Badge>
            )}
            {u.isPrimary && <Badge tone="neutral">Superadministrador padrão</Badge>}
          </>
        }
        details={[
          { icon: 'envelope', text: u.email },
          { icon: 'calendar', text: `criado em ${dateTime(u.createdAt)}` },
          {
            icon: 'clock',
            text: u.lastLoginAt ? `último acesso ${dateTime(u.lastLoginAt)}` : 'nunca acessou',
          },
        ]}
        facts={[
          {
            icon: 'building',
            label: 'Escritórios',
            value: d.memberships.length.toLocaleString('pt-BR'),
            tone: 'text-primary',
          },
          {
            icon: 'desktop',
            label: 'Sessões ativas',
            value: d.sessions.length.toLocaleString('pt-BR'),
            tone: 'text-success',
          },
          {
            icon: 'sign-in',
            label: 'Último acesso',
            value: u.lastLoginAt ? dateTime(u.lastLoginAt) : 'Nunca',
            tone: 'text-warning',
          },
          { icon: 'lock', label: 'Tentativas com erro', value: u.failedLoginCount.toLocaleString('pt-BR') },
        ]}
        actions={
          canManage ? (
            <RowMenu
              label="Mais ações"
              items={[
                {
                  label: 'Excluir usuário',
                  danger: true,
                  hidden: u.isPrimary,
                  disabled: remove.isPending,
                  onClick: async () => {
                    if (
                      await confirm({
                        title: 'Excluir conta de usuário',
                        message: `Excluir a conta de ${u.name} (${u.email}) da plataforma inteira agora? Todos os vínculos e acessos serão removidos imediatamente. Os registros dos escritórios serão preservados e as responsabilidades serão transferidas para os administradores. Esta ação não pode ser desfeita.`,
                        confirmLabel: 'Excluir conta',
                        danger: true,
                      })
                    )
                      remove.mutate();
                  },
                },
                { label: 'Editar', onClick: () => setModal('edit'), hidden: u.isPrimary },
                { label: 'Redefinir senha', onClick: () => setModal('reset'), hidden: u.isPrimary },
                { label: 'Encerrar sessões', onClick: () => setModal('revoke') },
                { label: 'Desbloquear', onClick: () => setModal('unlock'), hidden: !locked },
                {
                  label: u.isActive ? 'Desativar' : 'Reativar',
                  danger: u.isActive,
                  onClick: () => setModal('toggle'),
                  hidden: u.isPrimary,
                },
              ]}
            />
          ) : undefined
        }
      />
      <div className="grid-main-side">
        <div>
          <Tabs
            idPrefix="tabs-userdetailpage-1"
            value={tab}
            onChange={setTab}
            items={[
              { key: 'tenants', label: 'Escritórios', icon: <Icon name="building" /> },
              { key: 'sessions', label: 'Sessões ativas', icon: <Icon name="desktop" /> },
              { key: 'devices', label: 'Aparelhos', icon: <Icon name="mobile" /> },
              { key: 'audit', label: 'Histórico', icon: <Icon name="history" /> },
            ]}
          />
          <TabPanel idPrefix="tabs-userdetailpage-1" value={tab}>
            <div className="mt-5">
              {tab === 'tenants' &&
                (d.memberships.length ? (
                  <Table
                    caption="Escritórios do usuário"
                    columns={mCols}
                    rows={d.memberships}
                    rowKey={(m) => m.id}
                  />
                ) : (
                  <EmptyState compact illustration="team" title="Sem vínculos com escritórios" />
                ))}
              {tab === 'sessions' &&
                (d.sessions.length ? (
                  <Table
                    caption="Sessões ativas"
                    columns={sCols}
                    rows={d.sessions}
                    rowKey={(s) => s.id}
                    actions={(s) =>
                      canManage ? (
                        <Button variant="link" size="sm" onClick={() => setRevokeOne(s.id)}>
                          Encerrar
                        </Button>
                      ) : null
                    }
                  />
                ) : (
                  <EmptyState compact illustration="devices" title="Nenhuma sessão ativa" />
                ))}
              {tab === 'devices' && <UserDevicesTab userId={id} canManage={canManage} />}
              {tab === 'audit' && <AuditList path={`/superadmin/users/${id}/audit`} withTenant />}
            </div>
          </TabPanel>
        </div>
        <Card title="Dados">
          <DescriptionList
            items={[
              ['Nome', u.name],
              ['E-mail', u.email],
              ['E-mail confirmado', u.emailVerifiedAt ? dateTime(u.emailVerifiedAt) : 'Não informado'],
              [
                'Como conheceu o Orvya',
                u.signupSources?.length
                  ? u.signupSources
                      .map((source) =>
                        source === 'OTHER' && u.signupSourceOther
                          ? `Outros: ${u.signupSourceOther}`
                          : (SIGNUP_SOURCE_LABELS[source] ?? source),
                      )
                      .join('; ')
                  : 'Não informado',
              ],
              // Respostas das telas de acesso (desde 29/11/2026): o cadastro e a configuração inicial.
              [
                'Carteira de processos',
                u.signupProcessVolume
                  ? (SIGNUP_PROCESS_VOLUME_LABELS[u.signupProcessVolume] ?? u.signupProcessVolume)
                  : 'Não informado',
              ],
              [
                'Objetivo no Orvya',
                u.signupGoal ? (SIGNUP_GOAL_LABELS[u.signupGoal] ?? u.signupGoal) : 'Não informado',
              ],
              ['Acesso ao painel', PLATFORM_ROLE_LABEL[u.platformRole] ?? u.platformRole],
              ...(u.isPrimary
                ? [
                    ['Proteção', 'Superadministrador padrão · acesso total permanente'] as [
                      ReactNode,
                      ReactNode,
                    ],
                  ]
                : []),
              ['Último login', u.lastLoginAt ? dateTime(u.lastLoginAt) : 'Nunca'],
              ['Tentativas de login com erro', String(u.failedLoginCount ?? 0)],
              ['Criado em', dateTime(u.createdAt)],
            ]}
          />
        </Card>
      </div>
      {modal === 'edit' && (
        <EditUserModal
          u={u}
          onClose={() => setModal(null)}
          onDone={(toastId) => done('Usuário atualizado.', toastId)}
        />
      )}
      {modal === 'reset' && <ResetModal userId={u.id} email={u.email} onClose={() => setModal(null)} />}
      <FormModal
        open={modal === 'revoke'}
        onClose={() => setModal(null)}
        title="Encerrar sessões?"
        confirmLabel="Encerrar sessões"
        loading={revoke.isPending}
        onConfirm={() => revoke.mutate(null)}
      >
        <p className="m-0">
          Todas as sessões de {u.name} serão encerradas (inclusive no painel, se for você).
        </p>
      </FormModal>
      <FormModal
        open={!!revokeOne}
        onClose={() => setRevokeOne(null)}
        title="Encerrar esta sessão?"
        confirmLabel="Encerrar sessão"
        loading={revoke.isPending}
        onConfirm={() => revoke.mutate(revokeOne)}
      >
        <p className="m-0">O dispositivo será desconectado.</p>
      </FormModal>
      <FormModal
        open={modal === 'unlock'}
        onClose={() => setModal(null)}
        title="Desbloquear usuário?"
        confirmLabel="Desbloquear"
        loading={unlock.isPending}
        onConfirm={() => unlock.mutate()}
      >
        <p className="m-0">As tentativas de login com erro serão zeradas.</p>
      </FormModal>
      <FormModal
        open={modal === 'toggle'}
        onClose={() => setModal(null)}
        title={u.isActive ? 'Desativar usuário?' : 'Reativar usuário?'}
        danger={u.isActive}
        confirmLabel={u.isActive ? 'Desativar' : 'Reativar'}
        loading={toggle.isPending}
        onConfirm={() => toggle.mutate(!u.isActive)}
      >
        <p className="m-0">
          {u.isActive
            ? 'O usuário não conseguirá entrar e suas sessões serão revogadas.'
            : 'O usuário voltará a conseguir entrar.'}
        </p>
      </FormModal>
    </>
  );
}

function EditUserModal({
  u,
  onClose,
  onDone,
}: {
  u: UserDetail['user'];
  onClose: () => void;
  onDone: (toastId: ToastId) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(u.name);
  const [email, setEmail] = useState(u.email);
  const m = useMutation({
    mutationFn: () => api.patch(`/superadmin/users/${u.id}`, { name, email }),
    onMutate: () => toast.loading('Salvando usuário…'),
    onSuccess: (_r, _v, id) => onDone(id),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <FormModal
      open
      onClose={onClose}
      title="Editar usuário"
      confirmLabel="Salvar"
      loading={m.isPending}
      onConfirm={() => m.mutate()}
      disabled={name.trim().length < 2 || !email}
    >
      <Field label="Nome" required htmlFor="eu-name">
        <TextInput id="eu-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
      </Field>
      <Field
        label="E-mail"
        required
        htmlFor="eu-email"
        hint="A troca envia aviso ao e-mail antigo e ao novo."
      >
        <TextInput id="eu-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
    </FormModal>
  );
}

function ResetModal({ userId, email, onClose }: { userId: string; email: string; onClose: () => void }) {
  const toast = useToast();
  const [delivery, setDelivery] = useState<'EMAIL' | 'LINK'>('EMAIL');
  const [link, setLink] = useState<{ link: string; expiresAt: string } | null>(null);
  const m = useMutation({
    mutationFn: () =>
      api.post<{ sent?: boolean; link?: string; expiresAt?: string }>(
        `/superadmin/users/${userId}/password-reset`,
        { delivery },
      ),
    onMutate: () =>
      toast.loading(
        delivery === 'EMAIL' ? 'Enviando e-mail de redefinição…' : 'Gerando link de redefinição…',
      ),
    onSuccess: (r, _v, id) => {
      if (r?.link) {
        setLink({ link: r.link, expiresAt: r.expiresAt ?? '' });
        toast.success('Link de redefinição gerado.', { id });
      } else {
        toast.success(`E-mail de redefinição enviado para ${email}.`, { id });
        onClose();
      }
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (link)
    return (
      <Modal
        open
        onClose={onClose}
        title="Link de redefinição"
        footer={
          <>
            <CopyButton text={link.link} message="Link copiado." />
            <Button onClick={onClose}>Fechar</Button>
          </>
        }
      >
        <div className="stack-sm">
          <p className="m-0">Este link é exibido uma única vez e expira em {dateTime(link.expiresAt)}.</p>
          <TextInput
            aria-label="Link de redefinição"
            value={link.link}
            readOnly
            onFocus={(e) => e.target.select()}
          />
        </div>
      </Modal>
    );
  return (
    <FormModal
      open
      onClose={onClose}
      title="Redefinição de senha"
      confirmLabel={delivery === 'EMAIL' ? 'Enviar e-mail' : 'Gerar link'}
      loading={m.isPending}
      onConfirm={() => m.mutate()}
    >
      <RadioGroup
        vertical
        value={delivery}
        onChange={setDelivery}
        options={[
          { value: 'EMAIL', label: `Enviar e-mail para ${email}` },
          { value: 'LINK', label: 'Gerar link (para quando o e-mail não chega)' },
        ]}
      />
    </FormModal>
  );
}
