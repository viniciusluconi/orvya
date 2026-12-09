import type { ReactNode } from 'react';
import { Icon, type IconName } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

export interface HeroFact {
  icon: IconName;
  label: string;
  value: ReactNode;
  /** Tom do ícone (classe de cor); sem ele, o cinza dos rótulos. */
  tone?: string;
}

/**
 * Cabeçalho de um registro (escritório, usuário) no formato `_hero` do console do Chatwoot: cartão com a faixa
 * quadriculada azul no topo, o avatar sobre ela, o nome com os selos, uma linha de dados com ícones, as ações à direita
 * e, embaixo, a grade de fatos em quatro colunas (duas no celular) separadas por 1 px.
 */
export function HeroHeader({
  back,
  title,
  avatar,
  badges,
  details,
  actions,
  facts,
  alert,
}: {
  back?: ReactNode;
  title: string;
  /** Foto ou iniciais; sem ele, um quadro com a inicial do nome. */
  avatar?: ReactNode;
  badges?: ReactNode;
  details?: { icon: IconName; text: ReactNode }[];
  actions?: ReactNode;
  facts?: HeroFact[];
  alert?: ReactNode;
}) {
  return (
    <header data-slot="hero-header" className="mb-5">
      {back && <div className="mb-3">{back}</div>}
      <section aria-label="Resumo" className="rounded-xl border border-border bg-card text-card-foreground">
        <div aria-hidden className="sa-pixel-band h-16 rounded-t-[11px] opacity-80" />
        <div className="relative flex flex-wrap items-start gap-x-4 gap-y-3 px-5">
          {avatar ? (
            <div className="-mt-7 shrink-0 rounded-full bg-card ring-4 ring-card [&_[data-slot=avatar]]:size-14">
              {avatar}
            </div>
          ) : (
            <span
              aria-hidden
              className="-mt-7 grid size-14 shrink-0 place-items-center rounded-xl bg-(--sa-slate-3) font-heading text-xl font-semibold text-muted-foreground uppercase ring-4 ring-card"
            >
              {title.trim().charAt(0)}
            </span>
          )}
          <div className="min-w-0 flex-1 basis-64 pt-3">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h1 className="m-0 text-lg leading-6 font-semibold text-foreground [overflow-wrap:anywhere]">
                {title}
              </h1>
              {badges}
            </div>
            {details && details.length > 0 && (
              <p className="m-0 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                {details.map((detail, index) => (
                  <span
                    key={index}
                    className="inline-flex min-w-0 items-center gap-1 [&_:is(svg,[data-symbol])]:size-3.5 [&_:is(svg,[data-symbol])]:shrink-0"
                  >
                    <Icon name={detail.icon} aria-hidden />
                    <span className="truncate">{detail.text}</span>
                  </span>
                ))}
              </p>
            )}
            {alert && <p className="m-0 mt-1 text-sm text-destructive">{alert}</p>}
          </div>
          {actions && (
            <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 pt-3 [&>.row]:contents">
              {actions}
            </div>
          )}
        </div>
        {facts && facts.length > 0 ? (
          <dl
            className={cn(
              'm-5 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border',
              facts.length >= 4 ? 'lg:grid-cols-4' : facts.length === 3 ? 'lg:grid-cols-3' : '',
            )}
          >
            {facts.map((fact) => (
              <div key={fact.label} className="min-w-0 bg-card px-4 py-3">
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground [&_:is(svg,[data-symbol])]:size-3.5">
                  <Icon name={fact.icon} aria-hidden className={fact.tone} />
                  {fact.label}
                </dt>
                <dd className="m-0 mt-1 truncate font-heading text-lg font-semibold tracking-tight text-foreground tabular-nums">
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="h-5" />
        )}
      </section>
    </header>
  );
}
