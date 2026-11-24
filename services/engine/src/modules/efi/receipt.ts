import { formatBRL } from '@orvya/shared';
import { brandPdf } from '../../core/fonts';

// Trecho de modules/efi/efi-account.service.ts (receipt), sem a consulta da conta e da linha, feita no Laravel.
export interface ReceiptLine {
  sourceLabel: string;
  statusLabel: string | null;
  amount: string;
  dateOnly: boolean;
  date: string;
  occurredAt: string;
  direction: 'IN' | 'OUT';
  counterpartName: string | null;
  counterpartDoc: string | null;
  counterpartBank: string | null;
  description: string | null;
  endToEndId: string | null;
  txid: string | null;
  chargeId: string | null;
}

const TEXT = '#1F1F1F';
const MUTED = '#737373';

/** Comprovante em PDF gerado pelo Orvya com os dados da movimentação na Efí, em Akzidenz-Grotesk BE. */
export function efiReceipt(l: ReceiptLine, officeName: string | null, accountName: string): Promise<Buffer> {
  return brandPdf({ size: [420, 595], margins: { top: 40, bottom: 0, left: 32, right: 32 }, info: { Title: 'Comprovante', Producer: 'Orvya' } }, (doc, F) => {
    const width = 420 - 64;
    doc.fillColor(TEXT).font(F.heading).fontSize(18).text('Comprovante', 32, 40, { width });
    doc.font(F.regular).fontSize(11).text(`${l.sourceLabel}${l.statusLabel ? ` – ${l.statusLabel}` : ''}`, { width });
    doc.moveDown(1.2);
    doc.font(F.semibold).fontSize(22).text(formatBRL(Number(l.amount)), { width, features: ['tnum'] });
    const when = l.dateOnly ? l.date.split('-').reverse().join('/') : new Date(new Date(l.occurredAt).getTime() - 3 * 3600_000).toISOString().slice(0, 16).replace('T', ' ').replace(/^(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1');
    doc.font(F.regular).fontSize(10).text(when, { width, features: ['tnum'] });
    doc.moveDown(1.4);
    const row = (label: string, value: string | null) => {
      if (!value) return;
      doc.fillColor(TEXT).font(F.semibold).fontSize(8).text(label, { width });
      doc.moveDown(0.2);
      doc.font(F.regular).fontSize(10).text(value, { width });
      doc.moveDown(0.7);
    };
    row(l.direction === 'IN' ? 'De' : 'Para', l.counterpartName);
    row('CPF/CNPJ', l.counterpartDoc);
    row('Instituição', l.counterpartBank);
    row(l.direction === 'IN' ? 'Recebido por' : 'Enviado por', `${officeName ?? ''} – ${accountName} (Efí Bank)`);
    row('Descrição', l.description);
    row('ID da transação (E2E)', l.endToEndId);
    row('TXID', l.txid);
    row('Cobrança na Efí', l.chargeId);
    doc.fillColor(MUTED).font(F.regular).fontSize(7)
      .text(`Gerado pelo Orvya em ${new Date().toISOString().slice(0, 10).split('-').reverse().join('/')} com os dados informados pela Efí.`, 32, 595 - 48, { width, lineBreak: false });
  });
}
