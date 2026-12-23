import { StyleSheet, type TextStyle } from 'react-native';
import { tokenValues as token } from '@orvya/tokens';
import type { ActivityType } from '@orvya/shared';

/**
 * Tema do app: cores e medidas de packages/tokens, na largura de um celular, com a fonte e os cantos do iOS. Só o tema claro, como no web.
 */

/** Cor com transparência, a partir de um token em hexadecimal. */
export function alpha(hex: string, opacity: number): string {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

const ink = token['identity-text'];
const white = token['identity-primary-foreground'];

/**
 * Papéis de cor. Onde o web em uso difere do arquivo de tokens (raio dos cartões, borda dos campos, azul dos links), vale
 * o que a pessoa vê no web; o teste do tema fixa esses valores.
 */
export const colors = {
  background: white,
  text: ink,
  /** Texto de apoio, rótulos, dicas de campo e ícones em repouso. */
  muted: token['identity-graphite'],
  /** Ícones dos botões só de ícone e números dos contadores. */
  icon: token['identity-neutral-700'],
  subtle: token['identity-neutral-500'],
  inverse: white,
  /** Preto da marca: o dia de hoje no calendário e a audiência. */
  navy: token['identity-navy'],

  primary: token['identity-primary'],
  primaryPressed: token['identity-primary-700'],
  primarySoft: token['identity-primary-50'],
  primary100: token['identity-primary-100'],
  primary200: token['identity-primary-200'],

  /** Botões neutros, abas em pílula, fundos discretos e linha selecionada. */
  neutral: token['identity-line-subtle'],
  neutralPressed: alpha(ink, 0.14),
  /** Linha, item de menu ou cartão pressionado. */
  pressed: alpha(ink, 0.06),
  border: token['identity-line'],
  field: alpha(ink, 0.04),
  /** Fundo do menu lateral. */
  menu: token['identity-field'],
  fieldBorder: alpha(ink, 0.09),
  search: alpha(ink, 0.06),
  searchBorder: alpha(ink, 0.4),
  tabCount: alpha(ink, 0.09),
  tabCountActive: alpha(ink, 0.14),
  overlay: alpha(token['identity-overlay'], 0.32),
  /** Cobre a tela ao lado do menu aberto. */
  dim: alpha(token['identity-overlay'], 0.14),
  /** Contorno do vidro onde o sistema não o desenha. */
  glassEdge: alpha(ink, 0.08),
  /** Marca da aba atual, dentro da barra de vidro. */
  glassMark: alpha(ink, 0.08),

  success: token['identity-success'],
  successSoft: token['identity-success-soft'],
  successText: token['identity-success-text'],
  warning: token['identity-warning'],
  warningSoft: token['identity-warning-soft'],
  warningText: token['identity-warning-text'],
  danger: token['identity-danger'],
  dangerSoft: token['identity-danger-soft'],
  dangerText: token['identity-danger-text'],

  avatar: token['identity-neutral-200'],
  avatarText: token['identity-neutral-700'],
  priority: token['identity-priority-gold'],
  switchOff: token['identity-neutral-500'],
} as const;

/** Séries dos gráficos, na ordem do web. */
export const chartColors = [
  token['identity-primary'],
  token['identity-support'],
  token['identity-navy'],
  token['identity-graphite'],
  token['identity-primary-200'],
] as const;

/** Cor de cada tipo de atividade: a mesma da agenda e dos gráficos do web. */
export const activityColors: Record<ActivityType, string> = {
  TASK: colors.primary,
  EVENT: colors.success,
  DEADLINE: colors.danger,
  HEARING: colors.navy,
  RECORD: colors.muted,
};

/** Etiquetas do escritório: fundo e texto de cada cor, com o contraste do web. Cor desconhecida vale como cinza. */
export const tagColors: Record<string, { background: string; text: string }> = {
  gray: { background: colors.muted, text: colors.inverse },
  red: { background: colors.danger, text: colors.inverse },
  amber: { background: token['identity-amber-400'], text: colors.navy },
  yellow: { background: colors.priority, text: colors.navy },
  green: { background: colors.success, text: colors.inverse },
  blue: { background: colors.primaryPressed, text: colors.inverse },
};

const px = (value: string) => Number.parseFloat(value);

export const space = {
  xs: px(token['space-2']), // 4
  sm: px(token['space-3']), // 8
  md: px(token['space-4']), // 12
  lg: px(token['space-5']), // 16
  xl: px(token['space-6']), // 20
  xxl: px(token['space-7']), // 24
} as const;

/**
 * Cantos do app. As etiquetas seguem o web; campos, cartões e folhas são mais redondos do que lá, para conversar com as
 * superfícies de vidro do iOS.
 */
export const radius = {
  badge: px(token['identity-radius-badge']),
  /** Etiquetas cinza, azuis e vermelhas e chips. */
  chip: 6,
  control: 12,
  card: 16,
  /** Avisos e a caixa de mensagem do Assistente. */
  panel: 22,
  sheet: 34,
  pill: 999,
} as const;

export const size = {
  /** Altura dos campos e botões, como no web; a área de toque chega a 44 com `hitSlop`. */
  control: px(token['control-h-md']), // 38
  button: 44,
  touch: 44,
  /** Largura máxima do conteúdo no iPad. */
  content: 720,
} as const;

export const hairline = StyleSheet.hairlineWidth;

/** Sombra leve das superfícies que flutuam sobre a tela, como a barra de abas: separa sem pesar. */
export const glassShadow = {
  boxShadow: `0px 8px 24px ${alpha(token['identity-overlay'], 0.1)}, 0px 1px 3px ${alpha(token['identity-overlay'], 0.06)}`,
} as const;

/** Sombra curta dos botões de vidro, que ficam no meio do conteúdo. */
export const pillShadow = {
  boxShadow: `0px 3px 10px ${alpha(token['identity-overlay'], 0.07)}, 0px 1px 2px ${alpha(token['identity-overlay'], 0.05)}`,
} as const;

/** Única sombra do web, das superfícies que flutuam: folhas, avisos e menus. */
export const floatingShadow = {
  boxShadow: `0px 4px 6px -1px ${alpha(token['identity-overlay'], 0.1)}, 0px 2px 4px -2px ${alpha(token['identity-overlay'], 0.1)}`,
} as const;

/**
 * SF Pro, a fonte do próprio iPhone, pedida pelo peso: o sistema escolhe o desenho e o espaço entre as letras de cada
 * tamanho. Os pesos são os do web: 300, 400, 500 e 600, nunca 700.
 */
export const fonts = {
  light: { fontWeight: '300' },
  regular: { fontWeight: '400' },
  medium: { fontWeight: '500' },
  semibold: { fontWeight: '600' },
} as const satisfies Record<string, TextStyle>;

/** Os papéis de texto do web nos tamanhos do iOS, que ocupam o mesmo espaço que a Inter ocupa lá. */
export const typography = {
  /** Título de página. */
  title: { ...fonts.regular, fontSize: 24, lineHeight: 32 },
  /** Título do resumo de um registro (nome do processo, da pessoa). */
  record: { ...fonts.medium, fontSize: 22, lineHeight: 30 },
  /** Título de seção e números de destaque. */
  section: { ...fonts.semibold, fontSize: 20, lineHeight: 28 },
  /** Título de folha e de barra de navegação. */
  bar: { ...fonts.semibold, fontSize: 17, lineHeight: 22 },
  /** Título de cartão e de grupo de campos. */
  heading: { ...fonts.semibold, fontSize: 17, lineHeight: 24 },
  /** Título de estado vazio. */
  headingMedium: { ...fonts.medium, fontSize: 17, lineHeight: 24 },
  /** Texto digitado nos campos. */
  input: { ...fonts.regular, fontSize: 17, lineHeight: 22 },
  body: { ...fonts.regular, fontSize: 15, lineHeight: 20 },
  /** Texto de apoio: dica de campo, descrição de cartão, de diálogo e de estado vazio. */
  support: { ...fonts.light, fontSize: 15, lineHeight: 20 },
  /** Texto longo para leitura (publicação, resposta do Assistente). */
  reading: { ...fonts.regular, fontSize: 16, lineHeight: 24 },
  medium: { ...fonts.medium, fontSize: 15, lineHeight: 20 },
  strong: { ...fonts.semibold, fontSize: 15, lineHeight: 20 },
  small: { ...fonts.regular, fontSize: 13, lineHeight: 18 },
  smallStrong: { ...fonts.semibold, fontSize: 13, lineHeight: 18 },
  /** Etiquetas e contadores. */
  tiny: { ...fonts.regular, fontSize: 11, lineHeight: 14 },
} satisfies Record<string, TextStyle>;

export type TypographyVariant = keyof typeof typography;
