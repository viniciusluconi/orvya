import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Card, Skeleton, Switch, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';

export interface WhatsAppConsentDto {
  /** Mensagens automáticas ligadas e o WhatsApp do Orvya pronto. */
  available: boolean;
  /** Celular do perfil, formatado (+55 45 99182-7364). */
  phone: string | null;
  /** Conta com celular informado (não é confirmado desde a remoção do SMS). */
  hasPhone: boolean;
  /** null: ainda sem decisão. */
  account: boolean | null;
  marketing: boolean | null;
  texts: Record<'account' | 'marketing', { label: string; text: string }>;
}

export const WHATSAPP_CONSENT_KEY = ['me', 'whatsapp'] as const;

/** O servidor publica `features.whatsappNotices` só com as mensagens automáticas ligadas (uma API anterior não envia). */
export function useWhatsAppNotices(): boolean {
  return useMe().features?.whatsappNotices === true;
}

export function useWhatsAppConsent(enabled = true) {
  return useQuery({
    queryKey: WHATSAPP_CONSENT_KEY,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<WhatsAppConsentDto>('/me/whatsapp', undefined, { signal }),
    enabled,
  });
}

export function useSaveWhatsAppConsent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: { account?: boolean; marketing?: boolean }) => api.put<WhatsAppConsentDto>('/me/whatsapp', patch),
    onSuccess: (data) => qc.setQueryData(WHATSAPP_CONSENT_KEY, data),
  });
}

/**
 * Meu perfil › Notificações: os avisos pelo WhatsApp do Orvya no celular da conta. Avisos da conta e da
 * assinatura (boas-vindas, fim do teste, faturas, vencimentos, pagamentos e acesso) e, à parte, novidades e ofertas.
 * Cada chave grava na hora; parar também vale respondendo PARAR no WhatsApp.
 */
export function WhatsAppConsentCard() {
  const on = useWhatsAppNotices();
  const toast = useToast();
  const q = useWhatsAppConsent(on);
  const save = useSaveWhatsAppConsent();
  if (!on) return null;
  if (q.isLoading) return <Skeleton count={2} height={40} />;
  if (q.isError || !q.data || !q.data.available) return null;
  const d = q.data;
  const change = (patch: { account?: boolean; marketing?: boolean }, message: string) =>
    save.mutate(patch, { onSuccess: () => toast.success(message), onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Card title="WhatsApp do Orvya">
      <div className="flex flex-col gap-4">
        <p className="m-0 text-sm text-muted-foreground">
          Avisos pelo WhatsApp oficial do Orvya{d.phone ? <> no seu celular <span className="whitespace-nowrap">{d.phone}</span></> : null}. Para parar, desligue aqui ou responda PARAR na conversa.
        </p>
        {!d.hasPhone && (
          <Banner tone="info">Informe o seu celular em <Link to="/app/profile/identification">Identificação</Link> para receber pelo WhatsApp.</Banner>
        )}
        <Switch
          checked={d.account === true}
          disabled={!d.hasPhone || save.isPending}
          onChange={(v) => change({ account: v }, v ? 'Pronto: os avisos da conta vão chegar no seu WhatsApp.' : 'Avisos da conta pelo WhatsApp desligados.')}
          label={<span><span className="block">{d.texts.account.label}</span><span className="block text-sm text-muted-foreground">{d.texts.account.text}</span></span>}
        />
        <Switch
          checked={d.marketing === true}
          disabled={!d.hasPhone || save.isPending}
          onChange={(v) => change({ marketing: v }, v ? 'Pronto: você vai receber novidades e dicas no WhatsApp.' : 'Novidades pelo WhatsApp desligadas.')}
          label={<span><span className="block">{d.texts.marketing.label}</span><span className="block text-sm text-muted-foreground">{d.texts.marketing.text}</span></span>}
        />
      </div>
    </Card>
  );
}
