/* Orvya HS: cabeçalho fixo, menu em painéis, gaveta do celular, carrossel, abas, faixa de logos e rodapé. */
(function () {
  'use strict';

  var root = document.documentElement;
  var desktop = window.matchMedia('(min-width: 1080px)');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  var header = document.querySelector('[data-hs-header]');
  var nav = document.querySelector('[data-hs-nav]');
  var burger = document.querySelector('[data-hs-burger]');
  var overlay = document.querySelector('[data-hs-overlay]');

  /* ---------- Barra principal fixa ao rolar ---------- */
  if (header) {
    var ticking = false;
    var update = function () {
      var util = header.querySelector('.hs-utility');
      var limit = util && desktop.matches ? util.offsetHeight : 0;
      header.classList.toggle('is-stuck', window.scrollY > limit);
      ticking = false;
    };
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; window.requestAnimationFrame(update); }
    }, { passive: true });
    update();
  }

  /* ---------- Menu em painéis (abre no clique, como nas referências) ---------- */
  var items = Array.prototype.slice.call(document.querySelectorAll('.hs-nav__item--mega'));
  var open = null;

  function setOverlay(on) {
    if (overlay) { overlay.classList.toggle('is-visible', on); }
    root.classList.toggle('hs-dim', on && desktop.matches);
  }

  function closeMega(item, keepOverlay) {
    if (!item) { return; }
    item.classList.remove('is-open');
    item.querySelector('[data-hs-mega]').setAttribute('aria-expanded', 'false');
    if (open === item) { open = null; }
    if (!keepOverlay && !(nav && nav.classList.contains('is-open'))) { setOverlay(false); }
  }

  function openMega(item) {
    if (open && open !== item) { closeMega(open, true); }
    item.classList.add('is-open');
    item.querySelector('[data-hs-mega]').setAttribute('aria-expanded', 'true');
    open = item;
    if (desktop.matches) {
      setOverlay(true);
    } else {
      item.querySelector('[data-hs-back]').focus({ preventScroll: true });
    }
  }

  items.forEach(function (item) {
    var btn = item.querySelector('[data-hs-mega]');
    btn.addEventListener('click', function () {
      if (item.classList.contains('is-open')) { closeMega(item); } else { openMega(item); }
    });
    var back = item.querySelector('[data-hs-back]');
    if (back) {
      back.addEventListener('click', function () { closeMega(item, true); btn.focus(); });
    }
  });

  document.addEventListener('click', function (e) {
    if (open && desktop.matches && !open.contains(e.target)) { closeMega(open); }
  });

  /* O foco que sai do painel não fica atrás dele. */
  document.addEventListener('focusin', function (e) {
    if (!open || open.contains(e.target)) { return; }
    if (desktop.matches) {
      if (!e.target.closest('[data-hs-mega]')) { closeMega(open); }
    } else if (e.target !== nav && nav.contains(e.target)) {
      closeMega(open, true);
    }
  });

  /* ---------- Gaveta do celular ---------- */
  function setDrawer(on) {
    if (!nav || !burger) { return; }
    nav.classList.toggle('is-open', on);
    /* A gaveta cobre a tela e vem antes do botão no HTML: recebe o foco, e a página de trás sai do alcance. */
    document.querySelectorAll('main, .hs-foot').forEach(function (el) { el.toggleAttribute('inert', on); });
    if (on) {
      nav.setAttribute('tabindex', '-1');
      nav.focus({ preventScroll: true });
    } else {
      nav.removeAttribute('tabindex');
    }
    burger.setAttribute('aria-expanded', on ? 'true' : 'false');
    burger.setAttribute('aria-label', on ? 'Fechar menu' : 'Abrir menu');
    root.classList.toggle('hs-lock', on);
    if (!on && open) { closeMega(open, true); }
    setOverlay(false);
  }
  if (burger) {
    burger.addEventListener('click', function () { setDrawer(!nav.classList.contains('is-open')); });
  }
  if (overlay) {
    overlay.addEventListener('click', function () { closeMega(open); setDrawer(false); });
  }
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') { return; }
    if (open) {
      var b = open.querySelector('[data-hs-mega]');
      closeMega(open);
      if (b) { b.focus(); }
    } else if (nav && nav.classList.contains('is-open')) {
      setDrawer(false);
      burger.focus();
    }
  });
  desktop.addEventListener('change', function () { closeMega(open); setDrawer(false); });

  /* ---------- Faixas de logos: pausa acessível ---------- */
  document.querySelectorAll('[data-hs-pause]').forEach(function (btn) {
    var box = btn.closest('.hs-logos') || btn.parentElement;
    btn.addEventListener('click', function () {
      var paused = box.classList.toggle('is-paused');
      btn.setAttribute('aria-pressed', paused ? 'true' : 'false');
      btn.setAttribute('aria-label', paused ? 'Retomar a animação' : 'Pausar a animação');
    });
  });

  /* ---------- Carrossel com o cartão central em destaque ---------- */
  document.querySelectorAll('[data-hs-carousel]').forEach(function (car) {
    var track = car.querySelector('[data-hs-track]');
    var slides = Array.prototype.slice.call(track.children);
    var index = Math.min(1, slides.length - 1);
    var timer = null;

    var width = window.innerWidth;
    var driven = null; /* rolagem pedida pelas setas ou pelo clique, até ela terminar */

    /* Posição da rolagem que deixa o cartão no meio da faixa. */
    function center(s) { return s.offsetLeft - track.offsetLeft - (track.clientWidth - s.offsetWidth) / 2; }
    function mark(i) {
      index = i;
      slides.forEach(function (s, j) { s.classList.toggle('is-active', j === index); });
    }
    function drive() {
      clearTimeout(driven);
      driven = setTimeout(function () { driven = null; }, 150);
    }
    function paint(jump) {
      mark(index);
      drive();
      track.scrollTo({ left: center(slides[index]), behavior: jump || reduced.matches ? 'auto' : 'smooth' });
    }
    function go(step) {
      index = (index + step + slides.length) % slides.length;
      paint();
    }
    function play() {
      if (reduced.matches || timer) { return; }
      timer = setInterval(function () { go(1); }, 5000);
    }
    function stop() { clearInterval(timer); timer = null; }

    car.querySelector('[data-hs-prev]').addEventListener('click', function () { stop(); go(-1); });
    car.querySelector('[data-hs-next]').addEventListener('click', function () { stop(); go(1); });
    slides.forEach(function (s, i) {
      s.addEventListener('click', function () { if (i !== index) { stop(); index = i; paint(); } });
    });
    car.addEventListener('mouseenter', stop);
    car.addEventListener('focusin', stop);
    /* Deslizando com o dedo, o destaque acompanha o cartão do meio. */
    track.addEventListener('scroll', function () {
      if (driven) { drive(); return; }
      var far = slides.map(function (s) { return Math.abs(center(s) - track.scrollLeft); });
      mark(far.indexOf(Math.min.apply(null, far)));
    }, { passive: true });
    window.addEventListener('resize', function () {
      if (window.innerWidth === width) { return; } /* a barra do navegador do celular só muda a altura */
      width = window.innerWidth;
      paint(true);
    });
    /* Sem rotação automática: o visitante avança pelas setas no próprio ritmo. */
    void play;
    paint();
  });

  /* ---------- Abas (padrão ARIA) ---------- */
  document.querySelectorAll('[data-hs-tabs]').forEach(function (box) {
    var tabs = Array.prototype.slice.call(box.querySelectorAll('[role="tab"]'));
    function select(tab, focus) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
        var panel = document.getElementById(t.getAttribute('aria-controls'));
        if (panel) { panel.hidden = !on; }
      });
      if (focus) { tab.focus(); }
    }
    tabs.forEach(function (t, i) {
      t.addEventListener('click', function () { select(t, false); });
      t.addEventListener('keydown', function (e) {
        var n = null;
        if (e.key === 'ArrowRight') { n = tabs[(i + 1) % tabs.length]; }
        if (e.key === 'ArrowLeft') { n = tabs[(i - 1 + tabs.length) % tabs.length]; }
        if (e.key === 'Home') { n = tabs[0]; }
        if (e.key === 'End') { n = tabs[tabs.length - 1]; }
        if (n) { e.preventDefault(); select(n, true); }
      });
    });
  });

  /* ---------- Chamada fixa no celular: aparece depois do herói e some sobre a faixa final ---------- */
  var sticky = document.querySelector('[data-hs-sticky-cta]');
  var hero = document.querySelector('.hs-hero');
  var band = document.querySelector('.hs-band');
  if (sticky && hero && 'IntersectionObserver' in window) {
    var heroOut = false;
    var bandIn = false;
    var paintSticky = function () { sticky.classList.toggle('is-visible', heroOut && !bandIn); };
    new IntersectionObserver(function (en) { heroOut = !en[0].isIntersecting; paintSticky(); }).observe(hero);
    if (band) { new IntersectionObserver(function (en) { bandIn = en[0].isIntersecting; paintSticky(); }).observe(band); }
  }

  /* ---------- Planos: tabela de comparação aberta e marcas de "incluído" ---------- */
  document.querySelectorAll('.plan-compare').forEach(function (d) { d.open = true; });
  function markIncluded() {
    document.querySelectorAll('.plan-table td:not(.is-included)').forEach(function (td) {
      if (/^inclu[ií]do$/i.test(td.textContent.normalize('NFC').replace(/\s+/g, ' ').trim())) {
        td.classList.add('is-included');
        td.setAttribute('aria-label', 'Incluído');
      }
    });
  }
  markIncluded();
  window.addEventListener('load', markIncluded);
  document.querySelectorAll('.plan-table').forEach(function (t) {
    if ('MutationObserver' in window) { new MutationObserver(markIncluded).observe(t, { childList: true, subtree: true, characterData: true }); }
  });

  /* ---------- Rodapé: grupos recolhidos no celular ---------- */
  var narrow = window.matchMedia('(max-width: 899px)');
  function footer() {
    document.querySelectorAll('.hs-foot__group').forEach(function (d) {
      d.open = !narrow.matches;
      d.firstElementChild.tabIndex = narrow.matches ? 0 : -1;
    });
  }
  /* No computador o título é só título: sem o sinal de abrir, recolher a coluna esconderia os links. */
  document.querySelectorAll('.hs-foot__title').forEach(function (t) {
    t.addEventListener('click', function (e) { if (!narrow.matches) { e.preventDefault(); } });
  });
  narrow.addEventListener('change', footer);
  footer();
})();
