import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { HeaderIcons } from '@/components/Header';
import { Skeleton, SkeletonCards } from '@/components/Loading';
import { EmptyState, ErrorState } from '@/components/States';
import { Tabs } from '@/components/Tabs';
import { useAskAssistant } from '@/features/assistente/open';
import { CommentsPanel } from '@/features/comentarios/CommentsPanel';
import { useFollow } from '@/features/comentarios/useFollow';
import { addActions } from '@/features/comum/addActions';
import { openForm, useSection } from '@/features/comum/context';
import { TagsSheet } from '@/features/etiquetas/Tags';
import { useRefetchOnFocus } from '@/features/processos/queries';
import { usePerms } from '@/lib/auth';
import { showMenu, type MenuAction } from '@/lib/dialogs';
import { isNotFound } from '@/lib/errors';
import { goBack } from '@/lib/navigation';
import { colors, space } from '@/theme';
import { ConsultationSummary } from './ConsultationSummary';
import { NotesPanel } from './NotesPanel';
import type { ConsultationDetail } from './types';
import { useConsultation, useConsultationCommands } from './useConsultationCommands';

const SECTIONS = ['registros', 'comentarios'] as const;

/** Detalhe do atendimento. A seção aberta fica no endereço (`?secao=comentarios`). */
export function ConsultationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [removed, setRemoved] = useState(false);
  const query = useConsultation(id, !removed);
  useRefetchOnFocus(query);

  // Depois de excluído, o atendimento continua desenhado até a tela sair: ela não troca para "não encontrado" na volta.
  if (query.data && (removed || !isNotFound(query.error)))
    return (
      <Consultation
        key={id}
        consultation={query.data}
        onRefresh={() => query.refetch()}
        onRemoved={() => {
          setRemoved(true);
          goBack();
        }}
      />
    );
  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: 'Atendimento' }} />
      {isNotFound(query.error) ? (
        <EmptyState
          illustration="not-found"
          title="Atendimento não encontrado"
          description="Ele pode ter sido excluído."
          action={{
            label: 'Voltar para atendimentos',
            onPress: () => router.dismissTo('/atendimentos' as Href),
          }}
        />
      ) : query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <View style={styles.loading}>
          <Skeleton width="86%" height={26} />
          <Skeleton width="58%" height={14} />
          <SkeletonCards />
        </View>
      )}
    </View>
  );
}

function Consultation({
  consultation,
  onRefresh,
  onRemoved,
}: {
  consultation: ConsultationDetail;
  onRefresh: () => Promise<unknown>;
  onRemoved: () => void;
}) {
  const perms = usePerms();
  const commands = useConsultationCommands();
  const follow = useFollow('CONSULTATION', consultation.id);
  const [section, setSection] = useSection(SECTIONS, 'registros');
  const [tagging, setTagging] = useState(false);
  const { id, subject, matter, clients, permissions } = consultation;
  const canEdit = permissions.canEdit && !perms.readOnly;
  const askAssistant = useAskAssistant();
  const openTags = perms.readOnly ? undefined : () => setTagging(true);

  const add = addActions(perms, ['TASK', 'EVENT', 'DEADLINE', 'DOCUMENT', 'HONORARY'], {
    consultation: { id, label: subject },
    matter: matter && { id: matter.id, label: matter.title },
    contact: clients[0] && { id: clients[0].id, label: clients[0].name },
  });
  const more: MenuAction[] = [
    askAssistant({ type: 'consultation', id, label: subject }),
    { label: 'Editar', onPress: () => router.push(`/atendimentos/${id}/editar` as Href), hidden: !canEdit },
    { label: follow.label, onPress: follow.toggle, hidden: !follow.available },
    { label: 'Etiquetas', onPress: () => openTags?.(), hidden: !openTags },
    {
      label: 'Histórico de alterações',
      onPress: () => openForm('/historico', {}, { registro: 'CONSULTATION', id, titulo: subject }),
    },
    {
      label: consultation.status === 'ACTIVE' ? 'Encerrar' : 'Reabrir',
      onPress: () => void commands.changeStatus(consultation),
      hidden: !canEdit,
    },
    {
      // O servidor só vincula o processo novo a um atendimento que a pessoa pode editar.
      label: 'Transformar em processo',
      onPress: () => void commands.convert(consultation),
      hidden: !canEdit || !!consultation.matterId,
    },
    {
      label: 'Excluir',
      destructive: true,
      onPress: () => void commands.remove(consultation, onRemoved),
      hidden: !permissions.canDelete || perms.readOnly,
    },
  ];

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          title: subject,
          headerRight: () => (
            <HeaderIcons
              items={[
                {
                  icon: 'plus',
                  label: 'Adicionar ao atendimento',
                  hidden: !add.length,
                  onPress: () => showMenu(add, { title: 'Adicionar ao atendimento' }),
                },
                { icon: 'ellipsis-h', label: 'Mais ações', onPress: () => showMenu(more) },
              ]}
            />
          ),
        }}
      />
      <Tabs
        items={[
          {
            value: 'registros',
            label: 'Registros',
            icon: 'clipboard-list',
            count: consultation.notes.length,
          },
          { value: 'comentarios', label: 'Comentários', icon: 'comments' },
        ]}
        value={section}
        onChange={setSection}
      />
      {section === 'registros' ? (
        <NotesPanel
          consultation={consultation}
          commands={commands}
          onRefresh={onRefresh}
          summary={
            <ConsultationSummary
              consultation={consultation}
              commands={commands}
              follow={follow}
              onTags={openTags}
            />
          }
        />
      ) : (
        <CommentsPanel entity="CONSULTATION" id={id} />
      )}
      <TagsSheet
        open={tagging}
        onClose={() => setTagging(false)}
        entity="CONSULTATION"
        id={id}
        value={consultation.tags.map((tag) => tag.id)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  loading: { gap: space.md, padding: space.lg },
});
