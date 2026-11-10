const key = 'orvya:plan-intent';
type Intent = { plan: string; cycle: 'MONTHLY' | 'YEARLY'; at: number };
/** Somente a escolha comercial, temporária e sem dados do cadastro. O checkout revalida a oferta. */
export function rememberPlanIntent(params: URLSearchParams) {
  const plan = params.get('plan'), cycle = params.get('cycle');
  if (!plan || !/^[a-zA-Z0-9_-]{1,100}$/.test(plan) || !['MONTHLY', 'YEARLY'].includes(cycle ?? '')) return;
  try { sessionStorage.setItem(key, JSON.stringify({ plan, cycle, at: Date.now() })); } catch { /* Cadastro segue disponível. */ }
}
export function planIntentTarget(fallback: string) { return fallback; }
export function rememberedPlanIntent(): Intent | null {
  try {
    const intent = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Intent | null;
    return intent && Date.now() - intent.at < 90 * 86400000 && /^[a-zA-Z0-9_-]{1,100}$/.test(intent.plan) && ['MONTHLY', 'YEARLY'].includes(intent.cycle) ? intent : null;
  } catch { return null; }
}
export function clearPlanIntent() { try { sessionStorage.removeItem(key); } catch { /* Sem armazenamento. */ } }
