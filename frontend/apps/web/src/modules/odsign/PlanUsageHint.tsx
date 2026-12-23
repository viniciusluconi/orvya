import { Banner, Icon } from '@orvya/ui';
import { plural } from '@/lib/format';
import type { OdsignPlan } from './api';
import { OdsignAppLink } from './parts';

/**
 * Uso do mês no plano do ODSign, no Configurar envelope: só orienta (o plano pode mudar entre a leitura e o envio, e quem
 * decide é o ODSign). Sem envelopes restantes, o aviso diz o que acontece e leva ao plano.
 */
export function PlanUsageHint({ plan }: { plan: OdsignPlan | null | undefined }) {
  const envelopes = plan?.usage?.envelopes;
  if (!plan || !envelopes) return null;
  const name = plan.plan.name ? ` ${plan.plan.name}` : '';
  const link = plan.links.plan ? (
    <OdsignAppLink url={plan.links.plan}>Ver o plano no ODSign</OdsignAppLink>
  ) : null;
  if (envelopes.limit !== null && (envelopes.remaining ?? 0) <= 0) {
    return (
      <Banner tone="warning" title={`O limite de envelopes do mês do plano${name} do ODSign foi atingido`}>
        O ODSign recusa novos envios até o próximo mês ou até a conta mudar de plano. O rascunho continua
        disponível. {link}
      </Banner>
    );
  }
  return (
    <p className="m-0 flex items-start gap-2 text-sm text-muted-foreground">
      <Icon name="receipt" size="xs" aria-hidden className="mt-0.5 shrink-0" />
      <span>
        Plano{name} do ODSign:{' '}
        {envelopes.limit === null
          ? `${plural(envelopes.used, 'envelope', 'envelopes')} no mês, sem limite`
          : `${envelopes.used.toLocaleString('pt-BR')} de ${plural(envelopes.limit, 'envelope', 'envelopes')} no mês`}
        . {link}
      </span>
    </p>
  );
}
