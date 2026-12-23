import { CaptainEmblem, CaptainMark } from '@/modules/captain/icons';
import { freeTrial, useAccessSettings } from './accessData';

export type AccessShowcaseKind = 'login' | 'signup';

/**
 * Painel à direita das telas de acesso no computador (some abaixo de 1024 px). Em vez de telas de mentira, tipografia,
 * dados reais e a marca: no login e na senha, um fundo azul-tinta com degradê em malha, a marca do Assistente recortada,
 * e os 100 créditos gratuitos (15/12/2026); no cadastro, um fundo claro de pedra
 * com um horizonte azul e o teste grátis em destaque. Os dois têm grão leve, para o degradê não parecer chapado.
 */
export function AccessShowcase({ kind }: { kind: AccessShowcaseKind }) {
  return (
    <aside className="access-showcase" aria-label="Sobre o Orvya">
      <div className="access-showcase-inner" data-tone={kind === 'login' ? 'ink' : 'stone'}>
        {kind === 'login' ? <CaptainShowcase /> : <TrialShowcase />}
      </div>
    </aside>
  );
}

function CaptainShowcase() {
  return (
    <>
      <ShowcaseMark />
      <div className="access-showcase-copy">
        <span className="access-showcase-badge">
          <CaptainEmblem size={22} />
          Assistente · assistente jurídico
          <span className="access-showcase-beta">Beta</span>
        </span>
        <h2>
          100 créditos gratuitos.
          <span>Para conhecer o Assistente.</span>
        </h2>
        <p>
          O Assistente lê as suas publicações, PDFs e documentos do Word, calcula prazos e pesquisa em fontes oficiais,
          sempre com os seus processos à vista.
        </p>
        <p className="access-showcase-note">Créditos gratuitos por tempo limitado durante o Beta.</p>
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

/** Marca do Assistente grande e recortada no canto, no degradê azul → azul bebê dele (definido no SVG oculto ao lado). */
function ShowcaseMark() {
  return (
    <div className="access-showcase-mark" aria-hidden>
      <svg width="0" height="0" style={{ position: 'absolute' }}>
        <defs>
          <linearGradient id="access-mark-gradient" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" style={{ stopColor: 'var(--identity-sky)', stopOpacity: 0.85 }} />
            <stop offset="55%" style={{ stopColor: 'var(--identity-captain-violet)', stopOpacity: 0.5 }} />
            <stop offset="100%" style={{ stopColor: 'var(--identity-captain-violet)', stopOpacity: 0 }} />
          </linearGradient>
        </defs>
      </svg>
      <CaptainMark size={440} className="" />
    </div>
  );
}
