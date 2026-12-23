import { documentItem, LINK, STANDARD } from '../../../test/dados/documentos';
import { documentDetail, documentFile, documentFileName, linkIds, linkOf, periodText } from './rules';

test('a linha de apoio segue o tipo do documento', () => {
  expect(documentDetail(documentItem())).toBe('Petição inicial – ação.pdf · 245 KB');
  expect(documentDetail(documentItem({ sizeBytes: 0 }))).toBe('Petição inicial – ação.pdf');
  expect(documentDetail(LINK)).toBe('https://exemplo.com.br/provas');
  expect(documentDetail(STANDARD)).toBe('Modelo: Procuração');
  // O modelo pode ter sido excluído depois.
  expect(documentDetail({ ...STANDARD, template: null })).toBe('Documento padrão');
});

test('o documento escrito no Orvya aparece e sai como PDF; o gerado, com o próprio arquivo', () => {
  expect(documentFileName(STANDARD)).toBe('Procuração — Helena Prates.pdf');
  expect(documentFileName(LINK)).toBeNull();
  expect(documentFile(STANDARD)).toMatchObject({ path: '/documents/d3/export', query: { format: 'pdf' } });
  expect(documentFile(STANDARD, 'docx')).toMatchObject({
    query: { format: 'docx' },
    name: 'Procuração — Helena Prates.docx',
  });
  const generated = { ...STANDARD, fileName: 'Procuração.docx' };
  expect(documentFile(generated)).toEqual({
    path: '/documents/d3/download',
    name: 'Procuração.docx',
    title: 'Procuração — Helena Prates',
  });
});

test('"Processo ou atendimento" vira um código ou o outro, e o outro sai', () => {
  expect(linkIds({ id: 'a1', label: '', kind: 'CONSULTATION' })).toEqual({
    matterId: null,
    consultationId: 'a1',
  });
  expect(linkIds({ id: 'p1', label: '' })).toEqual({ matterId: 'p1', consultationId: null });
  expect(linkIds(null)).toEqual({ matterId: null, consultationId: null });
  expect(linkOf(documentItem())).toEqual({
    id: 'p1',
    label: 'Helena Prates x Banco Horizonte',
    kind: 'MATTER',
  });
  expect(linkOf(STANDARD)?.kind).toBe('CONSULTATION');
  expect(linkOf(documentItem({ matterId: null, matter: null }))).toBeNull();
});

test('o período do filtro em palavras', () => {
  expect(periodText('2026-11-01', '2026-11-30')).toBe('de 01/11/2026 a 30/11/2026');
  expect(periodText('2026-11-01', null)).toBe('a partir de 01/11/2026');
  expect(periodText(null, '2026-11-30')).toBe('até 30/11/2026');
});
