/* Orvya TR: interações do tema (header, mega menu, gaveta, animações, abas, acordeão e sumário). */
(function () {
  'use strict';

  var doc = document.documentElement;
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  var desktop = window.matchMedia('(min-width: 1100px)');
  var header = document.querySelector('[data-tr-header]');
  var overlay = document.querySelector('[data-tr-overlay]');
  var nav = document.querySelector('[data-tr-nav]');
  var burger = document.querySelector('[data-tr-burger]');

  /* ---------- Header: recolhe a barra superior ao rolar ---------- */
  if (header) {
    var ticking = false;
    var onScroll = function () {
      header.classList.toggle('is-scrolled', window.scrollY > 12);
      ticking = false;
    };
    window.addEventListener('scroll', function () {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(onScroll);
      }
    }, { passive: true });
    onScroll();
  }

  /* ---------- Mega menu ---------- */
  var megaItems = Array.prototype.slice.call(document.querySelectorAll('.tr-nav__item--mega'));
  var openItem = null;
  var closeTimer = null;

  function panelOf(item) { return item.querySelector('[data-tr-panel]'); }
  function buttonOf(item) { return item.querySelector('[data-tr-mega]'); }

  function openMega(item) {
    clearTimeout(closeTimer);
    if (openItem && openItem !== item) { closeMega(openItem); }
    panelOf(item).classList.add('is-open');
    buttonOf(item).setAttribute('aria-expanded', 'true');
    openItem = item;
    if (desktop.matches) {
      header.classList.add('has-mega');
      if (overlay) { overlay.classList.add('is-visible'); }
    }
  }

  function closeMega(item) {
    if (!item) { return; }
    panelOf(item).classList.remove('is-open');
    buttonOf(item).setAttribute('aria-expanded', 'false');
    if (openItem === item) { openItem = null; }
    if (!openItem) {
      header.classList.remove('has-mega');
      if (overlay && !(nav && nav.classList.contains('is-open'))) { overlay.classList.remove('is-visible'); }
    }
  }

  megaItems.forEach(function (item) {
    var btn = buttonOf(item);
    item.addEventListener('mouseenter', function () {
      if (desktop.matches) { openMega(item); }
    });
    item.addEventListener('mouseleave', function () {
      if (!desktop.matches) { return; }
      closeTimer = setTimeout(function () { closeMega(item); }, 180);
    });
    btn.addEventListener('click', function () {
      if (btn.getAttribute('aria-expanded') === 'true') { closeMega(item); } else { openMega(item); }
    });
    item.addEventListener('focusout', function (e) {
      if (desktop.matches && !item.contains(e.relatedTarget)) { closeMega(item); }
    });
  });

  if (overlay) {
    overlay.addEventListener('click', function () {
      closeMega(openItem);
      setDrawer(false);
    });
  }

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') { return; }
    if (openItem) {
      var btn = buttonOf(openItem);
      closeMega(openItem);
      btn.focus();
    } else if (nav && nav.classList.contains('is-open')) {
      setDrawer(false);
      if (burger) { burger.focus(); }
    }
  });

  /* ---------- Gaveta do celular ---------- */
  function setDrawer(open) {
    if (!nav || !burger) { return; }
    nav.classList.toggle('is-open', open);
    header.classList.toggle('is-open', open);
    burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    burger.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
    doc.classList.toggle('tr-lock', open);
    if (!open && openItem) { closeMega(openItem); }
  }
  if (burger) {
    burger.addEventListener('click', function () {
      setDrawer(!nav.classList.contains('is-open'));
    });
  }
  var onBreakpoint = function () {
    setDrawer(false);
    if (openItem) { closeMega(openItem); }
  };
  if (desktop.addEventListener) { desktop.addEventListener('change', onBreakpoint); }

  /* ---------- Animações de entrada ---------- */
  var revealSelectors = [
    '.tr-head', '.tr-products__visual', '.tr-pcard', '.tr-usecase', '.tr-trust__box', '.tr-badge',
    '.hc-plans .section-heading', '.hc-plan', '.hc-plans-included', '.hc-odsign-copy', '.hc-odsign-facts li',
    '.app-showcase-copy', '.app-showcase-visual', '.faq-section > div:first-child', '.faqs details',
    '.index-title', '.article-title', '.detail-columns > div', '.detail-columns > figure',
    '.practice-grid > section', '.example', '.soft-section > .container', '.benefit-list li',
    '.details-related > h2', '.directory > a', '.directory-group > h2', '.reading-more',
    '.action-band > .container', '.ap-head', '.ap-card', '.ap-stats li', '.cv-points li', '.plan-card',
    '.topic-links', '.tr-blog-list__title', '.public-tool', '.contact-form'
  ];
  var revealEls = [];
  revealSelectors.forEach(function (sel) {
    document.querySelectorAll(sel).forEach(function (el) {
      if (!el.classList.contains('tr-reveal')) {
        el.classList.add('tr-reveal');
      }
    });
  });
  document.querySelectorAll('.tr-reveal').forEach(function (el) {
    if (el.style.getPropertyValue('--i') === '' && el.parentElement) {
      var siblings = Array.prototype.filter.call(el.parentElement.children, function (c) { return c.classList.contains('tr-reveal'); });
      el.style.setProperty('--i', String(Math.min(siblings.indexOf(el), 6)));
    }
    revealEls.push(el);
  });
  if (reduced.matches || !('IntersectionObserver' in window)) {
    revealEls.forEach(function (el) { el.classList.add('is-visible'); });
  } else {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    revealEls.forEach(function (el) { io.observe(el); });
  }

  /* ---------- Acordeão da plataforma + troca do vídeo ---------- */
  var VIDEOS = {
    processos: { file: '01-orvya-processos', label: 'Gestão de processos. Abra a ficha de um processo e consulte as partes, os últimos andamentos e os documentos do caso.' },
    agenda: { file: '02-orvya-agenda', label: 'Agenda e prazos. Cadastre uma audiência com horário e responsável e confira o compromisso na agenda da semana.' },
    financeiro: { file: '03-orvya-financeiro', label: 'Controle financeiro. Consulte o saldo do escritório, os lançamentos a pagar e a receber e as faturas de cada cliente.' }
  };
  function switchVideo(figure, key) {
    var video = figure && figure.querySelector('video');
    var data = VIDEOS[key];
    if (!video || !data || video.dataset.productVideo === key) { return; }
    figure.classList.add('is-switching');
    setTimeout(function () {
      var playing = !video.paused;
      video.dataset.productVideo = key;
      video.poster = '/videos/' + data.file + '.webp?v=4';
      video.src = '/videos/' + data.file + '.mp4?v=4';
      figure.setAttribute('aria-label', data.label);
      video.load();
      if (playing || video.autoplay) {
        video.muted = true;
        var p = video.play();
        if (p && p.catch) { p.catch(function () {}); }
      }
      figure.classList.remove('is-switching');
    }, 260);
  }
  document.querySelectorAll('[data-tr-accordion]').forEach(function (list) {
    var cards = Array.prototype.slice.call(list.querySelectorAll('.tr-pcard:not(.tr-pcard--link)'));
    var grid = list.closest('.tr-products__grid');
    var device = grid ? grid.querySelector('[data-tr-device]') : null;
    cards.forEach(function (card) {
      var btn = card.querySelector('.tr-pcard__head');
      btn.addEventListener('click', function () {
        var wasOpen = card.classList.contains('is-open');
        cards.forEach(function (c) {
          var on = c === card && !wasOpen;
          c.classList.toggle('is-open', on);
          c.querySelector('.tr-pcard__head').setAttribute('aria-expanded', on ? 'true' : 'false');
          c.querySelector('.tr-pcard__body').hidden = !on;
        });
        if (!wasOpen && device) { switchVideo(device, card.dataset.video); }
      });
    });
  });

  /* ---------- Abas ---------- */
  document.querySelectorAll('[data-tr-tabs]').forEach(function (root) {
    var tabs = Array.prototype.slice.call(root.querySelectorAll('[role=tab]'));
    var bar = root.querySelector('.tr-tabs__bar');
    if (!tabs.length) { return; }
    function select(i, focus) {
      tabs.forEach(function (t, j) {
        var on = i === j;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
        var panel = document.getElementById(t.getAttribute('aria-controls'));
        if (panel) { panel.hidden = !on; }
      });
      if (focus) { tabs[i].focus({ preventScroll: true }); }
      if (bar) {
        var t = tabs[i];
        bar.scrollTo({ left: t.offsetLeft - (bar.clientWidth - t.clientWidth) / 2, behavior: reduced.matches ? 'auto' : 'smooth' });
      }
    }
    function current() {
      for (var k = 0; k < tabs.length; k++) { if (tabs[k].getAttribute('aria-selected') === 'true') { return k; } }
      return 0;
    }
    tabs.forEach(function (t, i) {
      t.addEventListener('click', function () { select(i); });
      t.addEventListener('keydown', function (e) {
        var n = tabs.length;
        if (e.key === 'ArrowRight') { e.preventDefault(); select((i + 1) % n, true); }
        if (e.key === 'ArrowLeft') { e.preventDefault(); select((i - 1 + n) % n, true); }
        if (e.key === 'Home') { e.preventDefault(); select(0, true); }
        if (e.key === 'End') { e.preventDefault(); select(n - 1, true); }
      });
    });
    root.querySelectorAll('.tr-tabs__arrow').forEach(function (b) {
      b.addEventListener('click', function () {
        var n = tabs.length;
        select((current() + parseInt(b.dataset.dir, 10) + n) % n);
      });
    });
  });

  /* ---------- Passos com destaque que percorre a lista ---------- */
  document.querySelectorAll('.steps-panel ol').forEach(function (ol) {
    var items = Array.prototype.slice.call(ol.children);
    if (items.length < 2) { return; }
    var idx = 0;
    var timer = null;
    function set(k) {
      items.forEach(function (li, j) { li.classList.toggle('is-active', j === k); });
      idx = k;
    }
    function stop() { clearInterval(timer); timer = null; }
    function start() {
      if (reduced.matches) { return; }
      stop();
      timer = setInterval(function () { set((idx + 1) % items.length); }, 3200);
    }
    set(0);
    items.forEach(function (li, k) { li.addEventListener('mouseenter', function () { set(k); }); });
    ol.addEventListener('mouseenter', stop);
    ol.addEventListener('mouseleave', start);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { if (e.isIntersecting) { start(); } else { stop(); } });
      }, { threshold: 0.3 }).observe(ol);
    }
  });

  /* ---------- Sumário: destaca a seção em leitura ---------- */
  var toc = document.querySelector('.toc nav');
  if (toc && 'IntersectionObserver' in window) {
    var links = Array.prototype.slice.call(toc.querySelectorAll('a[href^="#"]'));
    var byId = {};
    links.forEach(function (a) { byId[decodeURIComponent(a.getAttribute('href').slice(1))] = a; });
    var tocIo = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting && byId[e.target.id]) {
          links.forEach(function (a) { a.classList.remove('is-current'); });
          byId[e.target.id].classList.add('is-current');
        }
      });
    }, { rootMargin: '-15% 0px -70% 0px' });
    Object.keys(byId).forEach(function (id) {
      var h = document.getElementById(id);
      if (h) { tocIo.observe(h); }
    });
  }
})();
