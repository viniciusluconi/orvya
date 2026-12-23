import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Footer } from '@/components/Screen';
import { Text } from '@/components/Text';
import { usePerms } from '@/lib/auth';
import { colors, space } from '@/theme';
import type { PublicationStatus } from './types';
import type { Treatment } from './useTreatment';

const TREATED: Partial<Record<PublicationStatus, string>> = {
  ASSIGNED: 'Publicação concluída.',
  REJECTED: 'Publicação dispensada. Ela fica em Dispensadas e pode ser restaurada.',
};

/**
 * Tratamento da publicação, fixo no fim da tela. Depois de tratada, a barra diz o que aconteceu e leva à próxima. Concluída
 * é o fim: aberta já concluída, não há barra.
 */
export function TreatmentFooter({
  status,
  treated,
  busy,
  onTreat,
  onNext,
  onList,
}: {
  status: PublicationStatus;
  /** A situação mudou com a tela aberta. */
  treated: boolean;
  busy: Treatment | null;
  onTreat: (action: Treatment) => void;
  onNext?: () => void;
  onList: () => void;
}) {
  const perms = usePerms();
  if (perms.readOnly) return null;
  if (status === 'RECEIVED')
    return (
      <Footer style={styles.received}>
        <Button
          title="Dispensar"
          variant="neutral"
          size="lg"
          style={styles.half}
          loading={busy === 'discard'}
          disabled={!!busy}
          onPress={() => onTreat('discard')}
        />
        <Button
          title="Concluir"
          size="lg"
          haptic
          style={styles.half}
          loading={busy === 'complete'}
          disabled={!!busy}
          onPress={() => onTreat('complete')}
        />
      </Footer>
    );
  const restore = status === 'REJECTED' && (
    <Button
      title="Restaurar"
      variant="neutral"
      size="lg"
      style={styles.grow}
      loading={busy === 'restore'}
      disabled={!!busy}
      onPress={() => onTreat('restore')}
    />
  );
  if (!treated) return restore && <Footer>{restore}</Footer>;
  return (
    <Footer style={styles.treated}>
      <View style={styles.message} accessible>
        <Icon name="check-circle" size={16} color={colors.success} style={styles.icon} />
        <Text style={styles.fill}>{TREATED[status]}</Text>
      </View>
      <View style={styles.buttons}>
        {restore}
        {onNext ? (
          <Button
            title="Ir para a próxima"
            size="lg"
            style={styles.grow}
            disabled={!!busy}
            onPress={onNext}
          />
        ) : (
          <Button
            title="Voltar para a lista"
            variant={restore ? 'primary' : 'neutral'}
            size="lg"
            style={styles.grow}
            disabled={!!busy}
            onPress={onList}
          />
        )}
      </View>
    </Footer>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  received: { flexWrap: 'wrap' },
  // Com a letra muito grande, um botão desce para outra linha em vez de perder o fim do nome. A largura vai em pontos: em
  // porcentagem, o iPad conta a tela toda, e não o rodapé, e põe um botão por linha.
  half: { flexGrow: 1, minWidth: 140 },
  grow: { flexGrow: 1 },
  treated: { flexDirection: 'column', gap: space.md },
  message: { flexDirection: 'row', gap: space.sm },
  icon: { marginTop: 2 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
