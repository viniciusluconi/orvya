import type React from 'react';
import { Banner, Icon, Button, CopyButton, DescriptionList, Modal } from '@orvya/ui';
import { CHARGE_STATUS_LABEL } from '@orvya/shared';
import { date } from '@/lib/format';
import type { ChargeResult } from './api';

/** Valor longo (linha digitável, código PIX, link) com o botão de copiar ao lado. */
function CopyLine({ value, label, message }: { value: string; label: string; message: string }) {
  return (
    <span className="row" style={{ gap: 'var(--space-2)', alignItems: 'flex-start' }}>
      <code style={{ wordBreak: 'break-all', flex: 1 }}>{value}</code>
      <CopyButton iconOnly text={value} label={`Copiar ${label}`} message={message} />
    </span>
  );
}

/** Situação do provedor em português; códigos de remoção não estão no mapa compartilhado. */
export const chargeStatusLabel = (status: string) =>
  CHARGE_STATUS_LABEL[status] ??
  ({ CANCELED: 'Cancelada', DELETED: 'Removida' } as Record<string, string>)[status] ??
  status;

/** Cobrança que não pode mais ser paga: linha digitável, PIX e boleto dela não valem. */
const isDead = (status: string | null) => ['CANCELED', 'DELETED', 'REFUNDED'].includes(status ?? '');

const isPaid = (status: string | null) =>
  ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED'].includes(status ?? '');

function modalTitle(status: string | null) {
  if (status === 'REFUNDED') return 'Cobrança estornada';
  if (isDead(status)) return 'Cobrança cancelada';
  return isPaid(status) ? 'Cobrança recebida' : 'Cobrança emitida';
}

/** Na emissão, `chargeDueDate` é o vencimento da cobrança; `dueDate`, o do lançamento ou da fatura. */
type EmittedCharge = ChargeResult & { chargeDueDate?: string | null };

/** Dados de uma cobrança (boleto/PIX) já emitida no provedor da conta. */
export function ChargeInfo({
  c,
}: {
  c: Pick<
    EmittedCharge,
    | 'invoiceUrl'
    | 'bankSlipUrl'
    | 'identificationField'
    | 'pix'
    | 'status'
    | 'dueDate'
    | 'chargeDueDate'
    | 'notice'
  >;
}) {
  const items: [string, React.JSX.Element][] = [];
  const dead = isDead(c.status);
  const late = !!c.chargeDueDate && !!c.dueDate && c.dueDate < c.chargeDueDate;
  if (c.status) items.push(['Situação da cobrança', <span key="s">{chargeStatusLabel(c.status)}</span>]);
  if (c.chargeDueDate) items.push(['Vencimento da cobrança', <span key="d">{date(c.chargeDueDate)}</span>]);
  if (c.identificationField && !dead)
    items.push([
      'Linha digitável',
      <CopyLine
        key="l"
        value={c.identificationField}
        label="linha digitável"
        message="Linha digitável copiada."
      />,
    ]);
  if (c.pix?.payload && !dead)
    items.push([
      'PIX copia e cola',
      <CopyLine key="p" value={c.pix.payload} label="código PIX" message="Código PIX copiado." />,
    ]);
  if (c.invoiceUrl && !dead)
    items.push([
      'Link da fatura',
      <CopyLine key="u" value={c.invoiceUrl} label="link da fatura" message="Link copiado." />,
    ]);
  return (
    <div className="stack-sm">
      {c.notice && <Banner tone="warning">{c.notice}</Banner>}
      <DescriptionList items={items} />
      {dead && (
        <p className="muted" style={{ margin: 0 }}>
          Esta cobrança não vale mais: não envie ao cliente o boleto nem o código PIX dela.
        </p>
      )}
      {late && (
        <p className="muted" style={{ margin: 0 }}>
          O vencimento original, {date(c.dueDate!)}, já passou, por isso a cobrança foi emitida com a nova
          data. Avise o cliente.
        </p>
      )}
      <div className="row">
        {c.bankSlipUrl && !dead && (
          <Button
            variant="outline"
            size="sm"
            icon={<Icon name="download" />}
            onClick={() => window.open(c.bankSlipUrl!, '_blank', 'noopener')}
          >
            Baixar boleto
          </Button>
        )}
        {c.invoiceUrl && (
          <Button
            variant="outline"
            size="sm"
            icon={<Icon name="external-link" />}
            onClick={() => window.open(c.invoiceUrl!, '_blank', 'noopener')}
          >
            Abrir fatura
          </Button>
        )}
      </div>
    </div>
  );
}

export function ChargeResultModal({ result, onClose }: { result: ChargeResult; onClose: () => void }) {
  return (
    <Modal
      open
      onClose={onClose}
      title={modalTitle(result.status)}
      size="medium"
      footer={
        <Button variant="default" onClick={onClose}>
          Concluir
        </Button>
      }
    >
      <ChargeInfo c={result} />
    </Modal>
  );
}

/** Converte os campos de cobrança persistidos (lançamento/fatura) no formato de exibição. */
export function chargeFromRecord(r: {
  chargeStatus: string | null;
  chargeUrl: string | null;
  boletoUrl: string | null;
  identificationField: string | null;
  pixPayload: string | null;
}): ChargeResult | null {
  if (!r.chargeStatus && !r.chargeUrl && !r.identificationField && !r.pixPayload) return null;
  return {
    status: r.chargeStatus,
    invoiceUrl: r.chargeUrl,
    bankSlipUrl: r.boletoUrl,
    identificationField: r.identificationField,
    pix: r.pixPayload ? { payload: r.pixPayload, expiresAt: null } : null,
  };
}
