import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Banner, Button, CopyButton, Icon, IconButton, useToast } from '@orvya/ui';
import type { IconName } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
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
  type ChatMessage,
  type ChatPart,
  type ChatProposal,
  type ChatSkill,
  type DocumentProposal,
} from './api';
import { attachmentIcon, formatSize } from './attachments';
import { mentionIcon, skillIcon } from './Composer';
import { Markdown, markdownToHtml, markdownToText } from './markdown';

const ACTIVITY_ICON: Record<ActivityKind, IconName> = {
  DEADLINE: 'calendar-check',
  TASK: 'check-square',
  HEARING: 'gavel',
  EVENT: 'calendar-alt',
};

/** Mensagem de quem pergunta: balão à direita, com a habilidade e os itens citados (que abrem a página do item). */
export function UserMessage({ message, skills }: { message: ChatMessage; skills: ChatSkill[] }) {
  const skill = message.skill ? skills.find((s) => s.id === message.skill) : null;
  const hasChips = !!message.skill || message.mentions.length > 0;
  const files = message.parts.filter(
    (p): p is Extract<ChatPart, { type: 'attachment' }> => p.type === 'attachment',
  );
  return (
    <div className="flex flex-col gap-1" data-role="user">
      <p className="m-0 font-medium">Você</p>
      {files.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label="Arquivos anexados">
          {files.map((f, n) => (
            <li key={`${f.name}-${n}`} title={`${f.name} · ${formatSize(f.size)}`}>
              {f.preview ? (
                <img
                  src={f.preview}
                  alt={f.name}
                  className="block max-h-40 max-w-60 rounded-xl border border-border object-cover"
                />
              ) : (
                <span className="flex max-w-60 items-center gap-2 rounded-xl border border-border bg-card px-2.5 py-1.5 text-xs">
                  <Icon
                    name={attachmentIcon(f.mime)}
                    size="sm"
                    aria-hidden
                    className="shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{f.name}</span>
                    <span className="block text-[11px] text-muted-foreground">{formatSize(f.size)}</span>
                  </span>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {hasChips && (
        <div className="flex flex-wrap gap-1.5">
          {message.skill && (
            <span className="captain-chip inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium">
              <Icon name={skillIcon(message.skill)} size="xs" aria-hidden />/{skill?.label ?? message.skill}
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
    </div>
  );
}

type Segment =
  { kind: 'text'; text: string } | { kind: 'tools'; tools: Extract<ChatPart, { type: 'tool' }>[] };

/** Texto e consultas na ordem em que chegaram; consultas seguidas viram um só bloco de etapas. */
function segments(parts: ChatPart[]): Segment[] {
  const out: Segment[] = [];
  for (const part of parts) {
    if (part.type === 'text') {
      if (part.text.trim()) out.push({ kind: 'text', text: part.text });
      continue;
    }
    if (part.type !== 'tool') continue;
    const last = out.at(-1);
    if (last?.kind === 'tools') last.tools.push(part);
    else out.push({ kind: 'tools', tools: [part] });
  }
  return out;
}

function ToolSteps({ tools, live }: { tools: Extract<ChatPart, { type: 'tool' }>[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  const running = live && tools.some((t) => t.summary === null);
  const current = running ? tools.find((t) => t.summary === null) : null;
  const label = current
    ? `${current.label}…`
    : tools.length === 1
      ? tools[0].label
      : `${tools.length} consultas ao Orvya`;
  return (
    <div className="my-1.5 first:mt-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="group/steps inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-action-hover"
      >
        {running ? (
          <Icon name="spinner-third" size="xs" aria-hidden className="animate-spin captain-mark" />
        ) : (
          <Icon name="check-circle" size="xs" aria-hidden className="captain-mark" />
        )}
        <span className="truncate">{label}</span>
        <Icon
          name="angle-down"
          size="xs"
          aria-hidden
          className="transition-transform duration-300 ease-[cubic-bezier(.2,0,0,1)] motion-reduce:transition-none group-aria-expanded/steps:rotate-180"
        />
      </button>
      {/* Abre e fecha deslizando: a linha da grade vai de 0fr à altura do conteúdo, com o esmaecer junto. Fechada, a lista
          fica inerte (fora do foco e dos leitores de tela). */}
      <div
        inert={!open}
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(.2,0,0,1)] motion-reduce:transition-none',
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <ol className="mt-1.5 ml-1 flex list-none flex-col gap-1 border-l border-border p-0 pl-3">
            {tools.map((t, n) => (
              <li key={n} className="text-xs">
                <span className="font-medium text-foreground">{t.label}</span>
                <span className="text-muted-foreground">
                  {' '}
                  · {t.summary ?? (live ? 'consultando…' : 'sem resposta')}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}

/**
 * Resposta do Captain: o texto em Markdown, as consultas feitas ao Orvya (recolhidas), os cartões do que ele propõe
 * criar (a pessoa confere e salva: o Captain não altera nada sozinho) e as ações de copiar e refazer.
 */
export function AssistantMessage({
  message,
  last,
  onRegenerate,
}: {
  message: ChatMessage;
  last: boolean;
  onRegenerate?: () => void;
}) {
  const live = message.status === 'STREAMING';
  const parts = segments(message.parts);
  const thinking = live && parts.length === 0;
  const text =
    message.content ||
    message.parts
      .filter((p) => p.type === 'text')
      .map((p) => (p as { text: string }).text)
      .join('\n\n');
  return (
    // Como no Copilot do Chatwoot, cada volta é só o nome de quem fala e o conteúdo: o rosto do Captain mora acima do
    // composer, um só, mostrando o que ele está fazendo agora.
    <div className="group/message flex flex-col gap-1" data-role="assistant" aria-busy={live || undefined}>
      <p className="m-0 font-medium">
        <span className="captain-text">Captain</span>
      </p>
      <div className="min-w-0">
        {thinking && (
          <p className="m-0 flex items-center gap-2 text-muted-foreground">
            <span className="flex gap-1" aria-hidden>
              <span className="size-1.5 animate-bounce rounded-full bg-(--captain-accent) [animation-delay:-0.3s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-(--captain-accent) [animation-delay:-0.15s]" />
              <span className="size-1.5 animate-bounce rounded-full bg-(--captain-accent)" />
            </span>
            Pensando…
          </p>
        )}
        {parts.map((segment, n) =>
          segment.kind === 'text' ? (
            <Markdown
              key={n}
              text={segment.text}
              className={cn('my-1.5 first:mt-0 last:mb-0', live && n === parts.length - 1 && 'captain-caret')}
            />
          ) : (
            <ToolSteps key={n} tools={segment.tools} live={live} />
          ),
        )}
        {message.proposals.length > 0 && (
          <div className="mt-2.5 flex flex-col gap-2">
            {message.proposals.map((p, n) => (
              <ProposalCard key={n} proposal={p} />
            ))}
          </div>
        )}
        {message.status === 'STOPPED' && (
          <p className="m-0 mt-2 text-xs text-muted-foreground">Resposta interrompida.</p>
        )}
        {message.status === 'FAILED' && (
          <Banner
            tone="danger"
            className="mt-2"
            title={message.error ?? 'O Captain não conseguiu responder agora.'}
            action={
              last && onRegenerate ? (
                <Button size="sm" variant="outline" onClick={onRegenerate}>
                  Tentar de novo
                </Button>
              ) : undefined
            }
          />
        )}
        {!live && message.status !== 'FAILED' && (
          <div
            className={cn(
              'mt-1.5 flex items-center gap-3 transition-opacity',
              !last && 'opacity-0 group-hover/message:opacity-100 focus-within:opacity-100',
            )}
          >
            {text && (
              <CopyButton
                text={markdownToText(text)}
                iconOnly
                label="Copiar resposta"
                size="icon-xs"
                variant="ghost"
              />
            )}
            {last && onRegenerate && (
              // Mesmo tamanho do "Copiar resposta" ao lado (ícone de 12 px, área de clique ampliada pelo ::after).
              <IconButton
                size="icon-xs"
                variant="ghost"
                label="Refazer a resposta"
                onClick={onRegenerate}
                className="relative size-3! min-w-0 p-0 [&_:is(svg,[data-symbol])]:size-3! after:absolute after:-inset-1.5 after:content-[''] pointer-coarse:after:-inset-3"
              >
                <Icon name="sync-alt" aria-hidden />
              </IconButton>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ProposalCard({ proposal }: { proposal: ChatProposal }) {
  return proposal.type === 'DOCUMENT' ? (
    <DocumentCard proposal={proposal} />
  ) : (
    <ActivityCard proposal={proposal} />
  );
}

/** Prazo, tarefa, audiência ou evento proposto: abre o formulário de sempre, preenchido, para conferir e salvar. */
function ActivityCard({ proposal: p }: { proposal: ActivityProposal }) {
  const quickAdd = useQuickAdd();
  const perms = usePerms();
  const [created, setCreated] = useState(false);
  const copy = ACTIVITY_COPY[p.type];
  const allowed = !perms.readOnly && perms.canCreateActivity(p.type);
  return (
    <div className="captain-card flex flex-col gap-2 overflow-hidden rounded-xl border border-(--captain-line) bg-card p-2.5 sm:flex-row sm:items-center sm:gap-2.5">
      <span
        className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-(--captain-line) bg-card captain-mark"
        aria-hidden
      >
        <Icon name={ACTIVITY_ICON[p.type]} size="sm" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="m-0 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          {copy.proposed}
        </p>
        <p className="m-0 truncate text-[13px] font-medium" title={p.title}>
          {p.title}
        </p>
        <p className="m-0 truncate text-xs text-muted-foreground">
          {date(p.date)}
          {p.time ? ` às ${p.time}` : ''}
          {p.matterTitle ? ` · ${p.matterTitle}` : ''}
        </p>
      </div>
      {created ? (
        <span className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-success">
          <Icon name="check-circle" size="sm" aria-hidden /> Criado
        </span>
      ) : (
        <Button
          size="sm"
          className="shrink-0"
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
        </Button>
      )}
    </div>
  );
}

/** Minuta redigida pelo Captain: prévia, copiar e salvar como documento do Orvya (vinculado ao processo/contato). */
function DocumentCard({ proposal: p }: { proposal: DocumentProposal }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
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
    <div className="captain-card overflow-hidden rounded-xl border border-(--captain-line) bg-card">
      <div className="flex items-center gap-2.5 px-2.5 pt-2.5">
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-(--captain-line) bg-card captain-mark"
          aria-hidden
        >
          <Icon name="file-signature" size="sm" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="m-0 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            Minuta para revisar
          </p>
          <p className="m-0 truncate text-[13px] font-medium" title={p.title}>
            {p.title}
          </p>
          {(p.matterTitle || p.contactName) && (
            <p className="m-0 truncate text-xs text-muted-foreground">
              {[p.matterTitle, p.contactName].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
      </div>
      <div
        className={cn(
          'relative mx-2.5 mt-2.5 rounded-lg border border-border bg-background px-3.5 py-2.5',
          !expanded && long && 'max-h-60 overflow-hidden',
        )}
      >
        <Markdown text={p.content} />
        {!expanded && long && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-t from-background to-transparent"
            aria-hidden
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 p-2.5">
        {long && (
          <Button size="sm" variant="ghost" className="captain-link" onClick={() => setExpanded((v) => !v)}>
            {expanded ? 'Recolher' : 'Ver a minuta inteira'}
          </Button>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <CopyButton
            text={markdownToText(p.content)}
            label="Copiar texto"
            variant="outline"
            size="sm"
            message="Minuta copiada."
          />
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
    </div>
  );
}
