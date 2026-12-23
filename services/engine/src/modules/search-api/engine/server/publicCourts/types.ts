import type { PublicCourt } from '@prisma/client';
import type { LookupParty } from '../../lib/jusbr';
import type { AppealGrade, PublicGrade, PublicSystem } from './courts';

/**
 * Processo lido na consulta pública de um tribunal, já normalizado (sem HTML). Nas consultas
 * públicas os documentos das partes vêm mascarados: fica só o começo visível (`documentPrefix`),
 * usado para conferir um homônimo do escritório. Na sessão autenticada do Projudi e do eproc do
 * TJPR (16/12/2026) o CPF/CNPJ vem completo (`document`), para o cadastro das partes do processo.
 */
export type PublicParty = Omit<LookupParty, 'document'> & {
  /** CPF (11 dígitos) ou CNPJ (14 caracteres) completo e válido, só da sessão autenticada; senão `null`. */
  document: string | null;
  /** Começo visível do CPF/CNPJ mascarado ("076" de "076.**********"). */
  documentPrefix: string | null;
};

export type PublicMovement = {
  /** Chave estável do andamento no tribunal (deduplicação): "TJPR:EPROC:12". */
  key: string;
  /** Data/hora local, preservando os segundos quando informados pelo tribunal. */
  at: string;
  description: string;
  /** Número do evento ou sequência do Projudi, quando informado pela fonte. */
  sequence: number | null;
  /** Servidor ou sistema que lançou o ato; nunca é o responsável interno do escritório. */
  movedBy?: string | null;
  /** Complemento (e-SAJ: o texto em itálico sob o movimento). */
  detail: string | null;
  /** Instância do andamento; ausente é o 1º grau. */
  grade?: PublicGrade;
  /** Sistema do próprio ato, preservado também na conversão para o cadastro. */
  system?: PublicSystem;
};

/** Capa resumida da instância de recurso juntada ao processo do 1º grau (`appeal.ts`). */
export type PublicAppellate = {
  grade: AppealGrade;
  system: PublicSystem;
  /** Órgão julgador (câmara, turma) e relator, quando informados. */
  division: string | null;
  judge: string | null;
  classe: string | null;
  status: string | null;
  filedAt: string | null;
};

export type PublicProcess = {
  court: PublicCourt;
  system: PublicSystem;
  /** Número com a máscara CNJ. */
  number: string;
  digits: string;
  /** Autuação/distribuição: "aaaa-mm-ddThh:mm". */
  filedAt: string | null;
  /** Situação informada pelo portal ("MOVIMENTO", "Em andamento", "Cancelado"…). */
  status: string | null;
  /** Órgão julgador (eproc) ou "vara - foro" (e-SAJ). */
  division: string | null;
  judge: string | null;
  classe: string | null;
  /** Código da classe na tabela do CNJ, quando o portal informa ("11541 - Execução…", Projudi). */
  classCode?: number | null;
  /**
   * Assuntos, o principal primeiro; `path` traz os níveis acima (eproc), do mais específico, e
   * `code` o código do CNJ quando o portal informa (Projudi).
   */
  subjects: {
    name: string;
    path: string[];
    main: boolean;
    code?: number | null;
  }[];
  parties: PublicParty[];
  claimAmount: number | null;
  /** Do mais recente para o mais antigo. */
  movements: PublicMovement[];
  /** `false` quando o conector parou antes de ler todos os andamentos (teto de páginas). */
  movementsComplete: boolean;
  /** Por que a coleta ficou parcial, para o registro do conector. */
  partialReason?: string | null;
  /** e-SAJ: página em que a leitura parou (a do recurso, com `appellate`); a próxima coleta continua dela (`PublicQueryContext.resume`). */
  movementsCursor?: string | null;
  /**
   * A leitura parou no meio, sem cursor, por algo que costuma passar (página fora do ar, cursor recusado): a primeira carga
   * espera a próxima coleta, para os andamentos que faltam não virarem novidade.
   */
  movementsRetry?: boolean;
  /** Falha do recurso em andamento: `movements` traz só o 1º grau (`service.ts`). */
  appealError?: PublicCourtErrorCode | null;
  /** Instância da capa: ausente é o 1º grau (coletas gravadas antes do 2º grau). */
  grade?: PublicGrade;
  /** Recurso em andamento lido na mesma coleta: os andamentos dele entram em `movements` com `grade`. */
  appellate?: PublicAppellate | null;
};

export type PublicCourtErrorCode =
  /** Conector desligado no painel. */
  | 'DISABLED'
  /** Número de outro tribunal, de instância sem leitor ou inválido. */
  | 'NOT_SUPPORTED'
  /** O portal exige login; o coletor público não usa identidades particulares. */
  | 'AUTH_REQUIRED'
  | 'NOT_FOUND'
  /** O portal pediu CAPTCHA e a resolução automática está desligada ou sem 2Captcha. */
  | 'CAPTCHA_REQUIRED'
  /** O provedor não resolveu ou o tribunal recusou o código. */
  | 'CAPTCHA_FAILED'
  /** O portal (ou o firewall à frente dele) recusou o acesso deste servidor. */
  | 'BLOCKED'
  | 'RATE_LIMITED'
  | 'UNAVAILABLE'
  | 'TIMEOUT'
  /** A página mudou de formato (o conector não reconheceu o resultado). */
  | 'INVALID_RESPONSE'
  /** Erro do próprio Orvya ao ler a resposta: não diz nada do tribunal (fora do circuito). */
  | 'INTERNAL'
  | 'CIRCUIT_OPEN'
  | 'BUSY'
  | 'DAILY_LIMIT'
  /** Conta do Projudi: o SSO recusou CPF/senha ou o código TOTP (login automático suspenso). */
  | 'ACCOUNT_REFUSED'
  /** Conta do Projudi: o SSO pediu uma ação na conta (troca de senha, termo, segundo fator). */
  | 'ACCOUNT_ACTION'
  /** Conta do Projudi: login tentado há pouco; espera antes de tentar de novo. */
  | 'LOGIN_COOLDOWN'
  /** A sessão autenticada terminou no meio da consulta (o conector entra de novo uma vez). */
  | 'LOGIN_REQUIRED';

/** Mensagens objetivas do painel e do registro (sem códigos HTTP nem trechos da página). */
export const PUBLIC_ERROR_MESSAGES: Record<PublicCourtErrorCode, string> = {
  DISABLED: 'Consulta pública desativada no painel.',
  NOT_SUPPORTED: 'Número fora das instâncias lidas por este conector.',
  AUTH_REQUIRED: 'O portal exige autenticação para esta consulta pública.',
  NOT_FOUND: 'Processo não encontrado na consulta pública.',
  CAPTCHA_REQUIRED: 'O tribunal pediu CAPTCHA e a resolução automática está desligada.',
  CAPTCHA_FAILED: 'Não foi possível resolver o CAPTCHA do tribunal.',
  BLOCKED: 'O tribunal recusou o acesso a partir deste servidor.',
  RATE_LIMITED: 'O tribunal pediu uma pausa nas consultas.',
  UNAVAILABLE: 'Falha de conexão com o tribunal.',
  TIMEOUT: 'O tribunal demorou demais para responder.',
  INVALID_RESPONSE: 'A página do tribunal mudou de formato.',
  INTERNAL: 'Falha do Orvya ao ler a resposta do tribunal.',
  CIRCUIT_OPEN: 'Consultas pausadas após falhas seguidas do tribunal.',
  BUSY: 'Muitas consultas a este tribunal agora.',
  DAILY_LIMIT: 'Limite diário de consultas do conector atingido.',
  ACCOUNT_REFUSED:
    'O Projudi recusou o CPF/CNPJ e a senha ou o código TOTP da conta. Confira e salve de novo; o login automático fica suspenso até lá.',
  ACCOUNT_ACTION:
    'O Projudi pediu uma ação na conta (troca de senha, termo ou segundo fator). Entre uma vez pelo navegador, conclua o pedido e teste de novo.',
  LOGIN_COOLDOWN: 'Um login no Projudi foi tentado há pouco. Aguarde alguns minutos.',
  LOGIN_REQUIRED: 'A sessão do Projudi terminou.',
};

/**
 * "Não encontrado" do processo em segredo de justiça (a consulta mostra o número sem os dados):
 * mensagem própria no registro e na tela do processo, com o mesmo tratamento do `NOT_FOUND`.
 */
export const PUBLIC_SEALED_MESSAGE =
  'Processo em segredo de justiça: a consulta do tribunal não mostra os dados.';

/**
 * Andamentos sem data ou texto no meio de outros legíveis: os legíveis valem e a coleta fica parcial, com o motivo
 * devolvido (`null` sem nenhum ilegível). Mais ilegíveis que legíveis é mudança de formato, e a página é recusada.
 */
export function unreadableReason(read: number, unreadable: number, where = ''): string | null {
  if (!unreadable) return null;
  const reason = `${unreadable} ${unreadable === 1 ? 'andamento' : 'andamentos'} sem data ou texto${where && ` (${where})`}`;
  if (unreadable > read)
    throw new PublicCourtError('INVALID_RESPONSE', `A página do tribunal mudou de formato: ${reason}.`);
  return reason;
}

export class PublicCourtError extends Error {
  readonly code: PublicCourtErrorCode;
  /** Pausa sugerida (ms) antes de tentar de novo. */
  readonly retryAfterMs: number | null;
  constructor(
    code: PublicCourtErrorCode,
    message = PUBLIC_ERROR_MESSAGES[code],
    retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = 'PublicCourtError';
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
  /** Com a mensagem, que o JSON de um `Error` não leva: o motivo (segredo de justiça) sobrevive ao cache compartilhado. */
  toJSON() {
    return { code: this.code, message: this.message, retryAfterMs: this.retryAfterMs };
  }
}

/**
 * Falhas que contam no circuito do tribunal (indisponibilidade dele, não resultado da consulta):
 * "não encontrado", CAPTCHA desligado e limites do próprio Orvya não abrem o circuito.
 */
export const CIRCUIT_FAILURES: ReadonlySet<PublicCourtErrorCode> = new Set([
  'BLOCKED',
  'UNAVAILABLE',
  'TIMEOUT',
  'INVALID_RESPONSE',
  'RATE_LIMITED',
  'CAPTCHA_FAILED',
]);

/** Falhas só do sistema consultado: a consulta e o teste do painel passam aos outros sistemas do tribunal. */
export const SYSTEM_DOWN_CODES: ReadonlySet<PublicCourtErrorCode> = new Set(['BLOCKED', 'UNAVAILABLE', 'TIMEOUT']);

/** Desfecho do CAPTCHA numa consulta (vai para `PublicLookupEvent.captcha`). */
/** `REUSED`: o PJe-JT aceitou o token de um CAPTCHA anterior (decisão D2 do plano dos TRTs), sem custo. */
export type CaptchaTrace = 'NONE' | 'SOLVED' | 'FAILED' | 'SKIPPED' | 'REUSED';
