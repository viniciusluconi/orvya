import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  DateInput,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Modal,
  RowMenu,
  Skeleton,
  Table,
  Textarea,
  TextInput,
  useConfirm,
  useToast,
  type MenuItem,
  COLUMN_WIDTH,
  ModalActions,
} from '@orvya/ui';
import { formatBRL, formatCpfCnpj } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { date, todayIso } from '@/lib/format';
import { useOpenRecord } from '@/modules/captain/assistant/pageContext';
import type { ChargeRow } from '../api';
import {
  efiDateTime,
  openExternal,
  useCarnet,
  useChargeDetail,
  whatsAppLink,
  type CarnetDetail,
  type ChargeDetail,
  type HistoryEntry,
  type ChargeItem,
  type ProviderCustomer,
} from './api';

// Painel da Efí no Orvya: carnê (parcelas, histórico, itens, anotações) e cobrança/parcela, com as ações do provedor.

export type EfiView = { type: 'carnet'; id: string } | { type: 'charge'; id: string; fromCarnet?: string };
export interface ReplicateTemplate {
  billingType: string;
  value: string;
  installmentCount: number;
  description: string | null;
}

const GROUP_TONE: Record<string, 'success' | 'danger' | 'info' | 'neutral' | 'warning'> = {
  RECEIVED: 'success',
  CONFIRMED: 'success',
  PENDING: 'info',
  OVERDUE: 'danger',
};
const CARNET_TONE: Record<string, 'success' | 'danger' | 'info' | 'neutral'> = {
  UP_TO_DATE: 'info',
  OVERDUE: 'danger',
  PAID: 'success',
  CANCELED: 'neutral',
};
const OPEN = new Set(['PENDING', 'OVERDUE']);

export function chargeStatusBadge(r: Pick<ChargeRow, 'group' | 'statusLabel' | 'status'>, canceled = false) {
  if (canceled)
    return (
      <Badge tone="neutral" pill>
        Cancelada
      </Badge>
    );
  return (
    <Badge tone={(r.group && GROUP_TONE[r.group]) || 'neutral'} pill>
      {r.statusLabel}
    </Badge>
  );
}
export function carnetStatusBadge(status: string, label: string) {
  return (
    <Badge tone={CARNET_TONE[status] ?? 'neutral'} pill>
      {label}
    </Badge>
  );
}

const typeLabel = (r: ChargeRow) =>
  r.billingType === 'CREDIT_CARD'
    ? 'Link de pagamento'
    : r.billingType === 'CARNET'
      ? 'Boleto (carnê)'
      : 'Boleto';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-base">{title}</h3>
      {children}
    </section>
  );
}
function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="truncate text-sm">{children || '—'}</div>
    </div>
  );
}
function Summary({ items, value }: { items: [string, ReactNode][]; value: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-muted/40 p-4">
      <div className="flex flex-wrap gap-8">
        {items.map(([l, v]) => (
          <Info key={l} label={l}>
            {v}
          </Info>
        ))}
      </div>
      <div className="font-heading text-3xl font-semibold whitespace-nowrap tabular-nums max-sm:text-2xl">
        {formatBRL(value)}
      </div>
    </div>
  );
}
function Customer({ c, type, createdAt }: { c: ProviderCustomer; type: string; createdAt: string | null }) {
  return (
    <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <Section title="Dados da cobrança">
        <Info label="Tipo">{type}</Info>
        <Info label="Emitido em">{efiDateTime(createdAt).split(' - ')[0]}</Info>
        <Info label="Criado via">Orvya</Info>
      </Section>
      <Section title="Dados do cliente">
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <Info label="Nome">{c.name}</Info>
          <Info label={c.document && c.document.length === 14 ? 'CNPJ' : 'CPF'}>
            {c.document ? formatCpfCnpj(c.document) : null}
          </Info>
          <Info label="Telefone">{c.phone}</Info>
          <Info label="E-mail">{c.email}</Info>
          <Info label="Endereço">{c.address}</Info>
        </div>
      </Section>
    </div>
  );
}
function History({ rows }: { rows: HistoryEntry[] }) {
  return (
    <Section title="Histórico">
      <Table
        caption="Histórico"
        rowKey={(r) => `${r.at}-${r.message}`}
        rows={rows}
        columns={[
          {
            key: 'at',
            header: 'Data e hora',
            width: COLUMN_WIDTH.dateTime,
            render: (r) => <span className="whitespace-nowrap">{efiDateTime(r.at)}</span>,
          },
          { key: 'msg', header: 'Ação', render: (r) => r.message },
        ]}
        empty={<EmptyState compact illustration="history" title="Nenhum evento registrado" />}
      />
    </Section>
  );
}
function Items({ rows, total }: { rows: ChargeItem[]; total: string }) {
  return (
    <Section title="Itens de cobrança">
      <Table
        caption="Itens de cobrança"
        rowKey={(r) => r.name}
        rows={rows}
        columns={[
          { key: 'n', header: 'Descrição', render: (r) => r.name },
          {
            key: 'v',
            header: 'Valor unitário',
            width: COLUMN_WIDTH.money,
            render: (r) => <span className="whitespace-nowrap">{formatBRL(r.value)}</span>,
          },
          { key: 'a', header: 'Quant.', width: COLUMN_WIDTH.number, render: (r) => r.amount },
          {
            key: 's',
            header: 'Subtotal',
            width: COLUMN_WIDTH.money,
            render: (r) => <strong className="whitespace-nowrap">{formatBRL(r.value * r.amount)}</strong>,
          },
        ]}
      />
      <div className="flex justify-end gap-6 text-sm">
        <span className="font-normal">Valor total</span>
        <strong className="whitespace-nowrap">{formatBRL(total)}</strong>
      </div>
    </Section>
  );
}
function Notes({ onSave, saving }: { onSave: (text: string) => Promise<unknown>; saving: boolean }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  return (
    <Section title="Anotações">
      {open ? (
        <div className="flex flex-col gap-2">
          <Field
            label="Anotação"
            htmlFor="efi-note"
            hint="Fica registrada no histórico da cobrança na Efí."
            counter={{ value: text.length, max: 255 }}
          >
            <Textarea
              id="efi-note"
              rows={3}
              maxLength={255}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="cancel" onClick={() => (setOpen(false), setText(''))}>
              Cancelar
            </Button>
            <Button
              loading={saving}
              disabled={!text.trim()}
              onClick={() =>
                onSave(text.trim()).then(
                  () => (setOpen(false), setText('')),
                  () => undefined,
                )
              }
            >
              Salvar anotação
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button variant="outline" onClick={() => setOpen(true)}>
            Adicionar anotação
          </Button>
        </div>
      )}
    </Section>
  );
}

function DetailActions({ items, label }: { items: MenuItem[]; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {items
        .filter((item) => !item.hidden && item.onClick)
        .map((item) => (
          <Button
            key={String(item.label)}
            variant="ghost"
            size="xs"
            disabled={item.disabled}
            onClick={item.onClick}
            className={item.danger ? 'text-destructive hover:text-destructive' : undefined}
          >
            {item.label}
          </Button>
        ))}
    </div>
  );
}

/** Ações de uma cobrança/parcela (as mesmas do painel da Efí). */
export function useChargeActions(accountId: string, onChanged?: () => void) {
  const { readOnly } = usePerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [dueDateFor, setDueDateFor] = useState<ChargeRow | null>(null);
  const [emailFor, setEmailFor] = useState<{ path: string; email: string | null } | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['financial', 'charges'] });
    onChanged?.();
  };
  const settle = useMutation({
    mutationFn: (r: ChargeRow) =>
      api.post(`/financial/charges/${encodeURIComponent(r.id)}/settle`, { accountId }),
    onMutate: () => toast.loading('Registrando a baixa da cobrança…'),
    onSuccess: (_r, _v, id) => (toast.success('Cobrança marcada como paga.', { id }), refresh()),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const cancel = useMutation({
    mutationFn: (r: ChargeRow) =>
      api.del(`/financial/charges/${encodeURIComponent(r.id)}?accountId=${encodeURIComponent(accountId)}`),
    onMutate: () => toast.loading('Cancelando cobrança…'),
    onSuccess: (_r, _v, id) => (toast.success('Cobrança cancelada.', { id }), refresh()),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const items = (
    r: ChargeRow,
    links: { view: string | null; pdf: string | null },
    customer: ProviderCustomer | null,
    extra: { detail?: () => void; parcel?: boolean } = {},
  ): MenuItem[] => {
    const open = OPEN.has(r.status);
    const name = extra.parcel ? 'parcela' : 'cobrança';
    const shareText = `Olá! Segue o link para pagamento (${formatBRL(r.value)}, vencimento ${date(r.dueDate)}): ${links.view ?? links.pdf ?? ''}`;
    return [
      {
        label: 'Marcar como pago',
        icon: <Icon name="check-circle" />,
        hidden: readOnly || !open,
        onClick: async () => {
          if (
            await confirm({
              title: 'Marcar como paga?',
              message: 'A Efí registra a baixa manual; nenhum valor é movimentado na conta Efí.',
              confirmLabel: 'Marcar como paga',
            })
          )
            settle.mutate(r);
        },
      },
      {
        label: 'Alterar vencimento',
        icon: <Icon name="calendar-alt" />,
        hidden: readOnly || !open,
        onClick: () => setDueDateFor(r),
      },
      {
        label: `Cancelar ${name}`,
        icon: <Icon name="times-circle" />,
        danger: true,
        hidden: readOnly || !open,
        onClick: async () => {
          if (
            await confirm({
              title: `Cancelar ${name}?`,
              message: 'O boleto deixa de valer. Um boleto já impresso ainda pode ser pago.',
              confirmLabel: `Cancelar ${name}`,
              danger: true,
            })
          )
            cancel.mutate(r);
        },
      },
      { separator: true },
      { label: 'Detalhar', icon: <Icon name="search" />, hidden: !extra.detail, onClick: extra.detail },
      {
        label: extra.parcel
          ? 'Visualizar carnê digital'
          : r.billingType === 'CREDIT_CARD'
            ? 'Abrir link de pagamento'
            : 'Visualizar boleto',
        icon: <Icon name="external-link" />,
        disabled: !links.view,
        onClick: () => openExternal(links.view),
      },
      {
        label: 'Baixar PDF',
        icon: <Icon name="file-alt" />,
        disabled: !links.pdf,
        onClick: () => openExternal(links.pdf),
      },
      { separator: true },
      { group: 'Compartilhar' },
      {
        label: 'Enviar por e-mail',
        icon: <Icon name="envelope" />,
        hidden: readOnly || !open || r.billingType === 'CREDIT_CARD',
        onClick: () =>
          setEmailFor({
            path: `/financial/charges/${encodeURIComponent(r.id)}/resend`,
            email: customer?.email ?? r.customerEmail,
          }),
      },
      {
        label: 'Compartilhar por WhatsApp',
        icon: <Icon name="comment-alt" />,
        disabled: !links.view && !links.pdf,
        onClick: () => openExternal(whatsAppLink(customer?.phone ?? null, shareText)),
      },
    ];
  };
  const dialogs = (
    <>
      {dueDateFor && (
        <DueDateDialog
          accountId={accountId}
          charge={dueDateFor}
          onClose={() => setDueDateFor(null)}
          onSaved={refresh}
        />
      )}
      {emailFor && (
        <EmailDialog
          accountId={accountId}
          path={emailFor.path}
          initial={emailFor.email}
          onClose={() => setEmailFor(null)}
        />
      )}
    </>
  );
  return { items, dialogs, setEmailFor, busy: settle.isPending || cancel.isPending };
}

function DueDateDialog({
  accountId,
  charge,
  onClose,
  onSaved,
}: {
  accountId: string;
  charge: ChargeRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [value, setValue] = useState<string | null>(null);
  const tooSoon = !!value && value <= todayIso();
  const m = useMutation({
    mutationFn: () =>
      api.post(`/financial/charges/${encodeURIComponent(charge.id)}/due-date`, { accountId, dueDate: value }),
    onMutate: () => toast.loading('Alterando vencimento…'),
    onSuccess: (_r, _v, id) => (toast.success('Vencimento alterado.', { id }), onSaved(), onClose()),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="Alterar vencimento"
      size="narrow"
      footer={
        <ModalActions
          onCancel={onClose}
          confirmLabel="Salvar"
          onConfirm={() => m.mutate()}
          loading={m.isPending}
          disabled={!value || tooSoon}
        />
      }
    >
      <p className="m-0 text-sm text-muted-foreground">
        Vencimento atual: {date(charge.dueDate)}. A nova data deve ser posterior a hoje.
      </p>
      <Field label="Novo vencimento" error={tooSoon ? 'Escolha uma data posterior a hoje.' : undefined}>
        <DateInput value={value} onChange={setValue} aria-label="Novo vencimento" invalid={tooSoon} />
      </Field>
    </Modal>
  );
}

function EmailDialog({
  accountId,
  path,
  initial,
  onClose,
}: {
  accountId: string;
  path: string;
  initial: string | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const [email, setEmail] = useState(initial ?? '');
  const m = useMutation({
    mutationFn: () => api.post(path, { accountId, email }),
    onMutate: () => toast.loading('Enviando e-mail pela Efí…'),
    onSuccess: (_r, _v, id) => (toast.success('E-mail enviado pela Efí.', { id }), onClose()),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="Enviar por e-mail"
      size="narrow"
      footer={
        <ModalActions
          onCancel={onClose}
          confirmLabel="Enviar"
          onConfirm={() => m.mutate()}
          loading={m.isPending}
          disabled={!/@/.test(email)}
        />
      }
    >
      <Field label="E-mail do destinatário" htmlFor="efi-mail">
        <TextInput
          id="efi-mail"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value.trim())}
        />
      </Field>
    </Modal>
  );
}

/** Modal de detalhe da Efí: carnê ou cobrança/parcela, com navegação parcela ↔ carnê. */
export function EfiDetailModal({
  accountId,
  initial,
  onClose,
  onReplicate,
}: {
  accountId: string;
  initial: EfiView;
  onClose: () => void;
  onReplicate: (t: ReplicateTemplate) => void;
}) {
  const [view, setView] = useState<EfiView>(initial);
  // A janela não muda o endereço da página: o Assistente sabe por aqui qual cobrança está aberta.
  useOpenRecord({ type: 'charge', id: view.type === 'carnet' ? `carnet:${view.id}` : view.id, accountId });
  const carnet = useCarnet(accountId, view.type === 'carnet' ? view.id : null);
  const charge = useChargeDetail(accountId, view.type === 'charge' ? view.id : null);
  const actions = useChargeActions(accountId);
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['financial', 'charges'] });
  const noteM = useMutation({
    mutationFn: (text: string) =>
      api.post(
        view.type === 'carnet'
          ? `/financial/charges/carnets/${encodeURIComponent(view.id)}/notes`
          : `/financial/charges/${encodeURIComponent(view.id)}/notes`,
        { accountId, description: text },
      ),
    onMutate: () => toast.loading('Registrando anotação…'),
    onSuccess: (_r, _v, id) => (toast.success('Anotação registrada.', { id }), refresh()),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const cancelCarnet = useMutation({
    mutationFn: (id: string) =>
      api.post(`/financial/charges/carnets/${encodeURIComponent(id)}/cancel`, { accountId }),
    onMutate: () => toast.loading('Cancelando carnê…'),
    onSuccess: (_r, _v, toastId) => (toast.success('Carnê cancelado.', { id: toastId }), refresh()),
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });

  const back =
    view.type === 'charge' && view.fromCarnet
      ? () => setView({ type: 'carnet', id: view.fromCarnet! })
      : null;
  const q = view.type === 'carnet' ? carnet : charge;

  let title: ReactNode = 'Carnê';
  let badge: ReactNode = null;
  let body: ReactNode = <Skeleton count={8} />;
  if (q.isError) body = <p className="m-0 text-sm text-destructive">{errorMessage(q.error)}</p>;

  if (view.type === 'carnet' && carnet.data) {
    const c: CarnetDetail = carnet.data;
    badge = carnetStatusBadge(c.status, c.statusLabel);
    const hasOpen = c.parcels.some((p) => !p.canceled && OPEN.has(p.status));
    const share = `Olá! Segue o carnê de pagamento (${formatBRL(c.value)}): ${c.links.view ?? c.links.pdf ?? ''}`;
    const commands: MenuItem[] = [
      { label: 'Visualizar carnê', disabled: !c.links.view, onClick: () => openExternal(c.links.view) },
      { label: 'Baixar PDF', disabled: !c.links.pdf, onClick: () => openExternal(c.links.pdf) },
      { label: 'Imprimir', disabled: !c.links.pdf, onClick: () => openExternal(c.links.pdf) },
      {
        label: 'Replicar carnê',
        onClick: () =>
          onReplicate({
            billingType: 'CARNET',
            value: c.value,
            installmentCount: c.parcelsCount,
            description: c.items[0]?.name ?? null,
          }),
      },
      {
        label: 'Cancelar carnê',
        danger: true,
        hidden: !hasOpen,
        onClick: async () => {
          if (
            await confirm({
              title: 'Cancelar carnê?',
              message: 'As parcelas em aberto deixam de valer. Parcelas pagas não mudam.',
              confirmLabel: 'Cancelar carnê',
              danger: true,
            })
          )
            cancelCarnet.mutate(c.id);
        },
      },
      {
        label: 'Enviar por e-mail',
        hidden: !hasOpen,
        onClick: () =>
          actions.setEmailFor({
            path: `/financial/charges/carnets/${encodeURIComponent(c.id)}/resend`,
            email: c.customer.email,
          }),
      },
      {
        label: 'Compartilhar por WhatsApp',
        disabled: !c.links.view && !c.links.pdf,
        onClick: () => openExternal(whatsAppLink(c.customer.phone, share)),
      },
    ];
    body = (
      <div className="flex flex-col gap-6">
        <Summary
          items={[
            ['Carnê', `Nº ${c.id}`],
            ['Parcelas', c.parcelsCount],
            ['Próximo vencimento', c.nextDueDate ? date(c.nextDueDate) : '—'],
          ]}
          value={c.value}
        />
        <DetailActions label="Ações do carnê" items={commands} />
        <Customer c={c.customer} type="Carnê" createdAt={c.createdAt} />
        <Section title="Parcelas">
          <Table
            caption="Parcelas"
            rowKey={(r) => r.id}
            rows={c.parcels}
            onRowClick={(r) => setView({ type: 'charge', id: r.id, fromCarnet: c.id })}
            columns={[
              {
                key: 'n',
                header: 'Parcela',
                width: COLUMN_WIDTH.short,
                render: (r) => r.installmentNumber ?? '—',
              },
              { key: 'd', header: 'Vencimento', width: COLUMN_WIDTH.date, render: (r) => date(r.dueDate) },
              {
                key: 's',
                header: 'Status',
                width: COLUMN_WIDTH.status,
                render: (r) => chargeStatusBadge(r, r.canceled),
              },
              {
                key: 'v',
                header: 'Valor',
                width: COLUMN_WIDTH.money,
                render: (r) => <span className="whitespace-nowrap tabular-nums">{formatBRL(r.value)}</span>,
              },
              { key: 'id', header: 'Nº cobrança', width: COLUMN_WIDTH.code, render: (r) => r.id },
            ]}
            actions={(r) => (
              <RowMenu
                label={`Ações da parcela ${r.installmentNumber ?? ''}`}
                items={actions.items(r, r.links, c.customer, {
                  parcel: true,
                  detail: () => setView({ type: 'charge', id: r.id, fromCarnet: c.id }),
                })}
              />
            )}
          />
        </Section>
        <History rows={c.history} />
        <Items rows={c.items} total={c.value} />
        <Notes saving={noteM.isPending} onSave={(t) => noteM.mutateAsync(t)} />
      </div>
    );
  }

  if (view.type === 'charge' && charge.data) {
    const d: ChargeDetail = charge.data;
    const r = d.charge;
    const parcel = !!d.carnet;
    title = parcel ? 'Parcela de carnê' : r.billingType === 'CREDIT_CARD' ? 'Link de pagamento' : 'Boleto';
    badge = chargeStatusBadge(r);
    const total = d.items.reduce((a, i) => a + i.value * i.amount, 0);
    body = (
      <div className="flex flex-col gap-6">
        <Summary
          items={[
            ['Cobrança', `Nº ${r.id}`],
            ...(parcel
              ? ([
                  [
                    'Parcela',
                    `${d.carnet!.parcel ?? '—'}${d.carnet!.parcels ? ` de ${d.carnet!.parcels}` : ''}`,
                  ],
                ] as [string, ReactNode][])
              : []),
            ['Vencimento', date(r.dueDate)],
          ]}
          value={r.value}
        />
        <DetailActions
          label={parcel ? 'Ações da parcela' : 'Ações da cobrança'}
          items={actions.items(r, d.links, d.customer, { parcel })}
        />
        <Customer c={d.customer} type={typeLabel(r)} createdAt={d.createdAt} />
        <History rows={d.history} />
        <Items rows={d.items} total={(total || Number(r.value)).toFixed(2)} />
        <Notes saving={noteM.isPending} onSave={(t) => noteM.mutateAsync(t)} />
      </div>
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="wide"
      title={
        <span className="flex items-center gap-2">
          {back && (
            <IconButton label="Voltar ao carnê" variant="ghost" size="icon-sm" onClick={back}>
              <Icon name="arrow-left" />
            </IconButton>
          )}
          {title}
        </span>
      }
      headerExtra={badge}
    >
      {body}
      {actions.dialogs}
    </Modal>
  );
}
