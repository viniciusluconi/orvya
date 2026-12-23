import type { MemberCtx } from '@orvya/shared';

/** Recursos do escritório que ligam telas e ações (`features` de /auth/me). */
export type Feature =
  | 'lawsuitSearch'
  | 'publications'
  | 'customerPortal'
  | 'reports'
  | 'workflows'
  | 'calculations'
  | 'rgpsCalculations'
  | 'documents'
  | 'billing'
  | 'financial'
  | 'odsign';

export interface LinkedAccount {
  email: string | null;
  linkedAt: string | null;
}

/** Pessoa, escritório e permissões da sessão (GET /auth/me). Só os campos que o app usa. */
export interface Me {
  sessionKind: 'APP' | 'PORTAL';
  user: {
    id: string;
    name: string;
    nickname: string | null;
    email: string;
    platformRole: 'NONE' | 'SUPPORT' | 'SUPER_ADMIN';
    hasPhoto: boolean;
    hasPassword: boolean;
    phone: string | null;
    google: LinkedAccount | null;
    apple: LinkedAccount | null;
  };
  tenant: {
    id: string;
    name: string;
    status: 'TRIAL' | 'ACTIVE' | 'PAST_DUE' | 'SUSPENDED' | 'CANCELED' | null;
    readOnly: boolean;
  } | null;
  membership: MemberCtx | null;
  memberships: { tenantId: string; tenantName: string; tenantStatus: string }[];
  impersonation: { by: string; mode: 'READ_WRITE' | 'READ_ONLY'; endsAt: string } | null;
  features: Partial<Record<Feature, boolean>>;
  /** Vagas do escritório para acompanhar processos no tribunal. */
  plan?: { limits: { monitoredLawsuits: number }; usage: { monitoredLawsuits: number } } | null;
  preferences: {
    timezone: string;
    notificationPrefs: unknown;
    widgetsConfig: Record<string, boolean>;
  } | null;
}
