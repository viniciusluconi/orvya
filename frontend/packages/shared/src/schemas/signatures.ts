import { z } from 'zod';
import { isValidISODate as isDateKey } from '../dates';
const todayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
import { isValidCpf } from '../validators';
import {
  SIGNATURE_DELIVERIES,
  SIGNATURE_DEFAULT_DELIVERY,
  SIGNATURE_ENVELOPE_STATUSES,
  SIGNATURE_FIELD_TYPES,
  SIGNATURE_ID_PHOTO_MAX_BYTES,
  SIGNATURE_ID_PHOTO_SIDES,
  SIGNATURE_LOCATION_STATUSES,
  SIGNATURE_MAX_DOCUMENTS,
  SIGNATURE_MAX_EXPIRES_DAYS,
  SIGNATURE_MAX_FIELDS,
  SIGNATURE_MAX_SIGNERS,
  SIGNATURE_PUBLIC_CODE_RE,
  SIGNATURE_REFUSAL_REASONS,
} from '../signatures';
const normalizeEmail = (s: string) => s.trim().toLowerCase();
import { id as idSchema, listQuery as pageQuerySchema } from './common';
const requiredText = (min: number, max: number) =>
  z.string({ error: 'Obrigatório' }).trim().min(min, `Use pelo menos ${min} caracteres.`).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const booleanQuerySchema = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');
const batchIdsSchema = () => z.array(idSchema).min(1).max(200);
const capEntries = <T extends z.ZodType>(max: number, message: string, schema: T) =>
  schema.refine((v) => Object.keys(v as object).length <= max, message);

/**
 * Contratos da Assinatura digital (`src/server/signatures/`): envelope do escritório (rotas
 * `/api/signatures/*`), página pública do signatário (`/api/public/signatures/[token]/*`) e
 * verificação pública. Mensagens em português: o formulário mostra a primeira em toast.
 */

export const signatureListQuerySchema = pageQuerySchema.extend({
  status: z.enum(SIGNATURE_ENVELOPE_STATUSES).optional(),
  /** Só os parados: aguardando assinaturas e enviados há mais de `SIGNATURE_STALLED_DAYS` dias. */
  stalled: booleanQuerySchema,
  documentId: idSchema.optional(),
  matterId: idSchema.optional(),
  personId: idSchema.optional(),
  q: z.string().trim().max(200).optional(),
});

const cpfDigitsSchema = z
  .string()
  .max(20)
  .nullish()
  .transform((value) => value?.replace(/\D/g, '') || null)
  .refine((value) => value === null || isValidCpf(value), 'Informe um CPF válido.');

const optionalEmailSchema = z
  .string()
  .max(254, 'Use no máximo 254 caracteres.')
  .nullish()
  .transform((value) => (value ? normalizeEmail(value) : null))
  .refine(
    (value) => value === null || z.string().email().safeParse(value).success,
    'Informe um e-mail válido.',
  );

export const signatureSignerInputSchema = z
  .object({
    /** Signatário já existente (edição do rascunho preserva os campos posicionados). */
    id: idSchema.optional(),
    name: requiredText(2, 120),
    email: optionalEmailSchema,
    cpf: cpfDigitsSchema,
    delivery: z.enum(SIGNATURE_DELIVERIES).default(SIGNATURE_DEFAULT_DELIVERY),
    requireEmailCode: z.boolean().default(false),
    /** Foto do documento pessoal (frente e verso) antes de assinar. */
    requireIdPhotos: z.boolean().default(false),
    group: z.number().int().min(1).max(SIGNATURE_MAX_SIGNERS).default(1),
  })
  .superRefine((value, ctx) => {
    if ((value.delivery === 'EMAIL' || value.requireEmailCode) && !value.email)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: value.requireEmailCode
          ? 'Informe o e-mail para enviar o código de verificação.'
          : 'Informe o e-mail para enviar o convite.',
      });
  });

const envelopeShape = {
  /** Compatibilidade com clientes anteriores; o título é definido pelo nome do arquivo. */
  title: requiredText(1, 200)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  message: optionalText(2000),
  /**
   * Processo ou atendimento do documento de origem (o envelope, as listas e a via assinada usam o
   * vínculo do documento); `null` desfaz o vínculo e a ausência mantém o atual.
   */
  matterId: idSchema.nullish(),
  expiresInDays: z
    .number({ error: 'Obrigatório' })
    .int()
    .min(1, 'O prazo é de pelo menos 1 dia.')
    .max(SIGNATURE_MAX_EXPIRES_DAYS, `O prazo é de no máximo ${SIGNATURE_MAX_EXPIRES_DAYS} dias.`),
  sequential: z.boolean().default(false),
  signers: z
    .array(signatureSignerInputSchema)
    .min(1, 'Informe pelo menos um signatário.')
    .max(SIGNATURE_MAX_SIGNERS, `Informe no máximo ${SIGNATURE_MAX_SIGNERS} signatários.`),
};

function refineSigners(
  value: { signers: { email: string | null; cpf: string | null }[] },
  ctx: z.RefinementCtx,
) {
  const emails = value.signers.map((s) => s.email).filter(Boolean);
  if (new Set(emails).size !== emails.length)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['signers'],
      message: 'Há signatários com o mesmo e-mail.',
    });
  const cpfs = value.signers.map((s) => s.cpf).filter(Boolean);
  if (new Set(cpfs).size !== cpfs.length)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['signers'],
      message: 'Há signatários com o mesmo CPF.',
    });
}

const documentCountSchema = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .min(1, 'Selecione pelo menos um documento.')
    .max(SIGNATURE_MAX_DOCUMENTS, `Envie no máximo ${SIGNATURE_MAX_DOCUMENTS} documentos por envelope.`);

/**
 * Novo envelope de até `SIGNATURE_MAX_DOCUMENTS` PDFs ou DOCX, na ordem em que serão lidos e assinados;
 * o nome do primeiro arquivo é o título. `documentId` é o formato anterior, de um documento só.
 */
export const signatureCreateSchema = z
  .object({
    documentId: idSchema.optional(),
    documentIds: documentCountSchema(idSchema)
      .refine((ids) => new Set(ids).size === ids.length, 'Há documentos repetidos no envelope.')
      .optional(),
    ...envelopeShape,
  })
  .superRefine((value, ctx) => {
    refineSigners(value, ctx);
    if (!value.documentId === !value.documentIds)
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['documentIds'], message: 'Selecione os documentos do envelope.' });
  })
  .transform(({ documentId, documentIds, ...rest }) => ({
    ...rest,
    documentIds: documentIds ?? (documentId ? [documentId] : []),
  }));

/**
 * Envelope enviado com arquivos (`POST /signatures/upload`). `sources` traz a ordem de leitura, com
 * documentos do Orvya entre os arquivos enviados (`upload` é o índice do arquivo no formulário); sem
 * ela, vale a ordem dos arquivos.
 */
export const signatureUploadSchema = z
  .object({
    sources: documentCountSchema(
      z.union([
        z.object({ documentId: idSchema }),
        z.object({ upload: z.number().int().min(0).max(SIGNATURE_MAX_DOCUMENTS - 1) }),
      ]),
    ).optional(),
    ...envelopeShape,
  })
  .superRefine(refineSigners);

/** Edição do rascunho: dados e signatários (signatário removido leva os seus campos). */
export const signatureUpdateSchema = z.object(envelopeShape).superRefine(refineSigners);

export const signatureFieldInputSchema = z.object({
  signerId: idSchema,
  type: z.enum(SIGNATURE_FIELD_TYPES),
  page: z.number().int().min(1),
  x: z.number().min(0).max(20_000),
  y: z.number().min(0).max(20_000),
  w: z.number().min(4).max(20_000),
  h: z.number().min(4).max(20_000),
  required: z.boolean().default(true),
  label: optionalText(80),
});

/** Editor de campos: substitui todos os campos do rascunho (trava otimista por `version`). */
export const signatureFieldsSchema = z.object({
  version: z.number().int().min(0),
  fields: z
    .array(signatureFieldInputSchema)
    .max(SIGNATURE_MAX_FIELDS, `Use no máximo ${SIGNATURE_MAX_FIELDS} campos.`),
});

export const signatureCancelSchema = z.object({
  reason: requiredText(3, 500),
});

/**
 * Ações em lote da lista de envelopes (`POST /api/signatures/batch`): `CANCEL` (com o motivo, como
 * o cancelamento individual), exclusão, envio, reenvio e reprocessamento do selo.
 */
export const signatureBatchSchema = z.discriminatedUnion('action', [
  z.object({ ids: batchIdsSchema(), action: z.literal('CANCEL'), reason: requiredText(3, 500) }),
  z.object({ ids: batchIdsSchema(), action: z.literal('DELETE') }),
  z.object({ ids: batchIdsSchema(), action: z.enum(['SEND', 'RESEND', 'RETRY_SEAL']) }),
]);

// ---------- Página pública do signatário ----------

export const signerCodeSchema = z.object({
  code: z.string().trim().min(4).max(12).optional(),
});

/** PNG em data URL (o servidor confere a assinatura do formato e o tamanho). */
const pngDataUrl = z.string().max(300_000, 'Imagem da assinatura grande demais.');

/**
 * Localização pedida pelo navegador ao assinar (opcional): coordenadas WGS 84 e precisão em metros
 * quando autorizada; nas demais situações, só o motivo.
 */
export const signerLocationSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('GRANTED'),
    latitude: z.number().finite().min(-90).max(90),
    longitude: z.number().finite().min(-180).max(180),
    accuracy: z.number().finite().min(0).max(1_000_000),
  }),
  z.object({ status: z.enum(SIGNATURE_LOCATION_STATUSES).exclude(['GRANTED']) }),
]);

/**
 * Data de nascimento digitada por quem assina ("aaaa-mm-dd"), de 1900 até hoje no horário de
 * Brasília. A plataforma registra o que a pessoa informou, sem conferir em base externa.
 */
export const signerBirthDateSchema = z
  .string({ error: 'Informe a sua data de nascimento.' })
  .trim()
  .refine((value) => value !== '', 'Informe a sua data de nascimento.')
  .refine((value) => value === '' || isDateKey(value), 'Informe uma data de nascimento válida.')
  .refine(
    (value) => !isDateKey(value) || (value >= '1900-01-01' && value <= todayKey()),
    'Informe uma data de nascimento válida.',
  );

/** CPF e data de nascimento são sempre exigidos de quem assina (o CPF do escritório, se houver, precisa conferir). */
export const signerSignSchema = z.object({
  cpf: z
    .string({ error: 'Informe o seu CPF.' })
    .trim()
    .max(20)
    .refine((value) => value.replace(/\D/g, '') !== '', 'Informe o seu CPF.')
    .refine(
      (value) => value.replace(/\D/g, '') === '' || isValidCpf(value.replace(/\D/g, '')),
      'Informe um CPF válido.',
    ),
  birthDate: signerBirthDateSchema,
  /** Dispensada quando o signatário envia a foto do documento (o servidor confere). */
  signature: pngDataUrl.optional(),
  initials: pngDataUrl.optional(),
  /** Valores dos campos de texto e CPF, por id do campo. */
  values: capEntries(
    SIGNATURE_MAX_FIELDS,
    `Use no máximo ${SIGNATURE_MAX_FIELDS} campos.`,
    z.record(idSchema, z.string().max(500)),
  ).default({}),
  location: signerLocationSchema.optional(),
  consent: z.literal(true, {
    error: 'Aceite a declaração para assinar.',
  }),
});

/** Foto do documento pessoal, um lado por vez, em data URL JPEG ou PNG (o servidor confere o formato). */
export const signerIdPhotoSchema = z.object({
  side: z.enum(SIGNATURE_ID_PHOTO_SIDES, { error: 'Informe o lado do documento.' }),
  image: z
    .string()
    .max(
      Math.ceil(SIGNATURE_ID_PHOTO_MAX_BYTES / 3) * 4 + 32,
      'A foto é grande demais. Envie uma imagem menor.',
    ),
});

export const signerRefuseSchema = z
  .object({
    reason: z.enum(SIGNATURE_REFUSAL_REASONS, { error: 'Escolha o motivo da recusa.' }),
    comment: optionalText(500),
  })
  .superRefine((value, ctx) => {
    if (value.reason === 'Outro motivo' && (!value.comment || value.comment.length < 3))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['comment'],
        message: 'Descreva o motivo da recusa.',
      });
  });

/** Verificação pública: código impresso no PDF e/ou SHA-256 do arquivo (calculado no navegador). */
export const signatureVerifySchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(SIGNATURE_PUBLIC_CODE_RE, 'Código inválido.').optional(),
    sha256: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-f0-9]{64}$/, 'Hash inválido.')
      .optional(),
  })
  .refine((v) => v.code || v.sha256, 'Informe o código ou o arquivo.');

// ---------- Painel: certificado do selo ----------

/** Certificado A1 (.pfx/.p12) em base64 e a senha, repassados ao serviço PAdES (não ficam no Orvya). */
export const signatureCertificateSchema = z.object({
  certificate: z
    .string()
    .trim()
    .min(1, 'Selecione o arquivo do certificado.')
    .max(Math.ceil((2 * 1024 * 1024) / 3) * 4 + 8, 'O arquivo do certificado é grande demais.')
    .regex(/^[A-Za-z0-9+/]*={0,2}$/, 'Arquivo do certificado inválido.'),
  password: z.string().min(1, 'Informe a senha do certificado.').max(500),
});
