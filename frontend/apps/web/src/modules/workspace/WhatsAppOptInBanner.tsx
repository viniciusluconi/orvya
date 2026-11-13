import { useState } from 'react';
import { Banner, Button, Checkbox, useToast } from '@orvya/ui';
import { errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { useSaveWhatsAppConsent, useWhatsAppConsent, useWhatsAppNotices } from '@/modules/profile/WhatsAppConsent';

/** "Agora não" esconde o aviso por 30 dias neste navegador (sem decisão gravada: continua no perfil). */
const HIDE_DAYS = 30;
const storageKey = (userId: string) => `orvya.whatsappOptIn.${userId}`;

function hiddenUntil(userId: string): number {
  try {
    return Number(window.localStorage.getItem(storageKey(userId)) ?? 0) || 0;
  } catch {
    return 0;
  }
}

/**
 * Aviso do primeiro acesso na Área de trabalho: receber no WhatsApp do Orvya os avisos da conta e da assinatura (e,
 * marcando, as novidades). Aparece só com as mensagens automáticas ligadas, o celular confirmado e sem decisão ainda;
 * aceitar manda as boas-vindas pelo WhatsApp.
 */
export function WhatsAppOptInBanner({ className }: { className?: string }) {
  const me = useMe();
  const toast = useToast();
  const on = useWhatsAppNotices() && !me.impersonation;
  const q = useWhatsAppConsent(on && !!me.user.phoneVerifiedAt);
  const save = useSaveWhatsAppConsent();
  const [marketing, setMarketing] = useState(false);
  const [hidden, setHidden] = useState(() => hiddenUntil(me.user.id) > Date.now());
  const d = q.data;
  if (!on || hidden || !d || !d.available || !d.phoneVerified || d.account !== null) return null;

  const later = () => {
    try {
      window.localStorage.setItem(storageKey(me.user.id), String(Date.now() + HIDE_DAYS * 86_400_000));
    } catch {
      // sem armazenamento: o aviso some só nesta visita
    }
    setHidden(true);
  };
  const accept = () =>
    save.mutate(marketing ? { account: true, marketing: true } : { account: true }, {
      onSuccess: () => toast.success('Pronto: os avisos da sua conta vão chegar no WhatsApp. Você pode mudar em Meu perfil › Notificações.'),
      onError: (e) => toast.error(errorMessage(e)),
    });

  return (
    <Banner
      tone="info"
      className={className}
      title="Receba os avisos da sua conta no WhatsApp"
      action={(
        <div className="flex flex-wrap gap-2">
          <Button size="sm" loading={save.isPending} onClick={accept}>Receber no WhatsApp</Button>
          <Button size="sm" variant="ghost" disabled={save.isPending} onClick={later}>Agora não</Button>
        </div>
      )}
    >
      <div className="flex flex-col gap-2">
        <p className="m-0">Boas-vindas, fim do teste, faturas, vencimentos e avisos de acesso, pelo WhatsApp oficial do Orvya{d.phone ? <> no número <span className="whitespace-nowrap">{d.phone}</span></> : null}. Para parar, é só responder PARAR.</p>
        <Checkbox label="Quero receber também novidades, dicas e ofertas (no máximo uma vez por semana)" checked={marketing} onCheckedChange={(v) => setMarketing(v === true)} />
      </div>
    </Banner>
  );
}
