import type { ReactNode } from 'react';
import { cn } from '@orvya/ui/lib/utils';

/**
 * Cartão do painel: borda simples, título curto em caixa alta e corpo com respiro. `flush` tira o respiro para
 * listas e linhas de chave/valor que vão de borda a borda.
 */
export function AdminCard({ title, actions, children, flush, className, id }: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} aria-label={typeof title === 'string' ? title : undefined} className={cn('min-w-0 rounded-lg border border-border bg-background', className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
          {title && <h2 className="m-0 text-sm font-semibold uppercase">{title}</h2>}
          {actions && <div className="flex flex-wrap items-center gap-2 text-sm">{actions}</div>}
        </div>
      )}
      <div className={flush ? undefined : 'p-5'}>{children}</div>
    </section>
  );
}

/** Linhas de chave e valor; `divided` separa cada linha (cartões `flush`). */
export function KeyValues({ items, divided }: { items: [ReactNode, ReactNode][]; divided?: boolean }) {
  return (
    <dl className={cn('m-0 text-sm', divided ? 'divide-y divide-border' : 'space-y-2.5')}>
      {items.map(([key, value], index) => (
        <div key={index} className={cn('flex justify-between gap-4', divided && 'items-center px-5 py-2.5')}>
          <dt className="shrink-0 text-muted-foreground">{key}</dt>
          <dd className="m-0 min-w-0 text-right [overflow-wrap:anywhere]">{value === null || value === undefined || value === '' ? '—' : value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Nota de rodapé das listagens (regras e observações). */
export function Footnote({ children }: { children: ReactNode }) {
  return <p className="mt-3 mb-0 text-xs text-muted-foreground">{children}</p>;
}
