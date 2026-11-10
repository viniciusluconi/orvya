
const countdown = () => `<div class="bn-countdown"><span class="bn-countdown-label">A oferta termina em</span><div class="bn-timer" role="timer" aria-live="off" data-bn-timer>${['DIAS','HORAS','MIN','SEG'].map((label,i)=>`<span class="bn-time" aria-hidden="true"><b data-bn-unit="${['days','hours','minutes','seconds'][i]}">--</b><small>${label}</small></span>`).join('')}</div></div>`;
export const pricingHero = () => `<section class="bn bn-pricing-hero"><div class="container">
  <div><p class="bn-kicker">Planos Orvya</p><h1>O plano certo para<br><span>o próximo passo.</span></h1><p>Escolha a estrutura para o seu escritório. Compare recursos, valores e encontre o seu plano.</p></div>
  <div class="bn-pricing-hero-offer" data-bn-promotion hidden><p class="bn-wordmark">Black <span>November.</span></p><p><strong data-bn-annual></strong> nos anuais<br><strong data-bn-monthly></strong> nos mensais</p>${countdown()}<p class="bn-deadline" data-bn-deadline></p></div>
</div></section>`;
export const blackNovemberStrip = () => `<section class="bn bn-strip" data-bn-promotion data-bn-strip hidden aria-label="Promoção Black November"><div class="bn-wordmark">Black <span>November</span></div><div class="bn-strip-offers"><span><strong data-bn-annual></strong> <small>nos anuais</small></span><span><strong data-bn-monthly></strong> <small>nos mensais</small></span></div>${countdown()}<a class="bn-button" href="/planos">Aproveitar <span aria-hidden="true">↗</span></a></section>`;

export const blackNovemberHero = () => `<section class="bn bn-hero" data-bn-promotion hidden aria-labelledby="bn-title">
  <div class="container bn-hero-inner">
    <div class="bn-hero-copy">
      <p class="bn-kicker">Black November Orvya · 2026</p>
      <h1 id="bn-title">Seu escritório<br>em um novo ritmo.<br><em>Conheça as condições.</em></h1>
      <p class="bn-hero-description">Mais organização para a sua advocacia. Mais economia para dar o próximo passo.</p>
      <div class="bn-offers"><div class="bn-offer"><strong data-bn-annual></strong><span>nos planos anuais</span></div><div class="bn-offer"><strong data-bn-monthly></strong><span>nos planos mensais</span></div></div>
      <a class="bn-button" href="/planos">Quero aproveitar a Black November <span aria-hidden="true">↗</span></a>
      <p class="bn-deadline" data-bn-deadline></p>
    </div>
    <div class="bn-hero-visual">
      <div class="bn-orbit" aria-hidden="true"></div><div class="bn-orbit bn-orbit-two" aria-hidden="true"></div>
      <span class="bn-visual-word" aria-hidden="true">BLACK<br>NOVEMBER</span>
      <img class="bn-portrait" src="/assets/campaigns/black-november-2026-advogada.webp" width="800" height="1200" alt="Mulher de cerca de 30 anos, com blazer bege em traje esporte social, segurando um notebook." fetchpriority="high">
      <div class="bn-floating bn-floating-discount" aria-hidden="true"><span>O próximo passo tem</span><strong data-bn-annual></strong><span>no seu plano anual ↗</span></div>
      <div class="bn-floating bn-floating-note" aria-hidden="true"><span>✦</span><span>Menos rotina.<br>Mais advocacia.</span></div>
    </div>
    <button class="bn-motion-toggle" type="button" data-bn-motion aria-pressed="false">Pausar animações</button>
  </div>
  <div class="bn-hero-footer"><div class="container"><p><strong>Novembro passa.<br>A evolução fica.</strong><span>Garanta as condições da Black November.</span></p>${countdown()}</div></div>
</section>`;
