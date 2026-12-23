import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

// Certificado da API Pix da conta financeira credenciada.

export interface CertificateProbe {
  scope: string;
  label: string;
  ok: boolean;
  message: string | null;
}
export interface EfiCertificate {
  accountId: string;
  environment: string | null;
  required: boolean;
  present: boolean;
  fingerprint: string | null;
  expiresAt: string | null;
  expiringSoon: boolean;
  expired: boolean;
  /** Saldo e extrato disponíveis (certificado enviado ou conta simulada). */
  available: boolean;
  statementSyncedAt: string | null;
  /** O que falta no extrato hoje, em frases prontas; ausente na API anterior. */
  statementWarnings?: string[];
  probes?: CertificateProbe[];
}

export const efiBase = (accountId: string) => `/financial/efi/${encodeURIComponent(accountId)}`;
export const efiKey = (accountId: string, ...rest: unknown[]) => ['efi', accountId, ...rest];

export function useEfiCertificate(accountId: string, enabled = true) {
  return useQuery({
    queryKey: efiKey(accountId, 'certificate'),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<EfiCertificate>(`${efiBase(accountId)}/certificate`, undefined, { signal }),
    enabled: enabled && !!accountId,
  });
}
