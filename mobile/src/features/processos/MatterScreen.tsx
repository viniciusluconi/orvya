import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { HeaderIcons } from '@/components/Header';
import { Skeleton, SkeletonCards } from '@/components/Loading';
import { EmptyState, ErrorState } from '@/components/States';
import { Tabs, type TabItem } from '@/components/Tabs';
import { ActivitiesPanel } from '@/features/atividades/ActivitiesPanel';
import { CommentsPanel } from '@/features/comentarios/CommentsPanel';
import { useSection } from '@/features/comum/context';
import { DocumentsPanel } from '@/features/documentos/DocumentsPanel';
import { MessagesPanel } from '@/features/mensagens/MessagesPanel';
import { MatterPublicationsPanel } from '@/features/publicacoes/MatterPublicationsPanel';
import { showMenu } from '@/lib/dialogs';
import { ApiError } from '@/lib/errors';
import { useRefetchOnFocus } from '@/lib/lists';
import { goBack } from '@/lib/navigation';
import { useRefreshAreas } from '@/lib/refresh';
import { colors, space } from '@/theme';
import { FinancialPanel } from './FinancialPanel';
import { MovementsPanel } from './MovementsPanel';
import { OverviewPanel } from './OverviewPanel';
import { useMatterOverview } from './queries';
import type { MatterOverview } from './types';
import { useMatterMenus } from './useMatterMenus';

const SECTIONS = [
  'geral',
  'andamentos',
  'atividades',
  'publicacoes',
  'documentos',
  'financeiro',
  'mensagens',
  'comentarios',
] as const;
type Section = (typeof SECTIONS)[number];

/** Excluído, de outro escritório ou sem acesso: o servidor não diz qual deles é. */
const isGone = (error: unknown) => error instanceof ApiError && [403, 404].includes(error.status);

/** Detalhe do processo. A seção aberta fica no endereço (`?secao=andamentos`). */
export function MatterScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [removed, setRemoved] = useState(false);
  const query = useMatterOverview(id, !removed);
  useRefetchOnFocus(query);
  const refresh = useRefreshAreas();
  // Só com a consulta já desligada: antes disso, atualizar as listas buscaria o processo excluído, e a tela trocaria para
  // "não encontrado" enquanto volta.
  useEffect(() => {
    if (!removed) return;
    goBack();
    void refresh('matters', 'activities', 'documents');
  }, [removed, refresh]);

  if (query.data && !isGone(query.error))
    return <Matter key={id} data={query.data} onRemoved={() => setRemoved(true)} />;
  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: 'Processo' }} />
      {isGone(query.error) ? (
        <EmptyState
          illustration="not-found"
          title="Processo não encontrado"
          description="Ele pode ter sido excluído ou você não tem acesso a ele."
          action={{ label: 'Voltar para processos', onPress: () => router.dismissTo('/processos') }}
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

function Matter({ data, onRemoved }: { data: MatterOverview; onRemoved: () => void }) {
  const { matter } = data;
  const [section] = useSection(SECTIONS, 'geral');
  const menus = useMatterMenus(matter, onRemoved);
  const reference = { id: matter.id, label: matter.title };
  const { open, done, canceled } = data.nextActivities;

  // Trocar de seção encerra o destaque do andamento aberto por um aviso.
  const show = (next: Section) => router.setParams({ secao: next, andamento: undefined });

  const items: TabItem<Section>[] = [
    { value: 'geral', label: 'Visão geral', icon: 'th-large' },
    { value: 'andamentos', label: 'Andamentos', icon: 'history', count: data.movements.total },
    { value: 'atividades', label: 'Atividades', icon: 'tasks', count: open + done + canceled },
    { value: 'publicacoes', label: 'Publicações', icon: 'bullhorn', count: data.publications.total },
    { value: 'documentos', label: 'Documentos', icon: 'file-alt', count: data.documents.total },
    { value: 'financeiro', label: 'Financeiro', icon: 'dollar-sign' },
    { value: 'mensagens', label: 'Mensagens', icon: 'comments' },
    { value: 'comentarios', label: 'Comentários', icon: 'comments' },
  ];

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          title: matter.title,
          headerRight: () => (
            <HeaderIcons
              items={[
                {
                  icon: 'plus',
                  label: 'Adicionar ao processo',
                  hidden: !menus.add.length,
                  onPress: () => showMenu(menus.add, { title: 'Adicionar ao processo' }),
                },
                {
                  icon: 'ellipsis-h',
                  label: 'Mais ações',
                  onPress: () => showMenu(menus.more),
                },
              ]}
            />
          ),
        }}
      />
      <Tabs items={items} value={section} onChange={show} />
      <View style={styles.panel}>
        {section === 'geral' && (
          <OverviewPanel data={data} menus={menus} onShowActivities={() => show('atividades')} />
        )}
        {section === 'andamentos' && <MovementsPanel matter={matter} />}
        {section === 'atividades' && <ActivitiesPanel matterId={matter.id} />}
        {section === 'publicacoes' && <MatterPublicationsPanel matterId={matter.id} />}
        {section === 'documentos' && <DocumentsPanel matter={reference} />}
        {section === 'financeiro' && <FinancialPanel matter={matter} />}
        {section === 'mensagens' && <MessagesPanel matter={reference} />}
        {section === 'comentarios' && <CommentsPanel entity="MATTER" id={matter.id} />}
      </View>
      {menus.sheets}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  panel: { flex: 1 },
  loading: { gap: space.md, padding: space.lg },
});
