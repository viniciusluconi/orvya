import { z } from 'zod';

export const EDITORIAL_NEWS_CATEGORIES = {
  NEWS: 'Novidade',
  GUIDE: 'Orientação',
  ANNOUNCEMENT: 'Comunicado',
} as const;

/** Categorias do mural das telas públicas: só as notícias do Super Admin (as notas das versões não aparecem mais). */
export const NEWS_CATEGORIES = EDITORIAL_NEWS_CATEGORIES;

export const publicNewsInputSchema = z.object({
  title: z.string().trim().min(1, 'Informe o título.').max(120, 'Use até 120 caracteres.'),
  category: z.enum(['NEWS', 'GUIDE', 'ANNOUNCEMENT']),
  body: z.string().trim().min(1, 'Escreva a notícia.').max(1200, 'Use até 1.200 caracteres.'),
  published: z.boolean(),
});

const editorialNewsItem = publicNewsInputSchema.omit({ published: true }).extend({
  id: z.string(),
  publishedAt: z.string().datetime(),
});

const publishedNewsItem = editorialNewsItem;

export const publicNewsPageSchema = z.object({ items: z.array(publishedNewsItem), nextCursor: z.string().nullable() });
export type PublicNewsInput = z.infer<typeof publicNewsInputSchema>;
export type PublishedNewsItem = z.infer<typeof publishedNewsItem>;
export type AdminNewsItem = Omit<z.infer<typeof editorialNewsItem>, 'publishedAt'> & { publishedAt: string | null; updatedAt: string; createdAt: string };
