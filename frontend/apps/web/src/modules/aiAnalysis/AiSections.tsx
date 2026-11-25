import { Fragment } from 'react';
import { Tooltip } from '@orvya/ui';
import type { AiSection, DocumentCitation } from './api';

const pageLabel = (c: DocumentCitation) => (c.page ? (c.endPage ? `p. ${c.page}–${c.endPage}` : `p. ${c.page}`) : 'trecho');

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'fonte';
  }
};

/**
 * Marcador de citação: a página (PDF) ou "trecho" (texto), com o texto citado ao passar o mouse ou focar; a página
 * oficial encontrada (jurisprudência) vira link para a fonte.
 */
function Cite({ c }: { c: DocumentCitation }) {
  const chip = 'mx-0.5 inline-flex items-center rounded-sm border border-border px-1 align-baseline text-xs text-primary-text tabular-nums';
  if (c.url) {
    return (
      <Tooltip content={<span className="block max-w-80 whitespace-pre-wrap">{c.title ? `${c.title}: ` : ''}“{c.quote}”</span>}>
        <a className={`${chip} hover:underline`} href={c.url} target="_blank" rel="noopener noreferrer" aria-label={`Fonte: ${c.title ?? host(c.url)}`}>
          {host(c.url)}
        </a>
      </Tooltip>
    );
  }
  return (
    <Tooltip content={<span className="block max-w-80 whitespace-pre-wrap">“{c.quote}”</span>}>
      <button type="button" className={`${chip} cursor-help`} aria-label={`Citação, ${pageLabel(c)}: ${c.quote}`}>
        {pageLabel(c)}
      </button>
    </Tooltip>
  );
}

/** Seções em texto com as citações de cada trecho (leitura e revisão de documento, jurisprudência). */
export function AiSectionsView({ sections }: { sections: AiSection[] }) {
  return (
    <>
      {sections.map((s, i) => (
        <section key={i} className="stack-sm">
          <h3 className="m-0 text-base font-normal">{s.title}</h3>
          <p className="m-0 text-sm leading-[1.6] whitespace-pre-wrap">
            {s.parts.map((p, j) => (
              <Fragment key={j}>
                {p.text}
                {p.citations.map((c, k) => <Cite key={k} c={c} />)}
              </Fragment>
            ))}
          </p>
        </section>
      ))}
    </>
  );
}
