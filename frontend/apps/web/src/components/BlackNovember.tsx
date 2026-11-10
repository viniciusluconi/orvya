import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useDismissal } from '@/lib/dismissals';
import type { PlanCardData } from '@/modules/plan/PlanCards';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Logo } from '@orvya/ui';
import { BLACK_NOVEMBER_DISMISS_KEY, blackNovemberRemaining, campaignEligible, campaignSummary } from '../../../../packages/ui/promotions/black-november.mjs';
import '../../../../packages/ui/promotions/black-november.css';

export function useBlackNovember() {
  const [remaining, setRemaining] = useState(blackNovemberRemaining);
  useEffect(() => {
    const tick = () => setRemaining(blackNovemberRemaining());
    tick();
    if (!remaining.active) return;
    const timer = window.setInterval(tick, 1000);
    window.addEventListener('focus', tick);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick); };
  }, [remaining.active]);
  const plans = useQuery({ queryKey: ['plans', 'public'], queryFn: ({ signal }) => api.get<PlanCardData[]>('/plans', undefined, { signal }), staleTime: 60_000, refetchInterval: remaining.active ? 60_000 : false, enabled: remaining.active });
  return { ...remaining, ...campaignSummary(plans.data), active: remaining.active && !plans.isError && campaignEligible(plans.data) };
}

type Remaining = ReturnType<typeof useBlackNovember>;
export function BlackNovemberCountdown({ remaining }: { remaining: Remaining }) {
  return <div className="bn-countdown">
    <span className="bn-countdown-label">A oferta termina em</span>
    <div className="bn-timer" role="timer" aria-live="off" aria-label={`${remaining.days} dias, ${remaining.hours} horas, ${remaining.minutes} minutos e ${remaining.seconds} segundos restantes`}>
      {[[remaining.days, 'DIAS'], [remaining.hours, 'HORAS'], [remaining.minutes, 'MIN'], [remaining.seconds, 'SEG']].map(([value, label]) => <span className="bn-time" key={label} aria-hidden="true"><b>{value}</b><small>{label}</small></span>)}
    </div>
  </div>;
}

export function BlackNovemberPlanIntro() {
  const remaining = useBlackNovember();
  if (!remaining.active) return null;
  return <aside className="bn bn-pricing-intro" aria-label="Black November nos planos">
    <div><p className="bn-kicker">Seu próximo passo começa agora</p><p className="bn-wordmark">Black <span>November.</span></p><p><strong>{remaining.annual}</strong> no anual ou <strong>{remaining.monthly}</strong> no mensal.</p><p className="bn-deadline">{remaining.deadline}</p></div>
    <BlackNovemberCountdown remaining={remaining} />
  </aside>;
}

export function BlackNovemberLogin({ remaining, compact = false }: { remaining: Remaining; compact?: boolean }) {
  if (!remaining.active) return null;
  return <section className={`bn ${compact ? 'bn-login-mobile' : 'bn-login'}`} aria-label="Black November Orvya">
    {!compact && <Logo height={32} inverted />}
    <div>
      {!compact && <p className="bn-kicker">Seu próximo passo começa agora</p>}
      <h2 className="bn-wordmark">Black<br className="max-lg:hidden" /> <span>November.</span></h2>
      {compact ? <p><strong>{remaining.annual}</strong> nos planos anuais · <strong>{remaining.monthly}</strong> nos mensais</p> : <>
        <p className="bn-login-copy">Mais tempo para advogar.<br />Mais motivos para começar.</p>
        <div className="bn-offers"><div className="bn-offer"><strong>{remaining.annual}</strong><span>nos planos anuais</span></div><div className="bn-offer"><strong>{remaining.monthly}</strong><span>nos planos mensais</span></div></div>
      </>}
      <a className="bn-button" href="https://orvya.net/planos">Aproveitar os descontos <span aria-hidden="true">↗</span></a>
      <BlackNovemberCountdown remaining={remaining} />
    </div>
    <p className="bn-deadline">{remaining.deadline}</p>
  </section>;
}

export function useBlackNovemberStrip(top: string) {
  const remaining = useBlackNovember();
  const [dismissed, dismiss] = useDismissal(BLACK_NOVEMBER_DISMISS_KEY);
  const [height, setHeight] = useState(60);
  const container = useRef<HTMLDivElement>(null);
  const visible = remaining.active && !dismissed;
  useLayoutEffect(() => {
    if (!visible || !container.current) return;
    const element = container.current;
    const measure = () => setHeight(element.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible]);
  return {
    height: visible ? `${height}px` : '0px',
    banner: visible ? <div ref={container} className="fixed inset-x-0 z-40" style={{ top }}>
      <section className="bn bn-strip" aria-label="Promoção Black November">
        <div className="bn-wordmark">Black <span>November</span></div>
        <div className="bn-strip-offers"><span><strong>{remaining.annual}</strong> <small>nos anuais</small></span><span><strong>{remaining.monthly}</strong> <small>nos mensais</small></span></div>
        <BlackNovemberCountdown remaining={remaining} />
        <a className="bn-button" href="/app/plan">Ver planos <span aria-hidden="true">↗</span></a>
        <button type="button" className="bn-close" onClick={dismiss} aria-label="Fechar promoção Black November">×</button>
      </section>
    </div> : null,
  };
}
