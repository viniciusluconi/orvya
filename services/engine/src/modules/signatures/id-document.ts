import { join } from 'node:path';
import sharp, { type Sharp } from 'sharp';
import { isValidCpf } from '@orvya/shared';

/**
 * Conferência automática da foto do documento pessoal (padrão das plataformas de assinatura: OCR do
 * texto impresso + detecção do rosto + checagem dupla do CPF). Não confere a identidade em bases
 * oficiais: só recusa imagens que não parecem um documento de identificação brasileiro.
 *
 * - Texto: Tesseract (português) procura termos próprios de RG, CIN, CNH, passaporte, RNE/CRNM e
 *   carteiras profissionais, com tolerância a um caractere trocado, além de CPF válido e MRZ.
 * - Rosto: UltraFace RFB-320 (ONNX, ~1 MB) sobre a imagem reduzida.
 * As bibliotecas carregam sob demanda: o worker e as rotas que não recebem fotos não pagam o custo.
 */

export const ID_ANALYSIS_VERSION = 1;
export type IdDocumentKind = 'CNH' | 'CIN' | 'RG' | 'PASSPORT' | 'RNE' | 'PROFESSIONAL' | 'OTHER';
export type IdDocumentAnalysis = {
  version: number;
  /** Tipo provável (null quando o texto não parece de documento). */
  kind: IdDocumentKind | null;
  /** Termos de documento encontrados (sem acento, em maiúsculas). */
  keywords: string[];
  /** CPFs válidos lidos na imagem. */
  cpfs: string[];
  mrz: boolean;
  face: boolean;
  faceScore: number;
  /** Pontuação do texto (termo forte = 1, fraco = 0,5). */
  score: number;
  /** Rotação (graus) em que o texto foi lido. */
  rotation: number;
};

/**
 * Termos de documento de identificação. Os fortes quase não aparecem em texto corrido; os fracos
 * contam meio ponto, porque a qualificação de um contrato também tem "portador do RG", "CPF"…
 */
const STRONG = [
  'REPUBLICA', 'FEDERATIVA', 'IDENTIDADE', 'HABILITACAO', 'FILIACAO', 'NATURALIDADE', 'EXPEDICAO',
  'EXPEDIDOR', 'DETRAN', 'SENATRAN', 'DENATRAN', 'CONTRAN', 'RENACH', 'PASSAPORTE', 'PASSPORT',
  'IDENTIFICACAO', 'POLEGAR', 'TERRITORIO', 'MIGRATORIO', 'DRIVER', 'LICENSE', 'PERMISSAO', 'CATEGORIA',
  'OBSERVACOES', 'PLASTIFICAR', 'BIRTH', 'CNH', 'CIN',
];
const WEAK = [
  'NOME', 'CPF', 'DOC', 'NAME', 'BRASIL', 'NACIONAL', 'GERAL', 'REGISTRO', 'ORDEM', 'CONSELHO', 'SECRETARIA',
  'MINISTERIO', 'VALIDADE', 'EMISSAO', 'EMISSOR', 'TITULAR', 'PORTADOR', 'NASCIMENTO', 'NACIONALIDADE', 'SEXO',
  'HAB', 'RG', 'ORGAO', 'CARTEIRA', 'SEGURANCA', 'TRANSITO', 'ADVOGADOS', 'ESTRANGEIRO', 'ASSINATURA',
  'DEPARTAMENTO', 'DIRETOR', 'ORIGEM',
];
const STRONG_SET = new Set(STRONG);

const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

/** Distância de edição até 1 (troca, inclusão ou exclusão de um caractere). */
function nearly(a: string, b: string) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const ra = a.slice(i + (a.length >= b.length ? 1 : 0)),
    rb = b.slice(i + (b.length >= a.length ? 1 : 0));
  return ra === rb;
}

/** Classifica o texto lido (exportada para testes). */
export function classifyIdText(raw: string) {
  const text = normalize(raw);
  // O OCR troca letras por dígitos parecidos dentro das palavras ("REPUBL1CA", "HABILITACA0").
  const words = (text.match(/[A-Z0-9]{2,}/g) ?? [])
    .map((w) => (/[A-Z]{2}/.test(w) ? w.replace(/0/g, 'O').replace(/1/g, 'I').replace(/5/g, 'S') : w))
    .filter((w) => /^[A-Z]+$/.test(w));
  const found = new Set<string>();
  for (const k of [...STRONG, ...WEAK])
    if (words.some((w) => (k.length < 6 ? w === k : nearly(w, k)))) found.add(k);
  const cpfs = [
    ...new Set(
      (text.match(/(?<!\d)\d{3}[.\s]?\d{3}[.\s]?\d{3}\s?[-–.\s]?\s?\d{2}(?!\d)/g) ?? [])
        .map((c) => c.replace(/\D/g, ''))
        .filter((c) => c.length === 11 && isValidCpf(c)),
    ),
  ];
  const mrz = /[A-Z0-9<]{5,}<<[A-Z0-9<]{5,}/.test(text.replace(/\s/g, ''));
  const strong = [...found].filter((k) => STRONG_SET.has(k)).length + (mrz ? 1 : 0);
  const score = strong + (found.size - strong + (mrz ? 1 : 0)) * 0.5 + (cpfs.length ? 0.5 : 0);
  const has = (...k: string[]) => k.some((x) => found.has(x));
  const kind: IdDocumentKind | null =
    strong < 2 || score < 2.5
      ? null
      : has('HABILITACAO', 'CNH', 'RENACH', 'DETRAN', 'SENATRAN', 'DENATRAN', 'CONTRAN', 'PERMISSAO', 'DRIVER')
        ? 'CNH'
        : has('PASSAPORTE', 'PASSPORT')
          ? 'PASSPORT'
          : has('ESTRANGEIRO', 'MIGRATORIO')
            ? 'RNE'
            : has('ADVOGADOS') || (has('ORDEM') && has('CONSELHO'))
              ? 'PROFESSIONAL'
              : has('CIN') || (has('IDENTIDADE') && found.has('CPF') && has('NACIONALIDADE'))
                ? 'CIN'
                : has('IDENTIDADE', 'IDENTIFICACAO', 'POLEGAR', 'FILIACAO', 'NATURALIDADE', 'RG')
                  ? 'RG'
                  : 'OTHER';
  return { kind, keywords: [...found].sort(), cpfs, mrz, strong, score, words: words.length };
}

// ---------- OCR (Tesseract) ----------

type OcrWorker = { recognize(image: Buffer): Promise<{ data: { text: string } }>; terminate(): Promise<unknown> };
let ocr: Promise<OcrWorker> | null = null,
  idle: NodeJS.Timeout | undefined;
async function ocrWorker() {
  clearTimeout(idle);
  // Encerra o worker parado: o modelo ocupa ~100 MB em memória.
  idle = setTimeout(() => {
    const w = ocr;
    ocr = null;
    void w?.then((x) => x.terminate()).catch(() => undefined);
  }, 5 * 60_000);
  idle.unref();
  ocr ??= (async () => {
    const { createWorker, OEM } = await import('tesseract.js');
    const data = await import('@tesseract.js-data/por'),
      por = data.default ?? data;
    return createWorker('por', OEM.LSTM_ONLY, { langPath: por.langPath, gzip: por.gzip, cacheMethod: 'none' });
  })().catch((e) => {
    ocr = null;
    throw e;
  });
  return ocr;
}
async function readText(image: Buffer) {
  return (await (await ocrWorker()).recognize(image)).data.text;
}

// ---------- Rosto (UltraFace) ----------

const FACE_W = 320,
  FACE_H = 240,
  FACE_THRESHOLD = 0.8;
type FaceSession = {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array }>>;
  inputNames: readonly string[];
};
let faces: Promise<{ session: FaceSession; Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown }> | null = null;
function faceModel() {
  faces ??= (async () => {
    const ort = await import('onnxruntime-node');
    const session = await ort.InferenceSession.create(join(process.cwd(), 'models/ultraface-rfb-320.onnx'), {
      intraOpNumThreads: 1,
      logSeverityLevel: 3,
    });
    return { session: session as unknown as FaceSession, Tensor: ort.Tensor as never };
  })().catch((e) => {
    faces = null;
    throw e;
  });
  return faces;
}
/** Maior confiança de rosto (0–1) entre caixas de tamanho plausível para a foto de um documento. */
async function faceScore(image: Sharp) {
  const { session, Tensor } = await faceModel();
  const { data } = await image
    .clone()
    .resize(FACE_W, FACE_H, { fit: 'contain', background: { r: 0, g: 0, b: 0 } })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const input = new Float32Array(3 * FACE_W * FACE_H);
  for (let i = 0; i < FACE_W * FACE_H; i++)
    for (let c = 0; c < 3; c++) input[c * FACE_W * FACE_H + i] = (data[i * 3 + c] - 127) / 128;
  const out = await session.run({ [session.inputNames[0]]: new Tensor('float32', input, [1, 3, FACE_H, FACE_W]) });
  const scores = out.scores.data,
    boxes = out.boxes.data;
  let best = 0;
  for (let i = 0; i < scores.length / 2; i++) {
    const s = scores[i * 2 + 1];
    if (s <= best) continue;
    const w = boxes[i * 4 + 2] - boxes[i * 4],
      h = boxes[i * 4 + 3] - boxes[i * 4 + 1];
    // Rostos de 3% a 90% da altura da imagem; caixas degeneradas ficam de fora.
    if (h > 0.03 && h < 0.9 && w > 0.02 && w / h > 0.4 && w / h < 1.6) best = s;
  }
  return best;
}

/**
 * Analisa a foto: lê o texto na orientação original e, se a imagem estiver em pé e não parecer um
 * documento, girada 90°/270° (documento deitado fotografado de lado). O rosto é procurado na mesma
 * orientação do texto e, se não aparecer, nas outras.
 */
export async function analyzeIdPhoto(bytes: Buffer): Promise<IdDocumentAnalysis> {
  const base = sharp(bytes, { limitInputPixels: 40_000_000 }).rotate();
  const prepared = await base
    .clone()
    .resize(1800, 1800, { fit: 'inside' })
    .grayscale()
    .normalize()
    .sharpen()
    .png()
    .toBuffer({ resolveWithObject: true });
  let best = { ...classifyIdText(await readText(prepared.data)), rotation: 0 };
  let score = await faceScore(base.clone());
  // Rosto de pé: a imagem já está na orientação certa (girar o texto não muda nada numa selfie).
  if (prepared.info.height > prepared.info.width && score < FACE_THRESHOLD)
    for (const rotation of [90, 270]) {
      if (best.kind) break;
      const result = classifyIdText(await readText(await sharp(prepared.data).rotate(rotation).toBuffer()));
      if (result.score > best.score) best = { ...result, rotation };
    }
  for (const rotation of [best.rotation, 90, 270].filter((r, i, all) => r !== 0 && all.indexOf(r) === i)) {
    if (score >= FACE_THRESHOLD) break;
    score = Math.max(score, await faceScore(base.clone().rotate(rotation)));
  }
  return {
    version: ID_ANALYSIS_VERSION,
    kind: best.kind,
    keywords: best.keywords,
    cpfs: best.cpfs,
    mrz: best.mrz,
    score: best.score,
    face: score >= FACE_THRESHOLD,
    faceScore: Math.round(score * 1000) / 1000,
    rotation: best.rotation,
  };
}

/**
 * Motivo da recusa de um lado, ou null quando a foto é aceita. A frente é o lado com a foto do
 * titular: exige o rosto e texto de documento. O verso (dados, observações) exige ao menos um termo
 * próprio de documento.
 */
export function idPhotoProblem(
  a: IdDocumentAnalysis,
  side: 'FRONT' | 'BACK',
  expectedCpf?: string | null,
): string | null {
  const strong = a.keywords.filter((k) => STRONG_SET.has(k)).length + (a.mrz ? 1 : 0);
  const document = Boolean(a.kind) || (strong >= 1 && a.score >= 1.5);
  if (side === 'FRONT' && !a.face)
    return document
      ? 'Não encontramos a sua foto neste lado. Fotografe o lado do documento que tem a sua foto, sem reflexo.'
      : 'Não reconhecemos um documento de identificação nesta foto. Use RG, CNH, CIN ou passaporte, bem iluminado e dentro da moldura.';
  // O verso não tem a foto do titular: a mesma frente fotografada duas vezes não serve.
  if (side === 'BACK' && a.face && document)
    return 'Esta foto mostra a frente do documento. Vire o documento e fotografe o verso.';
  if (!document)
    return a.face
      ? 'A foto mostra um rosto, mas não um documento. Fotografe o documento de identificação dentro da moldura.'
      : side === 'BACK'
        ? 'Não reconhecemos o verso de um documento nesta foto. Fotografe o verso do mesmo documento, bem iluminado e dentro da moldura.'
        : 'Não reconhecemos um documento de identificação nesta foto. Use RG, CNH, CIN ou passaporte, bem iluminado e dentro da moldura.';
  if (expectedCpf && a.cpfs.length && !a.cpfs.includes(expectedCpf))
    return 'O CPF do documento fotografado não corresponde ao do signatário.';
  return null;
}
