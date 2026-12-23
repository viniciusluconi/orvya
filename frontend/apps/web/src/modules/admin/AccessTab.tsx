import { SearchBox, ModalActions } from '@orvya/ui';
import { BulkTable as Table } from '@/components/BulkTable';
import { useSearchParams } from 'react-router-dom';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { ErrorCard } from '@/components/ErrorCard';
import { useDebounced } from '@/lib/useDebounced';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Icon,
  Autocomplete,
  Badge,
  Banner,
  Button,
  Checkbox,
  EmptyState,
  Field,
  FormModal,
  FormRow,
  IconButton,
  Modal,
  RadioGroup,
  SecondarySidebar,
  Sub,
  TextInput,
  useConfirm,
  useToast,
  type AcOption,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { ACCESS_PROFILE_LABEL, ACCESS_PROFILES, type AccessProfile } from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe, useRefreshMe } from '@/lib/auth';
import { date, plural } from '@/lib/format';
import { suggest } from '@/lib/lookups';
import { cn } from '@orvya/ui/lib/utils';
import { PROFILE_INFO } from './profiles';

import { AddButton } from '@/components/AddButton';
interface Member {
  id: string;
  userId: string;
  name: string;
  email: string;
  profile: AccessProfile;
  isAdmin: boolean;
  canAccessFinancial: boolean;
  canAccessHonoraries: boolean;
  status: 'INVITED' | 'ACTIVE' | 'INACTIVE';
  inviteExpiresAt: string | null;
  /** Convite cancelado: só volta a valer com novo convite e aceite. */
  inviteCancelled?: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  isMe: boolean;
  contactName?: string | null;
  /** Atividades em aberto que dependem da pessoa: as dela e as de equipe em que mais ninguém tem acesso. */
  openActivities?: number;
  ownOpenActivities?: number;
  /** Equipes da pessoa com atividades em aberto e quem, nelas, ainda tem acesso. */
  openTeams?: { id: string; openActivities: number; activeUserIds: string[] }[];
}
interface Usage {
  seats: { max: number; used: number; available: number };
}

const STATUS: Record<Member['status'], { label: string; tone: 'success' | 'warning' | 'neutral' }> = {
  ACTIVE: { label: 'Ativo', tone: 'success' },
  INVITED: { label: 'Convite enviado', tone: 'warning' },
  INACTIVE: { label: 'Inativo', tone: 'neutral' },
};
const panelLabel = 'text-sm font-normal text-muted-foreground';
const panelList = 'm-0 flex flex-col gap-0.5 pl-5';
/** Acessos além do perfil, na linha de baixo do perfil (o financeiro inclui os honorários). */
const extraAccess = (m: Member) =>
  [
    m.isAdmin && 'Admin',
    m.canAccessFinancial && 'Financeiro',
    (m.canAccessHonoraries || m.canAccessFinancial) && 'Honorários',
  ]
    .filter(Boolean)
    .join(' · ');

/** Admin › Acesso: sub-abas Usuários | Clientes (portal). */
export default function AccessTab() {
  const [params, setParams] = useSearchParams();
  const portal = useMe().features?.customerPortal !== false;
  const sub = portal && params.get('section') === 'clients' ? 'clients' : 'users';
  const setSub = (value: 'users' | 'clients') =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value === 'clients') next.set('section', value);
        else next.delete('section');
        return next;
      },
      { replace: true },
    );
  return (
    <SecondarySidebar
      value={sub}
      onChange={setSub}
      items={[
        { key: 'users', label: 'Usuários', icon: <Icon name="users" /> },
        { key: 'clients', label: 'Clientes', hidden: !portal, icon: <Icon name="address-book" /> },
      ]}
      ariaLabel="Tipo de acesso"
    >
      {sub === 'users' ? <UsersPane /> : <ClientsPane />}
    </SecondarySidebar>
  );
}

interface TransferResult {
  transferredActivities?: number;
  /** De processo restrito que quem recebe não vê: continuam com quem saiu. */
  keptActivities?: number;
  /** Equipes que ficariam sem ninguém ativo e receberam a pessoa, com as atividades em aberto de cada uma. */
  joinedTeams?: { id: string; name: string; openActivities: number }[];
  /** Equipes sem ninguém ativo em que quem recebe não entrou, porque veria processos restritos delas. */
  keptTeams?: { id: string; name: string }[];
}

const listNames = (names: string[]) => new Intl.ListFormat('pt-BR').format(names);

/** Resultado de várias pessoas desativadas juntas; a mesma equipe pode vir em mais de uma. */
function sumTransfers(results: TransferResult[]): TransferResult {
  const byId = <X extends { id: string }>(items: X[]) => [
    ...new Map(items.map((item) => [item.id, item])).values(),
  ];
  return {
    transferredActivities: results.reduce((sum, r) => sum + (r.transferredActivities ?? 0), 0),
    keptActivities: results.reduce((sum, r) => sum + (r.keptActivities ?? 0), 0),
    joinedTeams: byId(results.flatMap((r) => r.joinedTeams ?? [])),
    keptTeams: byId(results.flatMap((r) => r.keptTeams ?? [])),
  };
}

function movedText(r: TransferResult | undefined, to: string) {
  const moved = r?.transferredActivities ?? 0;
  const teams = r?.joinedTeams ?? [];
  const open = teams.reduce((sum, team) => sum + team.openActivities, 0);
  if (!moved && !teams.length) return `Nenhuma atividade passou para ${to}.`;
  const one = teams.length === 1;
  return [
    moved ? `${plural(moved, 'atividade passou', 'atividades passaram')} para ${to}.` : '',
    teams.length
      ? `${to} entrou ${one ? 'na equipe' : 'nas equipes'} ${listNames(teams.map((team) => team.name))}, que ${
          open
            ? `${one ? 'responde' : 'respondem'} por ${plural(open, 'atividade', 'atividades')} em aberto`
            : `${one ? 'ficaria' : 'ficariam'} sem ninguém ativo`
        }.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** O que ficou para trás na transferência, para quem desativou decidir o resto. */
function keptText(r: TransferResult | undefined, from: string, to: string) {
  const kept = r?.keptActivities ?? 0;
  const teams = (r?.keptTeams ?? []).map((team) => team.name);
  return [
    kept
      ? `${plural(kept, 'atividade continua', 'atividades continuam')} com ${from}: ${to} não vê ${kept === 1 ? 'o processo restrito dela' : 'os processos restritos delas'}.`
      : '',
    teams.length
      ? `${teams.length === 1 ? `A equipe ${teams[0]} continua` : `As equipes ${listNames(teams)} continuam`} sem ninguém ativo: ao entrar, ${to} veria os processos restritos ${teams.length === 1 ? 'dela' : 'delas'}.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

interface StatusChange {
  id: string;
  status: 'ACTIVE' | 'INACTIVE';
  /** Quem recebe as atividades em aberto de `from`; `only` quando o acesso já estava desativado. */
  transfer?: { to: AcOption; from: string; only?: boolean };
}

function useStatusMutation(kind: 'members' | 'portal-clients') {
  const toast = useToast();
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  return useMutation({
    mutationFn: ({ id, status, transfer }: StatusChange) =>
      api.patch<TransferResult | undefined>(
        `/office/${kind}/${id}`,
        transfer ? { status, transferTo: transfer.to.id } : { status },
      ),
    onMutate: (v) =>
      toast.loading(
        v.status === 'ACTIVE'
          ? 'Reativando acesso…'
          : v.transfer?.only
            ? 'Transferindo atividades…'
            : 'Desativando acesso…',
      ),
    onSuccess: (r, v, toastId) => {
      const done =
        v.status === 'ACTIVE'
          ? 'Acesso reativado.'
          : 'Acesso desativado. As sessões do usuário foram encerradas.';
      if (v.transfer) {
        const kept = keptText(r, v.transfer.from, v.transfer.to.label);
        const moved = movedText(r, v.transfer.to.label);
        (kept ? toast.warning : toast.success)(v.transfer.only ? moved : done, {
          id: toastId,
          description: [v.transfer.only ? '' : moved, kept].filter(Boolean).join(' ') || undefined,
        });
      } else toast.success(done, { id: toastId });
      qc.invalidateQueries({ queryKey: ['office'] });
      qc.invalidateQueries({ queryKey: ['lookups', 'members'] });
      refreshMe();
    },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });
}

function useResend(kind: 'members' | 'portal-clients') {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/office/${kind}/${id}/resend-invite`),
    onMutate: () => toast.loading('Reenviando convite…'),
    onSuccess: (_r, _v, toastId) => {
      toast.success('Convite reenviado.', { id: toastId });
      qc.invalidateQueries({ queryKey: ['office', kind] });
    },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });
}

function UsersPane() {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [activeOnly, setActiveOnly] = useState(false);
  const [modal, setModal] = useState<Member | 'new' | null>(null);
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const list = useQuery({
    queryKey: ['office', 'members', dq, activeOnly],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Member[]>(
        '/office/members',
        { q: dq || undefined, activeOnly: activeOnly || undefined },
        { signal },
      ),
  });
  const usage = useQuery({
    queryKey: ['office', 'usage'],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Usage>('/office/usage', undefined, { signal }),
  });
  const status = useStatusMutation('members');
  const resend = useResend('members');
  const qc = useQueryClient();
  const toast = useToast();
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/office/members/${id}`),
    onSuccess: () => {
      toast.success('Usuário excluído do escritório.');
      qc.invalidateQueries({ queryKey: ['office'] });
      qc.invalidateQueries({ queryKey: ['lookups'] });
      qc.invalidateQueries({ queryKey: ['activities'] });
      qc.invalidateQueries({ queryKey: ['matters'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const seats = usage.data?.seats;
  const rows = list.data ?? [];
  /** O que cada pessoa do lote passou adiante, para o aviso do fim. */
  const bulkTransfer = useRef<{ to: string; results: TransferResult[] } | null>(null);
  return (
    <>
      <div className="page-toolbar">
        <SearchBox inputLabel="Buscar usuário" value={q} onChange={(value) => setQ(value)} />
        <Checkbox
          label="Apenas ativos"
          checked={activeOnly}
          onCheckedChange={(checked) => setActiveOnly(checked === true)}
        />
        <span className="spacer" />
        {/* As vagas ao lado do "Adicionar usuário", que depende delas. */}
        {seats && (
          <span className="text-sm text-muted-foreground tabular-nums">
            {seats.used} de {seats.max} {seats.max === 1 ? 'usuário' : 'usuários'}
          </span>
        )}
        <AddButton
          label="Adicionar usuário"
          disabled={!seats || seats.available === 0}
          onClick={() => setModal('new')}
        />
      </div>
      {usage.isError && (
        <ErrorCard
          title="Não foi possível consultar as vagas"
          error={usage.error}
          onRetry={() => usage.refetch()}
        />
      )}
      {seats && seats.available === 0 && (
        <Banner action={<Button onClick={() => navigate('/app/plan')}>Conhecer planos</Button>}>
          Para adicionar mais usuários, faça o upgrade do seu plano.
        </Banner>
      )}
      <Table<Member>
        selectionScope={{ dq, activeOnly }}
        onBulkComplete={() => {
          void qc.invalidateQueries({ queryKey: ['office'] });
          const done = bulkTransfer.current;
          bulkTransfer.current = null;
          if (!done?.results.length) return;
          const total = sumTransfers(done.results);
          const kept = keptText(total, 'quem foi desativado', done.to);
          (kept ? toast.warning : toast.success)(movedText(total, done.to), {
            description: kept || undefined,
          });
        }}
        bulkActions={[
          {
            label: 'Reenviar convites',
            one: 'Reenviar convite',
            when: (row) => row.status === 'INVITED' || !!row.inviteCancelled,
            run: (row) => api.post(`/office/members/${row.id}/resend-invite`),
          },
          {
            label: 'Desativar usuários',
            one: 'Desativar usuário',
            danger: true,
            when: (row) => !row.isMe && row.status !== 'INACTIVE',
            confirmInPrepare: true,
            prepare: (chosen) =>
              new Promise((resolve) =>
                setLeaving({
                  rows: chosen,
                  onCancel: () => resolve(null),
                  onConfirm: (to) => {
                    const results: TransferResult[] = [];
                    bulkTransfer.current = to && { to: to.label, results };
                    resolve(async (row) => {
                      const r = await api.patch<TransferResult | undefined>(`/office/members/${row.id}`, {
                        status: 'INACTIVE',
                        ...(to && { transferTo: to.id }),
                      });
                      if (to && r) results.push(r);
                    });
                  },
                }),
              ),
            run: () => Promise.resolve(),
          },
          {
            label: 'Reativar usuários',
            one: 'Reativar usuário',
            when: (row) => row.status === 'INACTIVE' && !row.inviteCancelled,
            run: (row) => api.patch(`/office/members/${row.id}`, { status: 'ACTIVE' }),
          },
          {
            label: 'Excluir usuários',
            one: 'Excluir usuário',
            danger: true,
            when: (row) => !row.isMe,
            confirmation:
              'Os vínculos com o escritório serão removidos. Registros serão mantidos e responsabilidades transferidas para um administrador.',
            run: (row) => api.del(`/office/members/${row.id}`),
          },
        ]}
        caption="Usuários do escritório"
        rows={rows}
        loading={list.isLoading || list.isPlaceholderData}
        error={list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : undefined}
        rowKey={(r) => r.id}
        // Nome e e-mail ficam com o espaço que sobra: Admin, Financeiro e Honorários entram embaixo do perfil, em vez de
        // três colunas de "Sim/Não" que espremiam o e-mail.
        columns={[
          {
            key: 'name',
            header: 'Nome/e-mail',
            render: (r) => (
              <div>
                <div>
                  <span className="font-medium">{r.name}</span>{' '}
                  {r.isMe && <span className="muted">(você)</span>}
                </div>
                <Sub>{r.email}</Sub>
              </div>
            ),
          },
          {
            key: 'profile',
            header: 'Perfil',
            width: COLUMN_WIDTH.person,
            render: (r) => (
              <div>
                {ACCESS_PROFILE_LABEL[r.profile]}
                {extraAccess(r) && (
                  <Sub>
                    <span className="whitespace-nowrap">{extraAccess(r)}</span>
                  </Sub>
                )}
              </div>
            ),
          },
          {
            key: 'status',
            header: 'Status',
            width: COLUMN_WIDTH.status,
            render: (r) => (
              <div>
                <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                {r.status === 'INVITED' && r.inviteExpiresAt && (
                  <Sub>
                    {new Date(r.inviteExpiresAt) < new Date()
                      ? 'Convite expirado'
                      : `Válido até ${date(r.inviteExpiresAt)}`}
                  </Sub>
                )}
                {r.status === 'INACTIVE' && !!r.openActivities && (
                  <Sub>{plural(r.openActivities, 'atividade em aberto', 'atividades em aberto')}</Sub>
                )}
              </div>
            ),
          },
        ]}
        actions={(r) => (
          <>
            <IconButton label="Editar" variant="ghost" onClick={() => setModal(r)} size="icon-sm">
              <Icon name="edit" />
            </IconButton>
            {!r.isMe && (
              <IconButton
                label="Excluir usuário"
                size="icon-sm"
                disabled={remove.isPending}
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Excluir usuário do escritório',
                      message: `Excluir o vínculo de ${r.name} agora? O acesso será encerrado imediatamente. Os registros serão mantidos e as responsabilidades serão transferidas para um administrador. O acesso a outros escritórios será preservado.`,
                      confirmLabel: 'Excluir usuário',
                      danger: true,
                    })
                  )
                    remove.mutate(r.id);
                }}
              >
                <Icon name="trash-alt" />
              </IconButton>
            )}
            {(r.status === 'INVITED' || r.inviteCancelled) && (
              <IconButton
                loading={resend.isPending && resend.variables === r.id}
                label="Reenviar convite"
                variant="ghost"
                onClick={() => resend.mutate(r.id)}
                size="icon-sm"
              >
                <Icon name="paper-plane" />
              </IconButton>
            )}
            {r.status !== 'INACTIVE' && !r.isMe && (
              <IconButton
                label="Desativar"
                variant="ghost"
                onClick={() =>
                  setLeaving({
                    rows: [r],
                    onConfirm: (to) =>
                      status.mutate({
                        id: r.id,
                        status: 'INACTIVE',
                        transfer: to ? { to, from: r.name } : undefined,
                      }),
                  })
                }
                size="icon-sm"
              >
                <Icon name="user-times" />
              </IconButton>
            )}
            {r.status === 'INACTIVE' && !!r.openActivities && (
              <IconButton
                label="Transferir atividades"
                variant="ghost"
                onClick={() =>
                  setLeaving({
                    rows: [r],
                    transferOnly: true,
                    onConfirm: (to) =>
                      to &&
                      status.mutate({
                        id: r.id,
                        status: 'INACTIVE',
                        transfer: { to, from: r.name, only: true },
                      }),
                  })
                }
                size="icon-sm"
              >
                <Icon name="exchange" />
              </IconButton>
            )}
            {r.status === 'INACTIVE' && !r.inviteCancelled && (
              <IconButton
                label="Reativar"
                variant="ghost"
                onClick={() => status.mutate({ id: r.id, status: 'ACTIVE' })}
                size="icon-sm"
              >
                <Icon name="user-check" />
              </IconButton>
            )}
          </>
        )}
        empty={<EmptyState compact illustration="filter" title="Nenhum usuário encontrado" />}
      />
      {modal && <MemberModal member={modal === 'new' ? null : modal} onClose={() => setModal(null)} />}
      {leaving && <LeavingModal {...leaving} onClose={() => setLeaving(null)} />}
    </>
  );
}

/** Atividades em aberto que ficam sem ninguém se todas essas pessoas saírem: as delas e as das equipes que esvaziam. */
function openWithout(rows: Member[]) {
  const leaving = new Set(rows.map((row) => row.userId));
  const emptied = new Map(
    rows
      .flatMap((row) => row.openTeams ?? [])
      .filter((team) => team.activeUserIds.every((id) => leaving.has(id)))
      .map((team) => [team.id, team.openActivities]),
  );
  return [...rows.map((row) => row.ownOpenActivities ?? row.openActivities ?? 0), ...emptied.values()].reduce(
    (sum, n) => sum + n,
    0,
  );
}

interface Leaving {
  rows: Member[];
  /** Já desativado: só passa adiante as atividades que ficaram com a pessoa. */
  transferOnly?: boolean;
  onConfirm: (to: AcOption | null) => void;
  onCancel?: () => void;
}

/** Desativar diz o que fica com quem sai e deixa passar as atividades em aberto a outra pessoa. */
function LeavingModal({
  rows,
  transferOnly,
  onConfirm,
  onCancel,
  onClose,
}: Leaving & { onClose: () => void }) {
  const [to, setTo] = useState<AcOption | null>(null);
  const one = rows.length === 1;
  const who = one ? rows[0].name : 'dessas pessoas';
  const open = openWithout(rows);
  return (
    <FormModal
      open
      size="narrow"
      title={
        transferOnly
          ? 'Transferir atividades'
          : one
            ? 'Desativar usuário'
            : `Desativar ${plural(rows.length, 'usuário', 'usuários')}`
      }
      confirmLabel={transferOnly ? 'Transferir' : 'Desativar'}
      danger={!transferOnly}
      disabled={transferOnly && !to}
      onClose={() => {
        onCancel?.();
        onClose();
      }}
      onConfirm={() => {
        onConfirm(to);
        onClose();
      }}
    >
      {!transferOnly && (
        <p>
          {one
            ? `${who} perderá o acesso ao escritório imediatamente e as sessões serão encerradas. Os registros serão mantidos. As pesquisas de publicações que só avisavam essa pessoa passam a avisar você.`
            : 'Essas pessoas perderão o acesso ao escritório imediatamente e as sessões serão encerradas. Os registros serão mantidos. As pesquisas de publicações que só avisavam essas pessoas passam a avisar você.'}
        </p>
      )}
      {open > 0 && (
        <>
          <p>
            <strong>{plural(open, 'atividade em aberto depende', 'atividades em aberto dependem')}</strong>{' '}
            {one ? `de ${who}` : who}.
          </p>
          <Field
            label="Passar as atividades em aberto para"
            hint={
              transferOnly
                ? 'Essa pessoa entra nas equipes que ficaram sem ninguém ativo. O que depende de processo restrito que ela não vê fica como está.'
                : 'Se ficar em branco, nada muda de responsável, e os avisos do que mais ninguém acompanha vão para o titular ou outro administrador. A pessoa escolhida entra nas equipes que ficariam sem ninguém ativo. O que depende de processo restrito que ela não vê fica como está.'
            }
          >
            <Autocomplete
              value={to}
              onChange={setTo}
              load={async (q) =>
                (await suggest('user')(q)).filter((option) => !rows.some((row) => row.userId === option.id))
              }
              placeholder="Escolha uma pessoa"
              aria-label="Quem recebe as atividades"
            />
          </Field>
        </>
      )}
    </FormModal>
  );
}

function MemberModal({ member, onClose }: { member: Member | null; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const me = useMe();
  const refreshMe = useRefreshMe();
  const [name, setName] = useState(member?.name ?? '');
  const [email, setEmail] = useState(member?.email ?? '');
  const [profile, setProfile] = useState<AccessProfile>(member?.profile ?? 'COLLABORATOR');
  const [isAdmin, setIsAdmin] = useState(member?.isAdmin ?? false);
  const [fin, setFin] = useState(member?.canAccessFinancial ?? false);
  const [hon, setHon] = useState(member?.canAccessHonoraries ?? false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const info = PROFILE_INFO[profile];
  const save = useMutation({
    mutationFn: () => {
      const flags = {
        profile,
        isAdmin: profile === 'COLLABORATOR' ? false : isAdmin,
        canAccessFinancial: fin,
        canAccessHonoraries: hon,
      };
      return member
        ? api.patch(`/office/members/${member.id}`, flags)
        : api.post('/office/members', { name, email, ...flags });
    },
    onMutate: () => toast.loading(member ? 'Salvando usuário…' : 'Enviando convite…'),
    onSuccess: (_r, _v, id) => {
      toast.success(member ? 'Usuário atualizado.' : `Convite enviado para ${email}.`, { id });
      qc.invalidateQueries({ queryKey: ['office'] });
      qc.invalidateQueries({ queryKey: ['lookups', 'members'] });
      if (member?.userId === me.user.id) refreshMe();
      editor.commit();
      onClose();
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') setErrors(e.fieldErrors);
      toast.error(errorMessage(e), { id });
    },
  });
  const editor = useEditorGuard({ name, email, profile, isAdmin, fin, hon }, save.isPending);
  const requestClose = () => editor.close(onClose);
  return (
    <Modal
      open
      onClose={requestClose}
      size="xwide"
      title={member ? 'Editar usuário' : 'Adicionar usuário'}
      footer={
        <ModalActions
          onCancel={requestClose}
          confirmLabel={member ? 'Salvar' : 'Enviar convite'}
          form="member-form"
          loading={save.isPending}
        />
      }
    >
      <form
        id="member-form"
        className="stack-sm"
        onSubmit={(event) => {
          event.preventDefault();
          if (!save.isPending) save.mutate();
        }}
      >
        {member && <p className="muted">O próprio usuário altera o nome no perfil.</p>}
        <FormRow>
          <Field label="Nome" required={!member} htmlFor="m-name" error={errors.name}>
            <TextInput
              id="m-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!!member}
              invalid={!!errors.name}
            />
          </Field>
          <Field label="Email" required={!member} htmlFor="m-email" error={errors.email}>
            <TextInput
              id="m-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={!!member}
              invalid={!!errors.email}
            />
          </Field>
        </FormRow>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-6 max-[900px]:grid-cols-1">
          <Field label="Perfil de acesso" required error={errors.profile}>
            <RadioGroup
              vertical
              value={profile}
              onChange={setProfile}
              options={ACCESS_PROFILES.map((p) => ({ value: p, label: ACCESS_PROFILE_LABEL[p] }))}
            />
          </Field>
          <div className="flex flex-col gap-2 rounded-md bg-muted p-4 text-sm" aria-live="polite">
            <div>
              <strong>{ACCESS_PROFILE_LABEL[profile]}</strong> — {info.usage}
            </div>
            <div>
              <div className={panelLabel}>Nível de permissões</div>
              {info.level}
            </div>
            <div>
              <div className={panelLabel}>Este perfil pode</div>
              <ul className={cn(panelList, 'marker:text-primary-text')}>
                {info.can.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
            {info.cannot.length > 0 && (
              <div>
                <div className={panelLabel}>Este perfil não pode</div>
                <ul className={cn(panelList, 'marker:text-destructive')}>
                  {info.cannot.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
        <div className="stack-sm">
          {profile !== 'COLLABORATOR' && (
            <Checkbox
              checked={isAdmin}
              onCheckedChange={(checked) => setIsAdmin(checked === true)}
              label={
                <>
                  Administrador do escritório
                  <span className="block text-sm font-normal text-muted-foreground">
                    Pode configurar o Orvya, criar usuários e editar perfis de acesso.
                  </span>
                </>
              }
            />
          )}
          {errors.isAdmin && <span className="money-out">{errors.isAdmin}</span>}
          <Checkbox
            checked={fin}
            onCheckedChange={(checked) => setFin(checked === true)}
            label={
              <>
                Acesso ao módulo financeiro
                <span className="block text-sm font-normal text-muted-foreground">
                  Lançamentos, faturas, fluxo de caixa, contas e centros de custo.
                </span>
              </>
            }
          />
          <Checkbox
            checked={hon}
            onCheckedChange={(checked) => setHon(checked === true)}
            label={
              <>
                Acesso aos honorários fora do módulo financeiro
                <span className="block text-sm font-normal text-muted-foreground">
                  Honorários nos contatos e na aba Honorários do Financeiro.
                </span>
              </>
            }
          />
        </div>
        {!member && <p className="muted">O convite chega por e-mail e vale por 7 dias.</p>}
      </form>
    </Modal>
  );
}

function ClientsPane() {
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [open, setOpen] = useState(false);
  const list = useQuery({
    queryKey: ['office', 'portal-clients', dq],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Member[]>('/office/portal-clients', { q: dq || undefined }, { signal }),
  });
  const status = useStatusMutation('portal-clients');
  const resend = useResend('portal-clients');
  const rows = list.data ?? [];
  return (
    <>
      <p className="muted">Clientes do portal não ocupam vagas de usuário.</p>
      <div className="page-toolbar">
        <SearchBox inputLabel="Buscar cliente" value={q} onChange={(value) => setQ(value)} />
        <span className="spacer" />
        <AddButton label="Adicionar cliente" onClick={() => setOpen(true)} />
      </div>
      <Table<Member>
        selectionScope={dq}
        onBulkComplete={() => list.refetch()}
        bulkActions={[
          {
            label: 'Reenviar convites',
            one: 'Reenviar convite',
            when: (row) => row.status === 'INVITED' || !!row.inviteCancelled,
            run: (row) => api.post(`/office/portal-clients/${row.id}/resend-invite`),
          },
          {
            label: 'Desativar acessos',
            one: 'Desativar acesso',
            danger: true,
            when: (row) => row.status !== 'INACTIVE',
            confirmation: 'Os clientes selecionados perderão o acesso ao Portal do Cliente.',
            run: (row) => api.patch(`/office/portal-clients/${row.id}`, { status: 'INACTIVE' }),
          },
          {
            label: 'Reativar acessos',
            one: 'Reativar acesso',
            when: (row) => row.status === 'INACTIVE' && !row.inviteCancelled,
            run: (row) => api.patch(`/office/portal-clients/${row.id}`, { status: 'ACTIVE' }),
          },
        ]}
        caption="Clientes com acesso ao portal"
        rows={rows}
        loading={list.isLoading || list.isPlaceholderData}
        error={list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : undefined}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 'name',
            header: 'Cliente/e-mail',
            render: (r) => (
              <div>
                <div className="font-medium">{r.contactName ?? r.name}</div>
                <Sub>{r.email}</Sub>
              </div>
            ),
          },
          {
            key: 'status',
            header: 'Status',
            width: COLUMN_WIDTH.status,
            render: (r) => <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>,
          },
          {
            key: 'last',
            header: 'Último acesso',
            width: COLUMN_WIDTH.dateTime,
            render: (r) => (r.lastLoginAt ? date(r.lastLoginAt) : '—'),
          },
          {
            key: 'created',
            header: 'Convidado em',
            width: COLUMN_WIDTH.date,
            render: (r) => date(r.createdAt),
          },
        ]}
        actions={(r) => (
          <>
            {(r.status === 'INVITED' || r.inviteCancelled) && (
              <IconButton
                loading={resend.isPending && resend.variables === r.id}
                label="Reenviar convite"
                variant="ghost"
                onClick={() => resend.mutate(r.id)}
                size="icon-sm"
              >
                <Icon name="paper-plane" />
              </IconButton>
            )}
            {r.status !== 'INACTIVE' ? (
              <IconButton
                label="Desativar acesso"
                variant="ghost"
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Desativar acesso ao portal',
                      message: `${r.contactName ?? r.name} perderá o acesso ao Portal do Cliente.`,
                      confirmLabel: 'Desativar',
                      danger: true,
                    })
                  )
                    status.mutate({ id: r.id, status: 'INACTIVE' });
                }}
                size="icon-sm"
              >
                <Icon name="user-times" />
              </IconButton>
            ) : (
              !r.inviteCancelled && (
                // Convite cancelado só volta pelo "Reenviar convite": a API recusa a reativação sem aceite.
                <IconButton
                  loading={status.isPending && status.variables?.id === r.id}
                  label="Reativar acesso"
                  variant="ghost"
                  onClick={() => status.mutate({ id: r.id, status: 'ACTIVE' })}
                  size="icon-sm"
                >
                  <Icon name="user-check" />
                </IconButton>
              )
            )}
          </>
        )}
        empty={
          <EmptyState
            compact
            illustration="portal"
            title="Nenhum cliente com acesso ao portal"
            description="Convide clientes para acompanharem processos, documentos e faturas pelo portal."
          />
        }
      />
      {open && <PortalClientModal onClose={() => setOpen(false)} />}
    </>
  );
}

function PortalClientModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [contact, setContact] = useState<AcOption | null>(null);
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const selection = useRef(0);
  const manual = useRef(false);
  const [looking, setLooking] = useState(false);
  const [lookupError, setLookupError] = useState<unknown>(null);
  const pick = async (c: AcOption | null, preserveManual = false) => {
    const request = ++selection.current;
    setContact(c);
    if (!preserveManual) {
      setEmail('');
      manual.current = false;
    }
    setLookupError(null);
    setLooking(!!c);
    if (!c) return;
    try {
      const full = await api.get<{ emails: { address: string }[] }>(`/contacts/${c.id}`);
      if (request === selection.current && !manual.current) setEmail(full.emails[0]?.address ?? '');
    } catch (error) {
      if (request === selection.current) setLookupError(error);
    } finally {
      if (request === selection.current) setLooking(false);
    }
  };
  const save = useMutation({
    mutationFn: () => api.post('/office/portal-clients', { contactId: contact?.id ?? '', email }),
    onMutate: () => toast.loading('Enviando convite…'),
    onSuccess: (_r, _v, id) => {
      toast.success(`Convite enviado para ${email}.`, { id });
      qc.invalidateQueries({ queryKey: ['office', 'portal-clients'] });
      editor.commit();
      onClose();
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') setErrors(e.fieldErrors);
      toast.error(errorMessage(e), { id });
    },
  });
  const editor = useEditorGuard({ contact, email }, save.isPending);
  const requestClose = () => editor.close(onClose);
  return (
    <Modal
      open
      onClose={requestClose}
      title="Adicionar cliente ao portal"
      footer={
        <ModalActions
          onCancel={requestClose}
          confirmLabel="Enviar convite"
          form="portal-client-form"
          loading={save.isPending}
          disabled={looking || !contact || !email.trim()}
        />
      }
    >
      <form
        id="portal-client-form"
        className="stack-sm"
        onSubmit={(event) => {
          event.preventDefault();
          if (!save.isPending) save.mutate();
        }}
      >
        {lookupError != null && (
          <ErrorCard
            error={lookupError}
            onRetry={() => {
              void pick(contact, true);
            }}
          />
        )}
        <Field label="Cliente" required error={errors.contactId}>
          <Autocomplete
            value={contact}
            onChange={pick}
            load={suggest('client')}
            placeholder="Encontre um cliente"
            invalid={!!errors.contactId}
            aria-label="Cliente"
          />
        </Field>
        <Field label="Email" required htmlFor="pc-email" error={errors.email}>
          <TextInput
            id="pc-email"
            type="email"
            value={email}
            onChange={(e) => {
              manual.current = true;
              setEmail(e.target.value);
            }}
            invalid={!!errors.email}
          />
        </Field>
        <p className="muted">O cliente recebe por e-mail o link para criar a senha.</p>
        <p className="muted">
          No portal, aparecem sem liberação os processos em que ele é o cliente (ou em que é parte, quando
          ninguém está marcado como cliente), as próximas audiências desses processos e as faturas em nome
          dele. Documentos e andamentos manuais, só os compartilhados. Andamentos recebidos do tribunal não
          aparecem.
        </p>
      </form>
    </Modal>
  );
}
