import { resetHttpAgent } from '../cnj/http';
import { reportService } from '../heartbeat';
import type { TestResult } from '../storage';
import { requireJusbrAccount } from './config';
import { toJusbrError } from './errors';
import { jusbrAccountProbe } from './http';
import { quotaUsage } from './quota';
import { forgetJusbrToken, jusbrSessionStatus, LANE_STRIDE } from './session';

/**
 * Painel › API Buscas › JUS.BR (`/admin/api-buscas/jusbr`): "Testar" (login, quando preciso, e a
 * leitura dos dados da conta na API, no molde do `testDjen`), "Reiniciar serviço" e os dados do
 * card. O teste é a sondagem explícita do administrador: vale com a integração desligada e, com
 * sucesso, retira a suspensão por recusa (login ou acesso). Com o token ainda válido, não faz
 * login de novo.
 */

export async function testJusbr(): Promise<TestResult> {
  try {
    const config = await requireJusbrAccount({ allowDisabled: true });
    // Dados da própria conta, como o portal faz ao abrir: confere login e acesso à API sem
    // consultar processo (a mesma sondagem que confirma o 403 da busca).
    await jusbrAccountProbe({ priority: 'HIGH', waitPause: false, diagnostic: true });
    const session = await jusbrSessionStatus();
    await reportService('JUSBR', true, null, { force: true });
    const first = session.expiresAt ? 'Login e acesso ao JUS.BR funcionando.' : 'Acesso ao JUS.BR funcionando.';
    if (!config.accounts[1]) return { ok: true, message: first };
    // Conexão 2: a mesma sondagem na primeira vaga dela. A falha não muda o card do serviço (as
    // consultas seguem pela conexão 1), só a mensagem do teste.
    try {
      await jusbrAccountProbe({ priority: 'HIGH', waitPause: false, diagnostic: true, lane: LANE_STRIDE });
      return { ok: true, message: `Conexão 1 e conexão 2 funcionando.` };
    } catch (error) {
      return { ok: false, message: `Conexão 1 funcionando. Conexão 2: ${toJusbrError(error).message}` };
    }
  } catch (error) {
    const failure = toJusbrError(error);
    const transient =
      failure.code === 'PAUSED' || failure.code === 'BUSY' || failure.code === 'LOGIN_COOLDOWN';
    if (!transient) await reportService('JUSBR', false, failure.message);
    return { ok: false, message: failure.message, transient };
  }
}

/** "Reiniciar serviço": conexões novas e o token em memória descartado; o login e as pausas continuam. */
export function resetJusbrClient(): void {
  resetHttpAgent('JUSBR');
  forgetJusbrToken();
}

/** Dados do card: sessão (sem tokens) e consultas de hoje. */
export async function jusbrPanelInfo() {
  const [session, usage] = await Promise.all([
    jusbrSessionStatus(),
    quotaUsage().catch(() => ({ today: 0, offices: 0 })),
  ]);
  return { session, usage };
}
