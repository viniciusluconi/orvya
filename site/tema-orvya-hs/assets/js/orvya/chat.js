// Chat de atendimento do site (Libredesk, atende.orvya.net).
// O serviço de atendimento grava cookies e recebe o endereço da página assim que carrega. Por isso o site mostra só o
// botão, igual ao do atendimento, e busca o serviço no clique; quem já conversou neste navegador volta à conversa.
(() => {
  if (window.__orvyaChatLoaded) return;
  window.__orvyaChatLoaded = true;

  const BASE = 'https://atende.orvya.net';
  const INBOX = '914bdb19-bffc-411f-9a63-10e20dcc1746';

  // O aviso de cookies informa a própria altura em --notice-space, e a barra fixa das campanhas, em --cta-space: o botão
  // do chat (e a janela, no computador) fica acima do que estiver na tela. Sem eles, vale a posição padrão do widget (20px).
  const lift = 'max(20px,calc(var(--notice-space,0px) + 8px),calc(var(--cta-space,0px) + 8px))';
  const style = document.createElement('style');
  style.textContent =
    `div:has(> [aria-controls^="libredesk-widget-"]){bottom:${lift}!important}` +
    `@media (min-width:601px){iframe[id^="libredesk-widget-"]{bottom:calc(${lift} + 72px)!important}}` +
    `.orvya-chat{position:fixed;right:20px;bottom:${lift};z-index:9998;display:flex;align-items:center;gap:12px}` +
    '.orvya-chat__button{width:48px;height:48px;padding:0;border:0;border-radius:50%;background:#2781f6;color:#fff;' +
    'display:grid;place-items:center;cursor:pointer}' +
    '.orvya-chat__button:focus-visible{outline:3px solid #0b1f3a;outline-offset:3px}' +
    '.orvya-chat__button[aria-busy]{opacity:.7;cursor:progress}' +
    '.orvya-chat__error{margin:0;max-width:260px;padding:12px 14px;border-radius:12px;background:#fff;color:#0b1f3a;' +
    'font-size:14px;line-height:1.4;box-shadow:0 4px 16px rgba(9,14,21,.16)}' +
    '@media print{.orvya-chat,div:has(> [aria-controls^="libredesk-widget-"]),iframe[id^="libredesk-widget-"]{display:none!important}}';
  document.head.append(style);

  const box = document.createElement('div');
  box.className = 'orvya-chat';
  box.innerHTML =
    '<button class="orvya-chat__button" type="button" data-chat-open aria-label="Abrir o chat de atendimento">' +
    '<svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" ' +
    'd="M8 3h9a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H9.4l-4.3 3.2A.7.7 0 0 1 4 21.6V7a4 4 0 0 1 4-4z"/></svg></button>';
  const button = box.firstElementChild;
  document.body.append(box);

  let loading = false;
  let wanted = false; // a pessoa clicou, inclusive durante a carga silenciosa
  let timer;
  let current; // tentativa em andamento: a falha de uma anterior não a derruba

  /** Libera o botão. Só avisa quem pediu o chat: na volta de quem já conversou, a carga é silenciosa. */
  function fail(script) {
    const warn = wanted;
    loading = false;
    wanted = false;
    script.remove();
    button.removeAttribute('aria-busy');
    if (!warn || box.querySelector('[data-chat-error]')) return;
    const note = document.createElement('p');
    note.className = 'orvya-chat__error';
    note.dataset.chatError = '';
    note.setAttribute('role', 'status');
    note.innerHTML = 'O chat não abriu. Tente de novo ou <a href="/contato/">fale com a equipe</a>.';
    box.prepend(note);
  }

  /** Busca o atendimento. Com `open`, abre a janela assim que der; o botão daqui sai quando o do atendimento aparece. */
  function load(open) {
    wanted ||= open;
    if (loading) return;
    loading = true;
    button.setAttribute('aria-busy', 'true');
    box.querySelector('[data-chat-error]')?.remove();
    window.LibredeskSettings = { baseURL: BASE, inboxID: INBOX };
    const script = document.createElement('script');
    script.src = `${BASE}/widget.js`;
    script.async = true;
    current = script;
    script.addEventListener('error', () => {
      if (current !== script) return;
      clearInterval(timer);
      fail(script);
    });
    if (!window.__libredeskWidgetLoaded) document.head.append(script);
    else if (!window.Libredesk?.iframe) window.Libredesk?.init(); // nova tentativa depois de uma falha do serviço

    let shown = false;
    let tries = 0;
    clearInterval(timer);
    timer = setInterval(() => {
      const widget = window.Libredesk;
      if (widget?.iframe && wanted && !shown) {
        shown = true;
        widget.show();
      }
      if (widget?.widgetLoaded) {
        clearInterval(timer);
        box.remove();
      } else if (++tries === 200) {
        fail(script); // segue atento: se o atendimento chegar depois, o botão e o aviso daqui saem
      }
    }, 100);
  }

  button.addEventListener('click', () => load(true));
  if (new RegExp(`(?:^|; )libredesk-(?:session|visitor)-${INBOX}=`).test(document.cookie)) load(false);
})();
