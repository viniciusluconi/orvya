import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Icon, Tooltip, useToast } from '@orvya/ui';
import type { IconName } from '@orvya/ui/icons';
import { DropdownMenuSeparator } from '@orvya/ui/shadcn/dropdown-menu';
import { cn } from '@orvya/ui/lib/utils';
import {
  PromptInput,
  PromptInputActionAddAttachments,
  PromptInputActionMenu,
  PromptInputActionMenuContent,
  PromptInputActionMenuItem,
  PromptInputActionMenuTrigger,
  PromptInputAttachment,
  PromptInputAttachments,
  PromptInputBody,
  PromptInputHeader,
  PromptInputProvider,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  usePromptInputController,
  type PromptInputFileFilter,
  type PromptInputMessage,
} from '@/components/ai-elements/prompt-input';
import { APP_NAV_ICONS } from '@/layouts/navIcons';
import { errorMessage } from '@/lib/api';
import { MENTION_META, searchMentions, type ChatMention, type ChatSkill, type MentionType } from './api';
import {
  ATTACHMENT_ACCEPT,
  MAX_ATTACHMENTS,
  attachmentIcon,
  checkAttachments,
  toComposerAttachment,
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
  cobranca: APP_NAV_ICONS.charges,
  analisar: 'layer-group',
};

/**
 * "/analisar" na lista do "/": não é uma habilidade do servidor, é o mesmo que o botão Análise profunda (a resposta
 * vai para a rota Forte). Escolhida, liga o botão e sai do texto.
 */
const DEEP_SKILL: ChatSkill = {
  id: 'analisar',
  label: 'Análise profunda',
  group: 'Modo de resposta',
  description: 'Resposta mais cuidadosa, para casos que pedem análise detalhada.',
  mention: null,
  placeholder: '',
};
/** "/analisar" digitado à mão no começo do texto. */
const DEEP_COMMAND = /^\/analisar(?:\s+|$)/i;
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
/** Dicas do campo vazio, uma por vez, a cada 5 s, nesta ordem. */
const HINTS = [
  'Pergunte qualquer coisa...',
  'Digite @ para selecionar processos, pessoas, atividades...',
  'Digite / para usar uma habilidade',
];
const HINT_MS = 5000;
/** Tempo do esmaecer entre uma dica e a seguinte. */
const HINT_FADE_MS = 250;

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
  /** Análise profunda (o botão ao lado do + ou /analisar): a resposta vai para a rota Forte. */
  deep?: boolean;
}

export interface ComposerHandle {
  focus: () => void;
  /** Escolhe a habilidade; se ela pede um item (@processo, @contato), abre a busca filtrada nesse tipo. */
  applySkill: (skill: ChatSkill) => void;
  addMention: (mention: ChatMention) => void;
  /** Tira um item citado (o × da barra de cima, no assistente). */
  removeMention: (mention: ChatMention) => void;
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
  /** O Assistente pode responder agora (configurado, permissão e teto do mês). */
  usable: boolean;
  unusableReason?: string | null;
  busy: boolean;
  autoFocus?: boolean;
  /** Maior e no meio da tela, na conversa vazia. */
  hero?: boolean;
  /**
   * No formato do Breeze do HubSpot (assistente do Assistente): o campo sempre na largura toda, em cima, e a fileira do +,
   * da Análise profunda e do enviar embaixo.
   */
  stacked?: boolean;
  /** Texto fixo do campo vazio, no lugar das dicas que se alternam. */
  placeholder?: string;
  /**
   * Itens citados mostrados fora da caixa (a barra cinza "Escolher processo ou cliente" do assistente): sem os selos
   * dentro dela; `onMentionsChange` avisa a cada mudança.
   */
  mentionsOutside?: boolean;
  onMentionsChange?: (mentions: ChatMention[]) => void;
  onSubmit: (value: ComposerSubmit) => void;
  onStop: () => void;
  onNewChat?: () => void;
}

/**
 * Caixa de mensagem do chat do Assistente, no Prompt Input do AI Elements (components/ai-elements/prompt-input.tsx): o texto
 * cresce com o conteúdo; "@" cita um item do escritório (processo, contato, atividade, documento ou publicação, buscados
 * no servidor com as permissões de quem pergunta) e "/" escolhe uma habilidade (instruções prontas para uma tarefa do dia
 * a dia). Os itens e a habilidade viram selos acima do texto e seguem para o servidor como ids, conferidos lá; os anexos
 * (colados, arrastados ou do "+") são conferidos ao entrar, com os tipos e limites do servidor. Enter envia, Shift+Enter
 * quebra a linha; com a lista aberta, as setas escolhem, Enter ou Tab confirmam e Escape fecha.
 */
export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(props, ref) {
  const toast = useToast();
  // Recria a cada render: a caixa lê sempre a versão atual (o `usable` de agora).
  const filterFiles: PromptInputFileFilter = (incoming, current) => {
    if (!props.usable) return [];
    const { files, error } = checkAttachments(
      current.map((f) => ({ size: f.file?.size ?? 0 })),
      incoming,
    );
    if (error) toast.error(error);
    return files;
  };
  return (
    <PromptInputProvider filterFiles={filterFiles}>
      <ComposerBox ref={ref} {...props} />
    </PromptInputProvider>
  );
});

const ComposerBox = forwardRef<ComposerHandle, ComposerProps>(function ComposerBox(
  {
    skills,
    mentionTypes,
    usable,
    unusableReason,
    busy,
    autoFocus,
    hero,
    stacked = false,
    placeholder: fixedPlaceholder,
    mentionsOutside = false,
    onMentionsChange,
    onSubmit,
    onStop,
    onNewChat,
  },
  ref,
) {
  const { textInput, attachments } = usePromptInputController();
  const text = textInput.value;
  const setText = textInput.setInput;
  const files = attachments.files;
  const [mentions, setMentions] = useState<ChatMention[]>([]);
  const mentionsListener = useRef(onMentionsChange);
  mentionsListener.current = onMentionsChange;
  useEffect(() => {
    mentionsListener.current?.(mentions);
  }, [mentions]);
  /** Selos dos itens citados dentro da caixa (fora dela quando `mentionsOutside`). */
  const chips = mentionsOutside ? [] : mentions;
  const [skill, setSkill] = useState<ChatSkill | null>(null);
  /** Análise profunda ligada para a próxima mensagem; desliga sozinha depois do envio. */
  const [deep, setDeep] = useState(false);
  const [dragging, setDragging] = useState(false);
  /** Texto que não cabe na linha única: a caixa abre, com o campo na largura toda e os botões embaixo. */
  const [opened, setExpanded] = useState(false);
  /** Caixa aberta (campo em cima, botões embaixo): sempre no formato do Breeze, ou quando o texto não cabe na linha. */
  const expanded = stacked || opened;
  /** Largura da caixa: ao mudar (janela, painel), o texto pode passar a caber ou não na linha. */
  const [boxWidth, setBoxWidth] = useState(0);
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
  /** Escolha feita no menu "+": ao fechar, o foco vai para o campo (e não volta ao botão). */
  const menuChose = useRef(false);
  const listId = useId();
  const optionId = (n: number) => `${listId}-o${n}`;

  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setBoxWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A caixa começa numa linha: + | campo | enviar (captain.css). Quando o texto não cabe nela (quebra de linha ou texto
  // mais largo que o campo), ela abre: o campo passa a ocupar a largura toda e os botões descem. Só volta à linha única
  // quando o campo esvazia, para não pular a cada letra apagada. A altura do campo acompanha o texto até o limite do
  // CSS, depois rola. Vazio, o campo fica numa linha mesmo com um placeholder comprido (o `field-sizing` do Prompt Input
  // mediria o placeholder inteiro). Roda antes da pintura: a troca de formato não pisca.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    const style = getComputedStyle(el);
    const px = (value: string) => parseFloat(value) || 0;
    const line = px(style.lineHeight) || px(style.fontSize) * 1.5;
    const oneLine = Math.max(line + px(style.paddingTop) + px(style.paddingBottom), px(style.minHeight));
    if (!text) {
      el.style.height = `${oneLine}px`;
      if (opened) setExpanded(false);
      return;
    }
    el.style.height = 'auto';
    if (!expanded && (text.includes('\n') || el.scrollHeight > oneLine + 1)) {
      // O efeito roda de novo com a caixa aberta e acerta a altura na largura nova.
      setExpanded(true);
      return;
    }
    el.style.height = `${el.scrollHeight}px`;
  }, [text, hero, expanded, opened, boxWidth]);

  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  // Dicas do campo vazio: a cada 5 s a atual esmaece, troca e volta.
  const rotating = usable && !skill && !text && !fixedPlaceholder;
  const hintsId = useId();
  const [hint, setHint] = useState(0);
  const [hintShown, setHintShown] = useState(true);
  useEffect(() => {
    if (!rotating) return;
    let swap: ReturnType<typeof setTimeout> | undefined;
    const timer = setInterval(() => {
      setHintShown(false);
      swap = setTimeout(() => {
        setHint((n) => (n + 1) % HINTS.length);
        setHintShown(true);
      }, HINT_FADE_MS);
    }, HINT_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(swap);
      setHintShown(true);
    };
  }, [rotating]);

  // Arquivo novo na caixa (do "+", colado ou arrastado): o foco volta para o texto.
  const fileCount = files.length;
  const lastFileCount = useRef(fileCount);
  useEffect(() => {
    if (fileCount > lastFileCount.current) input.current?.focus({ preventScroll: true });
    lastFileCount.current = fileCount;
  }, [fileCount]);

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
    // O /analisar só aparece pelo nome (a descrição dele não entra na busca, para não sujar as outras).
    const deepOption = !q || fold(`${DEEP_SKILL.id} ${DEEP_SKILL.label}`).includes(q) ? [DEEP_SKILL] : [];
    return [
      ...deepOption,
      ...skills.filter((s) => !q || fold(`${s.id} ${s.label} ${s.description}`).includes(q)),
    ];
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
    if (s.id === DEEP_SKILL.id) {
      setDeep(true);
      setPicker(null);
      requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
      return;
    }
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

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

  /** Só o "@" ou o "/" no campo (a lista fechou sem escolher): nunca vira mensagem (17/12/2026). */
  const onlyTrigger = /^[@/]$/.test(text.trim()) && !skill && files.length === 0;
  const canSend = usable && !busy && !onlyTrigger && (!!text.trim() || !!skill || files.length > 0);
  /** O envio do Prompt Input (Enter ou o botão): devolve `false` quando não envia, e a caixa fica como está. */
  const submit = (message: PromptInputMessage) => {
    if (!canSend) return false;
    const stamp = Date.now();
    const content = message.text.trim();
    const command = DEEP_COMMAND.test(content);
    onSubmit({
      content: command ? content.replace(DEEP_COMMAND, '').trim() : content,
      mentions,
      skill,
      attachments: message.files.flatMap((f, n) =>
        f.file ? [toComposerAttachment(f.file, `${stamp}-${n}`)] : [],
      ),
      ...(deep || command ? { deep: true } : {}),
    });
    setMentions([]);
    setSkill(null);
    setDeep(false);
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
    removeMention: (m) => setMentions((list) => list.filter((x) => !(x.type === m.type && x.id === m.id))),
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
      setDeep(!!value.deep);
      attachments.clear();
      if (value.attachments?.length) attachments.add(value.attachments.map((a) => a.file));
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

  // Roda antes do teclado do Prompt Input: o que for usado aqui (lista aberta, selos) não chega a ele.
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
    // Enter com só o "@" ou o "/" e a lista fechada: reabre a lista em vez de enviar.
    if (e.key === 'Enter' && !e.shiftKey && onlyTrigger) {
      e.preventDefault();
      if (text.trim() === '@') openMentionFor(null, '', 0);
      else void insertTrigger('skill', '', 0);
      return;
    }
    if (e.key === 'Backspace' && !text && input.current?.selectionStart === 0 && (mentions.length || skill)) {
      // Campo vazio: o Backspace tira o último selo (o item citado e, depois, a habilidade); os anexos, só depois.
      e.preventDefault();
      if (mentions.length) setMentions((list) => list.slice(0, -1));
      else setSkill(null);
    }
  };

  // Sem habilidade e com o Assistente disponível, o campo vazio mostra as dicas que se alternam (o placeholder nativo não
  // tem transição, então elas ficam num texto sobreposto ao campo). Com habilidade, vale a pergunta dela; indisponível, o
  // motivo.
  const placeholder = !usable
    ? (unusableReason ?? 'O Assistente não está disponível agora.')
    : skill
      ? skill.placeholder
      : // Vazio, não `undefined`: sem placeholder o Prompt Input poria o dele por baixo das dicas.
        (fixedPlaceholder ?? '');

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
  const menuItem = (run: () => void) => () => {
    menuChose.current = true;
    run();
  };

  return (
    <div
      ref={root}
      className="relative"
      onDragOver={(e) => {
        if (hasFiles(e) && usable) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={() => setDragging(false)}
    >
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
            aria-label={picker.kind === 'mention' ? 'Itens do Orvya' : 'Habilidades do Assistente'}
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
        </div>
      )}

      {/* A moldura (o InputGroup do Prompt Input) leva o foco e o arrastar na cor do Assistente, e a grade da linha única
          (data-composer-area) vem de captain.css. */}
      <PromptInput
        accept={ATTACHMENT_ACCEPT}
        multiple
        onSubmit={submit}
        className="captain-composer"
        data-dragging={dragging || undefined}
        data-expanded={expanded || undefined}
      >
        {(files.length > 0 || skill || chips.length > 0) && (
          <PromptInputHeader data-composer-area="header" className="gap-1.5 px-3 pt-2.5 pb-0">
            <PromptInputAttachments role="list" aria-label="Arquivos anexados" className="gap-1.5 p-0">
              {(file) => (
                <PromptInputAttachment role="listitem" data={file} icon={attachmentIcon(file.mediaType)} />
              )}
            </PromptInputAttachments>
            {(skill || chips.length > 0) && (
              <div className="flex flex-wrap gap-1.5" aria-label="Itens da mensagem">
                {skill && (
                  <Chip
                    icon={skillIcon(skill.id)}
                    label={`/${skill.label}`}
                    tone="captain"
                    onRemove={() => setSkill(null)}
                    removeLabel={`Tirar a habilidade ${skill.label}`}
                  />
                )}
                {chips.map((m) => (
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
          </PromptInputHeader>
        )}
        <PromptInputBody>
          <PromptInputTextarea
            ref={input}
            rows={1}
            aria-label="Mensagem para o Assistente"
            aria-autocomplete="list"
            aria-controls={picker ? listId : undefined}
            aria-activedescendant={picker && options.length ? optionId(activeIndex) : undefined}
            placeholder={placeholder}
            aria-describedby={rotating ? hintsId : undefined}
            disabled={!usable}
            maxLength={8000}
            onChange={(e) => detect(e.target.value, e.target.selectionStart ?? e.target.value.length)}
            onSelect={(e) => {
              const el = e.currentTarget;
              if (el.selectionStart === el.selectionEnd) detect(el.value, el.selectionStart);
            }}
            onBlur={(e) => {
              if (!root.current?.contains(e.relatedTarget as Node | null)) setPicker(null);
            }}
            onKeyDown={onKeyDown}
            data-composer-area="input"
            // Caixa 4 px mais baixa (10/12/2026): 44 px na conversa vazia, 40 px na conversa e a fileira dos botões em 36 px
            // quando o texto abre a caixa.
            className={cn(
              'max-h-60 text-[13px] leading-normal disabled:cursor-not-allowed',
              expanded
                ? 'min-h-10 px-3.5 pt-2.5 pb-1'
                : cn('overflow-hidden pr-2 pl-1', hero ? 'min-h-11 py-3' : 'min-h-10 py-2.5'),
            )}
          />
          {rotating && (
            <span
              aria-hidden
              data-composer-area="input"
              className={cn(
                'pointer-events-none flex min-w-0 items-center self-stretch pr-2 pl-1 text-[13px] leading-normal text-muted-foreground transition-opacity ease-out motion-reduce:transition-none',
                hintShown ? 'opacity-100' : 'opacity-0',
              )}
              style={{ transitionDuration: `${HINT_FADE_MS}ms` }}
            >
              <span className="truncate">{HINTS[hint]}</span>
            </span>
          )}
          <span id={hintsId} className="sr-only">
            {HINTS.join(' ')}
          </span>
        </PromptInputBody>
        <PromptInputTools
          data-composer-area="tools"
          className={cn('px-1.5', expanded ? 'h-9' : hero ? 'h-11' : 'h-10')}
        >
          <PromptInputActionMenu>
            <PromptInputActionMenuTrigger
              aria-label="Mais opções"
              title="Mais opções"
              size="icon-xs"
              disabled={!usable}
              className="aria-expanded:bg-secondary enabled:hover:bg-secondary"
            />
            <PromptInputActionMenuContent
              onCloseAutoFocus={(e) => {
                if (!menuChose.current) return;
                menuChose.current = false;
                e.preventDefault();
                input.current?.focus({ preventScroll: true });
              }}
            >
              <PromptInputActionAddAttachments
                disabled={files.length >= MAX_ATTACHMENTS}
                onSelect={() => (menuChose.current = true)}
              />
              <PromptInputActionMenuItem disabled={!!skill} onSelect={menuItem(() => insertTrigger('skill'))}>
                <Icon name="sparkles" className="size-4" aria-hidden /> Usar uma habilidade
              </PromptInputActionMenuItem>
              <PromptInputActionMenuItem
                disabled={mentions.length >= MAX_MENTIONS}
                onSelect={menuItem(() => openMentionFor(null))}
              >
                <Icon name={APP_NAV_ICONS.matters} className="size-4" aria-hidden /> Citar um item do Orvya
              </PromptInputActionMenuItem>
              {onNewChat && (
                <>
                  <DropdownMenuSeparator />
                  <PromptInputActionMenuItem onSelect={onNewChat}>
                    <Icon name="pen-to-square" className="size-4" aria-hidden /> Nova conversa
                  </PromptInputActionMenuItem>
                </>
              )}
            </PromptInputActionMenuContent>
          </PromptInputActionMenu>
        </PromptInputTools>
        <div
          data-composer-area="submit"
          className={cn('flex items-center gap-1 px-1.5', expanded ? 'h-9' : hero ? 'h-11' : 'h-10')}
        >
          {/* Análise profunda: liga para a próxima mensagem e desliga depois do envio. Fica à direita, logo antes do
              enviar (11/12/2026). Botão próprio (não o Button do app, que tira o ícone dos botões com texto); a dica vai no Tooltip do app,
              não no title nativo do navegador. */}
          <Tooltip
            content={
              deep
                ? 'A próxima resposta vai ser mais cuidadosa. Clique para desligar.'
                : 'Resposta mais cuidadosa, para casos que pedem análise detalhada.'
            }
          >
            <button
              type="button"
              aria-pressed={deep}
              disabled={!usable}
              onClick={() => {
                setDeep((v) => !v);
                input.current?.focus({ preventScroll: true });
              }}
              className={cn(
                'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                deep
                  ? 'captain-chip font-medium'
                  : 'border-transparent bg-transparent text-muted-foreground enabled:hover:bg-secondary enabled:hover:text-foreground',
              )}
            >
              <Icon name="layer-group" className="size-3.5" aria-hidden />
              Análise profunda
            </button>
          </Tooltip>
          {/* Neutro, com o ícone no cinza escuro do texto (o tamanho de ícone do InputGroup o deixaria no cinza claro). */}
          <PromptInputSubmit
            status={busy ? 'streaming' : 'ready'}
            onStop={onStop}
            disabled={!canSend}
            size="icon-xs"
            variant="secondary"
            className="rounded-full text-foreground hover:text-foreground"
          />
        </div>
      </PromptInput>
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
        tone === 'captain' ? 'captain-chip font-medium' : 'border-border bg-muted text-foreground',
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
