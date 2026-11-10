import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Icon, IconButton, Panel, ProgressBar, Skeleton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

/** Card individual: título, ajuda, valor em destaque, detalhe e a participação da situação no total. */
export function SummaryStatCard({ title, shortTitle, help, value, detail, label, share, color, textClass, to, loading }: {
  title: string;
  /** Título em card estreito, para os títulos ficarem em uma linha e os valores na mesma altura. */
  shortTitle?: string;
  help: string;
  value: string;
  detail: string;
  /** Texto lido por tecnologia assistiva no lugar do conteúdo visual. */
  label: string;
  /** Participação no total, de 0 a 1; sem ela o card fica sem barra. */
  share?: number;
  color?: string;
  textClass: string;
  to?: string;
  loading: boolean;
}) {
  const bodyProps = {
    style: { '--stat-bar': color } as CSSProperties,
    className: 'flex h-full min-w-0 flex-col gap-2 rounded-lg p-3 text-foreground no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring',
  };
  const content = (
    <>
      <span className="sr-only">{label}</span>
      <span aria-hidden className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="truncate pr-7 text-sm font-semibold">
          {shortTitle ? <><span className="@[14rem]:hidden">{shortTitle}</span><span className="hidden @[14rem]:inline">{title}</span></> : title}
        </span>
        {loading ? <Skeleton height={48} /> : (
          <span className="flex min-w-0 flex-col">
            <span className={cn('text-lg! font-normal! tabular-nums [overflow-wrap:anywhere]', textClass)}>{value}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{detail}</span>
          </span>
        )}
        {share !== undefined && <ProgressBar value={loading ? 0 : share * 100} label={title} className="mt-auto h-1.5 flex-none [&>[data-slot=progress-indicator]]:h-1.5 [&>[data-slot=progress-indicator]]:w-[262px] [&>[data-slot=progress-indicator]]:bg-(--stat-bar)" />}
      </span>
    </>
  );
  return (
    <li className="@container min-w-0">
      {/* A ajuda fica fora do link: o HTML não permite botão dentro de link. */}
      <Panel className="relative h-full border-none bg-muted/60">
        {to ? <Link to={to} {...bodyProps}>{content}</Link> : <div {...bodyProps}>{content}</div>}
        <IconButton label={help} variant="ghost" size="icon-xs" className="absolute top-2.5 right-2.5 text-muted-foreground hover:bg-transparent dark:hover:bg-transparent"><Icon name="info" size={16} /></IconButton>
      </Panel>
    </li>
  );
}

