import { z } from 'zod';

export const NOTICE_ICONS = {
  'info-circle': 'Informação',
  bell: 'Notificação',
  'exclamation-triangle': 'Atenção',
  'exclamation-circle': 'Erro',
  'check-circle': 'Confirmação',
  bullhorn: 'Comunicado',
  clock: 'Prazo',
  'calendar-check': 'Evento',
  wrench: 'Manutenção',
  'rocket-launch': 'Novidade',
  star: 'Destaque',
  lightbulb: 'Dica',
  'question-circle': 'Ajuda',
  'life-ring': 'Suporte',
  envelope: 'E-mail',
  'shield-check': 'Segurança',
} as const;

/** BANNER: faixa acima do cabeçalho do app (Avisos); CARD: card no fim do menu, junto do teste grátis (Novidades). */
export const NOTICE_PLACEMENTS = ['BANNER', 'CARD'] as const;
export type NoticePlacement = (typeof NOTICE_PLACEMENTS)[number];

export const NOTICE_DEFAULTS = {
  placement: 'BANNER',
  title: '',
  imageUrl: '',
  text: '',
  fontSize: 14,
  textColor: '#ffffff',
  backgroundColor: '#2563eb',
  icon: 'info-circle',
  dismissible: true,
  hasButton: false,
  buttonText: '',
  buttonUrl: '',
  enabled: true,
} as const;

const color = z.string().regex(/^#[\da-f]{6}$/i, 'Informe uma cor hexadecimal válida.');
export const noticeInputSchema = z
  .object({
    placement: z.enum(NOTICE_PLACEMENTS).default('BANNER'),
    title: z.string().trim().max(120).default(''),
    /** Imagem do card (CARD), em geral a de um artigo do blog. */
    imageUrl: z.string().trim().max(2048).default(''),
    text: z.string().trim().max(300),
    fontSize: z.number().int().min(12).max(18),
    textColor: color,
    backgroundColor: color,
    icon: z
      .enum(Object.keys(NOTICE_ICONS) as [keyof typeof NOTICE_ICONS, ...(keyof typeof NOTICE_ICONS)[]])
      .nullable(),
    expiresAt: z.string().datetime({ offset: true, message: 'Informe uma data e hora válidas.' }),
    dismissible: z.boolean(),
    hasButton: z.boolean(),
    buttonText: z.string().trim().max(40).default(''),
    buttonUrl: z.string().trim().max(2048).default(''),
    enabled: z.boolean(),
  })
  .superRefine((value, ctx) => {
    const card = value.placement === 'CARD';
    // O card precisa do título (o texto completa a frase); a faixa, do texto.
    if (card && !value.title)
      ctx.addIssue({ code: 'custom', path: ['title'], message: 'Informe o título da novidade.' });
    if (!card && !value.text)
      ctx.addIssue({ code: 'custom', path: ['text'], message: 'Informe o texto do aviso.' });
    if (
      value.imageUrl &&
      !z
        .string()
        .url()
        .regex(/^https:\/\//i)
        .safeParse(value.imageUrl).success
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['imageUrl'],
        message: 'Informe o endereço da imagem com https://.',
      });
    }
    if (!value.hasButton) return;
    if (!value.buttonText)
      ctx.addIssue({ code: 'custom', path: ['buttonText'], message: 'Informe o texto do botão.' });
    // O botão do card também pode abrir uma tela do app ("/app/…"), na mesma aba.
    const external = z
      .string()
      .url()
      .regex(/^https?:\/\//i)
      .safeParse(value.buttonUrl).success;
    if (!external && !(card && isAppPath(value.buttonUrl))) {
      ctx.addIssue({
        code: 'custom',
        path: ['buttonUrl'],
        message: card
          ? 'Informe um endereço do app (começando com /) ou uma URL com http:// ou https://.'
          : 'Informe uma URL com http:// ou https://.',
      });
    }
  });

/** Endereço de uma tela do app ("/app/agenda"), aberto na mesma aba; "//site" não conta (seria outro site). */
export function isAppPath(url: string) {
  return /^\/(?!\/)\S*$/.test(url);
}

export type NoticeInput = z.infer<typeof noticeInputSchema>;

/** Artigo do blog do site, para uma Novidade (`GET /superadmin/notices/blog`). */
export interface BlogArticle {
  url: string;
  title: string;
  excerpt: string;
  category: string;
}

/** Detalhes de um artigo do blog (`GET /superadmin/notices/blog/article`). */
export interface BlogArticleDetail {
  url: string;
  title: string;
  excerpt: string;
  imageUrl: string;
  publishedAt: string | null;
}
export type PlatformNotice = NoticeInput & { id: string; createdAt: string; updatedAt: string };
