import { useRef, useState, type KeyboardEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Icon, IconButton, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@orvya/ui/shadcn/dropdown-menu';
import { errorMessage } from '@/lib/api';
import { escapeHtml, MAIL_KEY, useLibrary, type Message } from './mailShared';
import { prefix, replyAllCcOf, replyTargetOf, sendMail, type ComposeMode, type ComposeSeed } from './Compose';

type ReplyMode = Exclude<ComposeMode, 'new'>;
const MAX_TOTAL = 20 * 1024 * 1024;
const MODE_LABEL: Record<ReplyMode, string> = { reply: 'Responder', replyAll: 'Responder a todos', forward: 'Encaminhar' };

/** Texto simples da caixa de resposta em HTML de e-mail: um parágrafo por bloco, quebras de linha preservadas. */
const textToHtml = (text: string) => text.trim()
  ? text.trim().split(/\n{2,}/).map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`).join('')
  : '';

/**
 * Caixa de resposta presa ao fim da leitura, no formato do editor de respostas do Chatwoot: o modo (Responder, Responder a
 * todos, Encaminhar) no alto, as linhas Para, Cc e Cco, o texto e, embaixo, anexar, modelo, assinatura e Enviar
 * (Ctrl + Enter). A assinatura padrão e a citação entram no envio, como na janela de escrever; "Expandir" leva o
 * rascunho para a janela inteira, com o editor de texto rico.
 */
export function ReplyBox({ message, address, onExpand }: { message: Message; address: string | null; onExpand: (seed: ComposeSeed) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const library = useLibrary();
  const fileInput = useRef<HTMLInputElement>(null);
  const replyAllCc = replyAllCcOf(message, address);
  const multi = replyAllCc.length > 0;
  const recipientFor = (mode: ReplyMode) => (mode === 'forward' ? '' : replyTargetOf(message, address));
  const [mode, setMode] = useState<ReplyMode>('reply');
  const [to, setTo] = useState(() => recipientFor('reply'));
  const [cc, setCc] = useState('');
  const [bcc, setBcc] = useState('');
  const [showCc, setShowCc] = useState(false);
  const [showBcc, setShowBcc] = useState(false);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [signatureId, setSignatureId] = useState<string | null>(null);
  const signatures = library.data?.signatures ?? [];
  const sigId = signatureId ?? signatures.find((s) => s.default)?.id ?? '';
  const signature = signatures.find((s) => s.id === sigId) ?? null;

  const pickMode = (next: ReplyMode) => {
    setMode(next);
    setTo(recipientFor(next));
    setCc(next === 'replyAll' ? replyAllCc.join(', ') : '');
    setShowCc(next === 'replyAll' && multi);
  };
  const subject = prefix(message.subject, mode === 'forward' ? 'Enc' : 'Re');
  const send = useMutation({
    mutationFn: () => sendMail({ mode, source: message, to, cc, bcc, subject, html: textToHtml(text), files, signatureHtml: signature?.html ?? null }),
    onMutate: () => toast.loading('Enviando…'),
    onSuccess: (_r, _v, id) => {
      toast.success('E-mail enviado.', { id });
      setText('');
      setFiles([]);
      void qc.invalidateQueries({ queryKey: MAIL_KEY });
    },
    onError: (e, _v, id) => toast.error(e instanceof Error && !('status' in e) ? e.message : errorMessage(e), { id }),
  });
  const applyTemplate = (id: string) => {
    const template = library.data?.templates.find((t) => t.id === id);
    if (!template) return;
    const name = (message.from?.name ?? '').trim().split(/\s+/)[0] ?? '';
    const plain = template.html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p[^>]*>/gi, '\n\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');
    setText(plain.replace(/\{\{\s*nome\s*\}\}/gi, name || '{{nome}}').trim());
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !send.isPending) {
      event.preventDefault();
      send.mutate();
    }
  };
  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const next = [...files, ...Array.from(list)].slice(0, 10);
    if (next.reduce((sum, f) => sum + f.size, 0) > MAX_TOTAL) { toast.error('Os anexos passam de 20 MB.'); return; }
    setFiles(next);
  };
  const row = 'mx-3 flex min-h-9 items-center gap-2 border-0 border-b border-solid border-border';
  const bare = 'min-w-0 flex-1 border-0 bg-transparent p-0 text-sm text-foreground outline-none placeholder:text-(--sa-faint) focus:shadow-none focus-visible:shadow-none focus-visible:outline-none';
  const linkButton = 'cursor-pointer border-0 bg-transparent p-0 text-xs font-medium text-primary hover:underline';

  return (
    <section aria-label="Responder" className="sticky bottom-0 z-10 mx-4 mt-8 mb-4 rounded-xl border border-border bg-card text-sm shadow-[0_4px_16px_rgb(0_0_0/0.06)]">
      <div className="flex h-13 items-center justify-between gap-2 pr-2 pl-3">
        <div role="radiogroup" aria-label="Tipo de resposta" className="inline-flex gap-0.5 rounded-lg bg-(--sa-alpha-2) p-0.5">
          {(['reply', ...(multi ? ['replyAll' as const] : []), 'forward'] as ReplyMode[]).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              onClick={() => pickMode(value)}
              className="cursor-pointer rounded-md border-0 bg-transparent px-2.5 py-1 text-[13px] text-(--sa-slate-11) aria-checked:bg-card aria-checked:font-medium aria-checked:text-foreground aria-checked:shadow-[0_1px_2px_rgb(0_0_0/0.08)]"
            >
              {MODE_LABEL[value]}
            </button>
          ))}
        </div>
        <IconButton label="Abrir na janela inteira" title="Abrir na janela inteira" onClick={() => onExpand({ mode, source: message, draft: { to, cc, bcc, html: textToHtml(text), files } })}>
          <Icon name="expand" size="sm" aria-hidden />
        </IconButton>
      </div>
      <div className={row}>
        <label htmlFor="reply-to" className="text-(--sa-slate-11)">Para</label>
        <input id="reply-to" type="text" inputMode="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="nome@exemplo.com" className={bare} />
        {!showCc && <button type="button" className={linkButton} onClick={() => setShowCc(true)}>Cc</button>}
        {!showBcc && <button type="button" className={linkButton} onClick={() => setShowBcc(true)}>Cco</button>}
      </div>
      {showCc && (
        <div className={row}>
          <label htmlFor="reply-cc" className="text-(--sa-slate-11)">Cc</label>
          <input id="reply-cc" type="text" value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Separe vários endereços com vírgula" className={bare} />
        </div>
      )}
      {showBcc && (
        <div className={row}>
          <label htmlFor="reply-bcc" className="text-(--sa-slate-11)">Cco</label>
          <input id="reply-bcc" type="text" value={bcc} onChange={(e) => setBcc(e.target.value)} placeholder="Separe vários endereços com vírgula" className={bare} />
        </div>
      )}
      <textarea
        aria-label="Mensagem"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        rows={3}
        placeholder={mode === 'forward' ? 'Escreva uma mensagem para encaminhar junto… (Shift + Enter para nova linha)' : 'Escreva sua resposta… (Shift + Enter para nova linha)'}
        className="block max-h-64 min-h-21 w-full resize-y border-0 bg-transparent px-3 py-3 text-sm leading-relaxed text-foreground outline-none placeholder:text-(--sa-faint) focus:shadow-none focus-visible:shadow-none focus-visible:outline-none"
      />
      {files.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 px-3 pb-2">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="inline-flex max-w-60 items-center gap-1.5 rounded-md bg-(--sa-alpha-2) py-1 pr-1 pl-2 text-xs">
              <Icon name="paperclip" size="xs" aria-hidden className="shrink-0 text-(--sa-faint)" />
              <span className="min-w-0 truncate">{file.name}</span>
              <button type="button" aria-label={`Remover ${file.name}`} onClick={() => setFiles(files.filter((_, i) => i !== index))} className="grid size-5 cursor-pointer place-items-center rounded border-0 bg-transparent text-(--sa-faint) hover:text-foreground"><Icon name="times" size="xs" aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-1 border-0 border-t border-solid border-border px-3 py-2">
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
        <IconButton label="Anexar arquivos" title="Anexar arquivos" onClick={() => fileInput.current?.click()}><Icon name="paperclip" size="sm" aria-hidden /></IconButton>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <IconButton label="Usar um modelo" title="Usar um modelo" disabled={!library.data?.templates.length}><Icon name="file-alt" size="sm" aria-hidden /></IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start">
            <DropdownMenuLabel>Modelos</DropdownMenuLabel>
            {(library.data?.templates ?? []).map((t) => <DropdownMenuItem key={t.id} onSelect={() => applyTemplate(t.id)}>{t.name}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <IconButton label={signature ? `Assinatura: ${signature.name}` : 'Sem assinatura'} title={signature ? `Assinatura: ${signature.name}` : 'Sem assinatura'} className={cn(signature && 'text-primary')}><Icon name="signature" size="sm" aria-hidden /></IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start">
            <DropdownMenuLabel>Assinatura</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => setSignatureId('')}>{sigId === '' && <Icon name="check" size="xs" aria-hidden />}Sem assinatura</DropdownMenuItem>
            {signatures.map((s) => <DropdownMenuItem key={s.id} onSelect={() => setSignatureId(s.id)}>{sigId === s.id && <Icon name="check" size="xs" aria-hidden />}{s.name}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="min-w-0 flex-1 truncate pl-1 text-xs text-(--sa-faint)" title={subject}>{subject}</span>
        <button
          type="button"
          disabled={send.isPending}
          onClick={() => send.mutate()}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-button-primary px-3 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {send.isPending ? 'Enviando…' : 'Enviar'}<kbd className="font-sans text-[11px] opacity-75">(Ctrl + ↵)</kbd>
        </button>
      </div>
    </section>
  );
}
