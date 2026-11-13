import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Button, Field, Icon, Modal, Textarea, type IconName } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { bytes } from '@/lib/format';
import { EmojiPicker } from './EmojiPicker';
import type { MediaRule, MediaType, QuickReply } from './types';

/**
 * Caixa de mensagem do Atendimento no formato do WhatsApp: "+" com Documento, Fotos e vídeos, Áudio, Modelo de mensagem e
 * Respostas rápidas; emojis; texto que cresce até 6 linhas (Enter envia, Shift+Enter quebra a linha) e "/atalho" para as
 * respostas rápidas ({nome} vira o primeiro nome da pessoa). Arquivo também entra colado (Ctrl+V) ou arrastado para a
 * conversa (`attach`); antes de sair, a prévia com a legenda. Escrever avisa "digitando…" no máximo a cada 20 s.
 */
export interface ComposerHandle { attach: (file: File) => void; focus: () => void }

interface ComposerProps {
  conversationId: string;
  busy: 'send' | 'media' | null;
  replies: QuickReply[];
  media: Record<MediaType, MediaRule>;
  firstName: string | null;
  maxText: number;
  onSend: (text: string) => Promise<boolean>;
  onMedia: (file: File, caption: string) => Promise<string | null>;
  onTemplate: () => void;
  onReplies: () => void;
  onTyping: () => void;
}

const TYPES: MediaType[] = ['image', 'video', 'audio', 'document'];
type MenuKey = 'document' | 'media' | 'audio' | 'template' | 'replies';
const MENU_ICON: Record<MenuKey, IconName> = { document: 'description', media: 'photo_camera', audio: 'mic', template: 'chat_bubble', replies: 'bolt' };
const TYPING_EVERY_MS = 20_000;
const FORMAT_HELP = 'Formato que o WhatsApp não aceita. Envie JPG, PNG ou WEBP (imagem), MP4 ou 3GP (vídeo), MP3, M4A, OGG, AAC ou AMR (áudio), ou PDF, Word, Excel, PowerPoint ou TXT (documento).';

/** Tipo pelo formato ou pela extensão, como o servidor confere (ele confere de novo pelo conteúdo). */
export function classify(file: File, media: Record<MediaType, MediaRule>): MediaType | null {
  const ext = `.${(file.name.split('.').pop() ?? '').toLowerCase()}`;
  return TYPES.find((t) => media[t].accept.split(',').some((a) => a === ext || (!!file.type && a === file.type.toLowerCase()))) ?? null;
}

export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer({ conversationId, busy, replies, media, firstName, maxText, onSend, onMedia, onTemplate, onReplies, onTyping }, ref) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [accept, setAccept] = useState('');
  const [pending, setPending] = useState<{ file: File; type: MediaType; url: string | null } | null>(null);
  const [caption, setCaption] = useState('');
  const [mediaError, setMediaError] = useState<string | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const typedAt = useRef(0);

  const focus = () => textarea.current?.focus();
  const release = () => {
    setPending((current) => {
      if (current?.url) URL.revokeObjectURL(current.url);
      return null;
    });
    setCaption('');
    setMediaError(null);
  };
  const attach = (file: File) => {
    const type = classify(file, media);
    setProblem(null);
    release();
    if (!type) {
      setProblem(FORMAT_HELP);
      return;
    }
    if (file.size > media[type].maxMb * 1048576) {
      setProblem(`${media[type].label} de até ${media[type].maxMb} MB: o arquivo tem ${bytes(file.size)}.`);
      return;
    }
    setCaption(text.trim());
    setPending({ file, type, url: type === 'document' ? null : URL.createObjectURL(file) });
  };
  useImperativeHandle(ref, () => ({ attach, focus }));

  // Outra conversa: limpa tudo o que era da anterior.
  useEffect(() => {
    setText('');
    setProblem(null);
    setMenuOpen(false);
    setEmojiOpen(false);
    release();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);
  useEffect(() => () => release(), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Menu do "+": fecha ao clicar fora e com Esc.
  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!menu.current?.contains(target) && !target.closest('[data-attach-toggle]')) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [menuOpen]);

  const slash = /^\/(\S*)$/.exec(text)?.[1];
  const suggestions = useMemo(() => (slash === undefined || dismissed ? [] : replies.filter((r) => r.shortcut.includes(slash.toLowerCase())).slice(0, 8)), [slash, dismissed, replies]);
  useEffect(() => {
    setHighlighted(0);
    setDismissed(false);
  }, [slash]);

  const change = (value: string) => {
    setText(value);
    setProblem(null);
    if (value.trim() && Date.now() - typedAt.current >= TYPING_EVERY_MS) {
      typedAt.current = Date.now();
      onTyping();
    }
  };
  const fill = (r: QuickReply) => {
    setText(r.text.replace(/\{nome\}/gi, firstName ?? '').replace(/ {2,}/g, ' '));
    requestAnimationFrame(focus);
  };
  const submit = async () => {
    if (!text.trim() || busy) return;
    if (await onSend(text)) {
      setText('');
      requestAnimationFrame(focus);
    }
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestions.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlighted((h) => (h + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length);
        return;
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        e.preventDefault();
        fill(suggestions[highlighted] ?? suggestions[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.stopPropagation();
        setDismissed(true);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };
  /** Emoji no lugar do cursor, que fica logo depois dele. */
  const insert = (value: string) => {
    const el = textarea.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const next = text.slice(0, start) + value + text.slice(end);
    change(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + value.length, start + value.length);
    });
  };
  const choose = (kinds: MediaType[]) => {
    setMenuOpen(false);
    setAccept(kinds.map((k) => media[k].accept).join(','));
    requestAnimationFrame(() => picker.current?.click());
  };
  const sendMedia = async () => {
    if (!pending || busy) return;
    setMediaError(null);
    const error = await onMedia(pending.file, pending.type === 'audio' ? '' : caption.trim());
    if (error) {
      setMediaError(error);
      return;
    }
    if (caption.trim() === text.trim()) setText('');
    release();
    requestAnimationFrame(focus);
  };

  const MENU: { key: MenuKey; label: string; run: () => void; hint?: string }[] = [
    { key: 'document', label: 'Documento', run: () => choose(['document']) },
    { key: 'media', label: 'Fotos e vídeos', run: () => choose(['image', 'video']) },
    { key: 'audio', label: 'Áudio', run: () => choose(['audio']) },
    { key: 'template', label: 'Modelo de mensagem', run: () => { setMenuOpen(false); onTemplate(); } },
    { key: 'replies', label: 'Respostas rápidas', hint: '/', run: () => { setMenuOpen(false); onReplies(); } },
  ];

  return (
    <form className="relative" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {menuOpen && (
        <div ref={menu} role="menu" aria-label="Anexar" className="absolute bottom-full left-0 z-20 mb-2 w-64 overflow-hidden rounded-md border border-border bg-popover py-1.5 text-popover-foreground shadow-lg">
          {MENU.map((m) => (
            <button key={m.label} type="button" role="menuitem" onClick={m.run} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted">
              <Icon name={MENU_ICON[m.key]} size="md" aria-hidden />{m.label}
              {m.hint && <kbd title="Digite / na caixa de mensagem" className="ml-auto rounded-sm border border-border px-1.5 font-sans text-xs text-muted-foreground">{m.hint}</kbd>}
            </button>
          ))}
        </div>
      )}
      {emojiOpen && <EmojiPicker className="absolute bottom-full left-0 z-20 mb-2" onPick={insert} onClose={() => setEmojiOpen(false)} />}
      {suggestions.length > 0 && (
        // O foco fica na caixa de mensagem (setas, Enter e Tab escolhem); a opção destacada vai em aria-activedescendant.
        <ul id={`support-replies-${conversationId}`} role="listbox" aria-label="Respostas rápidas" className="absolute right-0 bottom-full left-0 z-20 m-0 mb-2 max-h-72 list-none overflow-y-auto rounded-md border border-border bg-popover p-0 py-1.5 shadow-lg">
          {suggestions.map((r, i) => (
            <li
              key={r.shortcut}
              id={`support-reply-${conversationId}-${i}`}
              role="option"
              aria-selected={i === highlighted}
              onMouseDown={(e) => { e.preventDefault(); fill(r); }}
              onMouseEnter={() => setHighlighted(i)}
              className={cn('cursor-pointer px-4 py-2', i === highlighted ? 'bg-muted' : 'hover:bg-muted')}
            >
              <span className="block text-sm font-medium">/{r.shortcut}</span>
              <span className="block truncate text-sm text-muted-foreground">{r.text}</span>
            </li>
          ))}
        </ul>
      )}

      <input ref={picker} type="file" className="hidden" accept={accept} aria-hidden tabIndex={-1} onChange={(e) => { const file = e.target.files?.[0]; if (file) attach(file); e.target.value = ''; }} />
      {/* Borda (e não ring): o foco dentro da caixa tira as sombras (global.css), e o erro precisa continuar visível. O campo
          não tem contorno próprio: o outline-none é importante porque o contorno global de :focus-visible fica fora das
          camadas do Tailwind e venceria, desenhando um quadrado dentro da caixa arredondada. */}
      <div className={cn('flex items-end gap-1 rounded-[24px] border bg-card px-2 py-1.5 shadow-sm', problem ? 'border-destructive' : 'border-transparent')}>
        <button type="button" data-attach-toggle aria-label="Anexar" title="Anexar" aria-expanded={menuOpen}
          onClick={() => { setMenuOpen((v) => !v); setEmojiOpen(false); }}
          className={cn('flex size-9 shrink-0 items-center justify-center rounded-full text-foreground transition-transform duration-150 hover:bg-muted', menuOpen && 'rotate-45 bg-muted')}>
          <Icon name="add" size="lg" aria-hidden />
        </button>
        <button type="button" data-emoji-toggle aria-label="Emojis" title="Emojis" aria-expanded={emojiOpen}
          onClick={() => { setEmojiOpen((v) => !v); setMenuOpen(false); }}
          className={cn('flex size-9 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-muted', emojiOpen && 'bg-muted')}>
          <Icon name="mood" size="lg" aria-hidden />
        </button>
        <textarea
          ref={textarea}
          value={text}
          rows={1}
          maxLength={maxText}
          aria-label="Resposta"
          aria-autocomplete="list"
          aria-controls={suggestions.length ? `support-replies-${conversationId}` : undefined}
          aria-activedescendant={suggestions.length ? `support-reply-${conversationId}-${highlighted}` : undefined}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? 'support-composer-problem' : undefined}
          placeholder="Digite uma mensagem"
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={(e) => { const file = e.clipboardData?.files?.[0]; if (!file) return; e.preventDefault(); attach(file); }}
          className="max-h-36 min-h-9 min-w-0 flex-1 resize-none border-0 bg-transparent px-2 py-2 text-sm leading-5 text-foreground outline-none! [field-sizing:content] placeholder:text-muted-foreground"
        />
        <button type="submit" aria-label="Enviar" disabled={!text.trim() || busy === 'send'}
          className={cn('flex size-9 shrink-0 items-center justify-center rounded-full transition-colors', text.trim() ? 'bg-button-primary text-primary-foreground hover:bg-button-primary-hover' : 'text-muted-foreground')}>
          {busy === 'send' ? <Icon name="progress_activity" size="md" className="animate-spin" aria-label="Enviando" /> : <Icon name="send" size="md" aria-hidden />}
        </button>
      </div>
      {problem && <p id="support-composer-problem" role="alert" className="m-0 mt-1.5 px-3 text-xs text-destructive">{problem}</p>}

      <Modal
        open={!!pending}
        onClose={() => { if (busy !== 'media') release(); }}
        title={pending ? `Enviar ${media[pending.type].label.toLowerCase()}` : ''}
        size="medium"
        footer={<>
          <Button variant="outline" disabled={busy === 'media'} onClick={release}>Cancelar</Button>
          <Button loading={busy === 'media'} onClick={() => void sendMedia()}><Icon name="send" aria-hidden />Enviar</Button>
        </>}
      >
        {pending && (
          <div className="flex flex-col gap-4">
            {pending.type === 'image' && <img src={pending.url ?? undefined} alt="Prévia da imagem" className="mx-auto max-h-[50vh] rounded-md bg-muted object-contain" />}
            {pending.type === 'video' && <video src={pending.url ?? undefined} controls className="mx-auto max-h-[50vh] w-full rounded-md bg-muted" />}
            {pending.type === 'audio' && <audio src={pending.url ?? undefined} controls className="w-full" />}
            {pending.type === 'document' && (
              <div className="flex items-center gap-3 rounded-md bg-muted px-4 py-3">
                <Icon name="description" size="2xl" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{pending.file.name}</span>
                  <span className="block text-sm text-muted-foreground">{bytes(pending.file.size)}</span>
                </span>
              </div>
            )}
            {pending.type !== 'audio'
              ? <Field label="Legenda" htmlFor="support-caption"><Textarea id="support-caption" value={caption} maxLength={1024} placeholder="Opcional" onChange={(e) => setCaption(e.target.value)} /></Field>
              : <p className="m-0 text-sm text-muted-foreground">Áudio vai sem legenda (regra do WhatsApp).</p>}
            {mediaError && <p role="alert" className="m-0 text-sm text-destructive">{mediaError}</p>}
          </div>
        )}
      </Modal>
    </form>
  );
});
