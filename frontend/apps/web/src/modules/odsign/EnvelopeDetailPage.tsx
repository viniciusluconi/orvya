import { useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Avatar, BackLink, Badge, Banner, BulkBar, Button, Card, COLUMN_WIDTH, DescriptionList, EmptyState, Icon, IconButton, PageHeader, RowMenu,
  Spinner, Table, TabPanel, Tabs, Tooltip, useToast, type BadgeTone,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { api } from '@/lib/api';
import { copyText } from '@/lib/clipboard';
import { bytes, date, dateTime, time } from '@/lib/format';
import { usePerms } from '@/lib/auth';
import { downloadEnvelopeFile, useOdsignConnection, type AuditEvent, type EnvelopeDetail, type EnvelopeRecipient, type Proof } from './api';
import { AUTH_METHOD_ICON, authMethod, CHANNEL_ICON, channel, DOWNLOADS, formatPhone, SOURCE_LABEL, STATUS_LABEL, STATUS_TONE } from './labels';
import { DateTimeCell, inProgress, OdsignAppLink, waitingText } from './parts';
import { useEnvelopeActions } from './useEnvelopeActions';

type Tab = 'destinatarios' | 'detalhes' | 'historico';
const TABS: Tab[] = ['destinatarios', 'detalhes', 'historico'];
/** Data e hora como nos selos do app do ODSign: 11/11/2026 | 15:10. */
const stamp = (iso: string | null) => (iso ? `${date(iso)} | ${time(iso)}` : '');

/** Situação do envelope no topo dos detalhes, como "Aguardando outras pessoas" do app do ODSign. */
function headline(e: EnvelopeDetail): { text: string; tone: BadgeTone } {
  if (inProgress(e.status)) return { text: e.waitingFor === 'me' ? 'É necessário assinar' : 'Aguardando outras pessoas', tone: 'info' };
  return { text: e.statusLabel || STATUS_LABEL[e.status], tone: STATUS_TONE[e.status] ?? 'neutral' };
}

/** Situação de cada destinatário, com a data, como a aba Destinatários do app do ODSign. */
function recipientStatus(r: EnvelopeRecipient): { text: string; tone: BadgeTone } {
  switch (r.status) {
    case 'signed': return { text: `${r.type === 'viewer' ? 'Visualizado' : 'Assinado'} em ${stamp(r.signedAt)}`, tone: 'success' };
    case 'completed': return { text: `Cópia entregue${r.signedAt ? ` em ${stamp(r.signedAt)}` : ''}`, tone: 'success' };
    case 'declined': return { text: `Recusou em ${stamp(r.declinedAt)}`, tone: 'danger' };
    case 'delivered': return { text: `Visualizou em ${stamp(r.deliveredAt)}`, tone: 'info' };
    case 'sent': return { text: r.sentAt ? `Enviado em ${stamp(r.sentAt)}` : 'Enviado', tone: 'neutral' };
    default: return { text: r.statusLabel ?? 'Aguardando a vez', tone: 'neutral' };
  }
}

function RecipientRow({ r, e }: { r: EnvelopeRecipient; e: EnvelopeDetail }) {
  const status = recipientStatus(r);
  const method = authMethod(r.authMethod);
  const via = channel(r.channel);
  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start">
      <Avatar name={r.name} decorative />
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-base font-medium">{r.name}</span>
          {e.signingOrder && <Badge tone="neutral">Ordem {r.routingOrder}</Badge>}
          {r.current && <Badge tone="primary">Atual</Badge>}
          {r.type !== 'signer' && <span className="text-muted-foreground">{r.typeLabel}</span>}
        </span>
        {r.phone && r.channel !== 'email' ? (
          <span className="flex items-center gap-1.5"><Icon name={r.channel ? CHANNEL_ICON[r.channel] : 'sms'} size="xs" aria-hidden />{formatPhone(r.phone)}<span className="text-xs text-muted-foreground">{via?.label}</span></span>
        ) : r.email ? (
          <span className="flex items-center gap-1.5"><Icon name="mail" size="xs" aria-hidden />{r.email}</span>
        ) : null}
        {r.authMethod && (
          <span className="flex flex-wrap items-center gap-1.5">
            <Icon name={r.authMethod ? AUTH_METHOD_ICON[r.authMethod] : 'verified_user'} size="xs" aria-hidden />
            {r.authLabel ?? method?.label}
            {(r.authMethod === 'document' || r.authMethod === 'selfie') && <OdsignAppLink url={e.appUrl}>Ver documento pessoal no ODSign</OdsignAppLink>}
            {r.authMethod && r.phone && r.channel === 'email' && (r.authMethod === 'sms' || r.authMethod === 'whatsapp') && <span className="text-muted-foreground">· {formatPhone(r.phone)}</span>}
          </span>
        )}
        {(r.smsAuth || r.whatsappAuth || r.hasAccessCode) && (
          <span className="text-xs text-muted-foreground">
            {[r.hasAccessCode && 'Código de acesso para abrir', r.smsAuth && 'código por SMS para abrir', r.whatsappAuth && 'código pelo WhatsApp para abrir'].filter(Boolean).join(' · ')}
          </span>
        )}
        {r.taxId && <span className="text-xs text-muted-foreground">CPF/CNPJ informado: {r.taxId}</span>}
        {r.requireTaxId && !r.taxId && r.status !== 'signed' && <span className="text-xs text-muted-foreground">Vai informar o CPF ou o CNPJ antes de assinar</span>}
        {r.declineReason && <span className="text-destructive">Motivo da recusa: {r.declineReason}</span>}
        {r.privateMessage && <span className="text-xs text-muted-foreground">Mensagem privada: {r.privateMessage}</span>}
        {r.contact && (
          <span className="flex items-center gap-1.5 text-xs">
            <Icon name="person" size="xs" aria-hidden />
            <Link to={`/app/contacts/${r.contact.id}/data`} className="text-primary-text hover:underline">{r.contact.name}</Link>
          </span>
        )}
      </div>
      <span className="shrink-0"><Badge tone={status.tone}>{status.text}</Badge></span>
    </li>
  );
}

function ProofBadge({ proof }: { proof: Proof | null }) {
  if (!proof) return <span className="text-sm text-muted-foreground">Não emitido</span>;
  if (proof.issued) return <Badge tone="success">{stamp(proof.issuedAt)}</Badge>;
  return proof.status === 'failed' ? <Badge tone="danger">Falhou</Badge> : <Badge tone="warning">Pendente</Badge>;
}

const eventKey = (ev: AuditEvent) => String(ev.id ?? `${ev.action}-${ev.createdAt}`);
/** Colunas do evento em texto, na ordem da tabela (cópia e CSV). */
const eventCells = (ev: AuditEvent) => [
  ev.createdAt ? dateTime(ev.createdAt) : '', ev.actionLabel ?? ev.action ?? '', ev.description ?? '', ev.actorName ?? '', ev.actorEmail ?? '',
  SOURCE_LABEL[ev.source ?? ''] ?? ev.source ?? '', ev.ip ?? '',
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
    queryFn: ({ signal }) => api.get<{ items: AuditEvent[] }>(`/odsign/envelopes/${e.id}/events`, undefined, { signal }),
  });
  const rows = events.data?.items ?? [];
  const [selected, setSelected] = useState<string[]>([]);
  // A trilha de auditoria não muda pelo Orvya: em lote, os eventos escolhidos são copiados ou exportados.
  const chosen = rows.filter((ev) => selected.includes(eventKey(ev)));
  const copyEvents = () => void copyText(
    chosen.map((ev) => eventCells(ev).filter(Boolean).join(' · ')).join('\n'), toast, chosen.length === 1 ? 'Evento copiado.' : `${chosen.length} eventos copiados.`,
  );
  const exportEvents = () => {
    const header = ['Data e hora', 'Ação', 'Atividade', 'Usuário', 'E-mail', 'Origem', 'IP'];
    const csv = `﻿${[header, ...chosen.map(eventCells)].map((cells) => cells.map(csvCell).join(';')).join('\r\n')}`;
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
      <p className="m-0 text-sm text-muted-foreground">Trilha de auditoria do ODSign: cada ação no envelope, com data, hora, origem e IP. É o mesmo log da trilha de assinaturas do documento assinado.</p>
      <BulkBar
        count={chosen.length}
        onClear={() => setSelected([])}
        actions={[
          { label: 'Copiar eventos', icon: <Icon name="content_copy" />, onClick: copyEvents },
          { label: 'Exportar CSV', icon: <Icon name="download" />, onClick: exportEvents },
        ]}
      />
      <Table<AuditEvent>
        caption="Histórico do envelope"
        rows={rows}
        rowKey={eventKey}
        getRowLabel={(ev) => [ev.createdAt ? dateTime(ev.createdAt) : '', ev.actionLabel ?? ev.action ?? 'evento'].filter(Boolean).join(' · ')}
        selectable={!events.isLoading && rows.length > 0}
        selected={selected}
        onSelectedChange={setSelected}
        loading={events.isLoading}
        error={events.isError ? <ErrorCard error={events.error} onRetry={() => events.refetch()} /> : undefined}
        columns={[
          { key: 'at', header: 'Data e hora', width: COLUMN_WIDTH.dateTime, render: (ev) => <DateTimeCell value={ev.createdAt} /> },
          // Ação mais estreita: a caixa de seleção não pode tirar espaço da Atividade.
          { key: 'action', header: 'Ação', width: 128, render: (ev) => ev.actionLabel ?? ev.action },
          { key: 'description', header: 'Atividade', render: (ev) => ev.description },
          { key: 'actor', header: 'Usuário', width: COLUMN_WIDTH.person, render: (ev) => <span className="flex flex-col"><span>{ev.actorName}</span>{ev.actorEmail && <span className="text-xs text-muted-foreground">{ev.actorEmail}</span>}</span> },
          { key: 'source', header: 'Origem e IP', width: 168, hideBelow: 'lg', render: (ev) => <span className="flex flex-col"><span>{SOURCE_LABEL[ev.source ?? ''] ?? ev.source}</span>{ev.ip && <span className="text-xs text-muted-foreground tabular-nums">{ev.ip}</span>}</span> },
        ]}
        empty={<EmptyState compact illustration="history" title="Nenhum evento registrado" />}
      />
    </div>
  );
}

function DetailsTab({ e }: { e: EnvelopeDetail }) {
  const toast = useToast();
  const copyId = () => void copyText(e.odsignId, toast, 'Identificador copiado.');
  const items: [ReactNode, ReactNode][] = [
    ['Assunto', e.subject],
    ['Identificador', <span key="id" className="inline-flex items-center gap-1 break-all tabular-nums">{e.odsignId}<IconButton label="Copiar o identificador" variant="ghost" size="icon-xs" onClick={copyId}><Icon name="content_copy" /></IconButton></span>],
    ['Remetente', [e.sender.name, e.sender.email].filter(Boolean).join(' · ') || '—'],
    ['Origem', e.origin === 'ORVYA' ? `Enviado pelo Orvya${e.createdBy?.name ? ` por ${e.createdBy.name}` : ''}` : 'Importado da conta ODSign'],
    ['Criado em', e.createdAt ? dateTime(e.createdAt) : '—'],
    ['Enviado em', e.sentAt ? dateTime(e.sentAt) : '—'],
    ['Última alteração', dateTime(e.updatedAt)],
  ];
  if (e.completedAt) items.push(['Concluído em', dateTime(e.completedAt)]);
  if (e.voidedAt) items.push(['Anulado em', dateTime(e.voidedAt)]);
  if (e.declinedAt) items.push(['Recusado em', dateTime(e.declinedAt)]);
  if (e.expiresAt) items.push(['Expira em', dateTime(e.expiresAt)]);
  items.push(
    ['Ordem de assinatura', e.signingOrder ? `Sim (na vez: ordem ${e.currentRoutingOrder})` : 'Não: todos recebem ao mesmo tempo'],
    ['Lembretes', e.reminders.enabled ? `A partir de ${e.reminders.delayDays ?? '—'} dia(s), a cada ${e.reminders.frequencyDays ?? '—'} dia(s)` : 'Desligados'],
    ['Validade', e.expiration.enabled ? `${e.expiration.afterDays ?? '—'} dias (aviso ${e.expiration.warnDays ?? '—'} dia(s) antes)` : 'Sem validade'],
  );
  if (e.voidReason) items.push(['Motivo da anulação', e.voidReason]);
  if (e.message) items.push(['Mensagem', <span key="msg" className="whitespace-pre-line">{e.message}</span>]);
  if (e.originalSha256) items.push(['SHA-256 do original', <code key="o" className="break-all text-xs">{e.originalSha256}</code>]);
  if (e.finalSha256) {
    items.push(['SHA-256 do documento assinado', (
      <span key="f" className="flex flex-col gap-1">
        <code className="break-all text-xs">{e.finalSha256}</code>
        <OdsignAppLink url="https://app.odsign.com.br/verificar">Verificar a autenticidade</OdsignAppLink>
      </span>
    )]);
  }
  const proof = (label: string, p: Proof | null) => [label, p ? (
    <span key={label} className="flex flex-col gap-1">
      <span><ProofBadge proof={p} /></span>
      {p.authority && <span className="text-xs text-muted-foreground">{p.authority}{p.issuerName ? ` · ${p.issuerName}` : ''}</span>}
      {p.serial && <span className="text-xs text-muted-foreground">Série {p.serial}</span>}
      {p.lastError && <span className="text-xs text-destructive">{p.lastError}</span>}
      {p.status === 'pending' && p.nextAttemptAt && <span className="text-xs text-muted-foreground">Próxima tentativa em {dateTime(p.nextAttemptAt)}</span>}
    </span>
  ) : 'Não emitido'] as [ReactNode, ReactNode];
  if (e.status === 'completed') items.push(proof('Carimbo do tempo (FreeTSA)', e.proofs.timestamp), proof('Selo ICP-Brasil', e.proofs.seal));
  return <div id="detalhes-envelope"><DescriptionList items={items} /></div>;
}

/** ODSign › Envelope: detalhes conferidos no ODSign a cada abertura, no formato da tela de detalhes do app do ODSign. */
export default function EnvelopeDetailPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const qc = useQueryClient();
  const perms = usePerms();
  const connection = useOdsignConnection();
  const connected = !!connection.data?.connected;
  const tab: Tab = TABS.includes(params.get('aba') as Tab) ? (params.get('aba') as Tab) : 'destinatarios';
  const setTab = (next: Tab) => setParams((p) => { const n = new URLSearchParams(p); if (next === 'destinatarios') n.delete('aba'); else n.set('aba', next); return n; }, { replace: true });
  const key = ['odsign', 'envelope', id];
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => api.get<EnvelopeDetail>(`/odsign/envelopes/${id}`, undefined, { signal }) });
  const actions = useEnvelopeActions({ connected, onChanged: (data) => qc.setQueryData(key, data) });

  if (query.isLoading) return <Spinner />;
  if (query.isError || !query.data) return <ErrorCard error={query.error} onRetry={() => query.refetch()} />;
  const e = query.data;
  const head = headline(e);
  const main = actions.primary(e);
  const declined = e.recipients.find((r) => r.status === 'declined');
  const docName = e.documents[0]?.name ?? e.subject;

  return (
    <>
      <PageHeader
        back={<BackLink to="/app/odsign" label="Envelopes" />}
        title={e.subject}
        badges={<Badge tone={head.tone}>{head.text}</Badge>}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>De: <span className="text-primary-text">{e.sender.name ?? e.senderName ?? '—'}</span></span>
            <span aria-hidden className="text-muted-foreground">|</span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              ID {e.odsignId.slice(0, 8).toUpperCase()}…
              <IconButton label="Copiar o identificador do envelope" variant="ghost" size="icon-xs" onClick={() => void copyText(e.odsignId, toast, 'Identificador copiado.')}><Icon name="content_copy" /></IconButton>
            </span>
            {inProgress(e.status) && e.expiresAt && <><span aria-hidden className="text-muted-foreground">|</span><span>Expira em {date(e.expiresAt)}</span></>}
          </span>
        }
        actions={
          <>
            {main && <Button variant={main.label === 'Assinar' ? 'default' : 'outline'} icon={<Icon name={main.icon} />} onClick={main.run}>{main.label}</Button>}
            <RowMenu items={actions.menu(e, { details: true })} label="Mais ações" />
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {e.stale && <Banner tone="warning" title="Mostrando a última versão sincronizada">{e.staleReason}{e.lastSyncedAt ? ` Sincronizado em ${dateTime(e.lastSyncedAt)}.` : ''}</Banner>}
        {e.status === 'voided' && <Banner tone="gray" title="Envelope anulado">{e.voidReason ?? 'Os links de assinatura deixaram de funcionar.'} Para enviar de novo, use Copiar.</Banner>}
        {e.status === 'declined' && <Banner tone="danger" title="Envelope recusado">{declined ? `${declined.name} recusou${declined.declineReason ? `: ${declined.declineReason}` : '.'}` : 'Um destinatário recusou e o envelope foi encerrado.'}</Banner>}
        {e.status === 'correct' && <Banner tone="warning" title="Envelope em correção">Ninguém assina até as correções serem enviadas pelo app do ODSign. <OdsignAppLink url={e.appUrl}>Continuar a correção</OdsignAppLink></Banner>}
        {e.status === 'created' && <Banner tone="info" title="Rascunho no ODSign">O rascunho não saiu para ninguém e não conta no limite mensal. Envie por aqui ou complete no app do ODSign. <OdsignAppLink url={e.appUrl}>Editar no ODSign</OdsignAppLink></Banner>}
        {inProgress(e.status) && e.waitingFor && <p className="m-0 text-sm text-muted-foreground">{waitingText(e)} · {e.progress}% concluído</p>}

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex min-w-0 flex-col gap-4">
            <Tabs<Tab>
              idPrefix="odsign-envelope"
              ariaLabel="Seções do envelope"
              value={tab}
              onChange={setTab}
              items={[
                { key: 'destinatarios', label: `Destinatários (${e.recipients.length})` },
                { key: 'detalhes', label: 'Detalhes' },
                { key: 'historico', label: 'Histórico' },
              ]}
            />
            <TabPanel idPrefix="odsign-envelope" value={tab}>
              {tab === 'destinatarios' && (
                <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
                  {e.recipients.map((r, i) => <RecipientRow key={r.id ?? i} r={r} e={e} />)}
                </ul>
              )}
              {tab === 'detalhes' && <DetailsTab e={e} />}
              {tab === 'historico' && (connected ? <HistoryTab e={e} /> : <EmptyState compact illustration="history" title="Histórico indisponível" description="Reconecte a conta ODSign para consultar a trilha de auditoria." />)}
            </TabPanel>
          </div>

          <aside className="flex flex-col gap-6" aria-label="Documentos, provas e vínculos">
            <section aria-label="Documentos" className="flex flex-col gap-3">
              <h2 className="m-0 font-heading text-lg font-semibold">Documentos</h2>
              {e.status === 'completed' && connected ? (
                <ul className="m-0 flex list-none flex-col divide-y divide-border rounded-xl border border-border p-0">
                  {DOWNLOADS.filter((d) => d.kind !== 'certificate' || e.hasCertificate || e.proofs.package).map((d) => (
                    <li key={d.kind} className="flex gap-3 p-3">
                      <Icon name="download" size="md" className="mt-0.5 text-muted-foreground" aria-hidden />
                      <span className="flex min-w-0 flex-col gap-0.5 text-sm">
                        <button type="button" className="cursor-pointer self-start bg-transparent p-0 text-left text-primary-text hover:underline" onClick={() => void toast.promise(downloadEnvelopeFile(e.id, d.kind, `${e.subject}${d.suffix}`), { loading: 'Baixando do ODSign…', success: `${d.label} baixado.` }).catch(() => undefined)}>
                          {d.label}
                        </button>
                        {(d.kind === 'signed' || d.kind === 'original') && <span className="flex items-center gap-1 text-xs font-medium"><FileTypeIcon fileName={docName} size="xs" />{docName}</span>}
                        <span className="text-xs text-muted-foreground">{d.hint}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="flex flex-col gap-2 rounded-xl border border-border p-3 text-sm">
                  {e.documents.map((d, i) => (
                    <span key={d.id ?? i} className="flex items-center gap-2">
                      <FileTypeIcon fileName={d.name} size="sm" />
                      <span className="min-w-0 flex-1 truncate">{d.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{[d.pages ? `${d.pages} pág.` : null, d.size ? bytes(d.size) : null].filter(Boolean).join(' · ')}</span>
                    </span>
                  ))}
                  <span className="text-xs text-muted-foreground">
                    {['declined', 'voided', 'expired'].includes(e.status) ? 'Envelopes recusados, anulados ou expirados não chegam a ter o documento assinado.' : 'Ainda não concluído: o documento assinado fica disponível quando todos concluírem.'}
                  </span>
                </div>
              )}
            </section>

            {e.status === 'completed' && (
              <section aria-label="Provas" className="flex flex-col gap-2">
                <h2 className="m-0 font-heading text-lg font-semibold">Provas</h2>
                <div className="flex items-center justify-between gap-2 text-sm"><span>Carimbo FreeTSA</span><ProofBadge proof={e.proofs.timestamp} /></div>
                <div className="flex items-center justify-between gap-2 text-sm"><span>Selo ICP-Brasil</span><ProofBadge proof={e.proofs.seal} /></div>
                <Button variant="link" className="self-start px-0" onClick={() => setTab('detalhes')}>Ver detalhes</Button>
              </section>
            )}

            <Card title="No Orvya" compact action={!perms.readOnly ? <Button variant="link" size="sm" onClick={() => void actions.openLink(e)}>Vincular</Button> : undefined}>
              <dl className="m-0 flex flex-col gap-3 text-sm">
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-muted-foreground">Contato</dt>
                  <dd className="m-0">{e.contact ? <Link to={`/app/contacts/${e.contact.id}/data`} className="text-primary-text hover:underline">{e.contact.name}</Link> : 'Nenhum'}</dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-muted-foreground">Processo ou caso</dt>
                  <dd className="m-0">{e.matter ? <Link to={`/app/matters/${e.matter.id}`} className="text-primary-text hover:underline">{e.matter.title}</Link> : e.matterRestricted ? 'Processo restrito' : 'Nenhum'}</dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-muted-foreground">Documento assinado no Orvya</dt>
                  <dd className="m-0">
                    {e.signedDocument ? (
                      <Link to={`/app/documents/${e.signedDocument.id}/edit`} className="text-primary-text hover:underline">{e.signedDocument.description}</Link>
                    ) : e.status === 'completed' ? (
                      <Button variant="outline" size="xs" icon={<Icon name="archive" />} disabled={!connected || perms.readOnly} onClick={() => void actions.archive(e)}>Salvar nos documentos</Button>
                    ) : (
                      <Tooltip content="Com um contato ou um processo vinculado, o documento assinado é guardado neles na conclusão.">
                        <span className="text-muted-foreground">{e.autoArchive ? 'Guardado automaticamente na conclusão' : 'Guardar manualmente na conclusão'}</span>
                      </Tooltip>
                    )}
                  </dd>
                </div>
              </dl>
            </Card>
          </aside>
        </div>
      </div>
      {actions.dialogs}
    </>
  );
}
