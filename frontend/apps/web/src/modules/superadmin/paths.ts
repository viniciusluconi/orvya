// Endereços canônicos das telas do painel. Os endereços antigos redirecionam para estes (routes.tsx).
export const SA = '/superadmin';

const withQuery = (path: string, query?: Record<string, string | undefined | null>) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `${path}?${text}` : path;
};

export type OfficeTab = 'overview' | 'members' | 'plan' | 'billing' | 'integrations' | 'activity' | 'exports';
export type UserTab = 'tenants' | 'sessions' | 'devices' | 'audit';
export type BillingTab = 'invoices' | 'subscriptions' | 'dunning' | 'reconciliation' | 'rules' | 'results';

export const accountsPath = (
  tab: 'offices' | 'users' = 'offices',
  query?: Record<string, string | undefined | null>,
) => withQuery(`${SA}/accounts`, { ...(tab === 'users' ? { tab: 'users' } : {}), ...query });
export const officePath = (id: string, tab?: OfficeTab, query?: Record<string, string | undefined | null>) =>
  withQuery(`${SA}/accounts/offices/${id}`, { ...(tab && tab !== 'overview' ? { tab } : {}), ...query });
export const userPath = (id: string, tab?: UserTab) =>
  withQuery(`${SA}/accounts/users/${id}`, { tab: tab && tab !== 'tenants' ? tab : undefined });
export const plansPath = (
  tab?: 'plans' | 'functions' | 'coupons' | 'addons',
  query?: Record<string, string | undefined | null>,
) => withQuery(`${SA}/plans`, { tab: tab && tab !== 'plans' ? tab : undefined, ...query });
export const billingPath = (tab?: BillingTab, query?: Record<string, string | undefined | null>) =>
  withQuery(`${SA}/billing`, { tab: tab && tab !== 'invoices' ? tab : undefined, ...query });
export const invoicePath = (id: string) => `${SA}/billing/invoices/${id}`;
export const integrationPath = (key?: string) => (key ? `${SA}/integrations/${key}` : `${SA}/integrations`);
export const conversionsPath = `${SA}/acquisition/conversions`;
export const settingsPath = (tab?: string) => withQuery(`${SA}/settings`, { tab });
/** Prévia das telas do cadastro público e da configuração inicial do app. */
export const signupScreensPath = `${SA}/settings/telas-do-cadastro`;
/** CLI: o terminal do servidor, como root (docs/modulos/cli.md). O mesmo endereço do nginx, que dá a esta página uma política própria. */
export const cliPath = `${SA}/cli`;
/** Repositório: alterações no código, commit e envio ao GitHub (só em desenvolvimento). */
export const repositoryPath = (tab?: 'changes' | 'github') =>
  withQuery(`${SA}/repository`, { tab: tab === 'changes' ? undefined : tab });
