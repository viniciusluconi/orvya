import type { PlanChangePreview } from '@orvya/shared';
import { Banner, DescriptionList, Icon } from '@orvya/ui';
import { date, money } from '@/lib/format';

/** Valores calculados pelo mesmo contrato que efetiva a mudança no servidor. */
export function PlanChangeSummary({ quote }: { quote: PlanChangePreview }) {
  const cycle = (value: string) => (value === 'YEARLY' ? 'ano' : 'mês');
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border bg-muted/30 p-4">
          <p className="text-xs text-muted-foreground">Plano atual</p>
          <p className="mt-2">{quote.current.planName}</p>
          <p className="mt-1 text-sm tabular-nums">
            {money(quote.current.price)}
            <span className="text-muted-foreground">/{cycle(quote.current.cycle)}</span>
          </p>
        </div>
        <div className="rounded-lg border border-primary/40 bg-primary/5 p-4">
          <p className="flex items-center gap-1.5 text-xs text-primary-text">
            <Icon name="arrow-right" size="xs" />
            Novo plano
          </p>
          <p className="mt-2">{quote.next.planName}</p>
          <p className="mt-1 text-sm tabular-nums">
            {money(quote.next.price)}
            <span className="text-ink-neutral/75">/{cycle(quote.next.cycle)}</span>
          </p>
        </div>
      </div>
      <Banner
        tone="info"
        title={quote.when === 'NEXT_RENEWAL' ? 'Mudança na próxima renovação' : 'Mudança com efeito imediato'}
      >
        {quote.when === 'NEXT_RENEWAL'
          ? `Seu plano atual continua até ${date(quote.effectiveAt)}. A nova cobrança seguirá o valor e o período do novo plano.`
          : Number(quote.prorationAmount) > 0
            ? 'Será emitida uma fatura com o ajuste calculado para esta mudança. Confira o valor antes de confirmar.'
            : 'Não será cobrada diferença por esta mudança. As próximas cobranças seguirão o novo valor.'}
      </Banner>
      <DescriptionList
        items={[
          ['Vigência', date(quote.effectiveAt)],
          [
            'Cobrança da diferença',
            <strong key="amount" className="text-lg tabular-nums">
              {money(quote.prorationAmount)}
            </strong>,
          ],
          [
            'Próxima renovação',
            quote.renewalAt ? date(quote.renewalAt) : 'Conforme início do próximo período',
          ],
        ]}
      />
      {quote.excess.length > 0 && (
        <Banner tone="warning" title="Uso acima dos limites do novo plano">
          A mudança pode ser concluída. O que já existe é mantido, mas novas inclusões nestes itens ficam
          bloqueadas até o uso voltar ao limite do plano.
          <ul className="mt-2 list-disc pl-5">
            {quote.excess.map((item) => (
              <li key={item.key}>
                {item.label}: usa {item.used.toLocaleString('pt-BR')}; permite{' '}
                {item.max.toLocaleString('pt-BR')}.
                {item.key === 'monitoredLawsuits' && (
                  <>
                    {' '}
                    {item.used - item.max === 1
                      ? '1 monitoramento ficará suspenso: o mais recente. Os outros continuam ativos.'
                      : `${(item.used - item.max).toLocaleString('pt-BR')} monitoramentos ficarão suspensos: os mais recentes. Os mais antigos continuam ativos.`}
                  </>
                )}
              </li>
            ))}
          </ul>
        </Banner>
      )}
    </div>
  );
}
