import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { formatBRL } from '@orvya/shared';
import { Errors } from '../../core/errors';

// Trecho de modules/asaas/tenant-charges.service.ts (boletos e simulatedSlip). O Laravel consulta o provedor e baixa
// os PDFs; aqui eles só são reunidos, na ordem recebida, com a folha do boleto simulado no lugar de cada um.
export interface SimulatedSlip {
  payment: { id: string; value: number; dueDate: string; description?: string | null };
  customer: string;
  line: string;
}

export type BoletoItem = { id: string; pdf: Uint8Array } | { id: string; simulated: SimulatedSlip };

async function simulatedSlip(doc: PDFDocument, p: SimulatedSlip['payment'], customer: string, line: string) {
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const text = (t: string, x: number, y: number, size = 11, f = font) => page.drawText(t.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), { x, y, size, font: f, color: rgb(0.1, 0.1, 0.1) });
  text('BOLETO SIMULADO - SEM VALOR DE PAGAMENTO', 48, 780, 14, bold);
  text(`Pagador: ${customer}`, 48, 740);
  text(`Valor: ${formatBRL(p.value)}`, 48, 720);
  text(`Vencimento: ${p.dueDate.split('-').reverse().join('/')}`, 48, 700);
  if (p.description) text(`Descricao: ${p.description.slice(0, 90)}`, 48, 680);
  text('Linha digitavel:', 48, 640, 11, bold);
  text(line, 48, 622, 10);
  page.drawRectangle({ x: 48, y: 560, width: 499, height: 40, borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 1 });
  text(`Cobranca ${p.id}`, 56, 576, 9);
}

/** Junta os boletos num único arquivo; o que não pôde ser lido entra em `failed`. */
export async function mergeBoletos(items: BoletoItem[]): Promise<{ pdf: Buffer; failed: string[] }> {
  const out = await PDFDocument.create();
  const failed: string[] = [];
  for (const item of items) {
    if ('simulated' in item) {
      await simulatedSlip(out, item.simulated.payment, item.simulated.customer, item.simulated.line);
      continue;
    }
    try {
      const src = await PDFDocument.load(item.pdf, { ignoreEncryption: true });
      for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
    } catch {
      failed.push(item.id);
    }
  }
  if (!out.getPageCount()) throw Errors.rule('BOLETO_UNAVAILABLE', 'Nenhum boleto disponível para as cobranças selecionadas.');
  return { pdf: Buffer.from(await out.save()), failed };
}
