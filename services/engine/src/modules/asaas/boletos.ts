import { PDFDocument } from 'pdf-lib';
import { formatBRL } from '@orvya/shared';
import { Errors } from '../../core/errors';
import { brandPdf } from '../../core/fonts';

// Trecho de modules/asaas/tenant-charges.service.ts (boletos e simulatedSlip). O Laravel consulta o provedor e baixa
// os PDFs; aqui eles só são reunidos, na ordem recebida, com a folha do boleto simulado no lugar de cada um.
export interface SimulatedSlip {
  payment: { id: string; value: number; dueDate: string; description?: string | null };
  customer: string;
  line: string;
}

export type BoletoItem = { id: string; pdf: Uint8Array } | { id: string; simulated: SimulatedSlip };

const TEXT = '#1A1A1A';
const BORDER = '#999999';

/** Folha A4 do boleto simulado, em Akzidenz-Grotesk BE (gerada à parte e copiada para o arquivo reunido). */
export function simulatedSlip(p: SimulatedSlip['payment'], customer: string, line: string): Promise<Buffer> {
  return brandPdf({ size: [595, 842], margin: 48, info: { Title: 'Boleto simulado', Producer: 'Orvya' } }, (doc, F) => {
    const width = 499;
    // Mesmas posições da folha anterior (o pdf-lib mede do pé da página; o PDFKit, do topo).
    const at = (t: string, y: number, size: number, font: string, x = 48) => doc.fillColor(TEXT).font(font).fontSize(size).text(t, x, 842 - y - size, { width: width - (x - 48), lineBreak: false, ellipsis: true });
    at('BOLETO SIMULADO – SEM VALOR DE PAGAMENTO', 780, 14, F.heading);
    at(`Pagador: ${customer}`, 740, 11, F.regular);
    at(`Valor: ${formatBRL(p.value)}`, 720, 11, F.regular);
    at(`Vencimento: ${p.dueDate.split('-').reverse().join('/')}`, 700, 11, F.regular);
    if (p.description) at(`Descrição: ${p.description.slice(0, 90)}`, 680, 11, F.regular);
    at('Linha digitável:', 640, 11, F.semibold);
    at(line, 622, 10, F.regular);
    doc.rect(48, 842 - 600, width, 40).lineWidth(1).strokeColor(BORDER).stroke();
    at(`Cobrança ${p.id}`, 576, 9, F.regular, 56);
  });
}

/** Junta os boletos num único arquivo; o que não pôde ser lido entra em `failed`. */
export async function mergeBoletos(items: BoletoItem[]): Promise<{ pdf: Buffer; failed: string[] }> {
  const out = await PDFDocument.create();
  const failed: string[] = [];
  for (const item of items) {
    if ('simulated' in item) {
      const slip = await PDFDocument.load(await simulatedSlip(item.simulated.payment, item.simulated.customer, item.simulated.line));
      for (const page of await out.copyPages(slip, slip.getPageIndices())) out.addPage(page);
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
