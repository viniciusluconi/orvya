// Schemas Zod do módulo "portal" (Portal do Cliente).
import { z } from 'zod';
import { contactAddressSchema, contactEmailSchema, contactPhoneSchema } from './contacts';

/** Dados que o próprio cliente pode atualizar no portal (telefones, e-mails e endereços do seu contato). */
export const portalProfileSchema = z.object({
  phones: z.array(contactPhoneSchema).max(10).default([]),
  emails: z.array(contactEmailSchema).max(10).default([]),
  addresses: z.array(contactAddressSchema).max(5).default([]),
});
export type PortalProfileInput = z.infer<typeof portalProfileSchema>;

export interface PortalNewsItem {
  id: string;
  title: string;
  body: string;
  date: string;
  link?: string | null;
}
