import { useCommandList } from '@orvya/ui/hooks/use-command-list';
import { Command, CommandItem, CommandList } from '@orvya/ui/shadcn/command';
import { InputGroup, InputGroupAddon } from '@orvya/ui/shadcn/input-group';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { EditorContent, Node, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { Popover } from './Popover';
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

/** Comentário em texto simples com menções atômicas e seleção pelo teclado. */
export function MentionInput({ value, onChange, options, disabled, loading, failed, maxLength = 5000, ariaLabel = 'Comentário', placeholder = 'Escreva um comentário' }: {
  value: string; onChange: (text: string, mentions: string[]) => void; options: MentionOption[];
  disabled?: boolean; loading?: boolean; failed?: boolean; maxLength?: number; ariaLabel?: string; placeholder?: string;
}) {
  const toast = useToast();
  const anchor = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState('');
  const keydown = useRef<(event: KeyboardEvent) => boolean>(() => false);
  const editor = useEditor({
    immediatelyRender: false, shouldRerenderOnTransaction: true,
    extensions: [StarterKit.configure({ heading: false, blockquote: false, code: false, codeBlock: false, bold: false, italic: false, strike: false, bulletList: false, orderedList: false, listItem: false, horizontalRule: false, link: false, underline: false }), mention, Placeholder.configure({ placeholder })],
    editorProps: {
      attributes: { role: 'textbox', 'aria-label': ariaLabel, 'aria-multiline': 'true', 'aria-describedby': hintId, 'data-slot': 'input-group-control' },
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
  useEffect(() => { editor?.setEditable(!disabled); }, [editor, disabled]);
  const selection = editor?.state.selection;
  const before = selection?.empty ? selection.$from.parent.textBetween(0, selection.$from.parentOffset, '', '\ufffc') : '';
  const start = before.lastIndexOf('@');
  const query = start >= 0 ? before.slice(start + 1) : '';
  const signature = `${selection?.from}:${query}`;
  const open = focused && !disabled && start >= 0 && (start === 0 || /\s|[([{]/.test(before[start - 1])) && query.length <= 60 && !/[^\p{L}\p{M}\p{N} ._-]/u.test(query) && dismissed !== signature;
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
  keydown.current = (event) => {
    if (!open || event.isComposing) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => event.key === 'ArrowDown' ? Math.max(0, Math.min(index + 1, matches.length - 1)) : Math.max(index - 1, 0));
      return true;
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && matches.length) { event.preventDefault(); choose(active); return true; }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDismissed(signature); return true; }
    return false;
  };
  return (
    <div ref={anchor} data-slot="mention-input" className="flex flex-col gap-1.5">
      <InputGroup
        data-slot="mention-input-control"
        data-disabled={disabled || undefined}
        className={cn(
          "min-w-0 items-start data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 [&>[data-tiptap-content]]:w-full",
          // O foco aparece no contorno do grupo, como nos demais campos, e não como borda na linha de digitação.
          "[&_.tiptap]:outline-none has-[.tiptap:focus-visible]:ring-2 has-[.tiptap:focus-visible]:ring-ring/30",
          "[&_.tiptap]:overflow-y-auto [&_.tiptap]:whitespace-pre-wrap [&_.tiptap]:[overflow-wrap:anywhere] [&_p]:m-0",
          "[&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]",
        )}
      >
        <EditorContent editor={editor} data-tiptap-content className="min-h-16 p-2" />
        <InputGroupAddon align="block-end"><span id={hintId}>Digite @ para mencionar uma pessoa.</span></InputGroupAddon>
      </InputGroup>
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
