import { Banner, Icon } from '@orvya/ui';
import { plural } from '@/lib/format';
import { sendingPaused, type OdsignPlan } from './api';
import { OdsignAppLink } from './parts';

/**
 * Uso do mês no plano do ODSign, no Configurar envelope: só orienta (o plano pode mudar entre a leitura e o envio, e quem
 * decide é o ODSign). Com os envios parados ou sem envelopes restantes, o aviso diz o que acontece e leva ao plano. Com o
 * excedente ligado, os envios seguem depois do limite: `remaining` vem maior que a sobra do plano ou nulo (sem teto).
 */
export function PlanUsageHint({ plan }: { plan: OdsignPlan | null | undefined }) {
  const envelopes = plan?.usage?.envelopes;
  if (!plan || !envelopes) return null;
  const name = plan.plan.name ? ` ${plan.plan.name}` : '';
  const link = plan.links.plan ? (
    <OdsignAppLink url={plan.links.plan}>Ver o plano no ODSign</OdsignAppLink>
  ) : null;
  if (sendingPaused(plan)) {
    return (
      <Banner tone="warning" title="Os envios da conta do ODSign estão parados">
        {plan.plan.status === 'suspended'
          ? 'Há uma cobrança vencida no ODSign, e os envios voltam depois do pagamento.'
          : 'A conta precisa contratar um plano no ODSign para voltar a enviar.'}{' '}
        Enquanto isso, dá para guardar o envelope como rascunho. {link}
      </Banner>
    );
  }
  if (envelopes.limit !== null && envelopes.remaining !== null && envelopes.remaining <= 0) {
    return (
      <Banner tone="warning" title={`O limite de envelopes do mês do plano${name} do ODSign foi atingido`}>
        O ODSign recusa novos envios até o próximo mês ou até o limite aumentar: com outro plano, com o
        excedente ligado ou, no Pague pelo uso, com a primeira fatura paga. O rascunho continua disponível.{' '}
        {link}
      </Banner>
    );
  }
  const overage =
    envelopes.limit !== null &&
    (envelopes.remaining === null || envelopes.remaining > Math.max(0, envelopes.limit - envelopes.used));
  return (
    <p className="m-0 flex items-start gap-2 text-sm text-muted-foreground">
      <Icon name="receipt" size="xs" aria-hidden className="mt-0.5 shrink-0" />
      <span>
        Plano{name} do ODSign:{' '}
        {envelopes.limit === null
          ? `${plural(envelopes.used, 'envelope', 'envelopes')} no mês, sem limite`
          : `${envelopes.used.toLocaleString('pt-BR')} de ${plural(envelopes.limit, 'envelope', 'envelopes')} no mês`}
        .{overage && ' Depois do limite, o ODSign cobra cada envelope como excedente.'} {link}
      </span>
    </p>
  );
}
