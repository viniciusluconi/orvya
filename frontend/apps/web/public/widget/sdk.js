/*
 * SDK do widget das caixas de website do Orvya (port do SDK do Chatwoot, app/javascript/sdk). O site cola o script da
 * caixa, que carrega este arquivo e chama window.orvyaSDK.run({ websiteToken, baseUrl }). O SDK cria o botão flutuante
 * e o iframe com a página do widget (servida pelo próprio Orvya, em `${baseUrl}/widget`) e expõe window.$orvya:
 *
 *   $orvya.toggle('open' | 'close')            abre ou fecha a janela (sem argumento, alterna)
 *   $orvya.setUser(identifier, { name, email, phone, identifierHash })
 *   $orvya.setCustomAttributes({ plano: 'Pro' })
 *   $orvya.setLocale('pt-BR')
 *   $orvya.toggleBubbleVisibility('show' | 'hide')
 *   $orvya.reset()                             esquece o visitante (ao sair da conta no site)
 *
 * Eventos na janela do site: orvya:ready, orvya:on-message e orvya:error (como chatwoot:ready etc.). O token do
 * visitante fica num cookie do site (orvya_widget_<token da caixa>, 1 ano), assim a conversa continua entre as páginas.
 * Opções em window.orvyaSettings antes do script: { position, launcherTitle, hideMessageBubble, locale }.
 */
(function () {
  'use strict';
  if (window.orvyaSDK) return;

  var PREFIX = 'orvya-widget:';
  var state = { open: false, ready: false, queue: [], unread: 0 };

  function cookieName() {
    return 'orvya_widget_' + window.$orvya.websiteToken;
  }

  function readCookie(name) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/[.$?*|{}()[\]\\/+^]/g, '\\$&') + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : null;
  }

  function baseDomain() {
    var d = window.$orvya.baseDomain;
    return d ? '; domain=' + d : '';
  }

  function writeCookie(name, value) {
    var secure = location.protocol === 'https:' ? '; Secure' : '';
    if (value) document.cookie = name + '=' + encodeURIComponent(value) + '; path=/; max-age=31536000; SameSite=Lax' + secure + baseDomain();
    else document.cookie = name + '=; path=/; max-age=0' + baseDomain();
  }

  function dispatch(name, detail) {
    var event;
    try {
      event = new CustomEvent('orvya:' + name, { detail: detail });
    } catch (e) {
      event = document.createEvent('CustomEvent');
      event.initCustomEvent('orvya:' + name, false, false, detail);
    }
    window.dispatchEvent(event);
  }

  function frame() {
    return document.getElementById('orvya_live_chat_widget');
  }

  function send(event, payload) {
    var f = frame();
    if (!f || !state.ready) {
      state.queue.push([event, payload]);
      return;
    }
    var origin = new URL(window.$orvya.baseUrl).origin;
    f.contentWindow.postMessage(PREFIX + JSON.stringify(Object.assign({ event: event }, payload || {})), origin);
  }

  function css() {
    var s = window.$orvya;
    var side = s.position === 'left' ? 'left' : 'right';
    return [
      '.orvya-widget-holder{position:fixed;z-index:2147483000;bottom:104px;' + side + ':20px;width:400px;height:calc(100% - 128px);max-height:640px;border-radius:16px;overflow:hidden;box-shadow:0 12px 48px rgba(0,0,0,.18);opacity:0;transform:translateY(16px);pointer-events:none;transition:opacity .2s ease,transform .2s ease;background:transparent}',
      '.orvya-widget-holder.orvya--open{opacity:1;transform:none;pointer-events:auto}',
      '.orvya-widget-holder iframe{border:0;width:100%;height:100%;color-scheme:normal}',
      '.orvya-bubble{position:fixed;z-index:2147483000;bottom:20px;' + side + ':20px;height:64px;min-width:64px;border-radius:32px;border:0;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;padding:0 20px;color:#fff;font:600 15px/1 system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.2);transition:transform .15s ease}',
      '.orvya-bubble:hover{transform:scale(1.05)}',
      '.orvya-bubble.orvya--round{width:64px;padding:0}',
      '.orvya-bubble svg{width:26px;height:26px;fill:currentColor;flex:none}',
      '.orvya-bubble .orvya-dot{position:absolute;top:4px;' + (side === 'left' ? 'right' : 'right') + ':4px;width:14px;height:14px;border-radius:7px;background:#e5484d;border:2px solid #fff;display:none}',
      '.orvya-bubble.orvya--unread .orvya-dot{display:block}',
      '.orvya-hidden{display:none!important}',
      '@media (max-width:668px){.orvya-widget-holder{inset:0;width:100%;height:100%;max-height:none;border-radius:0;bottom:0}.orvya-widget-holder.orvya--open~.orvya-bubble{display:none}}',
    ].join('\n');
  }

  var CHAT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3C6.48 3 2 6.94 2 11.8c0 2.48 1.17 4.72 3.06 6.32L4.3 21.4a.6.6 0 0 0 .84.66l3.86-1.88c.95.24 1.96.37 3 .37 5.52 0 10-3.94 10-8.8S17.52 3 12 3Z"/></svg>';
  var CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.3 5.7a1 1 0 0 0-1.4 0L12 10.6 7.1 5.7a1 1 0 0 0-1.4 1.4l4.9 4.9-4.9 4.9a1 1 0 1 0 1.4 1.4l4.9-4.9 4.9 4.9a1 1 0 0 0 1.4-1.4L13.4 12l4.9-4.9a1 1 0 0 0 0-1.4Z"/></svg>';

  function lighter(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return false;
    var n = parseInt(m[1], 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (r * 299 + g * 587 + b * 114) / 1000 > 186;
  }

  function renderBubble() {
    var s = window.$orvya;
    var bubble = s.bubble;
    var expanded = s.launcher === 'expanded_bubble' && !state.open;
    bubble.className = 'orvya-bubble' + (expanded ? '' : ' orvya--round') + (state.unread && !state.open ? ' orvya--unread' : '') + (s.hideMessageBubble ? ' orvya-hidden' : '');
    bubble.style.background = s.color || '#1f93ff';
    bubble.style.color = lighter(s.color) ? '#1f2d3d' : '#fff';
    bubble.innerHTML = (state.open ? CLOSE : CHAT) + (expanded ? '<span>' + escapeHtml(s.launcherTitle || 'Fale conosco') + '</span>' : '') + '<span class="orvya-dot"></span>';
    bubble.setAttribute('aria-label', state.open ? 'Fechar o chat' : s.launcherTitle || 'Abrir o chat');
    bubble.setAttribute('aria-expanded', String(state.open));
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function toggle(next) {
    var open = next === 'open' ? true : next === 'close' ? false : !state.open;
    if (open === state.open) return;
    state.open = open;
    if (open) state.unread = 0;
    window.$orvya.holder.classList.toggle('orvya--open', open);
    renderBubble();
    send('toggle-open', { isOpen: open });
  }

  var events = {
    loaded: function (m) {
      state.ready = true;
      var s = window.$orvya;
      s.color = m.color || s.color;
      s.launcher = m.launcher || s.launcher;
      if (!window.orvyaSettings || !window.orvyaSettings.position) s.position = m.position || s.position;
      if (!window.orvyaSettings || !window.orvyaSettings.launcherTitle) s.launcherTitle = m.launcherTitle || s.launcherTitle;
      var style = document.getElementById('orvya-widget-css');
      if (style) style.textContent = css();
      renderBubble();
      s.hasLoaded = true;
      var queue = state.queue.splice(0);
      queue.forEach(function (q) {
        send(q[0], q[1]);
      });
      send('config-set', { locale: s.locale, page: location.href, isMobile: window.matchMedia('(max-width: 668px)').matches });
      if (s.user) send('set-user', s.user);
      if (s.customAttributes) send('set-custom-attributes', { customAttributes: s.customAttributes });
      if (!s.resetTriggered) dispatch('ready');
    },
    visitor: function (m) {
      writeCookie(cookieName(), m.token || null);
    },
    message: function (m) {
      if (!state.open) {
        state.unread += 1;
        renderBubble();
      }
      dispatch('on-message', m.data);
    },
    error: function (m) {
      dispatch('error', m.data);
    },
    close: function () {
      toggle('close');
    },
  };

  function listen() {
    window.addEventListener('message', function (e) {
      var origin = new URL(window.$orvya.baseUrl).origin;
      if (e.origin !== origin || typeof e.data !== 'string' || e.data.indexOf(PREFIX) !== 0) return;
      var message;
      try {
        message = JSON.parse(e.data.slice(PREFIX.length));
      } catch (err) {
        return;
      }
      if (typeof events[message.event] === 'function') events[message.event](message);
    });
    var last = location.href;
    setInterval(function () {
      if (location.href !== last) {
        last = location.href;
        send('change-url', { page: last });
      }
    }, 1000);
  }

  function createFrame() {
    var s = window.$orvya;
    if (frame()) return;
    var style = document.createElement('style');
    style.id = 'orvya-widget-css';
    style.textContent = css();
    document.head.appendChild(style);

    var holder = document.createElement('div');
    holder.className = 'orvya-widget-holder';
    holder.id = 'orvya-widget-holder';
    holder.setAttribute('data-turbo-permanent', 'true');
    var iframe = document.createElement('iframe');
    var url = s.baseUrl + '/widget?websiteToken=' + encodeURIComponent(s.websiteToken);
    var token = readCookie(cookieName());
    if (token) url += '&token=' + encodeURIComponent(token);
    if (s.locale) url += '&locale=' + encodeURIComponent(s.locale);
    iframe.src = url;
    iframe.id = 'orvya_live_chat_widget';
    iframe.title = 'Chat';
    iframe.allow = 'clipboard-write; fullscreen';
    holder.appendChild(iframe);

    var bubble = document.createElement('button');
    bubble.type = 'button';
    bubble.addEventListener('click', function () {
      toggle();
    });
    s.holder = holder;
    s.bubble = bubble;
    renderBubble();
    document.body.appendChild(holder);
    document.body.appendChild(bubble);
    listen();
  }

  window.orvyaSDK = {
    run: function (options) {
      if (window.$orvya && window.$orvya.hasLoaded) return;
      var settings = window.orvyaSettings || {};
      var baseUrl = String(options.baseUrl || '').replace(/\/+$/, '');
      window.$orvya = {
        baseUrl: baseUrl,
        websiteToken: options.websiteToken,
        baseDomain: settings.baseDomain,
        position: settings.position === 'left' ? 'left' : 'right',
        launcherTitle: settings.launcherTitle || '',
        launcher: 'standard',
        hideMessageBubble: !!settings.hideMessageBubble,
        locale: settings.locale || document.documentElement.lang || navigator.language || 'pt-BR',
        color: '#1f93ff',
        hasLoaded: false,
        resetTriggered: false,
        user: null,
        customAttributes: null,
        toggle: function (next) {
          toggle(next);
        },
        toggleBubbleVisibility: function (visibility) {
          window.$orvya.hideMessageBubble = visibility === 'hide' ? true : visibility === 'show' ? false : !window.$orvya.hideMessageBubble;
          renderBubble();
        },
        setUser: function (identifier, user) {
          if (typeof identifier !== 'string' && typeof identifier !== 'number') throw new Error('Informe o identificador do usuário.');
          user = user || {};
          var payload = { identifier: String(identifier), name: user.name || null, email: user.email || null, phone: user.phone || user.phone_number || null, identifierHash: user.identifierHash || user.identifier_hash || null };
          var key = 'orvya_user_' + window.$orvya.websiteToken;
          var fingerprint = JSON.stringify(payload);
          window.$orvya.user = payload;
          if (readCookie(key) === fingerprint && window.$orvya.hasLoaded) return;
          writeCookie(key, fingerprint);
          send('set-user', payload);
        },
        setCustomAttributes: function (attributes) {
          if (!attributes || typeof attributes !== 'object') throw new Error('Informe os atributos.');
          window.$orvya.customAttributes = Object.assign({}, window.$orvya.customAttributes || {}, attributes);
          send('set-custom-attributes', { customAttributes: window.$orvya.customAttributes });
        },
        setLocale: function (locale) {
          window.$orvya.locale = locale || 'pt-BR';
          send('set-locale', { locale: window.$orvya.locale });
        },
        reset: function () {
          if (state.open) toggle('close');
          writeCookie(cookieName(), null);
          writeCookie('orvya_user_' + window.$orvya.websiteToken, null);
          window.$orvya.user = null;
          window.$orvya.customAttributes = null;
          window.$orvya.resetTriggered = true;
          state.unread = 0;
          var f = frame();
          if (f) {
            state.ready = false;
            f.src = window.$orvya.baseUrl + '/widget?websiteToken=' + encodeURIComponent(window.$orvya.websiteToken);
          }
        },
      };
      if (document.body) createFrame();
      else document.addEventListener('DOMContentLoaded', createFrame);
    },
  };
})();
