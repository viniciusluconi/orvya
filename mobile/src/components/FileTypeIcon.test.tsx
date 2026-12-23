import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isHiddenFromAccessibility, render, screen } from '@testing-library/react-native';
import { FILE_DRAWINGS, fileKindOf, FileTypeIcon } from './FileTypeIcon';

const FOLDER = join(__dirname, '../../../frontend/apps/web/public/assets/icons/file-types');

/** Passa o `style` do arquivo do web para atributos, como nos desenhos do app. */
const withAttributes = (svg: string) =>
  svg
    .replace(/ xmlns(:xlink)?="[^"]*"/g, '')
    .replace(/;?isolation:isolate/g, '')
    .replace(/ style="([\w-]+):([^;"]+);?"/g, ' $1="$2"')
    .replace(/0\.\d{4,}/g, (number) => String(Number(Number(number).toFixed(2))))
    .trim();

test.each(['pdf', 'word'] as const)('o desenho de %s é o do web', (kind) => {
  expect(FILE_DRAWINGS[kind]).toBe(withAttributes(readFileSync(join(FOLDER, `${kind}.svg`), 'utf8')));
});

test.each([
  ['Petição.PDF', null, 'pdf'],
  ['contrato.v2.docx', null, 'word'],
  ['antigo.doc', null, 'word'],
  ['planilha.xlsx', null, 'file-excel'],
  ['lista.csv', 'application/vnd.ms-excel', 'file-csv'],
  ['foto.jpeg', null, 'file-image'],
  ['autos.zip', null, 'file-zipper'],
  ['audio.mp3', 'audio/mpeg', 'paperclip'],
  ['sem extensão', 'application/pdf', 'pdf'],
  ['IMG_0001.HEIC', 'image/heic', 'file-image'],
  [null, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'word'],
  [null, null, 'paperclip'],
])('%s (%s) usa %s', (name, mime, kind) => {
  expect(fileKindOf(name, mime)).toBe(kind);
});

test('os desenhos coloridos ocupam a caixa inteira, fora da leitura de tela', async () => {
  await render(<FileTypeIcon name="contrato.docx" size={20} />);
  expect(screen.root).toHaveStyle({ width: 20, height: 20 });
  expect(isHiddenFromAccessibility(screen.root)).toBe(true);
});
