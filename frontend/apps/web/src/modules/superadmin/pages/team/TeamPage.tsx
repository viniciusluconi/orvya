import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Checkbox,
  Disclosure,
  EmptyState,
  Field,
  FormModal,
  RadioGroup,
  Select,
  Table,
  TextInput,
  useConfirm,
  useToast,
  type Column,
  type ToastId,
  COLUMN_WIDTH,
} from '@orvya/ui';
import {
  PLATFORM_ACCESS_PRESETS,
  PLATFORM_AREAS,
  PLATFORM_AREA_LABEL,
  PLATFORM_ROLE_LABEL,
  type PlatformArea,
} from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useMe, useRefreshMe } from '@/lib/auth';
import { AddButton } from '@/components/AddButton';
import { ErrorCard, useSaPerms } from '../../ui';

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
  libredesk?: LibredeskInfo;
  /** A CLI do servidor (docs/modulos/cli.md): nem o acesso total a traz. */
  cliAccess?: boolean;
}

/** Situação do membro no atende.orvya.net (Libredesk), sincronizada pelo backend (LibredeskSyncService). */
interface LibredeskInfo {
  access: boolean;
  role: string | null;
  status: 'OFF' | 'PENDING' | 'ACTIVE' | 'DISABLED' | 'ERROR';
  agentId: number | null;
  error: string | null;
  syncedAt: string | null;
}

interface LibredeskOptions {
  configured: boolean;
  roles: string[];
  defaultRole: string;
  error: string | null;
}

const NO_LIBREDESK: LibredeskOptions = { configured: false, roles: [], defaultRole: 'Agent', error: null };

const lastAdminMsg = (e: unknown) =>
  e instanceof ApiError && e.code === 'LAST_SUPER_ADMIN'
    ? 'Não é possível remover o último Super Admin.'
    : errorMessage(e);

/** Equipe Superadmin, aba de Configurações: quem entra no painel, com qual papel e em quais áreas. */
export default function TeamPanel() {
  const perms = useSaPerms();
  const me = useMe();
  const refresh = useRefreshMe();
  const toast = useToast();
  const qc = useQueryClient();
  const [add, setAdd] = useState(false);
  const [edit, setEdit] = useState<AdminRow | null>(null);
  const [libredeskOf, setLibredeskOf] = useState<AdminRow | null>(null);
  const [cliOf, setCliOf] = useState<AdminRow | null>(null);
  const q = useQuery({
    queryKey: ['sa', 'admins'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<AdminRow[]>('/superadmin/admins', undefined, { signal }),
  });
  const ld = useQuery({
    queryKey: ['sa', 'libredesk'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<LibredeskOptions>('/superadmin/libredesk', undefined, { signal }),
  });
  const libredesk = ld.data ?? NO_LIBREDESK;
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
  const rows = q.data ?? [];
  const columns: Column<AdminRow>[] = [
    {
      key: 'member',
      header: 'Membro',
      render: (a) => (
        <span className="flex items-center gap-3 lg:min-w-60">
          <Avatar name={a.name} decorative />
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-1">
              <span className="font-medium">{a.name}</span>
              {a.id === me.user.id && <Badge tone="info">Você</Badge>}
              {a.isPrimary && <Badge tone="neutral">Padrão · protegido</Badge>}
              {!a.isActive && <Badge tone="danger">Inativo</Badge>}
            </span>
            <span className="block truncate text-xs text-muted-foreground">{a.email}</span>
          </span>
        </span>
      ),
    },
    {
      key: 'access',
      header: 'Acesso',
      render: (a) => {
        const full = a.isPrimary || PLATFORM_AREAS.every((area) => a.platformAreas.includes(area));
        return (
          <span className="block">
            <span className="block text-sm">
              {PLATFORM_ROLE_LABEL[a.platformRole]}
              {full ? ' · acesso total' : ''}
              {a.cliAccess ? ' + CLI' : ''}
            </span>
            <span className="mt-1 flex flex-wrap gap-1">
              {PLATFORM_AREAS.map((area) => {
                const on = a.isPrimary || a.platformAreas.includes(area);
                return (
                  <Badge
                    key={area}
                    tone={on ? 'info' : 'neutral'}
                    className={on ? undefined : 'line-through'}
                  >
                    {on ? (
                      PLATFORM_AREA_LABEL[area]
                    ) : (
                      <>
                        <span className="sr-only">Sem acesso: </span>
                        {PLATFORM_AREA_LABEL[area]}
                      </>
                    )}
                  </Badge>
                );
              })}
            </span>
          </span>
        );
      },
    },
    ...(libredesk.configured
      ? [
          {
            key: 'libredesk',
            header: 'Libredesk',
            render: (a: AdminRow) => <LibredeskBadge info={a.libredesk} />,
          } satisfies Column<AdminRow>,
        ]
      : []),
    {
      key: 'last',
      header: 'Último acesso',
      width: COLUMN_WIDTH.dateTime,
      render: (a) => (
        <span className="whitespace-nowrap">{a.lastLoginAt ? dateTime(a.lastLoginAt) : 'Nunca'}</span>
      ),
    },
    {
      key: 'granted',
      header: 'Concedido',
      width: COLUMN_WIDTH.dateTime,
      hideBelow: 'lg',
      render: (a) =>
        a.grantedAt ? (
          <span className="whitespace-nowrap">
            {dateTime(a.grantedAt)}
            <span className="block text-xs text-muted-foreground">
              {a.grantedBy?.name ? `por ${a.grantedBy.name}` : ''}
            </span>
          </span>
        ) : (
          '—'
        ),
    },
  ];
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-sm text-muted-foreground">Quem entra neste painel e o que pode fazer.</p>
        {perms.canManageAdmins && <AddButton label="Adicionar membro" onClick={() => setAdd(true)} />}
      </div>
      {libredesk.configured && libredesk.error && (
        <div className="mb-4">
          <Banner tone="warning">
            Os acessos e as senhas da equipe não estão chegando ao Libredesk. Quem perdeu o acesso de Super
            Admin pode continuar ativo no atendimento: desative o agente lá. Motivo: {libredesk.error}
          </Banner>
        </div>
      )}
      <Table
        caption="Equipe Superadmin"
        columns={columns}
        rows={rows}
        rowKey={(a) => a.id}
        loading={q.isLoading}
        error={q.isError && !q.data ? <ErrorCard error={q.error} onRetry={q.refetch} /> : undefined}
        actionsVisibility="always"
        actions={(a) =>
          perms.canManageAdmins && (!a.isPrimary || a.platformRole === 'SUPER_ADMIN') ? (
            <span className="flex flex-wrap justify-end gap-2">
              {a.platformRole === 'SUPER_ADMIN' && (
                <Button size="sm" variant="outline" onClick={() => setCliOf(a)}>
                  CLI
                </Button>
              )}
              {libredesk.configured && a.platformRole === 'SUPER_ADMIN' && (
                <Button size="sm" variant="outline" onClick={() => setLibredeskOf(a)}>
                  Libredesk
                </Button>
              )}
              {!a.isPrimary && (
                <Button size="sm" variant="outline" onClick={() => setEdit(a)}>
                  Permissões
                </Button>
              )}
            </span>
          ) : null
        }
        empty={<EmptyState compact illustration="team" title="Nenhum membro além do administrador padrão" />}
      />
      {add && (
        <AddAdminModal
          libredesk={libredesk}
          onClose={() => setAdd(false)}
          onDone={(toastId) => {
            setAdd(false);
            after('Acesso de plataforma concedido.', toastId);
          }}
        />
      )}
      {edit && (
        <EditRoleModal
          a={edit}
          self={edit.id === me.user.id}
          removing={del.isPending}
          onRemove={() => del.mutate(edit)}
          onClose={() => setEdit(null)}
          onDone={(toastId) => {
            const id = edit.id;
            setEdit(null);
            after('Acesso atualizado.', toastId, id);
          }}
        />
      )}
      {cliOf && (
        <CliModal
          a={cliOf}
          onClose={() => setCliOf(null)}
          onDone={(toastId, access) => {
            const id = cliOf.id;
            setCliOf(null);
            after(access ? 'CLI ligada.' : 'CLI desligada.', toastId, id);
          }}
        />
      )}
      {libredeskOf && (
        <LibredeskModal
          a={libredeskOf}
          options={libredesk}
          onClose={() => setLibredeskOf(null)}
          onDone={(toastId) => {
            setLibredeskOf(null);
            after('Acesso ao Libredesk salvo. A sincronização roda em instantes.', toastId);
          }}
        />
      )}
    </>
  );
}

/** Quem usa a CLI do servidor (docs/modulos/cli.md): ligada por pessoa, também para o administrador padrão e para si. */
function CliModal({
  a,
  onClose,
  onDone,
}: {
  a: AdminRow;
  onClose: () => void;
  onDone: (toastId: ToastId, access: boolean) => void;
}) {
  const toast = useToast();
  const [access, setAccess] = useState(a.cliAccess ?? false);
  const operations = a.isPrimary || a.platformAreas.includes('OPERATIONS');
  const m = useMutation({
    mutationFn: () => api.put(`/superadmin/admins/${a.id}/cli`, { access }),
    onMutate: () => toast.loading('Salvando acesso à CLI…'),
    onSuccess: (_r, _v, id) => onDone(id, access),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <FormModal
      open
      size="narrow"
      onClose={onClose}
      title={`CLI · ${a.name}`}
      confirmLabel="Salvar"
      loading={m.isPending}
      disabled={access === (a.cliAccess ?? false)}
      onConfirm={() => m.mutate()}
    >
      <Checkbox
        label="Acesso à CLI"
        checked={access}
        disabled={!operations && !access}
        onCheckedChange={(checked) => setAccess(checked === true)}
      />
      <p className="m-0 text-sm text-muted-foreground">
        O terminal do servidor como root, que ainda pede a senha dele. Só para quem administra o servidor.
        {!operations &&
          ` ${a.name} também precisa da área ${PLATFORM_AREA_LABEL.OPERATIONS}, em Permissões, para abrir a CLI.`}
      </p>
    </FormModal>
  );
}

const LIBREDESK_STATUS: Record<
  LibredeskInfo['status'],
  { tone: 'success' | 'caution' | 'danger' | 'neutral'; label: string }
> = {
  ACTIVE: { tone: 'success', label: 'Ativo' },
  PENDING: { tone: 'caution', label: 'Sincronizando' },
  ERROR: { tone: 'danger', label: 'Erro' },
  DISABLED: { tone: 'neutral', label: 'Desativado' },
  OFF: { tone: 'neutral', label: 'Sem acesso' },
};

function LibredeskBadge({ info }: { info?: LibredeskInfo }) {
  if (!info || (info.status === 'OFF' && !info.access))
    return <span className="text-sm text-muted-foreground">Sem acesso</span>;
  const s = LIBREDESK_STATUS[info.status];
  return (
    <span className="block">
      <Badge tone={s.tone} title={info.error ?? undefined}>
        {s.label}
      </Badge>
      {info.access && info.role && <span className="block text-xs text-muted-foreground">{info.role}</span>}
    </span>
  );
}

/** Opções de função do Libredesk, sem perder a atual se ela tiver sumido de lá. */
function roleOptions(options: LibredeskOptions, current: string) {
  const names = options.roles.includes(current) || !current ? options.roles : [current, ...options.roles];
  return (names.length ? names : [current || options.defaultRole]).map((r) => ({ value: r, label: r }));
}

function LibredeskFields({
  options,
  access,
  role,
  onAccess,
  onRole,
}: {
  options: LibredeskOptions;
  access: boolean;
  role: string;
  onAccess: (on: boolean) => void;
  onRole: (role: string) => void;
}) {
  return (
    <fieldset className="stack-sm m-0 border-0 p-0">
      <legend>Libredesk (atende.orvya.net)</legend>
      <Checkbox
        label="Acesso ao Libredesk"
        checked={access}
        onCheckedChange={(checked) => onAccess(checked === true)}
      />
      <Field
        label="Função Libredesk"
        htmlFor="ld-role"
        hint={
          options.error
            ? `Não foi possível consultar as funções do Libredesk: ${options.error}`
            : 'A pessoa vira agente do Libredesk com o mesmo nome e e-mail. Sem acesso, o agente é desativado e o histórico das conversas fica.'
        }
      >
        <Select
          id="ld-role"
          value={role}
          disabled={!access}
          options={roleOptions(options, role)}
          onChange={(e) => onRole(e.target.value)}
        />
      </Field>
    </fieldset>
  );
}

function LibredeskModal({
  a,
  options,
  onClose,
  onDone,
}: {
  a: AdminRow;
  options: LibredeskOptions;
  onClose: () => void;
  onDone: (toastId: ToastId) => void;
}) {
  const toast = useToast();
  const initialRole = a.libredesk?.role ?? options.defaultRole;
  const [access, setAccess] = useState(a.libredesk?.access ?? false);
  const [role, setRole] = useState(initialRole);
  const unchanged = access === (a.libredesk?.access ?? false) && (!access || role === initialRole);
  const m = useMutation({
    mutationFn: () => api.put(`/superadmin/admins/${a.id}/libredesk`, { access, role: access ? role : null }),
    onMutate: () => toast.loading('Salvando acesso ao Libredesk…'),
    onSuccess: (_r, _v, id) => onDone(id),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <FormModal
      open
      size="narrow"
      onClose={onClose}
      title={`Libredesk · ${a.name}`}
      confirmLabel="Salvar"
      loading={m.isPending}
      disabled={unchanged}
      onConfirm={() => m.mutate()}
    >
      <LibredeskFields options={options} access={access} role={role} onAccess={setAccess} onRole={setRole} />
      {a.libredesk?.error && (
        <p className="m-0 text-sm text-destructive">Última sincronização falhou: {a.libredesk.error}</p>
      )}
    </FormModal>
  );
}

function AddAdminModal({
  libredesk,
  onClose,
  onDone,
}: {
  libredesk: LibredeskOptions;
  onClose: () => void;
  onDone: (toastId: ToastId) => void;
}) {
  const toast = useToast();
  const [ldAccess, setLdAccess] = useState(false);
  const [ldRole, setLdRole] = useState(libredesk.defaultRole);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<'SUPER_ADMIN' | 'SUPPORT'>('SUPPORT');
  const [platformAreas, setPlatformAreas] = useState<PlatformArea[]>(['CLIENTS']);
  const [found, setFound] = useState<{ id: string; name: string; platformRole: string } | null | 'none'>(
    null,
  );
  const currentEmail = useRef(email);
  currentEmail.current = email;
  const lookup = async () => {
    const requested = email.trim().toLowerCase();
    if (!requested) return;
    try {
      const r = await api.get<{ user: { id: string; name: string; platformRole: string } | null }>(
        '/superadmin/admins/lookup',
        { email: email.trim().toLowerCase() },
      );
      if (currentEmail.current.trim().toLowerCase() === requested) setFound(r.user ?? 'none');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const m = useMutation({
    mutationFn: () =>
      api.post('/superadmin/admins', {
        email: email.trim().toLowerCase(),
        name: found === 'none' ? name : null,
        role,
        platformAreas,
        ...(libredesk.configured && role === 'SUPER_ADMIN' && ldAccess
          ? { libredeskAccess: true, libredeskRole: ldRole }
          : {}),
      }),
    onMutate: () => toast.loading('Concedendo acesso de plataforma…'),
    onSuccess: (_r, _v, id) => onDone(id),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const needName = found === 'none';
  return (
    <FormModal
      open
      size="narrow"
      onClose={onClose}
      title="Adicionar à equipe"
      confirmLabel="Adicionar acesso"
      loading={m.isPending}
      onConfirm={() => m.mutate()}
      disabled={
        !email || found === null || (needName && name.trim().length < 2) || platformAreas.length === 0
      }
    >
      <Field label="E-mail" required htmlFor="ad-email">
        <div className="row flex-nowrap">
          <TextInput
            id="ad-email"
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setFound(null);
            }}
            onBlur={lookup}
          />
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
        <Field
          label="Nome"
          required
          htmlFor="ad-name"
          hint="Usuário novo: receberá convite para definir a senha (link válido por 7 dias)."
        >
          <TextInput id="ad-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      )}
      <AccessPresets
        role={role}
        areas={platformAreas}
        onChange={(role, areas) => {
          setRole(role);
          setPlatformAreas(areas);
        }}
      />
      <Disclosure keepMounted title="Personalizar capacidades">
        <Field label="Tipo de acesso" required>
          <RadioGroup
            value={role}
            onChange={setRole}
            options={[
              { value: 'SUPER_ADMIN', label: 'Super Admin' },
              { value: 'SUPPORT', label: 'Suporte (somente leitura)' },
            ]}
          />
        </Field>
        <AreaFields value={platformAreas} onChange={setPlatformAreas} />
      </Disclosure>
      {libredesk.configured && role === 'SUPER_ADMIN' && (
        <LibredeskFields
          options={libredesk}
          access={ldAccess}
          role={ldRole}
          onAccess={setLdAccess}
          onRole={setLdRole}
        />
      )}
    </FormModal>
  );
}

function EditRoleModal({
  a,
  self,
  removing,
  onRemove,
  onClose,
  onDone,
}: {
  a: AdminRow;
  self: boolean;
  removing: boolean;
  onRemove: () => void;
  onClose: () => void;
  onDone: (toastId: ToastId) => void;
}) {
  const confirm = useConfirm();
  const toast = useToast();
  const [role, setRole] = useState(a.platformRole);
  const [platformAreas, setPlatformAreas] = useState(a.platformAreas);
  const unchanged =
    role === a.platformRole &&
    platformAreas.length === a.platformAreas.length &&
    platformAreas.every((area) => a.platformAreas.includes(area));
  const m = useMutation({
    mutationFn: () => api.patch(`/superadmin/admins/${a.id}`, { role, platformAreas }),
    onMutate: () => toast.loading('Salvando acesso…'),
    onSuccess: (_r, _v, id) => onDone(id),
    onError: (e, _v, id) => toast.error(lastAdminMsg(e), { id }),
  });
  return (
    <FormModal
      open
      size="narrow"
      onClose={onClose}
      title={`Permissões · ${a.name}`}
      confirmLabel="Salvar permissões"
      loading={m.isPending}
      disabled={unchanged || platformAreas.length === 0}
      onConfirm={async () => {
        const losesFull = self && !PLATFORM_AREAS.every((area) => platformAreas.includes(area));
        if (
          self &&
          (role !== 'SUPER_ADMIN' || losesFull) &&
          !(await confirm({
            title: 'Reduzir o seu próprio acesso?',
            message:
              'Você deixará de gerenciar a equipe e algumas áreas do painel. Só outra pessoa com acesso total poderá devolver o acesso.',
            confirmLabel: 'Reduzir meu acesso',
            danger: true,
          }))
        )
          return;
        m.mutate();
      }}
    >
      <AccessPresets
        role={role}
        areas={platformAreas}
        onChange={(role, areas) => {
          setRole(role);
          setPlatformAreas(areas);
        }}
      />
      <Disclosure keepMounted title="Personalizar capacidades">
        <RadioGroup
          vertical
          value={role}
          onChange={setRole}
          options={[
            { value: 'SUPER_ADMIN', label: 'Super Admin' },
            { value: 'SUPPORT', label: 'Suporte (somente leitura)' },
          ]}
        />
        <AreaFields value={platformAreas} onChange={setPlatformAreas} />
      </Disclosure>
      <section
        aria-label="Zona de perigo"
        className="mt-6 rounded-md border border-destructive/30 bg-destructive/5 p-4"
      >
        <h3 className="m-0 text-sm text-destructive">Revogar acesso ao painel</h3>
        <p className="mt-1 mb-3 text-sm text-muted-foreground">
          {self
            ? 'Você não pode remover o próprio acesso; peça a outra pessoa com acesso total.'
            : `${a.name} continua com acesso aos escritórios dos quais participa. As sessões abertas no painel são encerradas.`}
        </p>
        <Button
          size="sm"
          variant="destructive"
          disabled={self || removing}
          loading={removing}
          onClick={async () => {
            if (
              await confirm({
                title: `Revogar o acesso de ${a.name}?`,
                message: 'A pessoa deixa de entrar no painel imediatamente.',
                confirmLabel: 'Revogar acesso',
                danger: true,
              })
            )
              onRemove();
          }}
        >
          Revogar acesso
        </Button>
      </section>
    </FormModal>
  );
}

function AreaFields({
  value,
  onChange,
}: {
  value: PlatformArea[];
  onChange: (areas: PlatformArea[]) => void;
}) {
  return (
    <fieldset className="stack-sm m-0 border-0 p-0">
      <legend>Áreas de acesso</legend>
      <p className="muted m-0">Selecione ao menos uma; as quatro dão acesso total ao painel.</p>
      {PLATFORM_AREAS.map((area) => (
        <Checkbox
          key={area}
          label={PLATFORM_AREA_LABEL[area]}
          checked={value.includes(area)}
          onCheckedChange={(checked) =>
            onChange(
              PLATFORM_AREAS.filter((item) => (item === area ? checked === true : value.includes(item))),
            )
          }
        />
      ))}
    </fieldset>
  );
}

function AccessPresets({
  role,
  areas,
  onChange,
}: {
  role: string;
  areas: PlatformArea[];
  onChange: (role: 'SUPER_ADMIN' | 'SUPPORT', areas: PlatformArea[]) => void;
}) {
  const selected =
    Object.entries(PLATFORM_ACCESS_PRESETS).find(
      ([, p]) =>
        p.role === role && p.areas.length === areas.length && p.areas.every((area) => areas.includes(area)),
    )?.[0] ?? '';
  return (
    <Field
      label="Perfil de acesso"
      hint={
        selected
          ? PLATFORM_ACCESS_PRESETS[selected as keyof typeof PLATFORM_ACCESS_PRESETS].description
          : 'Acesso personalizado; revise as capacidades em detalhes.'
      }
    >
      <Select
        aria-label="Perfil de acesso"
        value={selected}
        placeholder="Personalizado"
        options={Object.entries(PLATFORM_ACCESS_PRESETS).map(([value, preset]) => ({
          value,
          label: preset.label,
        }))}
        onChange={(e) => {
          const p = PLATFORM_ACCESS_PRESETS[e.target.value as keyof typeof PLATFORM_ACCESS_PRESETS];
          if (p) onChange(p.role, [...p.areas]);
        }}
      />
    </Field>
  );
}
