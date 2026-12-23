import { formatBRL } from '@orvya/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button, IconButton } from '@/components/Button';
import { Card } from '@/components/Card';
import { SkeletonRows } from '@/components/Loading';
import { Row } from '@/components/Row';
import { Banner, EmptyState, QueryView } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { confirm, showMenu } from '@/lib/dialogs';
import { date, dateTime } from '@/lib/format';
import { useRefreshAreas } from '@/lib/refresh';
import { colors, space } from '@/theme';
import { openDemandForm } from './links';
import { SwipeRow } from '@/components/SwipeRow';
import type { DemandRow, Demands } from './types';
import { useMatterCommands } from './useMatterCommands';

const percent = (value: string) => `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`;

/** "Valores do processo": as matérias pedidas, com correção, juros, multa, risco e provisão. */
export function DemandsCard({ matterId, canEdit }: { matterId: string; canEdit: boolean }) {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const commands = useMatterCommands();
  const [updating, setUpdating] = useState(false);
  const query = useQuery({
    queryKey: ['matters', matterId, 'demands'],
    queryFn: ({ signal }) => api.get<Demands>(`/matters/${matterId}/demands`, undefined, { signal }),
  });

  const update = async () => {
    setUpdating(true);
    const id = toast.loading('Atualizando valores…');
    try {
      const { indexMissing } = await api.post<{ indexMissing: boolean }>(
        `/matters/${matterId}/demands/recalculate`,
        {},
      );
      if (indexMissing)
        toast.warning('Valores atualizados, exceto os que dependem de índices sem dados para o período.', {
          id,
        });
      else toast.success('Valores atualizados.', { id });
      void refresh('matters');
    } catch (error) {
      toast.error(error, { id });
    } finally {
      setUpdating(false);
    }
  };
  const remove = async (demand: DemandRow) => {
    const accepted = await confirm({
      title: 'Excluir valor?',
      message: `A matéria "${demand.subject}" será excluída.`,
      confirmLabel: 'Excluir',
      destructive: true,
    });
    if (accepted)
      await commands.run('Excluindo valor…', 'Valor excluído.', () =>
        api.del(`/matters/${matterId}/demands/${demand.id}`),
      );
  };

  return (
    <Card
      title="Valores do processo"
      flush
      action={
        canEdit && (
          <IconButton
            icon="plus"
            label="Adicionar valor"
            color={colors.primary}
            onPress={() => openDemandForm(matterId)}
          />
        )
      }
    >
      <QueryView
        query={query}
        compact
        loading={<SkeletonRows rows={2} />}
        isEmpty={(data) => data.items.length === 0}
        empty={<EmptyState compact illustration="values" title="Nenhum valor cadastrado" />}
      >
        {({ items, totals, lastCorrectedAt }) => (
          <View style={styles.body}>
            <View style={styles.inset}>
              {items.some((demand) => demand.indexMissing) && (
                <Banner tone="warning">
                  Alguns índices não têm dados para o período: os valores marcados não foram corrigidos.
                </Banner>
              )}
              <View style={styles.totals}>
                <Total label="Valor original total" value={formatBRL(totals.original)} />
                <Total
                  label="Valor corrigido total"
                  value={
                    items.every((demand) => demand.correctedValue !== null)
                      ? formatBRL(totals.corrected)
                      : 'Atualização pendente'
                  }
                />
                <Total label="Provisão original" value={formatBRL(totals.provision)} />
              </View>
            </View>
            <View>
              {items.map((demand, index) => (
                <Demand
                  key={demand.id}
                  demand={demand}
                  last={index === items.length - 1}
                  onEdit={canEdit ? () => openDemandForm(matterId, demand.id) : undefined}
                  onRemove={canEdit ? () => void remove(demand) : undefined}
                />
              ))}
            </View>
            {(canEdit || lastCorrectedAt) && (
              <View style={[styles.inset, styles.foot]}>
                {canEdit && (
                  <Button
                    title="Atualizar valores"
                    variant="neutral"
                    size="sm"
                    loading={updating}
                    onPress={() => void update()}
                  />
                )}
                {!!lastCorrectedAt && (
                  <Text variant="small" tone="muted">
                    {`Atualizado em ${dateTime(lastCorrectedAt)}.`}
                  </Text>
                )}
              </View>
            )}
          </View>
        )}
      </QueryView>
    </Card>
  );
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.total} accessible>
      <Text variant="small" tone="muted">
        {label}
      </Text>
      <Text variant="strong">{value}</Text>
    </View>
  );
}

function Demand({
  demand,
  last,
  onEdit,
  onRemove,
}: {
  demand: DemandRow;
  last: boolean;
  onEdit?: () => void;
  onRemove?: () => void;
}) {
  const pending = demand.correctedValue === null;
  const corrected = pending ? 'Atualização pendente' : formatBRL(demand.correctedValue);
  const terms = [
    `Data base ${date(demand.baseDate)}`,
    demand.indexCode ?? 'Sem correção',
    demand.interestPct && `Juros ${percent(demand.interestPct)} a.m.`,
    demand.penaltyPct && `Multa ${percent(demand.penaltyPct)}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const amounts = [
    `Original ${formatBRL(demand.originalValue)}`,
    demand.provisionPct && `Provisão ${formatBRL(demand.provisionValue)}`,
    demand.provisionPct && !pending && `corrigida ${formatBRL(demand.correctedProvisionValue)}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const menu = [
    ...(onEdit ? [{ label: 'Editar valor', onPress: onEdit }] : []),
    ...(onRemove ? [{ label: 'Excluir valor', onPress: onRemove, destructive: true }] : []),
  ];
  return (
    <SwipeRow
      trailing={
        onRemove ? [{ label: 'Excluir', icon: 'trash-alt', color: colors.danger, onPress: onRemove }] : []
      }
    >
      <Row
        last={last}
        style={styles.row}
        onPress={onEdit}
        onLongPress={menu.length ? () => showMenu(menu, { title: demand.subject }) : undefined}
        accessibilityLabel={[
          demand.subject,
          `Valor corrigido ${corrected}`,
          terms,
          amounts,
          demand.riskLabel && `Risco ${demand.riskLabel}`,
          demand.indexMissing && 'Índice indisponível',
        ]
          .filter(Boolean)
          .join(', ')}
        accessibilityHint={onEdit && 'Edita o valor'}
        accessibilityActions={menu.map(({ label }) => ({ name: label, label }))}
        onAccessibilityAction={(name) => menu.find(({ label }) => label === name)?.onPress()}
      >
        <View style={styles.title}>
          <Text variant="medium" style={styles.fill}>
            {demand.subject}
          </Text>
          <Text variant="strong" tone={pending ? 'muted' : 'default'}>
            {corrected}
          </Text>
        </View>
        {demand.indexMissing && (
          <Text variant="small" tone="danger">
            Índice indisponível
          </Text>
        )}
        <Text variant="small" tone="muted">
          {terms}
        </Text>
        <Text variant="small" tone="muted">
          {amounts}
        </Text>
        {!!demand.riskLabel && <Badge>{`Risco ${demand.riskLabel.toLocaleLowerCase('pt-BR')}`}</Badge>}
      </Row>
    </SwipeRow>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  body: { gap: space.md },
  inset: { gap: space.md, paddingHorizontal: space.xl },
  totals: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.xl, rowGap: space.md },
  total: { gap: 2 },
  row: { paddingHorizontal: space.xl },
  title: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  foot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
});
