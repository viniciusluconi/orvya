import { useQuery } from '@tanstack/react-query';
import { LogoSymbol } from '@orvya/ui';
import { api } from '@/lib/api';
import { freeTrial, useAccessSettings } from './accessData';

export type AccessShowcaseKind = 'login' | 'signup';

/**
 * Painel à direita das telas de acesso no computador (some abaixo de 1024 px). Em vez de telas de mentira, tipografia,
 * dados reais e a marca: no login e na senha, um fundo azul-tinta com degradê em malha, o símbolo do Orvya recortado e
 * as siglas dos tribunais cobertos (a mesma lista da página pública de cobertura); no cadastro, um fundo claro de pedra
 * com um horizonte azul e o teste grátis em destaque. Os dois têm grão leve, para o degradê não parecer chapado.
 */
export function AccessShowcase({ kind }: { kind: AccessShowcaseKind }) {
  return (
    <aside className="access-showcase" aria-label="Sobre o Orvya">
      <div className="access-showcase-inner" data-tone={kind === 'login' ? 'ink' : 'stone'}>
        {kind === 'login' ? <CourtsShowcase /> : <TrialShowcase />}
      </div>
    </aside>
  );
}

type PublicCoverage = {
  summary: { courts: number };
  groups: { courts: { acronym: string }[] }[];
};

/** Siglas usadas enquanto a cobertura não chega (ou se ela falhar). */
const FALLBACK_COURTS = [
  'TJSP',
  'TJRJ',
  'TJMG',
  'TJRS',
  'TJPR',
  'TJSC',
  'TJBA',
  'TJPE',
  'TJGO',
  'TJDFT',
  'TRF1',
  'TRF2',
  'TRF3',
  'TRF4',
  'TRF5',
  'TRF6',
  'TRT1',
  'TRT2',
  'TRT3',
  'TRT4',
  'TRT9',
  'TRT15',
  'STJ',
  'TST',
];

/** Tribunais cobertos (`/public/coverage`, a mesma fonte da página "Cobertura dos tribunais" do site). */
function useCoverage() {
  return useQuery({
    queryKey: ['public', 'coverage'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<PublicCoverage>('/public/coverage', undefined, { signal }),
    retry: false,
    staleTime: 10 * 60_000,
  });
}

function CourtsShowcase() {
  const data = useCoverage().data;
  const coverage = Array.isArray(data?.groups) && data.summary?.courts ? data : undefined;
  const courts =
    coverage?.groups.flatMap((group) => group.courts.map((court) => court.acronym)) ?? FALLBACK_COURTS;
  const half = Math.ceil(courts.length / 2);
  const rows = [courts.slice(0, half), courts.slice(half)];
  return (
    <>
      <ShowcaseMark />
      <div className="access-showcase-copy">
        <h2>
          {coverage ? `${coverage.summary.courts} tribunais.` : 'Tribunais de todo o Brasil.'}
          <span>Uma busca só.</span>
        </h2>
        <p>
          Processos, andamentos e publicações do DJEN reunidos no Orvya, com os prazos organizados para a sua
          equipe.
        </p>
      </div>
      <div className="access-showcase-courts" aria-hidden>
        {rows.map((row, index) => (
          <div key={index} className="access-showcase-marquee" data-reverse={index % 2 === 1 || undefined}>
            {/* A lista vai duas vezes para o deslize voltar ao começo sem salto. */}
            {[0, 1].map((copy) => (
              <span key={copy}>
                {row.map((acronym) => (
                  <span key={acronym}>{acronym}</span>
                ))}
              </span>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

function TrialShowcase() {
  const offer = freeTrial(useAccessSettings().data?.offer);
  return (
    <>
      <div className="access-showcase-copy">
        {offer ? (
          <p className="access-showcase-figure">
            <strong>{offer.trialDays}</strong>
            <span>dias para conhecer o Orvya inteiro, sem cartão de crédito.</span>
          </p>
        ) : (
          <h2>
            Comece hoje.
            <span>Seus processos chegam sozinhos.</span>
          </h2>
        )}
      </div>
      <ol className="access-showcase-steps">
        <li>
          <span>01</span>
          Informe a OAB e trazemos os seus processos dos tribunais.
        </li>
        <li>
          <span>02</span>
          As publicações do DJEN chegam com o prazo calculado.
        </li>
        <li>
          <span>03</span>
          {offer
            ? 'No fim do teste, você decide se quer um plano. Nada é cobrado antes.'
            : 'Convide a equipe e distribua as tarefas de cada prazo.'}
        </li>
      </ol>
    </>
  );
}

/** Símbolo do Orvya grande e recortado no canto, com o degradê da marca (definido no SVG oculto ao lado). */
function ShowcaseMark() {
  return (
    <div className="access-showcase-mark" aria-hidden>
      <svg width="0" height="0" style={{ position: 'absolute' }}>
        <defs>
          <linearGradient id="access-mark-gradient" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" style={{ stopColor: 'var(--identity-sky)', stopOpacity: 0.9 }} />
            <stop offset="55%" style={{ stopColor: 'var(--identity-primary-700)', stopOpacity: 0.55 }} />
            <stop offset="100%" style={{ stopColor: 'var(--identity-primary-700)', stopOpacity: 0 }} />
          </linearGradient>
        </defs>
      </svg>
      <LogoSymbol size={420} />
    </div>
  );
}
