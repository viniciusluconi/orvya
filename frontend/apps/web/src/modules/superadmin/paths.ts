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
/** Caixa de e-mail da plataforma (Mail API da Hostinger). */
export const mailPath = `${SA}/mail`;
/** Atendimento; com `conversation`, abre a conversa (é o link do aviso por e-mail à equipe). */
export const supportPath = (conversation?: string | null) => withQuery(`${SA}/support`, { conversation });
/** Caixas de entrada do Atendimento (WhatsApp e widgets de site e app); `new` é a criação de uma caixa de website. */
export const supportInboxesPath = (id?: string | 'new', tab?: string) => withQuery(id ? `${SA}/support/inboxes/${id}` : `${SA}/support/inboxes`, { tab });
/** Captain (IA do Atendimento): abas e o assistente escolhido nas abas por assistente. */
export const captainPath = (tab?: string, assistant?: string) => withQuery(`${SA}/support/captain`, { tab: tab === 'overview' ? undefined : tab, assistant });
/** Assistente do Captain; `new` é a criação. */
export const captainAssistantPath = (id: string | 'new', tab?: string) => withQuery(`${SA}/support/captain/assistants/${id}`, { tab });
/** Relatórios do atendimento (período e canal na URL). */
export const supportReportsPath = `${SA}/support/reports`;
export const whatsappPath = (tab?: 'overview' | 'connection' | 'templates', conversation?: string | null) =>
  withQuery(`${SA}/support/whatsapp`, { tab: tab === 'overview' ? undefined : tab, conversation });
export const conversionsPath = `${SA}/acquisition/conversions`;
export const settingsPath = (tab?: string) => withQuery(`${SA}/settings`, { tab });
/** Repositório: alterações no código, commit e envio ao GitHub (só em desenvolvimento). */
export const repositoryPath = (tab?: 'changes' | 'github') => withQuery(`${SA}/repository`, { tab: tab === 'changes' ? undefined : tab });
