import { useMemo, type ReactNode, type ComponentProps } from 'react';
import { ALERT_CATEGORY_LABEL, type MovementHearingSuggestion } from '@orvya/shared';
import { Checkbox, Icon, RowActionButton, Tooltip } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { dateTime } from '@/lib/format';
import { AlertContext } from './AlertContext';
import { ALERT_ICON } from './alertIcons';
import { ALERT_DAY_LABEL, alertDay, alertTime, formatAlertText, type AlertDay } from './alertPresentation';
import { HearingSuggestions } from './HearingSuggestions';
import type { AlertRow } from './types';

/** Nome de cada grupo de data para leitores de tela (o rótulo visível fica oculto para eles). */
const DAY_LIST_LABEL: Record<AlertDay, string> = {
  TODAY: 'Notificações de hoje',
  YESTERDAY: 'Notificações de ontem',
  OLDER: 'Notificações anteriores',
};
/** Visível com o mouse sobre a notificação, com o foco nela e sempre nas telas de toque, que não têm hover. */
const ON_HOVER =
  'opacity-0 transition-opacity group-hover/alert:opacity-100 group-focus-within/alert:opacity-100 pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100';

export function NotificationReadButton({
  unread,
  notificationTitle,
  className,
  onClick,
}: {
  unread: boolean;
  notificationTitle?: string;
  className?: string;
  onClick: () => void;
}) {
  const action = unread ? 'Marcar como lida' : 'Marcar como não lida';
  return (
    <RowActionButton
      label={notificationTitle ? `${action}: ${notificationTitle}` : action}
      className={className}
      onClick={onClick}
    >
      <span
        aria-hidden
        className={cn(
          'size-2.5 rounded-full',
          unread ? 'bg-primary-action' : ['border-[1.5px] border-muted-foreground', ON_HOVER],
        )}
      />
    </RowActionButton>
  );
}

/** Notificações (das mais novas para as mais antigas) em grupos seguidos de Hoje, Ontem e Anteriores. */
function byDay(rows: AlertRow[]): { day: AlertDay; rows: AlertRow[] }[] {
  const now = Date.now();
  const groups: { day: AlertDay; rows: AlertRow[] }[] = [];
  for (const row of rows) {
    const day = alertDay(row.createdAt, now);
    const last = groups.at(-1);
    if (last?.day === day) last.rows.push(row);
    else groups.push({ day, rows: [row] });
  }
  return groups;
}

/**
 * Notificações do painel do sino e da página Notificações em grupos de Hoje, Ontem e Anteriores. O rótulo do grupo fica
 * preso no topo enquanto o grupo rola: no painel, no topo da lista (`top-0`); na página, logo abaixo do cabeçalho do
 * app (`stickyTop`).
 */
export function NotificationDays({
  rows,
  stickyTop = 'top-0',
  labelClassName,
  children,
}: {
  rows: AlertRow[];
  stickyTop?: string;
  /** Aparência do rótulo do grupo: no painel do sino, a faixa cinza. */
  labelClassName?: string;
  children: (alert: AlertRow) => ReactNode;
}) {
  const groups = useMemo(() => byDay(rows), [rows]);
  return (
    <>
      {groups.map((group, index) => (
        <div key={`${group.day}-${index}`} data-slot="notifications-day">
          {/* Para leitores de tela, o rótulo nomeia a lista. Rótulo de grupo em 400, como os dias da agenda e dos andamentos. */}
          <div
            aria-hidden
            className={cn(
              'sticky z-[2] border-b border-border bg-background px-4 py-1.5 text-xs text-muted-foreground',
              stickyTop,
              labelClassName,
            )}
          >
            {ALERT_DAY_LABEL[group.day]}
          </div>
          <ul className="m-0 list-none p-0" aria-label={DAY_LIST_LABEL[group.day]}>
            {group.rows.map(children)}
          </ul>
        </div>
      ))}
    </>
  );
}

/**
 * Uma notificação da página Notificações (o painel do sino tem o próprio cartão). A linha inteira abre a notificação; à direita, a
 * bolinha (azul enquanto não lida, só o contorno ao passar o mouse depois de lida) troca entre lida e não lida, e o
 * ponto de exclamação, vermelho nas importantes e visível no hover nas demais, guarda em Importantes. A categoria fica
 * no ícone e no texto para leitores de tela; a data e a hora exatas, na dica da hora. Na página, a caixa de seleção
 * das ações em lote (`selection`) vem antes do ícone.
 */
export function NotificationItem({
  alert: a,
  onOpen,
  onToggleRead,
  onToggleImportant,
  onHearingSuggestion,
  selection,
  rowProps,
}: {
  alert: AlertRow;
  onOpen: () => void;
  onToggleRead: () => void;
  onToggleImportant: () => void;
  /** Sem ela, a sugestão de audiência abre o formulário ou a revisão ali mesmo. */
  onHearingSuggestion?: (suggestion: MovementHearingSuggestion) => void;
  selection?: { checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void };
  /** Menu do botão direito, na página Notificações. */
  rowProps?: ComponentProps<'li'>;
}) {
  const unread = !a.readAt;
  return (
    <li
      {...rowProps}
      data-unread={unread || undefined}
      data-selected={selection?.checked || undefined}
      className="group/alert relative flex items-start border-b border-border hover:bg-list-hover data-[selected]:bg-list-selected"
    >
      {selection && (
        // Centralizada com o ícone (24 px de altura, a 12 px do topo).
        <div className="flex-none pt-3.5 pl-4">
          <Checkbox
            aria-label={`Selecionar ${formatAlertText(a.title)}`}
            checked={selection.checked}
            disabled={selection.disabled}
            onCheckedChange={(checked) => selection.onChange(checked === true)}
          />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <button
          type="button"
          className={cn(
            'flex min-h-16 w-full min-w-0 cursor-pointer items-start gap-3 bg-transparent py-3 pr-1 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
            selection ? 'pl-3' : 'pl-4',
          )}
          onClick={onOpen}
        >
          {/* Ícone da categoria (16 px, `xs`) sem fundo, numa caixa de 24 × 16 px (altura × largura) alinhada à primeira linha. */}
          <span
            aria-hidden
            className="inline-flex h-6 w-4 flex-none items-center justify-center text-muted-foreground group-data-[unread]/alert:text-primary-text"
          >
            <Icon name={ALERT_ICON[a.category] ?? ALERT_ICON.OTHER} size="xs" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex min-w-0 items-start gap-2">
              <span className="line-clamp-2 min-w-0 flex-1 text-sm [overflow-wrap:anywhere] text-foreground font-normal">
                {unread && <span className="sr-only">Não lida: </span>}
                {formatAlertText(a.title)}
                <span className="sr-only"> · {ALERT_CATEGORY_LABEL[a.category]}</span>
              </span>
              <Tooltip content={dateTime(a.createdAt)}>
                <time
                  tabIndex={-1}
                  dateTime={a.createdAt}
                  className="flex-none pt-0.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
                >
                  {alertTime(a.createdAt)}
                </time>
              </Tooltip>
            </span>
            <AlertContext
              alert={a}
              className="line-clamp-2 text-sm leading-snug [overflow-wrap:anywhere] text-foreground"
            />
            {a.body && (
              <span className="line-clamp-2 text-sm leading-snug [overflow-wrap:anywhere] text-muted-foreground">
                {formatAlertText(a.body)}
              </span>
            )}
          </span>
        </button>
        {!!a.matter && !!a.hearingSuggestions?.length && (
          // Alinhadas ao texto, depois do ícone.
          <div className={cn('-mt-2 pr-4 pb-3', selection ? 'pl-10.5' : 'pl-11.5')}>
            <HearingSuggestions alert={a} onSelect={onHearingSuggestion} />
          </div>
        )}
      </div>
      <div className="mr-3 flex shrink-0 flex-col items-center py-2">
        <NotificationReadButton unread={unread} onClick={onToggleRead} />
        <RowActionButton
          label={a.important ? 'Remover dos importantes' : 'Marcar como importante'}
          className={a.important ? undefined : ON_HOVER}
          onClick={onToggleImportant}
        >
          <Icon name="exclamation" className={a.important ? 'text-destructive' : 'text-muted-foreground'} />
        </RowActionButton>
      </div>
    </li>
  );
}
