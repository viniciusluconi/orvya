import { Badge, Icon } from '@orvya/ui';
import { freeTrial, useAccessSettings } from './accessData';

export type AccessShowcaseKind = 'login' | 'signup';

/**
 * Painel à direita das telas de acesso no computador (some abaixo de 1024 px): um pedaço vivo do Orvya desenhado com os
 * componentes do app, no lugar de uma captura de tela, como nos logins divididos dos SaaS de referência. No login e na
 * recuperação da senha, a publicação do DJEN chegando com o prazo calculado e a sugestão do Captain; no cadastro, a busca
 * pela OAB montando a carteira e as condições do teste grátis. Decorativo para os leitores de tela: o texto do título já
 * diz o essencial.
 */
export function AccessShowcase({ kind }: { kind: AccessShowcaseKind }) {
  return (
    <aside className="access-showcase" aria-label="O que o Orvya faz">
      <div className="access-showcase-inner">
        {kind === 'login' ? <PublicationShowcase /> : <SignupShowcase />}
      </div>
    </aside>
  );
}

function ShowcaseHeading({ eyebrow, title, children }: { eyebrow: string; title: string; children: string }) {
  return (
    <header className="access-showcase-heading">
      <p className="access-showcase-eyebrow">{eyebrow}</p>
      <h2>{title}</h2>
      <p>{children}</p>
    </header>
  );
}

/** Data de exemplo a `days` dias corridos de hoje, no formato curto (19/01). */
function exampleDate(days: number) {
  const date = new Date(Date.now() + days * 86_400_000);
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

function PublicationShowcase() {
  return (
    <>
      <ShowcaseHeading eyebrow="Publicações e prazos" title="A intimação chega com o prazo já calculado.">
        O Orvya acompanha o DJEN pelo seu nome e pela OAB e organiza os prazos para a equipe não perder
        nenhum.
      </ShowcaseHeading>
      <div className="access-showcase-stage" aria-hidden>
        <article className="access-showcase-card" data-delay="1">
          <div className="access-showcase-card-head">
            <span className="access-showcase-icon">
              <Icon name="newspaper" size="sm" />
            </span>
            <div className="min-w-0">
              <strong>Nova publicação</strong>
              <span>TJSP · 1012345-67.2026.8.26.0100</span>
            </div>
            <Badge tone="primary" pill>
              DJEN
            </Badge>
          </div>
          <p className="access-showcase-quote">
            Fica a parte autora intimada para manifestar-se sobre o laudo pericial, no prazo de 15 (quinze)
            dias.
          </p>
          <div className="access-showcase-card-foot">
            <span>
              <Icon name="calendar-check" size="xs" />
              Prazo: 15 dias úteis
            </span>
            <Badge tone="warning" pill>
              vence {exampleDate(21)}
            </Badge>
          </div>
        </article>
        <article className="access-showcase-card access-showcase-card--float" data-delay="2">
          <div className="access-showcase-card-head">
            <span className="access-showcase-icon" data-tone="captain">
              <Icon name="captain" size="sm" />
            </span>
            <div className="min-w-0">
              <strong>Captain</strong>
              <span>Quer que eu crie a tarefa para a Dra. Maria?</span>
            </div>
          </div>
          <div className="access-showcase-actions">
            <span data-primary>Criar tarefa</span>
            <span>Agora não</span>
          </div>
        </article>
      </div>
    </>
  );
}

const EXAMPLE_LAWSUITS = [
  { court: 'TJSP', number: '1004321-12.2025.8.26.0100', subject: 'Indenização por danos morais' },
  { court: 'TRT-2', number: '1000876-45.2026.5.02.0031', subject: 'Reclamação trabalhista' },
  { court: 'TRF-3', number: '5002345-90.2025.4.03.6100', subject: 'Benefício previdenciário' },
] as const;

function SignupShowcase() {
  const offer = freeTrial(useAccessSettings().data?.offer);
  return (
    <>
      <ShowcaseHeading eyebrow="Comece em minutos" title="Informe a OAB e seus processos chegam sozinhos.">
        Buscamos nos tribunais e montamos a sua carteira, pronta para acompanhar andamentos, publicações e
        prazos.
      </ShowcaseHeading>
      <div className="access-showcase-stage" aria-hidden>
        <article className="access-showcase-card" data-delay="1">
          <div className="access-showcase-card-head">
            <span className="access-showcase-icon">
              <Icon name="search" size="sm" />
            </span>
            <div className="min-w-0">
              <strong>Busca pela OAB SP 123.456</strong>
              <span>86 processos encontrados</span>
            </div>
            <Badge tone="success" pill>
              Concluída
            </Badge>
          </div>
          <ul className="access-showcase-list">
            {EXAMPLE_LAWSUITS.map((lawsuit) => (
              <li key={lawsuit.number}>
                <Icon name="check-circle" size="xs" />
                <span className="min-w-0">
                  <strong>{lawsuit.subject}</strong>
                  <span>
                    {lawsuit.court} · {lawsuit.number}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </article>
      </div>
      {offer && (
        <ul className="access-showcase-perks">
          <li>
            <Icon name="check" size="xs" aria-hidden />
            {offer.trialDays} dias grátis
          </li>
          <li>
            <Icon name="check" size="xs" aria-hidden />
            Sem cartão de crédito
          </li>
          <li>
            <Icon name="check" size="xs" aria-hidden />
            Nada é cobrado sem você escolher um plano
          </li>
        </ul>
      )}
    </>
  );
}
