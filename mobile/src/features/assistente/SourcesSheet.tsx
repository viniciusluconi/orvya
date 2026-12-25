import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { GlassPressable } from '@/components/Glass';
import { Sheet } from '@/components/Sheet';
import { RowLine } from '@/components/Surface';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { colors, size, space } from '@/theme';
import { CopyButton } from './CopyButton';
import { openAnswerLink } from './links';
import type { Source } from './sources';

/** Páginas oficiais citadas na resposta, com o filtro por site. */
export function SourcesSheet({
  sources,
  open,
  onClose,
}: {
  sources: Source[];
  open: boolean;
  onClose: () => void;
}) {
  const [host, setHost] = useState<string | null>(null);
  const hosts = [...new Set(sources.map((source) => source.host))];
  const shown = sources.filter((source) => !host || source.host === host);
  const filters = [null, ...hosts].map((site) => ({
    site,
    label: `${site ?? 'Todos'} (${site ? sources.filter((source) => source.host === site).length : sources.length})`,
  }));
  return (
    <Sheet open={open} onClose={onClose} title="Fontes" tall={sources.length > 3}>
      <ScrollView contentContainerStyle={styles.content}>
        {hosts.length > 1 && (
          <View style={styles.filters}>
            {filters.map(({ site, label }) => {
              const selected = site === host;
              return (
                <GlassPressable
                  key={label}
                  height={size.small}
                  selected={selected}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    haptics.selection();
                    setHost(site);
                  }}
                  contentStyle={styles.filter}
                >
                  <Text variant="small" style={{ color: selected ? colors.primaryText : colors.action }}>
                    {label}
                  </Text>
                </GlassPressable>
              );
            })}
          </View>
        )}
        {shown.map((source, index) => (
          <View key={source.url} style={styles.source}>
            <View style={styles.texts}>
              <Text variant="small" tone="muted">
                {source.host}
              </Text>
              <Text
                variant="strong"
                tone="primary"
                accessibilityRole="link"
                onPress={() => openAnswerLink(source.url)}
              >
                {`${sources.indexOf(source) + 1}. ${source.title}`}
              </Text>
            </View>
            <CopyButton
              label={`Copiar a referência de ${source.title}`}
              text={() => `${source.title}. Disponível em: ${source.url}`}
              message="Fonte copiada."
            />
            {index < shown.length - 1 && <RowLine inset={0} />}
          </View>
        ))}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingBottom: space.sm },
  filter: { paddingHorizontal: space.md },
  source: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.md,
  },
  texts: { flex: 1, gap: space.xs },
});
