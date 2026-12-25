import { Stack } from 'expo-router';
import { createContext, use, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { blockLift, colors, hairline, layers, radius, space, type Color } from '@/theme';

/**
 * O que está atrás: `white`, o branco do app; `page`, o cinza bem claro das telas em blocos; `fill`, o cinza de um bloco dentro
 * do branco; `glass`, o vidro das folhas. No claro, um bloco ou um campo é sempre o oposto do que tem atrás, e é isso que o
 * separa: nenhum deles tem contorno. No escuro, em que não há oposto, ele é um degrau mais claro, e `depth` conta os degraus.
 */
interface Surface {
  tone: 'white' | 'page' | 'fill' | 'glass';
  depth: number;
}

const SurfaceContext = createContext<Surface>({ tone: 'white', depth: 0 });
/** Camada em que as telas começam: a folha do iPhone fica um degrau à frente da tela. */
const BaseContext = createContext(0);

const colorOf = ({ tone, depth }: Surface): Color => (tone === 'glass' ? 'transparent' : layers[tone][depth]);

/** O bloco colocado num fundo. No vidro, que já está à frente da tela, ele começa um degrau acima. */
const blockOn = ({ tone, depth }: Surface): Surface =>
  tone === 'glass'
    ? { tone: 'fill', depth: 2 }
    : { tone: tone === 'white' ? 'fill' : 'white', depth: Math.min(depth + 1, layers.white.length - 1) };

/** Cor do que está atrás, para barras fixas e esmaecidos se confundirem com a tela. */
export const useBackdrop = () => colorOf(use(SurfaceContext));

/** Cor de um bloco ou campo colocado aqui. */
export function useFill() {
  const surface = use(SurfaceContext);
  return surface.tone === 'glass' ? colors.neutral : colorOf(blockOn(surface));
}

/** Num fundo cinza, em que as linhas formam blocos brancos. */
export function useGrouped() {
  const { tone } = use(SurfaceContext);
  return tone === 'page' || tone === 'fill';
}

/** O destaque de um bloco colocado direto na página. */
export const useBlockLift = () => use(SurfaceContext).tone === 'page' && blockLift;

/** Dentro de um bloco: a divisória das linhas para antes da borda dele. Numa lista solta, ela vai até o fim da tela. */
const BlockContext = createContext(false);
export const useInBlock = () => use(BlockContext);

/** Diz a quem vem dentro que o fundo passou a ser o de um bloco. */
export const InBlock = ({ children }: { children: ReactNode }) => (
  <SurfaceContext value={blockOn(use(SurfaceContext))}>
    <BlockContext value={true}>{children}</BlockContext>
  </SurfaceContext>
);

/** Dentro de uma folha de vidro. */
export const OnSheet = ({ children }: { children: ReactNode }) => (
  <SurfaceContext value={GLASS}>{children}</SurfaceContext>
);
const GLASS: Surface = { tone: 'glass', depth: 1 };

/** No menu lateral, que fica em volta da tela. */
export const OnSidebar = ({ children }: { children: ReactNode }) => (
  <SurfaceContext value={SIDEBAR}>{children}</SurfaceContext>
);
const SIDEBAR: Surface = { tone: 'page', depth: 1 };

/** Tela aberta em folha do iPhone, que no escuro é mais clara que a de trás. */
export const RaisedScreen = ({ children }: { children: ReactNode }) => (
  <BaseContext value={1}>
    <SurfaceContext value={RAISED}>{children}</SurfaceContext>
  </BaseContext>
);
const RAISED: Surface = { tone: 'white', depth: 1 };

/** A barra do iPhone na cor da tela, também quando o mesmo endereço troca de uma para outra. */
export const barOf = (backgroundColor: Color) => ({
  headerStyle: { backgroundColor },
  contentStyle: { backgroundColor },
});

/**
 * Fundo da tela. `grouped` nas que mostram blocos (o registro aberto, ajustes, perfil, painéis, financeiro): cinza bem claro, até
 * atrás da barra do iPhone. As listas, os formulários e a conversa ficam no branco.
 */
export function Page({
  grouped,
  tab,
  children,
  style,
  testID,
}: {
  grouped?: boolean;
  /** Abertura de uma aba, que tem o próprio cabeçalho no lugar da barra do iPhone. */
  tab?: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const surface: Surface = { tone: grouped ? 'page' : 'white', depth: use(BaseContext) };
  const backgroundColor = colorOf(surface);
  return (
    <SurfaceContext value={surface}>
      {!tab && <Stack.Screen options={barOf(backgroundColor)} />}
      <View testID={testID} style={[styles.page, { backgroundColor }, style]}>
        {children}
      </View>
    </SurfaceContext>
  );
}

export interface BlockProps extends ViewProps {
  children?: ReactNode;
  /** Respiro por dentro. Sem ele, as linhas vão de ponta a ponta. */
  padded?: boolean;
}

/** Bloco de conteúdo, no lugar dos cartões com contorno: branco no cinza e, dentro de outro bloco ou no branco, cinza. */
export function Block({ children, padded, style, ...props }: BlockProps) {
  const surface = use(SurfaceContext);
  const backgroundColor = colorOf(blockOn(surface));
  return (
    <View
      {...props}
      style={[styles.block, useBlockLift(), { backgroundColor }, padded && styles.padded, style]}
    >
      <InBlock>{children}</InBlock>
    </View>
  );
}

/** Forma do bloco, para o que precisa ser outro tipo de elemento (um botão inteiro, por exemplo). */
export const blockShape = {
  borderRadius: radius.card,
  borderCurve: 'continuous',
  overflow: 'hidden',
} as const satisfies ViewStyle;

/** Linha fina entre os itens, que começa onde o texto começa, como nas listas do iPhone. */
export function Divider({
  inset = 0,
  end = 0,
  style,
}: {
  inset?: number;
  end?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return <View style={[styles.divider, { marginLeft: inset, marginRight: end }, style]} />;
}

/** A mesma linha, presa ao fim de um item que não abre espaço para ela. */
export function RowLine({ inset = space.lg, end = 0 }: { inset?: number; end?: number }) {
  return <View pointerEvents="none" style={[styles.divider, styles.line, { left: inset, right: end }]} />;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  block: blockShape,
  padded: { padding: space.lg },
  divider: { height: hairline, backgroundColor: colors.border },
  line: { position: 'absolute', bottom: 0 },
});
