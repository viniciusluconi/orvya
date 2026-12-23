import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, COLUMN_WIDTH, EmptyState, Icon, Modal, Pagination, Table } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { usePerms } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { CHANNEL_LABEL, messageStatus, useMessages, type ContactMessage } from './api';
import { SendMessageModal } from './SendMessageModal';

/**
 * Mensagens enviadas ao cliente (e-mail e WhatsApp), na ficha do contato ou do processo. No processo, "Enviar mensagem"
 * escolhe entre as partes (`contacts`).
 */
export function MessagesTab({
  contactId,
  matterId,
  contacts,
}: {
  contactId?: string;
  matterId?: string;
  contacts?: { id: string; name: string }[];
}) {
  const perms = usePerms();
  const { query: list, rows, pagination } = useMessages(matterId ? { matterId } : { contactId });
  const [sending, setSending] = useState(false);
  const [open, setOpen] = useState<ContactMessage | null>(null);
  const canSend = !perms.readOnly && (!!contactId || (contacts?.length ?? 0) > 0);

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          E-mails e conversas de WhatsApp com o cliente, um por vez.
        </p>
        {canSend && (
          <Button icon={<Icon name="paper-plane" />} onClick={() => setSending(true)}>
            Enviar mensagem
          </Button>
        )}
      </div>
      {list.isError ? (
        <ErrorCard error={list.error} onRetry={() => list.refetch()} />
      ) : (
        <Table<ContactMessage>
          caption="Mensagens enviadas"
          rows={rows}
          loading={list.isLoading}
          rowKey={(m) => m.id}
          onRowClick={setOpen}
          columns={[
            {
              key: 'createdAt',
              header: 'Data',
              width: COLUMN_WIDTH.dateTime,
              render: (m) => dateTime(m.createdAt),
            },
            {
              key: 'message',
              header: 'Mensagem',
              width: COLUMN_WIDTH.primary,
              render: (m) => (
                <div className="flex min-w-0 items-start gap-2">
                  <Icon
                    name={m.channel === 'EMAIL' ? 'envelope' : 'whatsapp'}
                    aria-label={CHANNEL_LABEL[m.channel]}
                    role="img"
                  />
                  <div className="min-w-0">
                    {m.subject && <div className="truncate font-medium">{m.subject}</div>}
                    <div className="line-clamp-2 text-muted-foreground">{m.body}</div>
                  </div>
                </div>
              ),
            },
            {
              key: 'to',
              header: 'Para',
              render: (m) => (
                <div className="min-w-0">
                  {matterId && m.contact.name && <div className="truncate">{m.contact.name}</div>}
                  <div className="truncate text-muted-foreground">{m.toAddress}</div>
                </div>
              ),
            },
            ...(matterId
              ? []
              : [
                  {
                    key: 'matter',
                    header: 'Processo',
                    render: (m: ContactMessage) =>
                      m.matter ? (
                        <Link
                          to={`/app/matters/${m.matter.id}`}
                          className="truncate hover:underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {m.matter.title}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      ),
                  },
                ]),
            { key: 'sentBy', header: 'Por', render: (m) => m.sentBy.name ?? '—' },
            {
              key: 'status',
              header: 'Situação',
              render: (m) => (
                <Badge tone={messageStatus(m.status).tone}>{messageStatus(m.status).label}</Badge>
              ),
            },
          ]}
          empty={
            <EmptyState
              compact
              illustration="inbox"
              title="Nenhuma mensagem enviada"
              description="Envie e-mails ou abra conversas de WhatsApp com o cliente por aqui."
            />
          }
        />
      )}
      <Pagination {...pagination} />
      {sending && (
        <SendMessageModal
          contactId={contactId}
          contacts={contacts}
          matterId={matterId}
          onClose={() => setSending(false)}
        />
      )}
      {open && (
        <Modal open onClose={() => setOpen(null)} title={open.subject ?? CHANNEL_LABEL[open.channel]}>
          <p className="mb-3 text-sm text-muted-foreground">
            {CHANNEL_LABEL[open.channel]} para {open.contact.name ?? open.toAddress} ({open.toAddress}) em{' '}
            {dateTime(open.createdAt)}
            {open.sentBy.name ? ` por ${open.sentBy.name}` : ''}.
          </p>
          <p className="text-sm whitespace-pre-wrap">{open.body}</p>
        </Modal>
      )}
    </>
  );
}
