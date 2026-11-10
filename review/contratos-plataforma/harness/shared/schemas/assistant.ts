import { z } from 'zod';
import { email, partialObject } from './common';
import { DEFAULT_SUPPORT_CONFIG, supportConfigSchema } from './assistant-support';

// Assistente de IA do site: configuração do Super Admin e contrato público do chat.

export const ASSISTANT_ACTIONS = ['PASSWORD_RESET', 'RESEND_INVITE', 'UNLOCK_ACCOUNT', 'SEND_COUPON'] as const;
export type AssistantAction = (typeof ASSISTANT_ACTIONS)[number];
export const ASSISTANT_ACTION_MODES = ['OFF', 'APPROVAL', 'AUTO'] as const;
export type AssistantActionMode = (typeof ASSISTANT_ACTION_MODES)[number];
export const ASSISTANT_ACTION_STATUSES = ['PENDING', 'EXECUTED', 'REJECTED', 'FAILED', 'EXPIRED'] as const;
export type AssistantActionStatus = (typeof ASSISTANT_ACTION_STATUSES)[number];
export const ASSISTANT_PROVIDER_MODES = ['API_KEY', 'CHATGPT', 'ANTHROPIC_API_KEY', 'CLAUDE'] as const;
export type AssistantProviderMode = (typeof ASSISTANT_PROVIDER_MODES)[number];
export const ASSISTANT_REASONING_EFFORTS = ['low', 'medium', 'high'] as const;
export const ASSISTANT_CONVERSATION_STATUSES = ['ACTIVE', 'CLOSED'] as const;
export type AssistantConversationStatus = (typeof ASSISTANT_CONVERSATION_STATUSES)[number];
export const ASSISTANT_PORTRAIT = '/assets/otto.webp';

export const ASSISTANT_ACTION_LABEL: Record<AssistantAction, string> = {
  PASSWORD_RESET: 'Enviar link de redefinição de senha',
  RESEND_INVITE: 'Reenviar convite de acesso',
  UNLOCK_ACCOUNT: 'Desbloquear conta',
  SEND_COUPON: 'Enviar cupom de desconto',
};
export const ASSISTANT_ACTION_MODE_LABEL: Record<AssistantActionMode, string> = { OFF: 'Desligada', APPROVAL: 'Com aprovação', AUTO: 'Automática' };
export const ASSISTANT_ACTION_STATUS_LABEL: Record<AssistantActionStatus, string> = { PENDING: 'Pendente', EXECUTED: 'Concluída', REJECTED: 'Recusada', FAILED: 'Falhou', EXPIRED: 'Expirada' };
/** Ações que exigem o e-mail confirmado por código na conversa. */
export const ASSISTANT_VERIFIED_ACTIONS: readonly AssistantAction[] = ['RESEND_INVITE', 'UNLOCK_ACCOUNT'];

const actionSettings = z.object({ mode: z.enum(ASSISTANT_ACTION_MODES) });

export const assistantProfileSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome.').max(40),
  role: z.string().trim().min(2, 'Informe a função.').max(60),
  summary: z.string().trim().min(1, 'Informe o resumo.').max(120),
  invitation: z.string().trim().min(1, 'Informe o convite.').max(80),
  greeting: z.string().trim().min(1, 'Informe a saudação.').max(400),
  instructions: z.string().trim().max(4000),
});
export type AssistantProfile = z.infer<typeof assistantProfileSchema>;

export const assistantLimitsSchema = z.object({
  maxMessageLength: z.coerce.number().int().min(100).max(4000),
  maxMessagesPerConversation: z.coerce.number().int().min(2).max(200),
  maxHistoryMessages: z.coerce.number().int().min(2).max(60),
  maxConversationsPerIpHour: z.coerce.number().int().min(1).max(1000),
  maxMessagesPerIpMinute: z.coerce.number().int().min(1).max(600),
  maxDailyMessages: z.coerce.number().int().min(1).max(1000000),
  dailyBudgetUsd: z.coerce.number().min(0).max(100000),
  inputUsdPerMillion: z.coerce.number().min(0).max(10000),
  outputUsdPerMillion: z.coerce.number().min(0).max(10000),
});

export const assistantConfigSchema = z.object({
  enabled: z.boolean(),
  name: z.string().trim().min(2, 'Informe o nome.').max(60),
  disclaimer: z.string().trim().min(1, 'Informe o aviso.').max(500),
  offlineMessage: z.string().trim().min(1, 'Informe a mensagem.').max(500),
  suggestions: z.array(z.string().trim().min(1).max(80)).max(6),
  instructions: z.string().trim().min(1, 'Informe as instruções.').max(12000),
  profile: assistantProfileSchema,
  model: z.string().trim().max(120),
  temperature: z.coerce.number().min(0).max(2).nullable(),
  reasoningEffort: z.enum(ASSISTANT_REASONING_EFFORTS).nullable(),
  outputLimit: z.coerce.number().int().min(100).max(8000),
  limits: assistantLimitsSchema,
  actions: z.object({
    PASSWORD_RESET: actionSettings,
    RESEND_INVITE: actionSettings,
    UNLOCK_ACCOUNT: actionSettings,
    SEND_COUPON: actionSettings,
  }),
  notifyByEmail: z.boolean(),
  retentionDays: z.coerce.number().int().min(1).max(3650),
  knowledgeUrl: z.string().trim().url('Informe uma URL válida.').max(300).or(z.literal('')),
  knowledgeAutoSync: z.boolean(),
  support: supportConfigSchema.default(DEFAULT_SUPPORT_CONFIG),
});
export type AssistantConfig = z.infer<typeof assistantConfigSchema>;

export const ASSISTANT_DEFAULT_CONFIG: AssistantConfig = {
  enabled: false,
  name: 'Otto',
  disclaimer: 'Este chat usa inteligência artificial e a conversa fica registrada. Não envie senhas, dados de clientes ou informações sigilosas.',
  offlineMessage: 'O atendimento automático está indisponível no momento. Tente novamente em instantes.',
  suggestions: ['Quais são os planos?', 'Esqueci minha senha', 'O que o Orvya faz?'],
  instructions:
    'Você atende visitantes e clientes do site do Orvya, software de gestão para escritórios de advocacia. ' +
    'Responda em português do Brasil, de forma cordial, objetiva e sem jargão. ' +
    'Use apenas parágrafos curtos ou perguntas e respostas, sem tabelas ou listas, preservando os detalhes importantes. ' +
    'Quando fizer sentido, indique o próximo passo, como conhecer os planos ou começar a usar o Orvya.',
  profile: {
    name: 'Otto',
    role: 'Assistente de IA',
    summary: 'Planos, recursos, acesso, assinatura e primeiros passos em uma só conversa.',
    invitation: 'Como posso ajudar?',
    greeting: 'Olá, {nome}! Sou o Otto, assistente de IA do Orvya. Ajudo com planos, recursos, acesso, assinatura e dúvidas técnicas. O que você precisa?',
    instructions: 'Resolva o atendimento completo na mesma conversa, com a atenção de um bom atendente: entenda o problema, investigue a causa e acompanhe até confirmar que deu certo. Consulte os planos e o conhecimento oficial; para dados de conta, confirme o e-mail. Oriente um passo de cada vez e use todas as ferramentas disponíveis quando necessário. Explique limitações com clareza, sem prometer ações que não pode executar.',
  },
  model: '',
  temperature: null,
  reasoningEffort: null,
  outputLimit: 800,
  limits: {
    maxMessageLength: 1000,
    maxMessagesPerConversation: 40,
    maxHistoryMessages: 20,
    maxConversationsPerIpHour: 10,
    maxMessagesPerIpMinute: 12,
    maxDailyMessages: 2000,
    dailyBudgetUsd: 10,
    inputUsdPerMillion: 0,
    outputUsdPerMillion: 0,
  },
  actions: {
    PASSWORD_RESET: { mode: 'AUTO' },
    RESEND_INVITE: { mode: 'APPROVAL' },
    UNLOCK_ACCOUNT: { mode: 'APPROVAL' },
    SEND_COUPON: { mode: 'APPROVAL' },
  },
  notifyByEmail: true,
  retentionDays: 90,
  knowledgeUrl: '',
  knowledgeAutoSync: true,
  support: DEFAULT_SUPPORT_CONFIG,
};

export const assistantApiKeySchema = z.object({ apiKey: z.string().trim().min(20, 'Informe a chave de API da OpenAI.').max(400) });
export const assistantAnthropicApiKeySchema = z.object({ apiKey: z.string().trim().min(20, 'Informe a chave de API da Anthropic.').max(400) });
// Endpoints configuráveis somente em hosts oficiais; nunca aceitamos proxies arbitrários ou redirecionamentos.
const anthropicUrl = z.string().trim().url().max(2000).regex(/^https:\/\/(?:claude\.ai|platform\.claude\.com|console\.anthropic\.com|api\.anthropic\.com)\/[^?#\s\\]*$/, 'Use uma URL HTTPS oficial da Anthropic, sem parâmetros.');
export const assistantClaudeOAuthSchema = z.object({
  clientId: z.string().trim().min(1).max(300),
  clientSecret: z.string().trim().max(2000).optional(),
  clearClientSecret: z.boolean().default(false),
  authorizeUrl: anthropicUrl,
  tokenUrl: anthropicUrl,
  redirectUri: z.string().trim().url().max(2000).regex(/^(?:https:\/\/[^/@?#\s\\]+|http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?)\/[^?#\s\\]*$/, 'Use o endereço HTTPS registrado ou um retorno HTTP local.'),
  scopes: z.string().trim().min(1).max(1000),
  tokenFormat: z.enum(['json', 'form']).default('json'),
  tokenAuthMethod: z.enum(['client_secret_post', 'client_secret_basic']).default('client_secret_post'),
  apiBaseUrl: anthropicUrl.refine((value) => value.startsWith('https://api.anthropic.com/'), 'Use o endpoint de inferência da Anthropic.').default('https://api.anthropic.com/v1'),
  betaHeader: z.string().trim().max(500).regex(/^[a-zA-Z0-9,._ -]*$/, 'Cabeçalho beta inválido.').default(''),
});
export type AssistantClaudeOAuthInput = z.input<typeof assistantClaudeOAuthSchema>;
export const assistantProviderModeSchema = z.object({ mode: z.enum(ASSISTANT_PROVIDER_MODES), fallbackToApiKey: z.boolean().default(false) });
export const assistantChatgptCompleteSchema = z.object({ callbackUrl: z.string().trim().min(10, 'Cole o endereço completo da página de retorno.').max(4000) });

export const assistantDecisionSchema = z.object({ note: z.string().trim().max(500).optional().nullable().transform((v) => (v ? v : null)) });
export const assistantActionListQuery = z.object({
  status: z.enum(ASSISTANT_ACTION_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export const assistantConversationListQuery = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(ASSISTANT_CONVERSATION_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const assistantKnowledgeSchema = z.object({
  title: z.string().trim().min(3, 'Informe o título.').max(200),
  category: z.string().trim().max(80).optional().nullable().transform((v) => (v ? v : null)),
  url: z.string().trim().max(300).optional().nullable().transform((v) => (v ? v : null)),
  body: z.string().trim().min(10, 'Escreva o conteúdo.').max(30000),
  isActive: z.boolean().default(true),
});
export type AssistantKnowledgeInput = z.infer<typeof assistantKnowledgeSchema>;
export const assistantKnowledgeUpdateSchema = partialObject(assistantKnowledgeSchema);

export const assistantPlaygroundSchema = z.object({
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().trim().min(1).max(20000) })).min(1).max(40),
});

// ---- Contrato público do chat ----
export const assistantStartSchema = z.object({
  page: z.string().trim().max(300).optional().nullable().transform((v) => (v ? v : null)),
});
export const assistantMessageSchema = z.object({ text: z.string().trim().min(1, 'Escreva sua mensagem.').max(4000) });
export const assistantVerifySchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Informe o código de 6 dígitos.') });
export const assistantMessagesQuery = z.object({ after: z.string().max(40).optional() });
export const ASSISTANT_FEEDBACK_VALUES = ['UP', 'DOWN'] as const;
export type AssistantFeedback = (typeof ASSISTANT_FEEDBACK_VALUES)[number];
export const assistantFeedbackSchema = z.object({ value: z.enum(ASSISTANT_FEEDBACK_VALUES).nullable() });

/** Conteúdo publicado pelo site em /conhecimento.json. */
export const assistantKnowledgeFeedSchema = z.object({
  articles: z.array(z.object({
    ref: z.string().min(1).max(200),
    title: z.string().min(1).max(200),
    category: z.string().max(80).nullable().optional(),
    url: z.string().max(300).nullable().optional(),
    body: z.string().min(1).max(30000),
  })).max(2000),
});

export const assistantEmailSchema = email;
