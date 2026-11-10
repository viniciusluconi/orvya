import type React from 'react';
import { Icon, Button, DescriptionList, IconButton, Modal, useToast } from '@orvya/ui';
import { CHARGE_STATUS_LABEL } from '@orvya/shared';
import { copyText } from '@/lib/clipboard';
import type { ChargeResult } from './api';

function CopyLine({ value, label }: { value: string; label: string }) {
  const toast = useToast();
  return (
    <span className="row" style={{ gap: 'var(--space-2)', alignItems: 'flex-start' }}>
      <code style={{ wordBreak: 'break-all', flex: 1 }}>{value}</code>
      <IconButton label={`Copiar ${label}`} variant="ghost" onClick={() => copyText(value, toast, `${label} copiado.`)} size="icon-sm">
        <Icon name="content_copy" size={16} />
      </IconButton>
    </span>
  );
}

/** Situação do provedor em português; códigos de remoção não estão no mapa compartilhado. */
const chargeStatusLabel = (status: string) => CHARGE_STATUS_LABEL[status] ?? ({ CANCELED: 'Cancelada', DELETED: 'Removida' } as Record<string, string>)[status] ?? status;

/** Dados de uma cobrança (boleto/PIX) já emitida no provedor da conta. */
export function ChargeInfo({ c }: { c: Pick<ChargeResult, 'invoiceUrl' | 'bankSlipUrl' | 'identificationField' | 'pix' | 'status'> }) {
  const items: [string, React.JSX.Element][] = [];
  if (c.status) items.push(['Situação da cobrança', <span key="s">{chargeStatusLabel(c.status)}</span>]);
  if (c.identificationField) items.push(['Linha digitável', <CopyLine key="l" value={c.identificationField} label="Linha digitável" />]);
  if (c.pix?.payload) items.push(['PIX copia e cola', <CopyLine key="p" value={c.pix.payload} label="Código PIX" />]);
  if (c.invoiceUrl) items.push(['Link da fatura', <CopyLine key="u" value={c.invoiceUrl} label="Link" />]);
  return (
    <div className="stack-sm">
      <DescriptionList upper items={items} />
      <div className="row">
        {c.bankSlipUrl && (
          <Button variant="outline" size="sm" icon={<Icon name="download" size={14} />} onClick={() => window.open(c.bankSlipUrl!, '_blank', 'noopener')}>
            Baixar boleto
          </Button>
        )}
        {c.invoiceUrl && (
          <Button variant="outline" size="sm" icon={<Icon name="open_in_new" size={14} />} onClick={() => window.open(c.invoiceUrl!, '_blank', 'noopener')}>
            Abrir fatura
          </Button>
        )}
      </div>
    </div>
  );
}

export function ChargeResultModal({ result, onClose }: { result: ChargeResult; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title="Cobrança emitida" width={620} footer={<Button variant="default" onClick={onClose}>Concluir</Button>}>
      <ChargeInfo c={result} />
    </Modal>
  );
}

/** Converte os campos de cobrança persistidos (lançamento/fatura) no formato de exibição. */
export function chargeFromRecord(r: { chargeStatus: string | null; chargeUrl: string | null; boletoUrl: string | null; identificationField: string | null; pixPayload: string | null }): ChargeResult | null {
  if (!r.chargeStatus && !r.chargeUrl && !r.identificationField && !r.pixPayload) return null;
  return { status: r.chargeStatus, invoiceUrl: r.chargeUrl, bankSlipUrl: r.boletoUrl, identificationField: r.identificationField, pix: r.pixPayload ? { payload: r.pixPayload, expiresAt: null } : null };
}
