import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Avatar,
  Badge,
  Banner,
  BulkBar,
  Button,
  Card,
  COLUMN_WIDTH,
  CopyButton,
  copyText,
  DescriptionList,
  EmptyState,
  Icon,
  PageHeader,
  RowMenu,
  PageLoading,
  ProgressBar,
  Table,
  TabPanel,
  Tabs,
  useToast,
  type BadgeTone,
  type Column,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { api } from '@/lib/api';
import { bytes, date, dateTime, time, plural } from '@/lib/format';
import {
  downloadEnvelopeFile,
  useOdsignConnection,
  type AuditEvent,
  type EnvelopeDetail,
  type EnvelopeRecipient,
  type Proof,
} from './api';
import {
  AUTH_METHOD_ICON,
  authMethod,
  CHANNEL_ICON,
  channel,
  formatPhone,
  SOURCE_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
} from './labels';
import { DateTimeCell, inProgress, OdsignAppLink, waitingText } from './parts';
import { useEnvelopeActions } from './useEnvelopeActions';

type Tab = 'destinatarios' | 'detalhes' | 'historico';
const TABS: Tab[] = ['destinatarios', 'detalhes', 'historico'];
/** Data e hora como nos selos do app do ODSign: 11/11/2026 | 15:10. */
const stamp = (iso: string | null) => (iso ? `${date(iso)} | ${time(iso)}` : '');

/** Situação do envelope no topo dos detalhes, no mesmo tom do selo da lista; em curso, quem está na vez vem logo abaixo. */
function headline(e: EnvelopeDetail): { text: string; tone: BadgeTone } {
  return { text: e.statusLabel || STATUS_LABEL[e.status], tone: STATUS_TONE[e.status] ?? 'neutral' };
}

/** Situação de cada destinatário, com a data, como a aba Destinatários do app do ODSign. */
function recipientStatus(r: EnvelopeRecipient): { text: string; tone: BadgeTone } {
  switch (r.status) {
    case 'signed':
      return {
        text: `${r.type === 'viewer' ? 'Visualizado' : 'Assinado'} em ${stamp(r.signedAt)}`,
        tone: 'success',
      };
    case 'completed':
      return { text: `Cópia entregue${r.signedAt ? ` em ${stamp(r.signedAt)}` : ''}`, tone: 'success' };
    case 'declined':
      return { text: `Recusou em ${stamp(r.declinedAt)}`, tone: 'danger' };
    case 'delivered':
      return { text: `Visualizou em ${stamp(r.deliveredAt)}`, tone: 'info' };
    case 'sent':
      return { text: r.sentAt ? `Enviado em ${stamp(r.sentAt)}` : 'Enviado', tone: 'neutral' };
    default:
      return { text: r.statusLabel ?? 'Aguardando a vez', tone: 'neutral' };
  }
}

/** Como recebe: o WhatsApp/SMS com o telefone ou o e-mail, com o canal embaixo. */
function DeliveryCell({ r }: { r: EnvelopeRecipient }) {
  const via = channel(r.channel);
  if (r.phone && r.channel !== 'email')
    return (
      <span className="flex min-w-0 flex-col">
        <span className="flex items-center gap-1.5 whitespace-nowrap tabular-nums">
          <Icon name={r.channel ? CHANNEL_ICON[r.channel] : 'sms'} size="xs" aria-hidden />
          {formatPhone(r.phone)}
        </span>
        {via?.label && <span className="text-xs text-muted-foreground">{via.label}</span>}
      </span>
    );
  if (r.email)
    return (
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <Icon name="envelope" size="xs" aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">{r.email}</span>
        </span>
        <span className="text-xs text-muted-foreground">E-mail</span>
      </span>
    );
  return <span className="text-muted-foreground">—</span>;
}

/** Como se identifica: o método, os códigos para abrir e o CPF/CNPJ (informado ou a informar). */
function IdentityCell({ r }: { r: EnvelopeRecipient }) {
  const method = authMethod(r.authMethod);
  const extras = [
    r.hasAccessCode && 'Código de acesso para abrir',
    r.smsAuth && 'Código por SMS para abrir',
    r.whatsappAuth && 'Código pelo WhatsApp para abrir',
    r.taxId && `CPF/CNPJ informado: ${r.taxId}`,
    r.requireTaxId && !r.taxId && r.status !== 'signed' && 'Informa o CPF ou o CNPJ ao assinar',
  ].filter(Boolean) as string[];
  if (!r.authMethod && extras.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex min-w-0 flex-col">
      {r.authMethod && (
        <span className="flex flex-wrap items-center gap-1.5">
          <Icon name={AUTH_METHOD_ICON[r.authMethod] ?? 'shield-check'} size="xs" aria-hidden />
          {r.authLabel ?? method?.label}
          {r.phone && r.channel === 'email' && (r.authMethod === 'sms' || r.authMethod === 'whatsapp') && (
            <span className="text-muted-foreground tabular-nums">· {formatPhone(r.phone)}</span>
          )}
        </span>
      )}
      {extras.map((text) => (
        <span key={text} className="text-xs text-muted-foreground">
          {text}
        </span>
      ))}
    </span>
  );
}

/** Destinatários no padrão das listas do app: nome (com o contato no Orvya), como recebe, identificação e situação. */
function RecipientsTable({ e }: { e: EnvelopeDetail }) {
  const columns: Column<EnvelopeRecipient>[] = [];
  if (e.signingOrder)
    columns.push({
      key: 'order',
      header: 'Ordem',
      width: 72,
      render: (r) => <span className="tabular-nums">{r.routingOrder}</span>,
    });
  columns.push(
    {
      key: 'name',
      header: 'Destinatário',
      width: COLUMN_WIDTH.primary,
      render: (r) => (
        <span className="flex min-w-0 items-center gap-3">
          <Avatar name={r.name} size="sm" decorative />
          <span className="flex min-w-0 flex-col">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              {r.contact ? (
                <Link
                  to={`/app/contacts/${r.contact.id}/data`}
                  className="min-w-0 text-primary-text [overflow-wrap:anywhere] hover:underline"
                >
                  {r.name}
                </Link>
              ) : (
                <span className="min-w-0 [overflow-wrap:anywhere]">{r.name}</span>
              )}
              {r.current && <Badge tone="primary">Na vez</Badge>}
            </span>
            <span className="text-xs text-muted-foreground">
              {[r.typeLabel, r.roleName].filter(Boolean).join(' · ')}
            </span>
          </span>
        </span>
      ),
    },
    {
      key: 'delivery',
      header: 'Envio',
      width: 200,
      hideBelow: 'md',
      render: (r) => <DeliveryCell r={r} />,
    },
    { key: 'identity', header: 'Identificação', hideBelow: 'lg', render: (r) => <IdentityCell r={r} /> },
    {
      key: 'status',
      header: 'Situação',
      width: 200,
      render: (r) => {
        const status = recipientStatus(r);
        return (
          <span className="flex min-w-0 flex-col items-start gap-1">
            <Badge tone={status.tone}>{status.text}</Badge>
            {r.declineReason && (
              <span className="text-xs text-destructive [overflow-wrap:anywhere]">
                Motivo: {r.declineReason}
              </span>
            )}
          </span>
        );
      },
    },
  );
  return (
    <div className="flex flex-col gap-3">
      <Table<EnvelopeRecipient>
        caption="Destinatários do envelope"
        rows={e.recipients}
        rowKey={(r) => String(r.id ?? `${r.routingOrder}-${r.name}`)}
        getRowLabel={(r) => r.name}
        columns={columns}
        empty={<EmptyState compact illustration="empty" title="Nenhum destinatário" />}
      />
      {e.recipients
        .filter((r) => r.privateMessage)
        .map((r) => (
          <Banner
            key={`msg-${r.id ?? r.name}`}
            tone="gray"
            icon={<Icon name="comment-alt" size="md" />}
            title={`Mensagem privada para ${r.name}`}
          >
            <span className="whitespace-pre-line">{r.privateMessage}</span>
          </Banner>
        ))}
    </div>
  );
}

/** Linha clicável de um arquivo no cartão Documentos: abre no visualizador (ou baixa, no .zip). */
function FileRow({
  label,
  detail,
  fileName,
  action,
  onClick,
}: {
  label: string;
  detail?: ReactNode;
  fileName: string;
  action: 'view' | 'download';
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="group flex w-full items-center gap-3 px-4 py-3 text-left outline-none hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex shrink-0">
          <FileTypeIcon fileName={fileName} size="lg" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium text-foreground group-hover:text-primary-text">{label}</span>
          {detail && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{detail}</span>}
        </span>
        <Icon
          name={action === 'view' ? 'eye' : 'download'}
          size="sm"
          className="shrink-0 text-muted-foreground group-hover:text-foreground"
          aria-hidden
        />
        <span className="sr-only">{action === 'view' ? '(abre no visualizador)' : '(baixa o arquivo)'}</span>
      </button>
    </li>
  );
}

/** Rótulo em cima e o valor embaixo, à esquerda, com divisória: nomes de processo, documento e remetente são longos. */
function StackedList({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="m-0 flex flex-col divide-y divide-border">
      {items.map(([label, value], i) => (
        <div key={i} className="flex flex-col gap-0.5 px-4 py-2.5 text-sm">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ProofBadge({ proof }: { proof: Proof | null }) {
  if (!proof) return <span className="text-sm text-muted-foreground">Não emitido</span>;
  if (proof.issued) return <Badge tone="success">{stamp(proof.issuedAt)}</Badge>;
  return proof.status === 'failed' ? (
    <Badge tone="danger">Falhou</Badge>
  ) : (
    <Badge tone="warning">Pendente</Badge>
  );
}

const eventKey = (ev: AuditEvent) => String(ev.id ?? `${ev.action}-${ev.createdAt}`);
/** Colunas do evento em texto, na ordem da tabela (cópia e CSV). */
const eventCells = (ev: AuditEvent) => [
  ev.createdAt ? dateTime(ev.createdAt) : '',
  ev.actionLabel ?? ev.action ?? '',
  ev.description ?? '',
  ev.actorName ?? '',
  ev.actorEmail ?? '',
  SOURCE_LABEL[ev.source ?? ''] ?? ev.source ?? '',
  ev.ip ?? '',
];
/** Célula de CSV (`;`, como a exportação de envelopes), sem abrir fórmula na planilha. */
const csvCell = (value: string) => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

function HistoryTab({ e }: { e: EnvelopeDetail }) {
  const toast = useToast();
  const events = useQuery({
    queryKey: ['odsign', 'events', e.id],
    queryFn: ({ signal }) =>
      api.get<{ items: AuditEvent[] }>(`/odsign/envelopes/${e.id}/events`, undefined, { signal }),
  });
  const rows = events.data?.items ?? [];
  const [selected, setSelected] = useState<string[]>([]);
  // A trilha de auditoria não muda pelo Orvya: em lote, os eventos escolhidos são copiados ou exportados.
  const chosen = rows.filter((ev) => selected.includes(eventKey(ev)));
  const copyEvents = (list = chosen) =>
    void copyText(
      list.map((ev) => eventCells(ev).filter(Boolean).join(' · ')).join('\n'),
      toast,
      list.length === 1 ? 'Evento copiado.' : `${list.length} eventos copiados.`,
    );
  const exportEvents = (list = chosen) => {
    const header = ['Data e hora', 'Ação', 'Atividade', 'Usuário', 'E-mail', 'Origem', 'IP'];
    const csv = `﻿${[header, ...list.map(eventCells)].map((cells) => cells.map(csvCell).join(';')).join('\r\n')}`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `historico-envelope-${e.odsignId}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast.success('CSV baixado.');
  };
  return (
    <div className="flex flex-col gap-3">
      <BulkBar
        count={chosen.length}
        onClear={() => setSelected([])}
        actions={[
          { label: 'Copiar eventos', icon: <Icon name="copy" />, onClick: () => copyEvents() },
          { label: 'Exportar CSV', icon: <Icon name="download" />, onClick: () => exportEvents() },
        ]}
      />
      <Table<AuditEvent>
        caption="Histórico do envelope"
        rows={rows}
        rowKey={eventKey}
        getRowLabel={(ev) =>
          [ev.createdAt ? dateTime(ev.createdAt) : '', ev.actionLabel ?? ev.action ?? 'evento']
            .filter(Boolean)
            .join(' · ')
        }
        selectable={!events.isLoading && rows.length > 0}
        selected={selected}
        onSelectedChange={setSelected}
        contextMenu={(ev) => [
          { label: 'Copiar evento', icon: <Icon name="copy" />, onClick: () => copyEvents([ev]) },
          { label: 'Exportar CSV', icon: <Icon name="download" />, onClick: () => exportEvents([ev]) },
        ]}
        loading={events.isLoading}
        error={
          events.isError ? <ErrorCard error={events.error} onRetry={() => events.refetch()} /> : undefined
        }
        columns={[
          {
            key: 'at',
            header: 'Data e hora',
            width: COLUMN_WIDTH.dateTime,
            render: (ev) => <DateTimeCell value={ev.createdAt} />,
          },
          // Ação mais estreita: a caixa de seleção não pode tirar espaço da Atividade.
          { key: 'action', header: 'Ação', width: 128, render: (ev) => ev.actionLabel ?? ev.action },
          { key: 'description', header: 'Atividade', render: (ev) => ev.description },
          {
            key: 'actor',
            header: 'Usuário',
            width: COLUMN_WIDTH.person,
            render: (ev) => (
              <span className="flex flex-col">
                <span>{ev.actorName}</span>
                {ev.actorEmail && <span className="text-xs text-muted-foreground">{ev.actorEmail}</span>}
              </span>
            ),
          },
          {
            key: 'source',
            header: 'Origem e IP',
            width: 168,
            hideBelow: 'lg',
            render: (ev) => (
              <span className="flex flex-col">
                <span>{SOURCE_LABEL[ev.source ?? ''] ?? ev.source}</span>
                {ev.ip && <span className="text-xs text-muted-foreground tabular-nums">{ev.ip}</span>}
              </span>
            ),
          },
        ]}
        empty={<EmptyState compact illustration="history" title="Nenhum evento registrado" />}
      />
    </div>
  );
}

function DetailsTab({ e }: { e: EnvelopeDetail }) {
  const items: [ReactNode, ReactNode][] = [
    ['Assunto', e.subject],
    [
      'Identificador',
      <span key="id" className="inline-flex items-center gap-1 break-all tabular-nums">
        {e.odsignId}
        <CopyButton
          iconOnly
          text={e.odsignId}
          label="Copiar o identificador"
          message="Identificador copiado."
        />
      </span>,
    ],
    ['Remetente', [e.sender.name, e.sender.email].filter(Boolean).join(' · ') || '—'],
    [
      'Origem',
      e.origin === 'ORVYA'
        ? `Enviado pelo Orvya${e.createdBy?.name ? ` por ${e.createdBy.name}` : ''}`
        : 'Importado da conta ODSign',
    ],
    ['Criado em', e.createdAt ? dateTime(e.createdAt) : '—'],
    ['Enviado em', e.sentAt ? dateTime(e.sentAt) : '—'],
    ['Última alteração', dateTime(e.updatedAt)],
  ];
  if (e.completedAt) items.push(['Concluído em', dateTime(e.completedAt)]);
  if (e.voidedAt) items.push(['Anulado em', dateTime(e.voidedAt)]);
  if (e.declinedAt) items.push(['Recusado em', dateTime(e.declinedAt)]);
  if (e.expiresAt) items.push(['Expira em', dateTime(e.expiresAt)]);
  const days = (n?: number | null) => (n == null ? '— dias' : plural(n, 'dia', 'dias'));
  items.push(
    ['Ordem de assinatura', e.signingOrder ? `Sim (na vez: ordem ${e.currentRoutingOrder})` : 'Não'],
    [
      'Lembretes',
      e.reminders.enabled
        ? `A partir de ${days(e.reminders.delayDays)}, a cada ${days(e.reminders.frequencyDays)}`
        : 'Desligados',
    ],
    [
      'Validade',
      e.expiration.enabled
        ? `${days(e.expiration.afterDays)} (aviso ${days(e.expiration.warnDays)} antes)`
        : 'Sem validade',
    ],
  );
  if (e.voidReason) items.push(['Motivo da anulação', e.voidReason]);
  if (e.message)
    items.push([
      'Mensagem',
      <span key="msg" className="whitespace-pre-line">
        {e.message}
      </span>,
    ]);
  if (e.originalSha256)
    items.push([
      'SHA-256 do original',
      <code key="o" className="break-all text-xs">
        {e.originalSha256}
      </code>,
    ]);
  if (e.finalSha256) {
    items.push([
      'SHA-256 do documento assinado',
      <span key="f" className="flex flex-col gap-1">
        <code className="break-all text-xs">{e.finalSha256}</code>
        <OdsignAppLink url="https://app.odsign.com.br/verificar">Verificar a autenticidade</OdsignAppLink>
      </span>,
    ]);
  }
  const proof = (label: string, p: Proof | null) =>
    [
      label,
      p ? (
        <span key={label} className="flex flex-col gap-1">
          <span>
            <ProofBadge proof={p} />
          </span>
          {p.authority && (
            <span className="text-xs text-muted-foreground">
              {p.authority}
              {p.issuerName ? ` · ${p.issuerName}` : ''}
            </span>
          )}
          {p.serial && <span className="text-xs text-muted-foreground">Série {p.serial}</span>}
          {p.lastError && <span className="text-xs text-destructive">{p.lastError}</span>}
          {p.status === 'pending' && p.nextAttemptAt && (
            <span className="text-xs text-muted-foreground">
              Próxima tentativa em {dateTime(p.nextAttemptAt)}
            </span>
          )}
        </span>
      ) : (
        'Não emitido'
      ),
    ] as [ReactNode, ReactNode];
  if (e.status === 'completed')
    items.push(proof('Carimbo do tempo', e.proofs.timestamp), proof('Selo ICP-Brasil', e.proofs.seal));
  return (
    <div id="detalhes-envelope">
      <DescriptionList items={items} />
    </div>
  );
}

/** ODSign › Envelope: detalhes conferidos no ODSign a cada abertura, no formato da tela de detalhes do app do ODSign. */
export default function EnvelopeDetailPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const qc = useQueryClient();
  const connection = useOdsignConnection();
  const connected = !!connection.data?.connected;
  const tab: Tab = TABS.includes(params.get('aba') as Tab) ? (params.get('aba') as Tab) : 'destinatarios';
  const setTab = (next: Tab) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (next === 'destinatarios') n.delete('aba');
        else n.set('aba', next);
        return n;
      },
      { replace: true },
    );
  const key = ['odsign', 'envelope', id];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<EnvelopeDetail>(`/odsign/envelopes/${id}`, undefined, { signal }),
  });
  const navigate = useNavigate();
  const actions = useEnvelopeActions({
    connected,
    onChanged: (data) => qc.setQueryData(key, data),
    onDeleted: () => navigate('/app/odsign'),
  });

  if (query.isLoading) return <PageLoading />;
  if (query.isError || !query.data) return <ErrorCard error={query.error} onRetry={() => query.refetch()} />;
  const e = query.data;
  const head = headline(e);
  const main = actions.primary(e);
  const completed = e.status === 'completed' && connected;
  const declined = e.recipients.find((r) => r.status === 'declined');
  const signers = e.recipients.filter((r) => r.type !== 'cc').length;
  const done = e.recipients.filter(
    (r) => r.type !== 'cc' && (r.status === 'signed' || r.status === 'completed'),
  ).length;
  // Faltando 3 dias ou menos (ou o aviso configurado no envelope), o aviso do andamento fica amarelo.
  const daysLeft = e.expiresAt ? (new Date(e.expiresAt).getTime() - Date.now()) / 86_400_000 : null;
  const expiringSoon = daysLeft != null && daysLeft <= Math.max(3, e.expiration.warnDays ?? 0);
  const docName = e.documents[0]?.name ?? e.subject;
  const baseName = docName.replace(/\.[a-z0-9]{1,5}$/i, '');
  const downloadPackage = () =>
    void toast
      .promise(downloadEnvelopeFile(e.id, 'package', `${e.subject}-trilha-completa.zip`), {
        loading: 'Baixando do ODSign…',
        success: 'Trilha completa baixada.',
      })
      .catch(() => undefined);
  const showCertificate = e.hasCertificate || !!e.proofs.package;
  const links: [ReactNode, ReactNode][] = [];
  if (e.matter || e.matterRestricted)
    links.push([
      'Processo',
      e.matter ? (
        <Link key="m" to={`/app/matters/${e.matter.id}`} className="text-primary-text hover:underline">
          {e.matter.title}
        </Link>
      ) : (
        <span key="m" className="text-muted-foreground">
          Processo restrito
        </span>
      ),
    ]);
  if (e.contact)
    links.push([
      'Contato',
      <Link key="c" to={`/app/contacts/${e.contact.id}/data`} className="text-primary-text hover:underline">
        {e.contact.name}
      </Link>,
    ]);
  if (e.signedDocument)
    links.push([
      'No Orvya',
      <Link
        key="d"
        to={`/app/documents/${e.signedDocument.id}/edit`}
        className="text-primary-text [overflow-wrap:anywhere] hover:underline"
      >
        {e.signedDocument.description}
      </Link>,
    ]);
  const summary: [ReactNode, ReactNode][] = [
    [
      'Origem',
      e.origin === 'ORVYA' ? `Orvya${e.createdBy?.name ? ` · ${e.createdBy.name}` : ''}` : 'Conta ODSign',
    ],
    ['Enviado em', e.sentAt ? dateTime(e.sentAt) : '—'],
  ];
  if (e.completedAt) summary.push(['Concluído em', dateTime(e.completedAt)]);
  if (inProgress(e.status) && e.expiresAt) summary.push(['Expira em', dateTime(e.expiresAt)]);
  if (signers > 0) summary.push(['Assinaturas', `${done} de ${signers}`]);

  return (
    <>
      <PageHeader
        title={e.subject}
        badges={
          <>
            <Badge tone={head.tone}>{head.text}</Badge>
            {e.deletedAt && <Badge tone="neutral">Excluído do Orvya</Badge>}
          </>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              De: <span className="text-primary-text">{e.sender.name ?? e.senderName ?? '—'}</span>
            </span>
            <span aria-hidden className="text-muted-foreground">
              |
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              ID {e.odsignId.slice(0, 8).toUpperCase()}…
              <CopyButton
                iconOnly
                text={e.odsignId}
                label="Copiar o identificador do envelope"
                message="Identificador copiado."
              />
            </span>
            {inProgress(e.status) && e.expiresAt && (
              <>
                <span aria-hidden className="text-muted-foreground">
                  |
                </span>
                <span>Expira em {date(e.expiresAt)}</span>
              </>
            )}
          </span>
        }
        actions={
          <>
            {main && (
              <Button
                variant={completed ? 'default' : 'outline'}
                icon={<Icon name={main.icon} />}
                onClick={main.run}
              >
                {main.label}
              </Button>
            )}
            <RowMenu items={actions.menu(e, { details: true, withPrimary: true })} label="Mais ações" />
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {e.deletedAt && (
          <Banner tone="gray" title="Envelope excluído do Orvya">
            {`Excluído em ${dateTime(e.deletedAt)}${e.deletedBy?.name ? ` por ${e.deletedBy.name}` : ''}. Fica nos Excluídos até ser restaurado; na conta ODSign, continua como está.`}
          </Banner>
        )}
        {e.stale && (
          <Banner
            tone="warning"
            title="Mostrando a última versão sincronizada"
            // Eliminado no ODSign (ou de outra conta): o Orvya só pode tirar a própria cópia da lista.
            action={
              e.missing && actions.canDelete(e) ? (
                <Button size="sm" variant="outline" onClick={() => void actions.remove(e)}>
                  Excluir do Orvya
                </Button>
              ) : undefined
            }
          >
            {e.staleReason}
            {e.lastSyncedAt ? ` Sincronizado em ${dateTime(e.lastSyncedAt)}.` : ''}
          </Banner>
        )}
        {inProgress(e.status) && (
          <Banner
            tone={expiringSoon ? 'warning' : 'info'}
            icon={expiringSoon ? undefined : <Icon name="clock" size="md" className="text-primary-text" />}
            title={e.waitingFor ? waitingText(e) : 'Aguardando os destinatários'}
          >
            <div className="flex w-full flex-col gap-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span>
                  {plural(done, 'assinatura concluída', 'assinaturas concluídas')} de {signers}
                  {expiringSoon && e.expiresAt ? ` · expira em ${dateTime(e.expiresAt)}` : ''}
                </span>
                <span className="text-muted-foreground tabular-nums">{e.progress}%</span>
              </div>
              <ProgressBar
                value={e.progress}
                label="Andamento das assinaturas"
                tone={expiringSoon ? 'warning' : 'primary'}
                className="w-full flex-none bg-(--alert-border)"
              />
            </div>
          </Banner>
        )}
        {e.status === 'completed' && (
          <Banner tone="success" title="Assinado por todos">
            {e.completedAt
              ? `Concluído em ${dateTime(e.completedAt)}.`
              : 'Todos os destinatários concluíram.'}
            {connected
              ? ' O documento assinado e as provas estão em Documentos.'
              : ' Reconecte a conta ODSign para abrir os documentos.'}
          </Banner>
        )}
        {e.status === 'expired' && (
          <Banner tone="warning" title="Envelope expirado">
            {e.expiresAt
              ? `Venceu em ${dateTime(e.expiresAt)} sem todas as assinaturas.`
              : 'Venceu sem todas as assinaturas.'}{' '}
            Para enviar de novo, use Copiar.
          </Banner>
        )}
        {e.status === 'voided' && (
          <Banner tone="warning" title="Envelope anulado">
            {e.voidReason ?? 'Os links de assinatura deixaram de funcionar.'} Para enviar de novo, use Copiar
            {actions.canDelete(e) ? '; para tirar da lista, Excluir em Mais ações.' : '.'}
          </Banner>
        )}
        {e.status === 'declined' && (
          <Banner tone="danger" title="Envelope recusado">
            {declined
              ? `${declined.name} recusou${declined.declineReason ? `: ${declined.declineReason}` : '.'}`
              : 'Um destinatário recusou e o envelope foi encerrado.'}
          </Banner>
        )}
        {e.status === 'correct' && (
          <Banner tone="warning" title="Envelope em correção">
            A correção foi aberta na conta ODSign, e ninguém assina até ela ser enviada por lá. Para desistir
            do envio, use Anular, em Mais ações.
          </Banner>
        )}
        {e.status === 'created' && !e.deletedAt && (
          <Banner
            tone="info"
            title="Rascunho no ODSign"
            action={
              actions.canDelete(e) && !e.missing ? (
                <Button size="sm" variant="outline" onClick={() => void actions.remove(e)}>
                  Excluir rascunho
                </Button>
              ) : undefined
            }
          >
            Ainda não saiu para ninguém. Use Enviar para mandá-lo aos destinatários.
          </Banner>
        )}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-4">
            <Tabs<Tab>
              idPrefix="odsign-envelope"
              ariaLabel="Seções do envelope"
              value={tab}
              onChange={setTab}
              items={[
                {
                  key: 'destinatarios',
                  label: `Destinatários (${e.recipients.length})`,
                  icon: <Icon name="users" />,
                },
                { key: 'detalhes', label: 'Detalhes', icon: <Icon name="info-circle" /> },
                { key: 'historico', label: 'Histórico', icon: <Icon name="history" /> },
              ]}
            />
            <TabPanel idPrefix="odsign-envelope" value={tab}>
              {tab === 'destinatarios' && <RecipientsTable e={e} />}
              {tab === 'detalhes' && <DetailsTab e={e} />}
              {tab === 'historico' &&
                (connected ? (
                  <HistoryTab e={e} />
                ) : (
                  <EmptyState
                    compact
                    illustration="history"
                    title="Histórico indisponível"
                    description="Reconecte a conta ODSign para consultar a trilha de auditoria."
                  />
                ))}
            </TabPanel>
          </div>

          <aside className="flex min-w-0 flex-col gap-4" aria-label="Documentos e resumo do envelope">
            <Card title="Documentos" icon={<Icon name="file-alt" />} flush>
              {completed ? (
                <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
                  <FileRow
                    label="Documento assinado"
                    detail={baseName}
                    fileName={docName}
                    action="view"
                    onClick={() => actions.view(e, 'signed')}
                  />
                  <FileRow
                    label="Documento original"
                    detail={baseName}
                    fileName={docName}
                    action="view"
                    onClick={() => actions.view(e, 'original')}
                  />
                  {showCertificate && (
                    <FileRow
                      label="Relatório"
                      detail="Provas de integridade"
                      fileName="relatorio.pdf"
                      action="view"
                      onClick={() => actions.view(e, 'certificate')}
                    />
                  )}
                  <FileRow
                    label="Trilha completa (.zip)"
                    detail="Assinado, original, comprovante e carimbo do tempo"
                    fileName="trilha.zip"
                    action="download"
                    onClick={downloadPackage}
                  />
                </ul>
              ) : (
                <>
                  <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
                    {e.documents.map((d, i) => (
                      <li key={d.id ?? i} className="flex items-center gap-3 px-4 py-3">
                        <span className="flex shrink-0">
                          <FileTypeIcon fileName={d.name} size="lg" />
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="text-sm font-medium [overflow-wrap:anywhere]">
                            {d.name.replace(/\.[a-z0-9]{1,5}$/i, '')}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {[d.pages ? `${d.pages} pág.` : null, d.size ? bytes(d.size) : null]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="m-0 border-t border-border px-4 py-3 text-xs text-muted-foreground">
                    {['declined', 'voided', 'expired'].includes(e.status)
                      ? 'Este envelope não terá documento assinado.'
                      : e.status === 'completed'
                        ? 'Reconecte a conta ODSign para abrir os documentos.'
                        : 'O documento assinado fica disponível aqui quando todos concluírem.'}
                  </p>
                </>
              )}
            </Card>
            {links.length > 0 && (
              <Card title="Vínculos" icon={<Icon name="link" />} flush>
                <StackedList items={links} />
              </Card>
            )}
            <Card title="Resumo" icon={<Icon name="info-circle" />} flush>
              <StackedList items={summary} />
            </Card>
          </aside>
        </div>
      </div>
      {actions.dialogs}
    </>
  );
}
