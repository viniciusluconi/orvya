import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Field, FileDrop, Icon, Modal, RichTextEditor, Select, TextInput, useConfirm, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { addrList, escapeHtml, fileToBase64, MAIL_KEY, parseAddresses, useLibrary, who, type Message } from './mailShared';

export type ComposeMode = 'new' | 'reply' | 'replyAll' | 'forward';
export interface ComposeSeed {
  mode: ComposeMode;
  source?: Message;
  to?: string;
  /** Rascunho vindo da caixa de resposta da leitura, ao abrir a janela inteira. */
  draft?: { to: string; cc: string; bcc: string; html: string; files: File[] };
}

const MAX_TOTAL = 20 * 1024 * 1024;
export const prefix = (subject: string | null, p: 'Re' | 'Enc') => {
  const s = (subject ?? '').trim();
  return new RegExp(`^${p === 'Re' ? '(re|res)' : '(enc|fwd?)'}\\s*:`, 'i').test(s) ? s : `${p}: ${s}`;
};
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? '';

/** Citação da mensagem respondida, no fim do e-mail. */
export function quoteOf(src: Message): string {
  const body = src.html.trim() ? src.html : `<p>${escapeHtml(src.text).replace(/\n/g, '<br>')}</p>`;
  return `<p style="margin:24px 0 8px;color:#747474">Em ${escapeHtml(dateTime(src.date))}, ${escapeHtml(who(src.from))} &lt;${escapeHtml(src.from?.address ?? '')}&gt; escreveu:</p><blockquote style="margin:0;padding:0 0 0 12px;border-left:3px solid #d9d9d9;color:#555">${body}</blockquote>`; // lint-allow-hex: HTML do e-mail, sem as variáveis do app
}

/**
 * Para quem vai a resposta: numa mensagem que a própria caixa enviou (pasta Enviados ou remetente igual à caixa), quem
 * a recebeu; nas demais, o "responder para" ou o remetente.
 */
export function replyTargetOf(src: Message, address: string | null): string {
  const own = src.folder === 'INBOX.Sent' || (!!address && src.from?.address.toLowerCase() === address.toLowerCase());
  return own ? src.to.map((a) => a.address).join(', ') : src.replyTo[0]?.address ?? src.from?.address ?? '';
}

/** Destinatários de "Responder a todos": quem estava em Para e Cc, menos a própria caixa e o remetente. */
export const replyAllCcOf = (src: Message, address: string | null) => {
  const own = src.folder === 'INBOX.Sent' || (!!address && src.from?.address.toLowerCase() === address.toLowerCase());
  // Na mensagem enviada pela caixa, quem estava em Para já vai em Para; em cópia ficam só os do Cc.
  return (own ? src.cc : [...src.to, ...src.cc]).map((a) => a.address).filter((a) => a.toLowerCase() !== (address ?? '').toLowerCase() && a !== src.from?.address);
};

/**
 * Envio pela caixa conectada, usado pela janela de escrever e pela caixa de resposta da leitura: confere os endereços e o
 * {{nome}} dos modelos, junta assinatura e citação (na resposta) e manda os anexos em base64.
 */
export async function sendMail({ mode, source, to, cc, bcc, subject, html, files, signatureHtml }: {
  mode: ComposeMode; source?: Message; to: string; cc: string; bcc: string; subject: string; html: string; files: File[]; signatureHtml: string | null;
}) {
  const toList = parseAddresses(to);
  const ccList = parseAddresses(cc);
  const bccList = parseAddresses(bcc);
  const invalid = [...toList.invalid, ...ccList.invalid, ...bccList.invalid];
  if (invalid.length) throw new Error(`Endereço inválido: ${invalid.join(', ')}`);
  if (!toList.valid.length && !ccList.valid.length && !bccList.valid.length) throw new Error('Informe ao menos um destinatário.');
  if (/\{\{\s*nome\s*\}\}/i.test(html + subject)) throw new Error('Troque o {{nome}} do modelo pelo nome de quem vai receber.');
  const attachments = await Promise.all(files.map(async (f) => ({ filename: f.name, contentType: f.type || 'application/octet-stream', content: await fileToBase64(f) })));
  const quote = source && mode !== 'forward' && mode !== 'new' ? quoteOf(source) : '';
  const body = `${html || '<p></p>'}${signatureHtml ? `<div style="margin-top:20px">${signatureHtml}</div>` : ''}${quote}`;
  return api.post('/superadmin/email/mailbox/send', {
    to: toList.valid, cc: ccList.valid, bcc: bccList.valid, subject, html: body, attachments,
    replyTo: (mode === 'reply' || mode === 'replyAll') && source ? { uid: source.uid, folder: source.folder } : undefined,
    forwardOf: mode === 'forward' && source ? { uid: source.uid, folder: source.folder } : undefined,
  });
}

/**
 * Escrever, responder, responder a todos e encaminhar, pela caixa conectada. A assinatura escolhida e a citação da
 * mensagem respondida entram no fim do e-mail no envio; os modelos preenchem assunto e texto ({{nome}} vira o primeiro
 * nome de quem recebe, quando ele é conhecido).
 */
export function Compose({ seed, address, onClose }: { seed: ComposeSeed; address: string | null; onClose: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const library = useLibrary();
  const src = seed.source;
  const replyAllCc = src ? replyAllCcOf(src, address) : [];
  const [to, setTo] = useState(() => seed.draft?.to ?? (seed.mode === 'reply' || seed.mode === 'replyAll' ? (src ? replyTargetOf(src, address) : '') : seed.to ?? ''));
  const [cc, setCc] = useState(() => seed.draft?.cc ?? (seed.mode === 'replyAll' ? replyAllCc.join(', ') : ''));
  const [bcc, setBcc] = useState(seed.draft?.bcc ?? '');
  const [showCc, setShowCc] = useState(!!seed.draft?.cc || !!seed.draft?.bcc || (seed.mode === 'replyAll' && replyAllCc.length > 0));
  const [subject, setSubject] = useState(() => (src ? prefix(src.subject, seed.mode === 'forward' ? 'Enc' : 'Re') : ''));
  const [html, setHtml] = useState(seed.draft?.html ?? '');
  const [files, setFiles] = useState<File[]>(seed.draft?.files ?? []);
  const [signatureId, setSignatureId] = useState<string | null>(null);
  const [showQuote, setShowQuote] = useState(false);
  const signatures = library.data?.signatures ?? [];
  const sigId = signatureId ?? signatures.find((s) => s.default)?.id ?? '';
  const signature = signatures.find((s) => s.id === sigId) ?? null;
  const recipientName = seed.mode === 'reply' || seed.mode === 'replyAll' ? firstName(src?.from?.name ?? '') : '';

  const quote = useMemo(() => (src && seed.mode !== 'forward' ? quoteOf(src) : ''), [src, seed.mode]);

  const applyTemplate = (id: string) => {
    const t = library.data?.templates.find((x) => x.id === id);
    if (!t) return;
    const fill = (s: string) => s.replace(/\{\{\s*nome\s*\}\}/gi, recipientName || '{{nome}}');
    if (t.subject && (!subject.trim() || seed.mode === 'new')) setSubject(fill(t.subject));
    setHtml(fill(t.html));
  };

  const send = useMutation({
    mutationFn: async () => {
      return sendMail({ mode: seed.mode, source: src, to, cc, bcc, subject, html, files, signatureHtml: signature?.html ?? null });
    },
    onMutate: () => toast.loading('Enviando…'),
    onSuccess: (_r, _v, id) => { toast.success('E-mail enviado.', { id }); void qc.invalidateQueries({ queryKey: MAIL_KEY }); onClose(); },
    onError: (e, _v, id) => toast.error(e instanceof Error && !('status' in e) ? e.message : errorMessage(e), { id }),
  });

  const dirty = !!(html.replace(/<[^>]+>/g, '').trim() || files.length || (seed.mode === 'new' && (to.trim() || subject.trim())));
  const close = async () => {
    if (send.isPending) return;
    if (!dirty || (await confirm({ title: 'Descartar este e-mail?', message: 'O texto escrito e os anexos serão perdidos.', danger: true, confirmLabel: 'Descartar', cancelLabel: 'Continuar escrevendo' }))) onClose();
  };
  const title = { new: 'Novo e-mail', reply: 'Responder', replyAll: 'Responder a todos', forward: 'Encaminhar' }[seed.mode];

  return (
    <Modal
      open
      placement="drawer"
      size="wide"
      onClose={() => void close()}
      title={title}
      description={address ? `De: ${address}` : undefined}
      footer={<>
        <Button variant="cancel" disabled={send.isPending} onClick={() => void close()}>Descartar</Button>
        <Button loading={send.isPending} onClick={() => send.mutate()}>Enviar</Button>
      </>}
    >
      <div className="flex flex-col gap-4">
        <Field label="Para" htmlFor="mail-to" hint="Separe vários endereços com vírgula.">
          <div className="flex items-center gap-2">
            <TextInput id="mail-to" type="text" inputMode="email" autoComplete="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="nome@exemplo.com" className="flex-1" />
            {!showCc && <Button size="sm" variant="ghost" onClick={() => setShowCc(true)}>Cc/Cco</Button>}
          </div>
        </Field>
        {showCc && (
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Cc" htmlFor="mail-cc"><TextInput id="mail-cc" value={cc} onChange={(e) => setCc(e.target.value)} /></Field>
            <Field label="Cco" htmlFor="mail-bcc"><TextInput id="mail-bcc" value={bcc} onChange={(e) => setBcc(e.target.value)} /></Field>
          </div>
        )}
        <Field label="Assunto" htmlFor="mail-subject"><TextInput id="mail-subject" value={subject} maxLength={250} onChange={(e) => setSubject(e.target.value)} /></Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Modelo" htmlFor="mail-template">
            <Select id="mail-template" value="" placeholder="Usar um modelo…" options={(library.data?.templates ?? []).map((t) => ({ value: t.id, label: t.name }))} onChange={(e) => applyTemplate(e.target.value)} />
          </Field>
          <Field label="Assinatura" htmlFor="mail-signature">
            <Select id="mail-signature" value={sigId} options={[{ value: '', label: 'Sem assinatura' }, ...signatures.map((s) => ({ value: s.id, label: s.name }))]} onChange={(e) => setSignatureId(e.target.value)} />
          </Field>
        </div>
        <Field label="Mensagem">
          <RichTextEditor value={html} onChange={setHtml} placeholder="Escreva a mensagem" ariaLabel="Mensagem" />
        </Field>
        {signature?.html && (
          <div className="rounded-md border border-dashed border-border px-4 py-3 text-sm">
            <p className="m-0 mb-2 text-xs text-muted-foreground">Assinatura</p>
            <div className="prose-sm [&_p]:m-0" dangerouslySetInnerHTML={{ __html: signature.html }} />
          </div>
        )}
        {quote && (
          <div className="text-sm">
            <Button size="sm" variant="ghost" onClick={() => setShowQuote(!showQuote)}><Icon name={showQuote ? 'angle-up' : 'angle-down'} size="sm" aria-hidden />{showQuote ? 'Ocultar' : 'Mostrar'} a mensagem original</Button>
            {showQuote && <div className="mt-2 max-h-72 overflow-auto rounded-md bg-muted/50 p-3 text-muted-foreground" dangerouslySetInnerHTML={{ __html: quote }} />}
          </div>
        )}
        {seed.mode === 'forward' && src && <p className="m-0 text-sm text-muted-foreground">A mensagem de {who(src.from)}{src.attachments.length ? `, com ${src.attachments.length} anexo(s),` : ''} segue encaminhada abaixo do seu texto.</p>}
        {seed.mode === 'replyAll' && cc && <p className="m-0 text-xs text-muted-foreground">Em cópia: {addrList(src?.cc ?? [])}</p>}
        <Field label="Anexos">
          <FileDrop files={files} onChange={setFiles} maxTotalSize={MAX_TOTAL} maxFiles={10} label="Arraste arquivos aqui ou clique para anexar (até 20 MB no total)" buttonLabel="Anexar arquivos" />
        </Field>
      </div>
    </Modal>
  );
}
