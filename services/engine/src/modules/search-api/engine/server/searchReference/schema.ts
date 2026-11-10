import { z } from 'zod';

/**
 * Formato da referência de mercado (`market-reference-20261014.json`): o catálogo de pesquisa
 * processual de um sistema de mercado, capturado em 14/10/2026 (anexo 16.A do mapeamento), reduzido
 * a metadados públicos. O gerador e o `.md` de origem não estão neste repositório. Não é a
 * cobertura do Orvya nem promessa de suporte: serve para achar lacunas (`compare.ts`).
 *
 * Fica de fora tudo o que não é público ou é do fornecedor: nomes técnicos das modalidades, avisos,
 * valores padrão, esquemas de parâmetros e o endereço completo (só o host). Uma modalidade guarda o
 * rótulo, se está ativa no catálogo, o país, a instância e o sistema inferidos do rótulo e do
 * endereço, se pede login, segundo fator (TOTP) ou outros campos além do número, e o host.
 */

export const REFERENCE_SEGMENTS = [
  'STATE',
  'FEDERAL',
  'LABOR',
  'ELECTORAL',
  'MILITARY',
  'SUPERIOR',
  'OTHER',
] as const;
export const REFERENCE_GRADES = ['G1', 'G2', 'TR'] as const;
export const REFERENCE_SYSTEMS = [
  'EPROC',
  'PJE',
  'PROJUDI',
  'ESAJ',
  'JUSBR',
  'SEI',
  'SEEU',
  'PHYSICAL',
  'OTHER',
] as const;
export const referenceModalitySchema = z
  .object({
    /** Identificador local do documento (M001–M820), não do fornecedor. */
    id: z.string().regex(/^M\d{3}$/),
    label: z.string().min(1).max(160),
    /** Ativa no catálogo de origem. */
    active: z.boolean(),
    country: z.enum(['BR', 'AR']),
    grade: z.enum(REFERENCE_GRADES).nullable(),
    system: z.enum(REFERENCE_SYSTEMS),
    login: z.boolean(),
    twoFactor: z.boolean(),
    /** Pede outros campos além do número e da conta (ano, chave, incidente, OAB…). */
    extraFields: z.boolean(),
    host: z
      .string()
      .regex(/^[a-z0-9.-]+$/)
      .nullable(),
  })
  .strict();
export type ReferenceModality = z.infer<typeof referenceModalitySchema>;

export const referenceOrganSchema = z
  .object({
    /** Código do órgão no catálogo (em geral a sigla: "TJPR", "TRT02", "MPTAL"). */
    code: z.string().regex(/^[A-Za-z0-9]{2,16}$/),
    /** Sigla como exibida ("TRT 02"). */
    acronym: z.string().min(1).max(40),
    name: z.string().min(1).max(160),
    ufs: z.array(z.string().regex(/^[A-Z]{2}$/)),
    segment: z.enum(REFERENCE_SEGMENTS),
    /** `J.TR` do número CNJ ("816"); `null` fora do Judiciário com numeração CNJ. */
    jtr: z
      .string()
      .regex(/^\d{3}$/)
      .nullable(),
    modalities: z.array(referenceModalitySchema).min(1),
  })
  .strict();
export type ReferenceOrgan = z.infer<typeof referenceOrganSchema>;

export const marketReferenceSchema = z
  .object({
    /** Data da captura do catálogo de origem. */
    capturedAt: z.literal('2026-10-14'),
    organs: z.array(referenceOrganSchema).min(1),
  })
  .strict();
export type MarketReference = z.infer<typeof marketReferenceSchema>;
