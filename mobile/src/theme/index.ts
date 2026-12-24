import { StyleSheet, type TextStyle } from 'react-native';
import { tokenValues as token } from '@orvya/tokens';
import type { ActivityType } from '@orvya/shared';

/**
 * Tema do app: cores e medidas de packages/tokens, na largura de um celular, com a fonte, os cantos e as superfícies do
 * iOS. Só o tema claro, como no web. As regras de uso (qual fundo, qual ícone, qual tamanho) estão em VISUAL.md.
 */

/** Cor com transparência, a partir de um token em hexadecimal. */
export function alpha(hex: string, opacity: number): string {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

const ink = token['identity-text'];
const white = token['identity-primary-foreground'];
const black = token['identity-overlay'];

/**
 * Papéis de cor. Onde o web em uso difere do arquivo de tokens (azul dos links), vale o que a pessoa vê no web; o teste do
 * tema fixa esses valores.
 */
export const colors = {
  /** Fundo do app: listas, formulários, conversa, barras, folhas e os blocos das telas em blocos. */
  background: white,
  /** Atrás dos blocos brancos: o cinza dos Ajustes do iPhone (`systemGroupedBackground`), que dispensa o contorno. */
  grouped: '#F2F2F7',
  text: ink,
  /** Texto de apoio, rótulos, dicas de campo e ícones que só informam. */
  muted: token['identity-graphite'],
  /** Preto dos botões sem cor: o ícone e o texto de todos eles, do cabeçalho à barra de abas. */
  action: black,
  subtle: token['identity-neutral-500'],
  inverse: white,
  /** Preto da marca: o dia de hoje no calendário e a audiência. */
  navy: token['identity-navy'],

  primary: token['identity-primary'],
  primaryPressed: token['identity-primary-700'],
  /** Texto pequeno sobre o azul claro, com contraste de leitura. */
  primaryText: token['identity-captain-800'],
  primarySoft: token['identity-primary-50'],
  primary100: token['identity-primary-100'],
  primary200: token['identity-primary-200'],

  /** Preenchimento discreto, que serve ao branco e ao cinza: trilhos, controles, linha selecionada. */
  neutral: alpha(ink, 0.07),
  neutralPressed: alpha(ink, 0.14),
  /** Linha, item de menu ou bloco pressionado. */
  pressed: alpha(ink, 0.06),
  /** Linhas finas entre itens, bem claras: separam sem riscar a tela, no branco e no cinza. Blocos não têm contorno. */
  border: alpha(ink, 0.08),
  /** Preenchimento do que está desligado ou encerrado e do puxador das folhas. */
  inactive: token['identity-line'],
  /** Contorno dos controles de marcar. */
  control: token['identity-neutral-500'],
  /** Escurece a tela atrás de uma folha: pouco, para o vidro dela continuar claro. */
  overlay: alpha(black, 0.2),
  /** Cobre a tela ao lado do menu aberto. */
  dim: alpha(black, 0.14),
  /** Tom branco dos vidros: clareia sem tirar a transparência. */
  glass: alpha(white, 0.6),
  /** Por cima do vidro de uma folha: segura as cores fortes do que está atrás. */
  veil: alpha(white, 0.5),
  /** Fio de luz do vidro onde o sistema não o desenha. */
  glassEdge: alpha(black, 0.06),
  /** Marca da aba atual, dentro da barra de vidro. */
  glassMark: alpha(black, 0.07),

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

/** Cantos do app, contínuos como os do iOS. */
export const radius = {
  /** Etiquetas e chips. */
  badge: 6,
  /** Campos e o que fica dentro de um bloco. */
  control: 12,
  /** Blocos, avisos e a caixa de mensagem. */
  card: 22,
  sheet: 34,
  pill: 999,
} as const;

export const size = {
  /** Botões, pesquisa, seletor e botões só de ícone; a área de toque chega a 44 com `hitSlop`. */
  control: 40,
  /** Botões e etiquetas dentro de um bloco. */
  small: 32,
  /** Campos, linhas, abas e botões do cabeçalho. */
  touch: 44,
  /** A ação da tela. */
  large: 50,
  /** Largura máxima do conteúdo no iPad. */
  content: 720,
} as const;

/** Ícones: um tamanho por papel, no app inteiro. Quem usa escolhe o papel, nunca um número. */
export const iconSize = {
  /** Cabeçalho, barra de abas e botões só de ícone. */
  button: 24,
  /** Ao lado de um texto: botões, menus, títulos de bloco e avisos. */
  text: 20,
  /** Metadado de uma linha e a seta de abrir. */
  small: 16,
} as const;

export type IconRole = keyof typeof iconSize;

/**
 * Espessura do traço dos ícones, em pontos, com o peso da seta de voltar do iPhone: a mesma em todos os botões, qualquer que
 * seja o tamanho do desenho. Só os menores têm um pouco menos, para não fechar os detalhes.
 */
export const iconStroke: Record<IconRole, number> = { button: 2.2, text: 2.2, small: 1.9 };

export const hairline = StyleSheet.hairlineWidth;

/** Sombra leve das superfícies que flutuam sobre a tela, como a barra de abas: separa sem pesar. */
export const glassShadow = {
  boxShadow: `0px 8px 24px ${alpha(black, 0.08)}, 0px 1px 3px ${alpha(black, 0.05)}`,
} as const;

/** Sombra curta dos botões de vidro, que ficam no meio do conteúdo. */
export const pillShadow = {
  boxShadow: `0px 3px 10px ${alpha(black, 0.07)}, 0px 1px 2px ${alpha(black, 0.05)}`,
} as const;

/** Única sombra do web, das superfícies que flutuam: folhas, avisos e menus. */
export const floatingShadow = {
  boxShadow: `0px 4px 6px -1px ${alpha(black, 0.1)}, 0px 2px 4px -2px ${alpha(black, 0.1)}`,
} as const;

/**
 * SF Pro, a fonte do próprio iPhone, pedida pelo peso: o sistema escolhe o desenho e o espaço entre as letras de cada
 * tamanho. Três pesos no app inteiro.
 */
export const fonts = {
  regular: { fontWeight: '400' },
  medium: { fontWeight: '500' },
  semibold: { fontWeight: '600' },
} as const satisfies Record<string, TextStyle>;

/**
 * Papéis de texto, nos tamanhos do iOS: 22, 20, 17, 15, 13 e 11, e nenhum outro. O texto escolhe o papel; tamanho solto numa
 * tela o lint recusa.
 */
export const typography = {
  /** Título das telas das abas, da entrada e do registro aberto (nome do processo, da pessoa). */
  title: { ...fonts.semibold, fontSize: 22, lineHeight: 28 },
  /** Números de destaque e título de seção. */
  section: { ...fonts.semibold, fontSize: 20, lineHeight: 26 },
  /** Título de bloco, de folha, de barra e de estado vazio. */
  heading: { ...fonts.semibold, fontSize: 17, lineHeight: 22 },
  /** Texto dos campos, das linhas de menu e dos botões grandes. */
  input: { ...fonts.regular, fontSize: 17, lineHeight: 22 },
  /** Texto longo para leitura (publicação, resposta do Assistente). */
  reading: { ...fonts.regular, fontSize: 17, lineHeight: 25 },
  body: { ...fonts.regular, fontSize: 15, lineHeight: 20 },
  medium: { ...fonts.medium, fontSize: 15, lineHeight: 20 },
  strong: { ...fonts.semibold, fontSize: 15, lineHeight: 20 },
  small: { ...fonts.regular, fontSize: 13, lineHeight: 18 },
  smallStrong: { ...fonts.semibold, fontSize: 13, lineHeight: 18 },
  /** Etiquetas, contadores e nomes das abas de baixo. */
  tiny: { ...fonts.medium, fontSize: 11, lineHeight: 14 },
} satisfies Record<string, TextStyle>;

export type TypographyVariant = keyof typeof typography;

/** Só o tamanho de um papel, para o texto formatado, montado trecho a trecho. */
export const measureOf = ({ fontSize, lineHeight }: { fontSize: number; lineHeight: number }) => ({
  fontSize,
  lineHeight,
});
