import { invalidTitleVariables, invalidTitleVariablesMessage, isCustomVariableName } from '../documentVariables';
// Schemas Zod do módulo "documents" (documentos, links, documentos padrão e modelos) — doc 01 §3.15.
import { z } from 'zod';
import { isoDate } from './common';

const docCsv = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) => (v === undefined ? undefined : (Array.isArray(v) ? v : [v]).flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean)));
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
  .pipe(z.string().url('Link inválido').refine((v) => /^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(v), 'Link inválido'));

export const DOCUMENT_KINDS = ['FILE', 'LINK', 'STANDARD'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const DOCUMENT_KIND_LABEL: Record<DocumentKind, string> = { FILE: 'Arquivo', LINK: 'Link', STANDARD: 'Documento padrão' };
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
export type DocumentFileFieldsInput = z.infer<typeof documentFileFieldsSchema>;

/** Documento HTML em revisão; não compartilha automaticamente com clientes. */
export const documentDraftSchema = documentFileFieldsSchema.extend({
  contentHtml: z.string().min(1, 'Informe o conteúdo').max(2_000_000),
});
export type DocumentDraftInput = z.infer<typeof documentDraftSchema>;

export const documentLinkSchema = documentLinksSchema.extend({
  url: documentUrl,
  description,
});
export type DocumentLinkInput = z.infer<typeof documentLinkSchema>;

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
export type DocumentFromTemplateInput = z.infer<typeof documentFromTemplateSchema>;

export const documentRenderSchema = z.object({
  matterId: docId,
  consultationId: docId,
  clientId: docId,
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
export type DocumentUpdateInput = z.infer<typeof documentUpdateSchema>;

export const documentListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(25),
  cursor: z.string().optional(),
  q: z.string().optional(),
  sort: z.enum(['UPDATED_DESC', 'UPDATED_ASC']).optional(),
  matterId: z.string().optional(),
  consultationId: z.string().optional(),
  contactId: z.string().optional(),
  clientId: z.string().optional(),
  responsibleId: docCsv,
  kind: docCsv,
  origin: docCsv,
  createdFrom: isoDate.optional(),
  createdTo: isoDate.optional(),
  updatedFrom: isoDate.optional(),
  updatedTo: isoDate.optional(),
});
export type DocumentListQuery = z.infer<typeof documentListQuery>;

export const documentExportQuery = z.object({ format: z.enum(['pdf', 'docx']).default('pdf') });

export const documentTemplateSchema = z.object({
  title: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(200, 'Máximo de 200 caracteres'),
  contentHtml: z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório').max(2_000_000),
});
export type DocumentTemplateInput = z.infer<typeof documentTemplateSchema>;

/** Variáveis disponíveis nos modelos de documento (`{{grupo.campo}}`). */
export const TEMPLATE_VARIABLES: { group: string; items: { key: string; label: string }[] }[] = [
  {
    group: 'Cliente',
    items: [
      { key: 'cliente.nome', label: 'Nome do cliente' },
      { key: 'cliente.cpf', label: 'CPF do cliente' },
      { key: 'cliente.cnpj', label: 'CNPJ do cliente' },
      { key: 'cliente.endereco', label: 'Endereço do cliente' },
      { key: 'cliente.nacionalidade', label: 'Nacionalidade' },
      { key: 'cliente.estado_civil', label: 'Estado civil' },
      { key: 'cliente.profissao', label: 'Profissão' },
    ],
  },
  {
    group: 'Escritório',
    items: [
      { key: 'escritorio.nome', label: 'Nome do escritório' },
      { key: 'escritorio.documento', label: 'CPF/CNPJ do escritório' },
      { key: 'escritorio.oab', label: 'Inscrição OAB' },
      { key: 'escritorio.endereco', label: 'Endereço do escritório' },
      { key: 'escritorio.cidade', label: 'Cidade do escritório' },
    ],
  },
  {
    group: 'Processo ou caso',
    items: [
      { key: 'processo.titulo', label: 'Título do processo/caso' },
      { key: 'processo.numero', label: 'Número do processo (CNJ)' },
    ],
  },
  {
    group: 'Datas',
    items: [
      { key: 'data.hoje', label: 'Data de hoje (dd/mm/aaaa)' },
      { key: 'data.hoje_extenso', label: 'Data de hoje por extenso' },
    ],
  },
];

/** Contratos do gerador DOCX portado de viniciusluconi/orvya. */
export const docxTemplateSchema = z.object({
  title: z.string().trim().min(1, 'Obrigatório').max(200),
  fileName: z.string().trim().min(1, 'Obrigatório').max(500).superRefine((v, ctx) => {
    const invalid = invalidTitleVariables(v);
    if (invalid.length) ctx.addIssue({ code: 'custom', message: invalidTitleVariablesMessage(invalid) });
  }),
  customVariables: z.array(z.object({
    name: z.string().refine(isCustomVariableName, 'Variável inválida'),
    label: z.string().trim().min(1, 'Dê um título à variável').max(80),
  })).max(30).default([]),
});
export type DocxTemplateInput = z.infer<typeof docxTemplateSchema>;
export const generatedDocumentSchema = z.object({
  templateId: z.string().min(1, 'Escolha o modelo'),
  title: description,
  matterId: docId,
  consultationId: docId,
  contactId: docId,
  responsibleId: z.string().min(1, 'Escolha o responsável'),
  format: z.enum(['DOCX', 'PDF']).default('DOCX'),
  customValues: z.record(z.string().max(60), z.string().max(2000)).default({}),
});
export type GeneratedDocumentInput = z.infer<typeof generatedDocumentSchema>;
export const documentBatchSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(100),
  action: z.enum(['DELETE', 'RESPONSIBLE', 'SHARE', 'UNSHARE']),
  responsibleId: z.string().min(1).optional(),
}).refine(v => v.action !== 'RESPONSIBLE' || !!v.responsibleId, { path: ['responsibleId'], message: 'Escolha o responsável' });
export type DocumentBatchInput = z.infer<typeof documentBatchSchema>;
