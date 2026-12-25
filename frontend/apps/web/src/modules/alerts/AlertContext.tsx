import { Fragment } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useMe } from '@/lib/auth';
import { alertContextLabel } from './alertPresentation';
import { alertContextTarget, loadAlertContext } from './alertContextLoader';
import type { AlertRow } from './types';

/** Mesmo vínculo completo na lista, em qualquer aba, e na prévia do sino. */
export function AlertContext({
  alert,
  className,
  shown,
  as: Element = 'span',
}: {
  alert: AlertRow;
  className?: string;
  /** O que o cartão já mostra (o título e a mensagem): a parte do vínculo que está ali não se repete. */
  shown?: string;
  as?: 'span' | 'p';
}) {
  const me = useMe();
  const provided = alertContextLabel(alert);
  const target = alertContextTarget(alert.link);
  // Não repete vínculos completos da API. Buscas/faturas podem conter só o número ou cliente,
  // e o detalhe acrescenta as partes do resultado ou os processos dos itens faturados.
  const needsLookup =
    !alert.matter &&
    (alert.contextLabel === undefined ||
      (!!alert.contextLabel && (target?.kind === 'search' || target?.kind === 'bill')));
  const allowed = target?.kind !== 'bill' || !!me.membership?.canAccessFinancial;
  const context = useQuery({
    queryKey: ['alerts', 'context', me.tenant?.id, me.user.id, target?.kind, target?.id],
    queryFn: ({ signal }) => loadAlertContext(target!, signal),
    enabled: needsLookup && allowed && !!target,
    retry: false,
    staleTime: 30_000,
    gcTime: 60_000,
    refetchOnMount: 'always',
    refetchInterval: 60_000,
  });
  // Falta de acesso/exclusão nunca reutiliza um vínculo em cache de uma consulta anterior.
  const label = (needsLookup && allowed && !context.isError ? context.data : null) ?? provided;
  if (!label) return null;
  if (shown === undefined) return <Element className={className}>{label}</Element>;
  const said = shown.toLocaleLowerCase('pt-BR');
  const parts = label.split(' · ').filter((part) => !said.includes(part.toLocaleLowerCase('pt-BR')));
  if (!parts.length) return null;
  return (
    <Element className={className}>
      {parts.map((part, index) => (
        <Fragment key={part}>
          {index > 0 && ' · '}
          {/* O número do processo não quebra no hífen. */}
          {/^\d{7}-/.test(part) ? <span className="whitespace-nowrap">{part}</span> : part}
        </Fragment>
      ))}
    </Element>
  );
}
