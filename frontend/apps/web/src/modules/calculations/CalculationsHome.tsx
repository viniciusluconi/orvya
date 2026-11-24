import { Link, useSearchParams } from 'react-router-dom';
import { Banner, Icon, PageHeader, type IconName } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import CalculationsPage from './CalculationsPage';
import { useRgpsEnabled, useRgpsIntegration } from './rgps/api';

type Tone = 'navy' | 'primary' | 'warning' | 'graphite' | 'success';

/** Faixa do topo, quadro do ícone e título de cada card, nos tons do design system (claro e escuro). */
const TONES: Record<Tone, { stripe: string; tile: string; title: string }> = {
  navy: { stripe: 'border-t-foreground', tile: 'bg-muted text-foreground', title: 'text-foreground' },
  primary: { stripe: 'border-t-primary', tile: 'bg-primary-soft text-primary-soft-foreground', title: 'text-primary-text' },
  warning: { stripe: 'border-t-warning', tile: 'bg-warning-soft text-warning-soft-foreground', title: 'text-warning-soft-foreground' },
  graphite: { stripe: 'border-t-muted-foreground', tile: 'bg-muted text-muted-foreground', title: 'text-foreground' },
  success: { stripe: 'border-t-success', tile: 'bg-success-soft text-success-soft-foreground', title: 'text-success-soft-foreground' },
};

type CalculatorCard = { to: string; title: string; description: string; icon: IconName; tone: Tone };

export const CALCULATOR_CARDS: CalculatorCard[] = [
  { to: '/app/calculos/novo', title: 'Atualização judicial', description: 'Correção monetária, juros, multas e honorários de débitos judiciais com índices oficiais, com a memória de cálculo.', icon: 'receipt_long', tone: 'navy' },
  { to: '/app/calculos/rgps/beneficios', title: 'RGPS Benefícios', description: 'Tempo de contribuição, análise de benefícios pelas regras da EC 103/2019 e renda mensal inicial (RGPS).', icon: 'schedule', tone: 'primary' },
  { to: '/app/calculos/rgps/atrasados', title: 'RGPS Atrasados', description: 'Atrasados em ações previdenciárias e valor da causa, com honorários, multa e alçada (RGPS).', icon: 'paid', tone: 'warning' },
  { to: '/app/calculos/rgps/utilidades', title: 'RGPS Utilidades', description: 'Tempo especial, soma de tempo, conversor, prescrição, simuladores, segmentador de PDF e extrator de padrões (RGPS).', icon: 'build', tone: 'graphite' },
  { to: '/app/calculos/meus', title: 'Meus cálculos', description: 'Todos os cálculos salvos do escritório, com os processos e as pessoas vinculados.', icon: 'folder_open', tone: 'success' },
];

/** Filtros da lista de atualização judicial: com eles na URL, a lista abre direto (links antigos e dos processos). */
const LIST_PARAMS = ['q', 'status', 'matterId', 'contactId'];

/**
 * Página inicial de Cálculos: as calculadoras em cards, no padrão dos da Fábrica de Cálculos (faixa colorida, ícone,
 * título e descrição). Sem a funcionalidade `rgpsCalculations` liberada, segue a lista de cálculos de atualização.
 */
export default function CalculationsHome() {
  const enabled = useRgpsEnabled();
  const [params] = useSearchParams();
  const integration = useRgpsIntegration(enabled);
  if (!enabled || LIST_PARAMS.some((p) => params.has(p))) return <CalculationsPage />;
  return (
    <div className="min-w-0">
      <PageHeader title="Cálculos" subtitle="Escolha a calculadora. Os cálculos salvos ficam em Meus cálculos, vinculados aos processos e às pessoas." />
      {integration.data && !integration.data.active && <Banner tone="warning" className="mb-5">{integration.data.message}</Banner>}
      <nav aria-label="Calculadoras">
        <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
          {CALCULATOR_CARDS.map((card) => {
            const tone = TONES[card.tone];
            return (
              <li key={card.to} className="min-w-0">
                <Link
                  to={card.to}
                  className={cn(
                    'flex h-full min-h-40 flex-col gap-3 rounded-lg border border-t-4 border-border bg-card p-4 text-card-foreground no-underline transition-colors',
                    'hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                    tone.stripe,
                  )}
                >
                  <span className="flex items-center gap-3">
                    <span aria-hidden className={cn('flex size-10 shrink-0 items-center justify-center rounded-md', tone.tile)}><Icon name={card.icon} /></span>
                    <span className={cn('text-base font-medium', tone.title)}>{card.title}</span>
                  </span>
                  <span className="text-sm text-muted-foreground">{card.description}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <p className="mt-6 text-xs text-muted-foreground">
        As calculadoras RGPS usam a API pública da Fábrica de Cálculos, mantida pelo Tribunal Regional Federal da 3ª Região. O resultado é uma ferramenta de apoio, sem caráter oficial, e deve ser conferido antes de ser usado.
      </p>
    </div>
  );
}
