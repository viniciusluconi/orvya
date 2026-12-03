import { SEARCH_POLICY } from '../searchPolicy';

/**
 * Política da conta compartilhada; não representa um limite publicado pelo portal (não há um).
 * `intervalMs` é o intervalo inicial da conta e o fixo do modo "Conservador" (padrão). No modo
 * "Adaptativo" (opcional, `pace` do painel), o limitador (`src/server/cnj/rate-limiter.ts`) encurta o
 * intervalo em 15% a cada `adaptiveSuccesses` respostas seguidas sem recusa, até `minIntervalMs`, e o
 * dobra na recusa: 429, ou `refusalBurst` recusas de consulta (403 com a conta ativa) em
 * `refusalWindowMs`, que pausam a plataforma por `refusalPauseMs` e seguram o intervalo maior por
 * `refusalSlowMs`. O intervalo da recusa (× `floorFactor`) vira piso por `floorMs`, para o ritmo não
 * voltar à faixa recusada. Sessões adicionais dividem o mesmo ritmo global, sem multiplicá-lo.
 * O piso de 3 s é uma escolha técnica, não uma capacidade autorizada ou comprovada pelo CNJ.
 * Um 403 não comprova excesso: a redução após uma sequência de recusas é apenas conservadora.
 */
export const JUSBR_TIMING = {
  intervalMs: SEARCH_POLICY.intervalMs,
  minIntervalMs: SEARCH_POLICY.intervalMs,
  maxIntervalMs: 60_000,
  adaptiveSuccesses: 10,
  adaptiveDecrease: 0.85,
  floorFactor: 1.25,
  floorMs: 48 * 60 * 60_000,
  refusalBurst: 3,
  refusalWindowMs: 10 * 60_000,
  refusalPauseMs: 2 * 60_000,
  refusalSlowMs: 30 * 60_000,
  maxSessionLanes: SEARCH_POLICY.concurrency,
  /** Contas (conexões) da plataforma no JUS.BR: as consultas se revezam entre elas. */
  maxConnections: 2,
  /** Menor espaço entre os logins de duas sessões diferentes (cada login avisa o titular). */
  laneLoginGapMs: 2 * 60_000,
  jitterMs: 0,
  queueWaitMs: 30_000,
  monitorTickMs: 60_000,
  retryBaseMs: 15 * 60_000,
  retryMaxMs: 6 * 60 * 60_000,
  refusalRetryMs: 24 * 60 * 60_000,
  ratePauseMaxMs: 6 * 60 * 60_000,
  penaltyMs: 24 * 60 * 60_000,
  circuitFailures: 3,
  circuitOpenMs: 15 * 60_000,
  loginCooldownMs: 15 * 60_000,
  ssoRetryMs: 2 * 60_000,
  /**
   * Suspensão por 401 repetido da API (`FORBIDDEN`): depois deste prazo, uma consulta tenta de novo
   * sozinha. Antes, a integração ficava parada até o "Testar" do painel.
   */
  forbiddenRetryMs: 30 * 60_000,
  /**
   * Recusa do certificado digital no login (`CERTIFICATE_REFUSED`): depois deste prazo, uma consulta
   * tenta o login de novo sozinha (no máximo 4 por dia). O SSO também devolve erro passageiro no
   * recurso do certificado, e a suspensão sem prazo deixou o JUS.BR parado de 24/11 a 02/12/2026.
   */
  certificateRetryMs: 6 * 60 * 60_000,
  /**
   * Menor espaço, por sessão, entre logins forçados por um token renovado e recusado: cada login avisa
   * o titular, e o limite impede repeti-los a cada `forbiddenRetryMs` se a recusa não for da sessão.
   */
  forcedLoginMs: 6 * 60 * 60_000,
  dailyJitterMs: 10 * 60_000,
} as const;
