import { useState } from 'react';
import { Icon, useToast, type IconName } from '@orvya/ui';
import type { OutButton, OutInteractive } from './types';

const KIND_ICON: Record<NonNullable<OutButton['kind']>, IconName> = { url: 'external-link', phone: 'phone', copy: 'copy', reply: 'undo', other: 'undo' };

/** Arquivo do cabeçalho do modelo (o arquivo em si não fica guardado na conversa). */
export const TEMPLATE_MEDIA: Record<string, string> = { image: 'Imagem no cabeçalho', video: 'Vídeo no cabeçalho', document: 'Documento no cabeçalho', location: 'Localização no cabeçalho' };

const row = 'flex w-full items-center justify-center gap-1.5 px-3 py-2 text-center text-sm font-medium text-primary-text';
const action = `${row} hover:bg-foreground/5 focus-visible:bg-foreground/5 focus-visible:outline-none`;

/**
 * Botões de uma mensagem enviada, como o WhatsApp mostra. No modelo: o link abre em outra aba, o telefone liga e o
 * Copiar código copia o cupom; a resposta rápida só a pessoa toca. Na lista, o botão mostra as opções enviadas.
 */
export function MessageButtons({ interactive }: { interactive: OutInteractive }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      toast.success('Código copiado.');
    } catch {
      toast.error('Não foi possível copiar o código.');
    }
  };

  const button = (b: OutButton, i: number) => {
    const icon = b.kind ? <Icon name={KIND_ICON[b.kind]} size="xs" aria-hidden /> : null;
    if (b.kind === 'url' && b.url) {
      return <a key={i} href={b.url} target="_blank" rel="noopener noreferrer" title={b.url} className={action}>{icon}{b.title}</a>;
    }
    if (b.kind === 'phone' && b.phone) {
      return <a key={i} href={`tel:${b.phone.replace(/[^\d+]/g, '')}`} title={b.phone} className={action}>{icon}{b.title}</a>;
    }
    if (b.kind === 'copy' && b.code) {
      return <button key={i} type="button" onClick={() => void copy(b.code!)} title={b.code} className={action}>{icon}{b.title}</button>;
    }
    const hint = b.kind === 'url' ? 'Link completado no envio' : b.kind === 'copy' ? 'Código preenchido no envio' : 'A pessoa toca no WhatsApp';
    return <span key={i} title={hint} className={row}>{icon}{b.title}</span>;
  };

  return (
    <div className="-mr-[7px] -mb-2 -ml-[9px] mt-1.5 divide-y divide-border border-t border-border">
      {interactive.type === 'list'
        ? (
          <>
            <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={action}>
              <Icon name="list-ul" size="xs" aria-hidden />{interactive.button ?? 'Escolher'}
              {!!interactive.rows?.length && <Icon name={open ? 'angle-up' : 'angle-down'} size="xs" aria-hidden />}
            </button>
            {open && (interactive.rows ?? []).map((r) => (
              <div key={r.id} className="px-3 py-2 text-sm">
                <p className="m-0 text-foreground">{r.title}</p>
                {r.description && <p className="m-0 text-xs text-muted-foreground">{r.description}</p>}
              </div>
            ))}
          </>
        )
        : (interactive.buttons ?? []).map(button)}
    </div>
  );
}
