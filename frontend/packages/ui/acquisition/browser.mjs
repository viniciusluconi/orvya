// Shared by the website and app. Advertising code runs only inside an isolated frame.
const endpoint = '/api/v1/public/acquisition';
let state = null, ready = Promise.resolve(), frame = null, frameReady = false, pending = [];
const sent = new Set();
const params = new URLSearchParams(globalThis.location?.search ?? '');
const publicPath = globalThis.location && /^\/(?:$|planos\/?$|signup\/?$|plataforma\/?$|recursos\/[a-z0-9-]+\/?$)/.test(location.pathname) ? location.pathname : '/';
let referrer = '';
try { referrer = new URL(globalThis.document?.referrer).origin; } catch {}
const initial = { landing: globalThis.location ? location.origin + publicPath : '', referrer };
for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
  const value = params.get(key);
  if (value && value.length <= 100 && /^[\p{L}\p{N} _.,:+/\-]*$/u.test(value)) initial[key] = value;
}
const fbclid = params.get('fbclid');
const intent = /^[a-zA-Z0-9_-]{1,100}$/.test(params.get('plan') ?? '') && ['MONTHLY', 'YEARLY'].includes(params.get('cycle')) ? { plan: params.get('plan'), cycle: params.get('cycle') } : undefined;
let csrfPending;
async function request(path = '', body) {
  const headers = { Accept: 'application/json' };
  if (body) {
    csrfPending ??= fetch(`${endpoint}/csrf`, { credentials: 'same-origin', signal: AbortSignal.timeout(5000) }).then(r => { if (!r.ok) throw Error(); return r.json(); }).finally(() => { csrfPending = null; });
    headers['X-CSRF-Token'] = (await csrfPending).csrfToken;
    headers['Content-Type'] = 'application/json';
  }
  const r = await fetch(endpoint + path, { method: body ? 'POST' : 'GET', credentials: 'same-origin', signal: AbortSignal.timeout(5000), headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!r.ok) throw Error('Preferências indisponíveis. Tente novamente.');
  return r.json();
}
function removeAdvertising() {
  frame?.remove(); frame = null; frameReady = false; pending = []; sent.clear();
  const hosts = location.hostname.split('.');
  for (const name of ['_fbp', '_fbc']) {
    document.cookie = `${name}=; Max-Age=0; Path=/`;
    for (let i = 0; i < hosts.length - 1; i++) document.cookie = `${name}=; Max-Age=0; Path=/; Domain=${hosts.slice(i).join('.')}`;
  }
}
function flush() {
  if (!state?.consent.marketing || !frameReady) return;
  for (const receipt of pending.splice(0)) {
    if (sent.has(receipt.event_id)) continue;
    frame.contentWindow.postMessage({ type: 'conversion', pixelId: state.pixelId, externalId: state.externalId, receipt }, '*');
    sent.add(receipt.event_id);
  }
}
export function trackConversions(receipts = []) {
  if (!state?.consent.marketing || !/^\d+$/.test(state.pixelId ?? '')) return;
  pending.push(...receipts.filter(r => r.marketingAllowed !== false && ['CompleteRegistration', 'StartTrial', 'Purchase'].includes(r.event_name) && typeof r.event_id === 'string'));
  if (!frame) {
    frame = document.createElement('iframe'); frame.hidden = true; frame.title = 'Medição consentida'; frame.sandbox = 'allow-scripts'; frame.referrerPolicy = 'no-referrer'; frame.src = '/acquisition-pixel.html';
    document.body.append(frame);
  }
  flush();
}
export async function acquisitionStage(stage) {
  await ready;
  if (state?.consent.analytics) await request('/stage', { stage }).catch(() => {});
}
export async function prepareAcquisition() { await ready; }
export function acquisitionIntent() { return state?.intent ?? intent ?? null; }
export function initializeAcquisition({ surface = 'website' } = {}) {
  if (document.getElementById('orvya-consent')) return ready;
  const panel = document.createElement('aside'); panel.id = 'orvya-consent'; panel.className = 'orvya-consent'; panel.hidden = true;
  panel.dataset.surface = surface;
  panel.setAttribute('aria-labelledby', 'orvya-consent-title');
  panel.innerHTML = `
    <div class="orvya-consent-copy">
      <div class="orvya-consent-heading"><strong id="orvya-consent-title">Privacidade no Orvya</strong><button type="button" class="orvya-consent-close" data-close aria-label="Fechar preferências de privacidade" hidden>×</button></div>
      <p>Usamos cookies para acesso e segurança. Análise de cadastro e marketing são opcionais. Você decide.</p>
    </div>
    <div id="orvya-consent-details" class="orvya-consent-details" hidden>
      <p>Suas escolhas valem no site e no aplicativo por até 90 dias. Você pode alterá-las na Política de Privacidade. Não enviamos conteúdo jurídico.</p>
      <div class="orvya-consent-essential"><span>Necessários<small>Mantêm o acesso e a segurança.</small></span><span class="orvya-consent-badge">Sempre ativos</span></div>
      <label><span>Análise do percurso de cadastro<small>Ajuda a entender as etapas do cadastro.</small></span><input type="checkbox" name="analytics" role="switch"></label>
      <label><span>Marketing<small>Meta Pixel e conversões de cadastro e contratação.</small></span><input type="checkbox" name="marketing" role="switch"></label>
    </div>
    <div class="orvya-consent-actions"><button type="button" data-choice="reject">Recusar opcionais</button><button type="button" data-choice="accept">Aceitar opcionais</button><button type="button" data-choice="save" hidden>Salvar escolhas</button></div>
    <div class="orvya-consent-footer"><button type="button" data-customize aria-expanded="false" aria-controls="orvya-consent-details">Personalizar</button><a href="/privacidade">Política de privacidade</a></div>
    <p class="orvya-consent-status" role="status" aria-live="polite"></p>`;
  document.body.append(panel);
  // The app keeps this entry point in the privacy page instead of a floating widget.
  let reopen = null;
  if (surface === 'website') {
    reopen = document.createElement('button'); reopen.className = 'orvya-privacy-open'; reopen.textContent = 'Privacidade'; reopen.type = 'button'; reopen.hidden = true; document.body.append(reopen);
  }
  let returnFocus = null, explicitOpen = false;
  const customize = panel.querySelector('[data-customize]');
  const details = panel.querySelector('.orvya-consent-details');
  const setDetails = expanded => {
    details.hidden = !expanded;
    customize.setAttribute('aria-expanded', String(expanded));
    customize.textContent = expanded ? 'Voltar' : 'Personalizar';
    panel.querySelector('[data-choice=accept]').hidden = expanded;
    panel.querySelector('[data-choice=save]').hidden = !expanded;
  };
  const close = () => {
    panel.hidden = true;
    explicitOpen = false;
    if (reopen) reopen.hidden = false;
    if (returnFocus?.isConnected) returnFocus.focus();
    else if (panel.contains(document.activeElement)) document.activeElement.blur();
    returnFocus = null;
  };
  const open = (trigger = null) => {
    explicitOpen = !!trigger;
    returnFocus = trigger;
    setDetails(!!trigger);
    panel.hidden = false;
    if (reopen) reopen.hidden = true;
    panel.querySelector('[data-close]').hidden = !state?.decided;
    panel.querySelector('[role=status]').textContent = '';
    panel.querySelector('[name=analytics]').checked = !!state?.consent.analytics;
    panel.querySelector('[name=marketing]').checked = !!state?.consent.marketing;
    if (trigger) panel.querySelector('[data-close]:not([hidden]), [name=analytics]').focus();
  };
  customize.addEventListener('click', () => setDetails(details.hidden));
  panel.querySelector('[data-close]').addEventListener('click', close);
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && state?.decided && !busy) { event.preventDefault(); close(); }
  });
  reopen?.addEventListener('click', () => open(reopen));
  // Delegation also handles the privacy page mounted later by the app router.
  document.addEventListener('click', event => {
    const trigger = event.target instanceof Element ? event.target.closest('[data-cookie-settings]') : null;
    if (trigger && !busy) { event.preventDefault(); open(trigger); }
  });
  const touch = consent => ({ ...initial, ...(consent.marketing && /^fb\.1\.\d{10,13}\.\d+$/.test(document.cookie.split('; ').find(c => c.startsWith('_fbp='))?.slice(5) ?? '') ? { fbp: document.cookie.split('; ').find(c => c.startsWith('_fbp='))?.slice(5) } : {}), ...(consent.marketing && fbclid && /^[A-Za-z0-9_-]{1,200}$/.test(fbclid) ? { fbc: `fb.1.${Date.now()}.${fbclid}` } : {}) });
  let busy = false;
  for (const button of panel.querySelectorAll('[data-choice]')) button.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    const choice = button.dataset.choice;
    const consent = { analytics: choice === 'accept' || choice === 'save' && panel.querySelector('[name=analytics]').checked, marketing: choice === 'accept' || choice === 'save' && panel.querySelector('[name=marketing]').checked };
    if (!consent.marketing) { if (state) state.consent.marketing = false; removeAdvertising(); }
    panel.querySelector('[role=status]').textContent = 'Salvando…';
    panel.querySelectorAll('button').forEach(b => { b.disabled = true; });
    try {
      state = await request('', { consent, touch: touch(consent), intent });
      close(); panel.querySelector('[role=status]').textContent = '';
      if (location.pathname === '/signup') void acquisitionStage('START');
    } catch (error) { panel.querySelector('[role=status]').textContent = error.message; }
    finally { busy = false; panel.querySelectorAll('button').forEach(b => { b.disabled = false; }); }
  });
  ready = (async () => {
    state = await request();
    if (state || intent) {
      const consent = state?.consent ?? { analytics: false, marketing: false };
      const hadChoice = !!state?.decided;
      state = await request('', { consent, decided: hadChoice, touch: touch(consent), intent });
      if (!hadChoice) open();
    } else open();
    if (state?.decided && !explicitOpen) close();
    if (location.pathname === '/signup') void acquisitionStage('START');
  })().catch(() => { open(); });
  window.addEventListener('message', event => {
    if (event.source === frame?.contentWindow && event.data?.type === 'orvya-pixel-ready') { frameReady = true; flush(); }
  });
  window.addEventListener('focus', async () => {
    try { state = await request(); if (!state?.consent.marketing) removeAdvertising(); if (state?.decided && !explicitOpen && !busy) close(); } catch { removeAdvertising(); }
  });
  // Revocation in a second tab/subdomain is checked even while this tab remains open.
  setInterval(async () => { if (frame) try { state = await request(); if (!state?.consent.marketing) removeAdvertising(); } catch { removeAdvertising(); } }, 10000);
  return ready;
}
