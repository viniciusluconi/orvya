import { useCallback, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { cn } from '@orvya/ui/lib/utils';
import { StatusDot, type Tone } from './tone';

export interface PageTab<K extends string = string> {
  key: K;
  label: string;
  icon?: ReactNode;
  count?: number;
  /** Bolinha de situação ao lado do rótulo (ex.: integração com erro). */
  tone?: Tone | null;
  toneLabel?: string;
  /** Com `to`, a aba é um link de rota própria; sem, alterna `?tab=` na própria página. */
  to?: string;
  hidden?: boolean;
}

/**
 * Aba ativa refletida em `?tab=` (links diretos e voltar do navegador). A aba padrão não aparece na URL; trocar de
 * aba descarta a paginação e os filtros próprios da aba anterior (`resets`).
 */
export function useUrlTab<K extends string>(allowed: readonly K[], fallback: K = allowed[0], resets: readonly string[] = []) {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab') as K | null;
  const tab = requested && allowed.includes(requested) ? requested : fallback;
  const resetKey = resets.join();
  const setTab = useCallback((next: K) => {
    setParams((previous) => {
      const query = new URLSearchParams(previous);
      if (next === fallback) query.delete('tab'); else query.set('tab', next);
      query.delete('page');
      for (const key of resetKey ? resetKey.split(',') : []) query.delete(key);
      return query;
    }, { replace: true });
  }, [setParams, fallback, resetKey]);
  return [tab, setTab] as const;
}

/** Abas de seção das páginas do painel: ícone, rótulo, contador ou bolinha de situação. */
export function PageTabs<K extends string>({ tabs, value, onChange, label, className }: {
  tabs: PageTab<K>[];
  value: K;
  onChange?: (key: K) => void;
  /** Nome acessível da navegação. */
  label: string;
  className?: string;
}) {
  const visible = tabs.filter((tab) => !tab.hidden);
  return (
    <nav aria-label={label} className={cn('mb-5 flex gap-6 overflow-x-auto border-b border-border [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', className)}>
      {visible.map((tab) => {
        const active = tab.key === value;
        const classes = cn(
          '-mb-px flex shrink-0 items-center gap-2 border-b-3 px-1 pb-3 text-sm font-normal whitespace-nowrap no-underline transition-colors [&_:is(svg,[data-symbol])]:size-4',
          active ? 'border-primary-action text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
        );
        const content = (
          <>
            {tab.icon}
            {tab.label}
            {tab.count !== undefined && <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums">{tab.count.toLocaleString('pt-BR')}</span>}
            {tab.tone && <StatusDot tone={tab.tone} label={tab.toneLabel} />}
          </>
        );
        return tab.to ? (
          <Link key={tab.key} to={tab.to} className={classes} aria-current={active ? 'page' : undefined}>{content}</Link>
        ) : (
          <button key={tab.key} type="button" className={classes} aria-current={active ? 'page' : undefined} onClick={() => onChange?.(tab.key)}>{content}</button>
        );
      })}
    </nav>
  );
}
