import { formatCnj } from '@orvya/shared';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button, IconButton } from '@/components/Button';
import { Card } from '@/components/Card';
import { Row } from '@/components/Row';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { space } from '@/theme';
import { instanceActions, openMatter } from './links';
import { instanceName } from './rules';
import type { MatterInstance, MatterLink, MatterOverview } from './types';
import type { MatterCommands } from './useMatterCommands';

const FOLLOWED: Record<MatterInstance['status'], string | null> = {
  ACTIVE: null,
  SUSPENDED: 'Acompanhamento pausado',
  NOT_FOUND: 'Não localizado',
};

/** Processo principal, apensos, recursos e desdobramentos. */
export function RelatedCard({
  data,
  canEdit,
  commands,
}: {
  data: MatterOverview;
  canEdit: boolean;
  commands: MatterCommands;
}) {
  const { matter } = data;
  const { parent, children } = data.attachments;
  const instances = data.instances.items;
  const total = (parent ? 1 : 0) + children.length + instances.length;
  const links = [
    ...(parent ? [{ kind: 'Processo principal', link: parent }] : []),
    ...children.map((link) => ({ kind: 'Apenso', link })),
  ];
  return (
    <Card
      title={total ? `Processos relacionados (${total})` : 'Processos relacionados'}
      flush
      style={styles.list}
      action={
        canEdit &&
        matter.type === 'LAWSUIT' && (
          <IconButton
            icon="plus"
            label="Adicionar processo relacionado"
            small
            menu={{ actions: instanceActions(matter.id) }}
          />
        )
      }
    >
      {total === 0 && <EmptyState compact illustration="appeals" title="Nenhum processo relacionado" />}
      {links.map(({ kind, link }, index) => (
        <LinkRow key={link.id} kind={kind} link={link} last={index === total - 1} />
      ))}
      {instances.map((instance, index) => (
        <InstanceRow
          key={instance.id}
          instance={instance}
          last={index === instances.length - 1}
          onToggle={
            canEdit && instance.cnjNumber && (instance.isMonitored || matter.status === 'ACTIVE')
              ? () => commands.toggleInstance(matter.id, instance)
              : undefined
          }
        />
      ))}
    </Card>
  );
}

function LinkRow({ kind, link, last }: { kind: string; link: MatterLink; last: boolean }) {
  const active = link.status === 'ACTIVE';
  return (
    <Row
      last={last}
      onPress={() => openMatter(link.id)}
      accessibilityLabel={`${kind}, ${link.title}, ${active ? 'Ativo' : 'Encerrado'}`}
      trailing={<Badge tone={active ? 'success' : 'neutral'}>{active ? 'Ativo' : 'Encerrado'}</Badge>}
    >
      <Text variant="small" tone="muted">
        {kind}
      </Text>
      <Text tone="primary">{link.title}</Text>
    </Row>
  );
}

function InstanceRow({
  instance,
  last,
  onToggle,
}: {
  instance: MatterInstance;
  last: boolean;
  onToggle?: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const number = instance.cnjNumber ? formatCnj(instance.cnjNumber) : 'Número não informado';
  const detail = [number, instance.court?.code].filter(Boolean).join(' · ');
  const followed = FOLLOWED[instance.status] ?? (instance.isMonitored ? 'Acompanhado' : 'Sem acompanhamento');
  const toggle = async () => {
    if (!onToggle) return;
    setSaving(true);
    await onToggle();
    setSaving(false);
  };
  return (
    <Row last={last} accessibilityLabel={`${instanceName(instance)}, ${detail}, ${followed}`}>
      <Text>{instanceName(instance)}</Text>
      <Text tone="muted">{detail}</Text>
      <View style={styles.status}>
        <Badge tone={instance.status === 'ACTIVE' ? 'neutral' : 'warning'} style={styles.badge}>
          {followed}
        </Badge>
        {onToggle && (
          <Button
            title={instance.isMonitored ? 'Desativar' : 'Ativar'}
            accessibilityLabel={instance.isMonitored ? 'Desativar acompanhamento' : 'Ativar acompanhamento'}
            variant="neutral"
            size="sm"
            loading={saving}
            onPress={() => void toggle()}
          />
        )}
      </View>
    </Row>
  );
}

const styles = StyleSheet.create({
  // A última linha já traz o próprio respiro.
  list: { paddingBottom: space.xs },
  status: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  // Na altura do botão ao lado.
  badge: { alignSelf: 'center' },
});
