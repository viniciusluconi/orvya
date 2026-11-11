import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { Icon, ProgressBar, useDraftGuard, Button, Modal, ExpandableSearch, useToast, type Column, type ToastId, type ToastResult } from '@orvya/ui';
import { DataTable, TablePagination, type DataColumn } from './kit';
import { officePath, type OfficeTab } from './paths';
import { hasPlatformArea, hasPlatformPermission } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';

// Utilitários compartilhados pelas telas do Super Admin (doc 05 §0.3 e §4.0).

export interface AdminPage<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
  [k: string]: unknown;
}

/** Permissões de plataforma do usuário logado (SUPPORT = somente leitura). */
export function useSaPerms() {
  const me = useMe();
  const r = me.user.platformRole;
  return {
    role: r,
    userId: me.user.id,
    canBillingRead: hasPlatformArea(me.user, 'BILLING'),
    canOperations: hasPlatformArea(me.user, 'OPERATIONS'),
    isSupport: r === 'SUPPORT',
    canClients: hasPlatformArea(me.user, 'CLIENTS'),
    canPlatform: hasPlatformArea(me.user, 'PLATFORM'),
    canWrite: hasPlatformPermission(r, 'platform.write', me.user),
    canBilling: hasPlatformArea(me.user, 'BILLING') && hasPlatformPermission(r, 'platform.billing.write', me.user),
    canManageAdmins: hasPlatformPermission(r, 'platform.superadmins.manage', me.user),
    canImpersonateRW: hasPlatformPermission(r, 'platform.impersonate', me.user),
    canDeleteTenants: hasPlatformPermission(r, 'platform.tenants.delete', me.user),
  };
}

/** Parâmetros de navegação da tela: não contam como filtro e sobrevivem a "Limpar filtros". */
const NAVIGATION_PARAMS = ['tab', 'section', 'eventId', 'new', 'edit'];

/** Filtros refletidos na querystring (link compartilhável). Valores vazios são removidos. `keep` lista parâmetros próprios da tela que não são filtros. */
export function useQueryFilters<T extends Record<string, string>>(defaults: T, keep: readonly string[] = []) {
  const [sp, setSp] = useSearchParams();
  const values = useMemo(() => {
    const out: Record<string, string> = { ...defaults };
    sp.forEach((v, k) => (out[k] = v));
    return out as T & { page?: string; pageSize?: string; sort?: string };
  }, [sp, defaults]);
  const set = useCallback(
    (patch: Partial<Record<string, string | null | undefined>>, resetPage = true) => {
      setSp(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === undefined || v === null || v === '') next.delete(k);
            else next.set(k, v);
          }
          if (resetPage && !('page' in patch)) next.delete('page');
          return next;
        },
        { replace: true },
      );
    },
    [setSp],
  );
  const keepKey = keep.join();
  const clear = useCallback(() => setSp((previous) => {
    const next = new URLSearchParams(previous);
    const kept = [...NAVIGATION_PARAMS, ...keepKey.split(',')];
    for (const key of [...next.keys()]) if (!kept.includes(key)) next.delete(key);
    return next;
  }, { replace: true }), [setSp, keepKey]);
  const hasFilters = useMemo(() => {
    const ignored = ['page', 'pageSize', 'sort', ...NAVIGATION_PARAMS, ...keepKey.split(',')];
    return [...sp.keys()].some((k) => !ignored.includes(k));
  }, [sp, keepKey]);
  return { values, set, clear, hasFilters, page: Number(values.page) || 1, pageSize: Number(values.pageSize) || 30 };
}

/** Converte `sort=campo:dir` em objeto do Table e vice-versa. */
export function sortState(sort?: string): { key: string; dir: 'asc' | 'desc' } | null {
  if (!sort) return null;
  const [key, dir] = sort.split(':');
  return { key, dir: dir === 'desc' ? 'desc' : 'asc' };
}

export { StatusBadge } from '@/components/StatusBadge';
export { ErrorCard } from '@/components/ErrorCard';

/**
 * Tabela paginada padrão do painel, com o visual das listagens do painel (sem moldura, cabeçalho simples, ⋮ ou
 * botões na linha): mantém a página atual visível enquanto a próxima carrega. Mesma interface das telas anteriores.
 */
export function AdminTable<T>({
  query,
  caption,
  columns,
  rowKey,
  onRowClick,
  actions,
  emptyText,
  emptyAction,
  filters,
  sort,
  onSort,
}: {
  query: { data?: AdminPage<T>; isLoading: boolean; isError: boolean; error: unknown; refetch: () => void; isPlaceholderData?: boolean };
  /** Nome da tabela para tecnologia assistiva. */
  caption: string;
  columns: Column<T>[];
  rowKey: (r: T) => string;
  onRowClick?: (r: T) => void;
  actions?: (r: T) => ReactNode;
  /** Mantido por compatibilidade: as ações da linha ficam sempre visíveis. */
  actionsVisibility?: 'hover' | 'always';
  emptyText: string;
  emptyAction?: ReactNode;
  filters?: Pick<ReturnType<typeof useQueryFilters>, 'hasFilters' | 'clear' | 'set'>;
  sort?: { key: string; dir: 'asc' | 'desc' } | null;
  onSort?: (s: { key: string; dir: 'asc' | 'desc' }) => void;
}) {
  const page = query.data;
  const dataColumns: DataColumn<T>[] = columns.map((column) => ({
    key: column.key,
    header: column.label ?? (typeof column.header === 'string' ? column.header : column.key),
    render: column.render,
    sortKey: column.sortable ? column.key : undefined,
    align: column.align,
  }));
  return (
    <div className="min-w-0">
      <DataTable
        caption={caption}
        columns={dataColumns}
        rows={page?.data}
        rowKey={rowKey}
        loading={!page && !query.isError}
        error={query.isError ? query.error : undefined}
        onRetry={query.refetch}
        refreshing={query.isPlaceholderData}
        sort={sort}
        onSort={onSort}
        onRowClick={onRowClick}
        rowActions={actions}
        empty={filters?.hasFilters
          ? { title: 'Nenhum resultado para os filtros aplicados.', description: 'Ajuste a busca ou os filtros.', action: <Button variant="outline" onClick={filters.clear}>Limpar filtros</Button> }
          : { title: emptyText, action: emptyAction }}
      />
      {page && filters && page.total > 0 && (
        <TablePagination
          page={page.page}
          pageSize={page.pageSize}
          total={page.total}
          onPage={(p) => filters.set({ page: String(p) }, false)}
          onPageSize={(s) => filters.set({ pageSize: String(s), page: null }, false)}
        />
      )}
    </div>
  );
}

/** Nome do escritório com link, só para quem acessa a área Clientes (os demais receberiam página não encontrada). */
export function TenantLink({ tenant, tab }: { tenant: { id: string; name: string } | null | undefined; tab?: OfficeTab }) {
  const { canClients } = useSaPerms();
  if (!tenant) return <>—</>;
  if (!canClients) return <>{tenant.name}</>;
  return <Link to={officePath(tenant.id, tab)} onClick={(e) => e.stopPropagation()}>{tenant.name}</Link>;
}

export interface OperationTracking {
  /** Identificador da operação acompanhada. */
  key: string;
  toastId: ToastId;
}

/**
 * Mantém um único aviso do envio à conclusão de uma operação em segundo plano. A página informa qual operação
 * acompanha (`tracking`) e o estado atual dela (`item`); `describe` diz se continua em andamento ou o desfecho.
 * Ao sair da página antes do fim, o aviso deixa de girar e indica onde acompanhar (`whenLeaving`).
 */
export function useOperationToast<T>(
  tracking: OperationTracking | null,
  item: T | null | undefined,
  options: { describe: (item: T) => { running: string } | ToastResult; whenLeaving: string; onSettled: (item: T) => void },
) {
  const toast = useToast();
  const latest = useRef({ tracking, options });
  latest.current = { tracking, options };
  const outcome = tracking && item ? options.describe(item) : null;
  const signature = outcome ? JSON.stringify(outcome) : null;
  useEffect(() => {
    if (!tracking || !item || !outcome) return;
    if ('running' in outcome) {
      toast.loading(outcome.running, { id: tracking.toastId });
      return;
    }
    toast.result(outcome, { id: tracking.toastId });
    latest.current.options.onSettled(item);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracking, signature]);
  useEffect(
    () => () => {
      const pending = latest.current.tracking;
      if (pending) toast.info(latest.current.options.whenLeaving, { id: pending.toastId });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
}

/**
 * Teste de conexão: um aviso do início ao resultado. Cada tela decide o que o resultado significa em `outcome`
 * e usa `result` para mostrar o detalhe.
 */
export function useTestAction<R, B = void>(url: string | ((body: B) => string), options: { loading?: string; body?: (body: B) => unknown; outcome: (result: R) => ToastResult; onDone?: (result: R, body: B) => void }) {
  const toast = useToast();
  const [result, setResult] = useState<R | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: (body: B) => api.post<R>(typeof url === 'function' ? url(body) : url, options.body ? options.body(body) : body),
    onMutate: () => toast.loading(options.loading ?? 'Testando conexão…'),
    onSuccess: (r, body, id) => {
      setResult(r);
      setError(null);
      toast.result(options.outcome(r), { id });
      options.onDone?.(r, body);
    },
    onError: (e, _body, id) => {
      setError(errorMessage(e));
      toast.error(errorMessage(e), { id });
    },
  });
  return { run: mutation.mutate, pending: mutation.isPending, variables: mutation.variables, result, error };
}

/** Botão EXPORTAR CSV (respeita os filtros atuais). */
export function CsvButton({ path, query, name }: { path: string; query?: Record<string, string | undefined>; name: string }) {
  const toast = useToast();
  return (
    <Button
      variant="outline"
      icon={<Icon name="download" size={16} />}
      onClick={() => toast.promise(api.download(path, query, `orvya-${name}.csv`), { loading: 'Gerando CSV…', success: 'CSV exportado.' }).catch(() => undefined)}
    >
      Exportar CSV
    </Button>
  );
}

export type Risk = 'info' | 'success' | 'warning' | 'danger';

/** Modal de confirmação do painel com campos opcionais; `danger` destaca a ação principal. */
export function ActionModal({
  open,
  onClose,
  title,
  risk = 'info',
  children,
  confirmLabel = 'Confirmar',
  onConfirm,
  loading,
  disabled,
  width,
  footerStart,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  risk?: Risk;
  children?: ReactNode;
  confirmLabel?: string;
  onConfirm: () => void;
  loading?: boolean;
  disabled?: boolean;
  width?: number;
  /** Ação secundária do rodapé, antes de Cancelar (ex.: ação destrutiva alinhada à esquerda com `sm:mr-auto`). */
  footerStart?: ReactNode;
}) {
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const baseline = useRef('');
  const [dirty, setDirty] = useState(false);
  const signature = () => JSON.stringify(Array.from(formRef.current?.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea') ?? []).map(field => [field.type, field.value, 'checked' in field ? field.checked : undefined]));
  useLayoutEffect(() => { baseline.current = signature(); setDirty(false); }, [open]);
  const guard = useDraftGuard(dirty, !!loading);
  const requestClose = () => guard.close(onClose);
  const changed = () => { queueMicrotask(() => setDirty(signature() !== baseline.current)); };
  return (
    <Modal
      open={open}
      onClose={requestClose}
      title={title}
      width={width}
      footer={
        <>
          {footerStart}
          <Button variant="outline" onClick={requestClose}>
            Cancelar
          </Button>
          <Button variant={risk === 'danger' ? 'destructive' : 'default'} loading={loading} disabled={disabled} type="submit" form={formId}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        ref={formRef}
        onChangeCapture={changed}
        onInputCapture={changed}
        onSubmit={(e) => {
          e.preventDefault();
          if (disabled || loading) return;
          // Confirmar envia este formulário: o que foi preenchido nele não é alteração a descartar.
          guard.commit();
          onConfirm();
        }}
        className="stack-sm"
      >
        {children}
        <Button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}

/** Barra de uso (verde < 70%, dourado 70–89%, vermelho ≥ 90%). */
export function UsageBar({ used, max, label }: { used: number; max: number; label?: ReactNode }) {
  const pct = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : used > 0 ? 100 : 0;
  return (
    <div className="min-w-[100px]">
      {label && <div className="mb-[var(--space-1)]">{label}</div>}
      <ProgressBar value={pct} label={typeof label === 'string' ? label : 'Uso do limite'} tone={pct >= 90 ? 'danger' : pct >= 70 ? 'warning' : 'success'} />
    </div>
  );
}

/** Converte filtros do querystring em query da API (remove vazios). */
export function apiQuery(values: Record<string, string | undefined>) {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== '')) as Record<string, string>;
}

/** Pesquisa expansível com rascunho para filtros aplicados por Enter ou ao sair do campo. */
export function FilterSearchInput({ value = '', onChange, onCommit, ...props }: Omit<React.ComponentProps<typeof ExpandableSearch>, 'value' | 'onChange' | 'onClear'> & {
  value?: string;
  onChange?: (value: string) => void;
  onCommit?: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return <ExpandableSearch {...props} value={draft}
    onChange={(next) => { setDraft(next); onChange?.(next); }}
    onClear={() => { setDraft(''); onChange?.(''); onCommit?.(''); }}
    onKeyDown={(event) => { props.onKeyDown?.(event); if (event.key === 'Enter' && !event.defaultPrevented) onCommit?.(draft); }}
    onBlur={(event) => { props.onBlur?.(event); if (draft !== value) onCommit?.(draft); }}
  />;
}
