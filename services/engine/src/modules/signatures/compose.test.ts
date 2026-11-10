import { writeFileSync } from 'node:fs';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFPage, PDFRawStream, rgb, StandardFonts } from 'pdf-lib';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { composeSignatureDocument, composeSignatureReport, type ComposeInput, type ComposeSigner } from './compose';
import { evidenceLog } from './evidence-log';

const composeSignatureFinal = async (prepared: Uint8Array, input: ComposeInput) => ({
  pdf: await composeSignatureDocument(prepared, input),
  report: await composeSignatureReport(input),
});

/** PNG 2×2 válido (o `embedPng` aceita; serve de assinatura e de minimapa). */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==',
  'base64',
);

async function original() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  page.drawText('Contrato de prestação de serviços', { x: 72, y: 760, size: 16, font: await doc.embedFont(StandardFonts.Helvetica), color: rgb(0, 0, 0) });
  return doc.save();
}

const at = (iso: string) => new Date(iso);
const signer = (o: Partial<ComposeSigner>): ComposeSigner => ({
  name: 'Maria da Silva',
  email: 'maria@example.com',
  cpf: '12345678909',
  birthDate: at('1990-05-01T00:00:00Z'),
  status: 'SIGNED',
  delivery: 'EMAIL',
  group: 1,
  viewedAt: at('2026-11-02T13:00:00Z'),
  signedAt: at('2026-11-02T13:05:00Z'),
  refusedAt: null,
  refusalReason: null,
  signedIp: '200.10.20.30',
  signedUserAgent: 'Mozilla/5.0',
  consentSha256: 'c'.repeat(64),
  consentVersion: '1',
  signedLocationStatus: 'GRANTED',
  signedLatitude: -23.55031,
  signedLongitude: -46.63391,
  signedLocationAccuracy: 18,
  codeVerifiedAt: at('2026-11-02T13:03:00Z'),
  signatureImage: PNG,
  signatureImageSha256: 'a'.repeat(64),
  initialsImage: null,
  initialsImageSha256: null,
  requireIdPhotos: false,
  idPhotos: [],
  ...o,
});

const composeInput = (overrides: Partial<ComposeInput> = {}): ComposeInput => ({
  envelopeId: 'env1',
  title: 'Contrato de prestação de serviços',
  publicCode: 'ABCD2345EFGH',
  officeName: 'Escritório Teste',
  createdAt: at('2026-11-02T12:00:00Z'),
  sentAt: at('2026-11-02T12:02:00Z'),
  completedAt: at('2026-11-02T13:12:00Z'),
  originalSha256: 'f'.repeat(64),
  preparedSha256: '0'.repeat(64),
  sequential: false,
  signers: [signer({})],
  fields: [],
  chainIntact: true,
  verifyUrl: 'https://app.orvya.net/verificar?code=ABCD2345EFGH',
  seal: { level: 'B-LT', holder: 'ORVYA DIGITAL LTDA', icpBrasil: true, isTest: false, tsa: true },
  events: [],
  ...overrides,
});

/** Lê as coordenadas e o texto realmente gravados em cada página (não só chamadas de desenho). */
async function pageRuns(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((page) => {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => doc.context.lookup(ref)) : [contents];
    const fonts = page.node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
    const cmaps = new Map<string, Map<string, string>>();
    for (const [name, ref] of fonts?.entries() ?? []) {
      const dict = doc.context.lookup(ref, PDFDict);
      const toUnicode = dict.lookup(PDFName.of('ToUnicode'));
      if (!(toUnicode instanceof PDFRawStream)) continue;
      const cmap = Buffer.from(decodePDFRawStream(toUnicode).decode()).toString('latin1');
      const chars = cmap.split('beginbfchar')[1]?.split('endbfchar')[0] ?? '';
      cmaps.set(name.decodeText(), new Map([...chars.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)].map(([, code, value]) => [
        code!.toUpperCase(), String.fromCharCode(...value!.match(/.{4}/g)!.map((hex) => Number.parseInt(hex, 16))),
      ])));
    }
    return streams.flatMap((stream) => {
      if (!(stream instanceof PDFRawStream)) return [];
      const content = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
      return [...content.matchAll(/BT\s*([\s\S]*?)\s*ET/g)].flatMap(([, block]) => {
        const name = /\/([^\s]+)\s+[\d.]+\s+Tf/.exec(block!)?.[1];
        const cmap = name ? cmaps.get(name) : undefined;
        return [...block!.matchAll(/([-\d.]+) ([-\d.]+) Tm\s*<([0-9A-Fa-f]+)>\s*Tj/g)].map(([, x, y, hex]) => ({
          text: cmap ? (hex!.match(/.{4}/g) ?? []).map((code) => cmap.get(code.toUpperCase()) ?? '?').join('')
            : Buffer.from(hex!, 'hex').toString('latin1'),
          x: Number(x), y: Number(y),
        }));
      });
    });
  });
}

afterEach(() => vi.restoreAllMocks());

/** Texto extraído com os mapas Unicode das fontes incorporadas e das fontes padrão do PDF. */
async function pdfText(bytes: Uint8Array) {
  return (await pageRuns(bytes)).flat().map((r) => r.text).join('\n');
}
async function imageCount(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')).length;
}

/** Operadores de cor do conteúdo das páginas; em tons de cinza, os três canais são sempre iguais. */
async function colorOperators(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().flatMap((page) => {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => doc.context.lookup(ref)) : [contents];
    return streams.flatMap((stream) => {
      if (!(stream instanceof PDFRawStream)) return [];
      const content = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
      return [...content.matchAll(/(?:^|\s)([\d.]+) ([\d.]+) ([\d.]+) (rg|RG)\b|(?:^|\s)[\d.]+ [\d.]+ [\d.]+ [\d.]+ (k|K)\b/g)]
        .filter(([, r, g, b, , cmyk]) => cmyk || r !== g || g !== b)
        .map(([match]) => match.trim());
    });
  });
}

describe('PDF final assinado', () => {
  it('acrescenta o Log com a marca Orvya, as assinaturas, o mapa e os eventos', async () => {
    const signers = [
      signer({ geo: { address: 'Praça da Sé, 1 - Sé, São Paulo/SP', map: PNG } }),
      signer({
        name: 'João Pereira',
        email: 'joao@example.com',
        cpf: null,
        signedLocationStatus: 'DENIED',
        signedLatitude: null,
        signedLongitude: null,
        requireIdPhotos: true,
        idPhotos: [
          { side: 'FRONT', sha256: 'd'.repeat(64), uploadedAt: at('2026-11-02T13:10:00Z'), image: PNG },
          { side: 'BACK', sha256: 'e'.repeat(64), uploadedAt: at('2026-11-02T13:11:00Z'), image: PNG },
        ],
      }),
    ];
    const logContext = {
      publicCode: 'ABCD2345EFGH',
      signers: [{ id: 's1', name: 'Maria da Silva', email: 'maria@example.com' }, { id: 's2', name: 'João Pereira', email: 'joao@example.com' }],
      operators: new Map([['u1', 'operador@escritorio.com.br']]),
      authPoints: new Map([['s1', ['E-mail', 'Token por e-mail', 'Geolocalização']]]),
    };
    const evidences = [
        { type: 'CREATED', text: 'Envelope criado.', actor: 'office:u1', ip: '10.0.0.1', payload: { originalSha256: 'f'.repeat(64) }, occurredAt: at('2026-11-02T12:00:00Z') },
        { type: 'UPDATED', text: 'Rascunho atualizado.', actor: 'office:u1', ip: null, payload: {}, occurredAt: at('2026-11-02T12:01:00Z') },
        { type: 'SENT', text: 'Enviado.', actor: 'office:u1', ip: '10.0.0.1', payload: { expiresAt: '2026-12-02T12:00:00Z' }, occurredAt: at('2026-11-02T12:02:00Z') },
        { type: 'SIGNED', text: 'Assinou.', actor: 'signer:s1', ip: '200.10.20.30', payload: { signerId: 's1', signatureImageSha256: 'a'.repeat(64), location: { status: 'GRANTED', latitude: -23.55031, longitude: -46.63391 } }, occurredAt: at('2026-11-02T13:05:00Z') },
        { type: 'COMPLETED', text: 'Concluído.', actor: 'system', ip: null, payload: {}, occurredAt: at('2026-11-02T13:12:00Z') },
    ];
    const events = evidenceLog(evidences, logContext);
    expect(events).toHaveLength(4);
    expect(events[0]!.message).toContain('Operador com email');
    expect(events[2]!.message).toContain('Maria da Silva assinou. Pontos de autenticação: E-mail, Token por e-mail, Geolocalização.');
    expect(events[2]!.message).toContain('Componente de assinatura Orvya web.');

    const input: ComposeInput = {
      envelopeId: 'env1',
      title: 'Contrato de prestação de serviços',
      publicCode: 'ABCD2345EFGH',
      officeName: 'Escritório Teste',
      createdAt: at('2026-11-02T12:00:00Z'),
      sentAt: at('2026-11-02T12:02:00Z'),
      completedAt: at('2026-11-02T13:12:00Z'),
      originalSha256: 'f'.repeat(64),
      preparedSha256: '0'.repeat(64),
      sequential: false,
      signers,
      fields: [{ signerIndex: 0, type: 'SIGNATURE', page: 1, x: 72, y: 120, w: 160, h: 50, value: null }],
      chainIntact: true,
      verifyUrl: 'https://app.orvya.net/verificar?code=ABCD2345EFGH',
      seal: { level: 'B-LT', holder: 'ORVYA DIGITAL LTDA', icpBrasil: true, isTest: false, tsa: true },
      events,
    };
    const { pdf, report } = await composeSignatureFinal(await original(), input);
    const final = await PDFDocument.load(pdf, { updateMetadata: false });
    expect(final.getPageCount()).toBeGreaterThanOrEqual(2);
    expect(final.getProducer()).toBe('Orvya');
    expect(final.getCreator()).toBe('Orvya');
    expect((await PDFDocument.load(report)).getPageCount()).toBe(final.getPageCount() - 1);
    if (process.env.COMPOSE_PREVIEW) {
      writeFileSync(process.env.COMPOSE_PREVIEW, pdf);
      writeFileSync(process.env.COMPOSE_PREVIEW.replace(/\.pdf$/, '-report.pdf'), report);
    }

    // A via leva o relatório inteiro depois do documento, com IP, localização e fotos.
    const finalText = await pdfText(pdf);
    const reportText = await pdfText(report);
    for (const secret of ['200.10.20.30', '10.0.0.1', '-23.5503', 'Praça da Sé', 'Anexos', 'DOCUMENTO OFICIAL']) {
      expect(finalText).toContain(secret);
      expect(reportText).toContain(secret);
    }
    expect(finalText).toContain('Maria da Silva assinou.');
    expect(finalText).toContain('Orvya - Documento ABCD2345EFGH - verifique em https://app.orvya.net/verificar');
    expect(finalText.replace(/\n/g, ' ')).toContain('Termos de Uso do Orvya.');
    // A marca antiga não pode aparecer no texto de nenhuma folha, nem no relatório.
    expect(finalText).not.toMatch(/od-?\s?sign/i);
    expect(reportText).not.toMatch(/od-?\s?sign/i);
    const bare = await composeSignatureFinal(await original(), {
      ...input,
      signers: [signer({ signedLocationStatus: null, signedLatitude: null, signedLongitude: null }), signer({ name: 'João Pereira' })],
    });
    expect(await imageCount(pdf)).toBeGreaterThan(await imageCount(bare.pdf));
    expect(await imageCount(report)).toBeGreaterThan(await imageCount(bare.report));
  });

  it('exibe frente e verso na mesma linha, proporcionais e com hashes completos, na via e no relatório', async () => {
    const images = vi.spyOn(PDFPage.prototype, 'drawImage');
    const frames = vi.spyOn(PDFPage.prototype, 'drawRectangle');
    const front = await sharp({ create: { width: 1000, height: 650, channels: 3, background: '#c4e3f1' } }).png().toBuffer();
    const back = await sharp({ create: { width: 600, height: 1000, channels: 3, background: '#e8e8e8' } }).jpeg().toBuffer();
    const { pdf, report } = await composeSignatureFinal(await original(), composeInput({
      signers: [signer({
        requireIdPhotos: true,
        idPhotos: [
          // Entrada invertida: a apresentação deve continuar frente à esquerda, verso à direita.
          { side: 'BACK', sha256: 'e'.repeat(64), uploadedAt: at('2026-11-02T13:11:00Z'), image: back },
          { side: 'FRONT', sha256: 'd'.repeat(64), uploadedAt: at('2026-11-02T13:10:00Z'), image: front },
        ],
      })],
    }));
    const photos = images.mock.calls.flatMap(([image, options], i) =>
      [1000, 600].includes(image.width) ? [{ image, options: options!, page: images.mock.contexts[i] }] : []);
    expect(photos).toHaveLength(4);
    expect(photos[0].page.doc.getTitle()).toContain('(assinado)');
    expect(photos[0].page).toBe(photos[1].page);
    const [f, b] = photos.slice(2);
    expect(f.image.width).toBe(1000);
    expect(b.image.width).toBe(600);
    expect(f.page).toBe(b.page);
    expect(f.page.doc.getTitle()).toContain('Log de assinaturas');
    expect(f.options.x! + f.options.width!).toBeLessThan(b.options.x!);
    expect(f.options.width! / f.options.height!).toBeCloseTo(1000 / 650);
    expect(b.options.width! / b.options.height!).toBeCloseTo(600 / 1000);
    expect(f.options.width).toBeGreaterThan(180);
    const photoFrames = frames.mock.calls.flatMap(([options], i) =>
      options?.height! >= 96 && options?.height! <= 132 && options?.width! > 240 && options?.width! < 260
        ? [{ options: options!, page: frames.mock.contexts[i] }] : []);
    expect(photoFrames).toHaveLength(4);
    expect(photoFrames[0].options.y).toBe(photoFrames[1].options.y);
    photos.forEach((photo, i) => {
      const frame = photoFrames[i].options;
      expect(photo.options.y).toBeGreaterThanOrEqual(frame.y!);
      expect(photo.options.y! + photo.options.height!).toBeLessThan(frame.y! + frame.height!);
      expect(photo.options.y).toBeGreaterThan(50);
    });
    const text = (await pdfText(report)).replace(/\s/g, '');
    expect(text).toContain('d'.repeat(64));
    expect(text).toContain('e'.repeat(64));
    expect(await pdfText(pdf)).toContain('DOCUMENTO OFICIAL');
    if (process.env.COMPOSE_PREVIEW) writeFileSync(process.env.COMPOSE_PREVIEW.replace(/\.pdf$/, '-photos.pdf'), report);
  });

  it('mantém evidências curtas consecutivas na mesma página, sem abrir folhas por seção', async () => {
    const events = [
      { at: at('2026-11-02T12:00:00Z'), message: 'Primeira evidência registrada.' },
      { at: at('2026-11-02T13:05:00Z'), message: 'Segunda evidência registrada.' },
    ];
    const { report } = await composeSignatureFinal(await original(), composeInput({ events }));
    const pages = await pageRuns(report);
    expect(pages).toHaveLength(1);
    const first = pages[0].find((r) => r.text === events[0].message)!;
    const second = pages[0].find((r) => r.text === events[1].message)!;
    expect(first.y - second.y).toBeCloseTo(17.35);
    expect(pages[0].some((r) => r.text === 'Validade e verificação')).toBe(true);
  });

  it('quebra apenas no limite da folha e não divide uma evidência que cabe em uma página', async () => {
    const events = Array.from({ length: 90 }, (_, i) => ({
      at: at('2026-11-02T13:05:00Z'),
      message: `INICIO${i} ${'Evidência registrada com detalhes de autenticação. '.repeat(i % 4 + 1)} FIM${i}`,
    }));
    const { report } = await composeSignatureFinal(await original(), composeInput({ events }));
    const pages = await pageRuns(report);
    expect(pages.length).toBeGreaterThan(2);
    for (let i = 0; i < events.length; i++) {
      const startPage = pages.findIndex((p) => p.some((r) => r.text.includes(`INICIO${i} `)));
      const endPage = pages.findIndex((p) => p.some((r) => r.text.endsWith(`FIM${i}`)));
      expect(startPage).toBeGreaterThanOrEqual(0);
      expect(startPage).toBe(endPage);
    }
    for (const [i, runs] of pages.entries()) {
      expect(runs.some((r) => r.text === `Página ${i + 1} de ${pages.length}`)).toBe(true);
      const content = runs.filter((r) => r.y > 38 && r.y < 784);
      expect(content.length).toBeGreaterThan(0);
      expect(Math.min(...content.map((r) => r.y))).toBeGreaterThanOrEqual(50);
    }
  });

  it('continua eventos e textos jurídicos maiores que uma folha sem invadir o rodapé', async () => {
    const events = [{ at: at('2026-11-02T13:05:00Z'), message: `INICIO-LONGO ${'Detalhamento da evidência. '.repeat(1000)} FIM-LONGO` }];
    const input = composeInput({ events });
    input.seal.holder = `INICIO-TITULAR ${'Razão social do titular. '.repeat(1000)} FIM-TITULAR`;
    const { report } = await composeSignatureFinal(await original(), input);
    const pages = await pageRuns(report);
    expect(pages.length).toBeGreaterThan(4);
    for (const marker of ['INICIO-LONGO', 'FIM-LONGO', 'INICIO-TITULAR', 'FIM-TITULAR']) {
      expect(pages.flat().filter((r) => r.text.includes(marker))).toHaveLength(1);
    }
    for (const runs of pages) {
      const content = runs.filter((r) => r.y > 38 && r.y < 784);
      expect(content.length).toBeGreaterThan(0);
      expect(Math.min(...content.map((r) => r.y))).toBeGreaterThanOrEqual(50);
      // Cada trecho de evento mantém a coluna de data, mesmo quando continua em outra folha.
      if (content.some((r) => r.text.includes('Detalhamento'))) {
        expect(content.some((r) => r.text === '2 nov 2026, 10:05:00')).toBe(true);
      }
    }
  });

  it('identifica fotos ausentes ou ilegíveis sem esconder os hashes registrados', async () => {
    const { pdf, report } = await composeSignatureFinal(await original(), composeInput({
      signers: [signer({
        requireIdPhotos: true,
        idPhotos: [{ side: 'FRONT', sha256: 'a'.repeat(64), uploadedAt: at('2026-11-02T13:10:00Z'), image: Buffer.from('corrompida') }],
      })],
    }));
    const text = await pdfText(report);
    expect(text.match(/Imagem indisponível/g)).toHaveLength(2);
    expect(text).toContain('Arquivo não registrado.');
    expect(text.replace(/\s/g, '')).toContain('a'.repeat(64));
    expect(await pdfText(pdf)).toContain('Imagem indisponível');
  });

  it('mantém cada par junto com vários signatários e respeita o rodapé dos anexos', async () => {
    const images = vi.spyOn(PDFPage.prototype, 'drawImage');
    const signers = Array.from({ length: 6 }, (_, i) => signer({
      name: `Participante ${i + 1}`,
      requireIdPhotos: true,
      idPhotos: [
        { side: 'FRONT', sha256: 'd'.repeat(64), uploadedAt: at('2026-11-02T13:10:00Z'), image: PNG },
        { side: 'BACK', sha256: 'e'.repeat(64), uploadedAt: at('2026-11-02T13:11:00Z'), image: PNG },
      ],
    }));
    const { report } = await composeSignatureFinal(await original(), composeInput({ signers }));
    const photos = images.mock.calls.flatMap(([image, options], i) => image.width === 2
      ? [{ page: images.mock.contexts[i], options: options! }] : []);
    expect(photos).toHaveLength(24);
    for (let i = 0; i < photos.length; i += 2) {
      expect(photos[i].page).toBe(photos[i + 1].page);
      expect(photos[i].options.y).toBe(photos[i + 1].options.y);
    }
    const pages = await pageRuns(report);
    expect(pages.length).toBeGreaterThan(2);
    const appendixPages = pages.filter((p) => p.some((r) => r.text === 'DOCUMENTO OFICIAL'));
    expect(appendixPages.length).toBeLessThan(6);
    for (const p of appendixPages) {
      for (const run of p.filter((r) => r.text.startsWith('Enviada em'))) expect(run.y).toBeGreaterThanOrEqual(50);
    }
    expect(pages.flat().some((r) => r.text.includes('sem conferir a identidade.') && r.y >= 50)).toBe(true);
  });

  it('reduz as fotos só quando a via passa do limite, avisando que o hash é do arquivo enviado', async () => {
    const noise = Buffer.from(Array.from({ length: 1800 * 1200 * 3 }, (_, i) => (i * 2654435761) >>> 24));
    const photo = await sharp(noise, { raw: { width: 1800, height: 1200, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
    const input = composeInput({
      signers: [signer({
        requireIdPhotos: true,
        idPhotos: [
          { side: 'FRONT', sha256: 'd'.repeat(64), uploadedAt: at('2026-11-02T13:10:00Z'), image: photo },
          { side: 'BACK', sha256: 'e'.repeat(64), uploadedAt: at('2026-11-02T13:11:00Z'), image: photo },
        ],
      })],
    });
    const note = 'o SHA-256 é o do arquivo enviado';
    const full = await composeSignatureDocument(await original(), input);
    expect((await pdfText(full)).replace(/\n/g, ' ')).not.toContain(note);
    const unchanged = await composeSignatureDocument(await original(), input, full.length);
    expect(unchanged.length).toBe(full.length);
    const limit = full.length - photo.length;
    const reduced = await composeSignatureDocument(await original(), input, limit);
    expect(reduced.length).toBeLessThanOrEqual(limit);
    const text = await pdfText(reduced);
    expect(text.replace(/\n/g, ' ')).toContain(note);
    expect(text.replace(/\s/g, '')).toContain('d'.repeat(64));
  });

  it('em envelope com vários documentos, cada via leva o relatório e lista todos', async () => {
    const documents = [
      { title: 'Contrato', publicCode: 'ABCD2345EFGH', originalSha256: 'f'.repeat(64), preparedSha256: '0'.repeat(64) },
      { title: 'Procuração', publicCode: 'WXYZ2345EFGH', originalSha256: '1'.repeat(64), preparedSha256: '2'.repeat(64) },
    ];
    const text = await pdfText(await composeSignatureDocument(await original(), composeInput({ documents, presentedSha256: '3'.repeat(64) })));
    for (const d of documents) expect(text).toContain(`${d.title} · Documento número #${d.publicCode}`);
  });

  it('fica só em tons de cinza, com o logotipo oficial pequeno e apenas no cabeçalho', async () => {
    const images = vi.spyOn(PDFPage.prototype, 'drawImage');
    const events = Array.from({ length: 60 }, (_, i) => ({ at: at('2026-11-02T13:05:00Z'), message: `Evidência ${i} registrada com detalhes de autenticação.` }));
    const icpBrasil = composeInput({ events, signers: [signer({ status: 'SIGNED' }), signer({ status: 'REFUSED' }), signer({ status: 'INVITED' })] });
    const { pdf, report } = await composeSignatureFinal(await original(), { ...icpBrasil, chainIntact: false });
    expect(await colorOperators(pdf)).toEqual([]);
    expect(await colorOperators(report)).toEqual([]);

    const pages = await pageRuns(report);
    expect(pages.length).toBeGreaterThan(1);
    const logos = images.mock.calls.filter(([image]) => image.width === 982 && image.height === 286);
    // O logotipo sai uma vez por página do Log, na via e no relatório.
    expect(logos).toHaveLength(2 * pages.length);
    for (const [, options] of logos) {
      expect(options?.height).toBe(11);
      expect(options?.width).toBeCloseTo((11 * 982) / 286);
      expect(options?.y).toBeGreaterThan(790);
    }
    for (const file of ['orvya-logo-gray.png', 'icp-brasil-gray.png']) {
      const { data } = await sharp(`public/brand/${file}`).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      for (let i = 0; i < data.length; i += 4) if (data[i + 3]) expect(new Set([data[i], data[i + 1], data[i + 2]]).size).toBe(1);
    }
    const doc = await PDFDocument.load(report);
    const fontNames = doc.context.enumerateIndirectObjects().flatMap(([, object]) =>
      object instanceof PDFDict ? [object.get(PDFName.of('BaseFont'))?.toString() ?? ''] : []);
    expect(fontNames.some((name) => name.includes('DMSans-Regular'))).toBe(true);
    expect(fontNames.some((name) => name.includes('DMSans-Bold'))).toBe(true);
  });

  it('repete os rótulos das colunas nas folhas seguintes da trilha', async () => {
    const events = Array.from({ length: 80 }, (_, i) => ({ at: at('2026-11-02T13:05:00Z'), message: `Evidência ${i}.` }));
    const { report } = await composeSignatureFinal(await original(), composeInput({ events }));
    const pages = await pageRuns(report);
    expect(pages.length).toBeGreaterThan(1);
    for (const runs of pages.filter((p) => p.some((r) => r.text.startsWith('Evidência')))) {
      expect(runs.some((r) => r.text === 'Data e hora')).toBe(true);
      expect(runs.some((r) => r.text === 'Evento')).toBe(true);
    }
  });
  it('não carimba os campos de quem recusou e registra a recusa com o motivo no relatório', async () => {
    const images = vi.spyOn(PDFPage.prototype, 'drawImage');
    const refusal = 'Discordo da cláusula de foro';
    const signers = [
      signer({}),
      signer({ name: 'João Pereira', email: 'joao@example.com', status: 'REFUSED', signedAt: null, refusedAt: at('2026-11-02T13:20:00Z'), refusalReason: refusal, signatureImage: PNG }),
      signer({ name: 'Ana Souza', email: 'ana@example.com', status: 'INVITED', signedAt: null, signatureImage: PNG }),
    ];
    const fields = signers.flatMap((_, signerIndex) => [
      { signerIndex, type: 'SIGNATURE', page: 1, x: 72, y: 120 + signerIndex * 80, w: 160, h: 50, value: null },
      { signerIndex, type: 'FULL_NAME', page: 1, x: 260, y: 120 + signerIndex * 80, w: 200, h: 20, value: null },
    ]);
    const { pdf, report } = await composeSignatureFinal(await original(), composeInput({ signers, fields }));
    // Só a assinatura de quem assinou é estampada na página do documento.
    const stamps = images.mock.calls.filter(([image], i) => image.width === 2 && images.mock.contexts[i] === images.mock.contexts[0]);
    expect(stamps).toHaveLength(1);
    const [documentPage] = await pageRuns(pdf);
    const pageText = documentPage!.map((r) => r.text).join('\n');
    expect(pageText).toContain('Assinado eletronicamente por Maria da Silva em 02/11/2026');
    expect(pageText).not.toContain('João Pereira');
    expect(pageText).not.toContain('Ana Souza');
    // O relatório mostra a recusa com data e motivo, e quem não chegou a assinar.
    for (const text of [(await pdfText(report)).replace(/\n/g, ' '), (await pdfText(pdf)).replace(/\n/g, ' ')]) {
      expect(text).toContain(`Recusou em 2 nov 2026 às 10:20:00. Motivo: ${refusal}`);
      expect(text).toContain('Não assinou');
      expect(text).toContain('João Pereira');
    }
  });

  it('em documento com muitas páginas, rubrica cada folha, formata os campos e põe o rodapé em todas', async () => {
    const images = vi.spyOn(PDFPage.prototype, 'drawImage');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 15; i++) doc.addPage([595.28, 841.89]).drawText(`Cláusula da página ${i}`, { x: 72, y: 760, size: 12, font });
    const prepared = await doc.save();
    const initials = await sharp({ create: { width: 3, height: 3, channels: 3, background: '#333333' } }).png().toBuffer();
    const pages = Array.from({ length: 15 }, (_, i) => i + 1);
    const fields = [
      // Quem tem rubrica cadastrada recebe a imagem; sem ela e sem assinatura desenhada, as iniciais em itálico.
      ...pages.map((page) => ({ signerIndex: 0, type: 'INITIALS', page, x: 500, y: 40, w: 60, h: 30, value: null })),
      ...pages.map((page) => ({ signerIndex: 1, type: 'INITIALS', page, x: 420, y: 40, w: 60, h: 30, value: null })),
      { signerIndex: 0, type: 'CPF', page: 15, x: 72, y: 200, w: 160, h: 20, value: null },
      { signerIndex: 0, type: 'DATE_SIGNED', page: 15, x: 72, y: 170, w: 160, h: 20, value: null },
      { signerIndex: 1, type: 'TEXT', page: 15, x: 72, y: 140, w: 200, h: 20, value: '  Testemunha  ' },
      // Campo numa página que o documento não tem: ignorado, sem derrubar a composição.
      { signerIndex: 0, type: 'SIGNATURE', page: 16, x: 72, y: 120, w: 160, h: 50, value: null },
    ];
    const signers = [
      signer({ initialsImage: initials, initialsImageSha256: 'b'.repeat(64) }),
      signer({ name: 'João Pereira da Costa', email: 'joao@example.com', signatureImage: null, signatureImageSha256: null }),
    ];
    const { pdf, report } = await composeSignatureFinal(prepared, composeInput({ signers, fields }));
    const final = await PDFDocument.load(pdf);
    const reportPages = (await PDFDocument.load(report)).getPageCount();
    expect(final.getPageCount()).toBe(15 + reportPages);
    const stamped = images.mock.calls.filter(([image]) => image.width === 3);
    expect(stamped).toHaveLength(15);
    const runs = await pageRuns(pdf);
    for (const [i, page] of runs.slice(0, 15).entries()) {
      const texts = page.map((r) => r.text);
      expect(texts).toContain(`Cláusula da página ${i + 1}`);
      expect(texts).toContain('Orvya - Documento ABCD2345EFGH - verifique em https://app.orvya.net/verificar');
      // "João Pereira da Costa" → JPC: partículas curtas em minúscula ficam fora.
      expect(texts).toContain('JPC');
    }
    const last = runs[14]!.map((r) => r.text);
    expect(last).toContain('123.456.789-09');
    expect(last).toContain('02/11/2026');
    expect(last).toContain('Testemunha');
    // As folhas do relatório não levam rubricas nem o rodapé do documento.
    for (const page of runs.slice(15)) expect(page.map((r) => r.text)).not.toContain('JPC');
  });
});
