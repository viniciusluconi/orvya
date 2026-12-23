import {
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { openBrowserAsync } from 'expo-web-browser';
import { htmlToBlocks, type HtmlBlock, type TableCell, type TextBlock, type TextRun } from '@/lib/html';
import { openAppLink } from '@/lib/links';
import { colors, fonts, hairline, radius, space } from '@/theme';
import { Text } from './Text';

/** Medidas do texto formatado no web (packages/ui/src/components/RichText.tsx). */
const BODY = { fontSize: 14, lineHeight: 22.75 };
const HEADINGS = {
  h1: { fontSize: 24, lineHeight: 30 },
  h2: { fontSize: 20, lineHeight: 27.5 },
  h3: { fontSize: 18, lineHeight: 28 },
  h4: BODY,
} as const;
const INDENT = space.xxl;
const CODE_SCALE = 0.9;
/** Até três colunas cabem na largura do celular; acima disso, a tabela rola para o lado. */
const FITTING_COLUMNS = 3;
const COLUMN_WIDTH = 140;

/** Aparência que os trechos herdam do bloco em que estão. */
interface Base {
  fontSize: number;
  lineHeight: number;
  bold?: boolean;
  italic?: boolean;
  color: string;
}

const BASE: Base = { ...BODY, color: colors.text };

interface Shared {
  selectable?: boolean;
  onLinkPress: (url: string) => void;
}

/**
 * Abre o link: o do próprio Orvya, na tela do app (o navegador pediria para entrar de novo); as outras páginas, no navegador
 * dentro do app; e-mail e telefone, no aplicativo do aparelho.
 */
export async function openRichTextLink(url: string): Promise<void> {
  if (openAppLink(url)) return;
  try {
    if (/^https?:/i.test(url))
      await openBrowserAsync(url, { controlsColor: colors.primary, dismissButtonStyle: 'close' });
    else await Linking.openURL(url);
  } catch {
    Alert.alert('Não foi possível abrir o link', url.replace(/^(mailto|tel):/i, ''));
  }
}

/** Um `Text` dentro de outro não herda nada do kit: cada trecho leva o estilo completo. */
function runStyle(run: TextRun, base: Base): TextStyle {
  const bold = run.bold || base.bold;
  // Não há arquivo de negrito em itálico: nos dois juntos, o negrito diz mais.
  const italic = !bold && (run.italic || base.italic);
  const lines = [(run.underline || run.href) && 'underline', run.strike && 'line-through'].filter(Boolean);
  const background =
    run.background ?? (run.highlight ? colors.warningSoft : run.code ? colors.neutral : undefined);
  return {
    fontFamily: bold ? fonts.semibold : italic ? fonts.italic : fonts.regular,
    // Sem isto o iOS troca a Inter-Italic pela reta da mesma família.
    fontStyle: italic ? 'italic' : 'normal',
    fontSize: run.code ? base.fontSize * CODE_SCALE : base.fontSize,
    lineHeight: base.lineHeight,
    color: run.color ?? (run.href ? colors.primary : base.color),
    ...(background && { backgroundColor: background }),
    ...(lines.length > 0 && { textDecorationLine: lines.join(' ') as TextStyle['textDecorationLine'] }),
  };
}

function Runs({
  runs,
  base,
  onLinkPress,
}: {
  runs: TextRun[];
  base: Base;
  onLinkPress: Shared['onLinkPress'];
}) {
  return runs.map((run, index) => {
    const { href } = run;
    return (
      <Text
        key={index}
        style={runStyle(run, base)}
        {...(href && { accessibilityRole: 'link', onPress: () => onLinkPress(href) })}
      >
        {run.text}
      </Text>
    );
  });
}

/** A última quebra de um bloco não abre linha nova, como no navegador; um bloco só com ela é uma linha em branco. */
function visibleRuns(block: TextBlock): TextRun[] {
  const last = block.runs[block.runs.length - 1];
  if (!last?.text.endsWith('\n')) return block.runs;
  const trimmed = { ...last, text: last.text.slice(0, -1) };
  if (block.runs.length === 1 && !trimmed.text) return [{ ...trimmed, text: ' ' }];
  return [...block.runs.slice(0, -1), trimmed];
}

const isBlank = (block: HtmlBlock) => block.kind === 'text' && block.runs.length === 0;

/** Margens de cima e de baixo. Entre dois blocos vale a maior, como no web. */
function margins(block: HtmlBlock): [top: number, bottom: number] {
  switch (block.kind) {
    case 'text':
      if (block.tag === 'p') return [0, space.md];
      if (block.tag === 'div') return [0, 0];
      if (block.tag === 'pre') return [space.md, space.md];
      return [block.tag === 'h1' ? space.xl : space.lg, space.sm];
    case 'list':
      return [space.sm, space.sm];
    case 'rule':
      return [space.lg, space.lg];
    default:
      return [space.md, space.md];
  }
}

const gap = (above: HtmlBlock | undefined, below: HtmlBlock) =>
  above ? Math.max(margins(above)[1], margins(below)[0]) : 0;

/** Num item, o parágrafo não tem margem embaixo: só os outros blocos se afastam. */
const itemGap = (above: HtmlBlock | undefined, below: HtmlBlock) =>
  above ? Math.max(above.kind === 'text' ? 0 : margins(above)[1], margins(below)[0]) : 0;

function Blocks({
  blocks,
  base,
  gapBetween = gap,
  ...shared
}: Shared & { blocks: HtmlBlock[]; base: Base; gapBetween?: typeof gap }) {
  // O parágrafo vazio não ocupa espaço no web.
  const visible = blocks.filter((block) => !isBlank(block));
  return visible.map((block, index) => (
    <Block key={index} block={block} base={base} top={gapBetween(visible[index - 1], block)} {...shared} />
  ));
}

function Block({ block, base, top, ...shared }: Shared & { block: HtmlBlock; base: Base; top: number }) {
  const spacing = top ? { marginTop: top } : undefined;
  switch (block.kind) {
    case 'text': {
      const heading = block.tag in HEADINGS ? HEADINGS[block.tag as keyof typeof HEADINGS] : undefined;
      const own: Base = heading ? { ...base, ...heading, bold: true } : base;
      const content = (
        <Text
          selectable={shared.selectable}
          accessibilityRole={heading && 'header'}
          style={[
            { fontSize: own.fontSize, lineHeight: own.lineHeight },
            block.align && { textAlign: block.align },
            block.background && { backgroundColor: block.background },
            block.tag !== 'pre' && spacing,
          ]}
        >
          <Runs runs={visibleRuns(block)} base={own} onLinkPress={shared.onLinkPress} />
        </Text>
      );
      if (block.tag !== 'pre') return content;
      return (
        <ScrollView horizontal style={[styles.pre, spacing]} contentContainerStyle={styles.preContent}>
          {content}
        </ScrollView>
      );
    }
    case 'list':
      return (
        <View style={[styles.list, spacing]}>
          {block.items.map((item, index) => (
            <View key={index} style={styles.item}>
              <Text
                // O marcador só repete o que o VoiceOver já separa; o número faz parte da leitura.
                accessible={block.ordered}
                style={[styles.marker, runStyle({ text: '' }, base)]}
              >
                {block.ordered ? `${index + 1}.` : '•'}
              </Text>
              <View style={styles.itemContent}>
                <Blocks blocks={item} base={base} gapBetween={itemGap} {...shared} />
              </View>
            </View>
          ))}
        </View>
      );
    case 'quote':
      return (
        <View style={[styles.quote, spacing]}>
          <Blocks blocks={block.blocks} base={{ ...base, italic: true, color: colors.muted }} {...shared} />
        </View>
      );
    case 'table':
      return <Table columns={block.columns} rows={block.rows} base={base} spacing={spacing} {...shared} />;
    case 'rule':
      return <View style={[styles.rule, spacing]} />;
  }
}

function Table({
  columns,
  rows,
  base,
  spacing,
  ...shared
}: Shared & { columns: number; rows: TableCell[][]; base: Base; spacing: ViewStyle | undefined }) {
  const fits = columns <= FITTING_COLUMNS;
  const grid = (
    <View style={[styles.table, fits && spacing]}>
      {rows.map((cells, row) => (
        <View key={row} style={styles.row}>
          {cells.map((cell, index) => (
            <View
              key={index}
              style={[
                styles.cell,
                fits ? { flex: cell.span } : { width: cell.span * COLUMN_WIDTH },
                cell.header && styles.headerCell,
              ]}
            >
              <Blocks blocks={cell.blocks} base={cell.header ? { ...base, bold: true } : base} {...shared} />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
  if (fits) return grid;
  return (
    <ScrollView horizontal style={spacing}>
      {grid}
    </ScrollView>
  );
}

/** Tudo num texto só, uma linha por bloco: a única forma de o iOS cortar com reticências depois de N linhas. */
function compactRuns(blocks: HtmlBlock[]): TextRun[][] {
  return blocks.flatMap((block): TextRun[][] => {
    switch (block.kind) {
      case 'text':
        return block.runs.length ? [visibleRuns(block)] : [];
      case 'list':
        return block.items.flatMap((item, index) => {
          const [first = [], ...others] = compactRuns(item);
          return first.length
            ? [[{ text: block.ordered ? `${index + 1}. ` : '• ' }, ...first], ...others]
            : [];
        });
      case 'quote':
        return compactRuns(block.blocks);
      case 'table':
        return block.rows.map((cells) =>
          cells
            .flatMap((cell) => compactRuns(cell.blocks))
            .flatMap((runs, i) => (i ? [{ text: '  ' }, ...runs] : runs)),
        );
      case 'rule':
        return [];
    }
  });
}

export interface RichTextViewProps {
  /** HTML como veio do servidor. Vazio não desenha nada. */
  html: string | null | undefined;
  /** Deixa copiar o texto com o toque longo. */
  selectable?: boolean;
  /** Corta depois de N linhas, com reticências; os títulos e as tabelas viram texto corrido. */
  numberOfLines?: number;
  /** No lugar de abrir o link (http, https, mailto ou tel). */
  onLinkPress?: (url: string) => void;
  style?: StyleProp<ViewStyle>;
}

/** Texto formatado escrito no web ou vindo do tribunal, com as mesmas medidas do web. */
export function RichTextView({
  html,
  selectable,
  numberOfLines,
  onLinkPress = (url) => void openRichTextLink(url),
  style,
}: RichTextViewProps) {
  const blocks = htmlToBlocks(html).filter((block) => !isBlank(block));
  if (!blocks.length) return null;
  if (numberOfLines === undefined)
    return (
      <View style={[styles.view, style]}>
        <Blocks blocks={blocks} base={BASE} selectable={selectable} onLinkPress={onLinkPress} />
      </View>
    );
  const runs = compactRuns(blocks).flatMap((line, index) => (index ? [{ text: '\n' }, ...line] : line));
  return (
    <View style={[styles.view, style]}>
      <Text selectable={selectable} numberOfLines={numberOfLines} style={BODY}>
        <Runs runs={runs} base={BASE} onLinkPress={onLinkPress} />
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  view: { alignSelf: 'stretch' },
  list: { gap: space.xs },
  item: { flexDirection: 'row' },
  marker: { minWidth: INDENT, paddingRight: space.sm - 2, textAlign: 'right' },
  itemContent: { flex: 1, minWidth: 0 },
  quote: { paddingLeft: space.lg, borderLeftWidth: 2, borderLeftColor: colors.border },
  pre: { borderRadius: radius.control, backgroundColor: colors.neutral },
  preContent: { padding: space.md },
  rule: { height: 1, backgroundColor: colors.border },
  table: { borderTopWidth: hairline, borderLeftWidth: hairline, borderColor: colors.border },
  row: { flexDirection: 'row' },
  cell: {
    minWidth: 0,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRightWidth: hairline,
    borderBottomWidth: hairline,
    borderColor: colors.border,
  },
  headerCell: { backgroundColor: colors.neutral },
});
