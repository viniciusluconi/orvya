import { Stack } from 'expo-router';
import { createContext, use, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { colors, hairline, radius, space } from '@/theme';

/**
 * O que está atrás: `plain`, o branco do app; `grouped`, o cinza bem claro das telas em blocos; `glass`, o vidro das folhas. Um
 * bloco ou um campo é sempre o oposto do que tem atrás, e é isso que o separa: nenhum deles tem contorno.
 */
export type Surface = 'plain' | 'grouped' | 'glass';

const BACKDROP: Record<Surface, string> = {
  plain: colors.background,
  grouped: colors.grouped,
  /** O vidro aparece por trás das linhas. */
  glass: 'transparent',
};
const FILL: Record<Surface, string> = {
  plain: colors.grouped,
  grouped: colors.background,
  glass: colors.neutral,
};

const SurfaceContext = createContext<Surface>('plain');

/** Muda o que está atrás para quem vem dentro: folhas, barras de vidro e blocos. */
export const SurfaceOf = ({ value, children }: { value: Surface; children: ReactNode }) => (
  <SurfaceContext value={value}>{children}</SurfaceContext>
);

/** Cor do que está atrás, para barras fixas e esmaecidos se confundirem com a tela. */
export const useBackdrop = () => BACKDROP[use(SurfaceContext)];

/** Cor de um bloco ou campo colocado aqui. */
export const useFill = () => FILL[use(SurfaceContext)];

export const useGrouped = () => use(SurfaceContext) === 'grouped';

/** Dentro de um bloco: a divisória das linhas para antes da borda dele. Numa lista solta, ela vai até o fim da tela. */
const BlockContext = createContext(false);
export const InBlock = ({ children }: { children: ReactNode }) => (
  <BlockContext value={true}>{children}</BlockContext>
);
export const useInBlock = () => use(BlockContext);

/** A barra do iPhone na cor da tela, também quando o mesmo endereço troca de uma para outra. */
const barOf = (backgroundColor: string) => ({
  headerStyle: { backgroundColor },
  contentStyle: { backgroundColor },
});
const BARS = { plain: barOf(colors.background), grouped: barOf(colors.grouped) };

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
  const surface = grouped ? 'grouped' : 'plain';
  return (
    <SurfaceContext value={surface}>
      {!tab && <Stack.Screen options={BARS[surface]} />}
      <View testID={testID} style={[styles.page, { backgroundColor: BACKDROP[surface] }, style]}>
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
  const fill = useFill();
  return (
    <View {...props} style={[styles.block, { backgroundColor: fill }, padded && styles.padded, style]}>
      <SurfaceContext value={fill === colors.background ? 'plain' : 'grouped'}>
        <InBlock>{children}</InBlock>
      </SurfaceContext>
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
