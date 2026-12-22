import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import { authenticatedSource } from '@/lib/api';
import { colors } from '@/theme';
import { Text } from './Text';

/** Iniciais como no web: a primeira letra do primeiro e do último nome; "EU" para a própria pessoa e "?" sem nome. */
export function initialsOf(name?: string | null, me?: boolean): string {
  if (me) return 'EU';
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const letters = parts.length > 1 ? [parts[0], parts[parts.length - 1]] : [parts[0]];
  return letters.map((part) => part.charAt(0).toLocaleUpperCase('pt-BR')).join('');
}

export interface AvatarProps {
  name?: string | null;
  /** A própria pessoa: mostra "EU". */
  me?: boolean;
  size?: number;
  /** Caminho da foto na API (ex.: `/users/{id}/photo`), quando a pessoa tem uma. */
  photo?: string | null;
  /** `soft`: azul claro com letras azuis, para a pessoa em destaque; `gray`: cinza, nas listas. */
  tone?: 'gray' | 'soft';
}

export function Avatar({ name, me, size = 24, photo, tone = 'gray' }: AvatarProps) {
  const soft = tone === 'soft';
  const box = { width: size, height: size, borderRadius: size / 2 };
  return (
    <View
      accessible
      accessibilityLabel={me ? 'Você' : (name ?? 'Sem responsável')}
      style={[styles.box, box, { backgroundColor: soft ? colors.primary100 : colors.avatar }]}
    >
      <Text
        maxFontSizeMultiplier={1}
        variant="smallStrong"
        style={{
          color: soft ? colors.primaryPressed : colors.avatarText,
          fontSize: size >= 56 ? 18 : size >= 32 ? 14 : Math.max(9, Math.round(size / 2)),
          lineHeight: size,
        }}
      >
        {initialsOf(name, me)}
      </Text>
      {photo && (
        <Image
          source={authenticatedSource(photo)}
          style={[StyleSheet.absoluteFill, box]}
          contentFit="cover"
          transition={120}
        />
      )}
    </View>
  );
}

/** Pessoas sobrepostas, com o contorno branco do web e "+N" quando passam do limite. */
export function AvatarStack({
  people,
  max = 3,
  size = 24,
}: {
  people: { id: string; name?: string | null; me?: boolean; photo?: string | null }[];
  max?: number;
  size?: number;
}) {
  const visible = people.slice(0, max);
  const rest = people.length - visible.length;
  return (
    <View
      style={styles.stack}
      accessible
      accessibilityLabel={people
        .map((person) => (person.me ? 'Você' : (person.name ?? 'Sem nome')))
        .join(', ')}
    >
      {visible.map((person, index) => (
        <View key={person.id} style={[styles.ring, { borderRadius: size }, index > 0 && styles.overlap]}>
          <Avatar name={person.name} me={person.me} photo={person.photo} size={size} />
        </View>
      ))}
      {rest > 0 && (
        <View style={[styles.ring, styles.overlap, { borderRadius: size }]}>
          <View
            style={[
              styles.box,
              { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.neutral },
            ]}
          >
            <Text variant="tiny" maxFontSizeMultiplier={1}>{`+${rest}`}</Text>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  stack: { flexDirection: 'row', alignItems: 'center' },
  ring: { borderWidth: 1, borderColor: colors.background },
  overlap: { marginLeft: -6 },
});
