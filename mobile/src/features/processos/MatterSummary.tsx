import * as Clipboard from 'expo-clipboard';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button, ButtonRow, IconButton } from '@/components/Button';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { TagChips } from '@/features/etiquetas/Tags';
import { openExternalLink } from '@/lib/links';
import { colors, space } from '@/theme';
import { MonitorIcon } from './MonitorIcon';
import type { MatterDetail } from './types';
import type { MatterMenus } from './useMatterMenus';

/** Identificação do processo, na ordem da capa dos tribunais: título, situação, número, tribunal, classe e ficha. */
export function MatterSummary({ matter, menus }: { matter: MatterDetail; menus: MatterMenus }) {
  const toast = useToast();
  const { cnjFormatted, tribunalUrl, tags } = matter;
  const { follow, openTags } = menus;
  return (
    <View style={styles.summary}>
      <Text variant="record" accessibilityRole="header" selectable>
        {matter.title}
      </Text>
      <View style={styles.line}>
        <Badge tone={matter.status === 'ACTIVE' ? 'success' : 'neutral'}>
          {matter.status === 'ACTIVE' ? 'Ativo' : 'Encerrado'}
        </Badge>
        {matter.isImportant && <Badge tone="danger">Importante</Badge>}
      </View>
      {!!cnjFormatted && (
        <View style={styles.number}>
          <Text tone="muted" selectable>
            {cnjFormatted}
          </Text>
          <IconButton
            icon="copy"
            label="Copiar número CNJ"
            size={32}
            iconSize={14}
            color={colors.muted}
            onPress={() => {
              void Clipboard.setStringAsync(cnjFormatted);
              toast.success('Número CNJ copiado.');
            }}
          />
          {!!tribunalUrl && (
            <IconButton
              icon="external-link"
              label="Abrir no tribunal"
              size={32}
              iconSize={16}
              color={colors.muted}
              onPress={() => void openExternalLink(tribunalUrl)}
            />
          )}
        </View>
      )}
      <View style={styles.court}>
        {matter.type === 'LAWSUIT' && (
          <View style={styles.monitor}>
            <MonitorIcon matter={matter} size={16} />
          </View>
        )}
        <Text tone="muted" style={styles.kind}>
          {[matter.court?.code, matter.actionType, `Ficha ${matter.recordNumber}`]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </View>
      <TagChips tags={tags} />
      {(follow.available || openTags) && (
        <ButtonRow style={styles.actions}>
          {follow.available && (
            <Button
              title={follow.following ? 'Seguindo' : 'Seguir'}
              accessibilityLabel={follow.label}
              icon={follow.icon}
              variant="neutral"
              size="sm"
              loading={follow.busy}
              onPress={follow.toggle}
            />
          )}
          {openTags && (
            <Button
              title={tags.length ? `Etiquetas (${tags.length})` : 'Etiquetar'}
              icon="tag"
              variant="neutral"
              size="sm"
              onPress={openTags}
            />
          )}
        </ButtonRow>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  summary: { gap: space.sm },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  number: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginVertical: -space.xs },
  // O ícone acompanha a primeira linha quando o texto quebra.
  court: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  monitor: { height: 20, justifyContent: 'center' },
  kind: { flex: 1 },
  actions: { marginTop: space.xs },
});
