import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Dropdown, Icon, IconButton, Tooltip, useToast } from '@orvya/ui';
import type { IconName } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { APP_NAV_ICONS } from '@/layouts/navIcons';
import { errorMessage } from '@/lib/api';
import { MENTION_META, searchMentions, type ChatMention, type ChatSkill, type MentionType } from './api';
import {
  ATTACHMENT_ACCEPT,
  MAX_ATTACHMENTS,
  addAttachments,
  attachmentIcon,
  formatSize,
  releaseAttachment,
  type ComposerAttachment,
} from './attachments';

/** Ícone de cada habilidade do / (o servidor manda o id; o desenho é do app). */
export const SKILL_ICON: Record<string, IconName> = {
  resumo: APP_NAV_ICONS.matters,
  agenda: APP_NAV_ICONS.calendar,
  publicacoes: APP_NAV_ICONS.publications,
  audiencia: 'gavel',
  cliente: APP_NAV_ICONS.contacts,
  explicar: 'comment-dot',
  minuta: APP_NAV_ICONS.documents,
  email: 'envelope',
  revisar: 'pen-to-square',
  prazo: APP_NAV_ICONS.calculations,
  tarefas: 'tasks',
  financeiro: APP_NAV_ICONS.financial,
};
/** Os mesmos ícones dos módulos no menu do app (layouts/navIcons.ts). */
const MENTION_ICON: Record<MentionType, IconName> = {
  matter: APP_NAV_ICONS.matters,
  contact: APP_NAV_ICONS.contacts,
  activity: APP_NAV_ICONS.calendar,
  document: APP_NAV_ICONS.documents,
  publication: APP_NAV_ICONS.publications,
};
export const skillIcon = (id: string | null | undefined): IconName => (id && SKILL_ICON[id]) || 'sparkles';

/** Glifo das listas do @ e do /: 14 px no cinza claro, sem caixa nem cor de módulo (09/12/2026). */
const PICKER_ICON = 'mt-0.5 size-3.5! shrink-0 text-muted-foreground/70';
export const mentionIcon = (type: MentionType): IconName => MENTION_ICON[type] ?? 'file-alt';

// Gatilhos pelo texto antes do cursor: "@" (até cinco palavras, para nomes com sobrenome) e "/" (uma palavra), sempre
// no começo ou depois de espaço: e-mails, datas (12/03) e endereços (https://) não abrem a lista.
const MENTION_TRIGGER = /(?:^|\s)@((?:[^\s@]+(?: [^\s@]+){0,4} ?)?)$/u;
const SKILL_TRIGGER = /(?:^|\s)\/([\p{L}\p{N}-]{0,30})$/u;
const MAX_MENTIONS = 6;

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

type Picker =
  | { kind: 'mention'; query: string; start: number; end: number }
  | { kind: 'skill'; query: string; start: number; end: number };

export interface ComposerSubmit {
  content: string;
  mentions: ChatMention[];
  skill: ChatSkill | null;
  /** Arquivos colados (Ctrl+V), arrastados ou escolhidos no "+". */
  attachments: ComposerAttachment[];
}

export interface ComposerHandle {
  focus: () => void;
  /** Escolhe a habilidade; se ela pede um item (@processo, @contato), abre a busca filtrada nesse tipo. */
  applySkill: (skill: ChatSkill) => void;
  addMention: (mention: ChatMention) => void;
  setText: (text: string) => void;
  /** Abre a lista de "@" (ou "/") como se a pessoa tivesse digitado. */
  openPicker: (kind: 'mention' | 'skill') => void;
  /** Devolve o que foi enviado, quando o envio falhou antes de começar. */
  restore: (value: ComposerSubmit) => void;
  /** Preenche a caixa vinda de outra tela (?q=, ?skill=, ?mention=); só abre a busca se a habilidade pedir um item que não veio. */
  prefill: (value: { text?: string; skill?: ChatSkill | null; mention?: ChatMention | null }) => void;
}

interface ComposerProps {
  skills: ChatSkill[];
  mentionTypes: MentionType[];
  /** O Captain pode responder agora (configurado, permissão e teto do mês). */
  usable: boolean;
  unusableReason?: string | null;
  busy: boolean;
  autoFocus?: boolean;
  /** Maior e no meio da tela, na conversa vazia. */
  hero?: boolean;
  onSubmit: (value: ComposerSubmit) => void;
  onStop: () => void;
  onNewChat?: () => void;
  /** Avisa quando o campo passa a ter (ou deixa de ter) texto: é o que faz o Captain digitar junto. */
  onTypingChange?: (typing: boolean) => void;
}

/**
 * Caixa de mensagem do chat do Captain: o texto cresce com o conteúdo; "@" cita um item do escritório (processo,
 * contato, atividade, documento ou publicação, buscados no servidor com as permissões de quem pergunta) e "/" escolhe uma
 * habilidade (instruções prontas para uma tarefa do dia a dia). Os itens e a habilidade viram selos acima do texto e
 * seguem para o servidor como ids, conferidos lá. Enter envia, Shift+Enter quebra a linha; com a lista aberta, as setas
 * escolhem, Enter ou Tab confirmam e Escape fecha.
 */
export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  {
    skills,
    mentionTypes,
    usable,
    unusableReason,
    busy,
    autoFocus,
    hero,
    onSubmit,
    onStop,
    onNewChat,
    onTypingChange,
  },
  ref,
) {
  const [text, setText] = useState('');
  const [mentions, setMentions] = useState<ChatMention[]>([]);
  const [skill, setSkill] = useState<ChatSkill | null>(null);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const [picker, setPicker] = useState<Picker | null>(null);
  const [mentionType, setMentionType] = useState<MentionType | null>(null);
  const [active, setActive] = useState(0);
  const [results, setResults] = useState<{
    query: string;
    type: MentionType | null;
    items: ChatMention[];
    error?: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const root = useRef<HTMLDivElement>(null);
  /** Gatilho fechado com Escape: não reabre enquanto o mesmo "@"/"/" continuar no texto. */
  const dismissed = useRef<number | null>(null);
  /** "@" posto pelo próprio composer (habilidade que pede um item): o Escape com a busca vazia o retira. */
  const autoAt = useRef<number | null>(null);
  const listId = useId();
  const optionId = (n: number) => `${listId}-o${n}`;

  // Altura do campo acompanha o texto (até o limite do CSS, depois rola).
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text, hero]);

  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  const typing = text.trim() !== '';
  useEffect(() => {
    onTypingChange?.(typing);
  }, [typing, onTypingChange]);

  /** Lê o gatilho no texto antes do cursor. */
  const detect = (value: string, caret: number) => {
    const before = value.slice(0, caret);
    const mention = before.match(MENTION_TRIGGER);
    const slash = !mention && !skill ? before.match(SKILL_TRIGGER) : null;
    const found = mention ?? slash;
    if (!found) {
      dismissed.current = null;
      setPicker(null);
      return;
    }
    const query = found[1];
    const start = caret - query.length - 1;
    if (dismissed.current === start) return setPicker(null);
    if (mention && mentions.length >= MAX_MENTIONS) return setPicker(null);
    const kind = mention ? 'mention' : 'skill';
    const fresh = !picker || picker.kind !== kind || picker.start !== start;
    // "@" digitado à mão começa em "Tudo" (o filtro de tipo da habilidade anterior não fica).
    if (fresh && kind === 'mention') setMentionType(null);
    if (fresh || picker.query !== query) setActive(0);
    setPicker({ kind, query, start, end: caret });
  };

  // Busca dos itens do "@" (com espera curta e cancelamento da busca anterior).
  const mentionQuery = picker?.kind === 'mention' ? picker.query.trim() : null;
  useEffect(() => {
    if (mentionQuery === null) return;
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(
      () => {
        searchMentions(mentionQuery, mentionType, controller.signal)
          .then((items) =>
            setResults({
              query: mentionQuery,
              type: mentionType,
              items: items.filter((m) => !mentions.some((x) => x.type === m.type && x.id === m.id)),
            }),
          )
          .catch((e) => {
            if (!controller.signal.aborted)
              setResults({ query: mentionQuery, type: mentionType, items: [], error: errorMessage(e) });
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          });
      },
      mentionQuery ? 160 : 0,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
    // `mentions` entra só para tirar da lista o que já foi citado.
  }, [mentionQuery, mentionType, mentions]);

  const skillOptions = useMemo(() => {
    if (picker?.kind !== 'skill') return [];
    const q = fold(picker.query);
    return skills.filter((s) => !q || fold(`${s.id} ${s.label} ${s.description}`).includes(q));
  }, [picker, skills]);
  const groups = useMemo(() => {
    const map = new Map<string, ChatSkill[]>();
    skillOptions.forEach((s) => map.set(s.group, [...(map.get(s.group) ?? []), s]));
    return [...map];
  }, [skillOptions]);

  const mentionOptions = useMemo(
    () => (picker?.kind === 'mention' && results && results.type === mentionType ? results.items : []),
    [picker?.kind, results, mentionType],
  );
  const mentionGroups = useMemo(() => {
    if (mentionType) return [[mentionType, mentionOptions] as const];
    const map = new Map<MentionType, ChatMention[]>();
    mentionOptions.forEach((m) => map.set(m.type, [...(map.get(m.type) ?? []), m]));
    return [...map];
  }, [mentionOptions, mentionType]);

  // Na ordem em que aparecem na lista (agrupadas), para as setas seguirem o desenho.
  const options: (ChatMention | ChatSkill)[] =
    picker?.kind === 'skill' ? groups.flatMap(([, list]) => list) : mentionGroups.flatMap(([, list]) => list);
  const activeIndex = Math.min(active, Math.max(options.length - 1, 0));
  const searching =
    picker?.kind === 'mention' &&
    (loading || !results || results.type !== mentionType || results.query !== mentionQuery);

  const replaceRange = (start: number, end: number, insert: string) => {
    const next = text.slice(0, start) + insert + text.slice(end);
    setText(next);
    const caret = start + insert.length;
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(caret, caret);
    });
    return next;
  };

  const chooseMention = (m: ChatMention) => {
    if (!picker) return;
    // Tira o "@busca" do texto (o item vira um selo acima), sem deixar dois espaços seguidos.
    const joins = picker.start > 0 && /\s/.test(text[picker.start - 1]) && /^\s/.test(text.slice(picker.end));
    replaceRange(joins ? picker.start - 1 : picker.start, picker.end, '');
    setMentions((list) =>
      list.some((x) => x.type === m.type && x.id === m.id) ? list : [...list, m].slice(0, MAX_MENTIONS),
    );
    setPicker(null);
    autoAt.current = null;
  };

  /** Põe o gatilho ("@" ou "/") no cursor e abre a lista, como se a pessoa tivesse digitado. */
  const insertTrigger = (
    kind: 'mention' | 'skill',
    base = text,
    caret = input.current?.selectionStart ?? base.length,
  ) => {
    const needsSpace = caret > 0 && !/\s/.test(base[caret - 1]);
    const insert = `${needsSpace ? ' ' : ''}${kind === 'mention' ? '@' : '/'}`;
    setText(base.slice(0, caret) + insert + base.slice(caret));
    const at = caret + insert.length;
    dismissed.current = null;
    setPicker({ kind, query: '', start: at - 1, end: at });
    setActive(0);
    // Foco já agora (o menu "+" vê o campo focado e não devolve o foco ao botão); o cursor, depois do novo texto.
    input.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => input.current?.setSelectionRange(at, at));
    return at - 1;
  };

  const openMentionFor = (type: MentionType | null, base = text, caret?: number) => {
    setMentionType(type);
    autoAt.current = insertTrigger('mention', base, caret);
  };

  const applySkill = (s: ChatSkill, base = text, caret?: number) => {
    setSkill(s);
    setPicker(null);
    if (s.mention && !mentions.some((m) => m.type === s.mention) && mentionTypes.includes(s.mention)) {
      openMentionFor(s.mention, base, caret ?? base.length);
    } else {
      requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    }
  };

  const chooseSkill = (s: ChatSkill) => {
    if (!picker) return;
    const joins = picker.start > 0 && /\s/.test(text[picker.start - 1]) && /^\s/.test(text.slice(picker.end));
    const start = joins ? picker.start - 1 : picker.start;
    const next = text.slice(0, start) + text.slice(picker.end);
    setText(next);
    applySkill(s, next, start);
  };

  const choose = (option: ChatMention | ChatSkill | undefined) => {
    if (!option) return;
    if ('group' in option) chooseSkill(option);
    else chooseMention(option);
  };

  const closePicker = () => {
    if (!picker) return;
    if (picker.kind === 'mention' && !picker.query && autoAt.current === picker.start) {
      // "@" que o próprio composer pôs: sai junto com a lista.
      replaceRange(picker.start, picker.end, '');
    } else {
      dismissed.current = picker.start;
    }
    autoAt.current = null;
    setPicker(null);
  };

  const addFiles = (files: File[]) => {
    if (!files.length || !usable) return;
    const { list, error } = addAttachments(attachments, files);
    setAttachments(list);
    if (error) toast.error(error);
    input.current?.focus({ preventScroll: true });
  };
  const removeAttachment = (a: ComposerAttachment) => {
    releaseAttachment(a);
    setAttachments((list) => list.filter((x) => x.id !== a.id));
  };
  // Colar (Ctrl+V): prints e arquivos copiados viram anexos. Texto colado junto (planilha, página) continua sendo texto.
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (!files.length) return;
    const pasted = e.clipboardData.getData('text/plain').trim();
    if (pasted && !files.some((f) => f.name === pasted)) return;
    e.preventDefault();
    addFiles(files);
  };
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(e) || !usable) return;
    e.preventDefault();
    setDragging(true);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    setDragging(false);
    if (!hasFiles(e)) return;
    e.preventDefault();
    addFiles(Array.from(e.dataTransfer.files));
  };

  const canSend = usable && !busy && (!!text.trim() || !!skill || attachments.length > 0);
  const submit = () => {
    if (!canSend) return;
    onSubmit({ content: text.trim(), mentions, skill, attachments });
    setText('');
    setMentions([]);
    setSkill(null);
    setAttachments([]);
    setPicker(null);
    setMentionType(null);
    dismissed.current = null;
  };

  useImperativeHandle(ref, () => ({
    focus: () => input.current?.focus({ preventScroll: true }),
    applySkill: (s) => applySkill(s),
    addMention: (m) =>
      setMentions((list) =>
        list.some((x) => x.type === m.type && x.id === m.id) ? list : [...list, m].slice(0, MAX_MENTIONS),
      ),
    setText: (value) => {
      setText(value);
      requestAnimationFrame(() => {
        const el = input.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(value.length, value.length);
      });
    },
    openPicker: (kind) => (kind === 'mention' ? openMentionFor(null) : void insertTrigger('skill')),
    restore: (value) => {
      setText(value.content);
      setMentions(value.mentions);
      setSkill(value.skill);
      setAttachments(value.attachments ?? []);
    },
    prefill: ({ text: value, skill: s, mention }) => {
      const base = value ?? text;
      if (mention)
        setMentions((list) =>
          list.some((x) => x.type === mention.type && x.id === mention.id)
            ? list
            : [...list, mention].slice(0, MAX_MENTIONS),
        );
      if (s) setSkill(s);
      setText(base);
      if (
        s?.mention &&
        mention?.type !== s.mention &&
        !mentions.some((m) => m.type === s.mention) &&
        mentionTypes.includes(s.mention)
      ) {
        openMentionFor(s.mention, base, base.length);
        return;
      }
      input.current?.focus({ preventScroll: true });
      requestAnimationFrame(() => input.current?.setSelectionRange(base.length, base.length));
    },
  }));

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (picker) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (options.length)
          setActive((activeIndex + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
        return;
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        if (options.length) {
          e.preventDefault();
          choose(options[activeIndex]);
          return;
        }
        if (e.key === 'Tab') return;
        if (searching) {
          e.preventDefault();
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePicker();
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
      return;
    }
    if (e.key === 'Backspace' && !text && input.current?.selectionStart === 0) {
      // Campo vazio: o Backspace tira o último selo (o item citado e, depois, a habilidade).
      if (mentions.length) setMentions((list) => list.slice(0, -1));
      else if (skill) setSkill(null);
    }
  };

  const placeholder = !usable
    ? (unusableReason ?? 'O Captain não está disponível agora.')
    : skill
      ? skill.placeholder
      : hero
        ? 'Pergunte ao Captain… use @ para citar um processo, contato ou documento e / para as habilidades'
        : 'Responda ou peça outra coisa… (@ cita, / habilidades)';

  let optionIndex = -1;
  const option = (content: ReactNode, value: ChatMention | ChatSkill, key: string) => {
    optionIndex += 1;
    const n = optionIndex;
    const selected = n === activeIndex;
    return (
      <li
        key={key}
        id={optionId(n)}
        role="option"
        aria-selected={selected}
        tabIndex={-1}
        className={cn(
          'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs',
          selected ? 'bg-accent text-accent-foreground' : 'hover:bg-action-hover',
        )}
        // O foco fica no campo de texto: o clique escolhe sem tirá-lo de lá.
        onMouseDown={(e) => e.preventDefault()}
        onMouseMove={() => {
          if (!selected) setActive(n);
        }}
        onClick={() => choose(value)}
      >
        {content}
      </li>
    );
  };

  const typeTabs: (MentionType | null)[] = [null, ...mentionTypes];

  return (
    <div ref={root} className="relative">
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        accept={ATTACHMENT_ACCEPT}
        aria-label="Anexar imagem ou arquivo"
        onChange={(e) => {
          addFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      {picker && (
        <div className="absolute inset-x-0 bottom-full z-30 mb-2 overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg">
          {picker.kind === 'mention' && (
            <div
              className="flex items-center gap-1 overflow-x-auto border-b border-border px-1.5 py-1"
              role="group"
              aria-label="Tipo de item"
            >
              {typeTabs.map((type) => (
                <button
                  key={type ?? 'all'}
                  type="button"
                  aria-pressed={mentionType === type}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setMentionType(type);
                    setActive(0);
                    input.current?.focus({ preventScroll: true });
                  }}
                  className={cn(
                    'flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px]',
                    mentionType === type
                      ? 'captain-chip border font-medium'
                      : 'border border-transparent text-muted-foreground hover:bg-action-hover',
                  )}
                >
                  {type && <Icon name={mentionIcon(type)} size="xs" aria-hidden />}
                  {type ? MENTION_META[type].plural : 'Tudo'}
                </button>
              ))}
            </div>
          )}
          <ul
            id={listId}
            role="listbox"
            aria-label={picker.kind === 'mention' ? 'Itens do Orvya' : 'Habilidades do Captain'}
            className="m-0 max-h-72 list-none overflow-y-auto p-1"
          >
            {picker.kind === 'skill' &&
              groups.map(([group, list]) => (
                <li key={group} role="presentation">
                  <p className="m-0 px-2 pt-1.5 pb-0.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
                    {group}
                  </p>
                  <ul role="group" aria-label={group} className="m-0 list-none p-0">
                    {list.map((s) =>
                      option(
                        <>
                          {/* Só o glifo, pequeno e em cinza claro: a lista fica leve (09/12/2026; antes, uma caixa de 24 px com borda). */}
                          <Icon name={skillIcon(s.id)} aria-hidden className={PICKER_ICON} />
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium">{s.label}</span>
                            <span className="block truncate text-[11px] leading-tight text-muted-foreground">
                              {s.description}
                            </span>
                          </span>
                          {s.mention && (
                            <span className="shrink-0 text-[11px] text-muted-foreground">
                              @{MENTION_META[s.mention].label.toLowerCase()}
                            </span>
                          )}
                        </>,
                        s,
                        s.id,
                      ),
                    )}
                  </ul>
                </li>
              ))}
            {picker.kind === 'skill' && !skillOptions.length && (
              <li role="presentation" className="px-2 py-2 text-xs text-muted-foreground">
                Nenhuma habilidade com “{picker.query}”.
              </li>
            )}
            {picker.kind === 'mention' &&
              mentionGroups.map(([type, list]) => (
                <li key={type} role="presentation">
                  {!mentionType && (
                    <p className="m-0 px-2 pt-1.5 pb-0.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
                      {MENTION_META[type].plural}
                    </p>
                  )}
                  <ul role="group" aria-label={MENTION_META[type].plural} className="m-0 list-none p-0">
                    {list.map((m) =>
                      option(
                        <>
                          <Icon name={mentionIcon(m.type)} aria-hidden className={PICKER_ICON} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{m.label}</span>
                            {m.sublabel && (
                              <span className="block truncate text-[11px] leading-tight text-muted-foreground">
                                {m.sublabel}
                              </span>
                            )}
                          </span>
                        </>,
                        m,
                        `${m.type}:${m.id}`,
                      ),
                    )}
                  </ul>
                </li>
              ))}
            {picker.kind === 'mention' && !searching && !mentionOptions.length && (
              <li role="presentation" className="px-2 py-2 text-xs text-muted-foreground">
                {results?.error ??
                  (mentionQuery
                    ? `Nada encontrado com “${mentionQuery}”${mentionType ? ` em ${MENTION_META[mentionType].plural.toLowerCase()}` : ''}.`
                    : 'Digite para buscar no escritório.')}
              </li>
            )}
            {searching && !mentionOptions.length && (
              <li role="presentation" className="px-2 py-2 text-xs text-muted-foreground">
                Buscando…
              </li>
            )}
          </ul>
          <p className="m-0 hidden border-t border-border px-2.5 py-1 text-[10px] text-muted-foreground sm:block">
            <kbd className="font-sans">↑</kbd> <kbd className="font-sans">↓</kbd> navegar ·{' '}
            <kbd className="font-sans">Enter</kbd> escolher · <kbd className="font-sans">Esc</kbd> fechar
          </p>
        </div>
      )}

      <div
        className={cn(
          // O foco é da moldura inteira, nos cantos e na cor do Captain (captain.css), e não do campo de texto.
          // A caixa do `CopilotInput.vue` do Chatwoot: fundo suave, borda fina e canto médio, sem sombra.
          'captain-composer flex flex-col rounded-lg border border-border bg-muted/50',
          dragging && 'border-dashed border-primary',
        )}
        onDragOver={onDragOver}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={onDrop}
      >
        {attachments.length > 0 && (
          <ul
            className="m-0 flex list-none flex-wrap gap-1.5 px-3 pt-2.5 pb-0"
            aria-label="Arquivos anexados"
          >
            {attachments.map((a) => (
              <li key={a.id} className="group relative" title={`${a.name} · ${formatSize(a.size)}`}>
                {a.preview ? (
                  <img
                    src={a.preview}
                    alt={a.name}
                    className="block size-12 rounded-lg border border-border object-cover"
                  />
                ) : (
                  <span className="flex h-12 max-w-52 items-center gap-2 rounded-lg border border-border bg-muted py-1 pr-6 pl-2 text-xs">
                    <Icon
                      name={attachmentIcon(a.type)}
                      size="sm"
                      aria-hidden
                      className="shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{a.name}</span>
                      <span className="block text-[11px] text-muted-foreground">{formatSize(a.size)}</span>
                    </span>
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`Tirar ${a.name}`}
                  onClick={() => removeAttachment(a)}
                  className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm hover:text-foreground"
                >
                  <Icon name="times" size="xs" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        {(skill || mentions.length > 0) && (
          <div className="flex flex-wrap gap-1.5 px-3 pt-2.5" aria-label="Itens da mensagem">
            {skill && (
              <Chip
                icon={skillIcon(skill.id)}
                label={`/${skill.label}`}
                tone="captain"
                onRemove={() => setSkill(null)}
                removeLabel={`Tirar a habilidade ${skill.label}`}
              />
            )}
            {mentions.map((m) => (
              <Chip
                key={`${m.type}:${m.id}`}
                icon={mentionIcon(m.type)}
                label={m.label}
                title={`${MENTION_META[m.type].label}${m.sublabel ? ` · ${m.sublabel}` : ''}`}
                onRemove={() => setMentions((list) => list.filter((x) => x !== m))}
                removeLabel={`Tirar ${m.label}`}
              />
            ))}
          </div>
        )}
        <textarea
          ref={input}
          rows={1}
          value={text}
          aria-label="Mensagem para o Captain"
          aria-autocomplete="list"
          aria-controls={picker ? listId : undefined}
          aria-activedescendant={picker && options.length ? optionId(activeIndex) : undefined}
          placeholder={placeholder}
          disabled={!usable}
          maxLength={8000}
          onChange={(e) => {
            setText(e.target.value);
            detect(e.target.value, e.target.selectionStart ?? e.target.value.length);
          }}
          onSelect={(e) => {
            const el = e.currentTarget;
            if (el.selectionStart === el.selectionEnd) detect(el.value, el.selectionStart);
          }}
          onBlur={(e) => {
            if (!root.current?.contains(e.relatedTarget as Node | null)) setPicker(null);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className={cn(
            'w-full resize-none border-0 bg-transparent px-3.5 text-[13px] leading-normal outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed',
            hero ? 'min-h-11 max-h-60 pt-2.5 pb-1' : 'min-h-10 max-h-60 pt-2.5 pb-1',
          )}
        />
        <div className="flex items-center gap-0.5 px-1.5 pb-1.5">
          {/* Sem fundo em repouso; o cinza claro aparece no hover e com o menu aberto (05/12/2026). */}
          <Dropdown
            trigger={(p) => (
              <IconButton
                {...p}
                size="icon-xs"
                label="Mais opções"
                disabled={!usable}
                className="no-fill rounded-control-md transition-colors duration-150 enabled:hover:bg-secondary aria-expanded:bg-secondary"
              >
                <Icon name="plus" size="sm" aria-hidden />
              </IconButton>
            )}
            items={[
              {
                label: 'Anexar imagem ou arquivo',
                icon: <Icon name="paperclip" size="sm" aria-hidden />,
                onClick: () => fileInput.current?.click(),
                disabled: attachments.length >= MAX_ATTACHMENTS,
              },
              {
                label: 'Usar uma habilidade',
                icon: <Icon name="sparkles" size="sm" aria-hidden />,
                onClick: () => insertTrigger('skill'),
                disabled: !!skill,
              },
              {
                label: 'Citar um item do Orvya',
                icon: <Icon name={APP_NAV_ICONS.matters} size="sm" aria-hidden />,
                onClick: () => openMentionFor(null),
                disabled: mentions.length >= MAX_MENTIONS,
              },
              ...(onNewChat
                ? [
                    { separator: true },
                    {
                      label: 'Nova conversa',
                      icon: <Icon name="pen-to-square" size="sm" aria-hidden />,
                      onClick: onNewChat,
                    },
                  ]
                : []),
            ]}
          />
          <Tooltip content="Citar processo, contato, atividade, documento ou publicação">
            <button
              type="button"
              disabled={!usable}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => openMentionFor(null)}
              className="hidden h-7 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground transition-colors duration-150 enabled:hover:text-foreground disabled:opacity-50 sm:flex"
            >
              <span className="font-semibold">@</span> Citar
            </button>
          </Tooltip>
          <Tooltip content="Habilidades: resumir processo, calcular prazo, redigir minuta…">
            <button
              type="button"
              disabled={!usable || !!skill}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertTrigger('skill')}
              className="hidden h-7 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground transition-colors duration-150 enabled:hover:text-foreground disabled:opacity-50 sm:flex"
            >
              <span className="font-semibold">/</span> Habilidades
            </button>
          </Tooltip>
          <span className="ml-auto flex items-center gap-2">
            {busy ? (
              <IconButton
                size="icon-xs"
                label="Parar a resposta"
                className="no-fill text-muted-foreground hover:text-primary"
                onClick={onStop}
              >
                <Icon name="square" size="sm" aria-hidden className="[&_svg]:fill-current" />
              </IconButton>
            ) : (
              <IconButton
                size="icon-xs"
                label="Enviar"
                className="no-fill text-muted-foreground enabled:hover:text-primary"
                disabled={!canSend}
                onClick={submit}
              >
                <Icon name="arrow-up" size="sm" aria-hidden />
              </IconButton>
            )}
          </span>
        </div>
      </div>
    </div>
  );
});

function Chip({
  icon,
  label,
  title,
  tone,
  onRemove,
  removeLabel,
}: {
  icon: IconName;
  label: string;
  title?: string;
  tone?: 'captain';
  onRemove: () => void;
  removeLabel: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-full border py-0.5 pr-1 pl-2 text-xs',
        tone === 'captain' ? 'captain-chip font-medium' : 'border-border bg-muted',
      )}
    >
      <Icon name={icon} size="xs" aria-hidden />
      <span className="max-w-56 truncate">{label}</span>
      <button
        type="button"
        aria-label={removeLabel}
        onClick={onRemove}
        className="flex size-4 items-center justify-center rounded-full text-muted-foreground hover:bg-action-hover hover:text-foreground"
      >
        <Icon name="times" size="xs" aria-hidden />
      </button>
    </span>
  );
}
