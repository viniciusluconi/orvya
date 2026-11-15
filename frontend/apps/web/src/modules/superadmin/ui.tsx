import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { Icon, ProgressBar, Button, EmptyState, useToast, type IllustrationName, type ToastId, type ToastResult } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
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
    /** Responder no Atendimento (assumir, devolver, enviar, salvar contato e respostas rápidas). */
    canSupportReply: hasPlatformPermission(r, 'platform.support.reply', me.user),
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

/** Consulta paginada do painel, no formato do React Query. */
export interface AdminPageQuery<T> {
  data?: AdminPage<T>;
  isError: boolean;
  error: unknown;
  refetch: () => void;
  isPlaceholderData?: boolean;
}

/**
 * Estado de uma listagem do painel para a `Table` e a `Pagination` de `@orvya/ui` (as mesmas das listagens do
 * aplicativo): carregamento, erro com "Tentar novamente", página anterior visível enquanto a próxima carrega, vazio
 * próprio (ou "Limpar filtros" quando há filtro) e paginação refletida na URL.
 */
export function adminListing<T>(
  query: AdminPageQuery<T>,
  filters: Pick<ReturnType<typeof useQueryFilters>, 'hasFilters' | 'clear' | 'set'> | undefined,
  empty: { title: string; description?: string; action?: ReactNode; illustration?: IllustrationName },
) {
  const page = query.data;
  return {
    table: {
      rows: page?.data ?? [],
      loading: !page && !query.isError,
      refreshing: !!query.isPlaceholderData,
      error: query.isError && !page ? <ErrorCard error={query.error} onRetry={query.refetch} /> : undefined,
      // Mesmo vazio filtrado das listagens do aplicativo ("Verifique os filtros selecionados."), com "Limpar filtros".
      empty: filters?.hasFilters
        ? <EmptyState compact illustration="filter" title="Nenhum resultado encontrado" description="Verifique os filtros selecionados." action={<Button variant="outline" onClick={filters.clear}>Limpar filtros</Button>} />
        : <EmptyState compact illustration={empty.illustration ?? 'empty'} title={empty.title} description={empty.description} action={empty.action} />,
    },
    pagination: page && filters ? {
      page: page.page,
      pageSize: page.pageSize,
      total: page.total,
      onPage: (next: number) => filters.set({ page: String(next) }, false),
      onPageSize: (size: number) => filters.set({ pageSize: String(size), page: null }, false),
    } : null,
  };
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
      icon={<Icon name="download" />}
      onClick={() => toast.promise(api.download(path, query, `orvya-${name}.csv`), { loading: 'Gerando CSV…', success: 'CSV exportado.' }).catch(() => undefined)}
    >
      Exportar CSV
    </Button>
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
