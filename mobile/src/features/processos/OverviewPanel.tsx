import { StyleSheet, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { useToday } from '@/components/Calendar';
import { Card, Details } from '@/components/Card';
import { Row } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { Banner, EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { MatterAssistantCard } from '@/features/assistente/cards';
import { HearingSuggestions } from '@/features/notificacoes/HearingSuggestions';
import { useRefreshAreas } from '@/lib/refresh';
import { space } from '@/theme';
import { EditAction } from './cards';
import { ConsultationsCard } from './ConsultationsCard';
import { DataCard, NotesCard } from './DataCards';
import { editMatter, openActivity } from './links';
import { MatterSummary } from './MatterSummary';
import { PartiesCard } from './PartiesCard';
import { RelatedCard } from './RelatedCard';
import { activityWhen, isLate } from './rules';
import type { MatterDetail, MatterOverview } from './types';
import type { MatterMenus } from './useMatterMenus';

/** Seção "Visão geral": a capa do processo e, embaixo, o que o escritório acompanha nele, na ordem do web no celular. */
export function OverviewPanel({
  data,
  menus,
  onShowActivities,
}: {
  data: MatterOverview;
  menus: MatterMenus;
  onShowActivities: () => void;
}) {
  const refresh = useRefreshAreas();
  const { matter } = data;
  const { overdue } = data.nextActivities;
  return (
    <ScrollScreen onRefresh={() => refresh('matters')}>
      <MatterSummary matter={matter} menus={menus} />
      {overdue > 0 && (
        <Banner
          tone="danger"
          title={
            overdue === 1
              ? '1 atividade atrasada neste processo'
              : `${overdue.toLocaleString('pt-BR')} atividades atrasadas neste processo`
          }
          action={{ label: 'Ver atividades atrasadas', variant: 'danger', onPress: onShowActivities }}
        />
      )}
      <UpcomingCard activities={data.nextActivities} onShowAll={onShowActivities} />
      <HearingSuggestions matterId={matter.id} matterTitle={matter.title} />
      <DataCard matter={matter} canEdit={menus.canEdit} />
      <PartiesCard matter={matter} canEdit={menus.canEdit} />
      <NotesCard matter={matter} canEdit={menus.canEdit} />
      <MatterAssistantCard matterId={matter.id} secrecy={matter.judicialSecrecy} title={matter.title} />
      <AccessCard matter={matter} canEdit={menus.canEdit} />
      <RelatedCard data={data} canEdit={menus.canEdit} commands={menus.commands} />
      <ConsultationsCard matterId={matter.id} />
    </ScrollScreen>
  );
}

function UpcomingCard({
  activities: { open, items },
  onShowAll,
}: {
  activities: MatterOverview['nextActivities'];
  onShowAll: () => void;
}) {
  const today = useToday();
  return (
    <Card
      title="Próximas atividades"
      flush
      style={styles.list}
      action={
        open > 0 && (
          <Button
            title={`Ver todas (${open.toLocaleString('pt-BR')})`}
            variant="neutral"
            size="sm"
            onPress={onShowAll}
          />
        )
      }
    >
      {items.length ? (
        items.map((activity, index) => {
          const when = activityWhen(activity);
          const late = isLate(activity, today);
          return (
            <Row
              key={activity.id}
              last={index === items.length - 1}
              onPress={() => openActivity(activity.id)}
              accessibilityLabel={[
                activity.title,
                late ? `${when}, atrasada` : when,
                activity.responsibleName,
              ]
                .filter(Boolean)
                .join(', ')}
              trailing={<Avatar name={activity.responsibleName} tone="soft" />}
            >
              <Text tone="primary">{activity.title}</Text>
              <Text tone={late ? 'danger' : 'muted'}>{when}</Text>
            </Row>
          );
        })
      ) : (
        <EmptyState compact illustration="tasks" title="Nenhuma atividade em aberto" />
      )}
    </Card>
  );
}

function AccessCard({ matter, canEdit }: { matter: MatterDetail; canEdit: boolean }) {
  const responsible = matter.responsibleTeam?.name ?? matter.responsibleName;
  return (
    <Card
      title="Responsável e acesso"
      action={
        canEdit && (
          <EditAction label="Editar responsável e acesso" onPress={() => editMatter(matter.id, 'access')} />
        )
      }
    >
      <Details
        items={[
          {
            label: 'Responsável',
            value: responsible ? (
              <View style={styles.person}>
                <Avatar name={responsible} tone="soft" />
                <Text style={styles.fill}>{responsible}</Text>
              </View>
            ) : (
              'Não informado'
            ),
          },
          {
            label: 'Quem pode visualizar',
            value: {
              PUBLIC: 'Todos do escritório',
              TEAM: `Equipe: ${matter.team?.name ?? 'Não informada'}`,
              PRIVATE: 'Acesso privado',
            }[matter.visibility],
          },
        ]}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // A última linha já traz o próprio respiro.
  list: { paddingBottom: space.xs },
  person: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
