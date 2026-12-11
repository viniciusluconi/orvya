import {
  invalidTitleVariables,
  invalidTitleVariablesMessage,
  isCustomVariableName,
} from '../documentVariables';
// Schemas Zod do módulo "documents" (documentos, links, documentos padrão e modelos) — doc 01 §3.15.
import { z } from 'zod';

const docId = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));
/** Para atualização: ausente = não altera; '' ou null = desvincula. */
const docKeep = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v || null));
const docBool = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0', 'on'])])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === true || v === 'true' || v === '1' || v === 'on'));

const documentUrl = z
  .string({ error: 'Obrigatório' })
  .trim()
  .min(1, 'Obrigatório')
  .max(2000, 'Link muito longo')
  .transform((v) => (/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`))
  .pipe(
    z
      .string()
      .url('Link inválido')
      .refine((v) => /^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(v), 'Link inválido'),
  );

export const DOCUMENT_KINDS = ['FILE', 'LINK', 'STANDARD'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const DOCUMENT_KIND_LABEL: Record<DocumentKind, string> = {
  FILE: 'Arquivo',
  LINK: 'Link',
  STANDARD: 'Documento padrão',
};
export const DOCUMENT_DESCRIPTION_MAX = 500;

const description = z
  .string({ error: 'Obrigatório' })
  .trim()
  .min(1, 'Obrigatório')
  .max(DOCUMENT_DESCRIPTION_MAX, `Máximo de ${DOCUMENT_DESCRIPTION_MAX} caracteres`);

/** Vínculos comuns: processo/caso, atendimento, cliente e responsável. */
export const documentLinksSchema = z.object({
  matterId: docId,
  consultationId: docId,
  contactId: docId,
  responsibleId: docId,
  shareWithClient: docBool,
});

/** Campos de texto do upload multipart (FILE). */
export const documentFileFieldsSchema = documentLinksSchema.extend({ description });

export const documentLinkSchema = documentLinksSchema.extend({
  url: documentUrl,
  description,
});

export const documentFromTemplateSchema = z.object({
  templateId: z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório'),
  matterId: docId,
  consultationId: docId,
  clientId: z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório'),
  responsibleId: docId,
  title: description,
  /** HTML já editado no passo 2 (opcional; se ausente, o modelo é renderizado no servidor). */
  contentHtml: z.string().max(2_000_000).optional().nullable(),
});

export const documentUpdateSchema = z.object({
  description: description.optional(),
  url: documentUrl.optional(),
  matterId: docKeep,
  consultationId: docKeep,
  contactId: docKeep,
  responsibleId: docKeep,
  contentHtml: z.string().max(2_000_000).optional().nullable(),
  shareWithClient: docBool,
});

export const documentTemplateSchema = z.object({
  title: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(200, 'Máximo de 200 caracteres'),
  contentHtml: z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório').max(2_000_000),
});

/** Contratos do gerador DOCX portado de viniciusluconi/orvya. */
export const docxTemplateSchema = z.object({
  title: z.string().trim().min(1, 'Obrigatório').max(200),
  fileName: z
    .string()
    .trim()
    .min(1, 'Obrigatório')
    .max(500)
    .superRefine((v, ctx) => {
      const invalid = invalidTitleVariables(v);
      if (invalid.length) ctx.addIssue({ code: 'custom', message: invalidTitleVariablesMessage(invalid) });
    }),
  customVariables: z
    .array(
      z.object({
        name: z.string().refine(isCustomVariableName, 'Variável inválida'),
        label: z.string().trim().min(1, 'Dê um título à variável').max(80),
      }),
    )
    .max(30)
    .default([]),
});
export const generatedDocumentSchema = z.object({
  templateId: z.string().min(1, 'Escolha o modelo'),
  title: description,
  matterId: docId,
  consultationId: docId,
  contactId: docId,
  responsibleId: z.string().min(1, 'Escolha o responsável'),
  format: z.enum(['DOCX', 'PDF']).default('DOCX'),
  customValues: z.record(z.string().max(60), z.string().max(2000)).default({}),
  // Modelo em branco pedido expressamente: gera mesmo com campos a preencher (sem isso, o servidor exige o documento limpo).
  blankTemplate: z.boolean().default(false),
});
export const documentBatchSchema = z
  .object({
    ids: z.array(z.string().min(1)).min(1).max(100),
    action: z.enum(['DELETE', 'RESPONSIBLE', 'SHARE', 'UNSHARE']),
    responsibleId: z.string().min(1).optional(),
  })
  .refine((v) => v.action !== 'RESPONSIBLE' || !!v.responsibleId, {
    path: ['responsibleId'],
    message: 'Escolha o responsável',
  });
export type DocumentBatchInput = z.infer<typeof documentBatchSchema>;
