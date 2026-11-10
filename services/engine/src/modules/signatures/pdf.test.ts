import { deflateSync } from 'node:zlib';
import { degrees, PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { combinePreparedPdfs, openPdf, pageSizes, PDF_MAX_INFLATED_BYTES, sanitizePdf } from './pdf';

/** PDF mínimo com um object stream que infla `size` bytes; pequeno em disco. */
function bomb(size: number, streams = 1) {
  const parts: Buffer[] = [Buffer.from('%PDF-1.7\n')];
  const inflated = deflateSync(Buffer.alloc(size, 0x20));
  for (let i = 0; i < streams; i++) {
    parts.push(Buffer.from(`${i + 1} 0 obj\n<< /Type /ObjStm /N 0 /First 0 /Filter /FlateDecode /Length ${inflated.length} >>\nstream\n`), inflated, Buffer.from('\nendstream\nendobj\n'));
  }
  parts.push(Buffer.from('trailer\n<< /Size 3 >>\nstartxref\n0\n%%EOF\n'));
  return Buffer.concat(parts);
}

/**
 * Um único bloco deflate de Huffman fixo que infla `bytes` (literal 0 e repetições de 258 bytes à distância 1).
 * zlib.deflateSync gera vários blocos; este não, e é o caso em que o pdf-lib descomprime tudo de uma vez.
 */
function singleBlockZlib(bytes: number) {
  const out: number[] = [0x78, 0x01];
  let acc = 0, n = 0;
  const bits = (value: number, count: number) => { acc |= value << n; n += count; while (n >= 8) { out.push(acc & 0xff); acc >>>= 8; n -= 8; } };
  const huff = (code: number, len: number) => { let r = 0; for (let i = 0; i < len; i++) r = (r << 1) | ((code >> i) & 1); bits(r, len); };
  bits(1, 1); bits(1, 2); // BFINAL, BTYPE=01 (Huffman fixo)
  huff(0x30, 8); // literal 0
  for (let produced = 1; produced + 258 <= bytes; produced += 258) { huff(0b11000101, 8); huff(0, 5); } // comprimento 258 (código 285), distância 1
  huff(0, 7); // fim do bloco (256)
  if (n) out.push(acc & 0xff);
  out.push(0, 0, 0, 0); // adler32 inválido: o conteúdo inflado é o que importa
  return Buffer.from(out);
}
function singleBlockBomb(bytes: number) {
  const z = singleBlockZlib(bytes);
  return Buffer.concat([Buffer.from(`%PDF-1.7\n1 0 obj\n<< /Type /ObjStm /N 0 /First 0 /Filter /FlateDecode /Length ${z.length} >>\nstream\n`), z, Buffer.from('\nendstream\nendobj\ntrailer\n<< /Size 2 >>\nstartxref\n0\n%%EOF\n')]);
}

describe('teto de inflação ao abrir o PDF', () => {
  it('recusa um único bloco deflate gigante sem descomprimi-lo inteiro', async () => {
    const bytes = singleBlockBomb(1024 * 1024 * 1024);
    expect(bytes.length).toBeLessThan(8 * 1024 * 1024);
    const before = process.resourceUsage().maxRSS;
    await expect(openPdf(bytes)).rejects.toThrow('limite de conteúdo compactado');
    // Sem a sondagem, o pdf-lib infla o bloco inteiro (1 GiB em memória) antes do teto; com ela, para em ~100 MiB.
    // maxRSS é o pico do processo (KiB): primeiro teste do arquivo, para não herdar o pico de outro.
    expect((process.resourceUsage().maxRSS - before) / 1024).toBeLessThan(600);
  }, 120000);
  it('recusa Flate depois de outro filtro em object stream', async () => {
    const z = deflateSync(Buffer.from('1 0'));
    const bytes = Buffer.concat([Buffer.from(`%PDF-1.7\n1 0 obj\n<< /Type /ObjStm /N 0 /First 0 /Filter [/ASCIIHexDecode /FlateDecode] /Length ${z.length * 2 + 1} >>\nstream\n${z.toString('hex')}>\nendstream\nendobj\ntrailer\n<< /Size 2 >>\nstartxref\n0\n%%EOF\n`)]);
    await expect(openPdf(bytes)).rejects.toThrow('limite de conteúdo compactado');
  });
  it('recusa um object stream acima do teto, sem consumir o resto', async () => {
    const bytes = bomb(PDF_MAX_INFLATED_BYTES + 1024);
    expect(bytes.length).toBeLessThan(1024 * 1024);
    await expect(openPdf(bytes)).rejects.toThrow('limite de conteúdo compactado');
  });
  it('soma todos os streams do mesmo arquivo', async () => {
    await expect(openPdf(bomb(30 * 1024 * 1024, 4))).rejects.toThrow('limite de conteúdo compactado');
  });
  it('segue abrindo PDF com object streams', async () => {
    const doc = await PDFDocument.create();
    doc.addPage().drawText('Contrato', { font: await doc.embedFont(StandardFonts.Helvetica) });
    const bytes = await doc.save({ useObjectStreams: true });
    expect((await openPdf(bytes)).getPageCount()).toBe(1);
    expect((await sanitizePdf(bytes)).pages).toHaveLength(1);
  });
  it('o orçamento de uma abertura não vaza para outra simultânea', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    const good = await doc.save({ useObjectStreams: true });
    const [ok, bad] = await Promise.allSettled([openPdf(good), openPdf(bomb(PDF_MAX_INFLATED_BYTES + 1024))]);
    expect(ok.status).toBe('fulfilled');
    expect(bad.status).toBe('rejected');
  });
  it('reúne os documentos em sequência, mantendo tamanho e giro, sem marcar onde cada um começa', async () => {
    const first = await PDFDocument.create();
    first.addPage([200, 300]);
    first.addPage([200, 300]).setRotation(degrees(90));
    first.setTitle('Contrato sigiloso');
    const second = await PDFDocument.create();
    second.addPage([500, 400]).setCropBox(10, 10, 300, 200);
    const prepared = await Promise.all([first, second].map(async (d) => sanitizePdf(await d.save())));
    const combined = await openPdf(await combinePreparedPdfs(prepared.map((p) => p.pdf)));
    expect(pageSizes(combined)).toEqual(prepared.flatMap((p) => p.pages));
    expect(combined.getTitle()).toBeUndefined();
  });
});
