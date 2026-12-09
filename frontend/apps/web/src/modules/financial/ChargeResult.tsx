import type React from 'react';
import { Icon, Button, CopyButton, DescriptionList, Modal } from '@orvya/ui';
import { CHARGE_STATUS_LABEL } from '@orvya/shared';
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

/** Dados de uma cobrança (boleto/PIX) já emitida no provedor da conta. */
export function ChargeInfo({
  c,
}: {
  c: Pick<ChargeResult, 'invoiceUrl' | 'bankSlipUrl' | 'identificationField' | 'pix' | 'status'>;
}) {
  const items: [string, React.JSX.Element][] = [];
  if (c.status) items.push(['Situação da cobrança', <span key="s">{chargeStatusLabel(c.status)}</span>]);
  if (c.identificationField)
    items.push([
      'Linha digitável',
      <CopyLine
        key="l"
        value={c.identificationField}
        label="linha digitável"
        message="Linha digitável copiada."
      />,
    ]);
  if (c.pix?.payload)
    items.push([
      'PIX copia e cola',
      <CopyLine key="p" value={c.pix.payload} label="código PIX" message="Código PIX copiado." />,
    ]);
  if (c.invoiceUrl)
    items.push([
      'Link da fatura',
      <CopyLine key="u" value={c.invoiceUrl} label="link da fatura" message="Link copiado." />,
    ]);
  return (
    <div className="stack-sm">
      <DescriptionList items={items} />
      <div className="row">
        {c.bankSlipUrl && (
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
      title="Cobrança emitida"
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
