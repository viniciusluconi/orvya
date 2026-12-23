import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  FlatList,
  StyleSheet,
  useWindowDimensions,
  View,
  type DimensionValue,
} from 'react-native';
import { IconButton } from '@/components/Button';
import { ProgressBar } from '@/components/Card';
import { HeaderButton } from '@/components/Header';
import { SkeletonRows } from '@/components/Loading';
import { EmptyState, QueryView } from '@/components/States';
import { useToast } from '@/components/Toast';
import { ActivityDetailContent } from '@/features/atividades/ActivityDetailContent';
import { confirmDiscard } from '@/lib/dialogs';
import { haptics } from '@/lib/haptics';
import { goBack } from '@/lib/navigation';
import { colors, hairline, space } from '@/theme';
import { RUN_LABEL, RUN_PARAM, runQuery, type RunItem, type RunScope } from './run';
import { runDoneText } from './rules';

/**
 * Atividades de hoje ou atrasadas, uma a uma. Concluir, cancelar, excluir ou reagendar passa à próxima; as setas e o gesto
 * lateral só mudam de página.
 */
export function DeadlineRunScreen() {
  const { escopo } = useLocalSearchParams<{ escopo?: string }>();
  const scope: RunScope = escopo === RUN_PARAM.overdue ? 'overdue' : 'today';
  // A fila é a do momento em que começou: o que é concluído no caminho não pode mudar as posições.
  const [queue, setQueue] = useState<RunItem[] | null>(null);
  const query = useQuery({ ...runQuery(scope), enabled: !queue });
  if (!queue && query.data) setQueue(query.data.items);
  return (
    <>
      <Stack.Screen
        options={{
          title: RUN_LABEL[scope],
          headerLeft: () => <HeaderButton title="Fechar" onPress={goBack} />,
        }}
      />
      {queue?.length ? (
        <Run queue={queue} scope={scope} />
      ) : (
        <QueryView query={query} loading={<SkeletonRows />}>
          {() => <EmptyState illustration="tasks" title="Nada para percorrer agora." />}
        </QueryView>
      )}
    </>
  );
}

function Run({ queue, scope }: { queue: RunItem[]; scope: RunScope }) {
  const toast = useToast();
  const screen = useWindowDimensions();
  /** Área das páginas: a largura da tela até a medida chegar. */
  const [area, setArea] = useState<{ width: number; height: DimensionValue }>({
    width: screen.width,
    height: '100%',
  });
  const { width, height } = area;
  const pager = useRef<FlatList<RunItem>>(null);
  const [index, setIndex] = useState(0);
  const total = queue.length;

  /**
   * Como descartar as observações escritas e ainda não salvas na página à vista. As páginas distantes saem da memória, e
   * o texto sumiria: com ele, o gesto lateral espera, e as setas perguntam antes.
   */
  const [draft, setDraft] = useState<{ discard: () => void } | null>(null);
  const onDraft = useCallback((discard: (() => void) | null) => setDraft(discard && { discard }), []);

  const goTo = async (next: number) => {
    if (draft) {
      if (!(await confirmDiscard())) return;
      draft.discard();
    }
    setIndex(next);
    pager.current?.scrollToIndex({ index: next, animated: true });
    AccessibilityInfo.announceForAccessibility(`${next + 1} de ${total}`);
  };
  const advance = () => {
    if (index < total - 1) return void goTo(index + 1);
    haptics.success();
    toast.success(runDoneText(scope, total));
    goBack();
  };

  // Girar o iPad muda a largura das páginas: a atual continua à vista.
  const current = useRef(index);
  useEffect(() => {
    current.current = index;
  }, [index]);
  useEffect(() => {
    pager.current?.scrollToIndex({ index: current.current, animated: false });
  }, [width]);

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          title: `${index + 1} de ${total} · ${RUN_LABEL[scope]}`,
          // Ao mudar de página, as ações da anterior saem já; as da atual entram quando ela carrega.
          headerRight: undefined,
        }}
      />
      <View style={styles.bar}>
        <IconButton
          icon="angle-left"
          label="Anterior"
          disabled={index === 0}
          onPress={() => void goTo(index - 1)}
        />
        <View style={styles.progress}>
          <ProgressBar value={(index + 1) / total} />
        </View>
        <IconButton
          icon="angle-right"
          label="Próxima"
          disabled={index === total - 1}
          onPress={() => void goTo(index + 1)}
        />
      </View>
      <FlatList
        ref={pager}
        testID="fila"
        horizontal
        pagingEnabled
        scrollEnabled={!draft}
        data={queue}
        extraData={index}
        keyExtractor={(item) => item.id}
        getItemLayout={(_, position) => ({ length: width, offset: width * position, index: position })}
        initialNumToRender={1}
        maxToRenderPerBatch={1}
        windowSize={3}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onLayout={({ nativeEvent: { layout } }) => setArea({ width: layout.width, height: layout.height })}
        onMomentumScrollEnd={({ nativeEvent }) => {
          const next = Math.round(nativeEvent.contentOffset.x / width);
          if (next !== index) {
            haptics.selection();
            setIndex(next);
          }
        }}
        renderItem={({ item, index: position }) => (
          <View style={{ width, height }} aria-hidden={position !== index}>
            <ActivityDetailContent
              id={item.id}
              header={position === index}
              onAdvance={advance}
              onDraft={onDraft}
            />
          </View>
        )}
        style={styles.fill}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.background },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  // A barra de proporção já vem com um respiro em cima; o mesmo embaixo centraliza.
  progress: { flex: 1, paddingBottom: space.sm },
});
