import { EmptyState } from '@orvya/ui';
import { OfficeAiCreditsCard } from '@/modules/aiAnalysis/OfficeAiCreditsCard';

/**
 * Configurações › Créditos de IA (desde 28/11/2026): saldo, custos por tarefa, extrato e compra de pacotes. A aba só
 * aparece com a cobrança por créditos ligada; quem chega pelo endereço sem ela vê o aviso.
 */
export default function AiCreditsTab() {
  return (
    <OfficeAiCreditsCard
      empty={<EmptyState illustration="plans" title="Créditos de IA indisponíveis" description="A cobrança por créditos de IA não está ativa para este escritório." />}
    />
  );
}
