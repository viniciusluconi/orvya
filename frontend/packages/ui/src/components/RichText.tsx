import { InputGroup, InputGroupAddon } from '@orvya/ui/shadcn/input-group';
import { Empty, EmptyDescription, EmptyHeader } from '@orvya/ui/shadcn/empty';
import { Input } from '@orvya/ui/shadcn/input';
import { Tooltip } from './Tooltip';
import { Icon, type IconName } from './Icon';
import type React from 'react';
import { Button, IconButton } from './Button';
import { Field, TextInput } from './Form';
import { Popover } from './Popover';
import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import { TextStyle } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import Highlight from '@tiptap/extension-highlight';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import TextAlign from '@tiptap/extension-text-align';
import {
  Bold,
  Highlighter,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Palette,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignJustify,
  TextAlignStart,
  Trash2,
  Underline as UnderlineIcon,
} from '@orvya/ui/icons';
import { Button as ShadcnButton, buttonVariants } from '@orvya/ui/shadcn/button';
import { Separator } from '@orvya/ui/shadcn/separator';
import { Toggle } from '@orvya/ui/shadcn/toggle';
import { ToggleGroup, ToggleGroupItem } from '@orvya/ui/shadcn/toggle-group';
import { cn } from '@orvya/ui/lib/utils';
import { useFieldControl } from './fieldContext';

/** Tipografia de leitura para o HTML do editor e do RichTextView (sem plugin de typography). */
const prose = cn(
  'text-sm leading-relaxed text-foreground break-words [overflow-wrap:anywhere]',
  '[&_p]:mt-0 [&_p]:mb-3 [&_p:last-child]:mb-0 [&_strong]:font-semibold',
  '[&_h1]:mt-5 [&_h1]:mb-2 [&_h1]:text-2xl [&_h1]:leading-tight',
  '[&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-xl [&_h2]:leading-snug',
  '[&_h3]:mt-4 [&_h3]:mb-2 [&_h3]:text-lg',
  '[&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1 [&_li>p]:mb-0',
  '[&_a]:text-primary-text [&_a]:underline [&_a]:underline-offset-4',
  '[&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-muted-foreground',
  '[&_code]:rounded-sm [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.9em]',
  '[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0',
  '[&_hr]:my-4 [&_hr]:border-0 [&_hr]:border-t [&_hr]:border-border [&_mark]:rounded-xs [&_mark]:px-0.5',
);

type Align = 'left' | 'center' | 'right' | 'justify';
const ALIGNMENTS: { value: Align; label: string; icon: React.JSX.Element }[] = [
  { value: 'left', label: 'Alinhar à esquerda', icon: <TextAlignStart /> },
  { value: 'center', label: 'Centralizar', icon: <TextAlignCenter /> },
  { value: 'right', label: 'Alinhar à direita', icon: <TextAlignEnd /> },
  { value: 'justify', label: 'Justificar', icon: <TextAlignJustify /> },
];

/** Editor rich text (doc 02 §4.2): negrito, itálico, sublinhado, cor, fundo, listas, links. Valor em HTML. */
export function RichTextEditor({
  value,
  onChange,
  placeholder = 'Digite seu texto aqui',
  invalid,
  ariaLabel,
}: {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  invalid?: boolean;
  ariaLabel?: string;
}) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState('');
  const linkAnchor = useRef<HTMLDivElement>(null);
  const selection = useRef<{ from: number; to: number } | null>(null);
  const aria = useFieldControl({ invalid, 'aria-label': ariaLabel });
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ link: false, underline: false }),
      Underline,
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      Link.configure({ openOnClick: false }),
      Placeholder.configure({ placeholder }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
    ],
    shouldRerenderOnTransaction: true,
    content: value || '',
    onUpdate: ({ editor: e }) => onChange(e.isEmpty ? '' : e.getHTML()),
    editorProps: {
      attributes: {
        ...Object.fromEntries(
          Object.entries(aria)
            .filter(([, value]) => value !== undefined)
            .map(([key, value]) => [key, String(value)]),
        ),
        'aria-label': ariaLabel ?? (aria['aria-labelledby'] ? '' : 'Editor de texto'),
        role: 'textbox',
        'aria-multiline': 'true',
        'data-slot': 'input-group-control',
      },
    },
  });
  useEffect(() => {
    if (editor && !editor.isDestroyed && value !== editor.getHTML() && !(value === '' && editor.isEmpty))
      editor.commands.setContent(value || '', { emitUpdate: false });
  }, [value, editor]);
  if (!editor) return null;
  const marks = (['bold', 'italic', 'underline'] as const).filter((mark) => editor.isActive(mark));
  const toggleMark = (mark: (typeof marks)[number]) => {
    const chain = editor.chain().focus();
    (mark === 'bold'
      ? chain.toggleBold()
      : mark === 'italic'
        ? chain.toggleItalic()
        : chain.toggleUnderline()
    ).run();
  };
  const aligned = ALIGNMENTS.filter(({ value: align }) => editor.isActive({ textAlign: align })).map(
    ({ value: align }) => align,
  );
  const openLink = () => {
    selection.current = { from: editor.state.selection.from, to: editor.state.selection.to };
    setLinkUrl(editor.getAttributes('link').href ?? '');
    setLinkError('');
    setLinkOpen(true);
  };
  const colorLabel = 'relative cursor-pointer';
  const colorInput = 'absolute inset-0 size-full cursor-pointer opacity-0';
  return (
    <InputGroup
      data-slot="rich-text-editor"
      data-invalid={aria['aria-invalid'] ? true : undefined}
      className="h-auto min-w-0 max-w-full flex-col items-stretch"
    >
      <InputGroupAddon align="block-start">
        <div
          ref={linkAnchor}
          role="toolbar"
          aria-label="Formatação do texto"
          className={cn(
            'flex flex-wrap items-center gap-1 [&_:is(button,label)]:rounded-full [&_button]:size-8 [&_button]:p-0 [&_button_[data-symbol]]:size-4.5!',
            // Texto sobre a cor de ação do tema: branco no claro e Marinho sobre o Céu do escuro (o branco ficava sem contraste).
            '[&_button[aria-pressed=true]]:bg-primary [&_button[aria-pressed=true]]:text-primary-foreground',
            '[&_:is(button,label):not([aria-pressed=true]):hover]:bg-transparent [&_:is(button,label):not([aria-pressed=true]):hover]:text-primary',
          )}
        >
          <ToggleGroup
            type="multiple"
            size="sm"
            rovingFocus={false}
            value={marks}
            onValueChange={(next) =>
              (['bold', 'italic', 'underline'] as const).forEach((mark) => {
                if (next.includes(mark) !== marks.includes(mark)) toggleMark(mark);
              })
            }
          >
            <Tooltip content="Negrito">
              <ToggleGroupItem value="bold" aria-label="Negrito">
                <Bold />
              </ToggleGroupItem>
            </Tooltip>
            <Tooltip content="Itálico">
              <ToggleGroupItem value="italic" aria-label="Itálico">
                <Italic />
              </ToggleGroupItem>
            </Tooltip>
            <Tooltip content="Sublinhado">
              <ToggleGroupItem value="underline" aria-label="Sublinhado">
                <UnderlineIcon />
              </ToggleGroupItem>
            </Tooltip>
          </ToggleGroup>
          <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-5" />
          <Tooltip content="Cor do texto">
            <ShadcnButton asChild variant="ghost" size="icon-sm">
              <label data-slot="rich-text-color" className={colorLabel}>
                <Palette aria-hidden />
                <Input
                  data-slot="rich-text-color-input"
                  type="color"
                  aria-label="Cor do texto"
                  className={colorInput}
                  onChange={(e) => editor.chain().focus().setColor(e.target.value).run()}
                />
              </label>
            </ShadcnButton>
          </Tooltip>
          <Tooltip content="Cor de fundo">
            <ShadcnButton asChild variant="ghost" size="icon-sm">
              <label data-slot="rich-text-color" className={colorLabel}>
                <Highlighter aria-hidden />
                <Input
                  data-slot="rich-text-color-input"
                  type="color"
                  aria-label="Cor de fundo"
                  className={colorInput}
                  onChange={(e) => editor.chain().focus().toggleHighlight({ color: e.target.value }).run()}
                />
              </label>
            </ShadcnButton>
          </Tooltip>
          <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-5" />
          <ToggleGroup
            type="multiple"
            size="sm"
            rovingFocus={false}
            value={aligned}
            onValueChange={(next) => {
              // Grupo exclusivo, mas com aria-pressed (e não radio) como os demais botões da barra.
              const align = (next.find((item) => !aligned.includes(item as Align)) ?? aligned[0]) as
                Align | undefined;
              if (align) editor.chain().focus().setTextAlign(align).run();
            }}
          >
            {ALIGNMENTS.map(({ value: align, label, icon }) => (
              <Tooltip key={align} content={label}>
                <ToggleGroupItem value={align} aria-label={label}>
                  {icon}
                </ToggleGroupItem>
              </Tooltip>
            ))}
          </ToggleGroup>
          <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-5" />
          <Tooltip content="Lista">
            <Toggle
              size="sm"
              aria-label="Lista"
              pressed={editor.isActive('bulletList')}
              onPressedChange={() => editor.chain().focus().toggleBulletList().run()}
            >
              <List />
            </Toggle>
          </Tooltip>
          <Tooltip content="Lista numerada">
            <Toggle
              size="sm"
              aria-label="Lista numerada"
              pressed={editor.isActive('orderedList')}
              onPressedChange={() => editor.chain().focus().toggleOrderedList().run()}
            >
              <ListOrdered />
            </Toggle>
          </Tooltip>
          <Tooltip content="Link">
            <Toggle size="sm" aria-label="Link" pressed={editor.isActive('link')} onPressedChange={openLink}>
              <LinkIcon />
            </Toggle>
          </Tooltip>
        </div>
      </InputGroupAddon>
      <Popover
        anchor={linkAnchor}
        open={linkOpen}
        onClose={() => {
          setLinkOpen(false);
          editor.chain().focus().run();
        }}
        trapFocus
        role="dialog"
        label="Inserir ou editar link"
      >
        <div className="flex flex-col gap-2 p-4">
          <Field label="Endereço do link" error={linkError}>
            <TextInput
              type="url"
              value={linkUrl}
              onChange={(event) => setLinkUrl(event.target.value)}
              placeholder="https://"
            />
          </Field>
          <Button
            onClick={() => {
              if (!/^(https?:\/\/|mailto:|tel:)/i.test(linkUrl)) {
                setLinkError('Use um endereço http, https, e-mail ou telefone.');
                return;
              }
              const chain = editor.chain().focus();
              if (selection.current) chain.setTextSelection(selection.current);
              chain.extendMarkRange('link').setLink({ href: linkUrl }).run();
              setLinkOpen(false);
            }}
          >
            Aplicar link
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              editor.chain().focus().extendMarkRange('link').unsetLink().run();
              setLinkOpen(false);
            }}
          >
            Remover link
          </Button>
          <Button
            variant="cancel"
            onClick={() => {
              setLinkOpen(false);
              editor.chain().focus().run();
            }}
          >
            Cancelar
          </Button>
        </div>
      </Popover>
      <div
        className={cn(
          prose,
          'min-h-36 min-w-0 max-w-full px-3 py-2',
          '[&_.ProseMirror]:min-h-32 [&_.ProseMirror]:outline-none',
          '[&_.ProseMirror_p.is-editor-empty:first-child]:before:pointer-events-none [&_.ProseMirror_p.is-editor-empty:first-child]:before:float-left [&_.ProseMirror_p.is-editor-empty:first-child]:before:h-0 [&_.ProseMirror_p.is-editor-empty:first-child]:before:text-muted-foreground [&_.ProseMirror_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]',
        )}
      >
        <EditorContent editor={editor} />
      </div>
    </InputGroup>
  );
}

/** Exibe HTML já sanitizado pelo servidor. */
export function RichTextView({ html, className }: { html?: string | null; className?: string }) {
  return (
    <div
      data-slot="rich-text-view"
      className={cn(prose, className)}
      dangerouslySetInnerHTML={{ __html: html ?? '' }}
    />
  );
}

const sizeNumber = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
/** Tamanho em KB ou MB com vírgula decimal e sem ",0" (25 MB, 2,5 MB, 1 MB, e não 1024 KB). */
const fmtSize = (n: number) =>
  n >= 1048576 ? `${sizeNumber.format(n / 1048576)} MB` : `${Math.ceil(n / 1024)} KB`;

/**
 * Lista de arquivos com remoção acima da caixa tracejada de arrastar e soltar (doc 02 §4.2). No centro, só o ícone de envio
 * (`upload`, 32 px) na cor do botão primário, com o mesmo hover do botão (desde 25/11/2026, no lugar do botão com texto).
 * A caixa é baixa: 12 px acima e abaixo e 8 px entre o texto e o ícone (cerca de 86 px de altura).
 * `variant="link"` é a mesma escolha de arquivos num texto azul (ex.: "Adicionar anexo" nas abas da atividade), com os
 * mesmos limites, as mesmas mensagens de recusa e o soltar arquivos; `disabled` trava a escolha (fica focável, com
 * `aria-disabled`) e `className` ajusta a zona (ex.: o texto das ações das abas).
 */
export function FileDrop({
  files,
  onChange,
  multiple = true,
  accept,
  maxSize,
  maxFiles,
  maxTotalSize,
  variant = 'default',
  label = 'Arraste o arquivo aqui ou clique para carregar',
  buttonLabel = multiple ? 'Enviar documentos' : 'Enviar documento',
  hideList = false,
  icon = 'file-upload',
  pickerAccept,
  disabled = false,
  className,
}: {
  files: File[];
  onChange: (f: File[]) => void;
  multiple?: boolean;
  accept?: string;
  maxSize?: number;
  maxFiles?: number;
  maxTotalSize?: number;
  variant?: 'default' | 'link';
  label?: string;
  buttonLabel?: string;
  /** A tela mostra os arquivos na própria lista. */ hideList?: boolean;
  /** Ícone da caixa (o arquivo com a seta de envio, por padrão). */ icon?: IconName;
  /** Só filtra o seletor do sistema; os formatos ficam a cargo da tela (com mensagens próprias). */ pickerAccept?: string;
  disabled?: boolean;
  className?: string;
}) {
  const DropZone = variant === 'link' ? 'div' : Empty;
  const input = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(false);
  const [rejections, setRejections] = useState<string[]>([]);
  const pick = () => {
    if (!disabled) input.current?.click();
  };
  const add = (list: FileList | null) => {
    if (!list || disabled) return;
    const accepted = multiple ? [...files] : [];
    const rejected: string[] = [];
    let total = accepted.reduce((sum, item) => sum + item.size, 0);
    const rules =
      accept
        ?.toLowerCase()
        .split(',')
        .map((rule) => rule.trim())
        .filter(Boolean) ?? [];
    for (const file of Array.from(list)) {
      const matches =
        !rules.length ||
        rules.some((rule) =>
          rule.startsWith('.')
            ? file.name.toLowerCase().endsWith(rule)
            : rule.endsWith('/*')
              ? file.type.startsWith(rule.slice(0, -1))
              : file.type === rule,
        );
      if (!matches) rejected.push(`${file.name}: formato não permitido.`);
      else if (maxSize && file.size > maxSize)
        rejected.push(`${file.name}: excede o limite de ${fmtSize(maxSize)}.`);
      else if (
        accepted.some(
          (item) =>
            item.name === file.name && item.size === file.size && item.lastModified === file.lastModified,
        )
      )
        rejected.push(`${file.name}: arquivo já selecionado.`);
      else if (accepted.length >= (multiple ? (maxFiles ?? Infinity) : 1))
        rejected.push(`${file.name}: limite de arquivos atingido.`);
      else if (maxTotalSize && total + file.size > maxTotalSize)
        rejected.push(`${file.name}: ultrapassa o limite de ${fmtSize(maxTotalSize)} por envio.`);
      else {
        accepted.push(file);
        total += file.size;
      }
    }
    setRejections(rejected);
    onChange(accepted);
  };
  return (
    <div data-slot="file-drop">
      {files.length > 0 && !hideList && (
        <ul className="mt-0 mb-3 flex list-none flex-col gap-2 p-0">
          {files.map((f, i) => (
            <li
              key={`${f.name}-${i}`}
              className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/50 py-1.5 pr-1.5 pl-3 text-sm"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {f.name} <small className="text-xs text-muted-foreground">({fmtSize(f.size)})</small>
              </span>
              {/* Ação de linha só de ícone, a mesma das listas: nome e dica com o nome do arquivo. */}
              <IconButton
                label={`Remover ${f.name}`}
                onClick={() => {
                  onChange(files.filter((_, j) => j !== i));
                  input.current?.parentElement?.focus();
                }}
              >
                <Trash2 />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <DropZone
        data-slot="file-drop-zone"
        data-active={active || undefined}
        className={cn(
          variant === 'link'
            ? cn(buttonVariants({ variant: 'link', size: 'sm' }), 'cursor-pointer data-active:underline')
            : // Uma linha (desde 27/11/2026, como no modal da atividade): o texto em 14 px à esquerda, centralizado na altura, e
              // o ícone de envio de 16 px à direita, em cinza claro (escurece no hover e ao arrastar).
              'group cursor-pointer flex-row items-center justify-between gap-3 rounded-lg border border-dashed border-input px-4 py-4 text-left transition-colors outline-none hover:border-primary hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/30 data-active:border-primary data-active:bg-primary/5',
          'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
          className,
        )}
        role="button"
        tabIndex={0}
        aria-disabled={disabled || undefined}
        onClick={pick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            pick();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setActive(true);
        }}
        onDragLeave={() => setActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setActive(false);
          add(e.dataTransfer.files);
        }}
      >
        {variant === 'default' && (
          <EmptyHeader className="max-w-none flex-1 items-start">
            <EmptyDescription className="text-left text-sm leading-normal">{label}</EmptyDescription>
          </EmptyHeader>
        )}
        {/* Só o ícone de envio: a zona inteira é o botão acessível, sem controles aninhados. O rótulo do antigo botão fica
            para leitores de tela, no nome da zona (ex.: "Enviar documentos" por voz). */}
        {variant === 'link' ? (
          buttonLabel
        ) : (
          <span
            data-slot="file-drop-icon"
            className="inline-flex text-muted-foreground/50 transition-colors group-hover:text-muted-foreground group-data-active:text-primary"
          >
            <Icon name={icon} size="xs" />
            <span className="sr-only">{buttonLabel}</span>
          </span>
        )}
        <Input
          data-slot="file-drop-input"
          ref={input}
          type="file"
          hidden
          multiple={multiple}
          accept={accept ?? pickerAccept}
          onChange={(e) => {
            add(e.target.files);
            e.target.value = '';
          }}
        />
      </DropZone>
      {rejections.length > 0 && (
        <ul role="alert" className="mt-2 mb-0 list-disc pl-5 text-sm text-destructive">
          {rejections.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
