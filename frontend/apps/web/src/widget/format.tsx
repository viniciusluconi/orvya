import { Fragment, type ReactNode } from 'react';

// Marcação do WhatsApp nas mensagens do widget (a mesma da equipe no Atendimento): *negrito*, _itálico_, ~riscado~,
// ```monoespaçado``` e links http(s) clicáveis, que abrem em outra aba. Sem HTML: o texto nunca vira markup.

const TOKEN = /(```[\s\S]+?```|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g;

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const match of text.matchAll(TOKEN)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const t = match[0];
    const k = `${key}-${i++}`;
    if (t.startsWith('```')) out.push(<code key={k} className="rounded bg-black/5 px-1 font-mono text-[0.92em]">{t.slice(3, -3)}</code>);
    else if (t.startsWith('*')) out.push(<strong key={k}>{inline(t.slice(1, -1), k)}</strong>);
    else if (t.startsWith('_')) out.push(<em key={k}>{inline(t.slice(1, -1), k)}</em>);
    else if (t.startsWith('~')) out.push(<s key={k}>{inline(t.slice(1, -1), k)}</s>);
    else out.push(<a key={k} href={t} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2 [overflow-wrap:anywhere]">{t}</a>);
    last = at + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function FormattedText({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {inline(line, String(i))}
          {i < lines.length - 1 && <br />}
        </Fragment>
      ))}
    </>
  );
}
