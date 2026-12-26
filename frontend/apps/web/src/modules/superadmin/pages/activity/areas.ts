/** Área de Atividades: começo comum (`value`) das ações da auditoria e, em `except`, o que fica em outra área. */
export interface ActivityArea {
  value: string;
  label: string;
  except?: string;
}

/**
 * Áreas do menu de Atividades. O AuditLabelsTest do backend lê esta lista e recusa área sem ação gravada pelo sistema
 * ou com ação de outra área: mantenha uma por linha.
 */
export const AREAS: ActivityArea[] = [
  { value: 'tenant.', label: 'Escritórios' },
  { value: 'user.', label: 'Usuários' },
  { value: 'superadmin.', label: 'Equipe Superadmin' },
  { value: 'plan.', label: 'Planos' },
  { value: 'coupon.', label: 'Cupons' },
  { value: 'subscription.', label: 'Assinaturas' },
  { value: 'billing.invoice.', label: 'Cobranças' },
  { value: 'billing.', label: 'Cobrança automática e notificações', except: 'billing.invoice.' },
  { value: 'setting.', label: 'Configurações' },
  { value: 'notice.', label: 'Avisos' },
  { value: 'integration.', label: 'Integrações' },
  { value: 'git.', label: 'Operações de Git' },
  { value: 'export.', label: 'Exportações' },
  { value: 'auth.', label: 'Login e acessos' },
];
