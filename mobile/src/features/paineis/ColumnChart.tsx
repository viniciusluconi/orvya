import { useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { colors, floatingShadow, radius, space, useShade, type Color } from '@/theme';
import { axisTicks, labelStep, number, stackStarts } from './rules';

export interface Series {
  key: string;
  label: string;
  color: Color;
}

export interface Column {
  key: string;
  /** Nome no eixo ("22/12", "dez/26"). */
  label: string;
  values: Record<string, number>;
}

const HEIGHT = 208;
/** Espaço para a metade de cima do primeiro número do eixo. */
const TOP = 8;
const LABEL_WIDTH = 46;
/** Até onde os números do eixo e os textos crescem com a letra do iPhone. */
const AXIS_SCALE = 1.2;
const TEXT_SCALE = 1.4;
const BALLOON_WIDTH = 140;

/** Colunas por semana ou por mês, empilhadas ou lado a lado. Tocar numa coluna mostra os valores dela num balão. */
export function ColumnChart({
  title,
  columns,
  series,
  grouped,
}: {
  /** O que o gráfico mostra, para a leitura em voz alta. */
  title: string;
  columns: Column[];
  series: Series[];
  /** Séries lado a lado, em vez de empilhadas. */
  grouped?: boolean;
}) {
  const shade = useShade();
  const fontScale = Math.max(1, useWindowDimensions().fontScale);
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  if (!columns.length) return null;
  const totalOf = ({ values }: Column) => {
    const amounts = series.map(({ key }) => values[key] ?? 0);
    return grouped ? Math.max(...amounts) : amounts.reduce((sum, amount) => sum + amount, 0);
  };
  const ticks = axisTicks(Math.max(...columns.map(totalOf)));
  const top = ticks[ticks.length - 1];
  const y = (value: number) => TOP + HEIGHT * (1 - value / top);
  const slot = width / columns.length;
  const every = labelStep(slot, LABEL_WIDTH);
  const last = columns.length - 1;
  const balloon = BALLOON_WIDTH * Math.min(TEXT_SCALE, fontScale);
  const textOf = (column: Column) =>
    `${column.label}: ${series.map(({ key, label }) => `${label} ${number(column.values[key] ?? 0)}`).join(', ')}`;
  const select = (index: number | null) => {
    haptics.selection();
    setSelected(index);
  };

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={`Gráfico: ${title}, de ${columns[0].label} a ${columns[last].label}`}
      // Sem coluna escolhida, a leitura começa pela mais recente.
      accessibilityValue={{ text: textOf(columns[selected ?? last]) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        const step = nativeEvent.actionName === 'increment' ? 1 : -1;
        setSelected(Math.min(last, Math.max(0, (selected ?? last) + step)));
      }}
    >
      <View style={styles.chart}>
        {/* Largura do maior número do eixo, no tamanho de letra do iPhone. */}
        <View
          style={[
            styles.axis,
            { width: space.sm + number(top).length * 9 * Math.min(AXIS_SCALE, fontScale) },
          ]}
        >
          {ticks.map((tick) => (
            <Text
              key={tick}
              variant="small"
              tone="muted"
              align="right"
              maxFontSizeMultiplier={AXIS_SCALE}
              numberOfLines={1}
              style={[styles.tick, { top: y(tick) - 8 }]}
            >
              {number(tick)}
            </Text>
          ))}
        </View>
        <View
          testID="grafico"
          style={styles.plot}
          onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        >
          {width > 0 && (
            <>
              <Svg width={width} height={TOP + HEIGHT + 1}>
                {selected !== null && (
                  <Rect
                    x={slot * selected}
                    y={TOP}
                    width={slot}
                    height={HEIGHT}
                    fill={shade(colors.neutral)}
                  />
                )}
                {ticks.map((tick) => (
                  <Line
                    key={tick}
                    x1={0}
                    x2={width}
                    y1={y(tick)}
                    y2={y(tick)}
                    stroke={shade(colors.border)}
                    strokeDasharray="3 3"
                  />
                ))}
                {columns.map((column, index) => (
                  <ColumnBars
                    key={column.key}
                    column={column}
                    series={series}
                    grouped={grouped}
                    left={slot * index}
                    slot={slot}
                    y={y}
                  />
                ))}
              </Svg>
              <View style={styles.touches}>
                {columns.map((column, index) => (
                  <Pressable
                    key={column.key}
                    testID={`coluna-${column.key}`}
                    style={styles.touch}
                    onPress={() => select(selected === index ? null : index)}
                  />
                ))}
              </View>
              <View style={styles.labels}>
                {columns.map((column, index) =>
                  (last - index) % every ? null : (
                    <Text
                      key={column.key}
                      variant="small"
                      tone="muted"
                      align="center"
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.1}
                      style={[
                        styles.label,
                        // O último nome encosta na borda em vez de sair do cartão.
                        { left: Math.min(slot * (index + 0.5) - LABEL_WIDTH / 2, width - LABEL_WIDTH + 6) },
                      ]}
                    >
                      {column.label}
                    </Text>
                  ),
                )}
              </View>
              {selected !== null && (
                <Balloon
                  column={columns[selected]}
                  series={series}
                  width={balloon}
                  // Ao lado da coluna, do lado em que couber.
                  left={
                    slot * (selected + 1) + balloon <= width
                      ? slot * (selected + 1)
                      : Math.max(0, slot * selected - balloon)
                  }
                />
              )}
            </>
          )}
        </View>
      </View>
      {series.length > 1 && grouped && (
        <View style={styles.legend}>
          {series.map((item) => (
            <SeriesName key={item.key} series={item} />
          ))}
        </View>
      )}
    </View>
  );
}

/** Barras de uma coluna. Só as que terminam a coluna têm o topo arredondado, como no web. */
function ColumnBars({
  column,
  series,
  grouped,
  left,
  slot,
  y,
}: {
  column: Column;
  series: Series[];
  grouped?: boolean;
  left: number;
  slot: number;
  y: (value: number) => number;
}) {
  const shade = useShade();
  const count = grouped ? series.length : 1;
  const gap = grouped ? 2 : 0;
  const bar = Math.min(grouped ? 24 : 32, (slot * 0.8 - gap * (count - 1)) / count);
  const start = left + (slot - bar * count - gap * (count - 1)) / 2;
  const rounded = grouped || series.length === 1;
  const values = series.map(({ key }) => column.values[key] ?? 0);
  const starts = stackStarts(values);
  return series.map(({ key, color }, index) => {
    const value = values[index];
    if (!value) return null;
    const bottom = grouped ? 0 : starts[index];
    const x = start + (grouped ? index * (bar + gap) : 0);
    return (
      <Path
        key={key}
        fill={shade(color)}
        d={barPath(x, y(bottom + value), bar, y(bottom) - y(bottom + value), rounded ? 4 : 0)}
      />
    );
  });
}

/** Retângulo com os dois cantos de cima arredondados. */
function barPath(x: number, y: number, width: number, height: number, corner: number) {
  const r = Math.min(corner, width / 2, height);
  return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

function Balloon({
  column,
  series,
  left,
  width,
}: {
  column: Column;
  series: Series[];
  left: number;
  width: number;
}) {
  return (
    <View pointerEvents="none" style={[styles.balloon, { left, width }]}>
      <Text variant="smallStrong">{column.label}</Text>
      {series.map((item) => (
        <View key={item.key} style={styles.value}>
          <SeriesName series={item} />
          <Text variant="smallStrong">{number(column.values[item.key] ?? 0)}</Text>
        </View>
      ))}
    </View>
  );
}

const SeriesName = ({ series }: { series: Series }) => (
  <View style={styles.series}>
    <View style={[styles.square, { backgroundColor: series.color }]} />
    <Text variant="small" numberOfLines={1} style={styles.shrink}>
      {series.label}
    </Text>
  </View>
);

const styles = StyleSheet.create({
  chart: { flexDirection: 'row' },
  axis: { height: TOP + HEIGHT + 8 },
  tick: { position: 'absolute', left: 0, right: space.sm },
  plot: { flex: 1, height: TOP + HEIGHT + 28 },
  touches: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: TOP + HEIGHT + 24,
    flexDirection: 'row',
  },
  touch: { flex: 1 },
  labels: { position: 'absolute', left: 0, right: 0, top: TOP + HEIGHT + 6, pointerEvents: 'none' },
  label: { position: 'absolute', width: LABEL_WIDTH },
  balloon: {
    position: 'absolute',
    top: TOP,
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.control,
    borderCurve: 'continuous',
    backgroundColor: colors.raised,
    ...floatingShadow,
  },
  value: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  series: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2, flexShrink: 1 },
  square: { width: 8, height: 8, borderRadius: 2 },
  shrink: { flexShrink: 1 },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: space.lg,
    paddingTop: space.md,
  },
});
