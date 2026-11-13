import { Fragment, type ReactNode } from 'react';
import { Icon } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import type { TemplatePreview } from './types';

// Partes do WhatsApp usadas pelo Atendimento e pelo painel de modelos: texto com a formatação do WhatsApp e a prévia
// da mensagem como ela chega no celular. Só tokens de cor (chat-wallpaper, chat-incoming, chat-outgoing).

const LINK = /(https:\/\/[^\s<]+[^\s<.,;:!?)])/g;

/** Trecho de uma linha com *negrito*, _itálico_ e ~riscado~ (sem HTML: o texto vem de quem escreveu). */
function inline(text: string, links: boolean, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /\*([^*\n]+)\*|(^|\s)_([^_\n]+)_(?=\s|$|[.,!?])|~([^~\n]+)~/g;
  let last = 0;
  let n = 0;
  const plain = (value: string) => {
    if (!value) return;
    if (!links) {
      out.push(value);
      return;
    }
    let cursor = 0;
    for (const m of value.matchAll(LINK)) {
      if (m.index! > cursor) out.push(value.slice(cursor, m.index));
      out.push(<a key={`${key}-a${n++}`} href={m[0]} target="_blank" rel="noopener noreferrer" className="break-all text-primary-text underline">{m[0]}</a>);
      cursor = m.index! + m[0].length;
    }
    if (cursor < value.length) out.push(value.slice(cursor));
  };
  for (const m of text.matchAll(pattern)) {
    plain(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(<strong key={`${key}-b${n++}`} className="font-semibold">{m[1]}</strong>);
    else if (m[3] !== undefined) {
      out.push(m[2]);
      out.push(<em key={`${key}-i${n++}`}>{m[3]}</em>);
    } else out.push(<s key={`${key}-s${n++}`}>{m[4]}</s>);
    last = m.index! + m[0].length;
  }
  plain(text.slice(last));
  return out;
}

/** Texto com a formatação do WhatsApp; com `links`, os endereços https viram links. */
export function WaText({ text, links = false }: { text: string; links?: boolean }) {
  const lines = text.split('\n');
  return <>{lines.map((line, i) => <Fragment key={i}>{i > 0 && <br />}{inline(line, links, `l${i}`)}</Fragment>)}</>;
}

/** Prévia da mensagem como aparece no WhatsApp: balão, rodapé e botões. */
export function WaPreview({ preview, auth = false, sender, compact = false }: { preview: TemplatePreview; auth?: boolean; sender?: string | null; compact?: boolean }) {
  return (
    <div className={cn('rounded-md bg-chat-wallpaper', compact ? 'p-3' : 'p-5')} aria-label="Prévia da mensagem no WhatsApp">
      {sender && <p className="m-0 mb-3 flex justify-center"><span className="rounded-md bg-chat-incoming px-3 py-[5px] text-xs leading-4 text-muted-foreground shadow-sm">{sender}</span></p>}
      <div className="max-w-[340px]">
        <div className="rounded-md rounded-tl-none bg-chat-incoming px-3 pt-2 pb-1.5 shadow-sm">
          {preview.media && <p className="m-0 mb-2 flex items-center gap-2 rounded-sm bg-muted px-3 py-6 text-sm text-muted-foreground"><Icon name="description" aria-hidden />Cabeçalho com {preview.media === 'image' ? 'imagem' : preview.media === 'video' ? 'vídeo' : 'documento'}</p>}
          {preview.header && <p className="m-0 mb-1 text-sm font-semibold break-words">{preview.header}</p>}
          {preview.body ? <p className="m-0 text-sm leading-5 break-words text-foreground"><WaText text={preview.body} /></p> : <p className="m-0 text-sm text-muted-foreground italic">Escreva o texto da mensagem…</p>}
          {preview.footer && <p className="m-0 mt-1 text-xs text-muted-foreground">{preview.footer}</p>}
          <p className="m-0 mt-0.5 flex items-center justify-end gap-1 text-[11px] text-muted-foreground">10:24<Icon name="done_all" size="xs" className="text-primary" aria-hidden /></p>
        </div>
        {preview.buttons.map((b, i) => (
          <div key={i} className="mt-0.5 flex items-center justify-center gap-2 rounded-md bg-chat-incoming px-3 py-2 text-sm font-medium text-primary-text shadow-sm">
            <Icon name={auth || b.type === 'OTP' || b.type === 'COPY_CODE' ? 'content_copy' : b.type === 'QUICK_REPLY' ? 'undo' : 'open_in_new'} aria-hidden />{b.text}
          </div>
        ))}
      </div>
    </div>
  );
}
