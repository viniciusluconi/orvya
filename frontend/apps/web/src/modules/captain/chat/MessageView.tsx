import { Fragment, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Banner, Button, COPY_DONE_MS, Icon, copyText, useToast } from '@orvya/ui';
import type { IconName } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import {
  Artifact,
  ArtifactAction,
  ArtifactActions,
  ArtifactContent,
  ArtifactDescription,
  ArtifactHeader,
  ArtifactTitle,
} from '@/components/ai-elements/artifact';
import {
  ChainOfThought,
  ChainOfThoughtContent,
  ChainOfThoughtHeader,
  ChainOfThoughtStep,
} from '@/components/ai-elements/chain-of-thought';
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
  MessageAttachment,
  MessageAttachments,
  MessageContent,
  MessageResponse,
} from '@/components/ai-elements/message';
import { Shimmer } from '@/components/ai-elements/shimmer';
import { useQuickAdd } from '@/app/quickAdd';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { viewApiFile } from '@/components/document-viewer';
import { api, errorMessage } from '@/lib/api';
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
  type DocumentProposal,
  type FileProposal,
} from './api';
import { attachmentIcon, formatSize } from './attachments';
import { mentionIcon, skillIcon } from './Composer';
import { markdownToHtml, markdownToText } from './markdown';
import { CAPTAIN_PLUGINS, CAPTAIN_REHYPE, CARD_ROWS } from './ItemCard';
import { TONE } from './itemBlock';
import { CaptainEmblem, CaptainMark } from '../icons';
import { SLOW_AFTER_MS, formatElapsed, timeOf, type Progress } from './progress';

const ACTIVITY_ICON: Record<ActivityKind, IconName> = {
  DEADLINE: 'calendar-check',
  TASK: 'check-square',
  HEARING: 'gavel',
  EVENT: 'calendar-alt',
};

/** Caixa do ícone dos cartões do que o Assistente propõe (atividade e minuta), na cor do Assistente. */
const CARD_ICON =
  'flex size-8 shrink-0 items-center justify-center rounded-lg border border-(--captain-line) bg-card captain-mark';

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

/**
 * Mensagem de quem pergunta (Message do AI Elements): balão cinza à direita, com até 80% da largura, com a habilidade,
 * os itens citados (que abrem a página do item) e o texto; os anexos ficam acima do balão.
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
        <MessageAttachments role="list" aria-label="Arquivos anexados">
          {files.map((f, n) => (
            <MessageAttachment
              key={`${f.name}-${n}`}
              role="listitem"
              data={{ type: 'file', url: f.preview ?? '', mediaType: f.mime, filename: f.name }}
              icon={attachmentIcon(f.mime)}
              meta={formatSize(f.size)}
              title={`${f.name} · ${formatSize(f.size)}`}
            />
          ))}
        </MessageAttachments>
      )}
      {(hasChips || message.content) && (
        <MessageContent
          data-slot="user-bubble"
          title={timeOf(message.createdAt) || undefined}
          className="max-w-[min(80%,42rem)] text-[13.5px] leading-relaxed group-[.is-user]:px-3.5 group-[.is-user]:py-2.5"
        >
          {hasChips && (
            <div className="flex flex-wrap gap-1.5">
              {message.skill && (
                <span className="captain-chip inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium">
                  <Icon name={skillIcon(message.skill)} size="xs" aria-hidden />/
                  {skill?.label ?? message.skill}
                </span>
              )}
              {message.mentions.map((m) => (
                <Link
                  key={`${m.type}:${m.id}`}
                  to={mentionHref(m)}
                  className="inline-flex max-w-64 items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 text-xs text-foreground no-underline hover:bg-action-hover"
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

type ToolPart = Extract<ChatPart, { type: 'tool' }>;

type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'tools'; tools: ToolPart[] }
  | { kind: 'approval'; name: string; approval: ChatApproval };

/**
 * Texto, consultas e alterações na ordem em que chegaram; consultas seguidas viram um só bloco de etapas, e cada
 * alteração pedida, um cartão de confirmação.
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
      out.push({ kind: 'approval', name: part.name, approval: part.approval });
      continue;
    }
    const last = out.at(-1);
    if (last?.kind === 'tools') last.tools.push(part);
    else out.push({ kind: 'tools', tools: [part] });
  }
  return out;
}

/**
 * As consultas ao Orvya (Chain of Thought do AI Elements): recolhidas num cabeçalho com a consulta em curso (com o
 * brilho) ou o resumo; abertas, cada consulta com o que encontrou.
 */
function ToolSteps({ tools, live }: { tools: ToolPart[]; live: boolean }) {
  const running = live && tools.some((t) => t.summary === null);
  const current = running ? tools.find((t) => t.summary === null) : null;
  const label = current
    ? `${current.label}…`
    : tools.length === 1
      ? tools[0].label
      : `${tools.length} consultas ao Orvya`;
  return (
    <ChainOfThought className="max-w-full">
      <ChainOfThoughtHeader
        className="w-auto max-w-full text-xs"
        icon={
          <Icon
            name={running ? 'spinner-third' : 'check-circle'}
            aria-hidden
            className={cn('size-3.5! shrink-0 captain-mark', running && 'animate-spin')}
          />
        }
      >
        {current ? (
          <Shimmer as="span" className="text-xs">
            {label}
          </Shimmer>
        ) : (
          label
        )}
      </ChainOfThoughtHeader>
      <ChainOfThoughtContent className="space-y-2 pl-0.5">
        {tools.map((t, n) => (
          <ChainOfThoughtStep
            key={n}
            className="text-xs"
            label={<span className="font-medium text-foreground">{t.label}</span>}
            description={t.summary ?? (live ? 'consultando…' : 'sem resposta')}
            status={t.summary !== null ? 'complete' : live ? 'active' : 'pending'}
          />
        ))}
      </ChainOfThoughtContent>
    </ChainOfThought>
  );
}

/** Ícone do cartão de confirmação pelo que a alteração mexe. */
function approvalIcon(name: string): IconName {
  if (name.startsWith('excluir_')) return 'trash-alt';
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
 * Copiar e refazer, abaixo das respostas (10/12/2026): ícones de 12 px em botões de 24 px colados, sem fundo em repouso
 * nem no hover (`no-fill` tira o cinza dos botões só de ícone); o hover só escurece o ícone.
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

/**
 * Valor de uma linha do cartão de alteração, sem o "antes → depois" (10/12/2026): só o valor novo, com o que mudou em
 * negrito e azul. Em textos de mais de três linhas (observações), só as linhas alteradas, com "…" no lugar das outras.
 * Sem valor antigo (criar, excluir), o valor como veio, em até três linhas; apagado, "Em branco".
 */
function ChangeValue({ before, after }: { before: string | null; after: string | null }) {
  const empty = (value: string | null) => !value || value === '—';
  if (before === null) return <span className="line-clamp-3 whitespace-pre-line">{after ?? '—'}</span>;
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
      // Cartão compacto (10/12/2026): fundo do cartão e borda cinza no lugar do azul do alerta, cabeçalho numa linha,
      // só o valor novo de cada campo e botões pequenos à esquerda. Fundo no cinza bem fraco do app (bg-muted/50) desde
      // 16/12/2026; antes, bg-card.
      className={cn(
        'gap-1.5 rounded-xl bg-muted/50 px-3 py-2 text-[13px] [--alert-border:var(--border)]',
        a.state === 'requested' &&
          a.danger &&
          '[--alert-border:color-mix(in_srgb,var(--identity-danger)_40%,transparent)]',
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Icon
          name={approvalIcon(name)}
          aria-hidden
          className={cn('size-3.5! shrink-0', a.danger ? 'text-danger' : 'captain-mark')}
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
      {a.changes.length > 0 && (
        <dl className={CARD_ROWS}>
          {a.changes.map((c, n) => (
            <div key={n} className="contents">
              <dt className="text-muted-foreground">{c.label}</dt>
              <dd className="m-0 min-w-0 [overflow-wrap:anywhere] text-foreground">
                <ChangeValue before={c.before} after={c.after} />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {a.warning && a.state === 'requested' && (
        <p
          className={cn(
            'm-0 flex items-start gap-1.5 text-xs',
            a.danger ? 'text-danger' : 'text-muted-foreground',
          )}
        >
          <Icon name="exclamation-triangle" aria-hidden className="mt-0.5 size-3! shrink-0" />
          {a.warning}
        </p>
      )}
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

/**
 * Resposta do Assistente (Message do AI Elements): o texto em Markdown pelo Streamdown (MessageResponse), as consultas
 * feitas ao Orvya (recolhidas), os cartões do que ele propõe criar (a pessoa confere e salva), os cartões de confirmação
 * das alterações que a pessoa pediu (só gravadas com o OK) e as ações de copiar e refazer.
 */
export function AssistantMessage({
  message,
  last,
  progress,
  onStop,
  onRegenerate,
  onDecide,
}: {
  message: ChatMessage;
  last: boolean;
  /** Etapas da resposta em curso (só enquanto ela chega). */
  progress?: Progress | null;
  /** Para a resposta em curso (o botão Parar do progresso). */
  onStop?: () => void;
  onRegenerate?: () => void;
  /** Resposta aos cartões de confirmação; ausente enquanto outra resposta está em curso. */
  onDecide?: (decisions: { callId: string; approved: boolean }[]) => void;
}) {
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
  const choose = (callId: string, approved: boolean) => {
    const next = { ...choices, [callId]: approved };
    setChoices(next);
    if (!onDecide || !requested.every((a) => next[a.callId!] !== undefined)) return;
    setSent(true);
    onDecide(requested.map((a) => ({ callId: a.callId!, approved: next[a.callId!] })));
  };
  // Resposta que já gravou alguma coisa não é refeita: refazer repetiria a alteração.
  const regenerate = approvals.some((a) => a.state === 'done') ? undefined : onRegenerate;
  // Enquanto a resposta chega, as consultas aparecem como etapas do progresso; terminada, voltam a ser o bloco recolhido.
  const shown = live && progress ? parts.filter((p) => p.kind !== 'tools') : parts;
  const thinking = live && !progress && parts.length === 0;
  const time = timeOf(message.createdAt);
  const text =
    message.content ||
    message.parts
      .filter((p) => p.type === 'text')
      .map((p) => (p as { text: string }).text)
      .join('\n\n');
  const [copied, copy] = useCopy(markdownToText(text), 'Resposta copiada.');
  const actions = !live && message.status !== 'FAILED' && (!!text || (last && !!regenerate));
  return (
    <Message
      from="assistant"
      data-role="assistant"
      aria-busy={live || undefined}
      className="max-w-full gap-1.5"
    >
      {/* Resposta larga, com a marca e o horário em cima. */}
      <p className="m-0 flex items-center gap-1.5 text-xs text-muted-foreground">
        <CaptainMark size={14} />
        <span className="font-medium text-foreground">Assistente</span>
        {time && (
          <time dateTime={message.createdAt ?? undefined} className="tabular-nums">
            {time}
          </time>
        )}
      </p>
      <MessageContent className="captain-response w-full overflow-visible text-[13.5px] leading-normal">
        {thinking && (
          <Shimmer as="p" className="text-sm">
            Pensando…
          </Shimmer>
        )}
        {shown.map((segment, n) =>
          segment.kind === 'text' ? (
            <MessageResponse
              key={n}
              mode={live ? 'streaming' : 'static'}
              isAnimating={live && n === shown.length - 1}
              caret="block"
              plugins={CAPTAIN_PLUGINS}
              rehypePlugins={CAPTAIN_REHYPE}
            >
              {segment.text}
            </MessageResponse>
          ) : segment.kind === 'approval' ? (
            <ApprovalCard
              key={n}
              name={segment.name}
              approval={segment.approval}
              choice={segment.approval.callId ? choices[segment.approval.callId] : undefined}
              sending={sent && live}
              disabled={live || !onDecide || !segment.approval.callId}
              onChoose={(approved) => segment.approval.callId && choose(segment.approval.callId, approved)}
            />
          ) : (
            <ToolSteps key={n} tools={segment.tools} live={live} />
          ),
        )}
        {message.proposals.length > 0 && (
          <div className="mt-0.5 flex flex-col gap-2">
            {message.proposals.map((p, n) => (
              <ProposalCard key={n} proposal={p} />
            ))}
          </div>
        )}
        {live && progress && <CaptainProgress progress={progress} onStop={onStop} />}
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
      {actions && (
        <MessageActions
          className={cn(
            '-ml-1.5 gap-0 transition-opacity',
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
              <Icon name={copied ? 'copy-check' : 'copy'} className="size-3!" aria-hidden />
            </MessageAction>
          )}
          {last && regenerate && (
            <MessageAction
              tooltip="Refazer a resposta"
              size="icon-xs"
              className={MESSAGE_ACTION}
              onClick={regenerate}
            >
              <Icon name="sync-alt" className="size-3!" aria-hidden />
            </MessageAction>
          )}
        </MessageActions>
      )}
    </Message>
  );
}

/**
 * Progresso da resposta em curso: o emblema trabalhando, as etapas com o tempo de cada uma ("Lendo o processo 2 s →
 * Conferindo prazos 3 s → Escrevendo", até três; as anteriores viram "…"), o tempo total e o botão Parar sempre à
 * vista. Passados 15 s, avisa que está demorando e lembra que dá para parar.
 */
function CaptainProgress({ progress, onStop }: { progress: Progress; onStop?: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, now - progress.startedAt);
  const slow = elapsed >= SLOW_AFTER_MS;
  // As três últimas etapas; as anteriores viram "…" (o nome delas fica na dica).
  const visible = progress.steps.slice(-3);
  const hidden = progress.steps.slice(0, -3);
  return (
    <div
      data-captain-progress=""
      className="flex flex-col gap-2 rounded-xl border border-(--captain-line) bg-card px-3 py-2"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <CaptainEmblem size={22} working />
        <ol className="captain-steps flex-1" aria-label="Etapas da resposta">
          {hidden.length > 0 && (
            <li className="captain-step" title={hidden.map((step) => step.label).join(' → ')}>
              …
            </li>
          )}
          {visible.map((step, n) => {
            const active = step.endedAt === null;
            const spent = (step.endedAt ?? now) - step.startedAt;
            return (
              <Fragment key={`${step.label}-${hidden.length + n}`}>
                {(n > 0 || hidden.length > 0) && (
                  <li aria-hidden className="inline-flex">
                    <Icon name="arrow-right" className="size-3! opacity-60" />
                  </li>
                )}
                <li
                  className="captain-step"
                  data-state={active ? 'active' : 'done'}
                  aria-current={active ? 'step' : undefined}
                >
                  {active ? (
                    <Shimmer as="span" className="text-[12.5px]">
                      {step.label}
                    </Shimmer>
                  ) : (
                    <span>{step.label}</span>
                  )}
                  {spent >= 1000 && <span className="captain-step-time">{formatElapsed(spent)}</span>}
                </li>
              </Fragment>
            );
          })}
        </ol>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums" aria-label="Tempo da resposta">
          {formatElapsed(elapsed)}
        </span>
        {/* Só o ícone de pause, sem texto nem fundo (10/12/2026, a pedido do dono); o nome fica no aria-label e na dica. */}
        {onStop && (
          <Button
            size="icon-xs"
            variant="ghost"
            className="no-fill shrink-0 rounded-full bg-transparent text-muted-foreground hover:bg-transparent hover:text-foreground"
            onClick={onStop}
            aria-label="Parar"
            title="Parar"
          >
            <Icon name="pause" className="size-4" />
          </Button>
        )}
      </div>
      {slow && (
        <p className="m-0 flex items-start gap-1.5 text-xs text-muted-foreground" role="status">
          <Icon name="clock" aria-hidden className="mt-px size-3.5! shrink-0" />
          Está levando um pouco mais que o normal. Você pode esperar ou parar e pedir de outro jeito.
        </p>
      )}
    </div>
  );
}

function ProposalCard({ proposal }: { proposal: ChatProposal }) {
  if (proposal.type === 'FILE') return <FileCard proposal={proposal} />;
  return proposal.type === 'DOCUMENT' ? (
    <DocumentCard proposal={proposal} />
  ) : (
    <ActivityCard proposal={proposal} />
  );
}

const FILE_LABEL: Record<ChatFile['format'], string> = { PDF: 'PDF', DOCX: 'Word' };

/**
 * Documento gerado pelo Assistente no timbrado do escritório (Parte 11 da base jurídica): os arquivos pedidos (PDF e/ou
 * Word) para abrir e baixar. Só vai para os documentos do Orvya quando a pessoa pede: no chat ou pelo botão daqui.
 */
function FileCard({ proposal: p }: { proposal: FileProposal }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [saved, setSaved] = useState<Record<string, string>>(() =>
    Object.fromEntries(p.files.flatMap((f) => (f.documentId ? [[f.id, f.documentId]] : []))),
  );
  const url = (f: ChatFile) => `/captain/chat/files/${encodeURIComponent(f.id)}`;
  // PDF e Word abrem no visualizador em tela cheia, sem sair do chat (17/12/2026; antes o PDF ia para uma nova aba e o
  // Word era baixado).
  const open = (f: ChatFile) => viewApiFile(url(f), { name: f.name });
  const download = async (f: ChatFile) => {
    try {
      await api.download(url(f), undefined, f.name);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const save = async () => {
    setBusy('save');
    try {
      let last: string | null = null;
      for (const f of p.files) {
        if (saved[f.id]) continue;
        const doc = await api.post<{ id: string }>(`${url(f)}/save`, {
          matterId: p.matterId ?? undefined,
          contactId: p.contactId ?? undefined,
          title: p.title.slice(0, 190),
        });
        last = doc.id;
        setSaved((s) => ({ ...s, [f.id]: doc.id }));
      }
      const id = last;
      toast.success(
        p.files.length > 1 ? 'Arquivos salvos nos documentos.' : 'Arquivo salvo nos documentos.',
        {
          action: id ? { label: 'Abrir', onClick: () => navigate(`/app/documents/${id}/edit`) } : undefined,
        },
      );
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const allSaved = p.files.every((f) => saved[f.id]);
  const firstSaved = p.files.map((f) => saved[f.id]).find(Boolean);
  const origin =
    p.source?.kind === 'TEMPLATE'
      ? `Modelo «${p.source.template}»`
      : p.source?.letterhead
        ? `Timbrado: ${p.source.letterhead}`
        : null;
  return (
    <Artifact className="border-(--captain-line)">
      <ArtifactHeader className="px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={CARD_ICON} aria-hidden>
            <Icon
              name={
                p.source?.kind === 'CHARGES'
                  ? 'hand-holding-usd'
                  : p.source?.kind === 'SIGNATURES'
                    ? 'odsign'
                    : 'file-signature'
              }
              size="sm"
            />
          </span>
          <div className="min-w-0">
            <ArtifactDescription className="text-[11px] font-medium tracking-wide uppercase">
              {p.source?.kind === 'CHARGES'
                ? 'Boletos da cobrança'
                : p.source?.kind === 'SIGNATURES'
                  ? 'Assinatura digital'
                  : 'Documento gerado'}
            </ArtifactDescription>
            <ArtifactTitle className="truncate text-[13px]" title={p.title}>
              {p.title}
            </ArtifactTitle>
            {(p.matterTitle || p.contactName || origin) && (
              <ArtifactDescription className="truncate text-xs">
                {[p.matterTitle, p.contactName, origin].filter(Boolean).join(' · ')}
              </ArtifactDescription>
            )}
          </div>
        </div>
      </ArtifactHeader>
      <ArtifactContent className="flex flex-col gap-1.5 px-3 py-2.5">
        {p.files.map((f) => (
          <div
            key={f.id}
            className="flex min-w-0 items-center gap-2.5 rounded-md border border-border px-2.5 py-2"
          >
            <FileTypeIcon fileName={f.name} />
            <button
              type="button"
              className="min-w-0 flex-1 cursor-pointer text-left"
              onClick={() => open(f)}
            >
              <span className="block truncate text-[13px] font-medium text-foreground" title={f.name}>
                {f.name}
              </span>
              <span className="block text-xs text-muted-foreground">
                {FILE_LABEL[f.format]} · {formatSize(f.size)}
                {saved[f.id] ? ' · salvo nos documentos' : ''}
              </span>
            </button>
            <ArtifactAction tooltip={`Baixar ${FILE_LABEL[f.format]}`} onClick={() => void download(f)}>
              <Icon name="download" className="size-3.5" aria-hidden />
            </ArtifactAction>
          </div>
        ))}
      </ArtifactContent>
      {/* Boletos e assinados já vão sozinhos para os documentos do Orvya (17/12/2026): sem o "Salvar nos documentos". */}
      {((allSaved && firstSaved) || !(p.source?.kind === 'CHARGES' || p.source?.kind === 'SIGNATURES')) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2.5">
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {allSaved && firstSaved ? (
              <Button size="sm" variant="outline" onClick={() => navigate(`/app/documents/${firstSaved}/edit`)}>
                <Icon name="check-circle" size="sm" aria-hidden className="text-success" /> Abrir nos documentos
              </Button>
            ) : (
              <Button size="sm" variant="outline" loading={busy === 'save'} onClick={() => void save()}>
                Salvar nos documentos
              </Button>
            )}
          </span>
        </div>
      )}
    </Artifact>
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
      className="gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-2.5"
    >
      <span className={CARD_ICON} aria-hidden>
        <Icon name={ACTIVITY_ICON[p.type]} size="sm" />
      </span>
      <ConfirmationTitle className="block min-w-0 flex-1 text-left">
        <span className="block text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          {copy.proposed}
        </span>
        <span className="block truncate text-[13px] font-medium text-foreground" title={p.title}>
          {p.title}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {date(p.date)}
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

/**
 * Minuta redigida pelo Assistente (Artifact do AI Elements): prévia, copiar e salvar como documento do Orvya (vinculado ao
 * processo/contato).
 */
function DocumentCard({ proposal: p }: { proposal: DocumentProposal }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [copied, copy] = useCopy(markdownToText(p.content), 'Minuta copiada.');
  const long = p.content.length > 700 || p.content.split('\n').length > 14;
  const save = async () => {
    setSaving(true);
    try {
      const doc = await api.post<{ id: string }>('/documents/draft', {
        description: p.title.slice(0, 190),
        contentHtml: markdownToHtml(p.content),
        matterId: p.matterId ?? undefined,
        contactId: p.contactId ?? undefined,
        // A minuta do Assistente só sai em DOCX/PDF limpa, salvo o modelo em branco pedido expressamente.
        origin: 'CAPTAIN',
        blankTemplate: p.blankTemplate === true,
      });
      setSaved(doc.id);
      toast.success('Minuta salva nos documentos.', {
        action: { label: 'Abrir', onClick: () => navigate(`/app/documents/${doc.id}/edit`) },
      });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Artifact className="border-(--captain-line)">
      <ArtifactHeader className="px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={CARD_ICON} aria-hidden>
            <Icon name="file-signature" size="sm" />
          </span>
          <div className="min-w-0">
            <ArtifactDescription className="text-[11px] font-medium tracking-wide uppercase">
              Minuta para revisar
            </ArtifactDescription>
            <ArtifactTitle className="truncate text-[13px]" title={p.title}>
              {p.title}
            </ArtifactTitle>
            {(p.matterTitle || p.contactName) && (
              <ArtifactDescription className="truncate text-xs">
                {[p.matterTitle, p.contactName].filter(Boolean).join(' · ')}
              </ArtifactDescription>
            )}
          </div>
        </div>
        <ArtifactActions>
          <ArtifactAction tooltip="Copiar texto" onClick={() => void copy()}>
            <Icon name={copied ? 'copy-check' : 'copy'} className="size-3.5" aria-hidden />
          </ArtifactAction>
        </ArtifactActions>
      </ArtifactHeader>
      <ArtifactContent
        className={cn('relative px-3.5 py-2.5', !expanded && long && 'max-h-60 overflow-hidden')}
      >
        <MessageResponse mode="static">{p.content}</MessageResponse>
        {!expanded && long && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-t from-background to-transparent"
            aria-hidden
          />
        )}
      </ArtifactContent>
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2.5">
        {long && (
          <Button size="sm" variant="ghost" className="captain-link" onClick={() => setExpanded((v) => !v)}>
            {expanded ? 'Recolher' : 'Ver a minuta inteira'}
          </Button>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {saved ? (
            <Button size="sm" variant="outline" onClick={() => navigate(`/app/documents/${saved}/edit`)}>
              <Icon name="check-circle" size="sm" aria-hidden className="text-success" /> Abrir documento
            </Button>
          ) : (
            <Button size="sm" loading={saving} onClick={() => void save()}>
              Salvar nos documentos
            </Button>
          )}
        </span>
      </div>
    </Artifact>
  );
}
