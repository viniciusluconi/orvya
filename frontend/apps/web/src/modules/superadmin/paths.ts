// Endereços canônicos das telas do painel. Os endereços antigos redirecionam para estes (routes.tsx).
export const SA = '/superadmin';

const withQuery = (path: string, query?: Record<string, string | undefined | null>) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `${path}?${text}` : path;
};

export type OfficeTab = 'overview' | 'members' | 'plan' | 'billing' | 'integrations' | 'activity' | 'exports';
export type UserTab = 'tenants' | 'sessions' | 'audit';
export type BillingTab = 'invoices' | 'subscriptions' | 'dunning' | 'reconciliation' | 'rules' | 'results';
export type ReviewsTab = 'targets' | 'history' | 'repository';

export const accountsPath = (tab: 'offices' | 'users' = 'offices', query?: Record<string, string | undefined | null>) =>
  withQuery(`${SA}/accounts`, { ...(tab === 'users' ? { tab: 'users' } : {}), ...query });
export const officePath = (id: string, tab?: OfficeTab, query?: Record<string, string | undefined | null>) =>
  withQuery(`${SA}/accounts/offices/${id}`, { ...(tab && tab !== 'overview' ? { tab } : {}), ...query });
export const userPath = (id: string, tab?: UserTab) => withQuery(`${SA}/accounts/users/${id}`, { tab: tab && tab !== 'tenants' ? tab : undefined });
export const plansPath = (tab?: 'plans' | 'functions' | 'coupons' | 'addons', query?: Record<string, string | undefined | null>) =>
  withQuery(`${SA}/plans`, { tab: tab && tab !== 'plans' ? tab : undefined, ...query });
export const billingPath = (tab?: BillingTab, query?: Record<string, string | undefined | null>) =>
  withQuery(`${SA}/billing`, { tab: tab && tab !== 'invoices' ? tab : undefined, ...query });
export const invoicePath = (id: string) => `${SA}/billing/invoices/${id}`;
export const integrationPath = (key?: string) => (key ? `${SA}/integrations/${key}` : `${SA}/integrations`);
export const activityPath = (query?: Record<string, string | undefined | null>) => withQuery(`${SA}/activity`, query);
/** Atendimento; com `conversation`, abre a conversa (é o link do aviso por e-mail à equipe). */
export const supportPath = (conversation?: string | null) => withQuery(`${SA}/support`, { conversation });
export const whatsappPath = (tab?: 'overview' | 'connection' | 'templates', conversation?: string | null) =>
  withQuery(`${SA}/support/whatsapp`, { tab: tab === 'overview' ? undefined : tab, conversation });
export const conversionsPath = `${SA}/acquisition/conversions`;
export const settingsPath = (tab?: string) => withQuery(`${SA}/settings`, { tab });
/** Revisões por IA: alvos (padrão), histórico e repositório (commit e envio das alterações). */
export const reviewsPath = (tab?: ReviewsTab, query?: Record<string, string | undefined | null>) =>
  withQuery(`${SA}/reviews`, { tab: tab && tab !== 'targets' ? tab : undefined, ...query });
