import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { formatBRL } from '@orvya/shared';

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

/** Comprovante em PDF gerado pelo Orvya com os dados da movimentação na Efí. */
export async function efiReceipt(l: ReceiptLine, officeName: string | null, accountName: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([420, 595]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  // Fontes padrão do PDF não têm acentos fora do WinAnsi: normaliza.
  const clean = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '');
  let y = 540;
  const text = (t: string, size = 10, f = font, x = 32) => page.drawText(clean(t), { x, y, size, font: f, color: rgb(0.12, 0.12, 0.12) });
  text('Comprovante', 18, bold);
  y -= 20;
  text(`${l.sourceLabel}${l.statusLabel ? ` - ${l.statusLabel}` : ''}`, 11);
  y -= 34;
  text(formatBRL(Number(l.amount)), 22, bold);
  y -= 18;
  const when = l.dateOnly ? l.date.split('-').reverse().join('/') : new Date(new Date(l.occurredAt).getTime() - 3 * 3600_000).toISOString().slice(0, 16).replace('T', ' ').replace(/^(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1');
  text(when, 10);
  y -= 30;
  const row = (label: string, value: string | null) => {
    if (!value) return;
    text(label, 8, bold);
    y -= 13;
    for (const chunk of clean(value).match(/.{1,60}/g) ?? []) {
      text(chunk, 10);
      y -= 13;
    }
    y -= 8;
  };
  row(l.direction === 'IN' ? 'De' : 'Para', l.counterpartName);
  row('CPF/CNPJ', l.counterpartDoc);
  row('Instituicao', l.counterpartBank);
  row(l.direction === 'IN' ? 'Recebido por' : 'Enviado por', `${officeName ?? ''} - ${accountName} (Efi Bank)`);
  row('Descricao', l.description);
  row('ID da transacao (E2E)', l.endToEndId);
  row('TXID', l.txid);
  row('Cobranca na Efi', l.chargeId);
  page.drawText(clean(`Gerado pelo Orvya em ${new Date().toISOString().slice(0, 10).split('-').reverse().join('/')} com os dados informados pela Efi.`), { x: 32, y: 40, size: 7, font, color: rgb(0.45, 0.45, 0.45) });
  return Buffer.from(await doc.save());
}
