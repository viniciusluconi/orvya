import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Sheet } from '@/components/Sheet';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { colors, hairline, radius, space } from '@/theme';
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
                <Pressable
                  key={label}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  hitSlop={6}
                  onPress={() => {
                    haptics.selection();
                    setHost(site);
                  }}
                  style={[styles.filter, selected && styles.selected]}
                >
                  <Text variant="small" style={selected && { color: colors.primaryPressed }}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
        {sources.map((source, index) =>
          host && source.host !== host ? null : (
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
                  {`${index + 1}. ${source.title}`}
                </Text>
              </View>
              <CopyButton
                label={`Copiar a referência de ${source.title}`}
                text={() => `${source.title}. Disponível em: ${source.url}`}
                message="Fonte copiada."
              />
            </View>
          ),
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingBottom: space.sm },
  filter: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
  },
  selected: { borderColor: colors.primary200, backgroundColor: colors.primarySoft },
  source: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.md,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  texts: { flex: 1, gap: space.xs },
});
