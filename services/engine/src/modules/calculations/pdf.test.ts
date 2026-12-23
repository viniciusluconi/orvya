import PDFDocument from 'pdfkit';
import { afterEach, expect, it, vi } from 'vitest';
import type { Sheet } from '@orvya/shared/calc/presentation/sheet';
import { renderCalculationPdf } from './pdf';

const sheet: Sheet = {
  title: 'PLANILHA DE DÉBITOS JUDICIAIS', description: '', headerLines: [], vertical: [],
  columns: [{ key: 'description', label: 'Descrição', numeric: false }, { key: 'value', label: 'Valor original', numeric: true }],
  rows: [{ seq: 1, isFuture: false, isPayment: false, cells: { description: 'INSS', value: 'CR$ 1.000,00' }, memo: [] }],
  totals: { description: 'TOTAIS', value: '—' },
  summary: [
    { label: 'FGTS', sign: '(+)', value: 'R$ 500,00', emphasis: 'normal' },
    { label: 'TOTAL GERAL', sign: '', value: 'R$ 500,00', emphasis: 'total' },
  ],
  notes: ['Parcela 2 tem valor, mas não tem data, e foi ignorada.'],
};

afterEach(() => vi.restoreAllMocks());

it('mantém a sigla digitada no ajuste livre e só tira a caixa alta dos textos fixos', async () => {
  const text = vi.spyOn(PDFDocument.prototype, 'text');
  await renderCalculationPdf(sheet, 'Ana');
  const written = text.mock.calls.map(([value]) => value);
  expect(written).toEqual(expect.arrayContaining(['FGTS', 'INSS', 'Total geral', 'Totais', 'Planilha de débitos judiciais']));
  expect(written).not.toContain('Fgts');
});

it('imprime os avisos do cálculo e o valor na moeda da época', async () => {
  const text = vi.spyOn(PDFDocument.prototype, 'text');
  await renderCalculationPdf(sheet, 'Ana');
  expect(text.mock.calls.map(([value]) => value)).toEqual(
    expect.arrayContaining(['Parcela 2 tem valor, mas não tem data, e foi ignorada.', 'CR$ 1.000,00', '—']),
  );
});
