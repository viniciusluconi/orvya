import { useQuery } from '@tanstack/react-query';
import type { Option } from '@/components/Select';
import { api } from '@/lib/api';
import { sumMoney } from './money';

/** Conta de GET /financial/accounts. */
export interface Account {
  id: string;
  name: string;
  kind: 'CHECKING' | 'OTHER';
  isDefault: boolean;
  isActive: boolean;
  bankCode: string | null;
  agency: string | null;
  accountNumber: string | null;
  /** A conta emite cobranças. */
  chargeEnabled: boolean;
  /** Saldo de abertura mais o que entrou menos o que saiu. */
  balance: string;
  /** O saldo mais tudo o que está em aberto, de qualquer data. */
  forecastBalance: string;
}

export interface Category {
  id: string;
  name: string;
  color: string;
  allowsEntries: boolean;
  /** Tipo de lançamento que já vem nesta categoria (`HONORARY`, `EXPENSE`, `ADVANCE_EXPENSE`…). */
  defaultFor: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  /** Só nas categorias de cima: há um nível só. */
  children?: Category[];
}

export interface CostCenter {
  id: string;
  name: string;
  status: 'ACTIVE' | 'INACTIVE';
}

export const useAccounts = (enabled = true) =>
  useQuery({
    queryKey: ['financial', 'accounts'],
    queryFn: ({ signal }) => api.get<Account[]>('/financial/accounts', undefined, { signal }),
    enabled,
  });

export const useCategories = () =>
  useQuery({
    queryKey: ['financial', 'categories'],
    queryFn: ({ signal }) =>
      api
        .get<{ items: Category[] }>('/financial/categories', undefined, { signal })
        .then((data) => data.items),
    staleTime: 300_000,
  });

export const useCostCenters = () =>
  useQuery({
    queryKey: ['financial', 'cost-centers'],
    queryFn: ({ signal }) => api.get<CostCenter[]>('/financial/cost-centers', undefined, { signal }),
    staleTime: 300_000,
  });

/** Saldo de hoje e previsto: contas ativas ou só a escolhida no filtro. */
export function balanceOf(accounts: Account[] | undefined, accountId?: string | null) {
  const counted = (accounts ?? []).filter(
    (account) => account.isActive && (!accountId || account.id === accountId),
  );
  return {
    count: counted.length,
    balance: sumMoney(counted.map((account) => account.balance)),
    forecast: sumMoney(counted.map((account) => account.forecastBalance)),
  };
}

/** Contas que podem ser escolhidas: as ativas e a que já está no registro. */
export const accountOptions = (accounts: Account[] | undefined, current?: string | null): Option[] =>
  (accounts ?? [])
    .filter((account) => account.isActive || account.id === current)
    .map((account) => ({ value: account.id, label: account.name }));

/** Conta sugerida nos formulários: a padrão ou, sem ela, a primeira ativa. */
export const defaultAccount = (accounts: Account[] | undefined) =>
  accounts?.find((account) => account.isDefault && account.isActive) ??
  accounts?.find((account) => account.isActive);

/** Centros de custo que podem ser escolhidos: os ativos e o que já está no registro. */
export const costCenterOptions = (centers: CostCenter[] | undefined, current?: string | null): Option[] =>
  (centers ?? [])
    .filter((center) => center.status === 'ACTIVE' || center.id === current)
    .map((center) => ({ value: center.id, label: center.name }));

/**
 * Categorias que recebem lançamentos, com a de cima como apoio nas filhas. A que já está no registro continua na lista mesmo
 * inativa.
 */
export function categoryOptions(categories: Category[] | undefined, current?: string | null): Option[] {
  const usable = (category: Category) =>
    category.id === current || (category.status === 'ACTIVE' && category.allowsEntries);
  return (categories ?? []).flatMap((category) => [
    ...(usable(category) ? [{ value: category.id, label: category.name }] : []),
    ...(category.children ?? [])
      .filter(usable)
      .map((child) => ({ value: child.id, label: child.name, description: category.name })),
  ]);
}

/** Todas as categorias, para o filtro: escolher a de cima inclui as filhas. */
export const categoryFilterOptions = (categories: Category[] | undefined): Option[] =>
  (categories ?? []).flatMap((category) => [
    { value: category.id, label: category.name },
    ...(category.children ?? []).map((child) => ({
      value: child.id,
      label: `${category.name} › ${child.name}`,
    })),
  ]);

/** Listas que os formulários de lançamento precisam ter antes de abrir. */
export interface FormLists {
  accounts: Account[];
  categories: Category[];
  costCenters: CostCenter[];
}

export function useFormLists() {
  const accounts = useAccounts();
  const categories = useCategories();
  const costCenters = useCostCenters();
  return {
    queries: [accounts, categories, costCenters],
    lists: {
      accounts: accounts.data ?? [],
      categories: categories.data ?? [],
      costCenters: costCenters.data ?? [],
    } satisfies FormLists,
  };
}
