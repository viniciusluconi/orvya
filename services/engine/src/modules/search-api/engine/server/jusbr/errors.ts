import { formatInTimeZone } from 'date-fns-tz';
import { APP_TIMEZONE } from '../../lib/dates';
import { CnjAccessError, CnjLimitError } from '../cnj/errors';
import { CnjNetworkError } from '../cnj/http';
import { isDatabaseUnavailable, logServerFailure } from '../securityLog';

/**
 * Erros da consulta de processos do JUS.BR, com código controlado (vai para o log por `errorCode`,
 * sem mensagem, token ou dado pessoal). `message` é o texto do painel; as telas dos escritórios
 * usam `jusbrUserMessage`, que não expõe detalhes da conta da plataforma.
 */

export type JusbrErrorCode =
  | 'NOT_CONFIGURED'
  | 'DISABLED'
  /** O SSO recusou CPF/senha ou o código TOTP: login automático suspenso até salvar ou testar. */
  | 'LOGIN_REFUSED'
  /** O SSO recusou o certificado digital (assinatura, cadeia ou titular sem cadastro): idem. */
  | 'CERTIFICATE_REFUSED'
  /** Certificado digital vencido: nenhum login é tentado até salvar outro. */
  | 'CERTIFICATE_EXPIRED'
  /** O SSO pediu o código do segundo fator e o painel não tem a chave TOTP: idem. */
  | 'TOTP_REQUIRED'
  /** O SSO pediu uma ação na conta (termo de adesão, troca de senha, cadastro do segundo fator). */
  | 'ACTION_REQUIRED'
  /** Login tentado há pouco: espera antes de tentar de novo (não insiste no SSO). */
  | 'LOGIN_COOLDOWN'
  | 'SSO_UNAVAILABLE'
  /** A API recusou o acesso: serviço suspenso até o teste do painel. */
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  /**
   * O portal recusou só esta consulta (403 da busca com a conta ainda com acesso, conferido pela
   * sondagem neutra): não suspende o serviço nem afeta os outros escritórios.
   */
  | 'REFUSED'
  | 'INVALID'
  /** Resposta acima do teto do Orvya (`MAX_JSON_BYTES`): não é repetida nem conta no circuito. */
  | 'TOO_LARGE'
  | 'PAUSED'
  | 'BUSY'
  | 'CIRCUIT_OPEN'
  | 'UNAVAILABLE';

const ADMIN_MESSAGES: Record<JusbrErrorCode, string> = {
  NOT_CONFIGURED:
    'Preencha e salve a conta (certificado digital, ou CPF, senha e chave TOTP) antes de testar.',
  DISABLED: 'A integração está desligada.',
  LOGIN_REFUSED:
    'O SSO do PJe recusou o CPF e a senha ou o código TOTP. Confira os dados da conta e salve de novo; o login automático fica suspenso até lá.',
  CERTIFICATE_REFUSED:
    'O SSO do PJe recusou o certificado digital. Confira se o titular entra com ele pelo navegador em portaldeservicos.pdpj.jus.br e salve de novo; o login automático fica suspenso até lá.',
  CERTIFICATE_EXPIRED: 'O certificado digital da conta venceu. Envie o certificado renovado e salve.',
  TOTP_REQUIRED:
    'O SSO do PJe pediu o código do segundo fator. Cadastre a chave TOTP da conta no card e salve; o login automático fica suspenso até lá.',
  ACTION_REQUIRED:
    'O SSO do PJe pediu uma ação na conta (termo, troca de senha ou segundo fator). Entre uma vez pelo navegador em portaldeservicos.pdpj.jus.br, conclua o pedido e teste de novo.',
  LOGIN_COOLDOWN: 'Um login foi tentado há pouco. Aguarde alguns minutos antes de testar de novo.',
  SSO_UNAVAILABLE: 'O SSO do PJe não respondeu ao login.',
  FORBIDDEN:
    'O JUS.BR recusou o acesso da conta. Confira no navegador se a conta foi bloqueada antes de testar de novo.',
  NOT_FOUND: 'Processo não encontrado no JUS.BR.',
  REFUSED: 'O JUS.BR recusou esta consulta; a conta continua com acesso.',
  INVALID: 'O JUS.BR recusou os parâmetros da consulta.',
  TOO_LARGE: 'A resposta do JUS.BR passou do tamanho máximo aceito pelo Orvya.',
  PAUSED: 'O JUS.BR pediu uma pausa nas consultas.',
  BUSY: 'Muitas consultas ao JUS.BR agora.',
  CIRCUIT_OPEN: 'O JUS.BR falhou várias vezes seguidas.',
  UNAVAILABLE: 'O JUS.BR não respondeu.',
};

export class JusbrError extends Error {
  readonly code: JusbrErrorCode;
  /** Pausa do limitador: quanto falta para retomar (ms). */
  readonly retryAfterMs: number | null;
  constructor(code: JusbrErrorCode, message = ADMIN_MESSAGES[code], retryAfterMs: number | null = null) {
    super(message);
    this.name = 'JusbrError';
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Limitador, rede e banco no formato do JUS.BR. */
export function toJusbrError(error: unknown): JusbrError {
  if (error instanceof JusbrError) return error;
  if (error instanceof CnjAccessError)
    return new JusbrError(
      'FORBIDDEN',
      `O JUS.BR recusou o acesso (HTTP ${error.status}). Confira no navegador se a conta foi bloqueada antes de testar de novo.`,
    );
  if (error instanceof CnjLimitError) {
    if (error.code === 'CIRCUIT_OPEN')
      return new JusbrError(
        'CIRCUIT_OPEN',
        `O JUS.BR falhou várias vezes seguidas. Novas consultas a partir das ${formatInTimeZone(new Date(Date.now() + error.retryAfterMs), APP_TIMEZONE, 'HH:mm')}.`,
        error.retryAfterMs,
      );
    return new JusbrError(error.code, ADMIN_MESSAGES[error.code], error.retryAfterMs);
  }
  if (error instanceof CnjNetworkError) return new JusbrError(error.tooLarge ? 'TOO_LARGE' : 'UNAVAILABLE');
  if (isDatabaseUnavailable(error)) {
    logServerFailure('jusbr:database', error);
    return new JusbrError('BUSY', ADMIN_MESSAGES.BUSY, 5_000);
  }
  return new JusbrError('UNAVAILABLE');
}

/** Texto das telas dos escritórios (sem detalhes da conta da plataforma). */
export function jusbrUserMessage(error: JusbrError): string {
  switch (error.code) {
    case 'NOT_FOUND':
      return 'Nenhum processo encontrado com este número no JUS.BR.';
    case 'INVALID':
      return 'O JUS.BR recusou os dados da busca. Confira os campos e tente de novo.';
    case 'REFUSED':
      return 'O JUS.BR não permitiu esta consulta (processo sigiloso ou busca recusada pelo portal). Confira os dados ou faça outra busca.';
    case 'TOO_LARGE':
      return 'A resposta do JUS.BR é grande demais para o Orvya. Consulte este processo no portal do JUS.BR.';
    case 'PAUSED':
    case 'BUSY':
    case 'LOGIN_COOLDOWN': {
      const seconds = Math.max(5, Math.ceil((error.retryAfterMs ?? 30_000) / 1000));
      return `Muitas consultas neste momento. Tente de novo em ${seconds} s.`;
    }
    case 'UNAVAILABLE':
    case 'SSO_UNAVAILABLE':
      return 'O JUS.BR não respondeu. Tente de novo em alguns minutos.';
    default:
      return 'Consulta indisponível no momento.';
  }
}
