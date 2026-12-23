import { memo, type ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '@/components/Text';
import { alpha, colors, hairline, radius, space, typography } from '@/theme';
import { CopyButton } from './CopyButton';
import { Inlines, type Base } from './Inline';
import { ITEM_LANGUAGE } from './itemBlock';
import { ItemCards } from './ItemCards';
import { parseSourceBlocks, plainText, settleMarkdown, type Block, type Inline } from './markdown';
import { tableText } from './markdownOutput';

const BODY: Base = { fontSize: typography.reading.fontSize, lineHeight: typography.reading.lineHeight };
/** Títulos do web nas molduras estreitas. Daí para baixo, o tamanho do texto. */
const HEADINGS: Record<number, Base> = {
  1: { fontSize: 19, lineHeight: 26, bold: true },
  2: { fontSize: 17, lineHeight: 24, bold: true },
  3: { fontSize: 17, lineHeight: 24, bold: true },
};
const CELL: Base = { fontSize: 13, lineHeight: 18 };
const CELL_MIN = 64;
const CELL_MAX = 220;
/** Largura média de uma letra das células, para a coluna acompanhar o conteúdo. */
const CELL_LETTER = 7;

/** Texto do Assistente com os componentes do app. `partial`: ainda está chegando ou parou no meio. */
export function Markdown({ text, partial }: { text: string; partial?: boolean }) {
  const blocks = parseSourceBlocks(partial ? settleMarkdown(text) : text);
  return (
    <View style={styles.view}>
      {blocks.map(({ block, source }, index) => (
        <TopBlock
          key={index}
          block={block}
          source={source}
          partial={!!partial && index === blocks.length - 1}
          spaced={index > 0 && block.t === 'h'}
        />
      ))}
    </View>
  );
}

/** Durante a resposta só o último bloco muda: os outros não são desenhados de novo. */
const TopBlock = memo(
  function TopBlock({
    block,
    partial,
    spaced,
  }: {
    block: Block;
    source: string;
    partial: boolean;
    spaced: boolean;
  }) {
    return (
      <View style={spaced && styles.beforeHeading}>
        <BlockView block={block} base={BODY} partial={partial} />
      </View>
    );
  },
  (previous, next) => previous.source === next.source && previous.partial === next.partial,
);

function BlockView({ block, base, partial }: { block: Block; base: Base; partial?: boolean }) {
  switch (block.t) {
    case 'p':
      return <Paragraph nodes={block.c} base={base} />;
    case 'h':
      return <Paragraph nodes={block.c} base={HEADINGS[block.level] ?? { ...base, bold: true }} heading />;
    case 'ul':
    case 'ol':
      return (
        <View style={styles.list}>
          {block.items.map((item, index) => (
            <View key={index} style={styles.item}>
              {/* A bolinha não diz nada a quem ouve; o número faz parte da leitura. */}
              <Text accessible={block.t === 'ol'} style={[styles.marker, base]}>
                {block.t === 'ol' ? `${block.start + index}.` : '•'}
              </Text>
              <View style={styles.itemContent}>
                {item.map((child, n) => (
                  <BlockView key={n} block={child} base={base} />
                ))}
              </View>
            </View>
          ))}
        </View>
      );
    case 'quote':
      return (
        <View style={styles.quote}>
          {block.c.map((child, index) => (
            <BlockView key={index} block={child} base={{ ...base, color: colors.muted }} />
          ))}
        </View>
      );
    case 'code':
      if (block.lang === ITEM_LANGUAGE) return <ItemCards code={block.v} partial={partial} />;
      return (
        <View style={styles.code}>
          <Text selectable style={styles.codeText}>
            {block.v}
          </Text>
          <CopyButton label="Copiar código" text={() => block.v} />
        </View>
      );
    case 'hr':
      return <View style={styles.rule} />;
    case 'table':
      return <Table block={block} />;
  }
}

function Paragraph({ nodes, base, heading }: { nodes: Inline[]; base: Base; heading?: boolean }) {
  return (
    <Text selectable accessibilityRole={heading ? 'header' : undefined} style={base}>
      <Inlines nodes={nodes} base={base} />
    </Text>
  );
}

/** Tabela numa moldura que rola para o lado, com as colunas na largura do conteúdo. */
function Table({ block }: { block: Extract<Block, { t: 'table' }> }) {
  const { fontScale } = useWindowDimensions();
  const letter = CELL_LETTER * Math.min(fontScale, 1.4);
  const rows = [block.head, ...block.rows];
  const widths = block.head.map((_, column) => {
    const longest = Math.max(
      ...rows.map((row) => Math.max(...plainText(row[column]).split('\n').map(length))),
    );
    return Math.min(CELL_MAX, Math.max(CELL_MIN, longest * letter + space.md * 2));
  });
  return (
    <View style={styles.table}>
      <ScrollView horizontal contentContainerStyle={styles.tableContent}>
        <View style={styles.tableGrid}>
          {rows.map((cells, row) => (
            <View
              key={row}
              style={[styles.tableRow, row > 0 && styles.tableDivided, row === 0 && styles.tableHead]}
            >
              {cells.map((cell, column) => (
                <View key={column} style={[styles.cell, { flexBasis: widths[column] }]}>
                  <Text align={block.align[column] ?? undefined} style={CELL}>
                    <Inlines nodes={cell} base={{ ...CELL, bold: row === 0 }} />
                  </Text>
                </View>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
      <Bar>
        <CopyButton label="Copiar tabela" text={() => tableText(block)} />
      </Bar>
    </View>
  );
}

const length = (text: string) => text.length;
const Bar = ({ children }: { children: ReactNode }) => <View style={styles.bar}>{children}</View>;

const styles = StyleSheet.create({
  view: { gap: space.md },
  beforeHeading: { marginTop: space.sm },
  list: { gap: space.sm - 2 },
  item: { flexDirection: 'row' },
  marker: { minWidth: space.xxl, paddingRight: space.sm, textAlign: 'right' },
  itemContent: { flex: 1, minWidth: 0, gap: space.sm - 2 },
  quote: { gap: space.sm, paddingLeft: space.md, borderLeftWidth: 3, borderLeftColor: colors.border },
  code: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.xs,
    paddingLeft: space.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    backgroundColor: alpha(colors.neutral, 0.5),
  },
  codeText: { flex: 1, paddingVertical: space.md, lineHeight: 21 },
  rule: { height: hairline, marginVertical: space.sm, backgroundColor: colors.border },
  table: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  tableContent: { minWidth: '100%' },
  tableGrid: { flexGrow: 1 },
  tableRow: { flexDirection: 'row' },
  tableHead: { backgroundColor: alpha(colors.neutral, 0.6) },
  tableDivided: { borderTopWidth: hairline, borderTopColor: colors.border },
  cell: { flexGrow: 1, flexShrink: 0, paddingHorizontal: space.md, paddingVertical: space.sm },
  bar: { alignItems: 'flex-end', borderTopWidth: hairline, borderTopColor: colors.border },
});
