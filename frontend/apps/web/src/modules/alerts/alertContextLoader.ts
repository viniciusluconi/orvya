import { api } from '@/lib/api';
import type { Activity } from '@/modules/activities/api';
import type { LawsuitSearch } from '@/modules/lawsuitSearch/api';
import type { Overview } from '@/modules/matters/types';
import { alertContextLabel } from './alertPresentation';
import type { AlertRow } from './types';

type Matter = NonNullable<AlertRow['matter']>;
type Kind = 'matter' | 'activity' | 'search' | 'contact' | 'bill';
export type AlertContextTarget = { kind: Kind; id: string };

/** Resolve apenas registros identificados no destino, nunca um processo arbitrário pelo texto do aviso. */
export function alertContextTarget(link: string | null): AlertContextTarget | null {
  if (!link?.startsWith('/app/')) return null;
  const url = new URL(link, 'https://orvya.invalid');
  const detail = url.pathname.match(/^\/app\/(matters|contacts)\/([\w-]+)(?:\/|$)/);
  if (detail) {
    const kind = { matters: 'matter', contacts: 'contact' } as const;
    return { kind: kind[detail[1] as keyof typeof kind], id: detail[2] };
  }
  if (['/app/workspace', '/app/calendar'].includes(url.pathname) && url.searchParams.get('activity'))
    return { kind: 'activity', id: url.searchParams.get('activity')! };
  if (url.pathname === '/app/lawsuit-search/results' && url.searchParams.get('search'))
    return { kind: 'search', id: url.searchParams.get('search')! };
  if (url.pathname === '/app/financial/bills' && url.searchParams.get('bill'))
    return { kind: 'bill', id: url.searchParams.get('bill')! };
  // Avisos gravados até 12/2026 trazem o endereço antigo da fatura.
  const bill = url.pathname.match(/^\/app\/financial\/bills\/([\w-]+)$/);
  return bill ? { kind: 'bill', id: bill[1] } : null;
}

const matterContext = async (id: string, signal: AbortSignal) =>
  (await api.get<Overview>(`/matters/${encodeURIComponent(id)}/overview`, undefined, { signal })).matter;

/** Compatibilidade com a API publicada: as rotas dos registros já conferem escritório e visibilidade. */
export async function loadAlertContext(
  target: AlertContextTarget,
  signal: AbortSignal,
): Promise<string | null> {
  const id = encodeURIComponent(target.id);
  switch (target.kind) {
    case 'matter':
      return alertContextLabel({ matter: await matterContext(target.id, signal) });
    case 'activity': {
      const activity = await api.get<Activity>(`/activities/${id}`, undefined, { signal });
      return alertContextLabel({
        contextLabel: [activity.title, !activity.matter && activity.consultation?.subject]
          .filter(Boolean)
          .join(' · '),
        matter: activity.matter,
      });
    }
    case 'search': {
      const search = await api.get<LawsuitSearch>(`/lawsuit-monitors/${id}`, undefined, { signal });
      const result = search.cnjNumber
        ? search.result.find(
            (item) => item.cnjNumber.replace(/\D/g, '') === search.cnjNumber!.replace(/\D/g, ''),
          )
        : search.result.length === 1
          ? search.result[0]
          : undefined;
      const title = search.matterTitle || result?.importedMatterTitle || result?.title;
      const cnjNumber = search.cnjNumber || result?.cnjNumber;
      if (title)
        return alertContextLabel({
          matter: { id: search.matterId ?? '', title, cnjNumber: cnjNumber ?? null },
        });
      return alertContextLabel({
        contextLabel:
          cnjNumber || (search.oabNumber ? `OAB ${search.oabNumber}/${search.oabUf ?? ''}` : null),
      });
    }
    case 'contact': {
      const contact = await api.get<{ name: string }>(`/contacts/${id}`, undefined, { signal });
      return contact.name;
    }
    case 'bill': {
      type Item = { matter: Matter | null };
      const bill = await api.get<{
        number: number;
        client: { name: string };
        honoraries: Item[];
        expenses: Item[];
      }>(`/financial/bills/${id}`, undefined, { signal });
      const matters = [...bill.honoraries, ...bill.expenses].flatMap((item) =>
        item.matter ? [alertContextLabel({ matter: item.matter })] : [],
      );
      return [`Fatura nº ${bill.number}`, bill.client.name, ...new Set(matters)].filter(Boolean).join(' · ');
    }
  }
}
