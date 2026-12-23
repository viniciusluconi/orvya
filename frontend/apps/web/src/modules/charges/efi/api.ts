import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { ChargeRow } from '../api';

// Painel de detalhe das cobranças da Efí (carnê, boleto, parcela): os mesmos dados e ações do painel da Efí.

export interface ProviderCustomer {
  name: string | null;
  document: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
}
export interface HistoryEntry {
  at: string;
  message: string;
}
export interface ChargeItem {
  name: string;
  value: number;
  amount: number;
}
export interface ChargeDetail {
  provider: string;
  charge: ChargeRow;
  customer: ProviderCustomer;
  history: HistoryEntry[];
  items: ChargeItem[];
  links: { view: string | null; pdf: string | null };
  carnet: { id: string; parcel: number | null; parcels: number | null } | null;
  createdAt: string | null;
}
export interface CarnetParcel extends ChargeRow {
  links: { view: string | null; pdf: string | null };
  canceled: boolean;
}
export interface CarnetDetail {
  provider: string;
  id: string;
  status: 'UP_TO_DATE' | 'OVERDUE' | 'PAID' | 'EXPIRED' | 'CLOSED' | 'CANCELED';
  statusLabel: string;
  value: string;
  createdAt: string | null;
  parcelsCount: number;
  paid: number;
  nextDueDate: string | null;
  customer: ProviderCustomer;
  history: HistoryEntry[];
  items: ChargeItem[];
  links: { view: string | null; pdf: string | null; cover: string | null };
  parcels: CarnetParcel[];
}

export const chargeDetailKey = (accountId: string, id: string) => [
  'financial',
  'charges',
  'detail',
  accountId,
  id,
];
export const carnetKey = (accountId: string, id: string) => ['financial', 'charges', 'carnet', accountId, id];

export function useChargeDetail(accountId: string, id: string | null) {
  return useQuery({
    queryKey: chargeDetailKey(accountId, id ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<ChargeDetail>(
        `/financial/charges/${encodeURIComponent(id!)}/detail`,
        { accountId },
        { signal },
      ),
    enabled: !!id,
  });
}

export function useCarnet(accountId: string, id: string | null) {
  return useQuery({
    queryKey: carnetKey(accountId, id ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<CarnetDetail>(
        `/financial/charges/carnets/${encodeURIComponent(id!)}`,
        { accountId },
        { signal },
      ),
    enabled: !!id,
  });
}

/** "2026-10-28 15:16:52" (horário da Efí) → "28/10/2026 - 15:16:52". */
export function efiDateTime(v?: string | null) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?/.exec(v ?? '');
  if (!m) return '—';
  return `${m[3]}/${m[2]}/${m[1]}${m[4] && m[4] !== '00:00:00' ? ` - ${m[4]}` : ''}`;
}

/** Link do WhatsApp com a mensagem e o link de pagamento, para o telefone do cliente quando houver. */
export function whatsAppLink(phone: string | null, text: string) {
  const digits = (phone ?? '').replace(/\D/g, '');
  const to = digits ? (digits.length <= 11 ? `55${digits}` : digits) : '';
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
}

/** Abre um endereço do provedor (PDF, carnê digital) numa nova aba sem expor a página de origem. */
export function openExternal(url: string | null | undefined) {
  if (!url) return;
  const tab = window.open(url, '_blank');
  if (tab) tab.opener = null;
}
