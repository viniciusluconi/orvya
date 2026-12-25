import { useState, type ReactNode } from 'react';
import { FlatList, StyleSheet, View, type DimensionValue } from 'react-native';
import { IconButton } from '@/components/Button';
import { Card } from '@/components/Card';
import { Skeleton } from '@/components/Loading';
import { Sheet } from '@/components/Sheet';
import { EmptyState } from '@/components/States';
import { RowLine } from '@/components/Surface';
import { Text } from '@/components/Text';
import { size, space, type Color } from '@/theme';
import { number, TYPES } from './rules';
import type { TypeTotals } from './types';

/** Uma linha dos dados do gráfico, no lugar da tabela do web. */
export interface DataRow {
  key: string;
  label: string;
  value: string;
  detail?: string;
}

/**
 * Cartão de um gráfico: título, período, números e o desenho. O botão abre os mesmos dados em linhas, que servem também a
 * quem usa o VoiceOver; o gráfico recebe a mesma ação para o "Ver todos".
 */
export function ChartCard({
  title,
  description,
  loading,
  empty,
  figures,
  data,
  dataDescription = description,
  children,
}: {
  title: string;
  description?: string;
  loading: boolean;
  /** Texto do estado vazio; sem ele, há o que mostrar. */
  empty?: string | false;
  /** Números acima do gráfico. */
  figures?: ReactNode;
  data?: DataRow[];
  /** O que as linhas de dados trazem, quando o título e o período não bastam. */
  dataDescription?: string;
  children?: (showData: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const showData = () => setOpen(true);
  const ready = !loading && !empty;
  return (
    <>
      <Card
        title={title}
        meta={description}
        action={
          ready &&
          !!data?.length && <IconButton icon="table" label={`Ver dados: ${title}`} small onPress={showData} />
        }
      >
        <View style={styles.content}>
          {loading ? (
            <ChartSkeleton />
          ) : empty ? (
            <EmptyState compact illustration="chart" title={empty} />
          ) : (
            <>
              {figures}
              {children?.(showData)}
            </>
          )}
        </View>
      </Card>
      {data && (
        <Sheet
          open={open}
          onClose={() => setOpen(false)}
          title={title}
          description={dataDescription}
          tall={data.length > 7}
        >
          <FlatList
            data={data}
            keyExtractor={(row) => row.key}
            renderItem={({ item, index }) => (
              <View
                accessible
                accessibilityLabel={[`${item.label}: ${item.value}`, item.detail].filter(Boolean).join(', ')}
                style={styles.row}
              >
                <View style={styles.rowText}>
                  <Text>{item.label}</Text>
                  {!!item.detail && (
                    <Text variant="small" tone="muted">
                      {item.detail}
                    </Text>
                  )}
                </View>
                <Text variant="strong">{item.value}</Text>
                {index < data.length - 1 && <RowLine />}
              </View>
            )}
          />
        </Sheet>
      )}
    </>
  );
}

const SKELETON_BARS: DimensionValue[] = ['94%', '72%', '56%', '40%'];

/** Nomes e barras em carregamento. */
const ChartSkeleton = () => (
  <View
    accessible
    accessibilityLabel="Carregando"
    accessibilityState={{ busy: true }}
    style={styles.skeleton}
  >
    {SKELETON_BARS.map((width, index) => (
      <View key={index} style={styles.skeletonBar}>
        <Skeleton width={index % 2 ? '38%' : '30%'} height={12} />
        <Skeleton width={width} height={14} />
      </View>
    ))}
  </View>
);

/** Um número com o rótulo antes, na mesma linha. */
export function Figure({
  label,
  value,
  color,
  main,
  children,
}: {
  label: string;
  value: number;
  /** Bolinha com a cor da série: é a legenda do gráfico. */
  color?: Color;
  main?: boolean;
  /** Depois do número (ex.: a variação). */
  children?: ReactNode;
}) {
  return (
    <View style={styles.figure} accessible>
      {color && <View style={[styles.dot, { backgroundColor: color }]} />}
      <Text tone="muted">{label}</Text>
      <Text
        variant={main ? 'section' : value ? 'heading' : 'input'}
        tone={value || main ? 'default' : 'muted'}
      >
        {number(value)}
      </Text>
      {children}
    </View>
  );
}

export const Figures = ({ children }: { children: ReactNode }) => (
  <View style={styles.figures}>{children}</View>
);

/** Total em destaque e a quantidade de cada tipo de atividade. */
export function TypeFigures({ totals }: { totals: TypeTotals }) {
  return (
    <Figures>
      <Figure label="Total" value={totals.total} main />
      {TYPES.map(({ key, many, color }) => (
        <Figure key={key} label={many} value={totals[key]} color={color} />
      ))}
    </Figures>
  );
}

const styles = StyleSheet.create({
  content: { gap: space.lg },
  skeleton: { gap: space.lg },
  skeletonBar: { gap: space.sm },
  figures: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.xl, rowGap: space.xs },
  figure: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2, minHeight: 28 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: size.touch,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  rowText: { flex: 1, gap: 2 },
});
