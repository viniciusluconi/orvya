import { BulkTable as Table } from '@/components/BulkTable';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { ColorInput, COLUMN_WIDTH, ModalActions } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Icon,
  Autocomplete,
  Badge,
  Banner,
  Button,
  DateInput,
  EmptyState,
  Field,
  FormRow,
  IconButton,
  Modal,
  MoneyInput,
  SecondarySidebar,
  Segmented,
  Select,
  Sub,
  Switch,
  TextInput,
  useConfirm,
  useToast,
  type AcOption,
  type TabItem,
} from '@orvya/ui';
import {
  ACCOUNT_KIND_LABEL,
  accountSchema,
  categorySchema,
  chargeEnvironmentLabel,
  chargeProviderLabel,
  costCenterSchema,
  formatBRL,
} from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { suggest } from '@/lib/lookups';
import { changedInput, useFormErrors } from '@/lib/forms';
import { cn } from '@orvya/ui/lib/utils';
import {
  useAccounts,
  useCategories,
  useCostCenters,
  type Account,
  type Category,
  type CostCenter,
} from './api';

import { AddButton } from '@/components/AddButton';
import { usePerms } from '@/lib/auth';
import { BillingSettings } from './BillingSettings';

type Section = 'categories' | 'cost-centers' | 'accounts' | 'billing';

export default function SettingsTab() {
  const [sp, setSp] = useSearchParams();
  const perms = usePerms();
  const sections: TabItem<Section>[] = [
    { key: 'accounts', label: 'Contas', icon: <Icon name="money-bill" /> },
    { key: 'categories', label: 'Categorias', icon: <Icon name="tag" /> },
    { key: 'cost-centers', label: 'Centros de custo', icon: <Icon name="sitemap" /> },
    {
      key: 'billing',
      label: 'Faturamento',
      icon: <Icon name="receipt" />,
      hidden: !perms.can('admin.access'),
    },
  ];
  const section = sections.find((item) => !item.hidden && item.key === sp.get('section'))?.key ?? 'accounts';
  return (
    <SecondarySidebar<Section>
      value={section}
      onChange={(v) => setSp(v === 'accounts' ? {} : { section: v }, { replace: true })}
      ariaLabel="Configurações do financeiro"
      items={sections}
    >
      {section === 'categories' && <Categories />}
      {section === 'cost-centers' && <CostCenters />}
      {section === 'accounts' && <Accounts />}
      {section === 'billing' && <BillingSettings readOnly={perms.readOnly} />}
    </SecondarySidebar>
  );
}

const cssColor = (name: string) =>
  typeof window !== 'undefined'
    ? getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    : '';

const READ_ONLY = 'Escritório em modo somente leitura';

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['financial'] });
}

// ------------------------------------------------------------------ Categorias

function Categories() {
  const { readOnly } = usePerms();
  const cats = useCategories();
  const toast = useToast();
  const confirm = useConfirm();
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState<Category | null | undefined>(undefined);
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/financial/categories/${id}`),
    onMutate: () => toast.loading('Excluindo categoria…'),
    onSuccess: (_r, _v, id) => (toast.success('A categoria foi excluída.', { id }), invalidate()),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const rows = (cats.data?.items ?? []).flatMap((c) => [
    { ...c, level: 0 },
    ...(expanded.has(c.id) ? (c.children ?? []).map((k) => ({ ...k, level: 1 })) : []),
  ]);
  return (
    <>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <AddButton
          label="Adicionar categoria"
          disabled={readOnly}
          title={readOnly ? READ_ONLY : undefined}
          onClick={() => setEditing(null)}
        />
      </div>
      <Table
        onBulkComplete={invalidate}
        bulkActions={
          readOnly
            ? []
            : [
                {
                  label: 'Excluir categorias',
                  one: 'Excluir categoria',
                  danger: true,
                  when: (row) => !row.isSystem,
                  confirmation:
                    'Categorias com lançamentos não podem ser excluídas e continuarão selecionadas.',
                  run: (row) => api.del(`/financial/categories/${row.id}`),
                },
              ]
        }
        caption="Categorias"
        rowKey={(c) => c.id}
        rows={rows}
        loading={cats.isLoading || cats.isPlaceholderData}
        error={cats.isError ? <ErrorCard error={cats.error} onRetry={() => cats.refetch()} /> : undefined}
        onRowClick={readOnly ? undefined : (c) => setEditing(c)}
        columns={[
          {
            key: 'name',
            header: 'Categoria',
            render: (c) => {
              const open = expanded.has(c.id);
              return (
                <span className={cn('flex items-center gap-1', c.level && 'pl-12')}>
                  {!c.level &&
                    (c.children?.length ? (
                      <IconButton
                        label={`${open ? 'Recolher' : 'Expandir'} subcategorias de ${c.name}`}
                        aria-expanded={open}
                        size="icon-xs"
                        className="-my-1"
                        onClick={() => toggle(c.id)}
                      >
                        <Icon name="angle-down" />
                      </IconButton>
                    ) : (
                      <span className="size-7 shrink-0" aria-hidden />
                    ))}
                  <span
                    className="inline-block size-2.5 shrink-0 rounded-full"
                    style={{ background: c.color }}
                    aria-hidden
                  />
                  <span className="font-medium">{c.name}</span>
                  {c.isSystem && <Icon name="lock" size="xs" aria-label="Categoria do sistema" />}
                </span>
              );
            },
          },
          {
            key: 'allows',
            header: 'Permite lançamento',
            width: COLUMN_WIDTH.short,
            render: (c) => (c.allowsEntries ? 'Sim' : 'Não'),
          },
          {
            key: 'status',
            header: 'Status',
            width: COLUMN_WIDTH.status,
            render: (c) => (
              <Badge tone={c.status === 'ACTIVE' ? 'success' : 'neutral'}>
                {c.status === 'ACTIVE' ? 'Ativo' : 'Inativo'}
              </Badge>
            ),
          },
        ]}
        actionsVisibility="always"
        actions={(c) => (
          <>
            <IconButton
              label="Editar"
              variant="ghost"
              disabled={readOnly}
              onClick={() => setEditing(c)}
              size="icon-sm"
            >
              <Icon name="edit" />
            </IconButton>
            {!c.isSystem && (
              <IconButton
                label="Excluir"
                variant="ghost"
                disabled={readOnly}
                onClick={async () =>
                  (await confirm({
                    title: `Excluir a categoria "${c.name}"?`,
                    message: 'Categorias com lançamentos não podem ser excluídas; desative-as.',
                    danger: true,
                    confirmLabel: 'Excluir',
                  })) && remove.mutate(c.id)
                }
                size="icon-sm"
              >
                <Icon name="trash-alt" />
              </IconButton>
            )}
          </>
        )}
        empty={<EmptyState compact illustration="settings" title="Nenhuma categoria cadastrada" />}
      />
      {editing !== undefined && (
        <CategoryForm
          category={editing}
          roots={(cats.data?.items ?? []).filter((c) => c.id !== editing?.id)}
          onClose={() => setEditing(undefined)}
        />
      )}
    </>
  );
}

function CategoryForm({
  category,
  roots,
  onClose,
}: {
  category: Category | null;
  roots: Category[];
  onClose: () => void;
}) {
  const toast = useToast();
  const invalidate = useInvalidate();
  const [f, setF] = useState({
    name: category?.name ?? '',
    color: category?.color ?? (cssColor('--color-primary') || roots[0]?.color || ''),
    parentId: category?.parentId ?? '',
    allowsEntries: category?.allowsEntries ?? true,
    status: category?.status ?? 'ACTIVE',
  });
  const [saved] = useState(f);
  const { errors, validate, apiError } = useFormErrors();
  const hasChildren = !!category?.children?.length;
  const save = useMutation({
    mutationFn: (body: unknown) =>
      category
        ? api.put(`/financial/categories/${category.id}`, body)
        : api.post('/financial/categories', body),
    onMutate: () => toast.loading('Salvando categoria…'),
    onSuccess: (_r, _v, id) => {
      toast.success(category ? 'A categoria foi alterada.' : 'A categoria foi adicionada.', { id });
      invalidate();
      editor.commit();
      onClose();
    },
    onError: (e, _v, id) => apiError(e, id),
  });
  const submit = () => {
    const body = validate(categorySchema, { ...f, parentId: f.parentId || null });
    if (body) save.mutate(category ? changedInput(body, f, saved) : body);
  };
  const editor = useEditorGuard(f, save.isPending);
  const requestClose = () => editor.close(onClose);
  return (
    <Modal
      open
      onClose={requestClose}
      title={category ? 'Editar categoria' : 'Adicionar categoria'}
      size="medium"
      footer={
        <ModalActions
          onCancel={requestClose}
          confirmLabel="Salvar"
          onConfirm={submit}
          loading={save.isPending}
        />
      }
    >
      <div className="stack-sm">
        <FormRow
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) 90px',
            gap: 'var(--space-3)',
            alignItems: 'end',
          }}
        >
          <Field label="Nome" required error={errors.name} htmlFor="cat-name">
            <TextInput
              id="cat-name"
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
              invalid={!!errors.name}
            />
          </Field>
          <Field label="Cor" error={errors.color} htmlFor="cat-color">
            <ColorInput
              id="cat-color"
              value={f.color}
              onChange={(e) => setF({ ...f, color: e.target.value })}
            />
          </Field>
        </FormRow>
        <Field
          label="Categoria pai"
          error={errors.parentId}
          htmlFor="cat-parent"
          hint={hasChildren ? 'Categorias com subcategorias não podem ter categoria pai.' : undefined}
        >
          <Select
            id="cat-parent"
            value={f.parentId}
            disabled={hasChildren || category?.isSystem}
            onChange={(e) => setF({ ...f, parentId: e.target.value })}
            placeholder="Nenhuma (categoria principal)"
            options={roots.filter((r) => !r.parentId).map((r) => ({ value: r.id, label: r.name }))}
          />
        </Field>
        <Switch
          checked={f.allowsEntries}
          onChange={(v) => setF({ ...f, allowsEntries: v })}
          label="Permite lançamento"
          disabled={!!category?.defaultFor}
        />
        <Switch
          checked={f.status === 'ACTIVE'}
          onChange={(v) => setF({ ...f, status: v ? 'ACTIVE' : 'INACTIVE' })}
          label="Ativa"
          disabled={!!category?.defaultFor}
        />
        {category?.isSystem && (
          <p className="muted" style={{ margin: 0 }}>
            Categoria do sistema: não pode ser excluída
            {category.defaultFor ? ' nem desativada, por ser padrão' : ''}.
          </p>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Centros de custo

function CostCenters() {
  const { readOnly } = usePerms();
  const centers = useCostCenters();
  const toast = useToast();
  const confirm = useConfirm();
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState<CostCenter | null | undefined>(undefined);
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/financial/cost-centers/${id}`),
    onMutate: () => toast.loading('Excluindo centro de custo…'),
    onSuccess: (_r, _v, id) => (toast.success('O centro de custo foi excluído.', { id }), invalidate()),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const rows = centers.data ?? [];
  return (
    <>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <AddButton
          label="Adicionar centro de custo"
          disabled={readOnly}
          title={readOnly ? READ_ONLY : undefined}
          onClick={() => setEditing(null)}
        />
      </div>
      <Table
        onBulkComplete={invalidate}
        bulkActions={
          readOnly
            ? []
            : [
                {
                  label: 'Excluir centros de custo',
                  one: 'Excluir centro de custo',
                  danger: true,
                  run: (row) => api.del(`/financial/cost-centers/${row.id}`),
                },
              ]
        }
        caption="Centros de custo"
        rowKey={(c) => c.id}
        rows={rows}
        loading={centers.isLoading || centers.isPlaceholderData}
        error={
          centers.isError ? <ErrorCard error={centers.error} onRetry={() => centers.refetch()} /> : undefined
        }
        onRowClick={readOnly ? undefined : (c) => setEditing(c)}
        columns={[
          { key: 'name', header: 'Nome', render: (c) => <span className="font-medium">{c.name}</span> },
          {
            key: 'status',
            header: 'Status',
            width: COLUMN_WIDTH.status,
            render: (c) => (
              <Badge tone={c.status === 'ACTIVE' ? 'success' : 'neutral'}>
                {c.status === 'ACTIVE' ? 'Ativo' : 'Inativo'}
              </Badge>
            ),
          },
        ]}
        actionsVisibility="always"
        actions={(c) => (
          <>
            <IconButton
              label="Editar"
              variant="ghost"
              disabled={readOnly}
              onClick={() => setEditing(c)}
              size="icon-sm"
            >
              <Icon name="edit" />
            </IconButton>
            <IconButton
              label="Excluir"
              variant="ghost"
              disabled={readOnly}
              onClick={async () =>
                (await confirm({
                  title: `Excluir o centro de custo "${c.name}"?`,
                  message: 'Centros de custo com lançamentos não podem ser excluídos; desative-os.',
                  danger: true,
                  confirmLabel: 'Excluir',
                })) && remove.mutate(c.id)
              }
              size="icon-sm"
            >
              <Icon name="trash-alt" />
            </IconButton>
          </>
        )}
        empty={<EmptyState compact illustration="settings" title="Nenhum centro de custo cadastrado" />}
      />
      {editing !== undefined && <CostCenterForm center={editing} onClose={() => setEditing(undefined)} />}
    </>
  );
}

function CostCenterForm({ center, onClose }: { center: CostCenter | null; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidate();
  const [name, setName] = useState(center?.name ?? '');
  const [active, setActive] = useState(center ? center.status === 'ACTIVE' : true);
  const { errors, validate, apiError } = useFormErrors();
  const save = useMutation({
    mutationFn: (body: unknown) =>
      center
        ? api.put(`/financial/cost-centers/${center.id}`, body)
        : api.post('/financial/cost-centers', body),
    onMutate: () => toast.loading('Salvando centro de custo…'),
    onSuccess: (_r, _v, id) => {
      toast.success(center ? 'O centro de custo foi alterado.' : 'O centro de custo foi adicionado.', { id });
      invalidate();
      editor.commit();
      onClose();
    },
    onError: (e, _v, id) => apiError(e, id),
  });
  const now = { name, status: active ? 'ACTIVE' : 'INACTIVE' };
  const [saved] = useState(now);
  const submit = () => {
    const body = validate(costCenterSchema, now);
    if (body) save.mutate(center ? changedInput(body, now, saved) : body);
  };
  const editor = useEditorGuard({ name, active }, save.isPending);
  const requestClose = () => editor.close(onClose);
  return (
    <Modal
      open
      onClose={requestClose}
      title={center ? 'Editar centro de custo' : 'Adicionar centro de custo'}
      size="narrow"
      footer={
        <ModalActions
          onCancel={requestClose}
          confirmLabel="Salvar"
          onConfirm={submit}
          loading={save.isPending}
        />
      }
    >
      <div className="stack-sm">
        <Field label="Nome" required error={errors.name} htmlFor="cc-name">
          <TextInput
            id="cc-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            invalid={!!errors.name}
          />
        </Field>
        <Switch checked={active} onChange={setActive} label="Ativo" />
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Contas

function Accounts() {
  const { readOnly } = usePerms();
  const accounts = useAccounts();
  const toast = useToast();
  const confirm = useConfirm();
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState<Account | null | undefined>(undefined);
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/financial/accounts/${id}`),
    onMutate: () => toast.loading('Excluindo conta…'),
    onSuccess: (_r, _v, id) => (toast.success('A conta foi excluída.', { id }), invalidate()),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <AddButton
          label="Adicionar conta"
          disabled={readOnly}
          title={readOnly ? READ_ONLY : undefined}
          onClick={() => setEditing(null)}
        />
      </div>
      <Table
        onBulkComplete={invalidate}
        bulkActions={
          readOnly
            ? []
            : [
                {
                  label: 'Excluir contas',
                  one: 'Excluir conta',
                  danger: true,
                  when: (row) => !row.isDefault,
                  confirmation: `Contas com lançamentos não podem ser excluídas e continuarão selecionadas.${
                    (accounts.data ?? []).some((a) => a.chargeEnabled && !a.isDefault)
                      ? ' Nas credenciadas, as cobranças em aberto continuam válidas no provedor, mas saem do Orvya, e os pagamentos deixam de ser acompanhados.'
                      : ''
                  }`,
                  run: (row) => api.del(`/financial/accounts/${row.id}`),
                },
              ]
        }
        caption="Contas"
        rowKey={(a) => a.id}
        rows={accounts.data ?? []}
        loading={accounts.isLoading || accounts.isPlaceholderData}
        error={
          accounts.isError ? (
            <ErrorCard error={accounts.error} onRetry={() => accounts.refetch()} />
          ) : undefined
        }
        onRowClick={readOnly ? undefined : (a) => setEditing(a)}
        columns={[
          {
            key: 'name',
            header: 'Conta',
            render: (a) => (
              <>
                <span className="row" style={{ gap: 'var(--space-2)' }}>
                  <span className="font-medium">{a.name}</span>
                  <Badge tone={a.isActive ? 'success' : 'neutral'}>{a.isActive ? 'Ativa' : 'Inativa'}</Badge>
                  {a.isDefault && <Badge tone="primary">Padrão</Badge>}
                </span>
                <Sub>
                  {a.kind === 'CHECKING'
                    ? [a.bankCode, a.agency && `Ag. ${a.agency}`, a.accountNumber && `C/C ${a.accountNumber}`]
                        .filter(Boolean)
                        .join(' · ') || ACCOUNT_KIND_LABEL.CHECKING
                    : ACCOUNT_KIND_LABEL.OTHER}
                </Sub>
              </>
            ),
          },
          {
            key: 'config',
            width: COLUMN_WIDTH.code,
            header: 'Cobranças',
            render: (a) =>
              a.chargeEnabled ? (
                <Link
                  to={`/app/financial/accounts/${a.id}/charge-provider`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <Badge tone="success">
                    Credenciada · {chargeProviderLabel(a.chargeProvider)}
                    {a.chargeEnvironment === 'SANDBOX'
                      ? ` (${chargeEnvironmentLabel(a.chargeProvider, 'SANDBOX').toLowerCase()})`
                      : ''}
                  </Badge>
                </Link>
              ) : (
                <Link
                  to={`/app/financial/accounts/${a.id}/charge-provider`}
                  onClick={(e) => e.stopPropagation()}
                  aria-label={
                    a.chargeStatus === 'WEBHOOK_PENDING'
                      ? `Concluir credenciamento da conta ${a.name}`
                      : `Credenciar a conta ${a.name}`
                  }
                >
                  {a.chargeStatus === 'WEBHOOK_PENDING' ? 'Concluir credenciamento' : 'Credenciar'}
                </Link>
              ),
          },
          {
            key: 'balance',
            header: 'Saldo',
            width: 184,
            align: 'right',
            render: (a) => (
              <>
                <span className={cn('whitespace-nowrap', Number(a.balance) < 0 && 'money-out')}>
                  {formatBRL(a.balance)}
                </span>
                <Sub>previsto {formatBRL(a.forecastBalance)}</Sub>
              </>
            ),
          },
        ]}
        actionsVisibility="always"
        actions={(a) => (
          <>
            <IconButton
              label="Editar"
              variant="ghost"
              disabled={readOnly}
              onClick={() => setEditing(a)}
              size="icon-sm"
            >
              <Icon name="edit" />
            </IconButton>
            {!a.isDefault && (
              <IconButton
                label="Excluir"
                variant="ghost"
                disabled={readOnly}
                onClick={async () =>
                  (await confirm({
                    title: `Excluir a conta "${a.name}"?`,
                    message: a.chargeEnabled
                      ? 'As cobranças em aberto desta conta continuam válidas no provedor, mas saem da tela Cobranças, e o Orvya deixa de acompanhar os pagamentos. Cancele antes as que não devem mais ser pagas. Contas com lançamentos não podem ser excluídas; desative-as.'
                      : 'Contas com lançamentos não podem ser excluídas; desative-as.',
                    danger: true,
                    confirmLabel: 'Excluir',
                  })) && remove.mutate(a.id)
                }
                size="icon-sm"
              >
                <Icon name="trash-alt" />
              </IconButton>
            )}
          </>
        )}
        empty={<EmptyState compact illustration="bank" title="Nenhuma conta cadastrada" />}
      />
      {editing !== undefined && <AccountForm account={editing} onClose={() => setEditing(undefined)} />}
    </>
  );
}

function AccountForm({ account, onClose }: { account: Account | null; onClose: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const [f, setF] = useState({
    kind: account?.kind ?? ('CHECKING' as 'CHECKING' | 'OTHER'),
    name: account?.name ?? '',
    startDate: account?.startDate?.slice(0, 10) ?? (null as string | null),
    openingBalance: account?.openingBalance ?? (null as string | null),
    bankCode: account?.bankCode ?? '',
    agency: account?.agency ?? '',
    accountNumber: account?.accountNumber ?? '',
    isDefault: account?.isDefault ?? false,
    isActive: account?.isActive ?? true,
  });
  const [manager, setManager] = useState<AcOption | null>(
    account?.manager ? { id: account.manager.id, label: account.manager.name } : null,
  );
  const { errors, validate, apiError } = useFormErrors();
  const save = useMutation({
    mutationFn: ({ body }: { body: unknown; credential: boolean }) =>
      account
        ? api.put<Account>(`/financial/accounts/${account.id}`, body)
        : api.post<Account>('/financial/accounts', body),
    onMutate: () => toast.loading('Salvando conta…'),
    onSuccess: (saved, { credential }, id) => {
      toast.success(account ? 'A conta foi alterada.' : 'A conta foi adicionada.', { id });
      invalidate();
      editor.commit();
      onClose();
      if (credential) navigate(`/app/financial/accounts/${saved.id}/charge-provider`);
    },
    onError: (e, _v, id) => apiError(e, id),
  });
  const now = { ...f, openingBalance: f.openingBalance ?? '0', managerContactId: manager?.id ?? null };
  const [saved] = useState(now);
  const submit = (credential: boolean) => {
    const body = validate(accountSchema, now);
    if (body) save.mutate({ body: account ? changedInput(body, now, saved) : body, credential });
  };
  const editor = useEditorGuard({ f, manager }, save.isPending);
  const requestClose = () => editor.close(onClose);
  return (
    <Modal
      open
      onClose={requestClose}
      title={account ? 'Editar conta' : 'Adicionar conta'}
      footer={
        <>
          <Button variant="cancel" onClick={requestClose}>
            Cancelar
          </Button>
          {!account?.chargeEnabled && (
            <Button
              variant="outline"
              loading={save.isPending && save.variables?.credential === true}
              onClick={() => submit(true)}
            >
              Salvar e credenciar
            </Button>
          )}
          <Button
            variant="default"
            loading={save.isPending && save.variables?.credential === false}
            onClick={() => submit(false)}
          >
            Salvar
          </Button>
        </>
      }
    >
      <div className="stack-sm">
        <Segmented
          value={f.kind}
          onChange={(v) => setF({ ...f, kind: v })}
          ariaLabel="Tipo de conta"
          options={[
            { value: 'CHECKING', label: 'Conta corrente' },
            { value: 'OTHER', label: 'Outros' },
          ]}
        />
        <Field label="Nome" required error={errors.name} htmlFor="acc-name">
          <TextInput
            id="acc-name"
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            placeholder="Ex.: Banco do Brasil — Conta corrente"
            invalid={!!errors.name}
          />
        </Field>
        <FormRow>
          <Field
            label="Início"
            error={errors.startDate}
            hint="O saldo inicial entra no fluxo de caixa neste mês. Em branco, vale para todos os anos."
          >
            <DateInput
              value={f.startDate}
              onChange={(v) => setF({ ...f, startDate: v })}
              aria-label="Início"
            />
          </Field>
          <Field
            label="Saldo inicial"
            error={errors.openingBalance}
            htmlFor="acc-ob"
            hint="Para saldo negativo, digite “-” antes do valor."
          >
            <MoneyInput
              id="acc-ob"
              allowNegative
              value={f.openingBalance}
              onChange={(v) => setF({ ...f, openingBalance: v })}
            />
          </Field>
        </FormRow>
        {f.kind === 'CHECKING' && (
          <>
            <FormRow cols={3}>
              <Field label="Banco" htmlFor="acc-bank" error={errors.bankCode}>
                <TextInput
                  id="acc-bank"
                  value={f.bankCode}
                  onChange={(e) => setF({ ...f, bankCode: e.target.value })}
                  placeholder="Ex.: 001 - Banco do Brasil"
                />
              </Field>
              <Field label="Agência" htmlFor="acc-ag" error={errors.agency}>
                <TextInput
                  id="acc-ag"
                  value={f.agency}
                  onChange={(e) => setF({ ...f, agency: e.target.value })}
                />
              </Field>
              <Field label="Conta" htmlFor="acc-num" error={errors.accountNumber}>
                <TextInput
                  id="acc-num"
                  value={f.accountNumber}
                  onChange={(e) => setF({ ...f, accountNumber: e.target.value })}
                />
              </Field>
            </FormRow>
            <Field label="Gerente" htmlFor="acc-mgr" error={errors.managerContactId}>
              <Autocomplete
                id="acc-mgr"
                value={manager}
                onChange={setManager}
                load={suggest('contact')}
                placeholder="Contato do gerente da conta"
              />
            </Field>
          </>
        )}
        <Switch
          checked={f.isDefault}
          onChange={(v) => setF({ ...f, isDefault: v, isActive: v ? true : f.isActive })}
          label="Conta padrão"
          disabled={account?.isDefault}
        />
        <Switch
          checked={f.isActive}
          onChange={(v) => setF({ ...f, isActive: v })}
          label="Ativa"
          disabled={f.isDefault}
        />
        {account?.chargeEnabled && !f.isActive && (
          <Banner tone="warning">
            Com a conta inativa, as cobranças dela saem da tela Cobranças e não é possível emitir novas. As já
            emitidas continuam válidas, e os pagamentos continuam sendo registrados.
          </Banner>
        )}
        {account?.chargeEnabled && (
          <p className="muted" style={{ margin: 0 }}>
            Credenciada para cobranças.{' '}
            <Link to={`/app/financial/accounts/${account.id}/charge-provider`}>Ver credenciamento</Link>
          </p>
        )}
      </div>
    </Modal>
  );
}
