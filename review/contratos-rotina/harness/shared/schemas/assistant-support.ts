import { z } from 'zod';

export const SUPPORT_ACTIONS = ['EXTEND_TRIAL', 'CHECKOUT', 'CHANGE_PLAN', 'CANCEL_SUBSCRIPTION', 'UNDO_CANCELLATION', 'SET_BILLING_TYPE', 'RESEND_INVOICE', 'SYNC_SUBSCRIPTION', 'SYNC_INVOICE', 'RESOLVE_PAYMENT', 'RETRY_CHECKOUT', 'RETRY_SEARCH', 'REQUEST_HUMAN', 'EDIT_OFFICE_DATA'] as const;
export type SupportAction = typeof SUPPORT_ACTIONS[number];
// Lista fechada: o painel e o modelo não podem dispensar consentimento financeiro.
export const SUPPORT_AUTOMATIC_ACTIONS = ['EXTEND_TRIAL', 'RESEND_INVOICE', 'SYNC_SUBSCRIPTION', 'SYNC_INVOICE', 'RESOLVE_PAYMENT', 'RETRY_SEARCH', 'REQUEST_HUMAN'] as const satisfies readonly SupportAction[];
export const SUPPORT_PLAN_ACTIONS = SUPPORT_ACTIONS.filter(action => !['RETRY_SEARCH', 'REQUEST_HUMAN', 'EDIT_OFFICE_DATA'].includes(action));
/** Alteração de dados do escritório: exclusiva de administradores e sempre pelo botão de confirmação. */
export const SUPPORT_OFFICE_EDIT_ACTION = 'EDIT_OFFICE_DATA' as const;
export const SUPPORT_OFFICE_ENTITIES = ['CONTACT', 'MATTER', 'ACTIVITY', 'OFFICE', 'MEMBER'] as const;
export type SupportOfficeEntity = typeof SUPPORT_OFFICE_ENTITIES[number];
export const SUPPORT_OFFICE_ENTITY_LABEL: Record<SupportOfficeEntity, string> = { CONTACT: 'Contatos', MATTER: 'Processos e casos', ACTIVITY: 'Atividades e prazos', OFFICE: 'Dados do escritório', MEMBER: 'Usuários e permissões' };
export const SUPPORT_OFFICE_ENTITY_SINGULAR: Record<SupportOfficeEntity, string> = { CONTACT: 'contato', MATTER: 'processo', ACTIVITY: 'atividade', OFFICE: 'escritório', MEMBER: 'usuário' };
export const SUPPORT_ACTION_LABEL: Record<SupportAction, string> = {
  EXTEND_TRIAL: 'Estender período de teste', CHANGE_PLAN: 'Alterar plano', CANCEL_SUBSCRIPTION: 'Cancelar na renovação',
  CHECKOUT: 'Contratar ou renovar plano', RETRY_SEARCH: 'Reprocessar busca interrompida',
  UNDO_CANCELLATION: 'Manter renovação', SET_BILLING_TYPE: 'Alterar forma de pagamento', RESEND_INVOICE: 'Enviar segunda via',
  SYNC_SUBSCRIPTION: 'Sincronizar assinatura e pagamentos', SYNC_INVOICE: 'Atualizar situação da fatura',
  RETRY_CHECKOUT: 'Retomar contratação pendente', REQUEST_HUMAN: 'Registrar solicitação de atendimento humano',
  RESOLVE_PAYMENT: 'Conferir pagamento e recuperar acesso', EDIT_OFFICE_DATA: 'Alterar dados do escritório',
};
const text = z.string().trim().min(1).max(600);
export const supportConfigSchema = z.object({
  actions: z.record(z.enum(SUPPORT_ACTIONS), z.boolean()),
  confirmationMinutes: z.coerce.number().int().min(1).max(60),
  maxActionsPerDay: z.coerce.number().int().min(1).max(100),
  automation: z.object({
    enabled: z.boolean(), actions: z.array(z.enum(SUPPORT_AUTOMATIC_ACTIONS)),
    followUpEnabled: z.boolean(), intervalMinutes: z.coerce.number().int().min(1).max(1440), maxChecks: z.coerce.number().int().min(1).max(100),
    maxToolRounds: z.coerce.number().int().min(4).max(20), maxToolCalls: z.coerce.number().int().min(8).max(60),
    extendTrialOnExpiry: z.boolean(),
  }),
  trial: z.object({ days: z.coerce.number().int().min(1).max(30), maxExtensions: z.coerce.number().int().min(0).max(5), maxTotalDays: z.coerce.number().int().min(1).max(90), expiredGraceDays: z.coerce.number().int().min(0).max(30) }),
  reminders: z.object({
    enabled: z.boolean(), trialDaysBefore: z.coerce.number().int().min(1).max(14), monthlyDaysBefore: z.coerce.number().int().min(1).max(30), annualDaysBefore: z.coerce.number().int().min(1).max(90),
    minIntervalHours: z.coerce.number().int().min(1).max(720), maxPerEvent: z.coerce.number().int().min(1).max(5), pauseWhenSuspended: z.boolean(),
    welcomeText: text, trialText: text, monthlyText: text, annualText: text,
    overdueEnabled: z.boolean(), overdueText: text,
    trialExpiredEnabled: z.boolean(), trialExpiredText: text,
    searchFailedEnabled: z.boolean(), searchFailedText: text,
    limitEnabled: z.boolean(), limitPercent: z.coerce.number().int().min(50).max(100), limitText: text,
    onboardingTeamEnabled: z.boolean(), onboardingTeamText: text,
  }),
  officeEdits: z.object({
    enabled: z.boolean(),
    entities: z.record(z.enum(SUPPORT_OFFICE_ENTITIES), z.boolean()),
    maxPerDay: z.coerce.number().int().min(1).max(500),
  }),
  engagement: z.object({
    enabled: z.boolean(),
    firstNudgeMinutes: z.coerce.number().int().min(1).max(1440),
    secondNudgeMinutes: z.coerce.number().int().min(1).max(1440),
    closeMinutes: z.coerce.number().int().min(1).max(2880),
    firstNudgeText: text, secondNudgeText: text, pendingConfirmationText: text, closingText: text, userClosingText: text,
  }),
  procedures: z.array(z.object({ id: z.string().regex(/^[a-z0-9_-]{2,50}$/), title: z.string().trim().min(3).max(100), guidance: z.string().trim().min(10).max(2000), action: z.enum(SUPPORT_ACTIONS), enabled: z.boolean() })).max(30)
    .refine(items => new Set(items.map(item => item.id)).size === items.length, 'Use identificadores diferentes para os procedimentos.'),
});
export type SupportConfig = z.infer<typeof supportConfigSchema>;
export const DEFAULT_SUPPORT_CONFIG: SupportConfig = {
  actions: Object.fromEntries(SUPPORT_ACTIONS.map(action => [action, true])) as Record<SupportAction, boolean>,
  confirmationMinutes: 15, maxActionsPerDay: 10,
  automation: { enabled: true, actions: [...SUPPORT_AUTOMATIC_ACTIONS], followUpEnabled: true, intervalMinutes: 5, maxChecks: 12, maxToolRounds: 12, maxToolCalls: 30, extendTrialOnExpiry: false },
  trial: { days: 3, maxExtensions: 1, maxTotalDays: 7, expiredGraceDays: 7 },
  reminders: { enabled: true, trialDaysBefore: 2, monthlyDaysBefore: 3, annualDaysBefore: 15, minIntervalHours: 48, maxPerEvent: 1, pauseWhenSuspended: true,
    welcomeText: 'Olá, {nome}! Posso ajudar com as primeiras configurações e com os recursos que você quiser experimentar. Escreva por aqui quando precisar.',
    trialText: 'Seu teste termina em {data}. Posso ajudar a aproveitar os recursos, consultar planos ou verificar a possibilidade de extensão.',
    monthlyText: 'Há uma fatura de {valor} com vencimento em {data}. Abra o chat para consultar a cobrança ou obter a segunda via.',
    annualText: 'Sua renovação anual tem uma fatura de {valor} com vencimento em {data}. Posso ajudar a conferir as condições e o pagamento.',
    overdueEnabled: true, overdueText: 'A fatura de {valor} venceu em {data}. Posso conferir se o pagamento já foi identificado e enviar a segunda via, se você quiser.',
    trialExpiredEnabled: true, trialExpiredText: 'Seu teste terminou em {data}, mas seus dados continuam guardados. Posso ajudar a escolher um plano ou verificar se é possível estender o teste.',
    searchFailedEnabled: true, searchFailedText: 'Uma busca de processo não foi concluída. Se quiser, posso verificar o que aconteceu e tentar novamente.',
    limitEnabled: true, limitPercent: 90, limitText: 'O escritório já usou {uso} de {limite} em {recurso}. Se quiser, posso mostrar as opções para ampliar antes que isso atrapalhe o trabalho.',
    onboardingTeamEnabled: true, onboardingTeamText: 'Olá, {nome}! Vi que o escritório já tem processos cadastrados. Quer ajuda para convidar sua equipe e definir o que cada pessoa pode acessar?',
  },
  officeEdits: { enabled: true, entities: Object.fromEntries(SUPPORT_OFFICE_ENTITIES.map(entity => [entity, true])) as Record<SupportOfficeEntity, boolean>, maxPerDay: 50 },
  engagement: {
    enabled: true, firstNudgeMinutes: 10, secondNudgeMinutes: 20, closeMinutes: 30,
    firstNudgeText: 'Oi, {nome}! Ainda está por aí? Se precisar de mais alguma ajuda, é só me contar.',
    secondNudgeText: 'Só confirmando, {nome}: precisa de mais alguma coisa? Se o assunto já estiver resolvido, pode me avisar.',
    pendingConfirmationText: 'Oi, {nome}! A operação acima continua aguardando a sua confirmação. Posso esclarecer alguma dúvida antes de você decidir?',
    closingText: 'Como não tive mais retorno, vou encerrar este atendimento por aqui. A conversa fica registrada e você pode me chamar quando precisar. Antes disso, este atendimento foi útil para você?',
    userClosingText: 'Antes de encerrar, este atendimento foi útil para você?',
  },
  procedures: [
    { id: 'pagamento-nao-atualizado', title: 'Pagamento ainda não atualizado', guidance: 'Confira o pagamento no provedor, sincronize os registros existentes e verifique se o acesso foi restabelecido. Use RESOLVE_PAYMENT para acompanhar automaticamente a pendência. Nunca peça um novo pagamento sem consultar o provedor.', action: 'RESOLVE_PAYMENT', enabled: true },
    { id: 'contratacao-interrompida', title: 'Contratação interrompida', guidance: 'Confira se há uma contratação pendente. Apresente a prévia da retomada e aguarde a confirmação. A recuperação reutiliza a operação existente.', action: 'RETRY_CHECKOUT', enabled: true },
  ],
};
const officeChangeSchema = z.object({ field: z.string().trim().min(1).max(60), value: z.string().trim().max(2000).nullable() }).strict();
export const supportOfficeEditSchema = z.object({
  entity: z.enum(SUPPORT_OFFICE_ENTITIES),
  recordId: z.string().trim().min(1).max(100).optional(),
  changes: z.array(officeChangeSchema).min(1).max(20),
}).strict();
export type SupportOfficeEdit = z.infer<typeof supportOfficeEditSchema>;
export const supportPrepareSchema = z.object({
  action: z.enum(SUPPORT_ACTIONS),
  planCode: z.string().trim().max(80).optional(), cycle: z.enum(['MONTHLY', 'YEARLY']).optional(),
  invoiceId: z.string().max(100).optional(), billingType: z.enum(['BOLETO', 'CREDIT_CARD', 'PIX']).optional(),
  searchId: z.string().max(100).optional(),
  reason: z.string().trim().min(3).max(500).optional(),
  office: supportOfficeEditSchema.optional(),
}).strict();
export type SupportPrepare = z.infer<typeof supportPrepareSchema>;
export const supportDecisionSchema = z.object({ confirm: z.boolean() }).strict();
export const supportCaseSchema = z.object({
  kind: z.enum(['TECHNICAL', 'UX', 'UNANSWERED']), summary: z.string().trim().min(5).max(1000),
  proposal: z.string().trim().max(3000),
}).strict();
export const supportCaseUpdateSchema = z.object({ status: z.enum(['OPEN', 'INVESTIGATING', 'RESOLVED']), resolution: z.string().trim().max(3000) }).strict()
  .refine(value => value.status !== 'RESOLVED' || value.resolution.length >= 5, 'Descreva a solução antes de resolver.');

/** Saudação e mensagens automáticas: sem nome conhecido (site público), retira o vocativo. */
export const withAssistantName = (text: string, name?: string | null) => (name ? text.replaceAll('{nome}', name) : text.replace(/,?\s*\{nome\}/g, ''));
