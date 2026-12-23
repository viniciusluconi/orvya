import type { ReactNode } from 'react';
import { Banner } from '@orvya/ui';
import { date, relative } from '@/lib/format';
import type { ChargeMirror } from './api';

/** Cobranças lidas sem sincronizar com a Efí: por que podem estar incompletas. */
export function MirrorNotice({ mirror, action }: { mirror?: ChargeMirror | null; action?: ReactNode }) {
  if (mirror?.problem === 'BUSY')
    return (
      <Banner tone="progress" title="Sincronização com a Efí em andamento">
        A lista pode estar incompleta e se atualiza sozinha quando terminar.
      </Banner>
    );
  if (mirror?.problem === 'UNAVAILABLE')
    return (
      <Banner tone="warning" title="Lista sem as últimas mudanças da Efí" action={action}>
        {[mirror.message, mirror.syncedAt && `Mostrando o que foi sincronizado ${relative(mirror.syncedAt)}.`]
          .filter(Boolean)
          .join(' ')}
      </Banner>
    );
  return null;
}

/**
 * "Todo o período" da Efí começa numa data de emissão; antes dela, só informando o período no relatório, até o limite da
 * busca. O período escolhido só avisa quando passa desse limite.
 */
export function MirrorCoverage({
  mirror,
  from,
  older = 'informe o período em Relatórios › Cobranças',
}: {
  mirror?: ChargeMirror | null;
  /** Data inicial do período escolhido. */
  from?: string;
  /** Como trazer as anteriores, a partir da tela em que o aviso está. */
  older?: string;
}) {
  if (!mirror?.from || (from && !mirror.limited)) return null;
  if (from)
    return (
      <Banner tone="warning" title="Podem faltar cobranças antigas neste período">
        Aparecem só as emitidas desde {date(mirror.from)}. Da Efí, o Orvya traz só as dos últimos 5 anos.
      </Banner>
    );
  return (
    <p className="m-0 text-xs text-muted-foreground">
      Mostra as cobranças emitidas desde {date(mirror.from)}.{' '}
      {mirror.limited
        ? 'Da Efí, o Orvya traz só as dos últimos 5 anos.'
        : `Para trazer as anteriores, ${older}.`}
    </p>
  );
}
