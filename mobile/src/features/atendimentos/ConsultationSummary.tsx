import { router, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button, ButtonRow } from '@/components/Button';
import { Text } from '@/components/Text';
import type { Follow } from '@/features/comentarios/useFollow';
import { TagChips } from '@/features/etiquetas/Tags';
import { usePerms } from '@/lib/auth';
import { date } from '@/lib/format';
import { colors, hairline, space } from '@/theme';
import { WAITING_ON_LABEL, type ConsultationDetail } from './types';
import type { ConsultationCommands } from './useConsultationCommands';

/** Identificação do atendimento: assunto, situação, clientes, processo, responsável e de quem é a vez. */
export function ConsultationSummary({
  consultation,
  commands,
  follow,
  onTags,
}: {
  consultation: ConsultationDetail;
  commands: ConsultationCommands;
  follow: Follow;
  /** Sem permissão para alterar, não existe. */
  onTags?: () => void;
}) {
  const perms = usePerms();
  const { clients, matter, tags, waitingOn, waitingSince } = consultation;
  const active = consultation.status === 'ACTIVE';
  const canChooseWaiting = active && !perms.readOnly;
  const since = active && waitingOn && waitingSince && (
    <Text variant="small" tone="muted">
      {`Desde ${date(waitingSince)}`}
    </Text>
  );
  return (
    <View style={styles.summary}>
      <Text variant="record" accessibilityRole="header" selectable>
        {consultation.subject}
      </Text>
      <View style={styles.line}>
        <Badge tone={active ? 'success' : 'neutral'}>{active ? 'Ativo' : 'Encerrado'}</Badge>
        {active && waitingOn && !canChooseWaiting && (
          <>
            <Badge tone={waitingOn === 'CLIENT' ? 'warning' : 'info'}>{WAITING_ON_LABEL[waitingOn]}</Badge>
            {since}
          </>
        )}
        {!active && (
          <Text variant="small" tone="muted">
            {`em ${date(consultation.closedAt)}`}
          </Text>
        )}
      </View>
      <View>
        <Fact label={clients.length > 1 ? 'Clientes' : 'Cliente'}>
          {clients.map(({ id, name }) =>
            // O contato que não existe mais vem sem nome, e não há o que abrir.
            name === '—' ? (
              <Text key={id}>{name}</Text>
            ) : (
              <FactLink key={id} href={`/contatos/${id}` as Href}>
                {name}
              </FactLink>
            ),
          )}
        </Fact>
        {matter && (
          <Fact label="Processo">
            <FactLink href={`/processos/${matter.id}` as Href}>{matter.title}</FactLink>
          </Fact>
        )}
        <Fact label="Responsável">
          <Text>{consultation.responsibleName ?? '—'}</Text>
        </Fact>
      </View>
      {canChooseWaiting && (
        <View style={styles.line}>
          <Button
            title={waitingOn ? WAITING_ON_LABEL[waitingOn] : 'De quem é a vez'}
            accessibilityLabel={
              waitingOn ? `De quem é a vez: ${WAITING_ON_LABEL[waitingOn]}` : 'De quem é a vez'
            }
            icon="user-clock"
            variant="neutral"
            size="sm"
            menu
            disabled={commands.busy}
            onPress={() => commands.chooseWaiting(consultation)}
          />
          {since}
        </View>
      )}
      <TagChips tags={tags} />
      {(follow.available || onTags) && (
        <ButtonRow>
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
          {onTags && (
            <Button
              title={tags.length ? `Etiquetas (${tags.length})` : 'Etiquetar'}
              icon="tag"
              variant="neutral"
              size="sm"
              onPress={onTags}
            />
          )}
        </ButtonRow>
      )}
    </View>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.fact}>
      <Text tone="muted">{`${label}:`}</Text>
      <View style={styles.values}>{children}</View>
    </View>
  );
}

function FactLink({ href, children }: { href: Href; children: string }) {
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={{ top: 6, bottom: 6, right: 12 }}
      onPress={() => router.push(href)}
      style={({ pressed }) => pressed && styles.pressed}
    >
      <Text tone="primary">{children}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  summary: {
    gap: space.md,
    padding: space.lg,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  fact: { flexDirection: 'row', gap: space.xs + 2, paddingVertical: space.xs },
  values: { flex: 1, gap: space.sm },
  pressed: { opacity: 0.6 },
});
