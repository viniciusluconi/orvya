import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { colors, space, useShade, type Color } from '@/theme';
import { stackStarts } from './rules';

export interface Bar {
  key: string;
  name: string;
  /** Tamanho da barra. */
  value: number;
  /** Texto no fim da linha. */
  text: string;
  /** Partes da barra, na ordem do desenho. */
  parts: { color: Color; value: number }[];
  /** Conteúdo da barra em palavras: aparece ao tocar e completa a leitura em voz alta. */
  detail?: string;
}

/** Linhas à vista; as demais ficam na lista completa. */
const VISIBLE = 8;

/**
 * Barras horizontais, uma por pessoa: o nome em cima, por inteiro, e o valor à direita. Tocar mostra o que compõe a
 * barra.
 */
export function BarList({
  bars,
  max,
  track,
  onShowAll,
}: {
  bars: Bar[];
  /** Valor da barra cheia; sem ele, o da maior. */
  max?: number;
  /** Fundo da parte vazia, quando a barra é uma fração do todo. */
  track?: boolean;
  onShowAll: () => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const full = max ?? Math.max(1, ...bars.map((bar) => bar.value));
  const visible = bars.length > VISIBLE + 1 ? bars.slice(0, VISIBLE) : bars;
  return (
    <View style={styles.list}>
      {visible.map((bar) => {
        const spoken = [`${bar.name}: ${bar.text}`, bar.detail].filter(Boolean).join(', ');
        const content = (
          <>
            <View style={styles.line}>
              <Text tone="muted" numberOfLines={1} style={styles.name}>
                {bar.name}
              </Text>
              <Text variant="strong">{bar.text}</Text>
            </View>
            <View style={[styles.track, track && { backgroundColor: colors.neutral }]}>
              {bar.value > 0 && (
                <View style={[styles.bar, { width: `${(bar.value / full) * 100}%` }]}>
                  <Parts parts={bar.parts} />
                </View>
              )}
            </View>
            {selected === bar.key && (
              <Text variant="small" tone="muted">
                {bar.detail}
              </Text>
            )}
          </>
        );
        if (!bar.detail)
          return (
            <View key={bar.key} accessible accessibilityLabel={spoken} style={styles.row}>
              {content}
            </View>
          );
        return (
          <Pressable
            key={bar.key}
            accessibilityLabel={spoken}
            onPress={() => {
              haptics.selection();
              setSelected(selected === bar.key ? null : bar.key);
            }}
            style={styles.row}
          >
            {content}
          </Pressable>
        );
      })}
      {visible.length < bars.length && (
        <Button
          title={`Ver todos (${bars.length})`}
          variant="neutral"
          size="sm"
          style={styles.all}
          onPress={onShowAll}
        />
      )}
    </View>
  );
}

const THICKNESS = 14;

/** A largura das partes é uma porcentagem da barra: o desenho acompanha a tela sem precisar de medida. */
function Parts({ parts }: { parts: Bar['parts'] }) {
  const shade = useShade();
  const starts = stackStarts(parts.map((part) => part.value));
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const percent = (value: number) => `${(value / total) * 100}%`;
  return (
    <Svg width="100%" height={THICKNESS}>
      {parts.map(
        ({ value, color }, index) =>
          value > 0 && (
            <Rect
              key={index}
              x={percent(starts[index])}
              width={percent(value)}
              height={THICKNESS}
              fill={shade(color)}
            />
          ),
      )}
    </Svg>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.md },
  row: { gap: space.xs },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: space.md },
  name: { flex: 1 },
  track: { borderTopRightRadius: 4, borderBottomRightRadius: 4, overflow: 'hidden' },
  // Reta no começo, arredondada na ponta, como as barras do web.
  bar: { height: THICKNESS, borderTopRightRadius: 4, borderBottomRightRadius: 4, overflow: 'hidden' },
  all: { alignSelf: 'flex-start' },
});
