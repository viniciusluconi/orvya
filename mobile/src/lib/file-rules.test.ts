import {
  acceptsPhotos,
  downloadName,
  nameFromHeader,
  pickerTypes,
  sanitizeFileName,
  validateFiles,
  withExtension,
  type PickedFile,
} from './file-rules';

const MB = 1024 * 1024;
const file = (name: string, size = 10, mime = 'application/pdf'): PickedFile => ({
  uri: `file:///${name}`,
  name,
  mime,
  size,
});

test.each([
  ["attachment; filename*=UTF-8''Peti%C3%A7%C3%A3o%20inicial.pdf", 'Petição inicial.pdf'],
  ['attachment; filename="antigo.pdf"; filename*=UTF-8\'\'A%C3%A7%C3%A3o.pdf', 'Ação.pdf'],
  ["attachment; filename*=UTF-8''Contrato%20'v2'%20(final).docx", "Contrato 'v2' (final).docx"],
  ['attachment; filename="Procuração \\"Ana\\"; via 1.pdf"', 'Procuração "Ana"; via 1.pdf'],
  ['inline; filename=recibo.pdf', 'recibo.pdf'],
  ["attachment; filename*=UTF-8''%E0%A4%A; filename=reserva.pdf", 'reserva.pdf'],
  ['attachment', null],
  [null, null],
])('nome no cabeçalho: %s', (header, expected) => {
  expect(nameFromHeader(header)).toBe(expected);
});

test('nome vindo do servidor não sai da pasta nem disfarça a extensão', () => {
  expect(downloadName("attachment; filename*=UTF-8''..%2F..%2FLibrary%2Fsenha.pdf")).toBe(
    '_.._Library_senha.pdf',
  );
  expect(sanitizeFileName('C:\\pasta\\Contrato 12/2026.pdf')).toBe('C__pasta_Contrato 12_2026.pdf');
  expect(sanitizeFileName('.\u0000oculto\u202Efdp.exe ')).toBe('ocultofdp.exe');
  expect(sanitizeFileName('..')).toBe('');
  expect(downloadName('attachment; filename=".."', 'application/pdf')).toBe('Arquivo.pdf');
  expect(sanitizeFileName('Peticao\u0301.pdf')).toBe('Peticaó.pdf');
});

test('nome longo encurta sem perder a extensão e sem partir caracteres', () => {
  const name = sanitizeFileName(`${'ação 📎 '.repeat(60)}.docx`);
  expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(200);
  expect(name).toMatch(/^ação 📎 .*\.docx$/u);
});

test.each([
  ['Contrato', 'application/pdf', 'Contrato.pdf'],
  ['Petição v1.2', 'application/pdf; charset=binary', 'Petição v1.2.pdf'],
  ['Contrato.docx', 'application/pdf', 'Contrato.docx.pdf'],
  ['foto.JPEG', 'image/jpeg', 'foto.JPEG'],
  ['notas.md', 'text/plain; charset=utf-8', 'notas.md'],
  ['planilha.xlsx', 'application/zip', 'planilha.xlsx'],
  ['pacote', 'application/zip', 'pacote.zip'],
  ['IMG_1.heic', 'application/octet-stream', 'IMG_1.heic'],
  ['sem tipo', null, 'sem tipo'],
])('extensão de %s com o tipo %s', (name, type, expected) => {
  expect(withExtension(name, type)).toBe(expected);
});

test('recusas têm os textos do web e o resto entra', () => {
  const result = validateFiles(
    [
      file('nota.exe', 1, 'application/octet-stream'),
      file('grande.pdf', 25 * MB + 1),
      file('contrato.pdf', 10 * MB),
      file('ok.pdf', 10 * MB),
      file('soma.pdf', 12 * MB),
      file('foto.jpg', 5, 'image/jpeg'),
      file('mais.pdf', 5),
    ],
    { accept: '.pdf, image/*', maxFiles: 3, current: [file('contrato.pdf', 10 * MB)] },
  );
  expect(result.accepted.map((item) => item.name)).toEqual(['ok.pdf', 'foto.jpg']);
  expect(result.messages).toEqual([
    'nota.exe: formato não permitido.',
    'grande.pdf: excede o limite de 25 MB.',
    'contrato.pdf: arquivo já selecionado.',
    'soma.pdf: ultrapassa o limite de 29 MB por envio.',
    'mais.pdf: limite de arquivos atingido.',
  ]);
});

test('sem soma por envio, cada arquivo responde só pelo próprio tamanho', () => {
  const files = [file('a.pdf', 20 * MB), file('b.pdf', 20 * MB)];
  expect(validateFiles(files, { maxBytesTotal: Infinity }).accepted).toHaveLength(2);
});

test('tipos do seletor seguem os formatos aceitos', () => {
  expect(pickerTypes()).toEqual(['*/*']);
  expect(pickerTypes('.docx')).toEqual([
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ]);
  expect(pickerTypes('image/*,.pdf,application/pdf')).toEqual(['image/*', 'application/pdf']);
  expect(pickerTypes('.pdf,.pfx')).toEqual(['*/*']);
  expect(acceptsPhotos('.pdf,.docx')).toBe(false);
  expect(acceptsPhotos('image/png,image/jpeg')).toBe(true);
  expect(acceptsPhotos()).toBe(true);
});
