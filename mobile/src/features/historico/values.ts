import { CONTACT_TREATMENT_LABEL, formatCnj, INSTANCE_LABEL, MARITAL_STATUS_LABEL } from '@orvya/shared';
import { GENDER_LABEL } from '@/features/contatos/labels';

/** Códigos que o servidor deixa sem tradução no histórico, com o nome que a ficha mostra. */
const CODES: Record<string, Record<string, string>> = {
  gender: GENDER_LABEL,
  instance: INSTANCE_LABEL,
  maritalStatus: MARITAL_STATUS_LABEL,
  treatment: CONTACT_TREATMENT_LABEL,
};

/** Valor de um campo como a pessoa o vê na ficha; `null` quando estava vazio. */
export function valueText(field: string | null, text: string | null): string | null {
  if (!field || !text) return null;
  return field === 'cnjNumber' ? formatCnj(text) : (CODES[field]?.[text] ?? text);
}

/** Começo de um valor longo, para perguntas e leituras em voz alta. */
export const excerpt = (text: string) => (text.length > 200 ? `${text.slice(0, 200).trimEnd()}…` : text);
