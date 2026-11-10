import { Fragment, type ReactNode } from 'react';
import { PublicLayout } from '@/layouts/PublicLayout';
import privacy from './privacidade.md?raw';
import terms from './termos.md?raw';
import './legal.css';

/** Documentos locais: somente títulos, parágrafos e links, sem HTML arbitrário. */
function paragraph(text: string): ReactNode[] {
  return text.split(/(\[[^\]]+\]\([^)]+\))/g).map((part, index) => {
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    return link ? <a key={index} href={link[2]}>{link[1]}</a> : <Fragment key={index}>{part}</Fragment>;
  });
}

function LegalDocument({ content }: { content: string }) {
  return (
    <PublicLayout wide>
      <article className="legal-document" aria-labelledby="legal-title">
        {content.trim().split(/\n\s*\n/).map((block, index) => {
          if (block.startsWith('# ')) return <h1 key={index} id="legal-title">{block.slice(2)}</h1>;
          if (block.startsWith('## ')) return <h2 key={index}>{block.slice(3)}</h2>;
          if (block.startsWith('### ')) return <h3 key={index}>{block.slice(4)}</h3>;
          return <p key={index}>{paragraph(block)}</p>;
        })}
      </article>
    </PublicLayout>
  );
}

export function PrivacyPage() {
  return <LegalDocument content={privacy} />;
}

export function TermsPage() {
  return <LegalDocument content={terms} />;
}
