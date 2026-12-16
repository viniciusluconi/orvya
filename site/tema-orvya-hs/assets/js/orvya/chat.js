// Chat de atendimento do site (Libredesk, atende.orvya.net).
(() => {
  if (window.__orvyaChatLoaded) return;
  window.__orvyaChatLoaded = true;

  // O aviso de cookies informa a própria altura em --notice-space: o botão do chat (e a janela, no computador)
  // fica acima dele enquanto o aviso estiver na tela. Sem aviso, vale a posição padrão do widget (20px).
  const lift = 'max(20px,calc(var(--notice-space,0px) + 8px))';
  const style = document.createElement('style');
  style.textContent =
    `div:has(> [aria-controls^="libredesk-widget-"]){bottom:${lift}!important}` +
    `@media (min-width:601px){iframe[id^="libredesk-widget-"]{bottom:calc(${lift} + 72px)!important}}` +
    '@media print{div:has(> [aria-controls^="libredesk-widget-"]),iframe[id^="libredesk-widget-"]{display:none!important}}';
  document.head.append(style);

  window.LibredeskSettings = {
    baseURL: 'https://atende.orvya.net',
    inboxID: '914bdb19-bffc-411f-9a63-10e20dcc1746'
  };
  const script = document.createElement('script');
  script.src = 'https://atende.orvya.net/widget.js';
  script.async = true;
  document.head.append(script);
})();
