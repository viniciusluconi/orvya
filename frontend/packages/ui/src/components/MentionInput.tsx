import { useCommandList } from '@orvya/ui/hooks/use-command-list';
import { Command, CommandItem, CommandList } from '@orvya/ui/shadcn/command';
import { InputGroup, InputGroupAddon, InputGroupButton } from '@orvya/ui/shadcn/input-group';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { EditorContent, Node, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { Icon } from './Icon';
import { Button } from './Button';
import { Popover } from './Popover';
import { Tooltip } from './Tooltip';
import { useToast } from './Feedback';
import { cn } from '@orvya/ui/lib/utils';

/** Menção atômica: mesmo visual no editor e no texto publicado. */
const tokenClass = 'rounded-sm bg-muted px-1 font-normal text-foreground [box-decoration-break:clone] [-webkit-box-decoration-break:clone]';

export interface MentionOption { id: string; label: string; sublabel?: string; }
const normalized = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const mention = Node.create({
  name: 'personMention', group: 'inline', inline: true, atom: true, selectable: false,
  addAttributes: () => ({ id: { default: null }, label: { default: '' } }),
  parseHTML: () => [{ tag: 'span[data-person-mention]' }],
  renderHTML: ({ node }) => ['span', { 'data-person-mention': node.attrs.id, class: tokenClass, contenteditable: 'false' }, `@${node.attrs.label}`],
  renderText: ({ node }) => `@${node.attrs.label}`,
});

/**
 * Barra de comentário com menções e seleção pelo teclado. Enter envia quando há uma ação de envio.
 * Shift+Enter quebra a linha. O botão pode usar um ícone embutido ou um rótulo abaixo do campo.
 */
export function MentionInput({ value, onChange, options, disabled, loading, failed, maxLength = 5000, ariaLabel = 'Comentário', placeholder = 'Digite @ para mencionar', onSubmit, submitLabel = 'Comentar', textSubmit = false, submitting }: {
  value: string; onChange: (text: string, mentions: string[]) => void; options: MentionOption[];
  disabled?: boolean; loading?: boolean; failed?: boolean; maxLength?: number; ariaLabel?: string; placeholder?: string;
  /** Envio pelo Enter e pelo botão. Sem ele a barra não tem botão e o Enter quebra a linha. */
  onSubmit?: () => void; submitLabel?: string; textSubmit?: boolean; submitting?: boolean;
}) {
  const toast = useToast();
  const anchor = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState('');
  const keydown = useRef<(event: KeyboardEvent) => boolean>(() => false);
  const refocus = useRef(false);
  const editor = useEditor({
    immediatelyRender: false, shouldRerenderOnTransaction: true,
    extensions: [StarterKit.configure({ heading: false, blockquote: false, code: false, codeBlock: false, bold: false, italic: false, strike: false, bulletList: false, orderedList: false, listItem: false, horizontalRule: false, link: false, underline: false }), mention, Placeholder.configure({ placeholder })],
    editorProps: {
      // O placeholder visível é um pseudo-elemento; o leitor de tela recebe o mesmo texto enquanto a barra está vazia.
      attributes: (state) => ({
        role: 'textbox', 'aria-label': ariaLabel, 'aria-multiline': 'true', 'data-slot': 'input-group-control',
        ...(onSubmit ? { enterkeyhint: 'send' } : {}),
        ...(state.doc.childCount === 1 && !state.doc.firstChild?.content.size ? { 'aria-placeholder': placeholder } : {}),
      }),
      handleKeyDown: (_view, event) => keydown.current(event),
      handlePaste: (view, event) => {
        const text = event.clipboardData?.getData('text/plain');
        if (text === undefined) return false;
        event.preventDefault();
        view.dispatch(view.state.tr.insertText(text));
        return true;
      },
    },
    onFocus: () => setFocused(true), onBlur: () => setFocused(false),
    onUpdate: ({ editor: current }) => {
      const text = current.getText({ blockSeparator: '\n' });
      if (text.length > maxLength) { current.commands.undo(); toast.error(`O comentário deve ter no máximo ${maxLength} caracteres.`); return; }
      const ids = new Set<string>();
      current.state.doc.descendants((node) => { if (node.type.name === 'personMention' && node.attrs.id) ids.add(String(node.attrs.id)); });
      onChange(text, [...ids]);
    },
  });
  useEffect(() => {
    if (!editor || editor.isDestroyed || value === editor.getText({ blockSeparator: '\n' })) return;
    editor.commands.setContent({ type: 'doc', content: value.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) }, { emitUpdate: false });
  }, [editor, value]);
  const busy = !!disabled || !!submitting;
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.setEditable(!busy);
    if (busy || !refocus.current) return;
    refocus.current = false;
    // Durante o envio a barra fica somente leitura e perde o foco, que a camada (o diálogo) guarda no próprio contêiner.
    // Ao terminar, o foco volta para a barra, a menos que a pessoa o tenha levado para outro controle.
    const current = document.activeElement;
    const bar = anchor.current;
    if (bar && (!current || current.contains(bar) || bar.contains(current))) editor.commands.focus('end');
  }, [editor, busy]);
  const selection = editor?.state.selection;
  // A quebra de linha (Shift+Enter) conta como espaço: um @ no começo da linha também abre as sugestões.
  const before = selection?.empty ? selection.$from.parent.textBetween(0, selection.$from.parentOffset, '', (leaf) => leaf.type.name === 'hardBreak' ? '\n' : '\ufffc') : '';
  const start = before.lastIndexOf('@');
  const query = start >= 0 ? before.slice(start + 1) : '';
  const signature = `${selection?.from}:${query}`;
  const open = focused && !busy && start >= 0 && (start === 0 || /\s|[([{]/.test(before[start - 1])) && query.length <= 60 && !/[^\p{L}\p{M}\p{N} ._-]/u.test(query) && dismissed !== signature;
  const matches = open ? options.filter((option) => normalized(option.label).includes(normalized(query))).slice(0, 8) : [];
  useEffect(() => { setActive(0); }, [signature]);
  const { listId, activeId, ref: commandListRef } = useCommandList(active, signature + ':' + matches.map((option) => option.id).join(','));
  useEffect(() => {
    if (!editor) return;
    editor.view.dom.setAttribute('aria-autocomplete', 'list');
    if (open) editor.view.dom.setAttribute('aria-controls', listId);
    else editor.view.dom.removeAttribute('aria-controls');
    if (open && matches.length) editor.view.dom.setAttribute('aria-activedescendant', activeId ?? '');
    else editor.view.dom.removeAttribute('aria-activedescendant');
  }, [editor, open, listId, activeId, matches.length]);
  const choose = (index: number) => {
    const option = matches[index];
    if (!editor || !selection || !option) return;
    if (value.length - query.length - 1 + option.label.length + 2 > maxLength) { toast.error('A menção ultrapassa o limite do comentário.'); return; }
    editor.chain().focus().insertContentAt({ from: selection.from - query.length - 1, to: selection.to }, [
      { type: 'personMention', attrs: { id: option.id, label: option.label } }, { type: 'text', text: ' ' },
    ]).run();
  };
  const canSubmit = !!onSubmit && !busy && !!value.trim();
  const submit = () => {
    if (!onSubmit || !canSubmit) return;
    refocus.current = true;
    onSubmit();
  };
  keydown.current = (event) => {
    if (event.isComposing) return false;
    if (open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((index) => event.key === 'ArrowDown' ? Math.max(0, Math.min(index + 1, matches.length - 1)) : Math.max(index - 1, 0));
        return true;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && matches.length) { event.preventDefault(); choose(active); return true; }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDismissed(signature); return true; }
    }
    // Enter envia (e, com a barra vazia, não cria linha); Shift+Enter segue para a quebra de linha do StarterKit.
    if (onSubmit && event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit(); return true; }
    return false;
  };
  return (
    <div data-slot="mention-input" className="min-w-0">
      <InputGroup
        ref={anchor}
        data-slot="mention-input-control"
        data-disabled={disabled || undefined}
        className={cn(
          // Uma linha de 38 px, como os demais campos; quando o texto cresce, o botão acompanha a última linha.
          "h-auto min-h-9.5 min-w-0 items-end data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
          // O foco aparece no contorno do grupo, como nos demais campos, e não como borda na linha de digitação.
          "[&_.tiptap]:outline-none has-[.tiptap:focus-visible]:ring-2 has-[.tiptap:focus-visible]:ring-ring/30",
          // Linhas de 20 px com 7 px acima e abaixo; com mais de seis linhas (134 px) o texto rola.
          "[&_.tiptap]:max-h-33.5 [&_.tiptap]:overflow-y-auto [&_.tiptap]:py-1.75 [&_.tiptap]:pl-3 [&_.tiptap]:text-sm [&_.tiptap]:whitespace-pre-wrap [&_.tiptap]:[overflow-wrap:anywhere] [&_p]:m-0",
          onSubmit && !textSubmit ? "[&_.tiptap]:pr-1.5" : "[&_.tiptap]:pr-3",
          "[&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:text-muted-foreground [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]",
        )}
      >
        <EditorContent editor={editor} data-tiptap-content className="min-w-0 flex-1 self-stretch" />
        {onSubmit && !textSubmit && (
          // Sem o py-2 do complemento, que deixaria a barra com 49 px: o botão de 31 px fica centrado na linha de 34 px.
          <InputGroupAddon align="inline-end" className="h-8.5 py-0">
            <Tooltip content={submitLabel}>
              <InputGroupButton
                size="icon-xs"
                aria-label={submitLabel}
                aria-busy={submitting || undefined}
                disabled={!canSubmit}
                // Ação principal da barra: em Azul Profundo (Céu no tema escuro), e não no Grafite das ações de campo.
                className="text-primary-text hover:text-primary-text-hover"
                // O mousedown não tira o foco da barra.
                onMouseDown={(event) => event.preventDefault()}
                onClick={submit}
              >
                {submitting ? <Spinner role={undefined} aria-label={undefined} aria-hidden /> : <Icon name="paper-plane" />}
              </InputGroupButton>
            </Tooltip>
          </InputGroupAddon>
        )}
      </InputGroup>
      {onSubmit && textSubmit && (
        <div className="mt-2 flex justify-end">
          <Button variant="link" size="sm" disabled={!canSubmit} aria-busy={submitting || undefined}
            onMouseDown={event => event.preventDefault()} onClick={submit}>{submitLabel}</Button>
        </div>
      )}
      <Popover variant="search" anchor={anchor} open={open} onClose={() => setDismissed(signature)} matchWidth>
        <Command shouldFilter={false} value={String(active)} onValueChange={(value) => setActive(Number(value))}><CommandList ref={commandListRef} id={listId} aria-label="Pessoas para mencionar" className="max-h-[min(300px,var(--size-popover-max-h))] overflow-x-auto py-1">
          {matches.map((option, index) => (
            <CommandItem
              value={String(index)}
              key={option.id}
              id={`${listId}-${index}`}
              className="h-8 whitespace-nowrap"
              onMouseDown={(event) => event.preventDefault()}
              onSelect={() => choose(index)}
            >
              <span className="whitespace-nowrap">{option.label}</span>
            </CommandItem>
          ))}
          {!matches.length && <CommandItem value="status" disabled className="justify-center">{loading ? 'Carregando pessoas…' : failed ? 'Não foi possível carregar as pessoas.' : 'Nenhuma pessoa encontrada.'}</CommandItem>}
        </CommandList></Command>
      </Popover>
    </div>
  );
}

/** A mesma aparência das menções do editor, sem interpretar HTML do usuário. */
export function MentionText({ text, options }: { text: string; options: MentionOption[] }) {
  const ranges = options.flatMap((option) => {
    const token = `@${option.label}`;
    const found: { start: number; end: number; id: string }[] = [];
    for (let start = text.indexOf(token); start >= 0; start = text.indexOf(token, start + token.length)) {
      const end = start + token.length;
      if ((start === 0 || !/[\p{L}\p{N}_]/u.test(text[start - 1])) && !/[\p{L}\p{N}_-]/u.test(text[end] ?? '')) found.push({ start, end, id: option.id });
    }
    return found;
  }).sort((a, b) => a.start - b.start || b.end - a.end);
  const parts: ReactNode[] = [];
  let end = 0;
  for (const range of ranges) {
    if (range.start < end) continue;
    parts.push(text.slice(end, range.start), <span key={`${range.start}:${range.id}`} className={tokenClass}>{text.slice(range.start, range.end)}</span>);
    end = range.end;
  }
  parts.push(text.slice(end));
  return <>{parts}</>;
}
