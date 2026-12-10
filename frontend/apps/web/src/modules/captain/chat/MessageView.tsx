import { useEffect, useState } from 'react';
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
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { date } from '@/lib/format';
import {
  ACTIVITY_COPY,
  MENTION_META,
  mentionHref,
  type ActivityKind,
  type ActivityProposal,
  type ChatApproval,
  type ChatMessage,
  type ChatPart,
  type ChatProposal,
  type ChatSkill,
  type DocumentProposal,
} from './api';
import { attachmentIcon, formatSize } from './attachments';
import { mentionIcon, skillIcon } from './Composer';
import { markdownToHtml, markdownToText } from './markdown';

const ACTIVITY_ICON: Record<ActivityKind, IconName> = {
  DEADLINE: 'calendar-check',
  TASK: 'check-square',
  HEARING: 'gavel',
  EVENT: 'calendar-alt',
};

/** Caixa do ícone dos cartões do que o Captain propõe (atividade e minuta), na cor do Captain. */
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
 * Mensagem de quem pergunta (Message do AI Elements): balão à direita com a habilidade, os itens citados (que abrem a
 * página do item) e o texto; os anexos ficam acima do balão.
 */
export function UserMessage({ message, skills }: { message: ChatMessage; skills: ChatSkill[] }) {
  const skill = message.skill ? skills.find((s) => s.id === message.skill) : null;
  const hasChips = !!message.skill || message.mentions.length > 0;
  const files = message.parts.filter(
    (p): p is Extract<ChatPart, { type: 'attachment' }> => p.type === 'attachment',
  );
  return (
    <Message from="user" data-role="user">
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
        <MessageContent>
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
                  title={`Abrir ${MENTION_META[m.type].label.toLowerCase()}`}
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
 * Alteração que o Captain quer fazer (Confirmation do AI Elements): o que muda (antes → depois), o aviso e os botões.
 * Nada é gravado sem o "Pode fazer"; depois da decisão, o cartão mostra como terminou, com o link do item.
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
      className={cn('gap-2.5 px-3 py-2.5', a.state === 'requested' && a.danger && 'border-danger/40')}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span className={cn(CARD_ICON, a.danger && 'text-danger')} aria-hidden>
          <Icon name={approvalIcon(name)} size="sm" />
        </span>
        <ConfirmationTitle className="block min-w-0 flex-1 text-left">
          <span className="block text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            {a.title}
          </span>
          {a.item && (
            <span className="block truncate text-[13px] font-medium text-foreground" title={a.item}>
              {a.item}
            </span>
          )}
        </ConfirmationTitle>
      </div>
      {a.changes.length > 0 && (
        <dl className="m-0 grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-3 gap-y-1 text-xs">
          {a.changes.map((c, n) => (
            <div key={n} className="contents">
              <dt className="text-muted-foreground">{c.label}</dt>
              <dd className="m-0 min-w-0 [overflow-wrap:anywhere] whitespace-pre-line text-foreground">
                {c.before !== null && (
                  <>
                    <span className="text-muted-foreground line-through">{c.before}</span>
                    <Icon
                      name="arrow-right"
                      aria-hidden
                      className="mx-1 inline size-2.5! text-muted-foreground"
                    />
                  </>
                )}
                {c.after ?? '—'}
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
        <p className="m-0 text-right text-xs text-muted-foreground">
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
        <ConfirmationActions>
          <ConfirmationAction size="sm" variant="outline" disabled={disabled} onClick={() => onChoose(false)}>
            Não fazer
          </ConfirmationAction>
          <ConfirmationAction
            size="sm"
            variant={a.danger ? 'destructive' : 'default'}
            disabled={disabled}
            onClick={() => onChoose(true)}
          >
            {a.danger ? 'Pode excluir' : 'Pode fazer'}
          </ConfirmationAction>
        </ConfirmationActions>
      )}
      {waiting && sending && (
        <p className="m-0 flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
          <Icon name="spinner-third" aria-hidden className="size-3! animate-spin" />
          {choice ? 'Gravando…' : 'Avisando o Captain…'}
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
 * Resposta do Captain (Message do AI Elements): o texto em Markdown pelo Streamdown (MessageResponse), as consultas
 * feitas ao Orvya (recolhidas), os cartões do que ele propõe criar (a pessoa confere e salva), os cartões de confirmação
 * das alterações que a pessoa pediu (só gravadas com o OK) e as ações de copiar e refazer.
 */
export function AssistantMessage({
  message,
  last,
  onRegenerate,
  onDecide,
}: {
  message: ChatMessage;
  last: boolean;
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
  const thinking = live && parts.length === 0;
  const text =
    message.content ||
    message.parts
      .filter((p) => p.type === 'text')
      .map((p) => (p as { text: string }).text)
      .join('\n\n');
  const [copied, copy] = useCopy(markdownToText(text), 'Resposta copiada.');
  const actions = !live && message.status !== 'FAILED' && (!!text || (last && !!regenerate));
  return (
    <Message from="assistant" data-role="assistant" aria-busy={live || undefined} className="max-w-full">
      <MessageContent className="w-full overflow-visible">
        {thinking && (
          <Shimmer as="p" className="text-sm">
            Pensando…
          </Shimmer>
        )}
        {parts.map((segment, n) =>
          segment.kind === 'text' ? (
            <MessageResponse
              key={n}
              mode={live ? 'streaming' : 'static'}
              isAnimating={live && n === parts.length - 1}
              caret="block"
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
        {message.status === 'STOPPED' && (
          <p className="m-0 text-xs text-muted-foreground">Resposta interrompida.</p>
        )}
        {message.status === 'FAILED' && (
          <Banner
            tone="danger"
            title={message.error ?? 'O Captain não conseguiu responder agora.'}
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
            '-ml-1.5 transition-opacity',
            // Nas respostas anteriores, as ações aparecem ao passar o mouse ou com o foco (no toque, sempre).
            !last &&
              'opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100',
          )}
        >
          {text && (
            <MessageAction tooltip="Copiar resposta" onClick={() => void copy()}>
              <Icon name={copied ? 'check' : 'copy'} className="size-3.5" aria-hidden />
            </MessageAction>
          )}
          {last && regenerate && (
            <MessageAction tooltip="Refazer a resposta" onClick={regenerate}>
              <Icon name="sync-alt" className="size-3.5" aria-hidden />
            </MessageAction>
          )}
        </MessageActions>
      )}
    </Message>
  );
}

function ProposalCard({ proposal }: { proposal: ChatProposal }) {
  return proposal.type === 'DOCUMENT' ? (
    <DocumentCard proposal={proposal} />
  ) : (
    <ActivityCard proposal={proposal} />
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
 * Minuta redigida pelo Captain (Artifact do AI Elements): prévia, copiar e salvar como documento do Orvya (vinculado ao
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
            <Icon name={copied ? 'check' : 'copy'} className="size-3.5" aria-hidden />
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
