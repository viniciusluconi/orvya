import { StyleSheet, type TextStyle, type ViewStyle } from 'react-native';
import { tokenValues as token } from '@orvya/tokens';
import type { ActivityType } from '@orvya/shared';
import { illustrationDay } from './illustrationDay.generated';
import { CARD_RADIUS, PAGE, SETTINGS_LOOK } from './look';
import { fade, mix, shadesOf, themed, type Color, type Scheme } from './themed';

export { gradient } from './gradient';
export { SchemeProvider, useScheme, useShade } from './scheme';
export { useLayout, useWindowControls } from './useLayout';
export { SETTINGS_LOOK } from './look';
export { alpha, eachShade, shadesOf, type Color } from './themed';

/**
 * Tema do app: cores e medidas de packages/tokens, na largura de um celular, com a fonte, os cantos e as superfícies do
 * iOS. Cada cor tem uma versão clara e uma escura, e o próprio sistema troca de uma para a outra com o tema do aparelho. As
 * regras de uso (qual fundo, qual ícone, qual tamanho) estão em VISUAL.md.
 */

const ink = token['identity-text'];
const white = token['identity-primary-foreground'];
const black = token['identity-overlay'];
const navy = token['identity-navy'];
const mist = token['identity-mist'];
const deep = token['identity-primary'];

/** O cinza dos campos dentro do branco. */
const FILL = '#F5F5F7';
/** As camadas do escuro, as do iPhone: a tela, o bloco, o que fica dentro dele e mais um degrau. */
const NIGHT = ['#000000', '#1C1C1E', '#2C2C2E', '#3A3A3C'] as const;

/**
 * Fundos, da tela para a frente. No claro, a tela e o menu lateral têm o fundo da plataforma (look.ts), os blocos são
 * brancos, e só o que fica dentro deles é cinza. No escuro, cada camada é um degrau mais clara que a de trás.
 */
export const layers = {
  white: NIGHT.map((night) => themed(white, night)),
  page: NIGHT.map((night) => themed(PAGE, night)),
  fill: NIGHT.map((night) => themed(FILL, night)),
} as const;

/** Fundo suave de um aviso ou de uma etiqueta no escuro: um pouco da cor sobre o bloco. */
const soft = (color: string) => mix(color, 0.24, NIGHT[1]);

/**
 * Papéis de cor. No claro, onde o web em uso difere do arquivo de tokens (azul dos links), vale o que a pessoa vê no web; o
 * teste do tema fixa esses valores. O azul, o vermelho, o verde e o laranja têm dois papéis: o preenchimento, com texto
 * branco em cima, é o mesmo nos dois temas; o texto e o ícone ficam mais claros no escuro, para continuarem legíveis.
 */
export const colors = {
  /** Fundo do app: listas, formulários, conversa, barras e folhas. */
  background: layers.page[0],
  /** Atrás dos blocos. */
  grouped: layers.page[0],
  /** Menu lateral: o fundo de que a tela se destaca. */
  sidebar: layers.page[1],
  /** O que flutua sem ser vidro, como o balão de um gráfico. */
  raised: layers.white[2],

  text: themed(ink, mist),
  /** Texto de apoio, rótulos, dicas de campo e ícones que só informam. */
  muted: themed(token['identity-graphite'], token['identity-on-navy-muted']),
  /** Preto dos botões sem cor, branco no escuro: o ícone e o texto de todos eles, do cabeçalho à barra de abas. */
  action: themed(black, white),
  subtle: token['identity-neutral-500'],
  /** Cinza de preenchimento, com ícone branco em cima, nos dois temas. */
  gray: token['identity-graphite'],
  inverse: white,
  /** Preto da marca, branco no escuro: o dia de hoje no calendário, a audiência e o botão de enviar. */
  strong: themed(navy, mist),
  /** Texto e ícone por cima de `strong`. */
  onStrong: themed(white, navy),

  /** Preenchimento azul: botões, marcações e o que está escolhido. */
  primary: deep,
  primaryPressed: token['identity-primary-700'],
  /** Azul de texto e de ícone: links, nomes que abrem um registro e o campo em uso. */
  link: themed(deep, token['identity-primary-400']),
  /** Texto pequeno sobre o azul claro, com contraste de leitura. */
  primaryText: themed(token['identity-captain-800'], token['identity-sky']),
  primarySoft: themed(token['identity-primary-50'], mix(deep, 0.12, NIGHT[1])),
  primary100: themed(token['identity-primary-100'], token['identity-primary-dark-soft']),
  primary200: themed(token['identity-primary-200'], token['identity-captain-800']),

  /** Preenchimento discreto, que serve a qualquer fundo: trilhos, controles, linha selecionada. */
  neutral: themed(fade(ink, 0.05), fade(white, 0.1)),
  neutralPressed: themed(fade(ink, 0.11), fade(white, 0.18)),
  /** Linha, item de menu ou bloco pressionado. */
  pressed: themed(fade(ink, 0.05), fade(white, 0.08)),
  /** Linhas finas entre itens, bem claras: separam sem riscar a tela, em qualquer fundo. Blocos não têm contorno. */
  border: themed(fade(ink, 0.08), fade(white, 0.12)),
  /** Preenchimento do que está desligado ou encerrado e do puxador das folhas. */
  inactive: themed('#D3D3D8', '#48484A'),
  /** Contorno dos controles de marcar. */
  control: token['identity-neutral-500'],
  /** Escurece a tela atrás de uma folha: pouco no claro, para o vidro dela continuar branco. */
  overlay: themed(fade(black, 0.08), fade(black, 0.5)),
  /** Cobre a tela ao lado do menu aberto. */
  dim: themed(fade(black, 0.36), fade(black, 0.6)),

  /** Tom dos vidros: branco no claro e grafite no escuro, sem tirar a transparência. */
  glass: themed(fade(white, 0.7), fade(NIGHT[2], 0.6)),
  /** Por cima do vidro de uma folha: segura as cores fortes do que está atrás. */
  veil: themed(fade(PAGE, SETTINGS_LOOK ? 0.9 : 0.6), fade(NIGHT[1], 0.6)),
  /** Fio de luz do vidro onde o sistema não o desenha. */
  glassEdge: themed(fade(black, 0.05), fade(white, 0.1)),
  /** Marca da aba atual, dentro da barra de vidro. */
  glassMark: themed(fade(black, 0.055), fade(white, 0.14)),
  /** Pílula desenhada, nas listas longas, e a opção escolhida de um seletor. */
  pill: themed(white, fade(white, 0.14)),
  pillPressed: themed('#F0F0F2', fade(white, 0.24)),
  thumb: themed(white, '#636366'),

  success: token['identity-success'],
  /** Verde de texto e de ícone sobre qualquer fundo. */
  done: themed(token['identity-success'], token['identity-green-400']),
  successSoft: themed(token['identity-success-soft'], soft(token['identity-green-500'])),
  successText: themed(token['identity-success-text'], token['identity-green-300']),
  warning: token['identity-warning'],
  /** Laranja de texto e de ícone sobre qualquer fundo. */
  attention: themed(token['identity-warning'], token['identity-amber-400']),
  warningSoft: themed(token['identity-warning-soft'], soft(token['identity-amber-500'])),
  warningText: themed(token['identity-warning-text'], token['identity-amber-300']),
  danger: token['identity-danger'],
  dangerPressed: token['identity-danger-text'],
  /** Vermelho de texto e de ícone sobre qualquer fundo. */
  alert: themed(token['identity-danger'], '#F0756C'),
  dangerSoft: themed(token['identity-danger-soft'], soft(token['identity-red-500'])),
  dangerText: themed(token['identity-danger-text'], token['identity-red-300']),

  avatar: themed('#ECECEF', NIGHT[3]),
  avatarText: themed(token['identity-neutral-700'], '#D9D9DE'),
  priority: themed(token['identity-priority-gold'], token['identity-priority-gold-dark']),
} as const;

/** Séries dos gráficos, na ordem do web. */
export const chartColors: readonly Color[] = [
  colors.link,
  token['identity-support'],
  colors.strong,
  themed(token['identity-graphite'], token['identity-neutral-500']),
  themed(token['identity-primary-200'], token['identity-captain-800']),
];

/** Cor de cada tipo de atividade: a mesma da agenda e dos gráficos do web. */
export const activityColors: Record<ActivityType, Color> = {
  TASK: colors.link,
  EVENT: colors.done,
  DEADLINE: colors.alert,
  HEARING: colors.strong,
  RECORD: colors.muted,
};

/**
 * Etiquetas do escritório: fundo e texto de cada cor, com o contraste do web, iguais nos dois temas. Cor desconhecida vale
 * como cinza.
 */
export const tagColors: Record<string, { background: string; text: string }> = {
  gray: { background: token['identity-graphite'], text: white },
  red: { background: colors.danger, text: white },
  amber: { background: token['identity-amber-400'], text: navy },
  yellow: { background: token['identity-priority-gold'], text: navy },
  green: { background: colors.success, text: white },
  blue: { background: colors.primaryPressed, text: white },
};

/** Cores das ilustrações por papel: no claro, as do web, com o círculo de trás mais leve; no escuro, papel grafite. */
export const illustrationColors: Record<Scheme, typeof illustrationDay> = {
  light: { ...illustrationDay, bg: FILL },
  dark: {
    bg: NIGHT[2],
    floor: NIGHT[3],
    paper: '#48484A',
    line: '#636366',
    text: '#AEAEB2',
    primary: token['identity-primary-500'],
    deep: token['identity-primary-500'],
    accent: token['identity-primary-200'],
    navy: mist,
    ink: navy,
    success: token['identity-green-400'],
    'success-soft': token['identity-green-900'],
    warning: token['identity-amber-400'],
    'warning-soft': token['identity-amber-950'],
    'primary-foreground': white,
  },
};

/**
 * Fundo claro na cor de um tipo de atividade, atrás do texto. No escuro ela aparece menos, e leva mais cor. O preto da
 * audiência leva menos no claro: com a mesma parte das outras, viraria um cinza pesado.
 */
export function wash(color: Color, pressed?: boolean): Color {
  const { light, dark } = shadesOf(color);
  const part = color === colors.strong ? 0.07 : 0.14;
  return pressed
    ? themed(fade(light, part + 0.1), fade(dark, 0.4))
    : themed(fade(light, part), fade(dark, 0.26));
}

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
  card: CARD_RADIUS,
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
  /** Largura do conteúdo no iPad: a mesma no cabeçalho, nas abas, nas listas, nos blocos e nos formulários. */
  content: 760,
  /** Largura de uma folha no iPad, onde ela é um cartão no meio da tela. */
  sheet: 560,
  /** Menu lateral, aberto por cima da tela ou fixo ao lado dela. */
  sidebar: 320,
} as const;

/** Coluna do conteúdo, no meio de uma janela larga. Tudo o que fica nela começa e termina no mesmo lugar. */
export const column = { width: '100%', maxWidth: size.content, alignSelf: 'center' } as const;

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

/** Sombra curta e clara. No escuro, ela só se nota por cima de um bloco: quem separa são os tons. */
const shadow = (offsetY: number, blurRadius: number, opacity: number) => ({
  offsetX: 0,
  offsetY,
  blurRadius,
  color: themed(fade(black, opacity), fade(black, Math.min(1, opacity * 5))),
});

/** Sombra leve das superfícies que flutuam sobre a tela, como a barra de abas: separa sem pesar. */
export const glassShadow = { boxShadow: [shadow(6, 20, 0.05), shadow(1, 3, 0.03)] };

/** Sombra curta dos botões de vidro, que ficam no meio do conteúdo. No iPhone, nenhuma: o branco já se destaca do fundo. */
export const pillShadow = { boxShadow: SETTINGS_LOOK ? [] : [shadow(2, 8, 0.05), shadow(1, 2, 0.03)] };

/** Destaca um bloco branco de uma página também branca. No iPhone, nada: o fundo dos Ajustes já o separa. */
export const blockLift: ViewStyle = SETTINGS_LOOK
  ? {}
  : { backgroundColor: layers.white[1], boxShadow: [shadow(3, 12, 0.07), shadow(0, 2, 0.08)] };

/** Única sombra do web, das superfícies que flutuam: folhas, avisos e menus. */
export const floatingShadow = { boxShadow: [shadow(4, 12, 0.08), shadow(1, 3, 0.05)] };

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
