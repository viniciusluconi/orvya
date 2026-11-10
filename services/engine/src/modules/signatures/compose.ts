import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { formatInTimeZone } from 'date-fns-tz';
import fontkit from '@pdf-lib/fontkit';
import {
  degrees,
  grayscale,
  PDFDocument,
  PDFString,
  StandardFonts,
  type Color,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib';
import sharp from 'sharp';
const APP_TIMEZONE = 'America/Sao_Paulo';
import { pngSidesWithin } from './images';
import {
  maskCpfDigits,
  maskEmail,
  SIGNATURE_LOCATION_STATUS_LABELS,
  type SignatureLocationStatusValue,
} from '@orvya/shared';
import { mapsUrl } from '../../core/google-maps.service';
import { tokenValues } from '../../core/tokens';

/**
 * PDF final da Assinatura digital (origem: ODSign, `lib/pdf.ts › finalizePdf`), em layout compacto,
 * só em tons de cinza e com o logotipo Orvya. As páginas do documento original mantêm o tamanho e o conteúdo: recebem só os campos
 * preenchidos carimbados nas posições do editor (assinatura e rubrica como imagem, data, nome, CPF e
 * texto) e o rodapé "Orvya - Documento <código> - verifique em <endereço>". Depois delas vem o
 * relatório completo (Log de assinaturas): documento e hash do original; cada signatário com a situação, a localização
 * informada pelo navegador (com endereço e minimapa do Google Maps, quando configurado no Super
 * Admin) e os pontos de autenticação; o log de eventos da trilha de evidências; os anexos (fotos
 * do documento pessoal, com o SHA-256 de cada lado: a plataforma registra o envio e não confere a
 * identidade); e a validade jurídica (com a marca ICP-Brasil quando o selo usa certificado
 * ICP-Brasil de produção). O Log sozinho vira também o artefato `REPORT`. Salvo sem object streams porque o selo PAdES
 * (`pades.ts`) é aplicado depois, de forma incremental.
 */

/** Selo previsto (o relatório é montado antes do selo, com o nível que o serviço vai aplicar). */
export type SealInfo = {
  level: string;
  holder: string;
  icpBrasil: boolean;
  isTest: boolean;
  tsa: boolean;
};

export type ComposeField = {
  signerIndex: number;
  type: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  value: string | null;
};

/** Lado da foto do documento pessoal; `image` (JPEG ou PNG) só quando o arquivo pôde ser lido. */
export type ComposeIdPhoto = {
  side: 'FRONT' | 'BACK';
  sha256: string;
  uploadedAt: Date;
  image?: Uint8Array | null;
  /** A via leva cópia reduzida da imagem; o `sha256` continua sendo o do arquivo enviado. */
  reduced?: boolean;
};

export type ComposeSigner = {
  name: string;
  email: string | null;
  cpf: string | null;
  /** Data de nascimento informada ao assinar (`@db.Date`, meia-noite UTC; ausente nas assinaturas anteriores à exigência). */
  birthDate?: Date | null;
  status: string;
  delivery: string;
  group: number;
  viewedAt: Date | null;
  signedAt: Date | null;
  refusedAt: Date | null;
  refusalReason: string | null;
  signedIp: string | null;
  signedUserAgent: string | null;
  consentSha256: string | null;
  /** Versão da declaração aceita (assinaturas antigas não a têm no relatório: vale a atual). */
  consentVersion?: string | null;
  /** Localização informada pelo navegador ao assinar (ausente em assinaturas anteriores ao recurso). */
  signedLocationStatus?: string | null;
  signedLatitude?: number | null;
  signedLongitude?: number | null;
  signedLocationAccuracy?: number | null;
  codeVerifiedAt: Date | null;
  signatureImage: Uint8Array | null;
  signatureImageSha256: string | null;
  initialsImage: Uint8Array | null;
  initialsImageSha256: string | null;
  requireIdPhotos: boolean;
  idPhotos: ComposeIdPhoto[];
  /** Endereço e minimapa (PNG) do Google Maps para a localização autorizada; ausentes sem a chave. */
  geo?: { address?: string | null; map?: Uint8Array | null } | null;
};

/** Linha do Log: momento e mensagem montada da trilha de evidências (`evidence-log.ts`). */
export type ComposeEvent = { at: Date; message: string };

export type ComposeDocument = { title: string; publicCode: string; originalSha256: string; preparedSha256: string };

export type ComposeInput = {
  envelopeId: string;
  title: string;
  publicCode: string;
  officeName: string;
  createdAt: Date;
  sentAt: Date | null;
  completedAt: Date;
  originalSha256: string;
  preparedSha256: string;
  /** Hash do PDF com todos os documentos, o que os signatários leram (envelope com mais de um documento). */
  presentedSha256?: string;
  /** Todos os documentos do envelope, para o relatório listar cada um. */
  documents?: ComposeDocument[];
  sequential: boolean;
  signers: ComposeSigner[];
  fields: ComposeField[];
  chainIntact: boolean;
  verifyUrl: string;
  seal: SealInfo;
  events: ComposeEvent[];
};

const A4: [number, number] = [595.28, 841.89];
const M = 40;
const W = A4[0] - 2 * M;
/** Topo e base da área de conteúdo do Log, entre o cabeçalho e o rodapé. */
const PAGE_TOP = A4[1] - 58;
const BOTTOM = 50;
const LOGO_H = 11;
const LOG_VERSION = 'v1.1.0';
// Só tons de cinza, dos mesmos tokens do aplicativo: `grayscale` grava o PDF em DeviceGray.
const tokenGray = (token: string) => {
  const hex = tokenValues[token].replace('#', '');
  return grayscale([0, 2, 4].reduce((sum, i) => sum + Number.parseInt(hex.slice(i, i + 2), 16), 0) / (3 * 255));
};
const BLACK = grayscale(0);
const WHITE = grayscale(1);
const INK = tokenGray('color-text');
const GRAY = tokenGray('color-text-muted');
const RULE = tokenGray('color-gray-300');
const HAIRLINE = tokenGray('color-gray-200');
const SURFACE = tokenGray('color-gray-100');
// Escala do Log em pontos PDF, mais compacta que a da interface.
const TITLE = 13;
const SECTION = 9;
const BODY = 8;
const TEXT = 7.5;
const LABEL = 6.5;
/** Courier de 6,5 pt: um SHA-256 inteiro cabe em uma linha de coluna larga. */
const HASH = 6.5;
const LEADING = 1.38;
/** Respiro acima e abaixo do conteúdo de cada linha de tabela. */
const PAD = 3.5;
/** Distância entre seções. */
const GAP = 14;
const dateOnly = (d: Date) => formatInTimeZone(d, APP_TIMEZONE, 'dd/MM/yyyy');
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** Datas do Log, em Brasília: "12 ago 2026, 09:55:08", "12 ago 2026 às 09:55:08" e "12 de agosto de 2026". */
export const logDate = {
  short: (d: Date) => `${Number(formatInTimeZone(d, APP_TIMEZONE, 'd'))} ${MONTHS[Number(formatInTimeZone(d, APP_TIMEZONE, 'M')) - 1]!.slice(0, 3)} ${formatInTimeZone(d, APP_TIMEZONE, 'yyyy, HH:mm:ss')}`,
  at: (d: Date) => `${Number(formatInTimeZone(d, APP_TIMEZONE, 'd'))} ${MONTHS[Number(formatInTimeZone(d, APP_TIMEZONE, 'M')) - 1]!.slice(0, 3)} ${formatInTimeZone(d, APP_TIMEZONE, "yyyy 'às' HH:mm:ss")}`,
  long: (d: Date) => `${Number(formatInTimeZone(d, APP_TIMEZONE, 'd'))} de ${MONTHS[Number(formatInTimeZone(d, APP_TIMEZONE, 'M')) - 1]} de ${formatInTimeZone(d, APP_TIMEZONE, 'yyyy')}`,
};
// Coluna `@db.Date`: a data vem à meia-noite UTC e não passa pelo fuso.
type Fonts = { regular: PDFFont; bold: PDFFont; italic: PDFFont };

// ---------- Texto (compatibilidade com os caracteres usados no PDF e nos hashes) ----------

const CP1252_EXTRA = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d,
  0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e,
  0x0178,
]);
const MAP: Record<string, string> = {
  '−': '-',
  '‐': '-',
  '‑': '-',
  ' ': ' ',
  '​': '',
  '\t': ' ',
  '✓': '[x]',
  '→': '->',
};

export function winAnsi(s: string): string {
  let out = '';
  for (const ch of (s ?? '').normalize('NFC')) {
    const cp = ch.codePointAt(0)!;
    if (MAP[ch] !== undefined) out += MAP[ch];
    else if ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa1 && cp <= 0xff) || CP1252_EXTRA.has(cp)) out += ch;
    else if (cp === 0x0a || cp === 0x0d) out += ' ';
    else {
      const base = ch.normalize('NFD').replace(/\p{M}/gu, '');
      out += base && base !== ch && [...base].every((c) => c.codePointAt(0)! < 0x7f) ? base : '?';
    }
  }
  return out;
}

function fitSize(t: string, font: PDFFont, max: number, width: number, min: number) {
  let size = max;
  while (size > min && font.widthOfTextAtSize(t, size) > width) size -= 0.25;
  return size;
}

// ---------- Espaço visual da página (respeita /Rotate), como no editor de campos ----------

/**
 * Origem no canto inferior esquerdo da página exibida (CropBox já girado por `/Rotate`), em pontos
 * (ODSign, `stamp.ts › visualPage`): `at(vx, vy)` converte para o espaço do PDF e `rotate` é o giro
 * a aplicar no desenho para o conteúdo aparecer na vertical.
 */
function visualPage(page: PDFPage) {
  const box = page.getCropBox();
  const rot = (((page.getRotation().angle % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const swap = rot === 90 || rot === 270;
  const at = (vx: number, vy: number) => {
    const [ux, uy] =
      rot === 90
        ? [box.width - vy, vx]
        : rot === 180
          ? [box.width - vx, box.height - vy]
          : rot === 270
            ? [vy, box.height - vx]
            : [vx, vy];
    return { x: box.x + ux, y: box.y + uy };
  };
  return { vw: swap ? box.height : box.width, vh: swap ? box.width : box.height, rotate: degrees(rot), at };
}

/**
 * Marcas das páginas do assinador, lidas uma vez por processo: arquivos locais incluídos na imagem
 * do app/worker, sem rede durante a composição ou o selo. Uma falha de leitura não fica em cache.
 */
const brandFiles = new Map<string, Promise<Buffer>>();
function brandFile(name: string): Promise<Buffer> {
  let file = brandFiles.get(name);
  if (!file) {
    file = readFile(join(process.cwd(), 'public/brand', name));
    file.catch(() => brandFiles.delete(name));
    brandFiles.set(name, file);
  }
  return file;
}

/** PNG em cinza derivado do SVG oficial do Orvya (`pnpm signatures:logo`). */
async function embedLogo(doc: PDFDocument): Promise<PDFImage | null> {
  return brandFile('orvya-logo-gray.png')
    .then((bytes) => doc.embedPng(bytes))
    .catch(() => null);
}

/** Rodapé das páginas do documento original (as páginas do assinador têm o próprio). */
function drawFooter(page: PDFPage, text: string, font: PDFFont) {
  const v = visualPage(page);
  const t = winAnsi(text);
  const size = fitSize(t, font, 6.5, v.vw - 24, 4);
  const w = font.widthOfTextAtSize(t, size);
  page.drawRectangle({
    ...v.at((v.vw - w) / 2 - 3, 3),
    width: w + 6,
    height: size + 4,
    rotate: v.rotate,
    color: WHITE,
    opacity: 0.8,
  });
  page.drawText(t, { ...v.at((v.vw - w) / 2, 5), rotate: v.rotate, size, font, color: GRAY });
}

const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 2 || /^[A-ZÀ-Ý]/.test(p))
    .map((p) => p[0]!.toUpperCase())
    .slice(0, 4)
    .join('');

function fieldText(f: ComposeField, s: ComposeSigner): string | null {
  const v = f.value?.trim() || null;
  switch (f.type) {
    case 'DATE_SIGNED':
      return s.signedAt ? dateOnly(s.signedAt) : null;
    case 'FULL_NAME':
      return s.name;
    case 'CPF': {
      const d = (v ?? s.cpf ?? '').replace(/\D/g, '');
      return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : v;
    }
    case 'SIGNATURE':
    case 'INITIALS':
      return null;
    default:
      return v;
  }
}

/**
 * Lado máximo de um PNG decodificado aqui: o `embedPng` aloca os pixels pelos lados do `IHDR`, e
 * imagens gravadas antes da conferência no envio (26/10/2026) poderiam derrubar o worker.
 */
const EMBED_PNG_MAX_SIDE = 4096;

/** Imagem PNG ou JPEG (pela assinatura do formato); `null` se não puder ser incluída. */
async function embedImage(doc: PDFDocument, bytes: Uint8Array | null | undefined): Promise<PDFImage | null> {
  if (!bytes || bytes.length < 4) return null;
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await doc.embedJpg(bytes);
    if (!pngSidesWithin(bytes, EMBED_PNG_MAX_SIDE)) return null;
    return await doc.embedPng(bytes);
  } catch {
    return null;
  }
}

/**
 * Carimbos dos campos (ODSign, `stamp.ts › stampFields`): representação visual, sem valor
 * criptográfico; só de quem assinou. Assinatura e rubrica usam a imagem do signatário (sem ela, o
 * nome ou as iniciais em itálico), com a legenda "Assinado eletronicamente por … em …". Um
 * envelope pode não ter campo nenhum: a assinatura aparece então só no relatório.
 */
async function stampFields(doc: PDFDocument, input: ComposeInput, fonts: Fonts) {
  const pages = doc.getPages();
  const images = new Map<Uint8Array, PDFImage | null>();
  const image = async (bytes: Uint8Array | null) => {
    if (!bytes) return null;
    if (!images.has(bytes)) images.set(bytes, await embedImage(doc, bytes));
    return images.get(bytes) ?? null;
  };
  for (const f of input.fields) {
    const s = input.signers[f.signerIndex];
    const page = pages[f.page - 1];
    if (!s || s.status !== 'SIGNED' || !page) continue;
    const v = visualPage(page);
    const { x, y } = f;
    const w = Math.max(4, f.w);
    const h = Math.max(4, f.h);
    if (f.type === 'SIGNATURE' || f.type === 'INITIALS') {
      const capH = f.type === 'SIGNATURE' && h >= 24 ? 6 : 0;
      const img = await image(
        f.type === 'SIGNATURE' ? s.signatureImage : (s.initialsImage ?? s.signatureImage),
      );
      if (img) {
        const scale = Math.min(w / img.width, (h - capH) / img.height);
        const iw = img.width * scale;
        const ih = img.height * scale;
        page.drawImage(img, {
          ...v.at(x + (w - iw) / 2, y + capH + (h - capH - ih) / 2),
          width: iw,
          height: ih,
          rotate: v.rotate,
        });
      } else {
        const t = winAnsi(f.type === 'INITIALS' ? initialsOf(s.name) : s.name);
        const size = fitSize(t, fonts.italic, Math.min(18, (h - capH) * 0.6), w - 4, 5);
        page.drawText(t, {
          ...v.at(
            x + (w - fonts.italic.widthOfTextAtSize(t, size)) / 2,
            y + capH + (h - capH - size) / 2 + 1,
          ),
          rotate: v.rotate,
          size,
          font: fonts.italic,
          color: INK,
        });
      }
      if (capH) {
        const cap = winAnsi(
          `Assinado eletronicamente por ${s.name}${s.signedAt ? ` em ${dateOnly(s.signedAt)}` : ''}`,
        );
        const size = fitSize(cap, fonts.regular, 4.5, w, 3);
        page.drawText(cap, {
          ...v.at(x + (w - fonts.regular.widthOfTextAtSize(cap, size)) / 2, y + 0.5),
          rotate: v.rotate,
          size,
          font: fonts.regular,
          color: GRAY,
        });
      }
      continue;
    }
    const text = fieldText(f, s);
    if (!text) continue;
    const t = winAnsi(text);
    const size = fitSize(t, fonts.regular, Math.min(11, h * 0.7), w - 2, 4);
    page.drawText(t, {
      ...v.at(x + 1, y + (h - size) / 2 + 1),
      rotate: v.rotate,
      size,
      font: fonts.regular,
      color: BLACK,
    });
  }
}

// ---------- Log de assinaturas (páginas A4 compactas, em tons de cinza) ----------

type Run = { text: string; font: PDFFont; size: number; color: Color; link?: string };

/** Distribui os trechos em linhas de até `maxW` pontos, quebrando palavras maiores que a linha. */
function layout(runs: Run[], maxW: number): Run[][] {
  const lines: Run[][] = [[]];
  let w = 0;
  for (const r of runs) {
    for (const word of winAnsi(r.text).split(/(?<=\s)/)) {
      const chunks: string[] = [];
      let rest = word;
      while (r.font.widthOfTextAtSize(rest.trimEnd(), r.size) > maxW && rest.length > 1) {
        let n = rest.length - 1;
        while (n > 1 && r.font.widthOfTextAtSize(rest.slice(0, n), r.size) > maxW) n--;
        chunks.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      chunks.push(rest);
      for (const c of chunks) {
        if (w > 0 && w + r.font.widthOfTextAtSize(c.trimEnd(), r.size) > maxW) {
          lines.push([]);
          w = 0;
        }
        if (w === 0 && !c.trim()) continue;
        lines[lines.length - 1]!.push({ ...r, text: c });
        w += r.font.widthOfTextAtSize(c, r.size);
      }
    }
  }
  return lines;
}

function addLink(page: PDFPage, x: number, y: number, w: number, h: number, url: string) {
  const ctx = page.doc.context;
  const annot = ctx.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [x, y, x + w, y + h],
    Border: [0, 0, 0],
    A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
  });
  page.node.addAnnot(ctx.register(annot));
}

/** Desenha uma linha com a base em `y`; os trechos com `link` ficam clicáveis e sublinhados. */
function drawLine(page: PDFPage, line: Run[], x: number, y: number) {
  const merged: Run[] = [];
  for (const r of line) {
    const last = merged[merged.length - 1];
    if (last && last.font === r.font && last.size === r.size && last.color === r.color && last.link === r.link)
      last.text += r.text;
    else merged.push({ ...r });
  }
  for (const r of merged) {
    const text = r === merged[merged.length - 1] ? r.text.trimEnd() : r.text;
    page.drawText(text, { x, y, size: r.size, font: r.font, color: r.color });
    const w = r.font.widthOfTextAtSize(text, r.size);
    if (r.link) {
      addLink(page, x, y - 2, w, r.size + 3, r.link);
      page.drawLine({ start: { x, y: y - 1.2 }, end: { x: x + w, y: y - 1.2 }, thickness: 0.35, color: r.color });
    }
    x += w;
  }
}

const lineSize = (line: Run[]) => (line.length ? Math.max(...line.map((r) => r.size)) : TEXT);
const lineHeight = (line: Run[]) => lineSize(line) * LEADING;
const linesHeight = (ls: Run[][]) => ls.reduce((h, l) => h + lineHeight(l), 0);
/** Base do texto de uma linha cujo topo está em `top`, centrada pela altura das maiúsculas. */
const textBase = (top: number, line: Run[]) => top - (lineHeight(line) + 0.7 * lineSize(line)) / 2;

/** Situação pela forma, sem cor: círculo cheio com visto, ou vazado com X (recusa) ou relógio. */
function statusIcon(page: PDFPage, cx: number, cy: number, status: string) {
  const signed = status === 'SIGNED';
  page.drawCircle({ x: cx, y: cy, size: 4.5, ...(signed ? { color: INK } : { borderColor: GRAY, borderWidth: 0.7 }) });
  const path = signed
    ? 'M -2 0.1 L -0.6 1.5 L 2.1 -1.4'
    : status === 'REFUSED'
      ? 'M -1.6 -1.6 L 1.6 1.6 M 1.6 -1.6 L -1.6 1.6'
      : 'M 0 -2.4 L 0 0 L 1.6 1.1';
  page.drawSvgPath(path, { x: cx, y: cy, borderColor: signed ? WHITE : GRAY, borderWidth: 0.8 });
}

const verifyBase = (url: string) => url.replace(/[?#].*$/, '');

/** Coordenadas com a precisão (ODSign, `formatCoords`), ou o motivo de não haver; `null` antes do recurso. */
function locationText(s: ComposeSigner): string | null {
  if (!s.signedLocationStatus) return null;
  if (s.signedLocationStatus === 'GRANTED' && s.signedLatitude != null && s.signedLongitude != null)
    return `${s.signedLatitude.toFixed(4)}, ${s.signedLongitude.toFixed(4)}${s.signedLocationAccuracy != null ? ` (±${Math.max(1, Math.round(s.signedLocationAccuracy))} m)` : ''}`;
  return (
    SIGNATURE_LOCATION_STATUS_LABELS[s.signedLocationStatus as SignatureLocationStatusValue] ??
    'Não registrada'
  );
}

/** Pontos de autenticação do signatário, na ordem do ODSign. */
export function authPoints(s: ComposeSigner): string[] {
  return [
    s.delivery === 'EMAIL' ? 'E-mail' : 'Link pessoal entregue pelo escritório',
    s.codeVerifiedAt ? 'Token por e-mail' : null,
    s.birthDate ? 'CPF e data de nascimento' : s.cpf ? 'CPF' : null,
    s.idPhotos.length ? 'Foto do documento oficial' : null,
    s.signatureImage || s.signatureImageSha256 ? 'Assinatura manuscrita' : null,
    s.signedLocationStatus === 'GRANTED' ? 'Geolocalização' : null,
  ].filter((v): v is string => Boolean(v));
}

type Cell = { x: number; lines: Run[][]; /** Repetida quando a linha continua em outra folha. */ sticky?: boolean };

/** Páginas do Log: cabeçalho com o logotipo e o fuso; rodapé com o código e a numeração (no fim). */
async function appendLog(doc: PDFDocument, input: ComposeInput, fonts: Fonts) {
  const { regular: font, bold } = fonts;
  const mono = await doc.embedFont(StandardFonts.Courier);
  const logo = await embedLogo(doc);
  const run = (text: string, f = font, size = TEXT, color: Color = INK, link?: string): Run => ({
    text,
    font: f,
    size,
    color,
    link,
  });
  const labeled = (label: string, value: string, fitW?: number) => {
    const key = `${label}: `;
    // Valor sem espaços (e-mail, IPv6) reduz um pouco em vez de deixar o rótulo sozinho na linha.
    const size = fitW ? fitSize(winAnsi(value), font, TEXT, fitW - font.widthOfTextAtSize(key, TEXT), LABEL) : TEXT;
    return [run(key, font, TEXT, GRAY), run(value, font, size)];
  };
  const logPages: PDFPage[] = [];
  let page!: PDFPage;
  /** Topo da próxima linha; `pageStart` é onde o conteúdo começa na folha atual. */
  let y = 0;
  let pageStart = 0;
  let tableHeader: (() => void) | null = null;

  const rule = (color: Color = HAIRLINE) =>
    page.drawLine({ start: { x: M, y }, end: { x: M + W, y }, thickness: 0.5, color });
  const newPage = () => {
    page = doc.addPage(A4);
    logPages.push(page);
    const top = A4[1] - 28;
    if (logo) page.drawImage(logo, { x: M, y: top - LOGO_H, width: (LOGO_H * logo.width) / logo.height, height: LOGO_H });
    else page.drawText('Orvya', { x: M, y: top - LOGO_H * 0.7, size: LOGO_H * 0.85, font: bold, color: INK });
    const meta = winAnsi(`Datas e horários em GMT -03:00 Brasília  ·  Log gerado em ${logDate.long(input.completedAt)}  ·  Versão ${LOG_VERSION}`);
    page.drawText(meta, { x: M + W - font.widthOfTextAtSize(meta, LABEL), y: top - LOGO_H * 0.58, size: LABEL, font, color: GRAY });
    y = A4[1] - 46;
    rule(RULE);
    y = PAGE_TOP;
    tableHeader?.();
    pageStart = y;
  };
  const ensure = (h: number) => {
    // Blocos maiores que uma folha continuam linha a linha; nunca criam páginas vazias.
    if (y - Math.min(h, pageStart - BOTTOM) < BOTTOM && y < pageStart) newPage();
  };
  const lines = (ls: Run[][], x: number) => {
    for (const l of ls) {
      ensure(lineHeight(l));
      drawLine(page, l, x, textBase(y, l));
      y -= lineHeight(l);
    }
  };
  const HEADING_H = SECTION * LEADING + 4;
  /** Título da seção, mantido junto do primeiro bloco (`nextH`). */
  const section = (title: string, nextH: number) => {
    tableHeader = null;
    ensure(GAP + HEADING_H + nextH);
    if (y < pageStart) y -= GAP;
    page.drawText(winAnsi(title), { x: M, y: y - SECTION, size: SECTION, font: bold, color: INK });
    y -= HEADING_H;
  };
  const HEADER_H = LABEL * LEADING + 4;
  /** Seção em forma de tabela: os rótulos das colunas se repetem em cada folha. */
  const table = (title: string, columns: { x: number; label: string }[], firstRowH: number) => {
    section(title, HEADER_H + firstRowH);
    const header = () => {
      for (const c of columns) page.drawText(winAnsi(c.label), { x: c.x, y: y - LABEL - 0.5, size: LABEL, font: bold, color: GRAY });
      y -= HEADER_H;
      rule(RULE);
    };
    header();
    tableHeader = header;
  };
  const rowHeight = (cells: Cell[], minH = 0) => Math.max(minH, ...cells.map((c) => linesHeight(c.lines))) + 2 * PAD;
  /** Linha de tabela: fica inteira quando cabe em uma folha; maior que isso, continua na seguinte. */
  const row = (cells: Cell[], minH = 0, paint?: (top: number) => void) => {
    ensure(rowHeight(cells, minH));
    const firstPage = page;
    const firstTop = y - PAD;
    paint?.(firstTop);
    const queues = cells.map((c) => [...c.lines]);
    for (;;) {
      const top = y - PAD;
      let bottom = top;
      cells.forEach((c, i) => {
        const queue = c.sticky ? [...c.lines] : queues[i]!;
        let cursor = top;
        while (queue.length && cursor - lineHeight(queue[0]!) >= BOTTOM) {
          const line = queue.shift()!;
          drawLine(page, line, c.x, textBase(cursor, line));
          cursor -= lineHeight(line);
        }
        bottom = Math.min(bottom, cursor);
      });
      y = bottom;
      if (queues.every((queue, i) => cells[i]!.sticky || !queue.length)) break;
      newPage();
    }
    if (page === firstPage) y = Math.min(y, firstTop - minH);
    y -= PAD;
    rule();
  };

  // Documento
  newPage();
  lines(layout([run('LOG DE ASSINATURAS', bold, LABEL, GRAY)], W), M);
  y -= 1;
  lines(layout([run(input.title, bold, TITLE)], W), M);
  const KV_W = 196;
  const kv = (label: string, value: string) =>
    row([
      { x: M, lines: layout([run(label, font, TEXT, GRAY)], KV_W - 10) },
      { x: M + KV_W, lines: layout([run(value, mono, HASH)], W - KV_W) },
    ]);
  const hashes = (original: string, prepared: string) => {
    kv('Hash do documento original (SHA256)', original);
    kv('Hash do PDF enviado para assinatura (SHA256)', prepared);
  };
  const presented = () => {
    if (input.presentedSha256)
      kv('Hash do PDF lido pelos signatários, com todos os documentos do envelope (SHA256)', input.presentedSha256);
  };
  if (input.documents && input.documents.length > 1) {
    y -= 5;
    rule(RULE);
    for (const d of input.documents) {
      row([{ x: M, lines: layout([run(`${d.title} · Documento número #${d.publicCode}`, bold)], W) }]);
      hashes(d.originalSha256, d.preparedSha256);
    }
    presented();
  } else {
    lines(layout([run(`Documento número #${input.publicCode}`, font, BODY, GRAY)], W), M);
    y -= 5;
    rule(RULE);
    hashes(input.originalSha256, input.preparedSha256);
    presented();
  }

  // Assinaturas: identificação, situação e localização lado a lado, com o minimapa na última coluna.
  const maps = await Promise.all(input.signers.map((s) => embedImage(doc, s.geo?.map)));
  const hasMaps = maps.some(Boolean);
  const ICON_W = 14;
  const COL_GAP = 9;
  const MAP_W = 86;
  const MAP_H = MAP_W / 1.5;
  const [nameW, authW, locW] = hasMaps ? [136, 146, 106] : [150, 200, W - ICON_W - 350 - 2 * COL_GAP];
  const nameX = M + ICON_W;
  const authX = nameX + nameW + COL_GAP;
  const locX = authX + authW + COL_GAP;
  for (const [i, s] of input.signers.entries()) {
    const map = maps[i];
    const status =
      s.status === 'SIGNED'
        ? `Assinou em ${s.signedAt ? logDate.at(s.signedAt) : '-'}`
        : s.status === 'REFUSED'
          ? `Recusou${s.refusedAt ? ` em ${logDate.at(s.refusedAt)}` : ''}${s.refusalReason ? `. Motivo: ${s.refusalReason}` : ''}`
          : 'Não assinou';
    const loc = locationText(s);
    const url =
      s.signedLocationStatus === 'GRANTED' && s.signedLatitude != null && s.signedLongitude != null
        ? mapsUrl({ lat: s.signedLatitude, lng: s.signedLongitude })
        : undefined;
    const cells: Cell[] = [
      {
        x: nameX,
        lines: [
          ...layout([run(s.name, bold, BODY)], nameW),
          ...(s.cpf ? layout(labeled('CPF', maskCpfDigits(s.cpf)), nameW) : []),
          ...(s.email ? layout(labeled('E-mail', maskEmail(s.email), nameW), nameW) : []),
        ],
      },
      {
        x: authX,
        lines: [
          ...layout([run(status)], authW),
          ...(s.status === 'SIGNED' ? layout(labeled('Pontos de autenticação', authPoints(s).join(', ')), authW) : []),
          ...(s.status === 'SIGNED' && s.signedIp ? layout(labeled('IP', s.signedIp, authW), authW) : []),
        ],
      },
      {
        x: locX,
        lines: loc
          ? [
              ...layout([run(loc, font, TEXT, INK, url)], locW),
              ...(s.geo?.address ? layout([run(s.geo.address, font, TEXT, GRAY)], locW) : []),
            ]
          : layout([run('-', font, TEXT, GRAY)], locW),
      },
    ];
    if (!i)
      table(
        'Assinaturas',
        [
          { x: nameX, label: 'Signatário' },
          { x: authX, label: 'Assinatura' },
          { x: locX, label: 'Localização' },
        ],
        rowHeight(cells, map ? MAP_H : 0),
      );
    row(cells, map ? MAP_H : 0, (top) => {
      statusIcon(page, M + 4.5, top - 5.5, s.status);
      if (!map || !url) return;
      const mx = M + W - MAP_W;
      page.drawImage(map, { x: mx, y: top - MAP_H, width: MAP_W, height: MAP_H });
      page.drawRectangle({ x: mx, y: top - MAP_H, width: MAP_W, height: MAP_H, borderColor: RULE, borderWidth: 0.5 });
      addLink(page, mx, top - MAP_H, MAP_W, MAP_H, url);
    });
  }

  // Trilha de evidências: cada evento fica inteiro quando cabe em uma folha; textos excepcionalmente
  // longos continuam na seguinte, com a data repetida para não perder a referência.
  const TS_W = 92;
  for (const [i, e] of input.events.entries()) {
    const message = e.message
      .split(/\b([0-9a-f]{64})\b/)
      .flatMap((part, k) => (part ? [k % 2 ? run(part, mono, HASH, GRAY) : run(part)] : []));
    const cells: Cell[] = [
      { x: M, sticky: true, lines: layout([run(logDate.short(e.at), font, TEXT, GRAY)], TS_W) },
      { x: M + TS_W, lines: layout(message, W - TS_W) },
    ];
    if (!i)
      table(
        'Trilha de evidências',
        [
          { x: M, label: 'Data e hora' },
          { x: M + TS_W, label: 'Evento' },
        ],
        rowHeight(cells),
      );
    row(cells);
  }

  // Anexos: um par por signatário, sem páginas dedicadas nem distorção/corte das fotos.
  const withPhotos = input.signers.filter((s) => s.requireIdPhotos || s.idPhotos.length);
  const PHOTO_GAP = 10;
  const COL_W = (W - PHOTO_GAP) / 2;
  const PHOTO_PAD = 5;
  const MIN_PHOTO_H = 96;
  const MAX_PHOTO_H = 132;
  let firstPhotos = true;
  for (const s of withPhotos) {
    const name = layout([run(s.name, bold, BODY)], COL_W);
    const when = layout([run(`Assinou o documento em ${s.signedAt ? logDate.at(s.signedAt) : '-'}`, font, TEXT, GRAY)], COL_W);
    const cells = await Promise.all(
      (['FRONT', 'BACK'] as const).map(async (side) => {
        const photo = s.idPhotos.find((p) => p.side === side);
        const img = await embedImage(doc, photo?.image);
        const metadata = [
          ...layout([run(side === 'FRONT' ? 'Frente' : 'Verso', bold)], COL_W),
          ...(photo
            ? [...layout([run('SHA-256', font, LABEL, GRAY)], COL_W), ...layout([run(photo.sha256, mono, 6, GRAY)], COL_W)]
            : layout([run('Arquivo não registrado.', font, TEXT, GRAY)], COL_W)),
        ];
        return { photo, img, metadata };
      }),
    );
    const naturalH = Math.max(...cells.map((c) => (c.img ? (c.img.height * (COL_W - 2 * PHOTO_PAD)) / c.img.width + 2 * PHOTO_PAD : MIN_PHOTO_H)));
    const desiredH = Math.max(MIN_PHOTO_H, Math.min(MAX_PHOTO_H, naturalH));
    const beforeH = linesHeight(name) + linesHeight(when) + 4;
    const afterH = 3 + Math.max(...cells.map((c) => linesHeight(c.metadata))) + 8;
    if (firstPhotos) {
      section('Anexos', beforeH + MIN_PHOTO_H + afterH);
      firstPhotos = false;
    } else ensure(beforeH + MIN_PHOTO_H + afterH);
    // Aproveita o espaço restante da folha, desde que ambas as fotos mantenham uma área legível.
    const photoH = Math.min(desiredH, y - BOTTOM - beforeH - afterH);
    const label = winAnsi('DOCUMENTO OFICIAL');
    page.drawText(label, { x: M + W - bold.widthOfTextAtSize(label, LABEL), y: y - LABEL - 1.5, size: LABEL, font: bold, color: GRAY });
    lines(name, M);
    lines(when, M);
    y -= 4;
    const imageTop = y;
    cells.forEach((c, k) => {
      const x = M + k * (COL_W + PHOTO_GAP);
      page.drawRectangle({ x, y: imageTop - photoH, width: COL_W, height: photoH, color: SURFACE, borderColor: RULE, borderWidth: 0.5 });
      if (c.img) {
        const scale = Math.min((COL_W - 2 * PHOTO_PAD) / c.img.width, (photoH - 2 * PHOTO_PAD) / c.img.height);
        const w = c.img.width * scale;
        const h = c.img.height * scale;
        page.drawImage(c.img, { x: x + (COL_W - w) / 2, y: imageTop - photoH + (photoH - h) / 2, width: w, height: h });
      } else {
        const missing = winAnsi('Imagem indisponível');
        page.drawText(missing, { x: x + (COL_W - font.widthOfTextAtSize(missing, TEXT)) / 2, y: imageTop - photoH / 2 - 2, size: TEXT, font, color: GRAY });
      }
      y = imageTop - photoH - 3;
      if (c.photo) {
        const sent = winAnsi(`Enviada em ${logDate.at(c.photo.uploadedAt)}`);
        page.drawText(sent, { x: x + COL_W - font.widthOfTextAtSize(sent, TEXT), y: textBase(y, c.metadata[0]!), size: TEXT, font, color: GRAY });
      }
      lines(c.metadata, x);
    });
    y = imageTop - photoH - afterH;
  }
  if (withPhotos.length) {
    const reduced = withPhotos.some((s) => s.idPhotos.some((p) => p.reduced));
    lines(layout([run(`A plataforma registra o envio e o SHA-256 das imagens, sem conferir a identidade.${reduced ? ' Neste arquivo as imagens foram reduzidas; o SHA-256 é o do arquivo enviado.' : ''}`, font, LABEL, GRAY)], W), M);
  }

  // Validade
  const icp =
    input.seal.icpBrasil && !input.seal.isTest
      ? await brandFile('icp-brasil-gray.png')
          .then((bytes) => doc.embedPng(bytes))
          .catch(() => null)
      : null;
  const MARK_W = icp ? 48 : 20;
  const textX = M + MARK_W + 10;
  const textW = W - MARK_W - 10;
  const seal = input.seal;
  const base = verifyBase(input.verifyUrl);
  const legal: Run[][] = [
    ...layout([run('Documento assinado eletronicamente com validade jurídica.', bold)], textW),
    ...layout(
      [
        run(`Assinado digitalmente (PAdES ${seal.level}) com certificado ${seal.icpBrasil ? 'ICP-Brasil ' : ''}de `, font, TEXT, GRAY),
        run(seal.holder, bold, TEXT, GRAY),
        run(
          `${seal.isTest ? ' (CERTIFICADO DE TESTE, sem validade jurídica)' : ''}${seal.tsa ? ', com carimbo do tempo RFC 3161' : ''}.`,
          font,
          TEXT,
          GRAY,
        ),
      ],
      textW,
    ),
    ...layout(
      [
        run('Para conferir a validade, acesse ', font, TEXT, GRAY),
        run(base, font, TEXT, INK, input.verifyUrl),
        run(` e envie este arquivo em PDF ou informe o código ${input.publicCode}.`, font, TEXT, GRAY),
        ...(seal.icpBrasil
          ? [
              run(' A assinatura digital também pode ser conferida em ', font, TEXT, GRAY),
              run('validar.iti.gov.br', font, TEXT, INK, 'https://validar.iti.gov.br'),
              run('.', font, TEXT, GRAY),
            ]
          : []),
      ],
      textW,
    ),
    ...layout(
      [
        run(
          'As assinaturas eletrônicas têm validade jurídica prevista na Lei nº 14.063/2020 e na Medida Provisória nº 2.200-2/2001 (art. 10, § 2º).' +
            (seal.icpBrasil && !seal.isTest
              ? ' A assinatura digital ICP-Brasil garante a autenticidade e a integridade deste arquivo (art. 10, § 1º).'
              : ''),
          font,
          TEXT,
          GRAY,
        ),
      ],
      textW,
    ),
    ...(input.chainIntact
      ? []
      : layout([run('ATENÇÃO: a trilha de evidências apresenta divergência.', bold)], textW)),
  ];
  const tail = layout(
    [
      run(
        `Este Log é exclusivo e deve ser considerado parte ${input.documents && input.documents.length > 1 ? `dos documentos nº ${input.documents.map((d) => d.publicCode).join(', ')}` : `do documento nº ${input.publicCode}`}, com os efeitos prescritos nos Termos de Uso do Orvya.`,
        font,
        LABEL,
        GRAY,
      ),
    ],
    W,
  );
  // Fluxo contínuo também na validade: não empurra todo o texto jurídico para uma folha nova.
  section('Validade e verificação', Math.max(36, linesHeight(legal.slice(0, 2))));
  if (icp) page.drawImage(icp, { x: M, y: y - (MARK_W * icp.height) / icp.width, width: MARK_W, height: (MARK_W * icp.height) / icp.width });
  else {
    page.drawSvgPath('M 15 0 L 30 6 L 30 17 C 30 27 23 33 15 37 C 7 33 0 27 0 17 L 0 6 Z', { x: M + 1, y, scale: 0.55, borderColor: GRAY, borderWidth: 1.4 });
    page.drawSvgPath('M 9 18 L 13.5 22.5 L 21.5 13', { x: M + 1, y, scale: 0.55, borderColor: GRAY, borderWidth: 1.5 });
  }
  lines(legal, textX);
  y -= 5;
  lines(tail, M);

  // Rodapé das páginas do Log
  logPages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: 38 }, end: { x: M + W, y: 38 }, thickness: 0.5, color: RULE });
    p.drawText(winAnsi(input.publicCode), { x: M, y: 27, size: LABEL, font, color: GRAY });
    const label = winAnsi(`Página ${i + 1} de ${logPages.length}`);
    p.drawText(label, { x: M + W - font.widthOfTextAtSize(label, LABEL), y: 27, size: LABEL, font, color: GRAY });
  });
}

function setMetadata(doc: PDFDocument, input: ComposeInput) {
  doc.setTitle(`${input.title} (assinado)`);
  doc.setProducer('Orvya');
  doc.setCreator('Orvya');
  doc.setModificationDate(input.completedAt);
  doc.setSubject(`Código de verificação ${input.publicCode}`);
  doc.setKeywords([`orvya-code:${input.publicCode}`, `original-sha256:${input.originalSha256}`]);
}

async function embedFonts(doc: PDFDocument): Promise<Fonts> {
  doc.registerFontkit(fontkit);
  const [regular, bold, italic] = await Promise.all(
    ['Regular', 'Bold', 'Italic'].map(async (weight) => doc.embedFont(await brandFile(`DMSans-${weight}.ttf`), { subset: true })),
  );
  return {
    regular,
    bold,
    italic,
  };
}

async function buildSignatureDocument(prepared: Uint8Array, input: ComposeInput) {
  const doc = await PDFDocument.load(prepared, { updateMetadata: false });
  const fonts = await embedFonts(doc);
  await stampFields(doc, input, fonts);
  const footer = `Orvya - Documento ${input.publicCode} - verifique em ${verifyBase(input.verifyUrl)}`;
  for (const page of doc.getPages()) drawFooter(page, footer, fonts.regular);
  await appendLog(doc, input, fonts);
  setMetadata(doc, input);
  return doc.save({
    useObjectStreams: false,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
}

/** Lado maior da cópia reduzida: cerca de 300 dpi na moldura em que a foto é exibida. */
const REDUCED_PHOTO_EDGE = 1000;

async function reducePhoto(photo: ComposeIdPhoto): Promise<ComposeIdPhoto> {
  if (!photo.image?.length) return photo;
  const image = await sharp(photo.image, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: REDUCED_PHOTO_EDGE, height: REDUCED_PHOTO_EDGE, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 60 })
    .toBuffer()
    .catch(() => null);
  return image && image.length < photo.image.length ? { ...photo, image, reduced: true } : photo;
}

/**
 * Via de um documento: páginas com os campos e o rodapé, seguidas do relatório completo. O relatório
 * repete as fotos em cada via; quando o arquivo passa de `maxBytes`, elas entram reduzidas para o
 * selo não falhar depois de todos terem assinado.
 */
export async function composeSignatureDocument(prepared: Uint8Array, input: ComposeInput, maxBytes = Infinity) {
  const pdf = await buildSignatureDocument(prepared, input);
  if (pdf.length <= maxBytes) return pdf;
  const signers = await Promise.all(
    input.signers.map(async (s) => ({ ...s, idPhotos: await Promise.all(s.idPhotos.map(reducePhoto)) })),
  );
  return buildSignatureDocument(prepared, { ...input, signers });
}

/** Relatório do envelope, também disponível à parte de quem o administra. */
export async function composeSignatureReport(input: ComposeInput) {
  const doc = await PDFDocument.create();
  await appendLog(doc, input, await embedFonts(doc));
  setMetadata(doc, input);
  doc.setTitle(`Log de assinaturas - ${input.title}`);
  return doc.save({ useObjectStreams: false });
}
