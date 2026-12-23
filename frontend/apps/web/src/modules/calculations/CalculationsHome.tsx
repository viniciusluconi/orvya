import { Link, useSearchParams } from 'react-router-dom';
import { Badge, Banner, Icon, PageHeader, type IconName } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import CalculationsPage from './CalculationsPage';
import { useRgpsEnabled, useRgpsIntegration } from './rgps/api';

type CalculatorCard = {
  to: string;
  title: string;
  description: string;
  icon: IconName;
  /** Calculada pela Fábrica: sem a integração ativa, fica indisponível. */
  integration?: boolean;
};

export const CALCULATOR_CARDS: CalculatorCard[] = [
  {
    to: '/app/calculos/novo',
    title: 'Atualização judicial',
    description: 'Correção, juros e honorários de débitos.',
    icon: 'trend-up',
  },
  {
    to: '/app/calculos/rgps/utilidades',
    title: 'Utilidades',
    description: 'Tempo, prescrição, simuladores e PDF.',
    icon: 'wrench',
  },
  {
    to: '/app/calculos/rgps/beneficios',
    title: 'RGPS Benefícios',
    description: 'Tempo de contribuição e RMI.',
    icon: 'user-clock',
    integration: true,
  },
  {
    to: '/app/calculos/rgps/atrasados',
    title: 'RGPS Atrasados',
    description: 'Atrasados e valor da causa.',
    icon: 'usd-circle',
    integration: true,
  },
  {
    to: '/app/calculos/meus',
    title: 'Meus cálculos',
    description: 'Cálculos salvos do escritório.',
    icon: 'folder-open',
  },
];

/** Filtros da lista de atualização judicial: com eles na URL, a lista abre direto (links antigos e dos processos). */
const LIST_PARAMS = ['q', 'status', 'matterId', 'contactId'];

/**
 * Página inicial de Cálculos: as calculadoras em cards, todos na mesma aparência (ícone, título e
 * descrição). Sem a funcionalidade `rgpsCalculations` liberada, segue a lista de cálculos de atualização.
 */
export default function CalculationsHome() {
  const enabled = useRgpsEnabled();
  const [params] = useSearchParams();
  const integration = useRgpsIntegration(enabled);
  if (!enabled || LIST_PARAMS.some((p) => params.has(p))) return <CalculationsPage />;
  return (
    <div className="min-w-0">
      <PageHeader title="Cálculos" />
      {integration.data && !integration.data.active && (
        <Banner tone="warning" className="mb-5">
          {integration.data.message}
        </Banner>
      )}
      <nav aria-label="Calculadoras">
        <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
          {CALCULATOR_CARDS.map((card) => {
            // Benefícios e atrasados são calculados pela Fábrica: sem a integração ativa (o aviso acima), o card não
            // pode parecer clicável para só falhar na tela seguinte. As utilidades rodam no próprio Orvya.
            const unavailable = !!card.integration && !!integration.data && !integration.data.active;
            const content = (
              <>
                <span className="flex items-center gap-3">
                  <span
                    aria-hidden
                    className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
                  >
                    <Icon name={card.icon} />
                  </span>
                  <span className="text-base font-medium text-foreground">{card.title}</span>
                  {unavailable && (
                    <Badge tone="warning" className="ml-auto">
                      Indisponível
                    </Badge>
                  )}
                </span>
                <span className="text-sm text-muted-foreground">{card.description}</span>
              </>
            );
            // Com a descrição em poucas palavras, o card não precisa mais da altura de três linhas de texto.
            const cardClass =
              'flex h-full min-h-32 flex-col gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground no-underline transition-colors';
            return (
              <li key={card.to} className="min-w-0">
                {unavailable ? (
                  <div aria-disabled="true" className={cn(cardClass, 'cursor-not-allowed opacity-60')}>
                    {content}
                  </div>
                ) : (
                  <Link
                    to={card.to}
                    className={cn(
                      cardClass,
                      'hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                    )}
                  >
                    {content}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
