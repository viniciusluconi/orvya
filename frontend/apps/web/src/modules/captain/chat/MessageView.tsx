import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Banner, Button, COPY_DONE_MS, Icon, copyText, useToast } from '@orvya/ui';
import type { IconName } from '@orvya/ui/icons';
import { Checkbox } from '@orvya/ui/shadcn/checkbox';
import { cn } from '@orvya/ui/lib/utils';
import {
  Confirmation,
  ConfirmationAccepted,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationTitle,
} from '@/components/ai-elements/confirmation';
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  MessageResponse,
} from '@/components/ai-elements/message';
import { useQuickAdd } from '@/app/quickAdd';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { APP_NAV_ICONS } from '@/layouts/navIcons';
import { usePerms } from '@/lib/auth';
import { date } from '@/lib/format';
import {
  ACTIVITY_COPY,
  mentionHref,
  type ActivityKind,
  type ActivityProposal,
  type ChatApproval,
  type ChatMessage,
  type ChatPart,
  type ChatProposal,
  type ChatSkill,
  type ChatFile,
} from './api';
import { attachmentIcon, formatSize } from './attachments';
import { mentionIcon, skillIcon } from './Composer';
import { markdownToText } from './markdown';
import { CAPTAIN_PLUGINS, CAPTAIN_REHYPE, CARD_ROWS } from './ItemCard';
import { TONE } from './itemBlock';
import { documentContent, documentKey, usePanel, type DocumentLike } from './panel';
import { formatElapsed, timeOf, type Progress } from './progress';
import { messageSources, splitSources, type Source } from './sources';
import { isInternal, toSteps, type Step, type ToolPart } from './steps';

const ACTIVITY_ICON: Record<ActivityKind, IconName> = {
  DEADLINE: 'calendar-check',
  TASK: 'check-square',
  HEARING: 'gavel',
  EVENT: 'calendar-alt',
};

/** Caixa do ícone dos cartões (documento e atividade): 40 px, no cinza claro, como a do Jus IA. */
const CARD_ICON = 'captain-doc-icon';

/** Copia com o aviso de sempre (copyText) e mostra o ✓ por um instante. */
function useCopy(text: string, message: string) {
  const toast = useToast();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), COPY_DONE_MS);
    return () => clearTimeout(timer);
  }, [done]);
  const copy = async () => {
    if (await copyText(text, toast, message)) setDone(true);
  };
  return [done, copy] as const;
}

/** Tipo do arquivo anexado, na linha de baixo do cartão dele ("PDF", "Word", "Imagem"). */
function fileKind(name: string, mime: string): string {
  if (mime.startsWith('image/')) return 'Imagem';
  if (mime === 'application/pdf') return 'PDF';
  if (/\.docx?$/i.test(name)) return 'Word';
  return /\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toUpperCase() ?? 'Arquivo';
}

/**
 * Pergunta, no formato do Jus IA (22/12/2026): os anexos em cartões com o ícone do tipo e, embaixo, o balão cinza à
 * direita, com o canto de cima reto, a habilidade, os itens citados (que abrem a página do item) e o texto.
 */
export function UserMessage({ message, skills }: { message: ChatMessage; skills: ChatSkill[] }) {
  const skill = message.skill ? skills.find((s) => s.id === message.skill) : null;
  const hasChips = !!message.skill || message.mentions.length > 0;
  const files = message.parts.filter(
    (p): p is Extract<ChatPart, { type: 'attachment' }> => p.type === 'attachment',
  );
  return (
    <Message from="user" data-role="user" className="max-w-full">
      {files.length > 0 && (
        <ul aria-label="Arquivos anexados" className="captain-files">
          {files.map((f, n) => (
            <li key={`${f.name}-${n}`} className="captain-file" title={`${f.name} · ${formatSize(f.size)}`}>
              {f.preview ? (
                <img src={f.preview} alt="" className="size-8 shrink-0 rounded-sm object-cover" />
              ) : /\.(pdf|docx?)$/i.test(f.name) ? (
                <FileTypeIcon fileName={f.name} size="lg" />
              ) : (
                <Icon name={attachmentIcon(f.mime)} size="lg" className="shrink-0 text-muted-foreground" aria-hidden />
              )}
              <span className="min-w-0">
                <span className="block truncate text-sm text-foreground">{f.name}</span>
                <span className="block text-xs text-muted-foreground">{fileKind(f.name, f.mime)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {(hasChips || message.content) && (
        <MessageContent
          data-slot="user-bubble"
          title={timeOf(message.createdAt) || undefined}
          className="max-w-[min(85%,42rem)] group-[.is-user]:p-4"
        >
          {hasChips && (
            <div className="flex flex-wrap gap-1.5">
              {message.skill && (
                <span className="captain-chip inline-flex items-center gap-1.5 rounded-control-sm border px-2 py-0.5 text-xs font-medium">
                  <Icon name={skillIcon(message.skill)} size="xs" aria-hidden />/
                  {skill?.label ?? message.skill}
                </span>
              )}
              {message.mentions.map((m) => (
                <Link
                  key={`${m.type}:${m.id}`}
                  to={mentionHref(m)}
                  className="inline-flex max-w-64 items-center gap-1.5 rounded-control-sm border border-border bg-card px-2 py-0.5 text-xs text-foreground no-underline hover:bg-action-hover"
                >
                  <Icon name={mentionIcon(m.type)} size="xs" aria-hidden />
                  <span className="truncate">{m.label}</span>
                </Link>
              ))}
            </div>
          )}
          {message.content && (
            <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.content}</div>
          )}
        </MessageContent>
      )}
    </Message>
  );
}

type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'tools'; tools: ToolPart[] }
  | { kind: 'approvals'; group: string | null; items: ApprovalItem[] };

/** Uma alteração pedida pelo Assistente: a ferramenta (que dá o ícone) e o cartão dela. */
type ApprovalItem = { name: string; approval: ChatApproval };

/**
 * Texto, consultas e alterações na ordem em que chegaram; consultas seguidas viram um só bloco de etapas, e as
 * alterações pedidas juntas (`group`), um só bloco de confirmação. Sem grupo (a resposta ainda chegando, ou gravada
 * antes de 25/12/2026), juntam-se as que vieram em seguida.
 */
function segments(parts: ChatPart[]): Segment[] {
  const out: Segment[] = [];
  for (const part of parts) {
    if (part.type === 'text') {
      if (part.text.trim()) out.push({ kind: 'text', text: part.text });
      continue;
    }
    if (part.type !== 'tool') continue;
    if (part.approval) {
      const group = part.approval.group ?? null;
      const item = { name: part.name, approval: part.approval };
      const same = group
        ? out.find((s) => s.kind === 'approvals' && s.group === group)
        : out.at(-1);
      if (same?.kind === 'approvals' && same.group === group) same.items.push(item);
      else out.push({ kind: 'approvals', group, items: [item] });
      continue;
    }
    const last = out.at(-1);
    if (last?.kind === 'tools') last.tools.push(part);
    else out.push({ kind: 'tools', tools: [part] });
  }
  return out;
}

/** Uma etapa da resposta: o ícone, o que foi feito e, em cinza, o contador ou o que a consulta encontrou. */
function StepRow({ icon, active, note, title, children }: {
  icon: IconName;
  active?: boolean;
  note?: ReactNode;
  title?: string;
  children: ReactNode;
}) {
  return (
    <li className="captain-act" data-state={active ? 'active' : 'done'} aria-current={active ? 'step' : undefined} title={title}>
      <Icon name={icon} className={cn('size-4! shrink-0', icon === 'spinner-third' && 'animate-spin')} aria-hidden />
      <span className="min-w-0 truncate">
        {children}
        {note && <span className="captain-act-note"> · {note}</span>}
      </span>
    </li>
  );
}

/** Tempo desde que esta linha apareceu, a partir de 3 s ("7 s"). */
function useElapsed(): string | null {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return seconds >= 3 ? formatElapsed(seconds * 1000) : null;
}

/** Etapa em curso: a roda girando, o que está sendo feito e o tempo. */
function RunningStep({ label }: { label: string }) {
  const elapsed = useElapsed();
  return (
    <StepRow icon="spinner-third" active note={elapsed}>
      {label}
    </StepRow>
  );
}

const STEP_ICON: Record<Exclude<Step['state'], 'running'>, IconName> = {
  done: 'check-circle',
  unanswered: 'times-circle',
};

/**
 * Etapas da análise, uma embaixo da outra e sempre à vista, como no Jus IA (22/12/2026; antes, recolhidas em "N consultas
 * ao Orvya"): "Ativou habilidade: Redigir minuta", "Leu processos · 3 leituras", "Pesquisou em fontes oficiais".
 */
function Steps({ steps, skill, status }: { steps: Step[]; skill?: string | null; status?: string | null }) {
  if (!steps.length && !skill && !status) return null;
  return (
    <ol className="captain-acts" aria-label="Etapas da resposta">
      {skill && (
        <StepRow icon="check-circle">
          Ativou habilidade: <strong>{skill}</strong>
        </StepRow>
      )}
      {steps.map((step, n) =>
        step.state === 'running' ? (
          <RunningStep key={n} label={step.label} />
        ) : (
          <StepRow
            key={n}
            icon={STEP_ICON[step.state]}
            note={step.state === 'unanswered' ? 'sem resposta' : step.note}
            title={step.details.length ? step.details.join('\n') : undefined}
          >
            {step.label}
          </StepRow>
        ),
      )}
      {status && <RunningStep key={`status-${steps.length}`} label={status} />}
    </ol>
  );
}

/** Antes da primeira etapa: três pontos e "Pensando…". */
function Thinking() {
  return (
    <p className="captain-thinking">
      <span aria-hidden className="captain-dots">
        <i />
        <i />
        <i />
      </span>
      Pensando…
    </p>
  );
}

/** O texto parou de chegar no meio da resposta (o Assistente prepara a próxima consulta ou o documento): mostra que segue. */
function StillWorking() {
  const elapsed = useElapsed();
  if (!elapsed) return null;
  return (
    <ol className="captain-acts" aria-label="Etapas da resposta">
      <StepRow icon="spinner-third" active note={elapsed}>
        Trabalhando na resposta
      </StepRow>
    </ol>
  );
}

/** Ícone do cartão de confirmação pelo que a alteração mexe. */
function approvalIcon(name: string): IconName {
  if (name.startsWith('excluir_')) return 'trash-alt';
  if (name.endsWith('_documento')) return mentionIcon('document');
  if (name.endsWith('_envelope')) return APP_NAV_ICONS.signatures;
  if (/cobranca|_nota_fiscal$/.test(name)) return APP_NAV_ICONS.charges;
  if (name.endsWith('_processo')) return mentionIcon('matter');
  if (name.endsWith('_contato')) return name.startsWith('criar_') ? 'user-plus' : mentionIcon('contact');
  return 'calendar-check';
}

/** Como terminou uma alteração, no rodapé do cartão. */
const APPROVAL_END: Record<Exclude<ChatApproval['state'], 'requested' | 'done' | 'failed'>, string> = {
  denied: 'Você recusou. Nada foi gravado.',
  skipped: 'Ficou sem confirmação. Nada foi gravado.',
  expired: 'A confirmação expirou. Nada foi gravado.',
};

/**
 * Copiar e refazer, abaixo das respostas: ícones de 16 px em botões de 24 px, como no Jus IA (22/12/2026), sem fundo em
 * repouso nem no hover (`no-fill` tira o cinza dos botões só de ícone); o hover só escurece o ícone.
 */
const MESSAGE_ACTION =
  'no-fill size-6! text-muted-foreground hover:bg-transparent! hover:text-foreground aria-expanded:bg-transparent!';

type ChangePiece = { text: string; changed: boolean };

/** Destaque do que mudou no valor novo: o azul dos destaques dos cartões de item. */
const CHANGED = TONE.primary;

/**
 * O valor novo em trechos, com o que mudou em relação ao antigo marcado: comparação palavra a palavra (maior
 * subsequência comum). O espaço entre duas palavras alteradas entra no destaque; sem valor antigo, tudo é novo.
 */
function changePieces(before: string, after: string): ChangePiece[] {
  const split = (value: string) => value.split(/(\s+)/).filter(Boolean);
  const old = split(before);
  const now = split(after);
  if (!old.length || old.length * now.length > 200_000) return [{ text: after, changed: true }];
  const lcs = Array.from({ length: old.length + 1 }, () => new Uint16Array(now.length + 1));
  for (let i = old.length - 1; i >= 0; i--)
    for (let j = now.length - 1; j >= 0; j--)
      lcs[i][j] = old[i] === now[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const changed: boolean[] = [];
  for (let i = 0, j = 0; j < now.length;) {
    if (i < old.length && old[i] === now[j]) {
      changed.push(false);
      i++;
      j++;
    } else if (i < old.length && lcs[i + 1][j] >= lcs[i][j + 1]) i++;
    else {
      changed.push(true);
      j++;
    }
  }
  const pieces: ChangePiece[] = [];
  now.forEach((text, k) => {
    const space = /^\s+$/.test(text);
    const mark = space ? !text.includes('\n') && !!changed[k - 1] && !!changed[k + 1] : changed[k];
    const last = pieces[pieces.length - 1];
    if (last && last.changed === mark) last.text += text;
    else pieces.push({ text, changed: mark });
  });
  return pieces;
}

/** Os trechos divididos nas linhas do texto. */
function pieceLines(pieces: ChangePiece[]): ChangePiece[][] {
  const lines: ChangePiece[][] = [[]];
  for (const piece of pieces)
    piece.text.split('\n').forEach((part, n) => {
      if (n > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ text: part, changed: piece.changed });
    });
  return lines;
}

/** Valor longo em três linhas, com "Ver tudo": a pessoa lê o que vai ser gravado ou enviado antes de autorizar. */
function LongValue({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (text.length <= 120 && text.split('\n').length <= 3)
    return <span className="whitespace-pre-line">{text}</span>;
  return (
    <>
      <span className={cn('whitespace-pre-line', !open && 'line-clamp-3')}>{text}</span>
      <button
        type="button"
        aria-expanded={open}
        className="cursor-pointer border-0 bg-transparent p-0 text-xs text-primary hover:underline"
        onClick={() => setOpen(!open)}
      >
        {open ? 'Ver menos' : 'Ver tudo'}
      </button>
    </>
  );
}

/**
 * Valor de uma linha do cartão de alteração, sem o "antes → depois" (10/12/2026): só o valor novo, com o que mudou em
 * negrito e azul. Em textos de mais de três linhas (observações), só as linhas alteradas, com "…" no lugar das outras.
 * Sem valor antigo (criar, excluir), o valor como veio ({@link LongValue}); apagado, "Em branco".
 */
function ChangeValue({ before, after }: { before: string | null; after: string | null }) {
  const empty = (value: string | null) => !value || value === '—';
  if (before === null) return <LongValue text={after ?? '—'} />;
  if (empty(after)) return <span className={CHANGED}>Em branco</span>;
  const lines = pieceLines(changePieces(empty(before) ? '' : before, after!));
  const touched = lines.map((line) => line.some((piece) => piece.changed));
  const shown = lines.length > 3 && touched.some(Boolean) ? touched : lines.map(() => true);
  return (
    <>
      {lines.map((line, n) =>
        shown[n] ? (
          <span key={n} className="block min-h-[1lh]">
            {line.map((piece, k) =>
              piece.changed ? (
                <strong key={k} className={CHANGED}>
                  {piece.text}
                </strong>
              ) : (
                <Fragment key={k}>{piece.text}</Fragment>
              ),
            )}
          </span>
        ) : shown[n - 1] || n === 0 ? (
          <span key={n} aria-hidden className="block text-muted-foreground">
            …
          </span>
        ) : null,
      )}
    </>
  );
}

/** Linhas do que muda numa alteração: cada campo com o valor novo. */
function ChangeRows({ changes }: { changes: ChatApproval['changes'] }) {
  if (!changes.length) return null;
  return (
    <dl className={CARD_ROWS}>
      {changes.map((c, n) => (
        <div key={n} className="contents">
          <dt className="text-muted-foreground">{c.label}</dt>
          <dd className="m-0 min-w-0 [overflow-wrap:anywhere] text-foreground">
            <ChangeValue before={c.before} after={c.after} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Aviso de uma alteração ("Vai para a lixeira…"), em vermelho nas exclusões. */
function ApprovalWarning({ danger, children }: { danger?: boolean; children: ReactNode }) {
  return (
    <p className={cn('m-0 flex items-start gap-1.5 text-xs', danger ? 'text-danger' : 'text-muted-foreground')}>
      <Icon name="exclamation-triangle" aria-hidden className="mt-0.5 size-3! shrink-0" />
      {children}
    </p>
  );
}

type EndState = Exclude<ChatApproval['state'], 'requested'>;

/** Como terminou cada alteração do bloco: o ícone, a cor e o nome para quem usa leitor de tela. */
const ROW_ICON: Record<EndState, IconName> = {
  done: 'check-circle',
  failed: 'exclamation-circle',
  denied: 'times-circle',
  skipped: 'times-circle',
  expired: 'times-circle',
};
const ROW_TONE: Record<EndState, string> = {
  done: 'text-success',
  failed: 'text-danger',
  denied: 'text-muted-foreground',
  skipped: 'text-muted-foreground',
  expired: 'text-muted-foreground',
};
const ROW_LABEL: Record<EndState, string> = {
  done: 'Feita',
  failed: 'Não deu certo',
  denied: 'Recusada',
  skipped: 'Não foi feita',
  expired: 'Expirou',
};

const changesCount = (n: number) => (n === 1 ? '1 alteração' : `${n} alterações`);

/** Uma alteração do bloco: marcada para fazer, o item, o que muda numa linha e, aberta, o cartão inteiro. */
function BatchRow({
  item: { name, approval: a },
  showTitle,
  checked,
  disabled,
  saving,
  onToggle,
}: {
  item: ApprovalItem;
  /** No bloco com alterações de tipos diferentes, cada linha diz qual é a dela. */
  showTitle: boolean;
  checked: boolean;
  disabled: boolean;
  saving: boolean;
  onToggle: () => void;
}) {
  const [open, setOpen] = useState(false);
  const label = a.item || a.title;
  const end = a.state === 'requested' ? null : a.state;
  const note = a.state === 'failed' ? a.error : a.result?.notice;
  const brief = a.changes.map((c) => `${c.label}: ${c.after || 'Em branco'}`).join(' · ');
  return (
    <li className="flex items-start gap-2 border-t border-border py-2 first:border-t-0">
      {end ? (
        <Icon name={ROW_ICON[end]} role="img" aria-label={ROW_LABEL[end]} className={cn('mt-0.5 size-4! shrink-0', ROW_TONE[end])} />
      ) : saving && checked ? (
        <Icon name="spinner-third" aria-hidden className="mt-0.5 size-4! shrink-0 animate-spin text-muted-foreground" />
      ) : (
        <Checkbox aria-label={`Fazer: ${a.title}, ${label}`} checked={checked} disabled={disabled} onCheckedChange={onToggle} />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <button
          type="button"
          aria-expanded={open}
          className="flex w-full min-w-0 cursor-pointer items-start gap-1.5 border-0 bg-transparent p-0 text-left"
          onClick={() => setOpen(!open)}
        >
          <span className="min-w-0 flex-1">
            <span className={cn('block truncate font-medium', checked || end ? 'text-foreground' : 'text-muted-foreground')}>
              {showTitle && (
                <>
                  <Icon
                    name={approvalIcon(name)}
                    aria-hidden
                    className={cn('mr-1 inline size-3.5! align-[-2px]', a.danger ? 'text-danger' : 'text-(--captain-accent)')}
                  />
                  <span className="font-normal text-muted-foreground">{a.title} · </span>
                </>
              )}
              {label}
            </span>
            {!open && brief && <span className="block truncate text-xs text-muted-foreground">{brief}</span>}
          </span>
          {a.warning && !end && (
            <Icon
              name="exclamation-triangle"
              role="img"
              aria-label="Tem aviso"
              className={cn('mt-1 size-3! shrink-0', a.danger ? 'text-danger' : 'text-muted-foreground')}
            />
          )}
          <Icon
            name="angle-down"
            aria-hidden
            className={cn('mt-1 size-3! shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
          />
        </button>
        {open && <ChangeRows changes={a.changes} />}
        {open && a.warning && !end && <ApprovalWarning danger={a.danger}>{a.warning}</ApprovalWarning>}
        {note && <p className="m-0 text-xs text-danger">{note}</p>}
        {open && a.state === 'done' && a.result?.href && (
          <Link to={a.result.href} className="self-start text-xs text-primary no-underline hover:underline">
            Abrir
          </Link>
        )}
      </div>
    </li>
  );
}

/**
 * Várias alterações pedidas juntas, num bloco só (25/12/2026; antes, um cartão para responder por item): a pessoa confere
 * a lista, desmarca o que não quer e autoriza tudo de uma vez. Enquanto grava, cada linha mostra como terminou.
 */
function ApprovalBatch({
  items,
  saving,
  disabled,
  onDecide,
}: {
  items: ApprovalItem[];
  saving: boolean;
  disabled: boolean;
  onDecide: (choices: Record<string, boolean>) => void;
}) {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const total = items.length;
  const pending = items.filter(({ approval: a }) => a.state === 'requested');
  const chosen = pending.filter(({ approval: a }) => !off.has(a.callId ?? ''));
  const count = (state: ChatApproval['state']) => items.filter(({ approval: a }) => a.state === state).length;
  const done = count('done');
  const failed = count('failed');
  const untouched = total - pending.length - done - failed;
  const danger = items.some(({ approval: a }) => a.danger);
  const allDanger = items.every(({ approval: a }) => a.danger);
  const first = items[0].approval.title;
  const sameTitle = items.every(({ approval: a }) => a.title === first);
  const warnings = [...new Set(pending.flatMap(({ approval: a }) => (a.warning ? [a.warning] : [])))];
  const answer = (approve: boolean) =>
    onDecide(
      Object.fromEntries(
        pending.flatMap(({ approval: a }) =>
          a.callId ? [[a.callId, approve && !off.has(a.callId)] as const] : [],
        ),
      ),
    );
  const toggle = (id: string) =>
    setOff((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const verb = allDanger ? 'Excluir' : 'Autorizar';
  return (
    <div
      role="group"
      aria-label={`${changesCount(total)}: ${sameTitle ? first : 'vários tipos'}`}
      className={cn(
        'flex flex-col gap-2 rounded-2xl border border-border bg-background p-4 text-[13px]',
        pending.length > 0 && danger && 'border-[color-mix(in_srgb,var(--identity-danger)_40%,transparent)]',
      )}
    >
      <p className="m-0 flex min-w-0 items-center gap-1.5">
        <Icon
          name={sameTitle ? approvalIcon(items[0].name) : 'check-square'}
          aria-hidden
          className={cn('size-3.5! shrink-0', danger ? 'text-danger' : 'text-(--captain-accent)')}
        />
        <span className="min-w-0 truncate">
          {sameTitle && <span className="text-muted-foreground">{first} · </span>}
          <span className="font-medium text-foreground">{sameTitle ? `${total} itens` : changesCount(total)}</span>
        </span>
      </p>
      <ul className="m-0 max-h-80 list-none overflow-y-auto overscroll-contain p-0 pr-1">
        {items.map((item, n) => {
          const id = item.approval.callId ?? '';
          return (
            <BatchRow
              key={id || n}
              item={item}
              showTitle={!sameTitle}
              checked={!off.has(id)}
              disabled={disabled}
              saving={saving}
              onToggle={() => toggle(id)}
            />
          );
        })}
      </ul>
      {warnings.length > 0 &&
        (warnings.length <= 3 ? (
          warnings.map((w) => (
            <ApprovalWarning key={w} danger={danger}>
              {w}
            </ApprovalWarning>
          ))
        ) : (
          <ApprovalWarning danger={danger}>Há avisos em vários itens: abra os marcados para ler.</ApprovalWarning>
        ))}
      {pending.length === 0 ? (
        <p
          role="status"
          className={cn('m-0 text-xs font-medium', failed ? 'text-danger' : done ? 'text-success' : 'text-muted-foreground')}
        >
          {done === 0 && failed === 0
            ? 'Nada foi gravado.'
            : [
                done === total ? 'Tudo feito' : `${done} de ${total} feitas`,
                failed > 0 && `${failed} com erro`,
                untouched > 0 && `${untouched} sem gravar`,
              ]
                .filter(Boolean)
                .join(' · ')}
        </p>
      ) : saving ? (
        <p role="status" className="m-0 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Icon name="spinner-third" aria-hidden className="size-3! animate-spin" />
          Gravando… {total - pending.length} de {total}
        </p>
      ) : (
        <div className="mt-0.5 flex flex-wrap items-center gap-2">
          <ConfirmationAction
            size="xs"
            variant={danger ? 'destructive' : 'default'}
            disabled={disabled || chosen.length === 0}
            onClick={() => answer(true)}
          >
            {chosen.length === pending.length ? `${verb} tudo (${total})` : `${verb} ${chosen.length} de ${total}`}
          </ConfirmationAction>
          <ConfirmationAction size="xs" variant="secondary" disabled={disabled} onClick={() => answer(false)}>
            Não fazer nenhuma
          </ConfirmationAction>
        </div>
      )}
    </div>
  );
}

/**
 * Alteração que o Assistente quer fazer (Confirmation do AI Elements): cada campo com o valor novo e o que mudou em
 * destaque (ChangeValue), o aviso e os botões. Nada é gravado sem o "Pode fazer"; depois da decisão, o cartão mostra
 * como terminou, com o link do item.
 */
function ApprovalCard({
  name,
  approval: a,
  choice,
  sending,
  disabled,
  onChoose,
}: {
  name: string;
  approval: ChatApproval;
  /** Escolha já feita nesta tela, enquanto faltam outras alterações da mesma resposta. */
  choice: boolean | undefined;
  sending: boolean;
  disabled: boolean;
  onChoose: (approved: boolean) => void;
}) {
  const id = a.callId ?? `${name}:${a.title}`;
  const state =
    a.state === 'requested'
      ? 'approval-requested'
      : a.state === 'done'
        ? 'output-available'
        : a.state === 'denied'
          ? 'output-denied'
          : 'approval-responded';
  const waiting = a.state === 'requested' && choice !== undefined;
  return (
    <Confirmation
      approval={
        a.state === 'requested' ? { id } : { id, approved: a.state === 'done' || a.state === 'failed' }
      }
      state={state}
      role="group"
      aria-label={`${a.title}${a.item ? `: ${a.item}` : ''}`}
      // Borda cinza no lugar do azul do alerta, cabeçalho numa linha, só o valor novo de cada campo e botões pequenos à
      // esquerda; fundo branco e cantos de 16 px, como os outros cartões da resposta (22/12/2026).
      className={cn(
        'gap-2 rounded-2xl bg-background p-4 text-[13px] [--alert-border:var(--border)]',
        a.state === 'requested' &&
          a.danger &&
          '[--alert-border:color-mix(in_srgb,var(--identity-danger)_40%,transparent)]',
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Icon
          name={approvalIcon(name)}
          aria-hidden
          className={cn('size-3.5! shrink-0', a.danger ? 'text-danger' : 'text-(--captain-accent)')}
        />
        <ConfirmationTitle className="block min-w-0 flex-1 truncate text-left text-[13px]">
          <span className="text-muted-foreground">{a.title}</span>
          {a.item && (
            <span className="font-medium text-foreground" title={a.item}>
              {' · '}
              {a.item}
            </span>
          )}
        </ConfirmationTitle>
      </div>
      <ChangeRows changes={a.changes} />
      {a.warning && a.state === 'requested' && <ApprovalWarning danger={a.danger}>{a.warning}</ApprovalWarning>}
      {waiting && !sending && (
        <p className="m-0 text-xs text-muted-foreground">
          {choice ? 'Vai ser feita' : 'Não vai ser feita'} · responda as outras para seguir.{' '}
          <button
            type="button"
            className="cursor-pointer border-0 bg-transparent p-0 text-xs text-primary hover:underline"
            onClick={() => onChoose(!choice)}
          >
            Mudar
          </button>
        </p>
      )}
      {!waiting && (
        <ConfirmationActions className="mt-0.5 justify-start self-start">
          <ConfirmationAction
            size="xs"
            variant={a.danger ? 'destructive' : 'default'}
            disabled={disabled}
            onClick={() => onChoose(true)}
          >
            {a.danger ? 'Pode excluir' : 'Pode fazer'}
          </ConfirmationAction>
          <ConfirmationAction
            size="xs"
            variant="secondary"
            disabled={disabled}
            onClick={() => onChoose(false)}
          >
            Não fazer
          </ConfirmationAction>
        </ConfirmationActions>
      )}
      {waiting && sending && (
        <p className="m-0 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Icon name="spinner-third" aria-hidden className="size-3! animate-spin" />
          {choice ? 'Gravando…' : 'Avisando o Assistente…'}
        </p>
      )}
      <ConfirmationAccepted>
        {a.state === 'done' && a.result?.notice && (
          <p className="m-0 flex items-start gap-1.5 text-xs text-danger">
            <Icon name="exclamation-triangle" aria-hidden className="mt-0.5 size-3! shrink-0" />
            {a.result.notice}
          </p>
        )}
        {a.state === 'done' ? (
          <p className="m-0 flex flex-wrap items-center gap-1.5 text-xs font-medium text-success">
            <Icon name="check-circle" aria-hidden className="size-3.5!" /> Feito
            {a.result?.href && (
              <Link to={a.result.href} className="font-normal text-primary no-underline hover:underline">
                {a.result.label ? `Abrir ${a.result.label}` : 'Abrir'}
              </Link>
            )}
          </p>
        ) : (
          <p className="m-0 flex items-start gap-1.5 text-xs text-danger">
            <Icon name="exclamation-circle" aria-hidden className="mt-0.5 size-3.5! shrink-0" />
            Não deu certo{a.error ? `: ${a.error}` : '.'}
          </p>
        )}
      </ConfirmationAccepted>
      {(a.state === 'denied' || a.state === 'skipped' || a.state === 'expired') && (
        <p className="m-0 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Icon name="times-circle" aria-hidden className="size-3.5!" /> {APPROVAL_END[a.state]}
        </p>
      )}
    </Confirmation>
  );
}

/** Continuações sugeridas ao fim da última resposta, pelo que ela trouxe; clicar envia a pergunta. */
function followUps(message: ChatMessage, sources: Source[]): string[] {
  const has = (type: string) => message.proposals.some((p) => p.type === type);
  const used = (pattern: RegExp) => message.parts.some((p) => p.type === 'tool' && pattern.test(p.name));
  // Carnê e documento assinado não são peça: sem sugestões sobre o conteúdo.
  if (message.proposals.some((p) => p.type === 'FILE' && p.source)) return [];
  if (has('DOCUMENT') || has('FILE'))
    return [
      'Apresente os principais pontos do documento',
      'Recomende os próximos passos práticos',
      'Verifique os possíveis riscos e prazos',
    ];
  // Fonte de tribunal: a resposta trata de precedentes; com a lei ou outro site oficial, a continuação é a prática.
  if (sources.some((s) => s.host.endsWith('.jus.br')))
    return [
      'Resuma os entendimentos mais favoráveis',
      'Aponte os entendimentos contrários',
      'Redija um parágrafo com essas citações',
    ];
  if (sources.length)
    return [
      'Explique como isso se aplica na prática',
      'Recomende os próximos passos práticos',
      'Verifique os possíveis riscos e prazos',
    ];
  if (used(/processo|andamento|arquivo|documento|publicac/))
    return [
      'Apresente os principais pontos em tópicos',
      'Recomende os próximos passos práticos',
      'Verifique os possíveis riscos e prazos',
    ];
  return [];
}

/**
 * Resposta do Assistente no formato do Jus IA (22/12/2026): as etapas da análise uma embaixo da outra, a "Resposta" em
 * Markdown pelo Streamdown (MessageResponse), os documentos prontos (que abrem no painel ao lado), os cartões do que ele
 * propõe criar e das alterações pedidas (só gravadas com o OK), as fontes, copiar e refazer e, na última, as sugestões de
 * continuação.
 */
export function AssistantMessage({
  message,
  last,
  progress,
  skill,
  onRegenerate,
  onDecide,
  onAsk,
}: {
  message: ChatMessage;
  last: boolean;
  /** Etapas da resposta em curso (só enquanto ela chega). */
  progress?: Progress | null;
  /** Habilidade pedida na pergunta: a primeira etapa. */
  skill?: string | null;
  onRegenerate?: () => void;
  /** Resposta aos cartões de confirmação; ausente enquanto outra resposta está em curso. */
  onDecide?: (decisions: { callId: string; approved: boolean }[]) => void;
  /** Envia uma das sugestões de continuação; ausente quando não dá para perguntar agora. */
  onAsk?: (text: string) => void;
}) {
  const panel = usePanel();
  const live = message.status === 'STREAMING';
  const parts = segments(message.parts);
  const approvals = message.parts.flatMap((p) => (p.type === 'tool' && p.approval ? [p.approval] : []));
  const requested = approvals.filter((a) => a.state === 'requested' && a.callId);
  // Escolhas desta tela; com mais de uma alteração na resposta, seguem juntas quando todas tiverem resposta.
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [sent, setSent] = useState(false);
  // Terminada a resposta (gravou, pediu outra confirmação ou a decisão não foi aceita), as escolhas recomeçam.
  useEffect(() => {
    if (live) return;
    setChoices({});
    setSent(false);
  }, [live, requested.length]);
  const choose = (answers: Record<string, boolean>) => {
    const next = { ...choices, ...answers };
    setChoices(next);
    if (!onDecide || !requested.every((a) => next[a.callId!] !== undefined)) return;
    setSent(true);
    onDecide(requested.map((a) => ({ callId: a.callId!, approved: next[a.callId!] })));
  };
  // Resposta que já gravou alguma coisa não é refeita: refazer repetiria a alteração.
  const regenerate = approvals.some((a) => a.state === 'done') ? undefined : onRegenerate;
  // O que o Assistente faz agora: pensa (nada chegou), consulta (a própria etapa mostra) ou analisa o que encontrou.
  const lastPart = message.parts.at(-1);
  const thinking = live && message.parts.every((p) => p.type === 'tool' && isInternal(p));
  const analysing =
    live && !thinking && lastPart?.type === 'tool' && (lastPart.summary !== null || !!lastPart.approval || isInternal(lastPart))
      ? lastPart.approval
        ? (progress?.steps.at(-1)?.label ?? 'Retomando a resposta')
        : 'Analisando os resultados'
      : null;
  const firstTools = parts[0]?.kind === 'tools' ? 0 : -1;
  // "Resposta" só no texto que fecha a mensagem: antes de uma consulta, o texto é um comentário do meio do caminho.
  const answer = parts.at(-1)?.kind === 'text' ? parts.length - 1 : -1;
  const sources = messageSources(message);
  const time = timeOf(message.createdAt);
  const text =
    message.content ||
    message.parts
      .filter((p) => p.type === 'text')
      .map((p) => (p as { text: string }).text)
      .join('\n\n');
  const [copied, copy] = useCopy(markdownToText(text), 'Resposta copiada.');
  const actions = !live && message.status !== 'FAILED' && (!!text || (last && !!regenerate));
  const suggestions =
    last && onAsk && message.status === 'OK' && !requested.length ? followUps(message, sources) : [];
  return (
    <Message
      from="assistant"
      data-role="assistant"
      aria-label={`Resposta do Assistente${time ? `, ${time}` : ''}`}
      role="group"
      aria-busy={live || undefined}
      className="max-w-full gap-3"
    >
      <MessageContent className="captain-response w-full gap-3 overflow-visible">
        {skill && firstTools < 0 && <Steps steps={[]} skill={skill} />}
        {parts.map((segment, n) =>
          segment.kind === 'text' ? (
            <Fragment key={n}>
              {n === answer && (
                <p className="captain-label" title={time || undefined}>
                  Resposta
                </p>
              )}
              <MessageResponse
                mode={live ? 'streaming' : 'static'}
                isAnimating={live && n === parts.length - 1}
                caret="block"
                plugins={CAPTAIN_PLUGINS}
                rehypePlugins={CAPTAIN_REHYPE}
              >
                {splitSources(segment.text).text}
              </MessageResponse>
            </Fragment>
          ) : segment.kind === 'approvals' && segment.items.length > 1 ? (
            <ApprovalBatch
              key={n}
              items={segment.items}
              saving={live && (sent || segment.items.some((i) => i.approval.state !== 'requested'))}
              disabled={live || !onDecide}
              onDecide={choose}
            />
          ) : segment.kind === 'approvals' ? (
            segment.items.map(({ name, approval }) => (
              <ApprovalCard
                key={n}
                name={name}
                approval={approval}
                choice={approval.callId ? choices[approval.callId] : undefined}
                sending={sent && live}
                disabled={live || !onDecide || !approval.callId}
                onChoose={(approved) => approval.callId && choose({ [approval.callId]: approved })}
              />
            ))
          ) : (
            <Steps
              key={n}
              steps={toSteps(segment.tools, live)}
              skill={n === firstTools ? skill : null}
              status={n === parts.length - 1 ? analysing : null}
            />
          ),
        )}
        {analysing && parts.at(-1)?.kind !== 'tools' && <Steps steps={[]} status={analysing} />}
        {thinking && <Thinking />}
        {live && lastPart?.type === 'text' && <StillWorking key={text.length} />}
        {message.proposals.length > 0 && (
          <div className="flex flex-col gap-3">
            {message.proposals.map((p, n) => (
              <ProposalCard key={n} proposal={p} createdAt={message.createdAt} />
            ))}
          </div>
        )}
        {message.status === 'STOPPED' && (
          <p className="m-0 text-xs text-muted-foreground">Resposta interrompida.</p>
        )}
        {message.status === 'FAILED' && (
          <Banner
            tone="danger"
            title={message.error ?? 'O Assistente não conseguiu responder agora.'}
            action={
              last && regenerate ? (
                <Button size="sm" variant="outline" onClick={regenerate}>
                  Tentar de novo
                </Button>
              ) : undefined
            }
          />
        )}
      </MessageContent>
      {!live && sources.length > 0 && (
        <button
          type="button"
          className="captain-panel-button self-start"
          onClick={() => panel.open({ kind: 'sources', key: `sources:${message.id}`, sources })}
        >
          Ver fontes
        </button>
      )}
      {actions && (
        <MessageActions
          className={cn(
            '-ml-1 gap-1 transition-opacity',
            // Nas respostas anteriores, as ações aparecem ao passar o mouse ou com o foco (no toque, sempre).
            !last &&
              'opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100',
          )}
        >
          {text && (
            <MessageAction
              tooltip="Copiar resposta"
              size="icon-xs"
              className={MESSAGE_ACTION}
              onClick={() => void copy()}
            >
              <Icon name={copied ? 'copy-check' : 'copy'} className="size-4!" aria-hidden />
            </MessageAction>
          )}
          {last && regenerate && (
            <MessageAction
              tooltip="Refazer a resposta"
              size="icon-xs"
              className={MESSAGE_ACTION}
              onClick={regenerate}
            >
              <Icon name="sync-alt" className="size-4!" aria-hidden />
            </MessageAction>
          )}
        </MessageActions>
      )}
      {suggestions.length > 0 && (
        <section className="captain-next" aria-label="Sugestões">
          <p className="captain-label">Sugestões</p>
          <p className="m-0 text-sm">Quer continuar com alguma dessas sugestões?</p>
          {suggestions.map((label) => (
            <button key={label} type="button" className="captain-next-item" onClick={() => onAsk?.(label)}>
              <span className="min-w-0 flex-1">{label}</span>
              <span aria-hidden className="captain-next-arrow">
                <Icon name="arrow-up" className="size-4" />
              </span>
            </button>
          ))}
        </section>
      )}
    </Message>
  );
}

function ProposalCard({ proposal, createdAt }: { proposal: ChatProposal; createdAt: string | null }) {
  return proposal.type === 'FILE' || proposal.type === 'DOCUMENT' ? (
    <ReadyDocument proposal={proposal} createdAt={createdAt} />
  ) : (
    <ActivityCard proposal={proposal} />
  );
}

const FILE_LABEL: Record<ChatFile['format'], string> = { PDF: 'PDF', DOCX: 'Word' };

/**
 * Documento pronto, como no Jus IA (22/12/2026): o ícone do tipo, o título, quando foi gerado e "Abrir", que mostra o
 * documento no painel ao lado do chat. Lá ficam baixar, copiar e salvar nos documentos do Orvya. Com o documento aberto,
 * o "Abrir" some do cartão.
 */
function ReadyDocument({ proposal: p, createdAt }: { proposal: DocumentLike; createdAt: string | null }) {
  const panel = usePanel();
  const key = documentKey(p);
  const open = panel.openKey === key;
  const saved =
    p.type === 'FILE' ? p.files.some((f) => f.documentId ?? panel.saved[f.id]) : !!panel.saved[key];
  const kind =
    p.type === 'DOCUMENT'
      ? 'Minuta'
      : p.source?.kind === 'CHARGES'
        ? 'Boletos da cobrança'
        : p.source?.kind === 'SIGNATURES'
          ? 'Assinatura digital'
          : null;
  const formats = p.type === 'FILE' ? p.files.map((f) => FILE_LABEL[f.format]).join(' e ') : null;
  const review = p.type === 'DOCUMENT' || !(p.source?.kind === 'CHARGES' || p.source?.kind === 'SIGNATURES');
  const main = p.type === 'FILE' ? (p.files.find((f) => f.format === 'PDF') ?? p.files[0]) : null;
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className="captain-doc-card"
        aria-label={`Abrir documento ${p.title}`}
        aria-pressed={open}
        onClick={() => panel.open(documentContent(p))}
      >
        <span className={CARD_ICON} aria-hidden>
          {main ? <FileTypeIcon fileName={main.name} size="lg" /> : <Icon name="file-alt" size="lg" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-foreground" title={p.title}>
            {p.title}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {[
              createdAt ? `Gerado em ${date(createdAt)}` : null,
              kind ?? formats,
              kind && formats,
              saved ? 'Salvo nos documentos' : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        {!open && (
          <span className="captain-panel-button" aria-hidden>
            <span>Abrir</span>
            <Icon name="external-link" className="size-4" />
          </span>
        )}
      </button>
      {review && (
        <p className="m-0 text-sm">Revise e valide o conteúdo antes de qualquer uso processual.</p>
      )}
    </div>
  );
}

/**
 * Prazo, tarefa, audiência ou evento proposto (Confirmation do AI Elements): abre o formulário de sempre, preenchido,
 * para conferir e salvar; salvo, o cartão mostra que foi criado.
 */
function ActivityCard({ proposal: p }: { proposal: ActivityProposal }) {
  const quickAdd = useQuickAdd();
  const perms = usePerms();
  const [created, setCreated] = useState(false);
  const copy = ACTIVITY_COPY[p.type];
  const allowed = !perms.readOnly && perms.canCreateActivity(p.type);
  const id = `${p.type}:${p.titleItemId ?? p.title}:${p.date}`;
  return (
    <Confirmation
      approval={created ? { id, approved: true } : { id }}
      state={created ? 'output-available' : 'approval-requested'}
      role="group"
      aria-label={copy.proposed}
      className="gap-3 rounded-2xl bg-background p-4 [--alert-border:var(--border)] sm:flex-row sm:items-center"
    >
      <span className={CARD_ICON} aria-hidden>
        <Icon name={ACTIVITY_ICON[p.type]} size="lg" />
      </span>
      <ConfirmationTitle className="block min-w-0 flex-1 text-left">
        <span className="block truncate text-sm font-normal text-foreground" title={p.title}>
          {p.title}
        </span>
        <span className="block truncate text-xs font-normal text-muted-foreground">
          {copy.proposed} · {date(p.date)}
          {p.time ? ` às ${p.time}` : ''}
          {p.matterTitle ? ` · ${p.matterTitle}` : ''}
          {p.responsible ? ` · ${p.responsible.label}` : ''}
        </span>
      </ConfirmationTitle>
      <ConfirmationActions className="shrink-0 self-start sm:self-auto">
        <ConfirmationAction
          size="sm"
          disabled={!allowed}
          title={
            allowed
              ? undefined
              : perms.readOnly
                ? 'Escritório em modo somente leitura'
                : `Seu perfil não permite criar ${copy.plural}`
          }
          onClick={() =>
            quickAdd(p.type, {
              title: p.title,
              titleItemId: p.titleItemId,
              date: p.date,
              time: p.time ?? undefined,
              matterId: p.matterId ?? undefined,
              matterLabel: p.matterTitle ?? undefined,
              description: p.description ?? undefined,
              responsible: p.responsible ?? undefined,
              onSaved: () => setCreated(true),
            })
          }
        >
          Revisar e criar
        </ConfirmationAction>
      </ConfirmationActions>
      <ConfirmationAccepted>
        <span className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-success">
          <Icon name="check-circle" size="sm" aria-hidden /> Criado
        </span>
      </ConfirmationAccepted>
    </Confirmation>
  );
}
